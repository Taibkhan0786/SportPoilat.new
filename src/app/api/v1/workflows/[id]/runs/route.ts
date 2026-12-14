import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, getPagination, safeJsonParse } from "@/lib/api";

/** GET /api/v1/workflows/[id]/runs — execution history for a workflow. */
export const GET = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const { skip, take, page } = getPagination(req.url);

  const wf = await db.workflow.findUnique({ where: { id } });
  if (!wf || wf.userId !== user.id) throw new HttpError(404, "Workflow not found");

  const where = { workflowId: id };
  const [runs, total] = await Promise.all([
    db.workflowRun.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip,
      take,
    }),
    db.workflowRun.count({ where }),
  ]);

  return ok({
    runs: runs.map((r) => ({ ...r, log: safeJsonParse(r.log, []) })),
    total,
    page,
  });
});
