@AGENTS.md

## TNL projects

Andrew's at-a-glance view of every Tell No Lies project. Read `README.md` first.

Rules for working on it:

- **Productive is the only store.** Do not add a database, a cache that outlives a request, or browser storage for project data. Every value is read from Productive and every change is written back. Browser storage holds one screen preference only: the layout last used.
- **New fields go through `src/config/fields.ts`.** One entry per Productive custom field. Do not hard-code field ids anywhere else.
- **Writes are read-then-write.** Productive replaces a project's whole `custom_fields` set on PATCH, so `src/app/api/projects/[id]/route.ts` reads the project first and changes one key. Keep that, and keep the one-write-at-a-time queue per project in `App.tsx`.
- **The token never reaches the browser.** `src/lib/productive.ts` and `src/lib/data.ts` are server only. Components fetch the app's own `/api` routes.
- **Everything is behind the sign-in.** `src/proxy.ts` gates pages and API routes, and each route handler checks the session again.
- **The first screen stays simple and uniform.** Projects grouped by status, every project the same size, client and project name only. Andrew wants structured, consistent layouts, so no element should size itself to its text.
- **Two layouts, both kept.** Stacked (statuses top to bottom, the default) and Kanban (statuses side by side). Andrew asked for both and switches between them. They are the same markup (`.col`, `.col-head`, `.col-body`, `.cell`) laid out two ways by `.view-stacked` and `.view-kanban`, so build a feature once and check it in both.
- **The stacked grid is set in whole pixels** by `stackGridFor` in `App.tsx`, and the projects on a band's right edge and bottom row draw no outer line (`is-row-end`, `is-last-row`). Do not go back to fractional column widths, or to hiding a line under a border with a negative margin. Both left a doubled line after a drag.
- **Status colours are soft.** A group's `tone` in `src/config/fields.ts` names a `--tone-*` colour, which is mixed in at low strength. Andrew asked for a slight, tonal difference and nothing jarring.
- **Detail lives in the sidebar.** It is a fixed pane beside the board and never a pop-up or overlay on a wide screen. Andrew found the pop-up distracting. New detail goes there, not on the first screen.
- Plain CSS in `src/app/globals.css`, using the tokens at the top. Dark only. No UI library.
- Run `npm run check` before pushing. It builds the app and tests it against `dev/mock-productive.mjs`, a stand-in for Productive. `main` deploys to production.
- The app's own `/api` routes answer 401 only for "signed out". A problem with the Productive token is 502 or 503, so the browser shows a message and does not bounce to the sign-in page.
- House style for any text on screen: plain words, Australian spelling, no em dashes.
