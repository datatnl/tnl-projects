"use client";

/**
 * The Finance screen. It reads every budget and every invoice from Productive through
 * /api/finance and writes nothing.
 *
 * How Andrew invoices: when a charge is approved, an invoice is created in Productive.
 * He raises the real one in Xero, then marks the Productive one sent. So an invoice that
 * is not marked sent is open, and the open ones are his list of what to raise in Xero.
 *
 * How a month is read:
 *   - An invoice belongs to the month of its own date.
 *   - To invoice lists the open invoices dated up to the end of the picked month.
 *   - A retainer belongs to the month its budget starts in.
 *   - A block of hours is drawn down for as long as its budget is open.
 *   - A fixed project is in progress while its budget is open.
 *   - A budget counts as invoiced once the sent invoices linked to it add up to its price.
 *   - A budget with no charge type is listed apart, unless it is on an internal project.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Screens from "@/components/Screens";
import type { BudgetRow, FinancePayload, InvoiceRow } from "@/lib/types";

interface ApiError {
  error: string;
  message: string;
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const shortOf = (key: string) => SHORT[Number(key.slice(5, 7)) - 1] || key;
const longOf = (key: string) => LONG[Number(key.slice(5, 7)) - 1] || key;
const round2 = (n: number) => Math.round(n * 100) / 100;
const hrs = (n: number) => String(round2(n));

/** The month a date falls in, as "2026-12". A date with no time is taken as written. */
function monthKey(iso: string | null): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.slice(0, 7);
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : keyOf(d);
}
function lastMonths(n: number, from: Date): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(keyOf(new Date(from.getFullYear(), from.getMonth() - i, 1)));
  return out;
}
function money(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(n);
}
function dayOf(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "No date";
  return `${Number(iso.slice(8, 10))} ${SHORT[Number(iso.slice(5, 7)) - 1]}`;
}
function fmtTime(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "am" : "pm"}`;
}

const owing = (b: BudgetRow) => Math.max(0, round2(b.price - b.invoiced));
const settled = (b: BudgetRow) => owing(b) < 0.01;
const numbers = (b: BudgetRow) => b.invoices.map((i) => i.number).join(", ");

function whatOf(b: BudgetRow): string {
  if (b.type === "retainer") {
    const k = monthKey(b.start);
    return k ? `Retainer for ${longOf(k)}` : "Retainer";
  }
  if (b.type === "block") return b.hoursAgreed > 0 ? `Block of ${hrs(b.hoursAgreed)} hours` : "Block of hours";
  return b.name;
}

interface Line {
  key: string;
  number: string;
  date: string | null;
  amount: number;
  client: string;
  what: string;
  url: string;
  month: string | null;
  open: boolean;
}

function build(budgets: BudgetRow[], invoices: InvoiceRow[], sel: string, current: string, months: string[]) {
  const byClient = (a: BudgetRow, b: BudgetRow) => a.client.localeCompare(b.client) || a.name.localeCompare(b.name);
  const byDate = (a: Line, b: Line) => (a.date || "").localeCompare(b.date || "") || a.client.localeCompare(b.client) || a.number.localeCompare(b.number);
  const budgetOf = new Map(budgets.map((b) => [b.id, b]));
  const lines: Line[] = invoices.map((i) => {
    const b = i.budgetIds.length === 1 ? budgetOf.get(i.budgetIds[0]) : undefined;
    return {
      key: i.id,
      number: i.number,
      date: i.date,
      amount: i.amount || 0,
      client: i.client,
      // A typed budget says what the invoice is for better than its subject line does.
      what: b && b.type !== "unset" ? whatOf(b) : i.subject || (b ? b.name : "Invoice"),
      url: i.url,
      month: monthKey(i.date),
      open: i.open,
    };
  });
  const raised = lines.filter((i) => !i.open);
  const perMonth = months.map((key) => {
    const rows = raised.filter((i) => i.month === key);
    return { key, count: rows.length, total: round2(rows.reduce((s, i) => s + i.amount, 0)) };
  });
  const priced = budgets.filter((b) => b.price > 0).sort(byClient);
  const startedBy = (b: BudgetRow) => (monthKey(b.start) || "") <= sel;
  const retainers = priced.filter((b) => b.type === "retainer" && monthKey(b.start) === sel);
  const blocks = priced.filter((b) => b.type === "block" && !b.closedAt && startedBy(b));
  const fixed = priced.filter((b) => b.type === "fixed" && !b.closedAt && startedBy(b));
  // Open invoices dated up to the end of the picked month. One with no date is always listed.
  const toInvoice = lines.filter((i) => i.open && (i.month || "") <= sel).sort(byDate);
  const sent = raised.filter((i) => i.month === sel).sort(byDate);
  // An internal budget is nobody's to invoice, so it is not chased for a charge type.
  const unset = priced.filter((b) => b.type === "unset" && !b.closedAt && !b.internal);
  const over = retainers.filter((b) => b.hoursWorked > b.hoursAgreed + 0.001).length;
  const hoursLeft = round2(blocks.reduce((s, b) => s + Math.max(0, b.hoursAgreed - b.hoursWorked), 0));
  return {
    perMonth,
    retainers,
    blocks,
    fixed,
    toInvoice,
    sent,
    unset,
    over,
    hoursLeft,
    toInvoiceTotal: round2(toInvoice.reduce((s, i) => s + i.amount, 0)),
    sentTotal: round2(sent.reduce((s, i) => s + i.amount, 0)),
    wip: round2(fixed.reduce((s, b) => s + owing(b), 0)),
    past: sel < current,
  };
}

/** Where a budget stands on invoicing: raised, waiting in Productive to be raised, or nothing created yet. */
function Billing({ b }: { b: BudgetRow }) {
  if (settled(b)) return <span className="chip is-done">{numbers(b)}</span>;
  if (b.open > 0) return <span className="chip is-due">To invoice</span>;
  if (b.type === "fixed") {
    return b.invoiced > 0 ? <span className="chip is-part">{money(owing(b))} not invoiced</span> : <span className="chip">In progress</span>;
  }
  return <span className="chip">No invoice yet</span>;
}

/** A bar for hours used against hours agreed. Over the agreed hours it fills and turns red. */
function Meter({ used, of }: { used: number; of: number }) {
  const pct = of > 0 ? Math.min(100, Math.round((used / of) * 100)) : used > 0 ? 100 : 0;
  const over = of > 0 ? used > of + 0.001 : used > 0;
  return (
    <span className={`meter${over ? " is-over" : ""}`} role="img" aria-label={`${hrs(used)} of ${hrs(of)} hours used`}>
      <span className="meter-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

function Hours({ b, final }: { b: BudgetRow; final: boolean }) {
  const gap = round2(b.hoursAgreed - b.hoursWorked);
  const over = gap < -0.001;
  const flag = over
    ? `Over by ${hrs(-gap)} h`
    : gap < 0.001
      ? "On hours"
      : final
        ? `Under by ${hrs(gap)} h`
        : `${hrs(gap)} h left`;
  return (
    <span className="fin-note">
      <b>
        {hrs(b.hoursWorked)} of {hrs(b.hoursAgreed)} h
      </b>
      <small className={over ? "is-over" : final && gap > 0.001 ? "is-under" : undefined}>{flag}</small>
    </span>
  );
}

function Client({ b }: { b: BudgetRow }) {
  return (
    <a className="fin-client" href={b.url} target="_blank" rel="noreferrer" title={`${b.name}. Open the budget in Productive.`}>
      {b.client}
    </a>
  );
}

function Section({
  tone,
  title,
  count,
  total,
  empty,
  children,
}: {
  tone: string;
  title: string;
  count: number;
  total?: string;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`fin-sec tone-${tone}`} aria-label={title}>
      <header className="fin-head">
        <h2>{title}</h2>
        <span className="count">{count}</span>
        {total ? <span className="fin-total">{total}</span> : null}
      </header>
      <div className="fin-body">{count ? children : <p className="fin-empty">{empty}</p>}</div>
    </section>
  );
}

export default function Finance() {
  const [data, setData] = useState<FinancePayload | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<Date | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetch("/api/finance", { cache: "no-store" });
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const body = await res.json();
      if (!res.ok) setError(body as ApiError);
      else {
        setData(body as FinancePayload);
        setError(null);
      }
    } catch {
      setError({ error: "unreachable", message: "The server could not be reached. Check your connection." });
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setToday(new Date());
    load();
  }, [load]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign("/login");
  }, []);

  const months = useMemo(() => (today ? lastMonths(data?.months || 6, today) : []), [today, data]);
  const current = months[months.length - 1] || "";
  const sel = picked && months.includes(picked) ? picked : current;
  const view = useMemo(() => (data && sel ? build(data.budgets, data.invoices || [], sel, current, months) : null), [data, sel, current, months]);
  const peak = view ? Math.max(1, ...view.perMonth.map((m) => m.total)) : 1;
  const monthName = sel ? longOf(sel) : "";

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
        <Screens current="finance" />
        <span className="bar-stamp" aria-live="polite">
          {loading && !data ? "Loading from Productive" : data ? `Productive, ${fmtTime(data.fetchedAt)}` : "Productive not loaded"}
        </span>
        <button className="bar-btn" type="button" onClick={() => load()} disabled={loading}>
          Refresh
        </button>
        <button className="bar-btn" type="button" onClick={signOut}>
          Sign out
        </button>
      </header>

      <main className="fin">
        {!data && loading && <p className="fin-wait">Loading budgets from Productive</p>}

        {!data && !loading && error && (
          <section className="panel">
            <h1>{error.error === "not_configured" ? "Productive is not connected" : "Could not load the budgets"}</h1>
            <p>{error.message}</p>
            <div className="acts">
              <button className="btn primary" type="button" onClick={() => load()}>
                Try again
              </button>
            </div>
          </section>
        )}

        {data && view && (
          <>
            <div className="fin-months" role="group" aria-label="Month">
              {view.perMonth.map((m) => (
                <button key={m.key} type="button" className="fin-month" aria-pressed={m.key === sel} onClick={() => setPicked(m.key)}>
                  <span className="fin-month-name">
                    {shortOf(m.key)} <small>{m.key.slice(0, 4)}</small>
                  </span>
                  <span className="fin-month-bar" aria-hidden="true">
                    <span style={{ height: `${Math.round((m.total / peak) * 100)}%` }} />
                  </span>
                  <span className="fin-month-total">{money(m.total)}</span>
                  <span className="fin-month-count">
                    {m.count} {m.count === 1 ? "invoice" : "invoices"}
                  </span>
                </button>
              ))}
            </div>

            <div className="fin-tiles">
              <div className="fin-tile tone-green">
                <span className="fin-tile-label">Invoiced in {monthName}</span>
                <span className="fin-tile-value">{money(view.sentTotal)}</span>
                <span className="fin-tile-sub">
                  {view.sent.length} {view.sent.length === 1 ? "invoice" : "invoices"}, before GST
                </span>
              </div>
              <div className="fin-tile tone-amber">
                <span className="fin-tile-label">To invoice</span>
                <span className="fin-tile-value">{money(view.toInvoiceTotal)}</span>
                <span className="fin-tile-sub">
                  {view.toInvoice.length} open in Productive
                </span>
              </div>
              <div className="fin-tile tone-red">
                <span className="fin-tile-label">Retainers over hours</span>
                <span className="fin-tile-value">
                  {view.over} of {view.retainers.length}
                </span>
                <span className="fin-tile-sub">in {monthName}</span>
              </div>
              <div className="fin-tile tone-violet">
                <span className="fin-tile-label">Block hours left</span>
                <span className="fin-tile-value">{hrs(view.hoursLeft)} h</span>
                <span className="fin-tile-sub">
                  across {view.blocks.length} {view.blocks.length === 1 ? "block" : "blocks"}
                </span>
              </div>
            </div>

            <Section
              tone="amber"
              title="To invoice"
              count={view.toInvoice.length}
              total={view.toInvoice.length ? money(view.toInvoiceTotal) : undefined}
              empty={`No open invoice in Productive up to the end of ${monthName}.`}
            >
              {view.toInvoice.map((i) => (
                <div className="fin-row" key={i.key}>
                  <a className="fin-client" href={i.url} target="_blank" rel="noreferrer" title="Open the invoice in Productive.">
                    {i.client}
                  </a>
                  <span className="fin-what">{i.what}</span>
                  <span className="fin-meter" />
                  <span className="fin-note">
                    <b>{dayOf(i.date)}</b>
                    <small>{i.number ? `${i.number}, not marked sent` : "Draft in Productive"}</small>
                  </span>
                  <span className="fin-amount">{money(i.amount)}</span>
                  <span className="fin-status">
                    <span className="chip is-due">To invoice</span>
                  </span>
                </div>
              ))}
            </Section>

            <Section
              tone="green"
              title={`Retainers, ${monthName}`}
              count={view.retainers.length}
              total={view.retainers.length ? money(view.retainers.reduce((s, b) => s + b.price, 0)) : undefined}
              empty={`No retainer budget starts in ${monthName}.`}
            >
              {view.retainers.map((b) => (
                <div className="fin-row" key={b.id}>
                  <Client b={b} />
                  <span className="fin-what">{whatOf(b)}</span>
                  <span className="fin-meter">
                    <Meter used={b.hoursWorked} of={b.hoursAgreed} />
                  </span>
                  <Hours b={b} final={view.past} />
                  <span className="fin-amount">{money(b.price)}</span>
                  <span className="fin-status">
                    <Billing b={b} />
                  </span>
                </div>
              ))}
            </Section>

            <Section
              tone="violet"
              title="Blocks of hours"
              count={view.blocks.length}
              total={view.blocks.length ? `${hrs(view.hoursLeft)} h left` : undefined}
              empty="No open block of hours."
            >
              {view.blocks.map((b) => (
                <div className="fin-row" key={b.id}>
                  <Client b={b} />
                  <span className="fin-what">{whatOf(b)}</span>
                  <span className="fin-meter">
                    <Meter used={b.hoursWorked} of={b.hoursAgreed} />
                  </span>
                  <Hours b={b} final={false} />
                  <span className="fin-amount">{money(b.price)}</span>
                  <span className="fin-status">
                    <Billing b={b} />
                  </span>
                </div>
              ))}
            </Section>

            <Section
              tone="slate"
              title="Fixed projects"
              count={view.fixed.length}
              total={view.fixed.length ? `${money(view.wip)} not yet invoiced` : undefined}
              empty="No open fixed project."
            >
              {view.fixed.map((b) => (
                <div className="fin-row" key={b.id}>
                  <Client b={b} />
                  <span className="fin-what">{whatOf(b)}</span>
                  <span className="fin-meter">
                    <Meter used={b.hoursWorked} of={b.hoursAgreed} />
                  </span>
                  <Hours b={b} final={false} />
                  <span className="fin-amount">{money(b.price)}</span>
                  <span className="fin-status">
                    <Billing b={b} />
                  </span>
                </div>
              ))}
            </Section>

            <Section
              tone="cyan"
              title={`Invoices sent, ${monthName}`}
              count={view.sent.length}
              total={view.sent.length ? money(view.sentTotal) : undefined}
              empty={`No invoice was marked sent for ${monthName}.`}
            >
              {view.sent.map((i) => (
                <div className="fin-row" key={i.key}>
                  <a className="fin-client" href={i.url} target="_blank" rel="noreferrer" title="Open the invoice in Productive.">
                    {i.client}
                  </a>
                  <span className="fin-what">{i.what}</span>
                  <span className="fin-meter" />
                  <span className="fin-note">
                    <b>{dayOf(i.date)}</b>
                  </span>
                  <span className="fin-amount">{money(i.amount)}</span>
                  <span className="fin-status">
                    <span className="chip is-done">{i.number || "No number"}</span>
                  </span>
                </div>
              ))}
            </Section>

            {view.unset.length > 0 && (
              <Section tone="slate" title="No charge type set" count={view.unset.length} empty="">
                {view.unset.map((b) => (
                  <div className="fin-row is-quiet" key={b.id}>
                    <Client b={b} />
                    <span className="fin-what">{b.name}</span>
                    <span className="fin-meter" />
                    <span className="fin-note">
                      <b>
                        {hrs(b.hoursWorked)} of {hrs(b.hoursAgreed)} h
                      </b>
                    </span>
                    <span className="fin-amount">{money(b.price)}</span>
                    <span className="fin-status">
                      <span className="chip">Set in Productive</span>
                    </span>
                  </div>
                ))}
              </Section>
            )}

            <p className="fin-foot">
              Amounts are before GST. Hours and prices come from each budget in Productive. Invoices are the ones in Productive. One is open until it is marked sent there.
            </p>
          </>
        )}
      </main>
    </>
  );
}
