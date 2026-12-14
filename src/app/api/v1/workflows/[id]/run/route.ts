import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { audit } from "@/lib/notify";
import { executeWorkflow } from "@/lib/workflow/engine";

/** POST /api/v1/workflows/[id]/run — manually trigger a workflow run.
 *
 * Returns 202 immediately; execution continues in the background and the run
 * log is updated as nodes complete. Poll GET /api/v1/workflows/[id]/runs for
 * the result.
 */
export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;

  const wf = await db.workflow.findUnique({ where: { id } });
  if (!wf || wf.userId !== user.id) throw new HttpError(404, "Workflow not found");

  // Fire-and-forget — the engine updates WorkflowRun.status as it goes.
  executeWorkflow(id, user.id, { manual: true }).catch((e) =>
    console.error("[workflow/run]", e instanceof Error ? e.message : e)
  );
  await audit(user, "workflow.run", "workflow", id);

  return ok({ started: true, workflowId: id }, 202);
});
