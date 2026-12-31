"use client";

/**
 * The Deals screen. It reads every sales deal from Productive through /api/deals and writes nothing.
 *
 * Productive holds two pipelines, and the screen shows them as two parts:
 *   - Active Deals are real opportunities. A deal moves from one stage to the next.
 *   - Prospecting is the list of people to contact. Its stages are groups, so a deal stays put
 *     until the prospect replies, when it moves across to Active Deals.
 *
 * Every row shows how long it is since the last contact, from the Last contacted field on the deal.
 * Productive's own "last activity" date is not used, because any edit to the deal moves it.
 * Within a band, deals never contacted come first, then the longest since contact.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Screens from "@/components/Screens";
import type { DealRow, DealStage, DealsPayload } from "@/lib/types";

interface ApiError {
  error: string;
  message: string;
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

function money(n: number): string {
  return new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
}
function fmtTime(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "am" : "pm"}`;
}
/** Whole days from a YYYY-MM-DD date to today. Null when there is no date. */
function daysSince(date: string | null, today: Date): number | null {
  if (!date) return null;
  const then = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((now.getTime() - then.getTime()) / 86400000));
}
const dayOf = (date: string) => `${Number(date.slice(8, 10))} ${SHORT[Number(date.slice(5, 7)) - 1]}`;

interface Line extends DealRow {
  what: string;
  days: number | null;
}

/** Never contacted first, then the longest since contact, then by client. */
function byNeed(a: Line, b: Line) {
  if ((a.days === null) !== (b.days === null)) return a.days === null ? -1 : 1;
  return (b.days ?? 0) - (a.days ?? 0) || a.client.localeCompare(b.client) || a.name.localeCompare(b.name);
}

function Row({ d, stage, quietDays }: { d: Line; stage: DealStage | null; quietDays: number }) {
  const closed = stage?.kind === "closed";
  return (
    <div className="fin-row">
      <a className="fin-client" href={d.url} target="_blank" rel="noreferrer" title={`${d.name}. Open the deal in Productive.`}>
        {d.client}
      </a>
      <span className="fin-what">{d.what}</span>
      <span className="fin-meter fin-next">{d.nextStep}</span>
      <span className="fin-note">
        <b>{d.days === null ? "No contact yet" : d.days === 0 ? "Today" : d.days === 1 ? "Yesterday" : `${d.days} days ago`}</b>
        {d.lastContacted ? <small>{dayOf(d.lastContacted)}</small> : null}
      </span>
      <span className="fin-amount">{d.value > 0 ? money(d.value) : ""}</span>
      <span className="fin-status">
        {closed ? (
          <span className="chip">{stage?.label.replace(/ Deals$/, "")}</span>
        ) : d.days === null ? (
          <span className="chip">Not contacted</span>
        ) : d.days >= quietDays ? (
          <span className="chip is-due">Quiet {d.days} days</span>
        ) : (
          <span className="chip is-done">In touch</span>
        )}
      </span>
    </div>
  );
}

function Band({
  tone,
  title,
  rows,
  stage,
  quietDays,
  open,
  empty,
}: {
  tone: string;
  title: string;
  rows: Line[];
  stage: DealStage | null;
  quietDays: number;
  open: boolean;
  empty: string;
}) {
  const total = rows.reduce((s, d) => s + d.value, 0);
  return (
    <details className={`fin-sec tone-${tone}`} open={open} aria-label={title}>
      <summary className="fin-head">
        <h2>{title}</h2>
        <span className="count">{rows.length}</span>
        {total > 0 ? <span className="fin-total">{money(total)}</span> : null}
      </summary>
      <div className="fin-body">
        {rows.length ? rows.map((d) => <Row key={d.id} d={d} stage={stage} quietDays={quietDays} />) : <p className="fin-empty">{empty}</p>}
      </div>
    </details>
  );
}

export default function Deals() {
  const [data, setData] = useState<DealsPayload | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<Date | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetch("/api/deals", { cache: "no-store" });
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const body = await res.json();
      if (!res.ok) setError(body as ApiError);
      else {
        setData(body as DealsPayload);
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

  const view = useMemo(() => {
    if (!data || !today) return null;
    const known = new Map(data.stages.map((s) => [s.id, s]));
    const lines: Line[] = data.deals.map((d) => ({
      ...d,
      // The client has its own column, so it is taken off the front of the title.
      what: d.name.startsWith(`${d.client} - `) ? d.name.slice(d.client.length + 3) : d.name,
      days: daysSince(d.lastContacted, today),
    }));
    const inStage = (id: string) => lines.filter((d) => d.stageId === id).sort(byNeed);
    const of = (kind: DealStage["kind"]) => data.stages.filter((s) => s.kind === kind).map((s) => ({ stage: s, rows: inStage(s.id) }));
    const board = of("board");
    const closed = of("closed");
    const groups = of("group");
    const other = lines.filter((d) => !known.has(d.stageId)).sort(byNeed);
    const active = board.flatMap((b) => b.rows);
    const prospects = groups.flatMap((g) => g.rows);
    const open = [...active, ...prospects, ...other];
    return {
      board,
      closed,
      groups,
      other,
      active,
      prospects,
      open,
      value: active.reduce((s, d) => s + d.value, 0),
      never: open.filter((d) => d.days === null).length,
      quiet: open.filter((d) => d.days !== null && d.days >= data.quietDays).length,
    };
  }, [data, today]);

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
        <Screens current="deals" />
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
        {!data && loading && <p className="fin-wait">Loading deals from Productive</p>}

        {!data && !loading && error && (
          <section className="panel">
            <h1>{error.error === "not_configured" ? "Productive is not connected" : "Could not load the deals"}</h1>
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
            <div className="fin-tiles">
              <div className="fin-tile tone-violet">
                <span className="fin-tile-label">Active deals</span>
                <span className="fin-tile-value">{view.active.length}</span>
                <span className="fin-tile-sub">{view.value > 0 ? `${money(view.value)} in value` : "No value set yet"}</span>
              </div>
              <div className="fin-tile tone-green">
                <span className="fin-tile-label">Prospects</span>
                <span className="fin-tile-value">{view.prospects.length}</span>
                <span className="fin-tile-sub">
                  in {view.groups.length} {view.groups.length === 1 ? "group" : "groups"}
                </span>
              </div>
              <div className="fin-tile tone-amber">
                <span className="fin-tile-label">Not yet contacted</span>
                <span className="fin-tile-value">{view.never}</span>
                <span className="fin-tile-sub">of {view.open.length} open</span>
              </div>
              <div className="fin-tile tone-red">
                <span className="fin-tile-label">Quiet {data.quietDays} days or more</span>
                <span className="fin-tile-value">{view.quiet}</span>
                <span className="fin-tile-sub">since last contact</span>
              </div>
            </div>

            <p className="fin-part">Active Deals</p>
            {view.board.map(({ stage, rows }) => (
              <Band key={stage.id} tone={stage.tone} title={stage.label} rows={rows} stage={stage} quietDays={data.quietDays} open empty="No deal at this stage." />
            ))}
            {view.closed.map(({ stage, rows }) => (
              <Band key={stage.id} tone={stage.tone} title={stage.label} rows={rows} stage={stage} quietDays={data.quietDays} open={false} empty="None." />
            ))}

            <p className="fin-part">Prospecting</p>
            {view.groups.map(({ stage, rows }) => (
              <Band key={stage.id} tone={stage.tone} title={stage.label} rows={rows} stage={stage} quietDays={data.quietDays} open empty="Nobody in this group." />
            ))}

            {view.other.length > 0 && (
              <Band tone="slate" title="Other stages" rows={view.other} stage={null} quietDays={data.quietDays} open empty="" />
            )}

            <p className="fin-foot">
              Last contact comes from the Last contacted field on each deal in Productive. Within a band, deals never contacted come first, then the longest since contact.
            </p>
          </>
        )}
      </main>
    </>
  );
}
