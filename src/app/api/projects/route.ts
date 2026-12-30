import { errorResponse, hasSession, loadPayload, signedOut } from "@/lib/data";

/** Every active project with the fields the app knows about. */
export async function GET() {
  if (!(await hasSession())) return signedOut();
  try {
    return Response.json(await loadPayload(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
