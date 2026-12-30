@AGENTS.md

## TNL projects

Andrew's at-a-glance view of every Tell No Lies project. Read `README.md` first.

Rules for working on it:

- **Productive is the only store.** Do not add a database, a cache that outlives a request, or browser storage for project data. Every value is read from Productive and every change is written back. Browser storage holds screen preferences only: the layout last used, which sections are collapsed, which are sorted red dots first, the right panel's width, and which panel sections are closed.
- **New fields go through `src/config/fields.ts`.** One entry per Productive custom field. Do not hard-code field ids anywhere else.
- **Writes are read-then-write.** Productive replaces a project's whole `custom_fields` set on PATCH, so `src/app/api/projects/[id]/route.ts` reads the project first and changes one key. Keep that, and keep the one-write-at-a-time queue per project in `App.tsx`.
- **The token never reaches the browser.** `src/lib/productive.ts` and `src/lib/data.ts` are server only. Components fetch the app's own `/api` routes.
- **Everything is behind the sign-in.** `src/proxy.ts` gates pages and API routes, and each route handler checks the session again.
- **The first screen stays simple and uniform.** Projects grouped by status, every project the same size, client and project name only. Andrew wants structured, consistent layouts, so no element should size itself to its text.
- **Two layouts, both kept.** Stacked (statuses top to bottom, the default) and Kanban (statuses side by side). Andrew asked for both and switches between them. They are the same markup (`.col`, `.col-head`, `.col-body`, `.cell`) laid out two ways by `.view-stacked` and `.view-kanban`, so build a feature once and check it in both.
- **One project per row, in both layouts.** In Stacked each row is full width. Andrew rejected a version that put projects side by side inside a status. Do not hide a line under a border with a negative margin: that left a doubled line after a drag.
- **Sections collapse, in both layouts.** One set of collapsed sections, kept in the browser. A collapsed section must still accept a dropped project (`setStatus` in `App.tsx`), which Andrew asked for.
- **The dot is a toggle on the row.** It has its own section in every row. In Kanban that is the right-hand end. In Stacked it is the first column, before the client's name, which Andrew asked for because the right-hand end of a full-width row is too far from the name on a wide screen. The markup is the same in both, and Stacked moves it with CSS `order`. On writes `GLANCE.attention.on` to Project Flag, and off clears the field. Off must stay barely visible (a faint dotted ring), which Andrew asked for. Clicking it must not open or move the project.
- **Red dots first is a view, not a rearrangement.** A sorted section shows flagged projects first and writes nothing. `Group.base` is the saved order and `Group.rows` is what is shown. In a sorted section `moveTo` keeps a dragged project among its own kind and slots it into the saved order beside its new neighbour.
- **The order belongs to Productive.** A project's place within its status is the Board order number field (`order` in `fields.ts`). `moveTo` in `App.tsx` decides the number. A drag that changes status and place saves both in one write through `{ changes: {...} }`. Never keep the order in the browser.
- **Status colours are soft.** A group's `tone` in `src/config/fields.ts` names a `--tone-*` colour, which is mixed in at low strength. Andrew asked for a slight, tonal difference and nothing jarring.
- **Detail lives in the sidebar.** It is a fixed pane beside the board and never a pop-up or overlay on a wide screen. Andrew found the pop-up distracting. New detail goes there, not on the first screen. Its width is his to drag (`.side-grip`), so nothing in it may assume 380 pixels. It holds things to read, not controls: Andrew had the fields box removed because he never used it. Do not put Project Status, Project Flag, Funded or Engagement Type back unless he asks. What it reads: the docs named in `src/config/panel.ts` (found by title inside the picked project and drawn by `src/lib/docbody.ts`), open tasks, and the last closed tasks. A project without a doc shows nothing for it. The app never writes a doc. Every panel section closes and opens from its heading.
- Plain CSS in `src/app/globals.css`, using the tokens at the top. Dark only. No UI library.
- Run `npm run check` before pushing. It builds the app and tests it against `dev/mock-productive.mjs`, a stand-in for Productive. `main` deploys to production.
- The app's own `/api` routes answer 401 only for "signed out". A problem with the Productive token is 502 or 503, so the browser shows a message and does not bounce to the sign-in page.
- House style for any text on screen: plain words, Australian spelling, no em dashes.
