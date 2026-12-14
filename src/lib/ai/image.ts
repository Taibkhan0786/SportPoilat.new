import { saveBuffer } from "@/lib/storage";

export const IMAGE_SIZES = [
  "1024x1024",
  "768x1344",
  "864x1152",
  "1344x768",
  "1152x864",
  "1440x720",
  "720x1440",
] as const;

/** Parse "WxH" into width/height ints (safe fallbacks). */
function parseSize(size: string): { width: number; height: number } {
  const m = size.match(/^(\d{2,5})x(\d{2,5})$/);
  const width = m ? Math.min(2048, Math.max(256, parseInt(m[1], 10))) : 768;
  const height = m ? Math.min(2048, Math.max(256, parseInt(m[2], 10))) : 1344;
  return { width, height };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Pollinations.ai fallback — REAL image generation, free, no API key.
 * https://image.pollinations.ai — Flux-based endpoint that returns image bytes.
 *
 * Pollinations now occasionally returns 402 (Payment Required) when the free
 * queue is overloaded. We retry with a short backoff — a 402 is almost always
 * transient (the next request goes through), so a couple of retries recovers
 * most failed scenes instead of failing the whole visual batch.
 */
async function pollinationsImage(prompt: string, size: string): Promise<Buffer> {
  const { width, height } = parseSize(size);
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const seed = Math.floor(Math.random() * 1_000_000);
    const url =
      `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 900))}` +
      `?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux&safe=false`;
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(45000),
        headers: { "User-Agent": "ShortsPilotAI/1.0" },
      });
      if (res.status === 402 || res.status === 429) {
        // transient — wait and retry with a fresh seed
        lastError = new Error(`Pollinations ${res.status}`);
        await sleep(2500 * attempt);
        continue;
      }
      if (!res.ok) throw new Error(`Pollinations ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 2000) throw new Error("Pollinations returned tiny/empty image");
      return buf;
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      if (attempt < 3) await sleep(1500 * attempt);
    }
  }
  throw lastError ?? new Error("Pollinations failed");
}

/**
 * z-ai image generation with a small retry loop. Under concurrent bursts (8
 * scenes at once) the z-ai image API can rate-limit (500/429); a short wait +
 * retry recovers most scenes WITHOUT dropping to the Pollinations fallback
 * (which would then overload Pollinations and trigger 402s there too).
 */
async function zaiImage(prompt: string, size: string): Promise<Buffer> {
  const { getZAI } = await import("./llm");
  const zai = await getZAI();
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await zai.images.generations.create({
        prompt: prompt.slice(0, 1800),
        size: size as (typeof IMAGE_SIZES)[number],
      });
      const base64 = response?.data?.[0]?.base64;
      if (base64) return Buffer.from(base64, "base64");
      throw new Error("Image generation returned no data");
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      const msg = lastError.message.toLowerCase();
      // transient (rate-limit / network): short backoff then retry
      if (attempt < 3 && (/429|500|503|rate|network|timeout|econnreset/i.test(msg))) {
        await sleep(1500 * attempt);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error("z-ai image failed");
}

/**
 * Generate an image: z-ai primary (with retry), Pollinations fallback (with
 * 402/429 retry). Both layers retry transient errors so a concurrent burst of
 * 8 scenes almost never fully fails.
 */
export async function generateImageBuffer(
  prompt: string,
  size: string = "768x1344"
): Promise<Buffer> {
  // Provider 1: z-ai SDK (with retry for transient rate-limits)
  try {
    return await zaiImage(prompt, size);
  } catch (primaryErr) {
    console.error(
      `[image] z-ai unavailable (${primaryErr instanceof Error ? primaryErr.message.slice(0, 120) : primaryErr}) — Pollinations fallback`
    );
  }
  // Provider 2: Pollinations (free, no key) — retries 402/429
  return pollinationsImage(prompt, size);
}

export async function generateImageFile(
  prompt: string,
  opts: { size?: string; dir?: string; prefix?: string; retries?: number } = {}
): Promise<{ url: string; bytes: number; filename: string }> {
  const { size = "768x1344", dir = "images", prefix = "img", retries = 3 } = opts;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const buffer = await generateImageBuffer(prompt, size);
      const filename = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`;
      const { url } = await saveBuffer(dir, filename, buffer);
      return { url, bytes: buffer.length, filename };
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.error(`[image] attempt ${attempt} failed: ${lastError.message}`);
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1200 * attempt));
    }
  }
  throw lastError ?? new Error("Image generation failed");
}
