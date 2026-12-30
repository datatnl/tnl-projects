import { FIELDS } from "@/config/fields";
import { checkValue, errorResponse, hasSession, signedOut, toRow } from "@/lib/data";
import { getProject, writeProjectCustomFields } from "@/lib/productive";

/**
 * Changes one field on one project, in Productive.
 * Body: { field: "<key from FIELDS>", value: <new value or null to clear> }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession())) return signedOut();
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    return Response.json({ error: "bad_request", message: "That is not a project id." }, { status: 400 });
  }
  let body: { field?: unknown; value?: unknown };
  try {
    body = (await request.json()) as { field?: unknown; value?: unknown };
  } catch {
    return Response.json({ error: "bad_request", message: "The change could not be read." }, { status: 400 });
  }
  const def = FIELDS.find((f) => f.key === body.field);
  if (!def || !def.editable) {
    return Response.json({ error: "bad_request", message: "That field can't be changed from here." }, { status: 400 });
  }
  try {
    const checked = await checkValue(def, body.value);
    if (!checked.ok) return Response.json({ error: "bad_value", message: checked.message }, { status: 400 });

    // Productive replaces the whole set of custom fields on write, so read the
    // project's current values first and change only this one.
    const current = await getProject(id);
    const next = { ...current.customFields };
    if (checked.value === null) delete next[def.productiveId];
    else next[def.productiveId] = checked.value;

    const saved = await writeProjectCustomFields(id, next);
    // The write's answer doesn't carry the client's name, so keep the one just read.
    return Response.json({ project: toRow({ ...saved, companyName: saved.companyName || current.companyName }) });
  } catch (e) {
    return errorResponse(e);
  }
}
