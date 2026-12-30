"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ApiError, FieldView, Payload, ProjectRow, TaskRow, TasksPayload, Value } from "@/lib/types";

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

/**
 * The stacked layout's grid, in whole pixels. Every band uses the same numbers, so
 * the lines between projects fall in exactly the same place from band to band.
 * Keep the two minimums and the 701px in step with globals.css.
 */
interface StackGrid {
  perRow: number;
  cellW: number;
  gutter: number;
}
const CELL_MIN = 180;
const GUTTER_MIN = 132;
const WIDE_QUERY = "(min-width: 701px)";

function stackGridFor(boardWidth: number): StackGrid {
  const inner = Math.floor(boardWidth) - 2; // a band's width, less its two borders
  const perRow = Math.max(1, Math.floor((inner - GUTTER_MIN) / CELL_MIN));
  const cellW = Math.floor((inner - GUTTER_MIN) / perRow);
  // The status column takes up the few pixels left over, so every project is a whole number wide.
  return { perRow, cellW, gutter: inner - perRow * cellW };
}

/** Marks the projects on the right edge and bottom row of a band, which carry no outer line. */
function edgeClass(i: number, count: number, grid: StackGrid | null) {
  if (!grid) return "";
  const rowEnd = (i + 1) % grid.perRow === 0;
  const lastRow = Math.floor(i / grid.perRow) === Math.floor((count - 1) / grid.perRow);
  return `${rowEnd ? " is-row-end" : ""}${lastRow ? " is-last-row" : ""}`;
}
/** Below this width the detail cannot sit beside the board, so it opens as a full screen. Keep in step with globals.css. */
const SHEET_QUERY = "(max-width: 1099px)";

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

export default function App() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, number>>({});
  const [view, setView] = useState<View>("stacked");
  const [boardEl, setBoardEl] = useState<HTMLElement | null>(null);
  const [grid, setGrid] = useState<StackGrid | null>(null);

  const dataRef = useRef<Payload | null>(null);
  const loadedAt = useRef(0);
  const inFlight = useRef(false);
  const queues = useRef<Record<string, Promise<void>>>({});
  const lastFocus = useRef<HTMLElement | null>(null);
  const sideRef = useRef<HTMLElement | null>(null);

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
  // Work out the stacked grid from the room there is, and again whenever that changes.
  useLayoutEffect(() => {
    if (!boardEl || view !== "stacked") {
      setGrid(null);
      return;
    }
    const measure = () => {
      if (!window.matchMedia(WIDE_QUERY).matches) {
        setGrid(null);
        return;
      }
      const next = stackGridFor(boardEl.clientWidth);
      setGrid((cur) => (cur && cur.perRow === next.perRow && cur.cellW === next.cellW && cur.gutter === next.gutter ? cur : next));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(boardEl);
    return () => watcher.disconnect();
  }, [boardEl, view]);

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

  /** Changes one field on one project. Shows the change at once, then saves it to Productive. */
  const change = useCallback(
    (id: string, field: string, value: Value) => {
      const prev = dataRef.current?.projects.find((p) => p.id === id);
      if (!prev || prev.values[field] === value) return;
      const before = prev.values[field];
      patchRow(id, (p) => ({ ...p, values: { ...p.values, [field]: value } }));
      setSaving((s) => ({ ...s, [id]: (s[id] || 0) + 1 }));

      // One write at a time per project: each write reads the project's fields
      // first, so two at once could undo each other.
      const run = async () => {
        try {
          const res = await fetch(`/api/projects/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ field, value }),
          });
          if (res.status === 401) {
            window.location.assign("/login");
            return;
          }
          const body = await res.json().catch(() => null);
          if (!res.ok) throw new Error(body?.message || "Productive did not save the change.");
          const saved = (body as { project: ProjectRow }).project;
          patchRow(id, (p) => ({
            ...p,
            values: { ...p.values, [field]: saved.values[field] },
            lastActivityAt: saved.lastActivityAt || p.lastActivityAt,
          }));
        } catch (e) {
          patchRow(id, (p) => ({ ...p, values: { ...p.values, [field]: before } }));
          setToast(`Not saved. ${e instanceof Error ? e.message : "Try again."}`);
        } finally {
          setSaving((s) => ({ ...s, [id]: Math.max(0, (s[id] || 1) - 1) }));
        }
      };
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

  const glance = data?.glance;
  const groups = useMemo(() => {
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
    // Alphabetical, so a project keeps its place from one visit to the next.
    const rows = [...data.projects]
      .sort((a, b) => a.client.localeCompare(b.client, "en", { sensitivity: "base" }) || a.sub.localeCompare(b.sub, "en", { sensitivity: "base" }))
      .map((p) => ({ p, bucket: bucketOf(p), flagged: isFlagged(p) }));
    const out = glance.buckets.map((b) => ({
      key: b.key,
      label: b.label,
      quiet: Boolean(b.quiet),
      tone: b.tone || "none",
      moveSets: b.moveSets as Value,
      rows: rows.filter((r) => r.bucket === b.key),
    }));
    const unset = rows.filter((r) => r.bucket === UNSET);
    if (unset.length) out.push({ key: UNSET, label: glance.unsetLabel, quiet: false, tone: "none", moveSets: null, rows: unset });
    return out;
  }, [data, glance]);

  const selectedProject = selected ? data?.projects.find((p) => p.id === selected) || null : null;
  const savingCount = Object.values(saving).reduce((a, b) => a + b, 0);

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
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

      <div className={`shell${selectedProject ? " has-selection" : ""}`}>
        <main className="main">
          {!data && loading && <Skeleton view={view} grid={grid} boardRef={setBoardEl} />}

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
                ref={setBoardEl}
                className={`board view-${view}${grid ? " is-measured" : ""}`}
                aria-label="Projects by status"
                style={boardStyle(groups.length, grid)}
              >
                {groups.map((g) => (
                  <div
                    key={g.key}
                    className={`col tone-${g.tone}${over === g.key ? " is-over" : ""}${g.quiet ? " is-quiet" : ""}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (over !== g.key) setOver(g.key);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOver(null);
                      // A dropped project is redrawn in its new column before the browser sends
                      // "dragend" to the old one, so that event never arrives. Clear the drag here.
                      setDragging(null);
                      const id = e.dataTransfer.getData("text/plain");
                      const row = groups.flatMap((x) => x.rows).find((r) => r.p.id === id);
                      if (row && row.bucket !== g.key) change(id, glance.field, g.moveSets);
                    }}
                  >
                    <div className="col-head">
                      <h2>{g.label}</h2>
                      <span className="count">{g.rows.length}</span>
                    </div>
                    <div className="col-body">
                      {g.rows.map(({ p, flagged }, i) => (
                        <div
                          key={p.id}
                          role="button"
                          tabIndex={0}
                          draggable
                          aria-pressed={selected === p.id}
                          className={`cell${edgeClass(i, g.rows.length, grid)}${selected === p.id ? " is-open" : ""}${saving[p.id] ? " is-saving" : ""}${dragging === p.id ? " is-dragging" : ""}`}
                          title={p.client === p.sub ? p.client : `${p.client}, ${p.sub}`}
                          onClick={(e) => select(p.id, e.currentTarget)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              select(p.id, e.currentTarget);
                            }
                          }}
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", p.id);
                            e.dataTransfer.effectAllowed = "move";
                            setDragging(p.id);
                          }}
                          onDragEnd={() => {
                            setOver(null);
                            setDragging(null);
                          }}
                        >
                          <span className="cell-text">
                            <span className="cell-main">{p.client}</span>
                            <span className="cell-sub">{p.client === p.sub ? "\u00a0" : p.sub}</span>
                          </span>
                          {flagged && <span className="dot" role="img" aria-label={glance.attention.label} />}
                        </div>
                      ))}
                      {g.rows.length === 0 && <div className="cell-empty">None</div>}
                    </div>
                  </div>
                ))}
              </section>
              <p className="legend">
                <span className="dot" aria-hidden="true" />
                <span>
                  {glance.attention.label} in Productive.{" "}
                  <span className="hint-drag">Drag a project into another status to move it. Click one to see its detail.</span>
                  <span className="hint-tap">Tap a project to see its detail and change its status.</span>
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
              onChange={(field, value) => change(selectedProject.id, field, value)}
              onBack={clear}
            />
          ) : (
            <div className="side-empty">
              <h2>No project selected</h2>
              <p>Click a project to see its fields and open tasks here.</p>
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

function titleFor(e: ApiError) {
  if (e.error === "not_configured") return "The Productive token is not set yet";
  if (e.error === "token_rejected") return "Productive did not accept the token";
  if (e.error === "rate_limited") return "Productive is busy";
  if (e.error === "unreachable") return "Could not reach the server";
  return "Projects could not be loaded";
}

function boardStyle(groupCount: number, grid: StackGrid | null) {
  return {
    "--cols": groupCount,
    ...(grid ? { "--per-row": grid.perRow, "--cell-w": `${grid.cellW}px`, "--gutter": `${grid.gutter}px` } : {}),
  } as React.CSSProperties;
}

function Skeleton({ view, grid, boardRef }: { view: View; grid: StackGrid | null; boardRef: (el: HTMLElement | null) => void }) {
  return (
    <section
      ref={boardRef}
      className={`board view-${view}${grid ? " is-measured" : ""}`}
      aria-busy="true"
      aria-label="Loading projects"
      style={boardStyle(4, grid)}
    >
      {[6, 3, 9, 5].map((n, i) => (
        <div className="col tone-none" key={i}>
          <div className="col-head">
            <span className="sk sk-head" />
          </div>
          <div className="col-body">
            {Array.from({ length: n }).map((_, j) => (
              <div className={`cell is-skeleton${edgeClass(j, n, grid)}`} key={j}>
                <span className="sk sk-line" style={{ width: `${48 + ((i * 37 + j * 53) % 40)}%` }} />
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

      <section className="fields" aria-label="Fields">
        {fields.map((f) => (
          <FieldEditor key={f.key} field={f} value={project.values[f.key] ?? null} onChange={(v) => onChange(f.key, v)} />
        ))}
        <p className="save-note" aria-live="polite">
          {saving ? "Saving to Productive" : "Changes save straight to Productive."}
        </p>
      </section>

      <section className="tasks" aria-label="Open tasks">
        <h3>
          Open tasks
          {tasks && (
            <span className="count">
              {tasks.length}
              {overdue ? <span className="late">, {overdue} overdue</span> : null}
            </span>
          )}
        </h3>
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
      </section>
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
