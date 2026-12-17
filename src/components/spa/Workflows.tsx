"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge, EmptyState, SectionHeader, Spinner } from "./common";
import { api, toastError } from "./api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Workflow, Plus, ArrowLeft, Loader2, Save, Play, Trash2, X, Clock,
  Zap, Brain, FileText, Mic, ImageIcon, Film, Youtube, Instagram, ChevronRight, History, Lightbulb,
} from "lucide-react";

// ─────────────────────────── types ───────────────────────────

type ConfigFieldType = "string" | "number" | "boolean" | "select" | "textarea";

type ConfigField = {
  name: string;
  label: string;
  type: ConfigFieldType;
  required?: boolean;
  default?: unknown;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
};

type NodeTypeMeta = {
  type: string;
  label: string;
  category: "Triggers" | "Actions";
  description: string;
  defaultConfig?: Record<string, unknown>;
  configSchema: ConfigField[];
};

type WorkflowNode = {
  id: string;
  type: string;
  config?: Record<string, unknown>;
  x?: number;
  y?: number;
};

type WorkflowEdge = { from: string; to: string };

type WorkflowGraph = { nodes: WorkflowNode[]; edges: WorkflowEdge[] };

type Workflow = {
  id: string;
  name: string;
  description?: string | null;
  graph: WorkflowGraph;
  enabled: boolean;
  lastRunAt?: string | null;
  lastRunStatus?: string | null;
  lastRunError?: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
};

type WorkflowRun = {
  id: string;
  status: string;
  log: {
    nodeId: string;
    nodeType: string;
    status: string;
    startedAt: string;
    completedAt?: string;
    output?: unknown;
    error?: string;
  }[];
  error?: string | null;
  startedAt: string;
  completedAt?: string | null;
};

// ─────────────────────────── helpers ───────────────────────────

function shortId(): string {
  return "n" + Math.random().toString(36).slice(2, 9);
}

function normalizeGraph(g: Partial<WorkflowGraph> | null | undefined): WorkflowGraph {
  return {
    nodes: Array.isArray(g?.nodes) ? g!.nodes : [],
    edges: Array.isArray(g?.edges) ? g!.edges : [],
  };
}

function summarizeConfig(node: WorkflowNode, meta?: NodeTypeMeta): string {
  const cfg = node.config ?? {};
  const keys = Object.keys(cfg);
  if (keys.length === 0) return meta?.description || "No config";
  const parts: string[] = [];
  for (const k of keys) {
    const v = cfg[k];
    if (v === undefined || v === null || v === "") continue;
    const field = meta?.configSchema.find((f) => f.name === k);
    const label = field?.label ?? k;
    let val: string;
    if (typeof v === "boolean") val = v ? "on" : "off";
    else if (field?.options && Array.isArray(field.options)) {
      val = field.options.find((o) => o.value === String(v))?.label ?? String(v);
    } else val = String(v);
    if (val.length > 36) val = val.slice(0, 36) + "…";
    parts.push(`${label}: ${val}`);
  }
  return parts.length ? parts.join(" · ") : meta?.description || "No config";
}

const NODE_ICON: Record<string, typeof Workflow> = {
  "trigger.schedule": Clock,
  "trigger.manual": Zap,
  "trigger.idea_generated": Lightbulb,
  "action.generate_idea": Lightbulb,
  "action.generate_script": FileText,
  "action.generate_voice": Mic,
  "action.generate_visuals": ImageIcon,
  "action.render_video": Film,
  "action.publish_youtube": Youtube,
  "action.publish_instagram": Instagram,
  "action.ai_decide": Brain,
};

function iconFor(nodeType: string): typeof Workflow {
  return NODE_ICON[nodeType] ?? Workflow;
}

// ─────────────────────────── main list view ───────────────────────────

export function Workflows() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ workflows: Workflow[] }>("/api/v1/workflows")
      .then((d) =>
        setWorkflows(
          (d.workflows ?? []).map((w) => ({ ...w, graph: normalizeGraph(w.graph) }))
        )
      )
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => load(), [load]);

  async function createWorkflow() {
    setBusy(true);
    try {
      const d = await api.post<{ workflow: Workflow }>("/api/v1/workflows", {
        name: "Untitled workflow",
        graph: { nodes: [], edges: [] },
        enabled: false,
      });
      toast.success("Workflow created — add nodes to start");
      setWorkflows((l) => [{ ...d.workflow, graph: normalizeGraph(d.workflow.graph) }, ...l]);
      setEditingId(d.workflow.id);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function deleteWorkflow(id: string) {
    if (!confirm("Delete this workflow? This cannot be undone.")) return;
    try {
      await api.del(`/api/v1/workflows/${id}`);
      setWorkflows((l) => l.filter((w) => w.id !== id));
      if (editingId === id) setEditingId(null);
      toast.success("Workflow deleted");
    } catch (e) {
      toastError(e);
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="h-6 w-6 text-primary" />
      </div>
    );
  }

  if (editingId) {
    const wf = workflows.find((w) => w.id === editingId);
    if (wf) {
      return (
        <WorkflowEditor
          key={wf.id}
          workflow={wf}
          onBack={() => setEditingId(null)}
          onChange={(updated) =>
            setWorkflows((l) => l.map((w) => (w.id === updated.id ? updated : w)))
          }
          onDeleted={() => {
            setWorkflows((l) => l.filter((w) => w.id !== editingId));
            setEditingId(null);
          }}
        />
      );
    }
  }

  return (
    <div>
      <SectionHeader
        title="Workflows"
        description="Visual node editor for AI automation — chain triggers, actions and publish steps into reusable pipelines."
        actions={
          <Button onClick={createWorkflow} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
            New workflow
          </Button>
        }
      />

      {workflows.length === 0 ? (
        <EmptyState
          icon={<Workflow className="h-6 w-6" />}
          title="No workflows yet"
          description="Create your first workflow to automate idea → script → voice → visuals → render → publish on a schedule or trigger."
          action={<Button onClick={createWorkflow}>Create workflow</Button>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {workflows.map((w) => (
            <Card key={w.id} className="border-border/60">
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate font-semibold">{w.name}</h3>
                      <Badge variant={w.enabled ? "default" : "secondary"} className="text-[10px]">
                        {w.enabled ? "ON" : "OFF"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {w.graph.nodes.length} node{w.graph.nodes.length === 1 ? "" : "s"} ·{" "}
                      {w.graph.edges.length} edge{w.graph.edges.length === 1 ? "" : "s"} ·{" "}
                      {w.runCount} run{w.runCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <StatusBadge status={w.lastRunStatus?.toUpperCase() ?? "PENDING"} />
                </div>
                {w.lastRunAt && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Last run {new Date(w.lastRunAt).toLocaleString()} — {w.lastRunStatus || "unknown"}
                    {w.lastRunError ? ` · ${w.lastRunError}` : ""}
                  </p>
                )}
                <div className="mt-4 flex items-center justify-between">
                  <Button size="sm" variant="outline" onClick={() => setEditingId(w.id)}>
                    <Workflow className="mr-1.5 h-3.5 w-3.5" /> Open editor
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => deleteWorkflow(w.id)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── editor ───────────────────────────

function WorkflowEditor({
  workflow,
  onBack,
  onChange,
  onDeleted,
}: {
  workflow: Workflow;
  onBack: () => void;
  onChange: (w: Workflow) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(workflow.name);
  const [graph, setGraph] = useState<WorkflowGraph>(normalizeGraph(workflow.graph));
  const [enabled, setEnabled] = useState(workflow.enabled);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [nodeTypes, setNodeTypes] = useState<NodeTypeMeta[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [runsOpen, setRunsOpen] = useState(false);

  // load node type metadata once
  useEffect(() => {
    api
      .get<{ nodeTypes: NodeTypeMeta[] }>("/api/v1/workflows/node-types")
      .then((d) => setNodeTypes(d.nodeTypes ?? []))
      .catch(() => {});
  }, []);

  // reload graph if the workflow prop identity changes (e.g. after a server save round-trip)
  useEffect(() => {
    setGraph(normalizeGraph(workflow.graph));
    setName(workflow.name);
    setEnabled(workflow.enabled);
  }, [workflow.id]);

  // refresh run history whenever the dialog opens, or after a run is kicked off
  const loadRuns = useCallback(() => {
    api
      .get<{ runs: WorkflowRun[] }>(`/api/v1/workflows/${workflow.id}/runs?take=20`)
      .then((d) => setRuns(d.runs ?? []))
      .catch(() => {});
  }, [workflow.id]);

  async function save() {
    setSaving(true);
    try {
      const d = await api.patch<{ workflow: Workflow }>(`/api/v1/workflows/${workflow.id}`, {
        name: name.trim() || "Untitled workflow",
        graph,
        enabled,
      });
      const updated = { ...d.workflow, graph: normalizeGraph(d.workflow.graph) };
      onChange(updated);
      toast.success("Workflow saved");
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  }

  async function runNow() {
    // Save first so the engine sees the latest graph.
    setRunning(true);
    try {
      await api.patch(`/api/v1/workflows/${workflow.id}`, {
        name: name.trim() || "Untitled workflow",
        graph,
        enabled,
      });
      await api.post(`/api/v1/workflows/${workflow.id}/run`);
      toast.success("Run started — execution continues in the background");
      loadRuns();
      setRunsOpen(true);
    } catch (e) {
      toastError(e);
    } finally {
      setRunning(false);
    }
  }

  async function toggleEnabled(v: boolean) {
    setEnabled(v);
    try {
      const d = await api.patch<{ workflow: Workflow }>(`/api/v1/workflows/${workflow.id}`, { enabled: v });
      onChange({ ...d.workflow, graph: normalizeGraph(d.workflow.graph) });
    } catch (e) {
      setEnabled(!v);
      toastError(e);
    }
  }

  async function deleteThis() {
    if (!confirm("Delete this workflow? This cannot be undone.")) return;
    try {
      await api.del(`/api/v1/workflows/${workflow.id}`);
      toast.success("Workflow deleted");
      onDeleted();
    } catch (e) {
      toastError(e);
    }
  }

  function addNode(meta: NodeTypeMeta) {
    const node: WorkflowNode = {
      id: shortId(),
      type: meta.type,
      config: { ...(meta.defaultConfig ?? {}) },
    };
    setGraph((g) => {
      // Auto-chain: wire the newest node after the last chain end (the most
      // recent node without an outgoing edge). Clicking palette items in order
      // therefore builds a correctly-connected pipeline — no manual wiring
      // needed, and the engine runs them in the intended sequence.
      const chainEnd = [...g.nodes]
        .reverse()
        .find((n) => !g.edges.some((e) => e.from === n.id));
      const edges = chainEnd ? [...g.edges, { from: chainEnd.id, to: node.id }] : g.edges;
      return { ...g, nodes: [...g.nodes, node], edges };
    });
    setSelectedNodeId(node.id);
    toast.success(`Added "${meta.label}" node`);
  }

  function deleteNode(id: string) {
    setGraph((g) => ({
      nodes: g.nodes.filter((n) => n.id !== id),
      edges: g.edges.filter((e) => e.from !== id && e.to !== id),
    }));
    setSelectedNodeId((cur) => (cur === id ? null : cur));
  }

  function updateConfig(id: string, config: Record<string, unknown>) {
    setGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (n.id === id ? { ...n, config } : n)),
    }));
  }

  function setNextNode(fromId: string, toId: string | null) {
    setGraph((g) => {
      // Each node has at most one outgoing edge (simple linear / branching flow
      // is enough for the visual editor).
      const otherEdges = g.edges.filter((e) => e.from !== fromId);
      const edges = toId ? [...otherEdges, { from: fromId, to: toId }] : otherEdges;
      return { ...g, edges };
    });
  }

  const triggers = useMemo(() => nodeTypes.filter((n) => n.category === "Triggers"), [nodeTypes]);
  const actions = useMemo(() => nodeTypes.filter((n) => n.category === "Actions"), [nodeTypes]);
  const selectedNode = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) ?? null : null;
  const selectedMeta: NodeTypeMeta | undefined = selectedNode
    ? nodeTypes.find((t) => t.type === selectedNode.type)
    : undefined;

  return (
    <div>
      {/* Top bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to workflows">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-9 w-56 font-semibold sm:w-72"
            aria-label="Workflow name"
          />
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-3 py-1.5 text-xs">
            <span className="text-muted-foreground">{enabled ? "Enabled" : "Disabled"}</span>
            <Switch checked={enabled} onCheckedChange={toggleEnabled} aria-label="Toggle workflow enabled" />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { loadRuns(); setRunsOpen(true); }}>
            <History className="mr-1.5 h-3.5 w-3.5" /> Run history
          </Button>
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
            Save
          </Button>
          <Button size="sm" onClick={runNow} disabled={running}>
            {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
            Run now
          </Button>
          <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={deleteThis}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 3-column layout */}
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_320px]">
        {/* Palette */}
        <aside className="space-y-4">
          {([
            { cat: "Triggers" as const, list: triggers },
            { cat: "Actions" as const, list: actions },
          ]).map(({ cat, list }) => (
            <div key={cat}>
              <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                {cat}
              </h3>
              <div className="space-y-1.5">
                {list.map((n) => {
                  const Icon = iconFor(n.type);
                  return (
                    <button
                      key={n.type}
                      type="button"
                      onClick={() => addNode(n)}
                      className="flex w-full items-start gap-2 rounded-lg border border-border/60 p-2 text-left text-xs transition-colors hover:border-primary/40 hover:bg-accent/40"
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <div className="font-medium">{n.label}</div>
                        <div className="line-clamp-2 text-[10px] text-muted-foreground">{n.description}</div>
                      </div>
                    </button>
                  );
                })}
                {list.length === 0 && (
                  <p className="px-1 text-[10px] text-muted-foreground">Loading…</p>
                )}
              </div>
            </div>
          ))}
        </aside>

        {/* Canvas (vertical list of node cards) */}
        <section className="min-h-[400px] rounded-xl border border-dashed border-border/60 bg-card/30 p-4">
          {graph.nodes.length === 0 ? (
            <div className="flex h-full min-h-[380px] flex-col items-center justify-center text-center text-sm text-muted-foreground">
              <Workflow className="mb-2 h-8 w-8 text-muted-foreground/60" />
              <p className="font-medium">Empty canvas</p>
              <p className="mt-1 max-w-xs text-xs">
                Click a node type on the left to add it to the canvas. Then use each
                node&apos;s <b>Next</b> dropdown to chain them together.
              </p>
            </div>
          ) : (
            <ol className="space-y-2">
              {graph.nodes.map((node, idx) => {
                const meta = nodeTypes.find((n) => n.type === node.type);
                const Icon = iconFor(node.type);
                const nextEdge = graph.edges.find((e) => e.from === node.id);
                const selected = selectedNodeId === node.id;
                return (
                  <li key={node.id}>
                    <div
                      onClick={() => setSelectedNodeId(node.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === "Enter") setSelectedNodeId(node.id); }}
                      className={cn(
                        "cursor-pointer rounded-xl border p-4 transition-colors",
                        selected ? "border-primary bg-primary/5" : "border-border/60 hover:border-primary/40"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                #{idx + 1}
                              </span>
                              <h4 className="font-semibold">{meta?.label ?? node.type}</h4>
                              <Badge variant="outline" className="text-[9px]">
                                {meta?.category ?? "Node"}
                              </Badge>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">{summarizeConfig(node, meta)}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); deleteNode(node.id); }}
                          className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                          aria-label="Delete node"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      {/* Connect to next node */}
                      <div
                        className="mt-3 flex items-center gap-2 border-t border-border/40 pt-3 text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-muted-foreground">Next:</span>
                        <Select
                          value={nextEdge?.to ?? "none"}
                          onValueChange={(v) => setNextNode(node.id, v === "none" ? null : v)}
                        >
                          <SelectTrigger className="h-7 w-full text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">— end of chain —</SelectItem>
                            {graph.nodes
                              .filter((n) => n.id !== node.id)
                              .map((n) => {
                                const m = nodeTypes.find((t) => t.type === n.type);
                                return (
                                  <SelectItem key={n.id} value={n.id}>
                                    {m?.label ?? n.type}
                                  </SelectItem>
                                );
                              })}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {nextEdge && (
                      <div className="flex justify-center py-0.5" aria-hidden>
                        <ChevronRight className="h-4 w-4 rotate-90 text-muted-foreground/40" />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* Right config panel */}
        <aside className="rounded-xl border border-border/60 bg-card/30 p-4">
          {selectedNode ? (
            <NodeConfigForm
              key={selectedNode.id}
              node={selectedNode}
              meta={selectedMeta}
              onChange={(config) => updateConfig(selectedNode.id, config)}
            />
          ) : (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-center text-sm text-muted-foreground">
              <Workflow className="mb-2 h-8 w-8 text-muted-foreground/40" />
              <p className="font-medium">No node selected</p>
              <p className="mt-1 text-xs">Click a node on the canvas to edit its configuration.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Run history dialog */}
      <Dialog open={runsOpen} onOpenChange={setRunsOpen}>
        <DialogContent aria-describedby={undefined} className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Run history — {workflow.name}</DialogTitle>
            <DialogDescription>
              Recent execution runs with their status and per-node log. Refreshing…
            </DialogDescription>
          </DialogHeader>
          {runs.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No runs yet. Click <b>Run now</b> to execute this workflow.
            </p>
          ) : (
            <div className="space-y-3">
              {runs.map((r) => (
                <RunCard key={r.id} run={r} nodeTypes={nodeTypes} />
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─────────────────────────── node config form ───────────────────────────

function NodeConfigForm({
  node,
  meta,
  onChange,
}: {
  node: WorkflowNode;
  meta?: NodeTypeMeta;
  onChange: (config: Record<string, unknown>) => void;
}) {
  if (!meta) {
    return (
      <div>
        <h3 className="text-sm font-semibold">Unknown node</h3>
        <p className="mt-1 text-xs text-muted-foreground">Type: {node.type}</p>
      </div>
    );
  }

  const config = node.config ?? {};

  return (
    <div>
      <div className="mb-4">
        <h3 className="text-sm font-semibold">{meta.label}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{meta.description}</p>
        <p className="mt-1 font-mono text-[10px] text-muted-foreground/70">{node.type}</p>
      </div>
      {meta.configSchema.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
          This node has no configuration options.
        </p>
      ) : (
        <div className="space-y-3">
          {meta.configSchema.map((field) => {
            const value = config[field.name] ?? field.default ?? "";
            return (
              <div key={field.name} className="space-y-1.5">
                <Label className="text-xs">
                  {field.label}
                  {field.required && <span className="text-destructive"> *</span>}
                </Label>
                <ConfigFieldInput
                  field={field}
                  value={value}
                  onChange={(v) => onChange({ ...config, [field.name]: v })}
                />
                {field.help && <p className="text-[10px] text-muted-foreground">{field.help}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ConfigFieldInput({
  field,
  value,
  onChange,
}: {
  field: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  switch (field.type) {
    case "textarea":
      return (
        <Textarea
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          className="min-h-20 text-xs"
        />
      );
    case "select":
      return (
        <Select value={String(value ?? "")} onValueChange={onChange}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "boolean":
      return (
        <div className="pt-1">
          <Switch checked={Boolean(value)} onCheckedChange={(v) => onChange(v)} aria-label={field.label} />
        </div>
      );
    case "number":
      return (
        <Input
          type="number"
          value={typeof value === "number" ? value : value === "" ? "" : Number(value) || ""}
          min={field.min}
          max={field.max}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
          placeholder={field.placeholder}
          className="h-8 text-xs"
        />
      );
    case "string":
    default:
      return (
        <Input
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          className="h-8 text-xs"
        />
      );
  }
}

// ─────────────────────────── run card ───────────────────────────

function RunCard({ run, nodeTypes }: { run: WorkflowRun; nodeTypes: NodeTypeMeta[] }) {
  return (
    <div className="rounded-lg border border-border/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <StatusBadge status={run.status.toUpperCase()} />
        <span className="text-[11px] text-muted-foreground">
          {new Date(run.startedAt).toLocaleString()}
          {run.completedAt ? ` → ${new Date(run.completedAt).toLocaleTimeString()}` : " · running"}
        </span>
      </div>
      {run.error && (
        <p className="mt-2 rounded bg-destructive/10 p-2 text-xs text-destructive">{run.error}</p>
      )}
      {run.log.length > 0 && (
        <ol className="mt-3 space-y-1.5">
          {run.log.map((entry, i) => {
            const meta = nodeTypes.find((t) => t.type === entry.nodeType);
            return (
              <li key={i} className="flex items-center gap-2 text-xs">
                <StatusBadge status={entry.status.toUpperCase()} />
                <span className="font-mono">{meta?.label ?? entry.nodeType}</span>
                {entry.error && <span className="text-destructive">— {entry.error}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
