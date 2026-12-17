/**
 * Workflow execution engine.
 *
 * A workflow is a JSON graph stored on `Workflow.graph`:
 *   { nodes: [{id,type,config,x,y}], edges: [{from,to}] }
 *
 * `executeWorkflow` walks the graph in topological order from the trigger
 * nodes, runs each action node's handler, threads an accumulated `context`
 * object between nodes, and writes a step-by-step log to `WorkflowRun.log`.
 *
 * Resilience: each node handler is wrapped in try/catch — a node failing logs
 * the error and marks the run FAILED, but the process never crashes.
 */

import { db } from "@/lib/db";
import { chatJson } from "@/lib/ai/llm";
import { generateIdeas, generateScript, generateMetadata, type IdeaResult, type SceneSpec, type ScriptSpec } from "@/lib/engine/content";
import { generateVoiceoverForScenes } from "@/lib/pipeline/voice";
import { generateVisualsForScenes } from "@/lib/pipeline/visuals";
import { processRenderJob, processPublishingJob } from "@/lib/pipeline/jobs";
import { chargeCredits, logUsage, releaseCredits } from "@/lib/usage";
import { notify } from "@/lib/notify";
import { safeJsonParse } from "@/lib/api";

// ── Graph types ───────────────────────────────────────────────────────────

export type WorkflowNode = {
  id: string;
  type: string;
  config?: Record<string, unknown>;
  x?: number;
  y?: number;
};

export type WorkflowEdge = { from: string; to: string };

export type WorkflowGraph = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

// ── Context (the data that flows between nodes) ───────────────────────────

export type WorkflowContext = {
  /** accumulated content ideas (from generate_idea) */
  ideas: IdeaResult[];
  /** the idea the ai_decide node picked (if any) */
  selectedIdea?: IdeaResult;
  /** script spec produced by generate_script */
  script?: ScriptSpec;
  /** db row id of the persisted script (so render can find it) */
  scriptId?: string;
  /** voiceover output */
  voiceover?: { fullAudioUrl: string; duration: number; sceneAudio: { sceneNumber: number; url: string; duration: number }[] };
  /** visuals keyed by scene number */
  visuals?: { sceneNumber: number; url: string; prompt: string }[];
  /** the rendered video (db row id + url) */
  videoId?: string;
  videoUrl?: string;
  /** publishing job ids created by publish_* nodes */
  publishingJobIds?: string[];
  /** ISO time of a queued (scheduled) publish, if a publish node deferred it */
  scheduledPublishAt?: string;
  /** any free-form data the trigger passed in (e.g. idea_generated trigger) */
  triggerData?: Record<string, unknown>;
};

// ── Log types ─────────────────────────────────────────────────────────────

export type NodeLogStatus = "running" | "success" | "failed" | "skipped";

export type NodeLog = {
  nodeId: string;
  nodeType: string;
  status: NodeLogStatus;
  startedAt: string;
  completedAt?: string;
  output?: unknown;
  error?: string;
};

// ── Helpers ───────────────────────────────────────────────────────────────

function parseGraph(raw: string): WorkflowGraph {
  const g = safeJsonParse<WorkflowGraph>(raw, { nodes: [], edges: [] });
  if (!g.nodes) g.nodes = [];
  if (!g.edges) g.edges = [];
  return g;
}

/** Topological sort starting from trigger nodes. Falls back to graph order
 *  if there are cycles (skips cycle members to keep the run going). */
function topoSort(graph: WorkflowGraph): WorkflowNode[] {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of graph.nodes) {
    incoming.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
    outgoing.get(e.from)?.push(e.to);
  }
  // Start from trigger nodes (and any node with no incoming edges).
  const queue: string[] = [];
  for (const n of graph.nodes) {
    const isIncomingZero = (incoming.get(n.id) ?? 0) === 0;
    const isTrigger = n.type.startsWith("trigger.");
    if (isIncomingZero || isTrigger) queue.push(n.id);
  }
  const ordered: WorkflowNode[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.get(id);
    if (node) ordered.push(node);
    for (const next of outgoing.get(id) ?? []) {
      const left = (incoming.get(next) ?? 1) - 1;
      incoming.set(next, left);
      if (left <= 0) queue.push(next);
    }
  }
  // Any unseen nodes (cycles / disconnected) appended in original order so
  // they still get a chance to execute instead of being silently dropped.
  for (const n of graph.nodes) if (!seen.has(n.id)) ordered.push(n);
  return ordered;
}

/** Find the trigger node whose type matches one of the given prefixes.
 *  Returns the first match (or undefined). */
function findTrigger(graph: WorkflowGraph, types: string[]): WorkflowNode | undefined {
  return graph.nodes.find((n) => types.includes(n.type));
}

// ── User profile defaults ─────────────────────────────────────────────────

async function loadProfileDefaults(userId: string) {
  const [profile, channel] = await Promise.all([
    db.userProfile.findUnique({ where: { userId } }),
    db.youTubeChannel.findFirst({ where: { userId, status: "CONNECTED" }, orderBy: { connectedAt: "asc" } }),
  ]);
  return {
    niche: profile?.niche || "general knowledge",
    language: profile?.language || "English",
    voice: profile?.voiceId || "tongtong",
    speed: profile?.voiceSpeed || 1.0,
    style: profile?.visualStyle || "cinematic",
    tone: profile?.scriptStyle || "educational",
    audience: profile?.audience || "general audience",
    channelId: channel?.id,
  };
}

// ── Per-node handlers ─────────────────────────────────────────────────────

async function handleGenerateIdea(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  const cfg = node.config ?? {};
  const niche = String(cfg.niche || defaults.niche);
  const count = Math.max(1, Math.min(10, Number(cfg.count ?? 3)));
  const language = String(cfg.language || defaults.language);
  const research = cfg.research !== false;
  const customTopic = cfg.topic ? String(cfg.topic) : undefined;

  await chargeCredits(userId, "idea", `Workflow: generate ideas — ${niche}`);
  const { ideas, sources } = await generateIdeas({ niche, language, count, research, customTopic });
  await logUsage(userId, "llm", "idea", { estimatedCost: 1 });

  // Persist each idea so the user sees them in the Ideas tab.
  for (const idea of ideas) {
    await db.contentIdea.create({
      data: {
        userId,
        channelId: defaults.channelId,
        topic: idea.topic,
        hook: idea.hook,
        angle: idea.angle,
        language,
        duration: idea.duration,
        sources: JSON.stringify(sources),
        status: "PENDING",
        score: idea.score,
      },
    });
  }
  ctx.ideas = ideas;
  return { ideas };
}

async function handleAiDecide(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext
): Promise<Partial<WorkflowContext>> {
  const cfg = node.config ?? {};
  const prompt = String(cfg.prompt || "Pick the best idea based on hook strength and trend alignment.");

  if (!ctx.ideas || ctx.ideas.length === 0) {
    // Nothing to decide on — pass through unchanged.
    return {};
  }

  await chargeCredits(userId, "metadata", "Workflow: AI decide");
  const result = await chatJson<{ chosenIndex: number; reason: string }>(
    [
      {
        role: "assistant",
        content:
          "You are an AI production assistant inside a workflow engine. Inspect the candidate content ideas and pick the SINGLE best one to produce next. Respond ONLY with valid JSON: {\"chosenIndex\": number, \"reason\": string}",
      },
      {
        role: "user",
        content: `${prompt}\n\nCandidate ideas (JSON):\n${JSON.stringify(ctx.ideas, null, 2)}`,
      },
    ],
    { retries: 2, temperature: 0.4 }
  );
  await logUsage(userId, "llm", "ai_decide", { estimatedCost: 0.5 });

  const idx = Math.max(0, Math.min(ctx.ideas.length - 1, Math.floor(Number(result.chosenIndex) || 0)));
  const selectedIdea = ctx.ideas[idx];
  ctx.selectedIdea = selectedIdea;
  return { selectedIdea };
}

/** Parse a custom-script text block into scenes: blank lines separate scenes;
 *  a single paragraph becomes one scene. No LLM needed — the user's text is
 *  used as-is (narration), with lightweight caption/visual prompts derived. */
function scriptSpecFromCustomText(raw: string): ScriptSpec & { estimatedDuration: number } {
  const blocks = raw
    .split(/\n\s*\n/) // blank line = scene boundary
    .map((b) => b.trim())
    .filter(Boolean);
  const lines = blocks.length > 1 ? blocks : raw.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const scenes: SceneSpec[] = lines.map((narration, i) => ({
    sceneNumber: i + 1,
    narration,
    visualPrompt: narration.slice(0, 160),
    caption: narration.length > 70 ? narration.slice(0, 70).trimEnd() + "…" : narration,
  }));
  const hook = lines[0]?.split(/[.!?]/)[0]?.slice(0, 100) || "Custom script";
  const cta = lines.length > 1 ? lines[lines.length - 1].slice(0, 120) : "";
  // rough spoken-word pacing: ~2.5 words/sec → estimated duration (seconds)
  const words = lines.reduce((n, l) => n + l.split(/\s+/).length, 0);
  const estimatedDuration = Math.max(15, Math.round(words / 2.5));
  return {
    hook,
    scenes,
    cta,
    warnings: ["Custom script used as-is — review captions and visual prompts before rendering."],
    estimatedDuration,
  } as ScriptSpec;
}

async function handleGenerateScript(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  const cfg = node.config ?? {};
  const source = String(cfg.source || "generate");
  const customRaw = String(cfg.customScript || "").trim();

  // ── Custom mode: the user's own script, used verbatim (no topic needed) ──
  if (source === "custom" && customRaw) {
    const spec = scriptSpecFromCustomText(customRaw);
    const duration = Math.max(15, Math.min(600, Number(cfg.duration ?? spec.estimatedDuration ?? 45)));
    const language = String(cfg.language || defaults.language);
    const topic = cfg.topic ? String(cfg.topic) : spec.hook || "Custom script";

    const script = await db.script.create({
      data: {
        userId,
        topic,
        language,
        tone: "custom",
        duration,
        hook: spec.hook,
        scenes: JSON.stringify(spec.scenes),
        cta: spec.cta,
        status: "APPROVED",
        model: "workflow-custom",
        warnings: JSON.stringify(spec.warnings ?? []),
      },
    });
    ctx.script = spec;
    ctx.scriptId = script.id;
    return { script: spec, scriptId: script.id };
  }

  // ── AI mode (default) ──
  const topic = cfg.topic
    ? String(cfg.topic)
    : ctx.selectedIdea?.topic || ctx.ideas?.[0]?.topic;
  if (!topic) throw new Error("No topic available — generate ideas first, set a topic in the node config, or switch source to Custom and paste your script.");

  const tone = String(cfg.tone || defaults.tone);
  const duration = Math.max(15, Math.min(600, Number(cfg.duration ?? 45)));
  const language = String(cfg.language || defaults.language);
  const niche = defaults.niche;
  const audience = defaults.audience;

  await chargeCredits(userId, "script", `Workflow: script — ${topic}`);
  const spec = await generateScript({ topic, language, tone, duration, audience, niche });
  await logUsage(userId, "llm", "script", { estimatedCost: 2 });

  // Persist the script.
  const script = await db.script.create({
    data: {
      userId,
      topic,
      language,
      tone,
      duration,
      hook: spec.hook,
      scenes: JSON.stringify(spec.scenes),
      cta: spec.cta,
      status: "APPROVED",
      model: "workflow",
      warnings: JSON.stringify(spec.warnings ?? []),
    },
  });
  ctx.script = spec;
  ctx.scriptId = script.id;
  return { script: spec, scriptId: script.id };
}

async function handleGenerateVoice(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  if (!ctx.script || !ctx.script.scenes) throw new Error("No script in context — run generate_script first.");
  const cfg = node.config ?? {};
  const voice = String(cfg.voice || defaults.voice);
  const speed = Math.max(0.5, Math.min(2, Number(cfg.speed ?? defaults.speed)));

  await chargeCredits(userId, "voiceover", `Workflow: voiceover — ${ctx.script.hook}`);
  const vo = await generateVoiceoverForScenes({
    narrations: ctx.script.scenes.map((s) => s.narration),
    voice,
    speed,
  });
  await logUsage(userId, "tts", "voiceover", { units: ctx.script.scenes.length, estimatedCost: 4 });

  // Persist the voiceover record.
  if (ctx.scriptId) {
    await db.voiceover.create({
      data: {
        scriptId: ctx.scriptId,
        provider: "zai-tts",
        voiceId: voice,
        speed,
        audioUrl: vo.fullAudioUrl,
        duration: vo.duration,
        cost: 4,
        status: "READY",
        sceneAudio: JSON.stringify(vo.sceneAudio),
      },
    });
  }
  ctx.voiceover = vo;
  return { voiceover: vo };
}

async function handleGenerateVisuals(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  if (!ctx.script || !ctx.script.scenes) throw new Error("No script in context — run generate_script first.");
  const cfg = node.config ?? {};
  const style = String(cfg.style || defaults.style);

  const scenes = ctx.script.scenes;
  const credits = scenes.length * 1.5;
  await chargeCredits(userId, "visual_per_scene", `Workflow: visuals — ${ctx.script.hook}`, undefined, scenes.length);
  const { visuals } = await generateVisualsForScenes({
    prompts: scenes.map((s) => ({ sceneNumber: s.sceneNumber, visualPrompt: s.visualPrompt, narration: s.narration, caption: s.caption })),
    style,
    topic: ctx.script.hook,
  });
  await logUsage(userId, "image", "visual", { units: visuals.length, estimatedCost: credits });

  // Persist each visual as a MediaAsset.
  for (const v of visuals) {
    await db.mediaAsset.create({
      data: {
        userId,
        scriptId: ctx.scriptId,
        type: "image",
        sceneNumber: v.sceneNumber,
        source: "generated",
        provider: "zai-image",
        assetUrl: v.url,
        prompt: v.prompt,
      },
    });
  }
  ctx.visuals = visuals;
  return { visuals };
}

async function handleRenderVideo(
  userId: string,
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  if (!ctx.script || !ctx.voiceover || !ctx.visuals) {
    throw new Error("Render needs script + voiceover + visuals in context first.");
  }
  const cfg = node.config ?? {};
  const motionMode = String(cfg.motionMode || "fast");

  // Build metadata (best-effort; not fatal if it fails).
  let meta = { title: ctx.script.hook || ctx.selectedIdea?.topic || "Workflow Short", description: "", hashtags: [] as string[], tags: [] as string[] };
  try {
    meta = await generateMetadata({
      title: ctx.selectedIdea?.topic || ctx.script.hook,
      topic: `${ctx.script.hook} ${ctx.script.cta}`,
      language: String(ctx.script.scenes[0]?.caption || "English"),
    });
  } catch (e) {
    console.error("[workflow/render] metadata failed:", e instanceof Error ? e.message : e);
  }

  await chargeCredits(userId, "render", `Workflow: render — ${meta.title}`);

  // Create the Video row + scenes.
  const video = await db.video.create({
    data: {
      userId,
      channelId: defaults.channelId,
      scriptId: ctx.scriptId,
      title: meta.title,
      description: meta.description,
      hashtags: meta.hashtags.join(" "),
      tags: meta.tags.join(","),
      status: "DRAFT",
      statusMessage: "Workflow: queued for render",
      audioUrl: ctx.voiceover.fullAudioUrl,
      duration: ctx.voiceover.duration,
    },
  });

  const visualMap = new Map((ctx.visuals ?? []).map((v) => [v.sceneNumber, v.url]));
  const audioMap = new Map(ctx.voiceover.sceneAudio.map((a) => [a.sceneNumber, a]));
  let t = 0;
  for (const s of ctx.script.scenes) {
    const a = audioMap.get(s.sceneNumber);
    const start = t;
    const end = t + (a?.duration ?? 0);
    t = end;
    await db.videoScene.create({
      data: {
        videoId: video.id,
        sceneNumber: s.sceneNumber,
        narration: s.narration,
        assetUrl: visualMap.get(s.sceneNumber) ?? "",
        audioUrl: a?.url ?? "",
        caption: s.caption,
        motionPrompt: s.motion || null,
        startTime: start,
        endTime: end,
      },
    });
  }

  // Queue the render job and process it synchronously (inline).
  const job = await db.renderJob.create({
    data: { videoId: video.id, status: "QUEUED", motionMode },
  });
  await processRenderJob(job.id);

  // Reload to pick up the final URL/status.
  const finalVideo = await db.video.findUnique({ where: { id: video.id } });
  ctx.videoId = video.id;
  ctx.videoUrl = finalVideo?.videoUrl ?? undefined;
  return { videoId: video.id, videoUrl: finalVideo?.videoUrl ?? undefined };
}

/** Resolve a publish-time config value: "HH:MM" → next occurrence (today, or
 *  tomorrow if already past); anything else parsed as a date; null if absent. */
function resolveScheduledAt(input: string | undefined): Date | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (hhmm) {
    const h = Math.max(0, Math.min(23, parseInt(hhmm[1], 10)));
    const m = Math.max(0, Math.min(59, parseInt(hhmm[2], 10)));
    const at = new Date();
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1); // next occurrence
    return at;
  }
  const parsed = new Date(raw);
  return isNaN(parsed.getTime()) ? null : parsed;
}

async function handlePublish(
  userId: string,
  platform: "youtube" | "instagram",
  node: WorkflowNode,
  ctx: WorkflowContext,
  defaults: Awaited<ReturnType<typeof loadProfileDefaults>>
): Promise<Partial<WorkflowContext>> {
  if (!ctx.videoId) throw new Error("No video in context — run render_video first.");
  const video = await db.video.findUnique({ where: { id: ctx.videoId } });
  if (!video) throw new Error("Video not found");
  if (!video.videoUrl) throw new Error("Video has no rendered file yet");

  const cfg = node.config ?? {};
  const scheduledMode = String(cfg.publishMode || "immediate") === "scheduled";
  const scheduledAt = scheduledMode ? resolveScheduledAt(String(cfg.scheduledTime ?? "")) : null;
  // "due" = more than a minute in the future → queue for the worker instead of
  // publishing inline (matches the Studio schedule behavior).
  const due = scheduledAt && scheduledAt.getTime() > Date.now() + 60_000;

  // Make sure the video is in a publishable state (SCHEDULED when queued for later).
  const targetStatus = due ? "SCHEDULED" : "APPROVED";
  if (video.status !== "APPROVED" && video.status !== "SCHEDULED" && video.status !== "PUBLISHED") {
    await db.video.update({
      where: { id: video.id },
      data: { status: targetStatus, ...(due ? { scheduledAt } : {}) },
    });
  }

  await chargeCredits(userId, "publish", `Workflow: publish ${platform}${due ? " (scheduled)" : ""} — ${video.title}`);

  // De-dup: reuse any prior DONE publishing job for this video + platform.
  const prior = await db.publishingJob.findFirst({
    where: { videoId: video.id, uploadStatus: "DONE", platform },
  });
  const jobId =
    prior?.id ??
    (
      await db.publishingJob.create({
        data: {
          videoId: video.id,
          channelId: defaults.channelId,
          platform,
          uploadStatus: "PENDING",
          scheduledAt: due ? scheduledAt : null,
          idempotencyKey: `${video.id}:${platform}${due ? `:${scheduledAt?.toISOString()}` : ""}`,
        },
      })
    ).id;

  // Immediate → run inline so the publish finishes within this request.
  // Scheduled → the worker picks it up when the time arrives (processPublishingJob
  // skips not-yet-due jobs, and the worker queue only claims due ones).
  if (!due) await processPublishingJob(jobId);

  ctx.publishingJobIds = [...(ctx.publishingJobIds ?? []), jobId];
  return { publishingJobIds: ctx.publishingJobIds, ...(due ? { scheduledPublishAt: scheduledAt!.toISOString() } : {}) };
}

// ── Main entry point ─────────────────────────────────────────────────────

/**
 * Execute a workflow: load its graph, topo-sort, run each node in order,
 * thread the context object between them, and write a per-step log to the
 * WorkflowRun row. Returns the final WorkflowRun row (reloaded so the log
 * reflects the final state).
 */
export async function executeWorkflow(
  workflowId: string,
  userId: string,
  triggerData?: Record<string, unknown>
) {
  const workflow = await db.workflow.findUnique({ where: { id: workflowId } });
  if (!workflow) throw new Error(`Workflow ${workflowId} not found`);
  if (workflow.userId !== userId) throw new Error("Workflow not owned by user");

  const graph = parseGraph(workflow.graph);
  if (graph.nodes.length === 0) throw new Error("Workflow graph is empty");

  // Create the run record.
  const run = await db.workflowRun.create({
    data: {
      workflowId,
      status: "RUNNING",
      log: JSON.stringify([]),
    },
  });
  await db.workflow.update({
    where: { id: workflowId },
    data: { lastRunAt: new Date(), lastRunStatus: "running", lastRunError: null },
  });

  const log: NodeLog[] = [];
  const ctx: WorkflowContext = { ideas: [], triggerData };

  let defaults: Awaited<ReturnType<typeof loadProfileDefaults>>;
  try {
    defaults = await loadProfileDefaults(userId);
  } catch (e) {
    defaults = {
      niche: "general knowledge",
      language: "English",
      voice: "tongtong",
      speed: 1,
      style: "cinematic",
      tone: "educational",
      audience: "general audience",
      channelId: undefined,
    };
    console.error("[workflow] profile load failed, using defaults:", e instanceof Error ? e.message : e);
  }

  const appendLog = (entry: NodeLog) => {
    log.push(entry);
    db.workflowRun
      .update({ where: { id: run.id }, data: { log: JSON.stringify(log) } })
      .catch((e) => console.error("[workflow/log]", e instanceof Error ? e.message : e));
  };

  // If trigger.idea_generated fired with an idea payload, seed context.
  const ideaTrigger = findTrigger(graph, ["trigger.idea_generated"]);
  if (ideaTrigger && triggerData?.idea && typeof triggerData.idea === "object") {
    ctx.ideas = [triggerData.idea as IdeaResult];
    ctx.selectedIdea = triggerData.idea as IdeaResult;
  }

  const ordered = topoSort(graph);
  let failed = false;
  let lastError: string | null = null;

  for (const node of ordered) {
    // Triggers themselves don't do work — they only gate the start of the run.
    if (node.type.startsWith("trigger.")) {
      appendLog({
        nodeId: node.id,
        nodeType: node.type,
        status: "success",
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        output: { trigger: true },
      });
      continue;
    }

    // If a previous node failed, skip remaining nodes but record them as skipped.
    if (failed) {
      appendLog({
        nodeId: node.id,
        nodeType: node.type,
        status: "skipped",
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      });
      continue;
    }

    const startedAt = new Date().toISOString();
    appendLog({ nodeId: node.id, nodeType: node.type, status: "running", startedAt });

    try {
      let patch: Partial<WorkflowContext> = {};
      switch (node.type) {
        case "action.generate_idea":
          patch = await handleGenerateIdea(userId, node, ctx, defaults);
          break;
        case "action.ai_decide":
          patch = await handleAiDecide(userId, node, ctx);
          break;
        case "action.generate_script":
          patch = await handleGenerateScript(userId, node, ctx, defaults);
          break;
        case "action.generate_voice":
          patch = await handleGenerateVoice(userId, node, ctx, defaults);
          break;
        case "action.generate_visuals":
          patch = await handleGenerateVisuals(userId, node, ctx, defaults);
          break;
        case "action.render_video":
          patch = await handleRenderVideo(userId, node, ctx, defaults);
          break;
        case "action.publish_youtube":
          patch = await handlePublish(userId, "youtube", node, ctx, defaults);
          break;
        case "action.publish_instagram":
          patch = await handlePublish(userId, "instagram", node, ctx, defaults);
          break;
        default:
          throw new Error(`Unknown node type: ${node.type}`);
      }
      // Merge handler output into context (handlers also mutate ctx directly,
      // but returning a patch makes the output explicit + loggable).
      Object.assign(ctx, patch);

      appendLog({
        nodeId: node.id,
        nodeType: node.type,
        status: "success",
        startedAt,
        completedAt: new Date().toISOString(),
        output: summarize(patch),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 500) : String(e);
      console.error(`[workflow] node ${node.id} (${node.type}) failed:`, message);
      failed = true;
      lastError = message;
      appendLog({
        nodeId: node.id,
        nodeType: node.type,
        status: "failed",
        startedAt,
        completedAt: new Date().toISOString(),
        error: message,
      });

      // Try to refund the last-charged operation on this node (best-effort).
      try {
        await releaseCredits(userId, 1, `Workflow node failed refund — ${node.type}`, run.id);
      } catch {
        /* ignore — admin users are never charged anyway */
      }
    }
  }

  const finalStatus = failed ? "FAILED" : "SUCCESS";
  await db.workflowRun.update({
    where: { id: run.id },
    data: {
      status: finalStatus,
      log: JSON.stringify(log),
      error: lastError,
      completedAt: new Date(),
    },
  });
  await db.workflow.update({
    where: { id: workflowId },
    data: {
      lastRunStatus: finalStatus.toLowerCase(),
      lastRunError: lastError,
      runCount: { increment: 1 },
    },
  });

  // Notify the user about the result (best-effort).
  try {
    if (finalStatus === "SUCCESS") {
      await notify(
        userId,
        "info",
        `Workflow finished: ${workflow.name}`,
        "All nodes completed successfully.",
        { workflowId, runId: run.id },
        `workflows:${workflowId}`
      );
    } else {
      await notify(
        userId,
        "generation_failed",
        `Workflow failed: ${workflow.name}`,
        lastError ?? "An error occurred during execution.",
        { workflowId, runId: run.id },
        `workflows:${workflowId}`
      );
    }
  } catch {
    /* notifications are best-effort */
  }

  return await db.workflowRun.findUnique({ where: { id: run.id } });
}

/** Reduce a context patch to a small, log-friendly summary (no big arrays). */
function summarize(patch: Partial<WorkflowContext>): unknown {
  const out: Record<string, unknown> = {};
  if (patch.ideas) out.ideas = (patch.ideas as IdeaResult[]).length;
  if (patch.selectedIdea) out.selectedIdea = (patch.selectedIdea as IdeaResult).topic;
  if (patch.script) out.script = { hook: (patch.script as ScriptSpec).hook, scenes: (patch.script as ScriptSpec).scenes.length };
  if (patch.scriptId) out.scriptId = patch.scriptId;
  if (patch.voiceover) out.voiceover = { duration: (patch.voiceover as WorkflowContext["voiceover"])?.duration };
  if (patch.visuals) out.visuals = (patch.visuals as NonNullable<WorkflowContext["visuals"]>).length;
  if (patch.videoId) out.videoId = patch.videoId;
  if (patch.videoUrl) out.videoUrl = patch.videoUrl;
  if (patch.publishingJobIds) out.publishingJobIds = patch.publishingJobIds;
  if (patch.scheduledPublishAt) out.scheduledPublishAt = patch.scheduledPublishAt;
  return out;
}

// ── Cron helper for the worker scheduler ──────────────────────────────────

/**
 * Very simple cron matcher — parses the first two fields (minute + hour) of a
 * 5-field cron expression and returns true if `now` matches. The remaining
 * fields (day-of-month, month, day-of-week) are accepted but ignored, matching
 * the project spec ("simple check — compare hour/minute").
 *
 * Examples:
 *   - "* * * * *"    matches every minute
 *   - "0 9 * * *"    matches 09:00 every day
 *   - "0,15,30,45 * * * *" matches every 15 minutes
 *   - a step like star-slash-15 in the minute field also works
 */
export function cronMatchesNow(cron: string, now: Date = new Date()): boolean {
  const parts = cron.trim().split(/\s+/);
  if (parts.length < 2) return false;
  const [minField, hourField] = parts;
  const minute = now.getMinutes();
  const hour = now.getHours();

  const matchesField = (field: string, value: number, max: number): boolean => {
    if (field === "*") return true;
    // step: */N
    const stepMatch = field.match(/^\*\/(\d+)$/);
    if (stepMatch) {
      const step = parseInt(stepMatch[1], 10);
      return step > 0 && value % step === 0;
    }
    // range or list: 1,3,5 / 0-30
    const items = field.split(",");
    for (const item of items) {
      const rangeMatch = item.match(/^(\d+)-(\d+)$/);
      if (rangeMatch) {
        const lo = parseInt(rangeMatch[1], 10);
        const hi = parseInt(rangeMatch[2], 10);
        if (value >= lo && value <= hi) return true;
        continue;
      }
      const stepRangeMatch = item.match(/^(\d+)-(\d+)\/(\d+)$/);
      if (stepRangeMatch) {
        const lo = parseInt(stepRangeMatch[1], 10);
        const hi = parseInt(stepRangeMatch[2], 10);
        const step = parseInt(stepRangeMatch[3], 10);
        for (let v = lo; v <= hi; v += step) if (v === value) return true;
        continue;
      }
      const n = parseInt(item, 10);
      if (!isNaN(n) && n === value) return true;
    }
    void max;
    return false;
  };

  return matchesField(minField, minute, 59) && matchesField(hourField, hour, 23);
}
