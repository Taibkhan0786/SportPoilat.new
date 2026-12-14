"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, EmptyState, SectionHeader, Spinner, timeAgo } from "./common";
import { useApp } from "./store";
import { api, toastError } from "./api";
import { toast } from "sonner";
import { Lightbulb, Loader2, Check, X, Trash2, ExternalLink, Pencil, Film, Zap, Sparkles } from "lucide-react";

type Idea = {
  id: string; topic: string; hook: string; angle: string; language: string;
  duration: number; status: string; score: number; createdAt: string;
  sources: { title: string; url: string }[];
};

export function Ideas() {
  const { setView } = useApp();
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [topic, setTopic] = useState("");
  const [editing, setEditing] = useState<Idea | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchVoice, setBatchVoice] = useState("g-kore");
  const [batchStyle, setBatchStyle] = useState("cinematic");
  const [batchMotion, setBatchMotion] = useState<"fast" | "cinematic">("fast");

  const load = useCallback(() => {
    api.get<{ ideas: Idea[] }>("/api/v1/ideas?limit=50")
      .then((d) => setIdeas(d.ideas))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generate() {
    setGenerating(true);
    try {
      const d = await api.post<{ ideas: Idea[] }>("/api/v1/ideas/generate", { topic: topic || undefined, count: 3 });
      toast.success(`${d.ideas.length} new ideas`);
      load();
    } catch (e) {
      toastError(e);
    } finally {
      setGenerating(false);
    }
  }

  async function setStatus(idea: Idea, status: string) {
    try {
      await api.patch(`/api/v1/ideas/${idea.id}`, { status });
      setIdeas((list) => list.map((i) => (i.id === idea.id ? { ...i, status } : i)));
      toast.success(status === "APPROVED" ? "Idea approved" : "Idea rejected");
    } catch (e) {
      toastError(e);
    }
  }

  async function remove(id: string) {
    try {
      await api.del(`/api/v1/ideas/${id}`);
      setIdeas((list) => list.filter((i) => i.id !== id));
      toast.success("Idea deleted");
    } catch (e) {
      toastError(e);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    try {
      await api.patch(`/api/v1/ideas/${editing.id}`, { topic: editing.topic, hook: editing.hook, angle: editing.angle });
      setIdeas((list) => list.map((i) => (i.id === editing.id ? editing : i)));
      setEditing(null);
      toast.success("Idea updated");
    } catch (e) {
      toastError(e);
    }
  }

  async function generateScript(idea: Idea) {
    try {
      await api.post("/api/v1/scripts/generate", { ideaId: idea.id });
      toast.success("Script generated from idea");
      setView("scripts");
    } catch (e) {
      toastError(e);
    }
  }

  function toggleSelect(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  function selectAllApproved() {
    const approved = ideas.filter((i) => i.status === "APPROVED");
    setSelected((s) => {
      const allSelected = approved.every((i) => s.has(i.id));
      if (allSelected) {
        const n = new Set(s);
        approved.forEach((i) => n.delete(i.id));
        return n;
      }
      const n = new Set(s);
      approved.forEach((i) => n.add(i.id));
      return n;
    });
  }

  async function runBatchRender() {
    if (selected.size === 0) { toast.error("Select at least one idea"); return; }
    setBatchRunning(true);
    const ids = Array.from(selected);
    toast.info(`Batch rendering ${ids.length} idea(s) — this takes a few minutes. Keep this tab open.`);
    try {
      const d = await api.post<{ results: { ideaId: string; topic: string; status: string; videoId?: string; error?: string }[]; done: number; total: number }>("/api/v1/ideas/batch-render", {
        ideaIds: ids,
        voice: batchVoice,
        style: batchStyle,
        motionMode: batchMotion,
      });
      toast.success(`Batch done: ${d.done}/${d.total} videos rendered`);
      setSelected(new Set());
      setBatchOpen(false);
      setView("videos");
    } catch (e) {
      toastError(e);
    } finally {
      setBatchRunning(false);
    }
  }

  return (
    <div>
      <SectionHeader
        title="Content Ideas"
        description="AI-researched ideas for your niche. Approve the best, then batch-render them into finished videos."
        actions={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Optional topic hint…" className="sm:w-48" />
            <Button onClick={generate} disabled={generating} variant="outline">
              {generating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lightbulb className="mr-2 h-4 w-4" />}
              Generate
            </Button>
            {ideas.some((i) => i.status === "APPROVED") && (
              <Button onClick={() => { selectAllApproved(); setBatchOpen(true); }} disabled={batchRunning}>
                <Film className="mr-2 h-4 w-4" />
                Batch Render
              </Button>
            )}
          </div>
        }
      />

      {selected.size > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <span className="text-sm font-medium">{selected.size} idea(s) selected</span>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button size="sm" variant="outline" onClick={selectAllApproved}>Toggle all approved</Button>
          <Button size="sm" onClick={() => setBatchOpen(true)} disabled={batchRunning}>
            <Film className="mr-1.5 h-3.5 w-3.5" /> Render selected ({selected.size})
          </Button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><Spinner className="h-6 w-6 text-primary" /></div>
      ) : ideas.length === 0 ? (
        <EmptyState
          icon={<Lightbulb className="h-6 w-6" />}
          title="No ideas yet"
          description="Generate your first batch of researched content ideas."
          action={<Button onClick={generate} disabled={generating}>Generate ideas</Button>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {ideas.map((i) => (
            <Card key={i.id} className={`border-border/60 ${selected.has(i.id) ? "ring-2 ring-primary" : ""}`}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSelect(i.id)}
                      className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border transition-colors ${selected.has(i.id) ? "border-primary bg-primary text-primary-foreground" : "border-border/60 hover:border-primary/50"}`}
                      aria-label={selected.has(i.id) ? "Deselect" : "Select for batch render"}
                    >
                      {selected.has(i.id) && <Check className="h-3.5 w-3.5" />}
                    </button>
                    <div className="min-w-0">
                      <h3 className="font-semibold leading-snug">{i.topic}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">&ldquo;{i.hook}&rdquo;</p>
                    </div>
                  </div>
                  <StatusBadge status={i.status} />
                </div>
                <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{i.angle}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">{i.score}</span>
                  <span>{i.language}</span>
                  <span>· {i.duration}s</span>
                  <span>· {timeAgo(i.createdAt)}</span>
                  {i.sources?.length > 0 && <span>· {i.sources.length} sources</span>}
                </div>
                {i.sources?.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">View research sources</summary>
                    <ul className="mt-2 space-y-1">
                      {i.sources.slice(0, 5).map((s, idx) => (
                        <li key={idx} className="truncate text-xs">
                          <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                            <ExternalLink className="h-3 w-3" /> {s.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setEditing(i)}><Pencil className="mr-1 h-3.5 w-3.5" /> Edit</Button>
                  {i.status !== "APPROVED" && (
                    <Button size="sm" variant="outline" onClick={() => setStatus(i, "APPROVED")}><Check className="mr-1 h-3.5 w-3.5 text-emerald-500" /> Approve</Button>
                  )}
                  {i.status !== "REJECTED" && (
                    <Button size="sm" variant="outline" onClick={() => setStatus(i, "REJECTED")}><X className="mr-1 h-3.5 w-3.5 text-red-400" /> Reject</Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => generateScript(i)}><Lightbulb className="mr-1 h-3.5 w-3.5" /> Script</Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(i.id)} className="ml-auto text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Edit idea</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3">
              <Textarea value={editing.topic} onChange={(e) => setEditing({ ...editing, topic: e.target.value })} placeholder="Topic" />
              <Textarea value={editing.hook} onChange={(e) => setEditing({ ...editing, hook: e.target.value })} placeholder="Hook" />
              <Textarea value={editing.angle} onChange={(e) => setEditing({ ...editing, angle: e.target.value })} placeholder="Angle" />
              <Button onClick={saveEdit} className="w-full">Save changes</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={batchOpen} onOpenChange={(o) => !batchRunning && setBatchOpen(o)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Batch render — {selected.size} idea(s)</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Each idea becomes a finished MP4: script → voice → visuals → render.
              {batchMotion === "fast" ? " Fast mode ≈ 30-60s per video." : " Cinematic mode (AI motion) ≈ 3-5 min per video."}
              Keep this tab open until done.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Voice</Label>
                <Select value={batchVoice} onValueChange={setBatchVoice}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="g-kore">Kore — firm</SelectItem>
                    <SelectItem value="g-puck">Puck — upbeat</SelectItem>
                    <SelectItem value="g-charon">Charon — deep</SelectItem>
                    <SelectItem value="g-leda">Leda — warm</SelectItem>
                    <SelectItem value="tongtong">Tongtong — warm</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Visual style</Label>
                <Select value={batchStyle} onValueChange={setBatchStyle}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cinematic">Cinematic</SelectItem>
                    <SelectItem value="realistic">Realistic</SelectItem>
                    <SelectItem value="3d">3D CGI</SelectItem>
                    <SelectItem value="2d">2D Vector</SelectItem>
                    <SelectItem value="anime">Anime</SelectItem>
                    <SelectItem value="cartoon">Cartoon</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Motion mode</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBatchMotion("fast")}
                  className={`flex items-start gap-2 rounded-lg border p-3 text-left transition-colors ${batchMotion === "fast" ? "border-primary bg-primary/5" : "border-border/60 hover:bg-accent/50"}`}
                >
                  <Zap className={`mt-0.5 h-4 w-4 ${batchMotion === "fast" ? "text-primary" : "text-muted-foreground"}`} />
                  <div>
                    <div className="text-sm font-medium">Fast</div>
                    <div className="text-xs text-muted-foreground">Cinematic zoom-pan, ~30-60s/video</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setBatchMotion("cinematic")}
                  className={`flex items-start gap-2 rounded-lg border p-3 text-left transition-colors ${batchMotion === "cinematic" ? "border-primary bg-primary/5" : "border-border/60 hover:bg-accent/50"}`}
                >
                  <Sparkles className={`mt-0.5 h-4 w-4 ${batchMotion === "cinematic" ? "text-primary" : "text-muted-foreground"}`} />
                  <div>
                    <div className="text-sm font-medium">Cinematic</div>
                    <div className="text-xs text-muted-foreground">Real AI video motion, ~3-5 min/video</div>
                  </div>
                </button>
              </div>
            </div>
            <Button onClick={runBatchRender} disabled={batchRunning || selected.size === 0} className="w-full">
              {batchRunning ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Rendering {selected.size} video(s)…</> : <><Film className="mr-2 h-4 w-4" /> Start batch render</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
