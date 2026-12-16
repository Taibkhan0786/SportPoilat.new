import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { startWorker, isWorkerAlive, forceTick } from "@/lib/worker";

/**
 * GET /api/v1/worker — worker health + queue depths. Any signed-in user can
 * call this (the Studio uses it to show "worker is alive" + diagnose a stuck
 * render). Also ensures the worker is started (defensive: instrumentation may
 * not have fired on some hosts).
 */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  startWorker(); // ensure worker is alive even without instrumentation
  const [renderQueued, renderRunning, publishPending, published, stuckRenders, stuckPublishes] = await Promise.all([
    db.renderJob.count({ where: { status: "QUEUED" } }),
    db.renderJob.count({ where: { status: "RUNNING" } }),
    db.publishingJob.count({ where: { uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] } } }),
    db.video.count({ where: { status: "PUBLISHED" } }),
    db.renderJob.count({
      where: { status: "RUNNING", startedAt: { lt: new Date(Date.now() - 15 * 60 * 1000) } },
    }),
    db.publishingJob.count({
      where: { uploadStatus: { in: ["UPLOADING", "PROCESSING"] }, updatedAt: { lt: new Date(Date.now() - 15 * 60 * 1000) } },
    }),
  ]);
  return ok({
    worker: isWorkerAlive() ? "running" : "starting",
    queues: { renderQueued, renderRunning, publishPending, publishedVideos: published, stuckRenders, stuckPublishes },
    time: new Date().toISOString(),
  });
});

/**
 * POST /api/v1/worker — force an immediate worker tick. Use this when a render
 * seems stuck because the 3s tick hasn't fired (rare, but can happen if the
 * event loop is blocked). Returns immediately; the tick runs async.
 */
export const POST = handler(async (req: NextRequest) => {
  await requireUser(req);
  startWorker();
  forceTick();
  return ok({ forced: true, message: "Worker tick triggered — a QUEUED render will be picked up within seconds." });
});
