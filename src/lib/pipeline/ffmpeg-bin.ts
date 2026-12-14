import { execFileSync } from "child_process";
import fsSync from "fs";

/**
 * Robust ffmpeg / ffprobe binary resolver.
 *
 * Resolves the absolute path to the ffmpeg and ffprobe binaries by:
 *  1. Trying `which`/`where` on PATH (the normal happy path)
 *  2. Falling back to well-known absolute install locations (Linux/macOS/Windows)
 *
 * This fixes the "FFmpeg is not installed or not on PATH" error that happens
 * when the dev server process has a restricted PATH (common in sandboxed /
 * containerized / IDE-launched dev servers where /usr/bin is somehow not on
 * the inherited PATH even though ffmpeg is installed there). Once resolved,
 * the absolute path is used for every execFile call so PATH never matters
 * again for the lifetime of the process.
 */

let ffmpegPath: string | null = null;
let ffprobePath: string | null = null;
let resolved = false;

function tryExists(p: string): boolean {
  try {
    return fsSync.existsSync(p);
  } catch {
    return false;
  }
}

function resolveViaWhich(bin: string): string | null {
  try {
    const out = execFileSync(process.platform === "win32" ? "where" : "which", [bin], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const first = out.split(/\r?\n/)[0];
    return first && tryExists(first) ? first : null;
  } catch {
    return null;
  }
}

function resolveBinary(bin: string): string | null {
  // 1. PATH lookup via which/where
  const viaPath = resolveViaWhich(bin);
  if (viaPath) return viaPath;

  // 2. well-known absolute locations (covers sandboxes/containers where PATH
  //    is restricted but the binary is installed at a standard path)
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates: string[] =
    process.platform === "win32"
      ? [
          `C:\\Windows\\System32\\${bin}.exe`,
          `C:\\ffmpeg\\bin\\${bin}.exe`,
          `C:\\Program Files\\ffmpeg\\bin\\${bin}.exe`,
          `C:\\Program Files (x86)\\ffmpeg\\bin\\${bin}.exe`,
        ]
      : process.platform === "darwin"
        ? [`/opt/homebrew/bin/${bin}`, `/usr/local/bin/${bin}`, `/usr/bin/${bin}`]
        : [`/usr/bin/${bin}`, `/usr/local/bin/${bin}`, `/snap/bin/${bin}`, `/bin/${bin}`];

  for (const c of candidates) {
    if (tryExists(c + ext) || tryExists(c)) return c + (tryExists(c + ext) ? ext : "");
  }
  return null;
}

function resolveAll(): void {
  if (resolved) return;
  ffmpegPath = resolveBinary("ffmpeg");
  ffprobePath = resolveBinary("ffprobe");
  resolved = true;
  if (ffmpegPath) console.error(`[ffmpeg] resolved ffmpeg → ${ffmpegPath}`);
  if (ffprobePath) console.error(`[ffmpeg] resolved ffprobe → ${ffprobePath}`);
  if (!ffmpegPath) console.error("[ffmpeg] WARNING: ffmpeg binary not found anywhere");
}

/** Absolute path to ffmpeg, or null when truly not installed. */
export function ffmpegBin(): string {
  resolveAll();
  return ffmpegPath ?? "ffmpeg"; // fall back to bare name (lets execFile give the real ENOENT)
}

/** Absolute path to ffprobe, or null when truly not installed. */
export function ffprobeBin(): string {
  resolveAll();
  return ffprobePath ?? "ffprobe";
}
