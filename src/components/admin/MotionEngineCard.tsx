"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { api, toastError } from "@/components/spa/api";
import { toast } from "sonner";
import { Film, ShieldCheck, Trash2, Loader2, Clapperboard } from "lucide-react";

type MotionEngine = "auto" | "zai" | "fal" | "replicate" | "veo" | "off";
type MotionCfg = {
  motion?: { engine?: string; fal?: { configured: boolean; model?: string | null }; replicate?: { configured: boolean; model?: string | null; source?: string | null }; zaiAvailable?: boolean };
};

const ENGINES: { value: MotionEngine; label: string; hint: string }[] = [
  { value: "auto", label: "Auto (recommended)", hint: "z-ai CogVideoX (free) → fal.ai → Replicate → Google Veo → cinematic zoom fallback" },
  { value: "zai", label: "z-ai CogVideoX only", hint: "Free built-in video model — realistic motion, ~60s per scene" },
  { value: "fal", label: "fal.ai only", hint: "Paid: Kling 2.1 / Hailuo / Veo 3 via one FAL key (fal.ai/dashboard/keys)" },
  { value: "replicate", label: "Replicate only", hint: "Paid: Stable Video Diffusion / LTX Video / CogVideoX (replicate.com/account/api-tokens)" },
  { value: "veo", label: "Google Veo only", hint: "Veo via your Gemini account pool — needs a billing-enabled key" },
  { value: "off", label: "Cinematic zoom-pan only", hint: "No AI motion — fastest renders, static Ken-Burns movement" },
];

const REPLICATE_MODELS = [
  { id: "stability-ai/stable-video-diffusion", label: "Stable Video Diffusion — fast, smooth motion" },
  { id: "lightricks/ltx-video", label: "LTX Video — high quality, efficient" },
  { id: "chenxwh/cogvideox", label: "CogVideoX — open-source, expressive" },
  { id: "camenduru/liveportrait", label: "LivePortrait — face animation (portrait photos)" },
];

const FAL_MODELS = [
  { id: "fal-ai/kling-video/v2.1/standard/image-to-video", label: "Kling 2.1 Standard — best value (~$0.25/clip)" },
  { id: "fal-ai/kling-video/v2.1/pro/image-to-video", label: "Kling 2.1 Pro — top quality (~$0.55/clip)" },
  { id: "fal-ai/minimax/hailuo-02/standard/image-to-video", label: "Hailuo 02 Standard — fast & expressive" },
  { id: "fal-ai/veo3/image-to-video", label: "Veo 3 (via fal) — Google Flow-quality" },
];

/** AI video motion engine — real character/scene movement for renders. */
export function MotionEngineCard() {
  const [cfg, setCfg] = useState<MotionCfg | null>(null);
  const [engine, setEngine] = useState<MotionEngine>("auto");
  const [falKey, setFalKey] = useState("");
  const [falModel, setFalModel] = useState<string>(FAL_MODELS[0].id);
  const [replicateKey, setReplicateKey] = useState("");
  const [replicateModel, setReplicateModel] = useState<string>(REPLICATE_MODELS[0].id);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);

  const load = useCallback(() => {
    api.get<MotionCfg>("/api/v1/admin/ai/config").then((c) => {
      setCfg(c);
      const e = c.motion?.engine;
      if (e === "zai" || e === "fal" || e === "replicate" || e === "veo" || e === "off") setEngine(e);
      else setEngine("auto");
      if (c.motion?.fal?.model) setFalModel(c.motion.fal.model);
      if (c.motion?.replicate?.model) setReplicateModel(c.motion.replicate.model);
    }).catch(() => {});
  }, []);
  useEffect(() => load(), [load]);

  async function changeEngine(next: MotionEngine) {
    const prev = engine;
    setEngine(next);
    setBusy(true);
    try {
      await api.post("/api/v1/admin/ai/config", { motionEngine: next });
      load();
      toast.success(`Motion engine: ${ENGINES.find((x) => x.value === next)?.label} — live immediately`);
    } catch (e) {
      setEngine(prev);
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveFalKey() {
    if (!falKey.trim()) return;
    setBusy(true);
    try {
      await api.post("/api/v1/admin/ai/config", { falApiKey: falKey.trim() });
      setFalKey("");
      load();
      toast.success("FAL key saved (encrypted). Kling/Hailuo/Veo3 motion is now available.");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveFalModel(next: string) {
    setFalModel(next);
    try {
      await api.post("/api/v1/admin/ai/config", { falModel: next });
      toast.success("fal.ai model updated");
    } catch (e) {
      toastError(e);
    }
  }

  async function clearFal() {
    setBusy(true);
    try {
      await api.del("/api/v1/admin/ai/config?key=fal");
      load();
      toast.success("FAL key cleared");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveReplicateKey() {
    if (!replicateKey.trim()) return;
    setBusy(true);
    try {
      await api.post("/api/v1/admin/ai/config", { replicateApiKey: replicateKey.trim() });
      setReplicateKey("");
      load();
      toast.success("Replicate token saved (encrypted). SVD/LTX/CogVideoX motion is now available.");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveReplicateModel(next: string) {
    setReplicateModel(next);
    try {
      await api.post("/api/v1/admin/ai/config", { replicateModel: next });
      toast.success("Replicate model updated");
    } catch (e) {
      toastError(e);
    }
  }

  async function clearReplicate() {
    setBusy(true);
    try {
      await api.del("/api/v1/admin/ai/config?key=replicate");
      load();
      toast.success("Replicate token cleared");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function runMotionTest() {
    setTestBusy(true);
    toast.info("Generating a real 5s test clip — this takes 30–120s…", { duration: 15000 });
    try {
      const res = await api.post<{ ok: boolean; engine?: string; model?: string; seconds?: number; clipKb?: number; note?: string; error?: string }>(
        "/api/v1/admin/motion/test",
        {}
      );
      if (res.ok) {
        toast.success(`Real AI motion works — ${res.engine} (${res.model}), ${res.clipKb} KB clip in ${res.seconds}s.`, { duration: 12000 });
      } else {
        toast.error(res.error ?? "Motion test failed", { duration: 12000 });
        if (res.note) toast.info(res.note, { duration: 12000 });
      }
    } catch (e) {
      toastError(e);
    } finally {
      setTestBusy(false);
    }
  }

  const fal = Boolean(cfg?.motion?.fal?.configured);
  const replicate = Boolean(cfg?.motion?.replicate?.configured);
  const zaiOk = Boolean(cfg?.motion?.zaiAvailable);
  const engineLabel =
    engine === "auto" ? (zaiOk ? "Auto — CogVideoX" : fal ? "Auto — fal.ai" : replicate ? "Auto — Replicate" : "Auto — cinematic zoom") :
    engine === "zai" ? (zaiOk ? "CogVideoX" : "z-ai unavailable") :
    engine === "fal" ? (fal ? "fal.ai" : "FAL key missing") :
    engine === "replicate" ? (replicate ? "Replicate" : "Replicate token missing") :
    engine === "veo" ? "Google Veo" : "Zoom-pan only";

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2"><Film className="h-4 w-4 text-violet-400" /> AI video motion — real character &amp; scene movement</span>
          <Badge variant="outline" className={cnBadge(engine === "off" ? false : engine === "zai" ? zaiOk : engine === "fal" ? fal : engine === "replicate" ? replicate : zaiOk || fal || replicate)}>
            {engineLabel}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs text-muted-foreground">
        <p>
          Every scene still is animated into a short <span className="font-medium text-foreground">real AI video clip</span> (Flow-style
          motion — the character moves, the camera breathes) before rendering. Any engine failure falls back to the cinematic zoom-pan, so renders never break.
        </p>
        <div className="space-y-1.5">
          <Label className="text-[11px] font-medium text-foreground">Motion engine</Label>
          <Select value={engine} onValueChange={(v) => void changeEngine(v as MotionEngine)} disabled={busy}>
            <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ENGINES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  <span className="flex flex-col">
                    <span className="text-xs font-medium text-foreground">{p.label}</span>
                    <span className="text-[10px] text-muted-foreground">{p.hint}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
          <div className="flex items-center justify-between">
            <Label className="text-[11px] font-medium text-foreground">
              fal.ai API key{" "}
              {fal && <span className="text-emerald-400">(saved — Kling/Hailuo/Veo3 unlocked)</span>}
            </Label>
            <a className="text-[11px] text-primary underline underline-offset-2" href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer">
              get a key →
            </a>
          </div>
          <div className="flex items-end gap-2">
            <Input type="password" value={falKey} onChange={(e) => setFalKey(e.target.value)} placeholder="Paste FAL key (key_id:key_secret)" autoComplete="off" className="flex-1" />
            <Button size="sm" onClick={() => void saveFalKey()} disabled={busy || !falKey.trim()}>
              {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />} Save
            </Button>
            {fal && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => void clearFal()} disabled={busy}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Clear
              </Button>
            )}
          </div>
          <div className="space-y-1.5 pt-1">
            <Label className="text-[11px] font-medium text-foreground">fal.ai model</Label>
            <Select value={falModel} onValueChange={(v) => void saveFalModel(v)} disabled={busy}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FAL_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id} className="text-xs">{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border/60 bg-accent/20 p-3">
          <div className="flex items-center justify-between">
            <Label className="text-[11px] font-medium text-foreground">
              Replicate API token{" "}
              {replicate && <span className="text-emerald-400">(saved — SVD/LTX/CogVideoX unlocked)</span>}
            </Label>
            <a className="text-[11px] text-primary underline underline-offset-2" href="https://replicate.com/account/api-tokens" target="_blank" rel="noreferrer">
              get a token →
            </a>
          </div>
          <div className="flex items-end gap-2">
            <Input type="password" value={replicateKey} onChange={(e) => setReplicateKey(e.target.value)} placeholder="Paste Replicate token (r8_...)" autoComplete="off" className="flex-1" />
            <Button size="sm" onClick={() => void saveReplicateKey()} disabled={busy || !replicateKey.trim()}>
              {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />} Save
            </Button>
            {replicate && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => void clearReplicate()} disabled={busy}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Clear
              </Button>
            )}
          </div>
          <div className="space-y-1.5 pt-1">
            <Label className="text-[11px] font-medium text-foreground">Replicate model</Label>
            <Select value={replicateModel} onValueChange={(v) => void saveReplicateModel(v)} disabled={busy}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {REPLICATE_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id} className="text-xs">{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div>
          <Button size="sm" variant="outline" onClick={() => void runMotionTest()} disabled={testBusy}>
            {testBusy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Clapperboard className="mr-1 h-3.5 w-3.5" />}
            Test AI motion (real 5s clip)
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function cnBadge(ok: boolean): string {
  return ok
    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
    : "border-amber-500/40 bg-amber-500/10 text-amber-400";
}
