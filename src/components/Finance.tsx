"use client";

/**
 * The Finance screen. It reads every budget from Productive through /api/finance
 * and writes nothing. A budget's charge type and its Xero invoices are custom
 * fields on the budget (src/config/fields.ts), filled in outside this app.
 *
 * How a month is read:
 *   - A retainer belongs to the month its budget starts in. It is to invoice until
 *     its recorded invoices add up to its price, whether the budget is open or closed.
 *     One left over from an earlier month stays on the To invoice list.
 *   - A block of hours is invoiced upfront and then drawn down.
 *   - A fixed project is in progress while its budget is open. Once the budget is
 *     closed it is to invoice, until its invoices add up to its price.
 *   - An invoice belongs to the month of its own date.
 *   - A budget with no charge type is listed apart, unless it is on an internal project.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Screens from "@/components/Screens";
import type { BudgetRow, FinancePayload } from "@/lib/types";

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

interface InvoiceRow {
  key: string;
  number: string;
  date: string | null;
  amount: number;
  client: string;
  what: string;
  url: string;
  month: string | null;
}

function build(budgets: BudgetRow[], sel: string, current: string, months: string[]) {
  const byClient = (a: BudgetRow, b: BudgetRow) => a.client.localeCompare(b.client) || a.name.localeCompare(b.name);
  const invoices: InvoiceRow[] = [];
  for (const b of budgets) {
    for (const i of b.invoices) {
      invoices.push({
        key: `${b.id}:${i.number}`,
        number: i.number,
        date: i.date,
        amount: i.amount || 0,
        client: b.client,
        what: whatOf(b),
        url: b.url,
        month: monthKey(i.date),
      });
    }
  }
  const perMonth = months.map((key) => {
    const rows = invoices.filter((i) => i.month === key);
    return { key, count: rows.length, total: round2(rows.reduce((s, i) => s + i.amount, 0)) };
  });
  const priced = budgets.filter((b) => b.price > 0).sort(byClient);
  const startedBy = (b: BudgetRow) => (monthKey(b.start) || "") <= sel;
  const retainers = priced.filter((b) => b.type === "retainer" && monthKey(b.start) === sel);
  const blocks = priced.filter((b) => b.type === "block" && !b.closedAt && startedBy(b));
  const fixed = priced.filter((b) => b.type === "fixed" && !b.closedAt && startedBy(b));
  const toInvoice = [
    ...priced
      .filter((b) => b.type === "retainer" && startedBy(b) && !settled(b))
      .map((b) => ({ b, why: monthKey(b.start) === sel ? "Retainer month" : "Earlier month" })),
    ...priced.filter((b) => b.type === "block" && startedBy(b) && !settled(b)).map((b) => ({ b, why: "Paid upfront" })),
    ...priced
      .filter((b) => b.type === "fixed" && b.closedAt && (monthKey(b.closedAt) || "") <= sel && !settled(b))
      .map((b) => ({ b, why: "Finished" })),
  ];
  const sent = invoices
    .filter((i) => i.month === sel)
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.number.localeCompare(b.number));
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
    toInvoiceTotal: round2(toInvoice.reduce((s, r) => s + owing(r.b), 0)),
    sentTotal: round2(sent.reduce((s, i) => s + i.amount, 0)),
    wip: round2(fixed.reduce((s, b) => s + owing(b), 0)),
    past: sel < current,
  };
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
  const view = useMemo(() => (data && sel ? build(data.budgets, sel, current, months) : null), [data, sel, current, months]);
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
                  {view.toInvoice.length} {view.toInvoice.length === 1 ? "item" : "items"}, no invoice yet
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
              empty={`Nothing left to invoice up to the end of ${monthName}.`}
            >
              {view.toInvoice.map(({ b, why }) => (
                <div className="fin-row" key={b.id}>
                  <Client b={b} />
                  <span className="fin-what">{whatOf(b)}</span>
                  <span className="fin-meter" />
                  <span className="fin-note">
                    <b>{why}</b>
                    <small>{b.invoiced > 0 ? `${money(b.invoiced)} already invoiced` : "Nothing invoiced yet"}</small>
                  </span>
                  <span className="fin-amount">{money(owing(b))}</span>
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
                    {settled(b) ? <span className="chip is-done">{numbers(b)}</span> : <span className="chip is-due">To invoice</span>}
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
                    {settled(b) ? <span className="chip is-done">{numbers(b)}</span> : <span className="chip is-due">To invoice</span>}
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
                    {settled(b) ? (
                      <span className="chip is-done">{numbers(b)}</span>
                    ) : b.invoiced > 0 ? (
                      <span className="chip is-part">{money(owing(b))} to bill</span>
                    ) : (
                      <span className="chip">In progress</span>
                    )}
                  </span>
                </div>
              ))}
            </Section>

            <Section
              tone="cyan"
              title={`Invoices sent, ${monthName}`}
              count={view.sent.length}
              total={view.sent.length ? money(view.sentTotal) : undefined}
              empty={`No invoice is recorded for ${monthName}.`}
            >
              {view.sent.map((i) => (
                <div className="fin-row" key={i.key}>
                  <a className="fin-client" href={i.url} target="_blank" rel="noreferrer" title="Open the budget in Productive.">
                    {i.client}
                  </a>
                  <span className="fin-what">{i.what}</span>
                  <span className="fin-meter" />
                  <span className="fin-note">
                    <b>{dayOf(i.date)}</b>
                  </span>
                  <span className="fin-amount">{money(i.amount)}</span>
                  <span className="fin-status">
                    <span className="chip is-done">{i.number}</span>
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
              Amounts are before GST. Hours and prices come from each budget in Productive. Invoices are the ones recorded on the budget from Xero.
            </p>
          </>
        )}
      </main>
    </>
  );
}
