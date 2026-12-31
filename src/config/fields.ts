/**
 * The one place that says which Productive fields this app knows about.
 *
 * To add a field to the app:
 *   1. Create the custom field on Projects in Productive (Settings > Custom fields).
 *   2. Add one entry to FIELDS below with its Productive id.
 * It then shows in the right panel, and is editable if `editable` is true.
 * A field marked `hidden` is used by the app but not shown in the right panel.
 * Right now every field is hidden: Andrew took the fields box off the panel on
 * 30 December 2026 because he was not using it. Status is changed by dragging,
 * and the flag by the dot at the end of each row.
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
    // Which section a project sits in. Changed by dragging the project to another section.
    key: "status",
    productiveId: "290673",
    label: "Project Status",
    type: "select",
    editable: true,
    hidden: true,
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
    // Holds "Needs Attention!", which is the red dot. Changed by clicking the dot on a row.
    key: "flag",
    productiveId: "292049",
    label: "Project Flag",
    type: "select",
    editable: true,
    hidden: true,
    fallbackOptions: [
      { id: "515567", label: "Needs Attention!" },
      { id: "515568", label: "WC/Holding" },
      { id: "515569", label: "Underway" },
      { id: "515570", label: "Completed" },
      { id: "557156", label: "Lost / Cancelled" },
    ],
  },
  // Two more project fields exist in Productive that the app no longer reads, because Andrew
  // never used them here: Funded (292050) and Engagement Type (292165), both selects. Their
  // values are left untouched by every save. To bring one back, add an entry for it here.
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
  attention: { field: string; options: string[]; on: string; label: string };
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
  /**
   * A project shows the red dot when this field holds one of these options. Clicking the
   * dot on writes `on`. Clicking it off clears the field, since off means no flag at all.
   */
  attention: { field: "flag", options: ["515567"], on: "515567", label: "Needs Attention!" },
};

/** Where "Open in Productive" links point. */
export const PRODUCTIVE_APP_URL = "https://app.productive.io/58484-tell-no-lies";

/**
 * Custom fields on budgets, read by the Finance screen. Created in Productive on
 * 31 December 2026. The app only reads them. They are filled in outside the app:
 * the charge type when a budget is set up, and the invoices at month end from Xero.
 */
export type ChargeType = "retainer" | "block" | "fixed";

export const BUDGET_FIELDS = {
  chargeType: {
    productiveId: "435049",
    label: "Charge type",
    options: { "699593": "retainer", "699594": "block", "699595": "fixed" } as Record<string, ChargeType>,
  },
  /**
   * Text. One Xero invoice per entry, entries split by a semicolon or a new line,
   * each as number, date, amount before GST: "INV-0912, 2026-12-01, 5940.00".
   */
  invoices: { productiveId: "435050", label: "Xero invoices" },
};

/** How many months the Finance screen shows, ending with the current one. */
export const FINANCE_MONTHS = 6;

/** The two deal fields the Deals screen reads. Both are filled in outside the app. */
export const DEAL_FIELDS = {
  lastContacted: { productiveId: "435069", label: "Last contacted" },
  nextStep: { productiveId: "435070", label: "Next step" },
};

export type DealStageKind = "board" | "closed" | "group";

/**
 * Every deal stage in Productive, in the order the Deals screen shows them, by deal status id.
 * "board" stages are the Active Deals pipeline, where a deal moves from one to the next.
 * "closed" stages are won and lost. "group" stages are the Prospecting pipeline, where the
 * stage says who the prospect is.
 * A deal can be dragged to any stage listed here, and to no other: the list is also what
 * the write route accepts. The "closed" stages start collapsed on the screen.
 */
export const DEAL_STAGES: { id: string; label: string; tone: string; kind: DealStageKind }[] = [
  { id: "687310", label: "Initial Discussions", tone: "violet", kind: "board" },
  { id: "687311", label: "Real and Progressing", tone: "green", kind: "board" },
  { id: "687312", label: "Stalled/Waiting", tone: "amber", kind: "board" },
  { id: "687313", label: "Won Deals", tone: "slate", kind: "closed" },
  { id: "687314", label: "Lost Deals", tone: "slate", kind: "closed" },
  { id: "712677", label: "Past Clients", tone: "green", kind: "group" },
  { id: "712678", label: "Marketing Agencies", tone: "violet", kind: "group" },
  { id: "712680", label: "Non-marketing Agencies", tone: "cyan", kind: "group" },
  { id: "712675", label: "Tech Partnership Ideas", tone: "amber", kind: "group" },
  { id: "712681", label: "Company Direct", tone: "slate", kind: "group" },
];

/** A deal with no contact for this many days is flagged as quiet. */
export const DEAL_QUIET_DAYS = 14;

