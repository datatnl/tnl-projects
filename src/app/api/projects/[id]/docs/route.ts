import { errorResponse, hasSession, loadDocs, signedOut } from "@/lib/data";

/** The docs the right panel shows for one project. See src/config/panel.ts. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession())) return signedOut();
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    return Response.json({ error: "bad_request", message: "That is not a project id." }, { status: 400 });
  }
  try {
    return Response.json(await loadDocs(id), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
