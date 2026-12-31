/**
 * Shapes Productive's records into what the screens use. Server only.
 */
import {
  BUDGET_FIELDS,
  DEAL_FIELDS,
  DEAL_QUIET_DAYS,
  DEAL_STAGES,
  FIELDS,
  FINANCE_MONTHS,
  GLANCE,
  PRODUCTIVE_APP_URL,
  type FieldDef,
  type FieldOption,
} from "@/config/fields";
import { COOKIE, verifySession } from "@/lib/session";
import {
  ProductiveError,
  findProjectDocs,
  listBudgets,
  listDeals,
  listInvoices,
  listClosedTasks,
  listFieldOptions,
  listOpenTasks,
  listProjects,
  type CustomFields,
  type RawProject,
} from "@/lib/productive";
import { cookies } from "next/headers";
import type { BudgetRow, DocBlock, DealRow, DealsPayload, DocsPayload, DonePayload, FieldView, FinancePayload, InvoiceRow, Payload, ProjectRow, TaskRow, TasksPayload, Value } from "@/lib/types";
import { parseInvoices } from "@/lib/invoices";
import { DONE_LIMIT, PANEL_DOCS } from "@/config/panel";
import { parseDocBody } from "@/lib/docbody";

export async function hasSession(): Promise<boolean> {
  const store = await cookies();
  return verifySession(store.get(COOKIE)?.value);
}

export function errorResponse(e: unknown): Response {
  if (e instanceof ProductiveError) {
    // 401 from this app means "signed out of the app" and sends the browser to the
    // sign-in page. A token Productive refuses is a different problem, so it must
    // not reuse that status, or the browser loops between the two pages.
    const upstreamAuth = e.status === 401 || e.status === 403;
    const status = upstreamAuth ? 502 : e.status >= 400 && e.status < 600 ? e.status : 502;
    return Response.json({ error: e.code, message: e.message }, { status });
  }
  console.error(e);
  return Response.json({ error: "server_error", message: "Something went wrong on the server." }, { status: 500 });
}

export function signedOut(): Response {
  return Response.json({ error: "signed_out", message: "Sign in again." }, { status: 401 });
}

/* Option lists change rarely, so keep them for ten minutes per server instance. */
const OPTIONS_TTL = 10 * 60 * 1000;
const optionCache = new Map<string, { at: number; options: FieldOption[] }>();

async function optionsFor(def: FieldDef): Promise<{ options: FieldOption[]; live: boolean }> {
  const hit = optionCache.get(def.productiveId);
  if (hit && Date.now() - hit.at < OPTIONS_TTL) return { options: hit.options, live: true };
  try {
    const options = await listFieldOptions(def.productiveId);
    if (options.length) {
      optionCache.set(def.productiveId, { at: Date.now(), options });
      return { options, live: true };
    }
  } catch (e) {
    // A rejected token should stop the page, not hide behind fallback labels.
    if (e instanceof ProductiveError && (e.code === "token_rejected" || e.code === "not_configured")) throw e;
  }
  return { options: def.fallbackOptions || [], live: false };
}

export async function loadFields(): Promise<FieldView[]> {
  return Promise.all(
    FIELDS.map(async (def) => {
      const base = { key: def.key, label: def.label, type: def.type, editable: def.editable, hidden: Boolean(def.hidden) };
      if (def.type !== "select") return { ...base, options: [], liveOptions: true };
      const { options, live } = await optionsFor(def);
      return { ...base, options, liveOptions: live };
    }),
  );
}

function valueOf(def: FieldDef, cf: CustomFields): Value {
  const raw = cf[def.productiveId];
  if (raw === undefined || raw === null || raw === "") return null;
  if (def.type === "number") {
    const n = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (Array.isArray(raw)) return raw.length ? String(raw[0]) : null;
  return String(raw);
}

export function toRow(p: RawProject): ProjectRow {
  const m = /^([A-Za-z0-9&]{2,8})\s+-\s+(.+)$/.exec(p.name);
  const values: Record<string, Value> = {};
  for (const def of FIELDS) values[def.key] = valueOf(def, p.customFields);
  return {
    id: p.id,
    name: p.name,
    client: p.companyName || (m ? m[1] : p.name),
    sub: m ? m[2].trim() : p.name,
    internal: p.internal,
    lastActivityAt: p.lastActivityAt,
    values,
    url: `${PRODUCTIVE_APP_URL}/go/projects/${p.id}`,
  };
}

export async function loadPayload(): Promise<Payload> {
  const [projects, fields] = await Promise.all([listProjects(), loadFields()]);
  return {
    fetchedAt: new Date().toISOString(),
    fields,
    glance: GLANCE,
    projects: projects.map(toRow),
  };
}

export async function loadTasks(projectId: string): Promise<TasksPayload> {
  const raw = await listOpenTasks(projectId);
  const tasks: TaskRow[] = raw
    .map((t) => ({
      id: t.id,
      title: t.title,
      number: t.number,
      due: t.dueDate,
      status: t.status,
      assignee: t.assignee,
      url: `${PRODUCTIVE_APP_URL}/go/tasks/${t.id}`,
    }))
    .sort((a, b) => {
      if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
      return a.due ? -1 : b.due ? 1 : 0;
    });
  return { tasks };
}

/** The most recently closed tasks in one project, newest first. */
export async function loadDone(projectId: string): Promise<DonePayload> {
  const raw = await listClosedTasks(projectId, DONE_LIMIT);
  return {
    done: raw.map((t) => ({ id: t.id, title: t.title, closedAt: t.closedAt, url: `${PRODUCTIVE_APP_URL}/go/tasks/${t.id}` })),
    limit: DONE_LIMIT,
  };
}

/** The docs the right panel shows for one project, as blocks ready to draw. */
export async function loadDocs(projectId: string): Promise<DocsPayload> {
  const pages = await findProjectDocs(
    projectId,
    PANEL_DOCS.map((d) => d.title),
  );
  const docs = PANEL_DOCS.flatMap((def) => {
    const page = pages.find((p) => p.title.trim().toLowerCase() === def.title.trim().toLowerCase());
    if (!page) return [];
    return [
      {
        key: def.key,
        label: def.label,
        title: page.title,
        editedAt: page.editedAt,
        url: `${PRODUCTIVE_APP_URL}/go/pages/${page.id}`,
        blocks: parseDocBody(page.body),
      },
    ];
  });
  return { docs, lookedFor: PANEL_DOCS.map((d) => d.title) };
}

/** Checks a value sent by the browser against the field's definition. */
export async function checkValue(def: FieldDef, value: unknown): Promise<{ ok: true; value: Value } | { ok: false; message: string }> {
  if (value === null || value === "") return { ok: true, value: null };
  if (def.type === "select") {
    if (typeof value !== "string" || !/^\d+$/.test(value)) return { ok: false, message: "That is not a valid option." };
    const { options } = await optionsFor(def);
    if (!options.some((o) => o.id === value)) return { ok: false, message: `That option is not on ${def.label} in Productive.` };
    return { ok: true, value };
  }
  if (def.type === "text") {
    if (typeof value !== "string" || value.length > 2000) return { ok: false, message: "Text must be 2,000 characters or fewer." };
    return { ok: true, value };
  }
  if (def.type === "date") {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false, message: "Dates must look like 2027-01-31." };
    return { ok: true, value };
  }
  const numeric = typeof value === "number" || (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()));
  const n = numeric ? Number(value) : NaN;
  if (!Number.isFinite(n)) return { ok: false, message: "That is not a number." };
  return { ok: true, value: n };
}

/**
 * Productive sends a budget's price as a whole number. Its guides say money is in
 * cents, but the deals page does not say so outright. Where a budget is invoiced,
 * the invoices (typed in dollars) settle it: a price about 100 times its invoices
 * is in cents, a price about equal to them is in dollars. Cents is the default.
 */
function moneyDivisor(raw: { revenueRaw: number; invoiced: number }[]): number {
  let cents = 0;
  let dollars = 0;
  for (const b of raw) {
    if (b.revenueRaw <= 0 || b.invoiced <= 0) continue;
    const ratio = b.revenueRaw / b.invoiced;
    if (ratio > 40 && ratio < 250) cents++;
    else if (ratio > 0.4 && ratio < 2.5) dollars++;
  }
  return dollars > cents ? 1 : 100;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Every budget with its charge type and hours, and every invoice in Productive, for the Finance screen. Reads only.
 * Invoices come from Productive: one is created there when a charge is approved, and marked sent once it is
 * raised in Xero. The Xero invoices text on a budget is kept for two things: settling whether Productive's money
 * is in cents or dollars, and standing in for a budget that has no Productive invoice linked to it.
 */
export async function loadFinance(): Promise<FinancePayload> {
  const [raw, inv] = await Promise.all([listBudgets(), listInvoices()]);
  const staged = raw.map((b) => {
    const recorded = parseInvoices(b.customFields[BUDGET_FIELDS.invoices.productiveId]);
    const invoiced = round2(recorded.reduce((sum, i) => sum + (i.amount || 0), 0));
    return { b, recorded, invoiced, revenueRaw: b.revenueRaw };
  });
  const divisor = moneyDivisor(staged);
  const byId = new Map(inv.invoices.map((i) => [i.id, i]));
  const linksOf = new Map<string, { invoiceId: string; amount: number }[]>();
  const budgetsOf = new Map<string, string[]>();
  for (const x of inv.attributions) {
    if (!byId.has(x.invoiceId)) continue;
    linksOf.set(x.budgetId, [...(linksOf.get(x.budgetId) || []), { invoiceId: x.invoiceId, amount: round2(x.amountRaw / divisor) }]);
    budgetsOf.set(x.invoiceId, [...(budgetsOf.get(x.invoiceId) || []), x.budgetId]);
  }
  const clientOf = new Map(raw.map((b) => [b.id, b.companyName]));
  const budgets: BudgetRow[] = staged.map(({ b, recorded }) => {
    const option = b.customFields[BUDGET_FIELDS.chargeType.productiveId];
    const type = BUDGET_FIELDS.chargeType.options[String(option ?? "")] || "unset";
    const links = linksOf.get(b.id) || [];
    const sent = links.filter((l) => byId.get(l.invoiceId)?.sentOn);
    const invoices = links.length
      ? sent.map((l) => {
          const i = byId.get(l.invoiceId)!;
          return { number: i.number || "No number", date: i.invoicedOn, amount: l.amount };
        })
      : recorded;
    return {
      id: b.id,
      name: b.name || "(no name)",
      client: b.companyName || "(no client)",
      project: b.projectName,
      type,
      start: b.date,
      end: b.endDate,
      closedAt: b.closedAt,
      price: round2(b.revenueRaw / divisor),
      hoursAgreed: round2(b.budgetedMinutes / 60),
      hoursWorked: round2(b.workedMinutes / 60),
      invoices,
      invoiced: round2(invoices.reduce((sum, i) => sum + (i.amount || 0), 0)),
      open: round2(links.filter((l) => !byId.get(l.invoiceId)?.sentOn).reduce((sum, l) => sum + l.amount, 0)),
      recorded,
      internal: b.internal,
      url: `${PRODUCTIVE_APP_URL}/go/deals/${b.id}`,
    };
  });
  const invoices: InvoiceRow[] = inv.invoices.map((i) => {
    const budgetIds = budgetsOf.get(i.id) || [];
    return {
      id: i.id,
      number: i.number,
      subject: i.subject,
      date: i.invoicedOn,
      open: !i.sentOn,
      amount: round2(i.amountRaw / divisor),
      client: i.companyName || clientOf.get(budgetIds[0] || "") || "(no client)",
      budgetIds,
      url: `${PRODUCTIVE_APP_URL}/go/invoices/${i.id}`,
    };
  });
  return { fetchedAt: new Date().toISOString(), months: FINANCE_MONTHS, budgets, invoices };
}

/** A deal's note as blocks to draw. HTML is turned into plain lines first, so no markup from Productive reaches the page. */
function noteBlocks(raw: unknown): DocBlock[] {
  if (typeof raw === "string" && /^\s*</.test(raw)) {
    const text = raw
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<\/(p|div|li|h\d|ul|ol)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&");
    return parseDocBody(text).slice(0, 80);
  }
  return parseDocBody(raw).slice(0, 80);
}

/**
 * Every sales deal with its stage, value, last contact and next step, for the Deals screen. Reads only.
 * Deals carry almost nothing to judge the money unit by, so it is settled from the budgets, the same way
 * the Finance screen settles it.
 */
export async function loadDeals(): Promise<DealsPayload> {
  const [raw, budgets] = await Promise.all([listDeals(), listBudgets()]);
  const divisor = moneyDivisor(
    budgets.map((b) => ({
      revenueRaw: b.revenueRaw,
      invoiced: parseInvoices(b.customFields[BUDGET_FIELDS.invoices.productiveId]).reduce((sum, i) => sum + (i.amount || 0), 0),
    })),
  );
  const deals: DealRow[] = raw.map((d) => {
    const last = d.customFields[DEAL_FIELDS.lastContacted.productiveId];
    const next = d.customFields[DEAL_FIELDS.nextStep.productiveId];
    return {
      id: d.id,
      name: d.name || "(no name)",
      client: d.companyName || "(no client)",
      stageId: d.statusId,
      stageName: d.statusName,
      value: round2(d.valueRaw / divisor),
      lastContacted: typeof last === "string" && /^\d{4}-\d{2}-\d{2}/.test(last) ? last.slice(0, 10) : null,
      nextStep: typeof next === "string" ? next.trim().slice(0, 200) : "",
      note: noteBlocks(d.noteRaw),
      url: `${PRODUCTIVE_APP_URL}/go/deals/${d.id}`,
    };
  });
  return { fetchedAt: new Date().toISOString(), quietDays: DEAL_QUIET_DAYS, stages: DEAL_STAGES, deals };
}

