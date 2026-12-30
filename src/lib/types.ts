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
