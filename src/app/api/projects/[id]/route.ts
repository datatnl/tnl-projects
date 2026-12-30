import { FIELDS } from "@/config/fields";
import { checkValue, errorResponse, hasSession, signedOut, toRow } from "@/lib/data";
import { getProject, writeProjectCustomFields } from "@/lib/productive";

/**
 * Changes one project's fields, in Productive.
 * Body, one field:      { field: "<key from FIELDS>", value: <new value or null to clear> }
 * Body, several fields: { changes: { "<key>": <value or null>, ... } }
 * Several fields go to Productive as one write, so a drag that changes a project's
 * status and its place saves both together or neither.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession())) return signedOut();
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    return Response.json({ error: "bad_request", message: "That is not a project id." }, { status: 400 });
  }
  let body: { field?: unknown; value?: unknown; changes?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "bad_request", message: "The change could not be read." }, { status: 400 });
  }

  let asked: [string, unknown][];
  if (body.changes && typeof body.changes === "object" && !Array.isArray(body.changes)) {
    asked = Object.entries(body.changes as Record<string, unknown>);
  } else if (typeof body.field === "string") {
    asked = [[body.field, body.value]];
  } else {
    asked = [];
  }
  if (asked.length === 0 || asked.length > FIELDS.length) {
    return Response.json({ error: "bad_request", message: "That field can't be changed from here." }, { status: 400 });
  }

  try {
    const checked: { productiveId: string; value: string | number | null }[] = [];
    for (const [key, value] of asked) {
      const def = FIELDS.find((f) => f.key === key);
      if (!def || !def.editable) {
        return Response.json({ error: "bad_request", message: "That field can't be changed from here." }, { status: 400 });
      }
      const result = await checkValue(def, value);
      if (!result.ok) return Response.json({ error: "bad_value", message: result.message }, { status: 400 });
      checked.push({ productiveId: def.productiveId, value: result.value });
    }

    // Productive replaces the whole set of custom fields on write, so read the
    // project's current values first and change only the ones asked for.
    const current = await getProject(id);
    const next = { ...current.customFields };
    for (const c of checked) {
      if (c.value === null) delete next[c.productiveId];
      else next[c.productiveId] = c.value;
    }

    const saved = await writeProjectCustomFields(id, next);
    // The write's answer doesn't carry the client's name, so keep the one just read.
    return Response.json({ project: toRow({ ...saved, companyName: saved.companyName || current.companyName }) });
  } catch (e) {
    return errorResponse(e);
  }
}
