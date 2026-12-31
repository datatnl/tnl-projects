"use client";

/**
 * The Deals screen. It reads every sales deal from Productive through /api/deals and writes nothing.
 *
 * The page has two parts, one under the other, and each part is a board whose stages sit side by side:
 *   - Active Deals are real opportunities. A deal moves from one stage to the next.
 *   - Prospecting is the list of people to contact. Its stages are groups, so a deal stays put
 *     until the prospect replies, when it moves across to Active Deals.
 * Andrew asked for the side-by-side layout here, and for a detail panel like the Projects one.
 *
 * Every card shows how long it is since the last contact, from the Last contacted field on the deal.
 * Productive's own "last activity" date is not used, because any edit to the deal moves it.
 * Within a stage, deals never contacted come first, then the longest since contact.
 * Clicking a card fills the panel on the right with the deal's detail and its note.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DocBody from "@/components/DocBody";
import Screens from "@/components/Screens";
import type { DealRow, DealStage, DealsPayload } from "@/lib/types";

interface ApiError {
  error: string;
  message: string;
}

/** The panel width set on the Projects screen. This screen uses the same one. */
const SIDE_KEY = "tnl-projects:side-width";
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
const dayOf = (date: string) => `${Number(date.slice(8, 10))} ${SHORT[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const agoText = (days: number) => (days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);

interface Line extends DealRow {
  what: string;
  days: number | null;
}
interface Column {
  key: string;
  label: string;
  tone: string;
  quiet: boolean;
  rows: Line[];
}

/** Never contacted first, then the longest since contact, then by client. */
function byNeed(a: Line, b: Line) {
  if ((a.days === null) !== (b.days === null)) return a.days === null ? -1 : 1;
  return (b.days ?? 0) - (a.days ?? 0) || a.client.localeCompare(b.client) || a.name.localeCompare(b.name);
}

function Card({ d, quietDays, open, onOpen }: { d: Line; quietDays: number; open: boolean; onOpen: () => void }) {
  const age = d.days === null ? "Never" : `${d.days}d`;
  const tone = d.days === null ? "" : d.days >= quietDays ? " is-quiet" : " is-fresh";
  const said = d.days === null ? "No contact yet" : `Last contacted ${agoText(d.days)}`;
  return (
    <div
      className={`cell deal${open ? " is-open" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={open}
      title={`${d.name}. ${said}.`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="cell-text">
        <span className="cell-main">{d.client}</span>
        <span className="cell-sub">{d.value > 0 ? `${money(d.value)} · ${d.what}` : d.what}</span>
      </span>
      <span className={`deal-age${tone}`}>{age}</span>
    </div>
  );
}

function Board({ label, columns, quietDays, openId, onOpen }: { label: string; columns: Column[]; quietDays: number; openId: string | null; onOpen: (id: string) => void }) {
  return (
    <>
      <p className="fin-part">{label}</p>
      <section className="board view-kanban" aria-label={label} style={{ "--cols": columns.length } as React.CSSProperties}>
        {columns.map((c) => {
          return (
            <div key={c.key} className={`col tone-${c.tone}${c.quiet ? " is-quiet" : ""}`}>
              <div className="col-head">
                <h2>
                  <span className="col-toggle deal-head">
                    <span className="col-name">{c.label}</span>
                    <span className="count">{c.rows.length}</span>
                  </span>
                </h2>
              </div>
              <div className="col-body">
                {c.rows.length ? (
                  c.rows.map((d) => <Card key={d.id} d={d} quietDays={quietDays} open={d.id === openId} onOpen={() => onOpen(d.id)} />)
                ) : (
                  <p className="deal-empty">None</p>
                )}
              </div>
            </div>
          );
        })}
      </section>
    </>
  );
}

function Detail({ d, stage, quietDays, onBack }: { d: Line; stage: string; quietDays: number; onBack: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [d.id]);
  return (
    <div className="detail">
      <button className="side-back" type="button" onClick={onBack}>
        Back to deals
      </button>
      <div className="detail-head">
        <h2 ref={headingRef} tabIndex={-1}>
          {d.client}
        </h2>
        <p className="sub">{d.what}</p>
      </div>
      <p className="facts">
        <span>{stage}</span>
        <a href={d.url} target="_blank" rel="noopener noreferrer">
          Open in Productive
        </a>
      </p>
      <dl className="deal-facts">
        <div>
          <dt>Last contacted</dt>
          <dd className={d.days !== null && d.days >= quietDays ? "is-quiet" : undefined}>
            {d.days === null || !d.lastContacted ? "No contact yet" : `${dayOf(d.lastContacted)}, ${agoText(d.days)}`}
          </dd>
        </div>
        <div>
          <dt>Next step</dt>
          <dd>{d.nextStep || "None set"}</dd>
        </div>
        <div>
          <dt>Value</dt>
          <dd>{d.value > 0 ? money(d.value) : "None set"}</dd>
        </div>
      </dl>
      <section className="deal-sec" aria-label="Notes">
        <h3>Notes</h3>
        {d.note.length ? <DocBody blocks={d.note} /> : <p className="deal-none">No note on this deal in Productive.</p>}
      </section>
    </div>
  );
}

export default function Deals() {
  const [data, setData] = useState<DealsPayload | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<Date | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sideW, setSideW] = useState<number | null>(null);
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
    try {
      const width = Number(window.localStorage.getItem(SIDE_KEY));
      if (Number.isFinite(width) && width >= 300 && width <= 800) setSideW(width);
    } catch {
      // No saved width. The default stands.
    }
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
      // The client is the card's first line, so it is taken off the front of the title.
      what: d.name.startsWith(`${d.client} - `) ? d.name.slice(d.client.length + 3) : d.name,
      days: daysSince(d.lastContacted, today),
    }));
    const column = (s: DealStage): Column => ({ key: s.id, label: s.label, tone: s.tone, quiet: s.kind === "closed", rows: lines.filter((d) => d.stageId === s.id).sort(byNeed) });
    const active = data.stages.filter((s) => s.kind !== "group").map(column);
    const prospecting = data.stages.filter((s) => s.kind === "group").map(column);
    const stray = lines.filter((d) => !known.has(d.stageId)).sort(byNeed);
    const other: Column[] = stray.length ? [{ key: "other", label: "Other stages", tone: "slate", quiet: false, rows: stray }] : [];
    const closedIds = new Set(data.stages.filter((s) => s.kind === "closed").map((s) => s.id));
    const board = active.filter((c) => !closedIds.has(c.key)).flatMap((c) => c.rows);
    const prospects = prospecting.flatMap((c) => c.rows);
    const open = [...board, ...prospects, ...stray];
    return {
      active,
      prospecting,
      other,
      lines,
      known,
      board,
      prospects,
      open,
      value: board.reduce((s, d) => s + d.value, 0),
      never: open.filter((d) => d.days === null).length,
      quiet: open.filter((d) => d.days !== null && d.days >= data.quietDays).length,
    };
  }, [data, today]);

  const selected = view && openId ? view.lines.find((d) => d.id === openId) || null : null;
  const pick = useCallback((id: string) => setOpenId((cur) => (cur === id ? null : id)), []);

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

      <div className={`shell${selected ? " has-selection" : ""}`} style={sideW ? ({ "--side-w": `${sideW}px` } as React.CSSProperties) : undefined}>
        <main className="main deals-main">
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
                  <span className="fin-tile-value">{view.board.length}</span>
                  <span className="fin-tile-sub">{view.value > 0 ? `${money(view.value)} in value` : "No value set yet"}</span>
                </div>
                <div className="fin-tile tone-green">
                  <span className="fin-tile-label">Prospects</span>
                  <span className="fin-tile-value">{view.prospects.length}</span>
                  <span className="fin-tile-sub">
                    in {view.prospecting.length} {view.prospecting.length === 1 ? "group" : "groups"}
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

              <Board label="Active Deals" columns={view.active} quietDays={data.quietDays} openId={openId} onOpen={pick} />
              <Board label="Prospecting" columns={view.prospecting} quietDays={data.quietDays} openId={openId} onOpen={pick} />
              {view.other.length > 0 && <Board label="Other stages" columns={view.other} quietDays={data.quietDays} openId={openId} onOpen={pick} />}

              <p className="fin-foot">
                The figure on each card is days since last contact, from the Last contacted field on the deal in Productive. In each stage, deals never contacted come first, then the longest since contact.
              </p>
            </>
          )}
        </main>

        <aside className="side" aria-label="Deal detail">
          {selected && data && view ? (
            <Detail key={selected.id} d={selected} stage={view.known.get(selected.stageId)?.label || selected.stageName || "Stage not known"} quietDays={data.quietDays} onBack={() => setOpenId(null)} />
          ) : (
            <div className="side-empty">
              <h2>No deal selected</h2>
              <p>Click a deal to see its detail here.</p>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
