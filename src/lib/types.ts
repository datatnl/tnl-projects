/** Shapes shared by the server routes and the screens. */
import type { Bucket, FieldOption, FieldType } from "@/config/fields";

export type Value = string | number | null;

export interface FieldView {
  key: string;
  label: string;
  type: FieldType;
  editable: boolean;
  /** Not shown in the sidebar. */
  hidden: boolean;
  options: FieldOption[];
  /** False when the option labels came from the fallback list, not from Productive. */
  liveOptions: boolean;
}

export interface ProjectRow {
  id: string;
  name: string;
  client: string;
  sub: string;
  internal: boolean;
  lastActivityAt: string | null;
  values: Record<string, Value>;
  url: string;
}

export interface Payload {
  fetchedAt: string;
  fields: FieldView[];
  glance: {
    field: string;
    orderField: string;
    buckets: Bucket[];
    unsetLabel: string;
    attention: { field: string; options: string[]; on: string; label: string };
  };
  projects: ProjectRow[];
}

export interface TaskRow {
  id: string;
  title: string;
  number: string;
  due: string | null;
  status: string;
  assignee: string;
  url: string;
}

export interface TasksPayload {
  tasks: TaskRow[];
}

export interface ApiError {
  error: string;
  message: string;
}

export interface DoneRow {
  id: string;
  title: string;
  /** When the task was closed, as Productive gives it. */
  closedAt: string | null;
  url: string;
}

export interface DonePayload {
  done: DoneRow[];
  /** How many the list is cut at. */
  limit: number;
}

export interface DocSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  href?: string;
}

export interface DocBlock {
  kind: "h" | "p" | "li" | "quote" | "rule";
  level?: number;
  depth?: number;
  spans: DocSpan[];
}

export interface DocView {
  key: string;
  label: string;
  title: string;
  editedAt: string | null;
  url: string;
  blocks: DocBlock[];
}

export interface DocsPayload {
  docs: DocView[];
  /** The titles looked for, so the panel can say what is missing. */
  lookedFor: string[];
}

/** One Xero invoice recorded on a budget. The amount is before GST. */
export interface InvoiceLine {
  number: string;
  date: string | null;
  amount: number | null;
}

/** One budget as the Finance screen uses it. Money is in dollars before GST, time in hours. */
export interface BudgetRow {
  id: string;
  name: string;
  client: string;
  project: string;
  /** "unset" means the budget has no charge type in Productive yet. */
  type: "retainer" | "block" | "fixed" | "unset";
  start: string | null;
  end: string | null;
  closedAt: string | null;
  price: number;
  hoursAgreed: number;
  hoursWorked: number;
  invoices: InvoiceLine[];
  invoiced: number;
  /** A budget on an internal project. It needs no charge type. */
  internal: boolean;
  url: string;
}

export interface FinancePayload {
  fetchedAt: string;
  months: number;
  budgets: BudgetRow[];
}
