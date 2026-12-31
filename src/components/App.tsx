"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Screens from "@/components/Screens";
import type { ApiError, DocBlock, DocsPayload, DonePayload, FieldView, Payload, ProjectRow, TaskRow, TasksPayload, Value } from "@/lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNSET = "unset";

/** The two layouts of the first screen. Same projects, same drag and drop, different shape. */
type View = "stacked" | "kanban";
const VIEWS: { key: View; label: string }[] = [
  { key: "stacked", label: "Stacked" },
  { key: "kanban", label: "Kanban" },
];
/** Which layout this browser last used. A screen preference, not project data. */
const VIEW_KEY = "tnl-projects:view";
/** Which sections this browser has collapsed. Also a screen preference. One set, used by both layouts. */
const COLLAPSED_KEY = "tnl-projects:collapsed";
/** Which sections this browser shows with the flagged projects first. A way of looking, so also a screen preference. */
const ATTENTION_FIRST_KEY = "tnl-projects:attention-first";
/** Which sections of the right panel this browser has closed. A screen preference only. */
const PANEL_CLOSED_KEY = "tnl-projects:panel-closed";
/** How wide this browser has made the detail panel. Keep the default and limits in step with globals.css. */
const SIDE_KEY = "tnl-projects:side-width";
const SIDE_DEFAULT = 380;
const SIDE_MIN = 300;
const SIDE_MAX = 800;
/** The board always keeps at least this much width, however wide the panel is dragged. */
const MAIN_MIN = 480;
function clampSide(width: number) {
  const room = typeof window === "undefined" ? SIDE_MAX : window.innerWidth - MAIN_MIN;
  return Math.round(Math.max(SIDE_MIN, Math.min(SIDE_MAX, room, width)));
}

/** Below this width the detail cannot sit beside the board, so it opens as a full screen. Keep in step with globals.css. */
const SHEET_QUERY = "(max-width: 1099px)";

/**
 * A project's place within its status is a whole number in Productive, lower first.
 * Places are handed out this far apart, so dropping a project between two others
 * usually means one save (the number halfway between) and not renumbering the group.
 */
const ORDER_STEP = 1024;

/** At most this many saves run at once, so renumbering a long group stays well inside Productive's rate limit. */
const MAX_SAVES = 4;
let savesRunning = 0;
const savesWaiting: (() => void)[] = [];
function inSaveSlot<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      savesRunning++;
      job()
        .then(resolve, reject)
        .finally(() => {
          savesRunning--;
          savesWaiting.shift()?.();
        });
    };
    if (savesRunning < MAX_SAVES) start();
    else savesWaiting.push(start);
  });
}

interface Row {
  p: ProjectRow;
  bucket: string;
  flagged: boolean;
}
interface Group {
  key: string;
  label: string;
  quiet: boolean;
  tone: string;
  /** The status written when a project is dropped here. Null clears it. */
  moveSets: Value;
  /** The projects in the order they are shown. */
  rows: Row[];
  /** The projects in their own order: by place, then by name. The same as `rows` unless the section is sorted. */
  base: Row[];
  /** Shown with the flagged projects first. */
  sorted: boolean;
  flaggedCount: number;
}
/** Where a dragged project would land: before the row at `index` of that group, or after the last. */
interface Drop {
  group: string;
  index: number;
}

function pad(n: number) {
  return n < 10 ? `0${n}` : String(n);
}
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtDay(d: Date) {
  const far = Math.abs(Date.now() - d.getTime()) > 150 * 86_400_000 && d.getFullYear() !== new Date().getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${far ? ` ${d.getFullYear()}` : ""}`;
}
function fmtYmd(ymd: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return m ? fmtDay(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : ymd;
}
function fmtTime(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "am" : "pm"}`;
}
function ago(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  return { date: fmtDay(d), days, text: days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago` };
}

/** Which row of a group the pointer is above the middle of. Equal to the row count when it is below them all. */
function dropIndexAt(groupEl: HTMLElement, pointerY: number) {
  const rows = Array.from(groupEl.querySelectorAll<HTMLElement>(".col-body > .cell"));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect();
    if (pointerY < r.top + r.height / 2) return i;
  }
  return rows.length;
}

export default function App() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [saving, setSaving] = useState<Record<string, number>>({});
  const [view, setView] = useState<View>("stacked");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [attentionFirst, setAttentionFirst] = useState<Record<string, boolean>>({});
  const [sideW, setSideW] = useState(SIDE_DEFAULT);
  const [resizing, setResizing] = useState(false);

  const dataRef = useRef<Payload | null>(null);
  const loadedAt = useRef(0);
  const inFlight = useRef(false);
  const queues = useRef<Record<string, Promise<void>>>({});
  const lastFocus = useRef<HTMLElement | null>(null);
  const sideRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const scrollBy = useRef(0);
  const grabOffset = useRef(0);
  const refocus = useRef<string | null>(null);

  const store = useCallback((next: Payload | null) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const load = useCallback(
    async (quiet = false) => {
      if (inFlight.current) return;
      inFlight.current = true;
      if (!quiet) setLoading(true);
      try {
        const res = await fetch("/api/projects", { cache: "no-store" });
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const body = await res.json();
        if (!res.ok) {
          if (dataRef.current) setToast(`Refresh failed. ${body?.message || ""}`.trim());
          else setError(body as ApiError);
        } else {
          store(body as Payload);
          setError(null);
          loadedAt.current = Date.now();
        }
      } catch {
        if (dataRef.current) setToast("Refresh failed. The server could not be reached.");
        else setError({ error: "unreachable", message: "The server could not be reached. Check your connection." });
      } finally {
        inFlight.current = false;
        setLoading(false);
      }
    },
    [store],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Come back to the layout this browser used last. Storage can be blocked, so both ends are guarded.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_KEY);
      if (saved === "kanban" || saved === "stacked") setView(saved);
    } catch {
      /* no storage: the default layout stands */
    }
  }, []);
  // The same for which sections are collapsed.
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) || "[]");
      if (Array.isArray(saved)) setCollapsed(Object.fromEntries(saved.filter((k) => typeof k === "string").map((k) => [k, true])));
    } catch {
      /* no storage, or not what was expected: every section starts open */
    }
  }, []);
  // And for which sections show their flagged projects first, and how wide the detail panel is.
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(ATTENTION_FIRST_KEY) || "[]");
      if (Array.isArray(saved)) setAttentionFirst(Object.fromEntries(saved.filter((k) => typeof k === "string").map((k) => [k, true])));
      const width = Number(window.localStorage.getItem(SIDE_KEY));
      if (Number.isFinite(width) && width > 0) setSideW(clampSide(width));
    } catch {
      /* no storage: nothing is sorted and the panel is its usual width */
    }
  }, []);
  const toggleSort = useCallback((key: string) => {
    setAttentionFirst((cur) => {
      const next = { ...cur, [key]: !cur[key] };
      try {
        window.localStorage.setItem(ATTENTION_FIRST_KEY, JSON.stringify(Object.keys(next).filter((k) => next[k])));
      } catch {
        /* no storage: the choice lasts until the page is reloaded */
      }
      return next;
    });
  }, []);
  /** Sets the detail panel's width and remembers it. */
  const commitSide = useCallback((width: number) => {
    const next = clampSide(width);
    setSideW(next);
    try {
      window.localStorage.setItem(SIDE_KEY, String(next));
    } catch {
      /* no storage: the width lasts until the page is reloaded */
    }
  }, []);

  const toggleGroup = useCallback((key: string) => {
    setCollapsed((cur) => {
      const next = { ...cur, [key]: !cur[key] };
      try {
        window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(Object.keys(next).filter((k) => next[k])));
      } catch {
        /* no storage: the choice lasts until the page is reloaded */
      }
      return next;
    });
  }, []);

  const chooseView = useCallback((next: View) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* no storage: the choice lasts until the page is reloaded */
    }
  }, []);

  // Coming back to the tab after a minute picks up changes made in Productive.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && loadedAt.current && Date.now() - loadedAt.current > 60_000) load(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const patchRow = useCallback(
    (id: string, fn: (p: ProjectRow) => ProjectRow) => {
      const cur = dataRef.current;
      if (!cur) return;
      store({ ...cur, projects: cur.projects.map((p) => (p.id === id ? fn(p) : p)) });
    },
    [store],
  );

  /**
   * Changes one or more fields on one project. Shows the change at once, then saves it
   * to Productive as a single write. If the save fails, the fields go back to what they were.
   */
  const change = useCallback(
    (id: string, changes: Record<string, Value>) => {
      const prev = dataRef.current?.projects.find((p) => p.id === id);
      if (!prev) return;
      const before: Record<string, Value> = {};
      const next: Record<string, Value> = {};
      for (const [key, value] of Object.entries(changes)) {
        if ((prev.values[key] ?? null) === value) continue;
        before[key] = prev.values[key] ?? null;
        next[key] = value;
      }
      const keys = Object.keys(next);
      if (keys.length === 0) return;

      patchRow(id, (p) => ({ ...p, values: { ...p.values, ...next } }));
      setSaving((s) => ({ ...s, [id]: (s[id] || 0) + 1 }));

      const save = async () => {
        try {
          const res = await fetch(`/api/projects/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ changes: next }),
          });
          if (res.status === 401) {
            window.location.assign("/login");
            return;
          }
          const body = await res.json().catch(() => null);
          if (!res.ok) throw new Error(body?.message || "Productive did not save the change.");
          const saved = (body as { project: ProjectRow }).project;
          patchRow(id, (p) => {
            const values = { ...p.values };
            for (const key of keys) values[key] = saved.values[key] ?? null;
            return { ...p, values, lastActivityAt: saved.lastActivityAt || p.lastActivityAt };
          });
        } catch (e) {
          patchRow(id, (p) => ({ ...p, values: { ...p.values, ...before } }));
          setToast(`Not saved. ${e instanceof Error ? e.message : "Try again."}`);
        } finally {
          setSaving((s) => ({ ...s, [id]: Math.max(0, (s[id] || 1) - 1) }));
        }
      };
      // One write at a time per project: each write reads the project's fields
      // first, so two at once could undo each other.
      const run = () => inSaveSlot(save);
      queues.current[id] = (queues.current[id] || Promise.resolve()).then(run, run);
    },
    [patchRow],
  );

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign("/login");
  }, []);

  const select = useCallback((id: string, el: HTMLElement | null) => {
    lastFocus.current = el;
    setSelected(id);
  }, []);
  const clear = useCallback(() => {
    setSelected(null);
    lastFocus.current?.focus?.();
  }, []);

  // Escape clears the selection, which on a small screen also closes the detail.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selected, clear]);

  // A newly picked project starts at the top of the sidebar.
  useEffect(() => {
    if (sideRef.current) sideRef.current.scrollTop = 0;
  }, [selected]);

  // A long list scrolls inside the left pane. While a project is being dragged, holding it
  // near the pane's top or bottom edge scrolls the list, so any row can be reached.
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

  const glance = data?.glance;
  const orderKey = glance?.orderField || "";
  const placeOf = useCallback(
    (p: ProjectRow) => {
      const v = orderKey ? p.values[orderKey] : null;
      return typeof v === "number" ? v : null;
    },
    [orderKey],
  );

  const groups = useMemo<Group[]>(() => {
    if (!data || !glance) return [];
    const bucketOf = (p: ProjectRow) => {
      const v = p.values[glance.field];
      const b = typeof v === "string" ? glance.buckets.find((x) => x.options.includes(v)) : undefined;
      return b ? b.key : UNSET;
    };
    const isFlagged = (p: ProjectRow) => {
      const v = p.values[glance.attention.field];
      return typeof v === "string" && glance.attention.options.includes(v);
    };
    const byName = (a: ProjectRow, b: ProjectRow) =>
      a.client.localeCompare(b.client, "en", { sensitivity: "base" }) || a.sub.localeCompare(b.sub, "en", { sensitivity: "base" });
    // Projects that have been given a place come first, in that order. The rest follow by name.
    const rows = [...data.projects]
      .sort((a, b) => {
        const pa = placeOf(a);
        const pb = placeOf(b);
        if (pa !== null && pb !== null) return pa - pb || byName(a, b);
        if (pa !== null || pb !== null) return pa !== null ? -1 : 1;
        return byName(a, b);
      })
      .map((p) => ({ p, bucket: bucketOf(p), flagged: isFlagged(p) }));
    const make = (key: string, label: string, quiet: boolean, tone: string, moveSets: Value): Group => {
      const base = rows.filter((r) => r.bucket === key);
      const sorted = Boolean(attentionFirst[key]);
      // Sorting is only a way of showing the section: flagged projects first, each part in its own order.
      const shown = sorted ? [...base.filter((r) => r.flagged), ...base.filter((r) => !r.flagged)] : base;
      return { key, label, quiet, tone, moveSets, rows: shown, base, sorted, flaggedCount: base.filter((r) => r.flagged).length };
    };
    const out = glance.buckets.map((b) => make(b.key, b.label, Boolean(b.quiet), b.tone || "none", b.moveSets as Value));
    if (rows.some((r) => r.bucket === UNSET)) out.push(make(UNSET, glance.unsetLabel, false, "none", null));
    return out;
  }, [data, glance, placeOf, attentionFirst]);

  /**
   * Puts a project at a place in a group: before the row now at `index`, or last when
   * `index` is the row count. Moving to another group also changes the project's status.
   */
  const moveTo = useCallback(
    (id: string, groupKey: string, index: number) => {
      if (!glance) return;
      const target = groups.find((g) => g.key === groupKey);
      const moved = groups.flatMap((g) => g.rows).find((r) => r.p.id === id);
      if (!target || !moved) return;
      const statusChange: Record<string, Value> = moved.bucket === groupKey ? {} : { [glance.field]: target.moveSets };
      if (!orderKey) {
        change(id, statusChange);
        return;
      }

      // In a sorted section a project can only move among its own kind: flagged with flagged,
      // the rest with the rest. `lane` is the rows it can sit between, as they are shown.
      const lane = target.sorted ? target.rows.filter((r) => r.flagged === moved.flagged) : target.rows;
      const laneStart = target.sorted && !moved.flagged ? target.flaggedCount : 0;
      const li = Math.max(0, Math.min(lane.length, index - laneStart));
      const from = lane.findIndex((r) => r.p.id === id);
      if (from >= 0 && (li === from || li === from + 1)) return; // dropped where it already was
      const laneOthers = lane.filter((r) => r.p.id !== id).map((r) => r.p);
      const laneAt = Math.max(0, Math.min(laneOthers.length, from >= 0 && li > from ? li - 1 : li));

      // Places are worked out on the section's own order, without the moved project in it.
      // When the section is sorted, that means slotting the project in next to its new neighbour of the same kind.
      const others = target.base.filter((r) => r.p.id !== id).map((r) => r.p);
      let at = laneAt;
      if (target.sorted) {
        if (laneAt > 0) at = others.indexOf(laneOthers[laneAt - 1]) + 1;
        else if (laneOthers.length > 0) at = others.indexOf(laneOthers[0]);
        else at = moved.flagged ? 0 : others.length;
      }

      // When the others all have distinct places, the moved project takes a number between its new neighbours.
      const places = others.map(placeOf);
      const tidy = places.every((v, i) => v !== null && (i === 0 || v > (places[i - 1] as number)));
      let place: number | null = null;
      if (tidy) {
        const above = at > 0 ? (places[at - 1] as number) : null;
        const below = at < others.length ? (places[at] as number) : null;
        if (above === null && below === null) place = ORDER_STEP;
        else if (below === null) place = (above as number) + ORDER_STEP;
        else {
          const mid = Math.floor(((above ?? 0) + below) / 2);
          if (mid > (above ?? 0) && mid < below) place = mid;
        }
      }
      if (place !== null) {
        change(id, { ...statusChange, [orderKey]: place });
        return;
      }

      // Otherwise give the whole group fresh, evenly spaced places. This happens the first
      // time a group is rearranged, and again only if one gap gets used up.
      const final = [...others.slice(0, at), moved.p, ...others.slice(at)];
      final.forEach((p, i) => {
        change(p.id, { ...(p.id === id ? statusChange : {}), [orderKey]: (i + 1) * ORDER_STEP });
      });
    },
    [glance, groups, orderKey, placeOf, change],
  );

  /**
   * Changes a project's status without choosing a place for it: from the sidebar, or by
   * dropping it on a collapsed section. Moving to another group clears the place, so the
   * project sits after the ones that have been placed there. Both go in one write.
   */
  const setStatus = useCallback(
    (id: string, status: Value) => {
      if (!glance) return;
      const project = dataRef.current?.projects.find((p) => p.id === id);
      if (!project) return;
      const groupOf = (v: Value) => glance.buckets.find((b) => typeof v === "string" && b.options.includes(v))?.key ?? UNSET;
      const changes: Record<string, Value> = { [glance.field]: status };
      if (orderKey && groupOf(status) !== groupOf(project.values[glance.field] ?? null)) changes[orderKey] = null;
      change(id, changes);
    },
    [glance, orderKey, change],
  );

  // After a keyboard move the row is redrawn in its new place, which drops focus. Put it back.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const el = document.querySelector<HTMLElement>(`.cell[data-id="${refocus.current}"]`);
    refocus.current = null;
    el?.focus();
  });

  const onCellKey = (e: React.KeyboardEvent<HTMLElement>, g: Group, i: number, id: string) => {
    if (e.target !== e.currentTarget) return; // a key pressed on the dot inside the row is the dot's business
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select(id, e.currentTarget);
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const up = e.key === "ArrowUp";
    if (e.altKey) {
      // Alt with an arrow moves the project one place, the keyboard's version of a drag.
      if (up ? i === 0 : i === g.rows.length - 1) return;
      refocus.current = id;
      moveTo(id, g.key, up ? i - 1 : i + 2);
      return;
    }
    const cells = Array.from(document.querySelectorAll<HTMLElement>(".board .cell[data-id]"));
    cells[cells.indexOf(e.currentTarget) + (up ? -1 : 1)]?.focus();
  };

  const selectedProject = selected ? data?.projects.find((p) => p.id === selected) || null : null;
  const dragged = dragging ? groups.flatMap((g) => g.rows).find((r) => r.p.id === dragging) || null : null;
  const savingCount = Object.values(saving).reduce((a, b) => a + b, 0);

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
        <Screens current="projects" />
        <div className="views" role="group" aria-label="Layout">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => chooseView(v.key)}>
              {v.label}
            </button>
          ))}
        </div>
        <span className="bar-stamp" aria-live="polite">
          {savingCount > 0
            ? "Saving to Productive"
            : loading && !data
              ? "Loading from Productive"
              : data
                ? `Productive, ${fmtTime(data.fetchedAt)}`
                : "Productive not loaded"}
        </span>
        <button className="bar-btn" type="button" onClick={() => load(Boolean(data))} disabled={loading}>
          Refresh
        </button>
        <button className="bar-btn" type="button" onClick={signOut}>
          Sign out
        </button>
      </header>

      <div
        className={`shell${selectedProject ? " has-selection" : ""}${resizing ? " is-resizing" : ""}`}
        style={{ "--side-w": `${sideW}px` } as React.CSSProperties}
      >
        <main
          className="main"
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
          {!data && loading && <Skeleton view={view} />}

          {!data && !loading && error && (
            <section className="panel">
              <h1>{titleFor(error)}</h1>
              <p>{error.message}</p>
              <div className="acts">
                <button className="btn primary" type="button" onClick={() => load()}>
                  Try again
                </button>
              </div>
            </section>
          )}

          {data && glance && (
            <>
              <section
                className={`board view-${view}`}
                aria-label="Projects by status"
                style={
                  {
                    "--cols": groups.length,
                    // Kanban: a collapsed section is a narrow strip, and the open ones share the rest.
                    "--kanban-cols": groups.map((g) => (collapsed[g.key] ? "var(--strip-w)" : "minmax(150px, 1fr)")).join(" "),
                  } as React.CSSProperties
                }
              >
                {groups.map((g) => {
                  const isCollapsed = Boolean(collapsed[g.key]);
                  // In a sorted section the landing place is held inside the dragged project's own part.
                  const landing = (el: HTMLElement, y: number) => {
                    if (isCollapsed) return g.rows.length;
                    const raw = dropIndexAt(el, y);
                    if (!g.sorted || !dragged) return raw;
                    return dragged.flagged ? Math.min(raw, g.flaggedCount) : Math.max(raw, g.flaggedCount);
                  };
                  // The line that shows where a dragged project would land. None where it already sits.
                  const here = drop && drop.group === g.key ? drop.index : -1;
                  const from = dragging ? g.rows.findIndex((r) => r.p.id === dragging) : -1;
                  const mark = here >= 0 && !(from >= 0 && (here === from || here === from + 1)) ? here : -1;
                  // Browsers send "dragenter" when the pointer crosses onto a new element and "dragover"
                  // while it stays on one, so the landing place is worked out on both.
                  const track = (e: React.DragEvent<HTMLDivElement>) => {
                    if (!dragging) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    // A collapsed section has no rows to aim at, so the whole of it is one target.
                    const index = landing(e.currentTarget, e.clientY);
                    setDrop((cur) => (cur && cur.group === g.key && cur.index === index ? cur : { group: g.key, index }));
                  };
                  return (
                    <div
                      key={g.key}
                      className={`col tone-${g.tone}${mark >= 0 ? " is-over" : ""}${g.quiet ? " is-quiet" : ""}${isCollapsed ? " is-collapsed" : ""}`}
                      onDragEnter={track}
                      onDragOver={track}
                      onDragLeave={(e) => {
                        // Leaving one row for another inside the group is not leaving the group. Some
                        // browsers do not say where the pointer went, so fall back to where it is.
                        const to = e.relatedTarget as Node | null;
                        const box = e.currentTarget.getBoundingClientRect();
                        const stillInside = to
                          ? e.currentTarget.contains(to)
                          : e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom;
                        if (!stillInside) setDrop((cur) => (cur && cur.group === g.key ? null : cur));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const id = e.dataTransfer.getData("text/plain");
                        const index = landing(e.currentTarget, e.clientY);
                        // A dropped project is redrawn in its new place before the browser sends
                        // "dragend" to the old one, so that event never arrives. Clear the drag here.
                        setDrop(null);
                        setDragging(null);
                        if (!id) return;
                        // Dropped on a collapsed section, a project joins it without a chosen place.
                        if (isCollapsed) {
                          if (!g.rows.some((r) => r.p.id === id)) setStatus(id, g.moveSets);
                        } else moveTo(id, g.key, index);
                      }}
                    >
                      <div className="col-head">
                        <h2>
                          <button
                            type="button"
                            className="col-toggle"
                            aria-expanded={!isCollapsed}
                            aria-controls={`group-${g.key}`}
                            title={isCollapsed ? `Show ${g.label}` : `Hide ${g.label}`}
                            onClick={() => toggleGroup(g.key)}
                          >
                            <svg className="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                              <path d="M4.25 2.5 7.75 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            <span className="col-name">{g.label}</span>
                            <span className="count">{g.rows.length}</span>
                          </button>
                        </h2>
                        <button
                          type="button"
                          className="col-sort"
                          aria-pressed={g.sorted}
                          aria-label={`${glance.attention.label} first in ${g.label}`}
                          title={g.sorted ? "Red dots first: on. Click to go back to your own order." : "Show red dots first"}
                          onClick={() => toggleSort(g.key)}
                        >
                          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                            <circle className="col-sort-dot" cx="4.75" cy="8" r="2.5" />
                            <path d="M11.25 12.25v-8.5M8.5 6.5l2.75-2.75L14 6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                      <div className="col-body" id={`group-${g.key}`} hidden={isCollapsed}>
                        {!isCollapsed && g.rows.map(({ p, flagged }, i) => (
                          <div
                            key={p.id}
                            data-id={p.id}
                            role="button"
                            tabIndex={0}
                            draggable
                            aria-pressed={selected === p.id}
                            className={`cell${selected === p.id ? " is-open" : ""}${saving[p.id] ? " is-saving" : ""}${dragging === p.id ? " is-dragging" : ""}${
                              mark === i ? " is-drop-before" : ""
                            }${mark === g.rows.length && i === g.rows.length - 1 ? " is-drop-after" : ""}`}
                            title={p.client === p.sub ? p.client : `${p.client}, ${p.sub}`}
                            onClick={(e) => select(p.id, e.currentTarget)}
                            onKeyDown={(e) => onCellKey(e, g, i, p.id)}
                            onDragStart={(e) => {
                              e.dataTransfer.setData("text/plain", p.id);
                              e.dataTransfer.effectAllowed = "move";
                              setDragging(p.id);
                            }}
                            onDragEnd={() => {
                              setDrop(null);
                              setDragging(null);
                            }}
                          >
                            <span className="cell-text">
                              <span className="cell-main">{p.client}</span>
                              <span className="cell-sub">{p.client === p.sub ? "\u00a0" : p.sub}</span>
                            </span>
                            {/* The dot. Red when the project needs attention, a faint dotted ring when it does not. */}
                            <button
                              type="button"
                              className={`flag${flagged ? " is-on" : ""}`}
                              aria-pressed={flagged}
                              aria-label={`${glance.attention.label}: ${p.client === p.sub ? p.client : `${p.client}, ${p.sub}`}`}
                              title={flagged ? `${glance.attention.label} Click to clear.` : `Mark as ${glance.attention.label}`}
                              draggable={false}
                              onClick={(e) => {
                                e.stopPropagation();
                                change(p.id, { [glance.attention.field]: flagged ? null : glance.attention.on });
                              }}
                            >
                              <span className="flag-dot" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                        {!isCollapsed && g.rows.length === 0 && <div className="cell-empty">None</div>}
                      </div>
                    </div>
                  );
                })}
              </section>
              <p className="legend">
                <span className="dot" aria-hidden="true" />
                <span>
                  {glance.attention.label} in Productive.{" "}
                  <span className="hint-drag">Click the dot on a row to set or clear it. Drag a project to change its place or its status.</span>
                  <span className="hint-tap">Tap the dot at the end of a row to set or clear it. Tap a project to see its detail.</span>
                </span>
              </p>
            </>
          )}
        </main>

        <aside className="side" aria-label="Project detail" ref={sideRef}>
          {selectedProject && data ? (
            <Detail
              key={selectedProject.id}
              project={selectedProject}
              fields={data.fields}
              saving={Boolean(saving[selectedProject.id])}
              onChange={(field, value) => {
                if (glance && field === glance.field) setStatus(selectedProject.id, value);
                else change(selectedProject.id, { [field]: value });
              }}
              onBack={clear}
            />
          ) : (
            <div className="side-empty">
              <h2>No project selected</h2>
              <p>Click a project to see its detail here.</p>
            </div>
          )}
        </aside>

        {/* The panel's left edge. Drag it, or use the arrow keys, to change the panel's width. Double-click to reset. */}
        <div
          className={`side-grip${resizing ? " is-active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Width of the detail panel"
          aria-valuemin={SIDE_MIN}
          aria-valuemax={SIDE_MAX}
          aria-valuenow={sideW}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            // Remember where on the handle it was grabbed, so the edge does not jump to the pointer.
            // The width on screen can be less than the saved one in a narrow window, so start from what is shown.
            grabOffset.current = window.innerWidth - e.clientX - clampSide(sideW);
            setResizing(true);
          }}
          onPointerMove={(e) => {
            if (resizing) setSideW(clampSide(window.innerWidth - e.clientX - grabOffset.current));
          }}
          onPointerUp={(e) => {
            if (!resizing) return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            setResizing(false);
            commitSide(window.innerWidth - e.clientX - grabOffset.current);
          }}
          onPointerCancel={() => setResizing(false)}
          onDoubleClick={() => commitSide(SIDE_DEFAULT)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") commitSide(sideW + 16);
            else if (e.key === "ArrowRight") commitSide(sideW - 16);
            else if (e.key === "Home") commitSide(SIDE_DEFAULT);
            else return;
            e.preventDefault();
          }}
        />
      </div>

      <div className="toast" role="status" aria-live="polite" hidden={!toast}>
        {toast}
      </div>
    </>
  );
}

function titleFor(e: ApiError) {
  if (e.error === "not_configured") return "The Productive token is not set yet";
  if (e.error === "token_rejected") return "Productive did not accept the token";
  if (e.error === "rate_limited") return "Productive is busy";
  if (e.error === "unreachable") return "Could not reach the server";
  return "Projects could not be loaded";
}

function Skeleton({ view }: { view: View }) {
  return (
    <section className={`board view-${view}`} aria-busy="true" aria-label="Loading projects" style={{ "--cols": 4 } as React.CSSProperties}>
      {[6, 3, 9, 5].map((n, i) => (
        <div className="col tone-none" key={i}>
          <div className="col-head">
            <span className="sk sk-head" />
          </div>
          <div className="col-body">
            {Array.from({ length: n }).map((_, j) => (
              <div className="cell is-skeleton" key={j}>
                <span className="sk sk-line" style={{ width: `${28 + ((i * 37 + j * 53) % 30)}%` }} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function Detail({
  project,
  fields,
  saving,
  onChange,
  onBack,
}: {
  project: ProjectRow;
  fields: FieldView[];
  saving: boolean;
  onChange: (field: string, value: Value) => void;
  onBack: () => void;
}) {
  const [tasks, setTasks] = useState<TaskRow[] | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const today = todayStr();

  // On a small screen the detail covers the board, so focus moves into it.
  // Beside the board it is a standing panel and focus stays where it was.
  useEffect(() => {
    if (window.matchMedia(SHEET_QUERY).matches) headingRef.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/projects/${project.id}/tasks`, { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (!res.ok) setTaskError(body?.message || "Tasks could not be loaded.");
        else setTasks((body as TasksPayload).tasks);
      })
      .catch(() => {
        if (live) setTaskError("Tasks could not be loaded. The server could not be reached.");
      });
    return () => {
      live = false;
    };
  }, [project.id]);

  const docs = usePanelData<DocsPayload>(`/api/projects/${project.id}/docs`);
  const done = usePanelData<DonePayload>(`/api/projects/${project.id}/done`);

  const last = ago(project.lastActivityAt);
  const overdue = tasks ? tasks.filter((t) => t.due && t.due < today).length : 0;

  return (
    <div className="detail">
      <button className="side-back" type="button" onClick={onBack}>
        Back to projects
      </button>

      <div className="detail-head">
        <h2 ref={headingRef} tabIndex={-1}>
          {project.client}
        </h2>
        {project.client !== project.sub && <p className="sub">{project.sub}</p>}
      </div>

      <p className="facts">
        {last ? (
          <span className={last.days > 30 ? "old" : undefined}>
            Last activity {last.date}, {last.text}
          </span>
        ) : (
          <span>No activity recorded</span>
        )}
        <a href={project.url} target="_blank" rel="noopener noreferrer">
          Open in Productive
        </a>
      </p>

      {/* Fields from src/config/fields.ts that are not marked hidden. None are at the moment. */}
      {fields.some((f) => !f.hidden) && (
        <section className="fields" aria-label="Fields">
          {fields
            .filter((f) => !f.hidden)
            .map((f) => (
              <FieldEditor key={f.key} field={f} value={project.values[f.key] ?? null} onChange={(v) => onChange(f.key, v)} />
            ))}
          <p className="save-note" aria-live="polite">
            {saving ? "Saving to Productive" : "Changes save straight to Productive."}
          </p>
        </section>
      )}

      {/* Docs named in src/config/panel.ts, read from this project in Productive. */}
      {docs.data?.docs.map((d) => (
        <PanelSection
          key={d.key}
          id={`doc-${d.key}`}
          className="doc"
          title={d.label}
          aside={
            <>
              {d.editedAt && <span className="count">edited {ago(d.editedAt)?.date}</span>}
              <a className="doc-open" href={d.url} target="_blank" rel="noopener noreferrer">
                Open doc
              </a>
            </>
          }
        >
          {d.blocks.length ? <DocBody blocks={d.blocks} /> : <p className="muted">This doc is empty.</p>}
        </PanelSection>
      ))}
      {docs.error && <p className="muted doc-note">Docs could not be loaded. {docs.error}</p>}
      {docs.data && docs.data.docs.length === 0 && (
        <p className="muted doc-note">No {docs.data.lookedFor.join(" or ")} doc in this project yet.</p>
      )}

      <PanelSection
        id="tasks"
        className="tasks"
        title="Open tasks"
        aside={
          tasks ? (
            <span className="count">
              {tasks.length}
              {overdue ? <span className="late">, {overdue} overdue</span> : null}
            </span>
          ) : null
        }
      >
        {!tasks && !taskError && <p className="muted">Loading tasks from Productive.</p>}
        {taskError && <p className="muted">{taskError}</p>}
        {tasks && tasks.length === 0 && <p className="muted">No open tasks.</p>}
        {tasks && tasks.length > 0 && (
          <ul>
            {tasks.map((t) => (
              <li key={t.id}>
                <span className={`due${t.due && t.due < today ? " late" : ""}`}>{t.due ? fmtYmd(t.due) : "No date"}</span>
                <a href={t.url} target="_blank" rel="noopener noreferrer">
                  {t.title}
                </a>
                <span className="meta">{[t.status, t.assignee].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>

      <PanelSection
        id="done"
        className="done"
        title="Recently done"
        aside={done.data && done.data.done.length > 0 ? <span className="count">last {done.data.done.length} closed</span> : null}
      >
        {!done.data && !done.error && <p className="muted">Loading from Productive.</p>}
        {done.error && <p className="muted">Closed tasks could not be loaded. {done.error}</p>}
        {done.data && done.data.done.length === 0 && <p className="muted">No closed tasks.</p>}
        {done.data && done.data.done.length > 0 && (
          <ul>
            {done.data.done.map((t) => (
              <li key={t.id}>
                <span className="due">{t.closedAt ? fmtDay(new Date(t.closedAt)) : "No date"}</span>
                <a href={t.url} target="_blank" rel="noopener noreferrer">
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>
    </div>
  );
}

/** Reads one of the app's own routes for the panel. A signed-out answer sends the browser to sign in. */
function usePanelData<T>(url: string): { data: T | null; error: string | null } {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null }>({ url, data: null, error: null });
  useEffect(() => {
    let live = true;
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.ok && body) setState({ url, data: body as T, error: null });
        else setState({ url, data: null, error: body?.message || "Productive did not answer." });
      })
      .catch(() => {
        if (live) setState({ url, data: null, error: "The server could not be reached." });
      });
    return () => {
      live = false;
    };
  }, [url]);
  return state.url === url ? state : { data: null, error: null };
}

/** Which panel sections are closed. A screen preference, kept in the browser like the layout. */
function readClosed(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PANEL_CLOSED_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** A section of the panel whose heading opens and closes it, the same way a status does on the board. */
function PanelSection({
  id,
  title,
  aside,
  className,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  className: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setOpen(!readClosed().includes(id));
  }, [id]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      const closed = readClosed().filter((x) => x !== id);
      if (!next) closed.push(id);
      window.localStorage.setItem(PANEL_CLOSED_KEY, JSON.stringify(closed));
    } catch {
      /* storage is a convenience only */
    }
  };
  return (
    <section className={`${className} psec${open ? "" : " is-closed"}`} aria-label={title}>
      <h3>
        <button type="button" className="psec-toggle" aria-expanded={open} onClick={toggle}>
          <svg className="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path d="M4.25 2.5 7.75 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {title}
        </button>
        {aside}
      </h3>
      {open && children}
    </section>
  );
}

/** A Productive doc, drawn from the blocks the server made of it. */
function DocBody({ blocks }: { blocks: DocBlock[] }) {
  return (
    <div className="doc-body">
      {blocks.map((b, i) => {
        const inner = b.spans.map((s, j) => {
          let node: ReactNode = s.text;
          if (s.code) node = <code>{node}</code>;
          if (s.bold) node = <strong>{node}</strong>;
          if (s.italic) node = <em>{node}</em>;
          if (s.href)
            node = (
              <a href={s.href} target="_blank" rel="noopener noreferrer">
                {node}
              </a>
            );
          return <Fragment key={j}>{node}</Fragment>;
        });
        if (b.kind === "rule") return <hr key={i} />;
        if (b.kind === "h") return (
          <h4 key={i} className={`doc-h doc-h${b.level || 2}`}>
            {inner}
          </h4>
        );
        const depth = Math.min(4, b.depth || 0);
        const cls = b.kind === "li" ? "doc-li" : b.kind === "quote" ? "doc-quote" : depth ? "doc-more" : undefined;
        return (
          <p key={i} className={cls} style={depth > 1 ? { marginLeft: (depth - 1) * 14 } : undefined}>
            {inner}
          </p>
        );
      })}
    </div>
  );
}

function FieldEditor({ field, value, onChange }: { field: FieldView; value: Value; onChange: (v: Value) => void }) {
  const id = `f-${field.key}`;
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  useEffect(() => {
    setDraft(value === null ? "" : String(value));
  }, [value]);

  let control: React.ReactNode;
  if (field.type === "select") {
    const known = value === null || field.options.some((o) => o.id === value);
    control = (
      <select id={id} value={value === null ? "" : String(value)} disabled={!field.editable} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Not set</option>
        {field.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
        {!known && <option value={String(value)}>Unknown option {String(value)}</option>}
      </select>
    );
  } else if (field.type === "date") {
    control = <input id={id} type="date" value={draft} disabled={!field.editable} onChange={(e) => onChange(e.target.value || null)} />;
  } else {
    const commit = () => {
      const next: Value = draft === "" ? null : field.type === "number" ? Number(draft) : draft;
      if (field.type === "number" && draft !== "" && !Number.isFinite(next as number)) return;
      if (next !== value) onChange(next);
    };
    control = (
      <input
        id={id}
        type={field.type === "number" ? "number" : "text"}
        value={draft}
        disabled={!field.editable}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      {control}
    </div>
  );
}
