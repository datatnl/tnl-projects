import { DEAL_STAGES } from "@/config/fields";
import { errorResponse, hasSession, signedOut } from "@/lib/data";
import { getDealStage, writeDealStage } from "@/lib/productive";

/**
 * Moves one sales deal to another stage, in Productive. It is the only thing the Deals screen writes.
 * Body: { stage: "<a deal status id from DEAL_STAGES>" }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession())) return signedOut();
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    return Response.json({ error: "bad_request", message: "That is not a deal id." }, { status: 400 });
  }
  let body: { stage?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "bad_request", message: "The change could not be read." }, { status: 400 });
  }
  const stage = DEAL_STAGES.find((s) => s.id === body?.stage);
  if (!stage) {
    return Response.json({ error: "bad_request", message: "That stage can't be chosen from here." }, { status: 400 });
  }

  try {
    // In Productive a budget is the same kind of record as a sales deal, so read the
    // record first and never move a budget into a sales stage.
    const current = await getDealStage(id);
    if (current.budget) {
      return Response.json({ error: "bad_request", message: "That is a budget, not a sales deal." }, { status: 400 });
    }
    const stageId = current.statusId === stage.id ? stage.id : await writeDealStage(id, stage.id);
    return Response.json({ deal: { id, stageId, stageName: stage.label } });
  } catch (e) {
    return errorResponse(e);
  }
}
