/**
 * Productive API client. Server only: it reads PRODUCTIVE_API_TOKEN, which
 * must never reach the browser. Import it from route handlers, never from a
 * component marked "use client".
 */

const API_BASE = process.env.PRODUCTIVE_API_BASE || "https://api.productive.io/api/v2";
const ORG_ID = process.env.PRODUCTIVE_ORG_ID || "58484";

export class ProductiveError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface JsonApiResource {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { id: string; type: string } | { id: string; type: string }[] | null }>;
}

interface JsonApiDoc {
  data: JsonApiResource | JsonApiResource[];
  included?: JsonApiResource[];
  meta?: { total_pages?: number; current_page?: number; total_count?: number };
  links?: { next?: string | null };
}

function detailFrom(body: string): string {
  try {
    const parsed = JSON.parse(body) as { errors?: { title?: string; detail?: string }[]; error?: string };
    const first = parsed.errors && parsed.errors[0];
    if (first) return [first.title, first.detail].filter(Boolean).join(": ");
    if (parsed.error) return String(parsed.error);
  } catch {
    /* not JSON */
  }
  return body.slice(0, 300);
}

async function request(path: string, init?: RequestInit): Promise<JsonApiDoc> {
  const token = process.env.PRODUCTIVE_API_TOKEN;
  if (!token) {
    throw new ProductiveError(
      503,
      "not_configured",
      "PRODUCTIVE_API_TOKEN is not set. Add it in Vercel under Settings, Environment Variables, then redeploy.",
    );
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        "X-Auth-Token": token,
        "X-Organization-Id": ORG_ID,
        "Content-Type": "application/vnd.api+json",
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw new ProductiveError(502, "unreachable", "Productive could not be reached.");
  }
  if (!res.ok) {
    const detail = detailFrom(await res.text().catch(() => ""));
    if (res.status === 401 || res.status === 403) {
      throw new ProductiveError(
        res.status,
        "token_rejected",
        `Productive did not accept the API token (${res.status}${detail ? `, ${detail}` : ""}). Check that PRODUCTIVE_API_TOKEN in Vercel is a current Read/Write token, then redeploy.`,
      );
    }
    if (res.status === 429) {
      throw new ProductiveError(429, "rate_limited", "Productive is rate limiting requests. Wait a few seconds and refresh.");
    }
    throw new ProductiveError(res.status, "productive_error", `Productive answered ${res.status} for ${path.split("?")[0]}. ${detail}`.trim());
  }
  return (await res.json()) as JsonApiDoc;
}

/** Reads every page of a list endpoint. */
async function list(path: string): Promise<{ data: JsonApiResource[]; included: JsonApiResource[] }> {
  const data: JsonApiResource[] = [];
  const included: JsonApiResource[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const doc = await request(`${path}${sep}page[number]=${page}&page[size]=200`);
    const rows = Array.isArray(doc.data) ? doc.data : [doc.data];
    data.push(...rows);
    if (doc.included) included.push(...doc.included);
    const total = doc.meta?.total_pages;
    const more = total ? page < total : Boolean(doc.links?.next) || rows.length === 200;
    if (!more) break;
  }
  return { data, included };
}

/** A list call that asks for related records, and tries again without them if that is refused. */
async function listWithInclude(path: string, include: string) {
  const sep = path.includes("?") ? "&" : "?";
  try {
    return await list(`${path}${sep}include=${include}`);
  } catch (e) {
    if (e instanceof ProductiveError && e.status === 400) return list(path);
    throw e;
  }
}

function index(resources: JsonApiResource[]): Map<string, JsonApiResource> {
  const map = new Map<string, JsonApiResource>();
  for (const r of resources) map.set(`${r.type}:${r.id}`, r);
  return map;
}

function related(r: JsonApiResource, name: string, lookup: Map<string, JsonApiResource>): JsonApiResource | undefined {
  const ref = r.relationships?.[name]?.data;
  if (!ref || Array.isArray(ref)) return undefined;
  return lookup.get(`${ref.type}:${ref.id}`);
}

export type CustomFields = Record<string, unknown>;

export interface RawProject {
  id: string;
  name: string;
  companyName: string;
  internal: boolean;
  lastActivityAt: string | null;
  customFields: CustomFields;
}

function customFieldsOf(attrs: Record<string, unknown> | undefined): CustomFields {
  let raw: unknown = attrs?.custom_fields;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as CustomFields) } : {};
}

function toProject(r: JsonApiResource, lookup: Map<string, JsonApiResource>): RawProject {
  const a = r.attributes || {};
  const company = related(r, "company", lookup);
  return {
    id: String(r.id),
    name: String(a.name || "").trim(),
    companyName: String(company?.attributes?.name || "").trim(),
    internal: Number(a.project_type_id) === 1,
    lastActivityAt: typeof a.last_activity_at === "string" ? a.last_activity_at : null,
    customFields: customFieldsOf(a),
  };
}

/** Every active (not archived) project, with its client's name. */
export async function listProjects(): Promise<RawProject[]> {
  const { data, included } = await listWithInclude("/projects?filter[status]=1", "company");
  const lookup = index(included);
  return data.map((r) => toProject(r, lookup));
}

export async function getProject(id: string): Promise<RawProject> {
  const doc = await request(`/projects/${encodeURIComponent(id)}`);
  const r = Array.isArray(doc.data) ? doc.data[0] : doc.data;
  return toProject(r, index(doc.included || []));
}

/**
 * Writes a project's custom fields. Productive replaces the whole set, so the
 * caller must pass every value the project should keep, not only the change.
 */
export async function writeProjectCustomFields(id: string, customFields: CustomFields): Promise<RawProject> {
  const doc = await request(`/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ data: { id, type: "projects", attributes: { custom_fields: customFields } } }),
  });
  const r = Array.isArray(doc.data) ? doc.data[0] : doc.data;
  return toProject(r, index(doc.included || []));
}

export interface RawTask {
  id: string;
  title: string;
  number: string;
  dueDate: string | null;
  status: string;
  assignee: string;
}

/** Open tasks in one project. */
export async function listOpenTasks(projectId: string): Promise<RawTask[]> {
  const { data, included } = await listWithInclude(
    `/tasks?filter[project_id]=${encodeURIComponent(projectId)}&filter[status]=1&sort=due_date`,
    "workflow_status,assignee",
  );
  const lookup = index(included);
  return data.map((r) => {
    const a = r.attributes || {};
    const ws = related(r, "workflow_status", lookup);
    const who = related(r, "assignee", lookup);
    const due = typeof a.due_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(a.due_date) ? a.due_date.slice(0, 10) : null;
    return {
      id: String(r.id),
      title: String(a.title || "").trim(),
      number: String(a.task_number ?? a.number ?? ""),
      dueDate: due,
      status: String(ws?.attributes?.name || ""),
      assignee: String(who?.attributes?.first_name || ""),
    };
  });
}

/** The current, unarchived options of one select field, in Productive's order. */
export async function listFieldOptions(customFieldId: string): Promise<{ id: string; label: string }[]> {
  const { data } = await list(
    `/custom_field_options?filter[custom_field_id]=${encodeURIComponent(customFieldId)}&filter[archived]=false`,
  );
  return data
    .filter((r) => !r.attributes?.archived_at)
    .sort((a, b) => Number(a.attributes?.position ?? 0) - Number(b.attributes?.position ?? 0))
    .map((r) => ({ id: String(r.id), label: String(r.attributes?.name || r.id) }));
}
