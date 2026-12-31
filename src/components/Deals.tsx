"use client";

/**
 * The Deals screen. It reads every sales deal from Productive through /api/deals. The one thing
 * it writes is a deal's stage, when a deal is dragged onto another column.
 *
 * The page has two parts, one under the other, and each part is a board whose stages sit side by side:
 *   - Active Deals are real opportunities. A deal moves from one stage to the next.
 *   - Prospecting is the list of people to contact. Its stages are groups, so a deal stays put
 *     until the prospect replies, when it is dragged across to Active Deals.
 * Andrew asked for the side-by-side layout here, for a detail panel like the Projects one, and then
 * for deals to drag between columns and for columns to collapse, which gives a laptop screen room.
 *
 * A drag only ever changes the stage. The order inside a column is not the user's to set: it is
 * always never contacted first, then the longest since contact.
 *
 * Every card shows how long it is since the last contact, from the Last contacted field on the deal.
 * Productive's own "last activity" date is not used, because any edit to the deal moves it.
 * Within a stage, deals never contacted come first, then the longest since contact.
 * Clicking a card fills the panel on the right with the deal's detail and its note.
 *
 * A collapsed column is a narrow strip with its name running down it, and it still takes a dropped
 * deal. Which columns are collapsed is a screen preference kept in the browser. Until one is
 * clicked, the won and lost columns start collapsed.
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
/** Which columns this browser has collapsed on this screen. A screen preference, nothing more. */
const COLLAPSED_KEY = "tnl-projects:deals-collapsed";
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
  /** False for the column of deals in a stage the app does not know: nothing can be dropped there. */
  droppable: boolean;
  rows: Line[];
}
type Stage = { stageId: string; stageName: string };
/** What the two boards share: which columns are collapsed, and the drag in progress. */
interface BoardCtx {
  quietDays: number;
  openId: string | null;
  collapsed: Set<string>;
  dragging: string | null;
  over: string | null;
  saving: Record<string, number>;
  onOpen: (id: string) => void;
  onToggle: (key: string) => void;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onOver: React.Dispatch<React.SetStateAction<string | null>>;
  onDropOn: (id: string, key: string) => void;
}

/** Never contacted first, then the longest since contact, then by client. */
function byNeed(a: Line, b: Line) {
  if ((a.days === null) !== (b.days === null)) return a.days === null ? -1 : 1;
  return (b.days ?? 0) - (a.days ?? 0) || a.client.localeCompare(b.client) || a.name.localeCompare(b.name);
}

function Card({ d, ctx }: { d: Line; ctx: BoardCtx }) {
  const { quietDays } = ctx;
  const open = d.id === ctx.openId;
  const onOpen = () => ctx.onOpen(d.id);
  // No contact yet is a plain dash. Andrew found the word "Never" repeated down a column distracting.
  const age = d.days === null ? "-" : `${d.days}d`;
  const tone = d.days === null ? "" : d.days >= quietDays ? " is-quiet" : " is-fresh";
  const said = d.days === null ? "No contact yet" : `Last contacted ${agoText(d.days)}`;
  return (
    <div
      className={`cell deal${open ? " is-open" : ""}${ctx.saving[d.id] ? " is-saving" : ""}${ctx.dragging === d.id ? " is-dragging" : ""}`}
      data-id={d.id}
      role="button"
      tabIndex={0}
      draggable
      aria-pressed={open}
      title={`${d.name}. ${said}. Drag to another stage to move it.`}
      onClick={onOpen}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", d.id);
        e.dataTransfer.effectAllowed = "move";
        ctx.onDragStart(d.id);
      }}
      onDragEnd={ctx.onDragEnd}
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
      <span className={`deal-age${tone}`} aria-label={d.days === null ? "No contact yet" : undefined}>
        {age}
      </span>
    </div>
  );
}

function Board({ label, columns, ctx }: { label: string; columns: Column[]; ctx: BoardCtx }) {
  const { collapsed, dragging } = ctx;
  return (
    <>
      <p className="fin-part">{label}</p>
      <section
        className="board view-kanban"
        aria-label={label}
        style={
          {
            "--cols": columns.length,
            // A collapsed column is a narrow strip, and the open ones share the rest.
            "--kanban-cols": columns.map((c) => (collapsed.has(c.key) ? "var(--strip-w)" : "minmax(150px, 1fr)")).join(" "),
          } as React.CSSProperties
        }
      >
        {columns.map((c) => {
          const isCollapsed = collapsed.has(c.key);
          // A column lights up only when dropping there would move the deal.
          const isTarget = c.droppable && dragging !== null && ctx.over === c.key && !c.rows.some((d) => d.id === dragging);
          // Browsers send "dragenter" when the pointer crosses onto a new element and "dragover"
          // while it stays on one. The whole column is one target, collapsed or not.
          const track = (e: React.DragEvent<HTMLDivElement>) => {
            if (!dragging || !c.droppable) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            ctx.onOver(c.key);
          };
          return (
            <div
              key={c.key}
              className={`col tone-${c.tone}${isTarget ? " is-over" : ""}${c.quiet ? " is-quiet" : ""}${isCollapsed ? " is-collapsed" : ""}`}
              onDragEnter={track}
              onDragOver={track}
              onDragLeave={(e) => {
                // Leaving one card for another inside the column is not leaving the column. Some
                // browsers do not say where the pointer went, so fall back to where it is.
                const to = e.relatedTarget as Node | null;
                const box = e.currentTarget.getBoundingClientRect();
                const stillInside = to
                  ? e.currentTarget.contains(to)
                  : e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom;
                // The browser enters the next column before it leaves this one, so only clear
                // the target if it is still this column.
                if (!stillInside) ctx.onOver((cur) => (cur === c.key ? null : cur));
              }}
              onDrop={(e) => {
                if (!c.droppable) return;
                e.preventDefault();
                const id = e.dataTransfer.getData("text/plain");
                // A dropped deal is redrawn in its new column before the browser sends "dragend"
                // to the old card, so that event never arrives. Clear the drag here.
                ctx.onDragEnd();
                if (id) ctx.onDropOn(id, c.key);
              }}
            >
              <div className="col-head">
                <h2>
                  <button
                    type="button"
                    className="col-toggle"
                    aria-expanded={!isCollapsed}
                    aria-controls={`stage-${c.key}`}
                    title={isCollapsed ? `Show ${c.label}` : `Hide ${c.label}`}
                    onClick={() => ctx.onToggle(c.key)}
                  >
                    <svg className="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                      <path d="M4.25 2.5 7.75 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span className="col-name">{c.label}</span>
                    <span className="count">{c.rows.length}</span>
                  </button>
                </h2>
              </div>
              <div className="col-body" id={`stage-${c.key}`} hidden={isCollapsed}>
                {!isCollapsed && (c.rows.length ? c.rows.map((d) => <Card key={d.id} d={d} ctx={ctx} />) : <p className="deal-empty">None</p>)}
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
  /** The collapsed columns. Null until this browser has collapsed or opened one, when the defaults stand. */
  const [closedCols, setClosedCols] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<string | null>(null);
  const inFlight = useRef(false);
  const dataRef = useRef<DealsPayload | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const scrollBy = useRef(0);
  /** One save at a time per deal, in the order the drags were made. */
  const queues = useRef<Record<string, Promise<void>>>({});
  const waiting = useRef<Record<string, number>>({});
  /** The stage Productive holds for a deal with a save under way, as far as the screen knows. */
  const held = useRef<Record<string, Stage>>({});

  const store = useCallback((next: DealsPayload) => {
    dataRef.current = next;
    setData(next);
  }, []);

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
        store(body as DealsPayload);
        setError(null);
      }
    } catch {
      setError({ error: "unreachable", message: "The server could not be reached. Check your connection." });
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    setToday(new Date());
    try {
      const width = Number(window.localStorage.getItem(SIDE_KEY));
      if (Number.isFinite(width) && width >= 300 && width <= 800) setSideW(width);
    } catch {
      // No saved width. The default stands.
    }
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? "null");
      if (Array.isArray(saved)) setClosedCols(saved.filter((k): k is string => typeof k === "string"));
    } catch {
      // Nothing saved. The defaults stand.
    }
    load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // A long column scrolls inside the left pane. While a deal is being dragged, holding it near
  // the pane's top or bottom edge scrolls the pane, so a prospect far down can reach Active Deals.
  useEffect(() => {
    if (!dragging) {
      scrollBy.current = 0;
      return;
    }
    let frame = 0;
    const tick = () => {
      if (mainRef.current && scrollBy.current) mainRef.current.scrollTop += scrollBy.current;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

  /** The won and lost columns start collapsed. They are history, and the room is better spent on open deals. */
  const startCollapsed = useCallback(() => (dataRef.current?.stages || []).filter((s) => s.kind === "closed").map((s) => s.id), []);

  const toggleCol = useCallback(
    (key: string) => {
      setClosedCols((cur) => {
        const base = cur ?? startCollapsed();
        const next = base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
        try {
          window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
        } catch {
          /* no storage: the choice lasts until the page is reloaded */
        }
        return next;
      });
    },
    [startCollapsed],
  );

  const patchDeal = useCallback(
    (id: string, to: Stage) => {
      const cur = dataRef.current;
      if (!cur) return;
      store({ ...cur, deals: cur.deals.map((d) => (d.id === id ? { ...d, ...to } : d)) });
    },
    [store],
  );

  /**
   * Moves a deal to another stage. The card moves at once, then the change is saved to Productive.
   * If the save fails, the card goes back to the stage Productive holds, with a message.
   */
  const move = useCallback(
    (id: string, stageId: string) => {
      const cur = dataRef.current;
      const deal = cur?.deals.find((d) => d.id === id);
      const stage = cur?.stages.find((s) => s.id === stageId);
      if (!deal || !stage || deal.stageId === stage.id) return;
      if (!held.current[id]) held.current[id] = { stageId: deal.stageId, stageName: deal.stageName };
      const to: Stage = { stageId: stage.id, stageName: stage.label };
      patchDeal(id, to);
      waiting.current[id] = (waiting.current[id] || 0) + 1;
      setSaving((s) => ({ ...s, [id]: (s[id] || 0) + 1 }));

      const save = async () => {
        let failed: string | null = null;
        try {
          const res = await fetch(`/api/deals/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stage: stage.id }),
          }).catch(() => null);
          if (!res) throw new Error("The server could not be reached.");
          if (res.status === 401) {
            window.location.assign("/login");
            return;
          }
          const body = await res.json().catch(() => null);
          if (!res.ok) throw new Error(body?.message || "Productive did not save the change.");
          held.current[id] = to;
        } catch (e) {
          failed = e instanceof Error ? e.message : "Try again.";
        } finally {
          waiting.current[id] = Math.max(0, (waiting.current[id] || 1) - 1);
          // Once no more saves are waiting for this deal, show the stage Productive holds.
          if (waiting.current[id] === 0) {
            const settled = held.current[id];
            delete held.current[id];
            if (settled) patchDeal(id, settled);
          }
          if (failed) setToast(`Not saved. ${failed}`);
          setSaving((s) => ({ ...s, [id]: Math.max(0, (s[id] || 1) - 1) }));
          // After a failed save, read Productive again. If the change did go through after all,
          // the board shows it, and the screen never disagrees with Productive.
          if (failed && waiting.current[id] === 0) void load();
        }
      };
      queues.current[id] = (queues.current[id] || Promise.resolve()).then(save, save);
    },
    [patchDeal, load],
  );

  const endDrag = useCallback(() => {
    setDragging(null);
    setOver(null);
  }, []);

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
    const column = (s: DealStage): Column => ({
      key: s.id,
      label: s.label,
      tone: s.tone,
      quiet: s.kind === "closed",
      droppable: true,
      rows: lines.filter((d) => d.stageId === s.id).sort(byNeed),
    });
    const active = data.stages.filter((s) => s.kind !== "group").map(column);
    const prospecting = data.stages.filter((s) => s.kind === "group").map(column);
    const stray = lines.filter((d) => !known.has(d.stageId)).sort(byNeed);
    const other: Column[] = stray.length ? [{ key: "other", label: "Other stages", tone: "slate", quiet: false, droppable: false, rows: stray }] : [];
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
  const savingCount = Object.values(saving).filter((n) => n > 0).length;
  const collapsed = useMemo(() => new Set(closedCols ?? (data ? data.stages.filter((s) => s.kind === "closed").map((s) => s.id) : [])), [closedCols, data]);
  const ctx: BoardCtx | null = data
    ? {
        quietDays: data.quietDays,
        openId,
        collapsed,
        dragging,
        over,
        saving,
        onOpen: pick,
        onToggle: toggleCol,
        onDragStart: setDragging,
        onDragEnd: endDrag,
        onOver: setOver,
        onDropOn: move,
      }
    : null;

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
        <Screens current="deals" />
        <span className="bar-stamp" aria-live="polite">
          {savingCount > 0 ? "Saving to Productive" : loading && !data ? "Loading from Productive" : data ? `Productive, ${fmtTime(data.fetchedAt)}` : "Productive not loaded"}
        </span>
        <button className="bar-btn" type="button" onClick={() => load()} disabled={loading}>
          Refresh
        </button>
        <button className="bar-btn" type="button" onClick={signOut}>
          Sign out
        </button>
      </header>

      <div className={`shell${selected ? " has-selection" : ""}`} style={sideW ? ({ "--side-w": `${sideW}px` } as React.CSSProperties) : undefined}>
        <main
          className="main deals-main"
          ref={mainRef}
          onDragOver={(e) => {
            if (!dragging) return;
            const pane = e.currentTarget.getBoundingClientRect();
            const edge = 56;
            const above = pane.top + edge - e.clientY;
            const below = e.clientY - (pane.bottom - edge);
            scrollBy.current = above > 0 ? -Math.min(16, Math.ceil(above / 3)) : below > 0 ? Math.min(16, Math.ceil(below / 3)) : 0;
          }}
        >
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

          {data && view && ctx && (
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

              <Board label="Active Deals" columns={view.active} ctx={ctx} />
              <Board label="Prospecting" columns={view.prospecting} ctx={ctx} />
              {view.other.length > 0 && <Board label="Other stages" columns={view.other} ctx={ctx} />}

              <p className="fin-foot">
                The figure on each card is days since last contact, from the Last contacted field on the deal in Productive. A dash means no contact yet. In each stage, deals never contacted come first, then the longest since contact. Drag a deal onto another stage to move it
                there in Productive. Click a stage's name to collapse or open it.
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

      <div className="toast" role="status" aria-live="polite" hidden={!toast}>
        {toast}
      </div>
    </>
  );
}
