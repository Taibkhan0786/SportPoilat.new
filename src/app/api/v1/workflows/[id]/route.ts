import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody, safeJsonParse } from "@/lib/api";
import { audit } from "@/lib/notify";
import { z } from "zod";

async function loadOwned(userId: string, id: string) {
  const wf = await db.workflow.findUnique({ where: { id } });
  if (!wf || wf.userId !== userId) throw new HttpError(404, "Workflow not found");
  return wf;
}

/** GET /api/v1/workflows/[id] — workflow detail with parsed graph + recent run. */
export const GET = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const wf = await loadOwned(user.id, id);
  const lastRun = await db.workflowRun.findFirst({
    where: { workflowId: id },
    orderBy: { startedAt: "desc" },
  });
  return ok({
    workflow: { ...wf, graph: safeJsonParse(wf.graph, { nodes: [], edges: [] }) },
    lastRun,
  });
});

const nodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});
const edgeSchema = z.object({ from: z.string().min(1), to: z.string().min(1) });

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).nullable().optional(),
  // Accept graph as either a parsed object OR a JSON string (UI may send either)
  graph: z.union([
    z.object({ nodes: z.array(nodeSchema), edges: z.array(edgeSchema) }),
    z.string(),
  ]).optional(),
  enabled: z.boolean().optional(),
});

/** PATCH /api/v1/workflows/[id] — update name/description/graph/enabled. */
export const PATCH = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  await loadOwned(user.id, id);

  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.description !== undefined) data.description = body.description;
  if (body.enabled !== undefined) data.enabled = body.enabled;
  if (body.graph !== undefined) {
    // Normalize: string → parse; object → use as-is
    const g = typeof body.graph === "string" ? safeJsonParse(body.graph, { nodes: [], edges: [] }) : body.graph;
    data.graph = JSON.stringify(g);
  }

  const wf = await db.workflow.update({ where: { id }, data });
  await audit(user, "workflow.update", "workflow", id, {
    name: body.name,
    enabled: body.enabled,
    graphUpdated: body.graph !== undefined,
  });
  return ok({ workflow: { ...wf, graph: safeJsonParse(wf.graph, { nodes: [], edges: [] }) } });
});

/** DELETE /api/v1/workflows/[id] — remove a workflow (cascades to runs). */
export const DELETE = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  await loadOwned(user.id, id);
  await db.workflow.delete({ where: { id } });
  await audit(user, "workflow.delete", "workflow", id);
  return ok({ success: true });
});
