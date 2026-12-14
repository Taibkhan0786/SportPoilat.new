import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok, parseBody, getPagination, safeJsonParse } from "@/lib/api";
import { audit } from "@/lib/notify";
import { z } from "zod";

/** GET /api/v1/workflows — list the authenticated user's workflows. */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const { skip, take, page } = getPagination(req.url);
  const where = { userId: user.id };
  const [workflows, total] = await Promise.all([
    db.workflow.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip,
      take,
    }),
    db.workflow.count({ where }),
  ]);
  // Surface the parsed graph alongside the stored JSON string for convenience.
  return ok({
    workflows: workflows.map((w) => ({ ...w, graph: safeJsonParse(w.graph, { nodes: [], edges: [] }) })),
    total,
    page,
  });
});

const nodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

const edgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

const createSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  // Accept graph as either a parsed object OR a JSON string (UI may send either)
  graph: z.union([
    z.object({ nodes: z.array(nodeSchema), edges: z.array(edgeSchema) }),
    z.string(),
  ]).optional(),
  enabled: z.boolean().optional(),
});

/** POST /api/v1/workflows — create a new workflow graph. */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, createSchema);

  // Normalize graph: string → parse; object → use as-is; missing → empty
  let graph: { nodes: unknown[]; edges: unknown[] };
  if (!body.graph) {
    graph = { nodes: [], edges: [] };
  } else if (typeof body.graph === "string") {
    graph = safeJsonParse(body.graph, { nodes: [], edges: [] });
  } else {
    graph = body.graph;
  }
  const workflow = await db.workflow.create({
    data: {
      userId: user.id,
      name: body.name,
      description: body.description,
      graph: JSON.stringify(graph),
      enabled: body.enabled ?? false,
    },
  });
  await audit(user, "workflow.create", "workflow", workflow.id, { name: body.name });
  return ok({ workflow: { ...workflow, graph } }, 201);
});
