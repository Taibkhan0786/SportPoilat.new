import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { NODE_TYPES, TRIGGER_TYPES, ACTION_TYPES } from "@/lib/workflow/nodes";

/** GET /api/v1/workflows/node-types — node type metadata for the visual designer. */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  return ok({
    nodeTypes: NODE_TYPES,
    triggers: TRIGGER_TYPES,
    actions: ACTION_TYPES,
  });
});
