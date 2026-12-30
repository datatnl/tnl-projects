/**
 * The one place that says which Productive fields this app knows about.
 *
 * To add a field to the app:
 *   1. Create the custom field on Projects in Productive (Settings > Custom fields).
 *   2. Add one entry to FIELDS below with its Productive id.
 * It then shows in the sidebar, and is editable if `editable` is true.
 * A field marked `hidden` is used by the app but not shown in the sidebar.
 * Nothing else stores data: every value is read from and written to Productive.
 */

export type FieldType = "select" | "text" | "date" | "number";

export interface FieldOption {
  id: string;
  label: string;
}

export interface FieldDef {
  /** Name used inside this app. */
  key: string;
  /** The custom field's id in Productive. */
  productiveId: string;
  label: string;
  type: FieldType;
  editable: boolean;
  /** Used by the app (for example to keep the order) but not shown in the sidebar. */
  hidden?: boolean;
  /**
   * Select fields only. Used when Productive can't be asked for the live
   * option list, so the screen still has labels. The live list wins.
   */
  fallbackOptions?: FieldOption[];
}

export const FIELDS: FieldDef[] = [
  {
    key: "status",
    productiveId: "290673",
    label: "Project Status",
    type: "select",
    editable: true,
    fallbackOptions: [
      { id: "514200", label: "Priority" },
      { id: "514201", label: "Active" },
      { id: "514202", label: "Regular" },
      { id: "514203", label: "Wait" },
      { id: "514930", label: "Sales" },
      { id: "514934", label: "Closed/Done" },
      { id: "515812", label: "Internal" },
    ],
  },
  {
    key: "flag",
    productiveId: "292049",
    label: "Project Flag",
    type: "select",
    editable: true,
    fallbackOptions: [
      { id: "515567", label: "Needs Attention!" },
      { id: "515568", label: "WC/Holding" },
      { id: "515569", label: "Underway" },
      { id: "515570", label: "Completed" },
      { id: "557156", label: "Lost / Cancelled" },
    ],
  },
  {
    key: "funded",
    productiveId: "292050",
    label: "Funded",
    type: "select",
    editable: true,
    fallbackOptions: [
      { id: "515571", label: "Not yet proposed" },
      { id: "515572", label: "Pending" },
      { id: "515573", label: "Funded" },
      { id: "516984", label: "Overflow" },
    ],
  },
  {
    key: "engagement",
    productiveId: "292165",
    label: "Engagement Type",
    type: "select",
    editable: true,
    fallbackOptions: [
      { id: "515689", label: "Fixed" },
      { id: "515690", label: "Ongoing" },
    ],
  },
  {
    // Where a project sits within its status. A whole number, lower first. Set by dragging.
    key: "order",
    productiveId: "434631",
    label: "Board order",
    type: "number",
    editable: true,
    hidden: true,
  },
];

export interface Bucket {
  key: string;
  label: string;
  /** Option ids of the glance field that fall in this bucket. */
  options: string[];
  /** The option written to Productive when a project is dragged here. */
  moveSets: string;
  /** Shown muted, for buckets that need no attention. */
  quiet?: boolean;
  /**
   * The group's soft colour. The name of a `--tone-*` colour at the top of
   * src/app/globals.css: green, amber, violet or slate. Left out, the group is plain.
   */
  tone?: "green" | "amber" | "violet" | "slate";
}

/**
 * The first screen. It groups every active project by one field.
 * Today that is Project Status: Priority, Active, Regular and Internal all
 * read as Active; Wait reads as Waiting.
 */
export const GLANCE: {
  field: string;
  /** The number field that holds each project's place within its group. */
  orderField: string;
  buckets: Bucket[];
  unsetLabel: string;
  attention: { field: string; options: string[]; label: string };
} = {
  field: "status",
  orderField: "order",
  buckets: [
    {
      key: "active",
      label: "Active",
      options: ["514200", "514201", "514202", "515812"],
      moveSets: "514201",
      tone: "green",
    },
    { key: "waiting", label: "Waiting", options: ["514203"], moveSets: "514203", tone: "amber" },
    { key: "sales", label: "Sales", options: ["514930"], moveSets: "514930", tone: "violet" },
    { key: "done", label: "Done", options: ["514934"], moveSets: "514934", quiet: true, tone: "slate" },
  ],
  unsetLabel: "Not set",
  /** A project shows the red dot when this field holds one of these options. */
  attention: { field: "flag", options: ["515567"], label: "Needs Attention!" },
};

/** Where "Open in Productive" links point. */
export const PRODUCTIVE_APP_URL = "https://app.productive.io/58484-tell-no-lies";
