import { errorResponse, hasSession, loadFinance, signedOut } from "@/lib/data";

/** Every budget with its charge type, hours and recorded invoices. Reads only. */
export async function GET() {
  if (!(await hasSession())) return signedOut();
  try {
    return Response.json(await loadFinance(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
