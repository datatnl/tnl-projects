import { errorResponse, hasSession, loadDeals, signedOut } from "@/lib/data";

/** Every sales deal with its stage, value, last contact and next step. Reads only. */
export async function GET() {
  if (!(await hasSession())) return signedOut();
  try {
    return Response.json(await loadDeals(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
