import { errorResponse, hasSession, loadTasks, signedOut } from "@/lib/data";

/** Open tasks for one project, earliest due first. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession())) return signedOut();
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    return Response.json({ error: "bad_request", message: "That is not a project id." }, { status: 400 });
  }
  try {
    return Response.json(await loadTasks(id), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
