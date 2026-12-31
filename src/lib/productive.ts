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

export interface RawDoneTask {
  id: string;
  title: string;
  closedAt: string | null;
}

/** Productive turned the request down as badly formed, which is how it answers a sort or filter it does not have. */
const refused = (e: unknown) => e instanceof ProductiveError && e.code === "productive_error" && e.status >= 400 && e.status < 500;
const rowsOf = (doc: JsonApiDoc): JsonApiResource[] => (Array.isArray(doc.data) ? doc.data : doc.data ? [doc.data] : []);
const when = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);

/** The most recently closed tasks in one project, newest first. */
export async function listClosedTasks(projectId: string, limit: number): Promise<RawDoneTask[]> {
  const base = `/tasks?filter[project_id]=${encodeURIComponent(projectId)}&filter[status]=2`;
  let rows: JsonApiResource[];
  try {
    rows = rowsOf(await request(`${base}&sort=-closed_at&page[number]=1&page[size]=${limit}`));
  } catch (e) {
    // If Productive refuses the sort, read the closed tasks and order them here.
    if (!refused(e)) throw e;
    rows = (await list(base)).data;
  }
  return rows
    .map((r) => {
      const a = r.attributes || {};
      return {
        id: String(r.id),
        title: String(a.title || "").trim(),
        closedAt: typeof a.closed_at === "string" && a.closed_at ? a.closed_at : null,
      };
    })
    .sort((a, b) => when(b.closedAt) - when(a.closedAt))
    .slice(0, limit);
}

export interface RawPage {
  id: string;
  title: string;
  editedAt: string | null;
  body: unknown;
}

function toPage(r: JsonApiResource): RawPage & { child: boolean } {
  const a = r.attributes || {};
  const parent = r.relationships?.parent_page?.data;
  const edited = a.edited_at ?? a.updated_at;
  return {
    id: String(r.id),
    title: String(a.title || "").trim(),
    editedAt: typeof edited === "string" && edited ? edited : null,
    body: a.body,
    child: Boolean(a.parent_page_id) || Boolean(parent && !Array.isArray(parent)),
  };
}

/**
 * The docs in one project whose title is one of the given titles, in the
 * order asked for. A title nobody has used gives nothing for that title.
 * Where two docs share a title, the one edited last is used.
 */
export async function findProjectDocs(projectId: string, titles: string[]): Promise<RawPage[]> {
  const norm = (s: string) => s.trim().toLowerCase();
  const base = `/pages?filter[project_id]=${encodeURIComponent(projectId)}`;
  const found = new Map<string, RawPage>();
  const keep = (rows: JsonApiResource[]) => {
    for (const r of rows) {
      const { child, ...page } = toPage(r);
      const key = norm(page.title);
      if (child || !titles.some((t) => norm(t) === key)) continue;
      const have = found.get(key);
      if (!have || when(page.editedAt) > when(have.editedAt)) found.set(key, page);
    }
  };
  for (const title of titles) {
    try {
      // Asking by title keeps the answer small: a project can hold dozens of long docs.
      keep(rowsOf(await request(`${base}&filter[query]=${encodeURIComponent(title)}&page[number]=1&page[size]=50`)));
    } catch (e) {
      if (!refused(e)) throw e;
    }
  }
  // The search is a shortcut, not the authority: how Productive matches a title
  // search is not documented. If a title is still missing, read every doc in
  // the project and look again, so a doc that exists is never missed.
  if (found.size < new Set(titles.map(norm)).size) keep((await list(base)).data);
  return titles.map((t) => found.get(norm(t))).filter((p): p is RawPage => Boolean(p));
}

export interface RawBudget {
  id: string;
  name: string;
  companyName: string;
  projectName: string;
  date: string | null;
  endDate: string | null;
  closedAt: string | null;
  /** The budget's price as Productive sends it. The unit (cents or dollars) is settled in data.ts. */
  revenueRaw: number;
  workedMinutes: number;
  budgetedMinutes: number;
  /** True when the budget belongs to an internal project, by the same rule the Projects screen uses. */
  internal: boolean;
  customFields: CustomFields;
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function toBudget(r: JsonApiResource, lookup: Map<string, JsonApiResource>): RawBudget {
  const a = r.attributes || {};
  return {
    id: String(r.id),
    name: String(a.name || "").trim(),
    companyName: String(related(r, "company", lookup)?.attributes?.name || "").trim(),
    projectName: String(related(r, "project", lookup)?.attributes?.name || "").trim(),
    date: str(a.date),
    endDate: str(a.end_date),
    closedAt: str(a.closed_at),
    // The agreed price. budget_total is the whole budget; revenue is only a fallback,
    // because on some budgets it counts what has been earned so far.
    revenueRaw: num(a.budget_total) || num(a.revenue),
    workedMinutes: num(a.worked_time),
    budgetedMinutes: num(a.budgeted_time ?? a.estimated_time),
    internal: Number(related(r, "project", lookup)?.attributes?.project_type_id) === 1,
    customFields: customFieldsOf(a),
  };
}

/**
 * Every budget, open and closed. In Productive a budget is a deal of type 2.
 * The list is asked for twice, once plain and once for closed budgets, because the
 * plain list may leave closed ones out. The two answers are merged by id.
 */
export async function listBudgets(): Promise<RawBudget[]> {
  let filter = "filter[type]=2";
  let first: { data: JsonApiResource[]; included: JsonApiResource[] };
  try {
    first = await listWithInclude(`/deals?${filter}`, "company,project");
  } catch (e) {
    // An older name for the same filter.
    if (!refused(e)) throw e;
    filter = "filter[stage_type]=2";
    first = await listWithInclude(`/deals?${filter}`, "company,project");
  }
  let closed: { data: JsonApiResource[]; included: JsonApiResource[] } = { data: [], included: [] };
  try {
    closed = await listWithInclude(`/deals?${filter}&filter[budget_status]=2`, "company,project");
  } catch (e) {
    if (!refused(e)) throw e;
  }
  const lookup = index([...first.included, ...closed.included]);
  const seen = new Map<string, RawBudget>();
  for (const r of [...first.data, ...closed.data]) {
    // A sales deal is not a budget, whatever the filter let through.
    if (r.attributes && r.attributes.budget === false) continue;
    if (!seen.has(String(r.id))) seen.set(String(r.id), toBudget(r, lookup));
  }
  return [...seen.values()];
}

export interface RawInvoice {
  id: string;
  /** Empty until the invoice is finalised. */
  number: string;
  subject: string;
  invoicedOn: string | null;
  /** Set once the invoice is marked sent in Productive, which Andrew does when it is raised in Xero. */
  sentOn: string | null;
  amountRaw: number;
  companyName: string;
}
export interface RawAttribution {
  invoiceId: string;
  budgetId: string;
  amountRaw: number;
}

const refId = (r: JsonApiResource, ...names: string[]): string => {
  for (const name of names) {
    const ref = r.relationships?.[name]?.data;
    if (ref && !Array.isArray(ref)) return String(ref.id);
  }
  return "";
};

/**
 * Every invoice in Productive, with the budgets each one is linked to. Credit notes are left out.
 * If Productive will not list the links, the invoices still come back, with no budget.
 */
export async function listInvoices(): Promise<{ invoices: RawInvoice[]; attributions: RawAttribution[] }> {
  const got = await listWithInclude("/invoices", "company");
  const lookup = index(got.included);
  const invoices = got.data
    .filter((r) => Number(r.attributes?.invoice_type ?? 1) !== 2)
    .map((r) => {
      const a = r.attributes || {};
      return {
        id: String(r.id),
        number: String(a.number || "").trim(),
        subject: String(a.subject || "").trim(),
        invoicedOn: str(a.invoiced_on),
        sentOn: str(a.sent_on),
        amountRaw: num(a.amount),
        companyName: String(related(r, "company", lookup)?.attributes?.name || "").trim(),
      };
    });
  let links: JsonApiResource[] = [];
  try {
    links = (await list("/invoice_attributions")).data;
  } catch (e) {
    if (!refused(e)) throw e;
  }
  const attributions = links
    .map((r) => ({ invoiceId: refId(r, "invoice"), budgetId: refId(r, "budget", "deal"), amountRaw: num(r.attributes?.amount) }))
    .filter((x) => x.invoiceId && x.budgetId);
  return { invoices, attributions };
}

export interface RawDeal {
  id: string;
  name: string;
  companyName: string;
  statusId: string;
  statusName: string;
  /** The deal's value as Productive sends it. The unit is settled in data.ts. */
  valueRaw: number;
  /** The note kept on the deal, as Productive sends it: rich text as JSON, HTML or plain text. */
  noteRaw: unknown;
  customFields: CustomFields;
}

/** Every sales deal. In Productive a sales deal is a deal of type 1, and a budget is type 2. */
export async function listDeals(): Promise<RawDeal[]> {
  let got: { data: JsonApiResource[]; included: JsonApiResource[] };
  try {
    got = await listWithInclude("/deals?filter[type]=1", "company,deal_status");
  } catch (e) {
    // An older name for the same filter.
    if (!refused(e)) throw e;
    got = await listWithInclude("/deals?filter[stage_type]=1", "company,deal_status");
  }
  const lookup = index(got.included);
  return got.data
    .filter((r) => r.attributes?.budget !== true)
    .map((r) => {
      const a = r.attributes || {};
      return {
        id: String(r.id),
        name: String(a.name || "").trim(),
        companyName: String(related(r, "company", lookup)?.attributes?.name || "").trim(),
        statusId: refId(r, "deal_status"),
        statusName: String(related(r, "deal_status", lookup)?.attributes?.name || "").trim(),
        valueRaw: num(a.revenue) || num(a.budget_total),
        noteRaw: a.document_message ?? a.note ?? null,
        customFields: customFieldsOf(a),
      };
    });
}

/** Where one deal sits in Productive. `budget` is true when the record is a budget and not a sales deal. */
export interface RawDealStage {
  id: string;
  budget: boolean;
  /** Empty when Productive would not say. */
  statusId: string;
}

/** A deal's stage, from its deal_status link or, failing that, a deal_status_id attribute. */
const stageOf = (r: JsonApiResource): string => {
  const flat = r.attributes?.deal_status_id;
  return refId(r, "deal_status") || (typeof flat === "number" || (typeof flat === "string" && flat) ? String(flat) : "");
};

/**
 * Reads which stage one deal is in.
 *
 * Productive names a deal's stage only when the stage is asked for along with the deal
 * (include=deal_status). A plain read, and the answer to a write, carry a placeholder with no
 * stage in it. If the single read still does not say, the stage is taken from the list of sales
 * deals, which is the read the Deals screen is drawn from.
 */
export async function getDealStage(id: string): Promise<RawDealStage> {
  const path = `/deals/${encodeURIComponent(id)}`;
  let doc: JsonApiDoc;
  try {
    doc = await request(`${path}?include=deal_status`);
  } catch (e) {
    // A Productive that will not take the include on a single read. A deal it does not have is still an error.
    if (!(e instanceof ProductiveError) || e.code !== "productive_error" || e.status !== 400) throw e;
    doc = await request(path);
  }
  const r = rowsOf(doc)[0];
  if (!r) throw new ProductiveError(404, "productive_error", "Productive has no deal with that id.");
  const budget = r.attributes?.budget === true;
  let statusId = stageOf(r);
  if (!statusId && !budget) statusId = (await listDeals()).find((d) => d.id === String(r.id))?.statusId || "";
  return { id: String(r.id), budget, statusId };
}

/**
 * Moves a sales deal to another stage and answers with the stage Productive then holds.
 * Choosing a stage also puts the deal in that stage's pipeline, and a won or lost stage closes it.
 *
 * Productive's guide lists the stage as the deal_status_id attribute. That is sent first. The
 * answer to a write does not say where the deal is, so the deal is read back each time. If
 * Productive refuses the request's shape, or takes it and leaves the deal where it was, the
 * same change is sent as a deal_status link. A deal that still has not moved is an error,
 * so the screen never shows a move that Productive does not hold.
 */
export async function writeDealStage(id: string, statusId: string): Promise<string> {
  const path = `/deals/${encodeURIComponent(id)}`;
  const send = async (change: Record<string, unknown>): Promise<string> => {
    const r = rowsOf(await request(path, { method: "PATCH", body: JSON.stringify({ data: { id, type: "deals", ...change } }) }))[0];
    return (r && stageOf(r)) || (await getDealStage(id)).statusId;
  };
  const shapeRefused = (e: unknown) => e instanceof ProductiveError && e.code === "productive_error" && e.status === 400;
  // Productive took a write and the deal could not be read back. Saying it did not move would be a guess.
  const unread = () => new ProductiveError(502, "not_confirmed", "Productive took the change, but the deal could not be read back. Press Refresh to see where it is.");

  let first: unknown = null;
  try {
    const now = await send({ attributes: { deal_status_id: Number(statusId) } });
    if (now === statusId) return statusId;
    if (!now) throw unread();
  } catch (e) {
    // Any other refusal is Productive's real answer, such as a lost reason it needs.
    if (!shapeRefused(e)) throw e;
    first = e;
  }
  try {
    const now = await send({ relationships: { deal_status: { data: { type: "deal_statuses", id: statusId } } } });
    if (now === statusId) return statusId;
    if (!now) throw unread();
  } catch (e) {
    throw first && shapeRefused(e) ? first : e;
  }
  throw new ProductiveError(502, "not_moved", "Productive took the change but left the deal where it was. Move it in Productive instead.");
}
