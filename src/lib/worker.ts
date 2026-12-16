import { db } from "@/lib/db";
import { processRenderJob, processPublishingJob, syncAnalytics } from "@/lib/pipeline/jobs";
import { runAutomationPipeline } from "@/lib/pipeline/automation";
import { executeWorkflow, cronMatchesNow } from "@/lib/workflow/engine";
import { publishCampaign } from "@/lib/marketing/publish";

const globalForWorker = globalThis as unknown as {
  spWorkerStarted?: boolean;
  spWorkerTimers?: NodeJS.Timeout[];
};

let renderBusy = false;
let publishBusy = false;
let tickCount = 0;

/** Reap jobs stuck in a transient state: a RUNNING render / UPLOADING /
 * PROCESSING publish whose worker process died (container restart, OOM, crash)
 * never flips it to FAILED, so the video stays "RENDERING" forever and the UI
 * button is permanently disabled (the "stuck on Render" bug). This runs every
 * ~5min (tick 100) and force-fails anything older than STALE_MS. */
const STALE_MS = 15 * 60 * 1000; // 15 minutes — renders/publishes never take this long

async function reapStaleJobs() {
  const cutoff = new Date(Date.now() - STALE_MS);
  try {
    // Stuck renders: RUNNING longer than STALE_MS → FAILED, and unblock the video.
    const stuckRenders = await db.renderJob.findMany({
      where: { status: "RUNNING", startedAt: { lt: cutoff } },
      select: { id: true, videoId: true },
    });
    for (const j of stuckRenders) {
      await db.renderJob.update({
        where: { id: j.id },
        data: { status: "FAILED", error: "Reaped: job exceeded 15min (worker likely restarted)", completedAt: new Date(), stage: "Reaped (stale)" },
      }).catch(() => {});
      if (j.videoId) {
        await db.video.update({
          where: { id: j.videoId },
          data: { status: "FAILED", statusMessage: "Render timed out — retry from Studio", progress: 0 },
        }).catch(() => {});
      }
    }
    if (stuckRenders.length) console.warn(`[worker/reaper] reaped ${stuckRenders.length} stale render job(s)`);

    // Stuck publishes: UPLOADING/PROCESSING longer than STALE_MS → FAILED.
    const stuckPublishes = await db.publishingJob.findMany({
      where: { uploadStatus: { in: ["UPLOADING", "PROCESSING"] }, startedAt: { lt: cutoff } },
      select: { id: true, videoId: true },
    });
    for (const j of stuckPublishes) {
      await db.publishingJob.update({
        where: { id: j.id },
        data: { uploadStatus: "FAILED", error: "Reaped: publish exceeded 15min (worker likely restarted)", completedAt: new Date(), attempts: { increment: 1 } },
      }).catch(() => {});
      if (j.videoId) {
        await db.video.update({
          where: { id: j.videoId },
          data: { statusMessage: "Publish timed out — retry", status: "READY" },
        }).catch(() => {});
      }
    }
    if (stuckPublishes.length) console.warn(`[worker/reaper] reaped ${stuckPublishes.length} stale publish job(s)`);
  } catch (e) {
    console.error("[worker/reaper]", e instanceof Error ? e.message : e);
  }
}

async function tick() {
  tickCount++;
  try {
    // Reap stuck jobs every ~5min (tick fires every 3s; 3 * 100 = 300s = 5min).
    if (tickCount % 100 === 0) {
      reapStaleJobs().catch((e) => console.error("[worker/reaper]", e.message));
    }

    // render queue: one job at a time (rendering is CPU heavy)
    if (!renderBusy) {
      const next = await db.renderJob.findFirst({
        where: { status: "QUEUED" },
        orderBy: { createdAt: "asc" },
      });
      if (next) {
        renderBusy = true;
        processRenderJob(next.id)
          .catch((e) => console.error("[worker/render]", e.message))
          .finally(() => { renderBusy = false; });
      }
    }

    // publishing queue: due jobs
    if (!publishBusy) {
      const next = await db.publishingJob.findFirst({
        where: {
          uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        },
        orderBy: { createdAt: "asc" },
      });
      if (next) {
        publishBusy = true;
        processPublishingJob(next.id)
          .catch((e) => console.error("[worker/publish]", e.message))
          .finally(() => { publishBusy = false; });
      }
    }

    // analytics sync every ~60s
    if (tickCount % 20 === 0) {
      syncAnalytics().catch((e) => console.error("[worker/analytics]", e.message));
    }

    // automation scheduler every ~45s: check each enabled rule against its schedule window
    if (tickCount % 15 === 0) {
      checkAutomationSchedule().catch((e) => console.error("[worker/automation]", e.message));
    }

    // workflow scheduler every ~60s: check enabled workflows with a trigger.schedule
    // node whose cron matches the current minute. (tick fires every 3s; 3 * 20 = 60s.)
    if (tickCount % 20 === 0) {
      checkWorkflowSchedules().catch((e) => console.error("[worker/workflows]", e.message));
    }

    // marketing campaign scheduler every ~60s: publish READY campaigns whose
    // scheduleAt has passed (one-shot — status moves to PUBLISHED/FAILED).
    if (tickCount % 20 === 0) {
      checkScheduledCampaigns().catch((e) => console.error("[worker/campaigns]", e.message));
    }
  } catch (e) {
    console.error("[worker]", e instanceof Error ? e.message : e);
  }
}

/** Is the automation rule due? day matches + within a 10-minute window after scheduleTime. */
async function checkAutomationSchedule() {
  const rules = await db.automationRule.findMany({ where: { enabled: true, running: false } });
  const now = new Date();
  const currentDay = now.getDay(); // 0=Sun
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  for (const rule of rules) {
    // respect pause
    if (rule.pausedAt) continue;
    const days = rule.scheduleDays.split(",").map((d) => parseInt(d.trim(), 10)).filter((d) => !isNaN(d));
    if (!days.includes(currentDay)) continue;

    const [hh, mm] = rule.scheduleTime.split(":").map((x) => parseInt(x, 10));
    if (isNaN(hh) || isNaN(mm)) continue;
    const scheduledMinutes = hh * 60 + mm;
    // due if we're within [scheduled, scheduled+10min] and haven't run since that window started
    const windowStart = new Date(now);
    windowStart.setHours(hh, mm, 0, 0);
    if (currentMinutes < scheduledMinutes || currentMinutes > scheduledMinutes + 10) continue;
    if (rule.lastRunAt && rule.lastRunAt >= windowStart) continue;

    runAutomationPipeline(rule.userId).catch((e) => console.error("[automation]", e.message));
  }
}

/**
 * Workflow cron scheduler — runs every ~60s. For each enabled workflow, finds
 * its `trigger.schedule` node(s), parses the cron expression's minute + hour
 * fields, and if the current time matches AND the workflow hasn't already run
 * this minute, kicks off `executeWorkflow`.
 *
 * The minute-level lastRunAt guard prevents duplicate runs when the worker
 * tick happens to fire twice within the same matched minute.
 */
async function checkWorkflowSchedules() {
  const workflows = await db.workflow.findMany({ where: { enabled: true } });
  const now = new Date();
  // 90s window — generous enough to never miss a minute even if the worker
  // tick drifts by a few seconds, but tight enough to avoid double-runs.
  const minWindowMs = 90 * 1000;

  for (const wf of workflows) {
    let graph: { nodes?: { type: string; config?: { cron?: string } }[] };
    try {
      graph = JSON.parse(wf.graph);
    } catch {
      continue;
    }
    const scheduleNodes = (graph.nodes ?? []).filter((n) => n.type === "trigger.schedule");
    if (scheduleNodes.length === 0) continue;

    const due = scheduleNodes.some((n) => {
      const cron = n.config?.cron;
      if (!cron) return false;
      return cronMatchesNow(cron, now);
    });
    if (!due) continue;

    // Skip if we already ran in the last 90s (same matched minute).
    if (wf.lastRunAt && now.getTime() - wf.lastRunAt.getTime() < minWindowMs) continue;

    console.log(`[worker/workflow] schedule due: "${wf.name}" (${wf.id})`);
    executeWorkflow(wf.id, wf.userId, { schedule: true, cron: now.toISOString() }).catch((e) =>
      console.error(`[worker/workflow] ${wf.id} failed:`, e instanceof Error ? e.message : e)
    );
  }
}

/**
 * Scheduled marketing campaigns — every ~60s, find READY campaigns whose
 * scheduleAt has passed and publish them across all selected platforms.
 */
async function checkScheduledCampaigns() {
  const due = await db.marketingCampaign.findMany({
    where: { status: "READY", scheduleAt: { lte: new Date() } },
    take: 5,
  });
  for (const c of due) {
    console.log(`[worker/campaigns] publishing scheduled campaign "${c.title}" (${c.id})`);
    publishCampaign(c.id).catch((e) =>
      console.error(`[worker/campaigns] ${c.id} failed:`, e instanceof Error ? e.message : e)
    );
  }
}

export function startWorker() {
  if (globalForWorker.spWorkerStarted) return;
  globalForWorker.spWorkerStarted = true;
  console.log("[worker] ShortsPilot background worker started (render/publish/analytics/automation/workflows/campaigns)");
  const t = setInterval(tick, 3000);
  globalForWorker.spWorkerTimers = [t];
  // first tick after a short delay to let the app settle
  setTimeout(tick, 2000);
}

/** Is the background worker loop running in this process? (Used by the
 *  /api/v1/worker health endpoint so the Studio can tell the user whether a
 *  stuck render is because the worker is down.) */
export function isWorkerAlive(): boolean {
  return Boolean(globalForWorker.spWorkerStarted && globalForWorker.spWorkerTimers?.length);
}

/** Force an immediate worker tick — used by POST /api/v1/worker to nudge a
 *  stuck render without waiting for the 3s interval. No-op if the worker
 *  hasn't started yet. */
export function forceTick() {
  if (globalForWorker.spWorkerStarted) {
    tick().catch((e) => console.error("[worker/force-tick]", e instanceof Error ? e.message : e));
  } else {
    startWorker();
  }
}
