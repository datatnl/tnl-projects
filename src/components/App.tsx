"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApiError, FieldView, Payload, ProjectRow, TaskRow, TasksPayload, Value } from "@/lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNSET = "unset";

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
  const [saving, setSaving] = useState<Record<string, number>>({});

  const dataRef = useRef<Payload | null>(null);
  const loadedAt = useRef(0);
  const inFlight = useRef(false);
  const queues = useRef<Record<string, Promise<void>>>({});
  const lastFocus = useRef<HTMLElement | null>(null);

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

  const open = useCallback((id: string, el: HTMLElement | null) => {
    lastFocus.current = el;
    setSelected(id);
  }, []);
  const close = useCallback(() => {
    setSelected(null);
    lastFocus.current?.focus?.();
  }, []);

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
    const sorted = [...data.projects].sort((a, b) => {
      const f = Number(isFlagged(b)) - Number(isFlagged(a));
      if (f) return f;
      return (b.lastActivityAt || "").localeCompare(a.lastActivityAt || "");
    });
    // A client with more than one project in view gets the project name on its chip.
    const perClient: Record<string, number> = {};
    for (const p of data.projects) perClient[p.client] = (perClient[p.client] || 0) + 1;
    const rows = sorted.map((p) => ({
      p,
      bucket: bucketOf(p),
      flagged: isFlagged(p),
      label: perClient[p.client] > 1 ? `${p.client} \u00b7 ${p.sub}` : p.client,
    }));
    const out = glance.buckets.map((b) => ({
      key: b.key,
      label: b.label,
      quiet: Boolean(b.quiet),
      moveSets: b.moveSets as Value,
      rows: rows.filter((r) => r.bucket === b.key),
    }));
    const unset = rows.filter((r) => r.bucket === UNSET);
    if (unset.length) out.push({ key: UNSET, label: glance.unsetLabel, quiet: false, moveSets: null, rows: unset });
    return out;
  }, [data, glance]);

  const selectedProject = selected ? data?.projects.find((p) => p.id === selected) || null : null;
  const savingCount = Object.values(saving).reduce((a, b) => a + b, 0);

  return (
    <>
      <header className="bar">
        <span className="bar-title">TNL projects</span>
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

      <main className="wrap">
        {!data && loading && <Skeleton />}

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
            <section className="glance" aria-label="Projects by status">
              {groups.map((g) => (
                <div
                  key={g.key}
                  className={`band${over === g.key ? " is-over" : ""}`}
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
                    const id = e.dataTransfer.getData("text/plain");
                    const row = groups.flatMap((x) => x.rows).find((r) => r.p.id === id);
                    if (row && row.bucket !== g.key) change(id, glance.field, g.moveSets);
                  }}
                >
                  <div className="band-head">
                    <h2>{g.label}</h2>
                    <span className="count">{g.rows.length}</span>
                  </div>
                  <div className="chips">
                    {g.rows.map(({ p, flagged, label }) => (
                      <div
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        draggable
                        className={`chip${g.quiet ? " is-quiet" : ""}${selected === p.id ? " is-open" : ""}${saving[p.id] ? " is-saving" : ""}`}
                        title={`${p.client}, ${p.sub}`}
                        aria-label={`${label}${flagged ? `, ${glance.attention.label}` : ""}`}
                        onClick={(e) => open(p.id, e.currentTarget)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            open(p.id, e.currentTarget);
                          }
                        }}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", p.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setOver(null)}
                      >
                        {flagged && <span className="dot" aria-hidden="true" />}
                        {label}
                      </div>
                    ))}
                    {g.rows.length === 0 && <span className="none">None</span>}
                  </div>
                </div>
              ))}
            </section>
            <p className="legend">
              <span className="dot" aria-hidden="true" />
              <span>
                {glance.attention.label} in Productive.{" "}
                <span className="hint-drag">Drag a name to another row to change its status, or click it for the detail.</span>
                <span className="hint-tap">Tap a name to see the detail and change its status.</span>
              </span>
            </p>
          </>
        )}
      </main>

      {selectedProject && data && (
        <Drawer
          key={selectedProject.id}
          project={selectedProject}
          fields={data.fields}
          saving={Boolean(saving[selectedProject.id])}
          onChange={(field, value) => change(selectedProject.id, field, value)}
          onClose={close}
        />
      )}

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

function Skeleton() {
  return (
    <section className="glance" aria-busy="true" aria-label="Loading projects">
      {[7, 3, 9, 6].map((n, i) => (
        <div className="band" key={i}>
          <div className="band-head">
            <span className="sk sk-head" />
          </div>
          <div className="chips">
            {Array.from({ length: n }).map((_, j) => (
              <span className="sk sk-chip" key={j} style={{ width: 70 + ((i * 37 + j * 53) % 80) }} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function Drawer({
  project,
  fields,
  saving,
  onChange,
  onClose,
}: {
  project: ProjectRow;
  fields: FieldView[];
  saving: boolean;
  onChange: (field: string, value: Value) => void;
  onClose: () => void;
}) {
  const [tasks, setTasks] = useState<TaskRow[] | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const today = todayStr();

  useEffect(() => {
    headingRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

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
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="drawer-head">
          <div>
            <h2 id="drawer-title" ref={headingRef} tabIndex={-1}>
              {project.client}
            </h2>
            <p className="sub">{project.sub}</p>
          </div>
          <button className="bar-btn" type="button" onClick={onClose} aria-label="Close">
            Close
          </button>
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
      </aside>
    </>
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
