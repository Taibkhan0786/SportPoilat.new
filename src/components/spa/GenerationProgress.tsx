"use client";

import { Loader2, FileText, Mic, ImageIcon, Film, Check, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Animated generation progress card — shown while a Text-to-Video (or any)
 * render is running. Derives the active step from the video status/progress
 * and renders a stepper with a spinning indicator on the current step, plus a
 * progress bar and the live status message coming from the worker.
 */

type VideoT = {
  status: string;
  progress: number;
  statusMessage?: string;
};

const STEPS = [
  { label: "Script", icon: FileText, at: 0 },
  { label: "Voice", icon: Mic, at: 8 },
  { label: "Visuals", icon: ImageIcon, at: 18 },
  { label: "AI Motion", icon: Sparkles, at: 33 },
  { label: "Render", icon: Film, at: 60 },
];

function activeStep(progress: number, status: string): number {
  if (status === "READY" || status === "PENDING_APPROVAL" || status === "APPROVED") return STEPS.length; // done
  if (status === "FAILED") return -1;
  for (let i = STEPS.length - 1; i >= 0; i--) {
    if (progress >= STEPS[i].at) return i;
  }
  return 0;
}

export function GenerationProgress({ video, modelLabel }: { video: VideoT; modelLabel?: string }) {
  const pct = Math.max(0, Math.min(100, video.progress || 0));
  const done = ["READY", "PENDING_APPROVAL", "APPROVED"].includes(video.status);
  const failed = video.status === "FAILED";
  const cur = activeStep(pct, video.status);

  return (
    <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {!done && !failed && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
          {done && <Check className="h-5 w-5 text-emerald-400" />}
          {failed && <span className="text-destructive">⚠</span>}
          <h3 className="text-sm font-semibold">
            {failed ? "Generation failed" : done ? "Video ready" : "Generating your video"}
          </h3>
        </div>
        {modelLabel && (
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
            {modelLabel}
          </span>
        )}
      </div>

      {/* animated stepper */}
      <div className="mb-4 flex items-center gap-1 overflow-x-auto pb-1">
        {STEPS.map((s, idx) => {
          const state = idx < cur ? "done" : idx === cur ? "active" : "todo";
          const Icon = s.icon;
          return (
            <div key={s.label} className="flex shrink-0 items-center">
              <div
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                  state === "done" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                  state === "active" && "border-primary bg-primary/15 text-primary",
                  state === "todo" && "border-border text-muted-foreground"
                )}
              >
                {state === "done" ? (
                  <Check className="h-3.5 w-3.5" />
                ) : state === "active" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Icon className="h-3.5 w-3.5" />
                )}
                {s.label}
              </div>
              {idx < STEPS.length - 1 && <div className="mx-0.5 h-px w-3 shrink-0 bg-border" />}
            </div>
          );
        })}
      </div>

      {/* progress bar */}
      <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-700 ease-out",
            failed ? "bg-destructive" : "bg-gradient-to-r from-primary to-violet-500",
            !done && !failed && "animate-pulse"
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="truncate">{video.statusMessage || (failed ? "See error below" : "Working…")}</span>
        <span className="shrink-0 font-mono">{pct}%</span>
      </div>

      {!done && !failed && (
        <p className="mt-3 text-xs text-muted-foreground">
          Real AI video motion takes 2-8 minutes depending on the model and video length. Safe to stay on this page.
        </p>
      )}
    </div>
  );
}
