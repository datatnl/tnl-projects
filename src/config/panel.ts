/**
 * What the right panel reads from Productive besides open tasks.
 *
 * PANEL_DOCS: docs the panel shows, in this order. The app finds a doc by its
 * title inside the picked project, so the title here must match the doc's
 * title in Productive exactly (capitals aside). A project without the doc
 * simply shows nothing for it. To show another doc, add one entry.
 */
export interface PanelDoc {
  key: string;
  /** The doc's title in Productive. */
  title: string;
  /** The heading shown in the panel. */
  label: string;
}

export const PANEL_DOCS: PanelDoc[] = [
  { key: "status", title: "Status log", label: "Latest status" },
  { key: "email", title: "Email summary", label: "Email summary" },
];

/** How many recently closed tasks the panel lists. */
export const DONE_LIMIT = 12;
