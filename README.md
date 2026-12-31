# TNL projects

Three screens, read live from Productive, which is the only place anything is stored. **Projects** shows where every Tell No Lies project sits. Click a project for its detail, and changes made there are written to Productive. **Finance** shows what has been invoiced, what is still to invoice and how the hours are running on every budget. **Deals** shows every sales deal and how long it is since each was last contacted, and a deal can be dragged from one stage to another. Finance reads only. The one thing Deals writes is a deal's stage.

## How it works

- **No database.** The app reads Productive's API on every load and writes every change back to it. The only things kept in the browser are screen preferences: which layout was last used, which sections are collapsed, which are sorted red dots first, and how wide the right panel is.
- **The first screen** groups active projects by status (Active, Waiting, Sales, Done), taken from the Project Status field. Every project is one row showing its client and project name.
- **The dot** in every row says whether the project needs attention. It is the first column in Stacked and the right-hand end in Kanban. Red means it does. A faint dotted ring means it does not. Clicking it switches it. On writes Needs Attention! to the Project Flag field in Productive, and off clears that field.
- **Dragging** a project moves it. Dropped in another status, its Project Status changes. Dropped between two projects, it takes that place, and the place is saved in Productive's Board order field. A group nobody has arranged is in alphabetical order. With the keyboard, Alt and the up or down arrow moves the focused project one place.
- **Two layouts**, switched from the top bar. Stacked runs the statuses top to bottom, each a full-width band with one project per full-width row. Kanban puts the statuses side by side as columns. The browser remembers the last one used. On a phone both are the same single list.
- **Sections collapse.** Clicking a status name collapses that section to its heading, in either layout, and clicking again opens it. In Kanban a collapsed column becomes a narrow strip. A project can still be dropped on a collapsed section: it takes that status with no chosen place. The browser remembers which sections are collapsed, and both layouts share the one set.
- **Red dots first.** Each section has a small control beside its count (a dot with an up arrow) that shows its flagged projects at the top. It is a way of looking at the section and saves nothing: each part keeps the saved order, and turning it off shows that order again. While it is on, a project can be dragged among its own kind only, flagged with flagged and the rest with the rest. The browser remembers which sections are sorted.
- **The right panel's width** changes by dragging its left edge, between 300 and 800 pixels, always leaving the board 480. Double-click the edge to go back to 380. The browser remembers the width.
- **Each status has a soft colour**, set by `tone` in `GLANCE` and the `--tone-*` colours in `src/app/globals.css`.
- **The right panel** always shows the picked project: when it was last active, a link to it in Productive, its Status log and Email summary docs if the project has them, its open tasks, and its last 12 closed tasks. Each section closes and opens from its heading. It has no fields to edit. Andrew took that box off on 30 December 2026 because he was not using it, and wants the panel to hold things worth reading, such as a latest status and email summaries. It is a fixed pane, not a pop-up. On a screen narrower than 1100 pixels it opens as a full screen with a Back button.
- **Dark only.** The colours are the tokens at the top of `src/app/globals.css`.
- **Sign-in** is one password. The session cookie is signed, and every API route checks it.

## How the order is kept

Board order is a number field on Projects in Productive (custom field `434631`). A lower number sits higher. Places are handed out 1,024 apart, so dropping a project between two others usually saves one number, the one halfway between. The first time a group is rearranged, every project in it is given a number, which is one save per project. A project with no number sits after the numbered ones, by name. Changing a status from the sidebar, or dropping a project on a collapsed section, clears the number, so the project goes after the numbered ones in its new group.

## Docs in the right panel

The panel shows two docs from the picked project in Productive, found by title: `Status log` (shown as Latest status) and `Email summary`. They are listed in `src/config/panel.ts`, and adding an entry there shows another doc. The app only reads them. They are written in Productive, by hand or by Claude's end-of-day run, and a project without them shows a one-line note.

Renaming a doc in Productive hides it from the panel. Where two docs in a project share a title, the one edited last is shown.

Productive sends a doc's body as ProseMirror JSON. `src/lib/docbody.ts` turns that into headings, paragraphs and bullets, and shows a block type it does not know as plain text.

## The Finance screen

`/finance`, reached from the screen switch in the top bar. It reads every budget in Productive and writes nothing.

Tell No Lies charges in three ways, and each budget says which through its **Charge type** field:

- **Retainer.** A fixed fee for a month of hours. One budget per client per month.
- **Block of hours.** Paid upfront and drawn down, with no expiry.
- **Fixed project.** One price, invoiced when the work is finished.

**How invoicing works.** Xero issues the invoices. Productive holds the list of what is to be raised:

1. A deal is won, and a budget is created for it with its Charge type.
2. When a charge is approved, an invoice is created in Productive, linked to the budget. It is a draft.
3. Andrew raises the real invoice in Xero, then marks the Productive one sent.

So an invoice in Productive that is not marked sent is **open**, and the open invoices are the list of what to raise in Xero. The screen reads Productive's invoices and their links to budgets (`listInvoices()` in `src/lib/productive.ts`).

Each budget also carries a **Xero invoices** text field, one entry per invoice as `number, date, amount before GST`, with entries split by a semicolon or a new line:

```
INV-0902, 2026-10-30, 950.00; INV-0903, 2026-10-31, 950.00
```

It was filled in from Xero for July to December 2026. The screen uses it for two things only: to settle whether Productive sends money in cents or dollars, and to stand in for a budget that has no Productive invoice linked to it. `src/lib/invoices.ts` reads it. Both budget fields are named in `BUDGET_FIELDS` in `src/config/fields.ts`.

How the screen reads a month (the logic is `build()` in `src/components/Finance.tsx`):

- The **month strip** shows the last six months, each with the total and count of sent invoices dated in it. Picking a month changes everything below.
- **To invoice** lists the open invoices in Productive dated up to the end of the picked month. Nothing is worked out from budgets: a charge with no invoice in Productive is not yet approved, so it is not listed.
- A **retainer** belongs to the month its budget starts in. Its row shows hours worked against hours agreed. Over is flagged in red. Once the month is past, under is flagged in amber.
- A **block** shows hours drawn down and hours left for as long as its budget is open.
- A **fixed project** is listed while its budget is open.
- Each budget row ends with where it stands: the numbers of its sent invoices once they add up to its price, **To invoice** while an open invoice is linked to it, and otherwise **No invoice yet**, **In progress** or the amount not invoiced.
- **Invoices sent** lists every sent invoice dated in the picked month.
- **No charge type set** lists open, priced budgets with nothing in Charge type. A budget on an internal project is not listed there, and a budget with no price is left out everywhere.

A budget's price is its budget total, and its hours are its worked and budgeted time. Productive's API sends money as a whole number of cents and time in minutes. As a guard, `moneyDivisor()` in `src/lib/data.ts` compares budget prices with the Xero invoices recorded on them and reads the money as dollars if that is what it turns out to be.

## The Deals screen

`/deals`, reached from the screen switch in the top bar. It reads every sales deal in Productive. The one thing it writes is a deal's stage, when a deal is dragged onto another column.

The rule behind it: **a project says where the work stands, and a deal says there is money to chase.** A bid stays a deal until it is won, with no project and no budget before then. A finished project goes to Done, and any upsell becomes a deal in Past Clients.

Productive holds two pipelines, and the screen shows them as two boards, one under the other. In each board the stages sit side by side, which is the layout Andrew asked for here:

- **Active Deals** are real opportunities: Initial Discussions, Real and Progressing, Stalled/Waiting, then Won Deals and Lost Deals. A deal moves from one stage to the next.
- **Prospecting** is the list of people to contact: Past Clients, Marketing Agencies, Non-marketing Agencies, Tech Partnership Ideas and Company Direct. Those stages are groups, so a deal stays put until the prospect replies, when it moves across to Active Deals.

Every card is the same size and shows the client, what the deal is (with its value in front when it has one), and days since the last contact: a number of days, which turns amber at `DEAL_QUIET_DAYS` (14), or a plain dash when there has been none. Andrew asked for the dash, because the word "Never" repeated down a column was distracting. Within a stage, deals never contacted come first, then the longest since contact. Four tiles above the boards count active deals, prospects, deals not yet contacted and quiet deals.

**Dragging a deal** onto another column moves it to that stage in Productive. Any column takes a drop, in either board, so a prospect that replies is dragged up from Prospecting to Active Deals, and Productive moves it to that pipeline with the stage. Dropping a deal on Won Deals or Lost Deals closes it in Productive, and dragging it back to an open stage reopens it. Marking a deal won creates nothing else: the budget is still made separately. The card moves at once and is saved straight away. If Productive refuses, for example because a lost stage needs a reason, the card goes back and a message says why. A drag changes the stage only. The order inside a column is never set by hand.

How the save works: `PATCH /api/deals/[id]` with `{ stage }`. It accepts only the stages in `DEAL_STAGES`, and it reads the record first, because a budget is the same kind of record as a sales deal in Productive and must never be moved into a sales stage. `writeDealStage()` in `src/lib/productive.ts` sends the stage as the `deal_status_id` attribute, which is how Productive's guide lists it. If Productive refuses that shape, or takes it and leaves the deal where it was, the same change is sent as a `deal_status` link. A deal that still has not moved is reported as not saved.

Productive's answer to a write does not say which stage the deal is in, and neither does a plain read of one deal: the stage comes back as a placeholder unless it is asked for with `include=deal_status`. So `getDealStage()` asks for it, and falls back to the list of sales deals if the single read still does not say. The first release missed this, and on 31 December 2026 it reported two real moves as not saved. After any failed save the screen now reads Productive again, so the board cannot disagree with it.

**Every column collapses** to a narrow strip with its name running down it, by clicking its name, and a collapsed column still takes a dropped deal. Andrew asked for this because five columns beside the panel were squished on a laptop. Which columns are collapsed is a screen preference kept in the browser (`tnl-projects:deals-collapsed`). Until one is clicked, Won Deals and Lost Deals start collapsed.

Not built: moving a deal by keyboard or on a touch screen. Dragging needs a mouse or trackpad.

Clicking a card fills the **detail panel** on the right, the same fixed pane as on Projects and the same width. It shows the stage, a link to the deal in Productive, last contact, next step, value, and the note kept on the deal in Productive. A note that arrives as HTML is turned into plain lines first. Clicking the open card again clears the panel. Andrew's idea for a later round is to label a deal's emails in Gmail and show them, or a summary of them, in this panel.

Two deal custom fields in Productive feed the screen, both filled in outside the app and named in `DEAL_FIELDS` in `src/config/fields.ts`: **Last contacted** (a date) and **Next step** (a short line). Productive's own last-activity date is not used, because any edit to a deal moves it. The stages and their order are `DEAL_STAGES` in the same file. A deal in a stage that is not listed there shows under Other stages.

Deal titles are written as "Client - what it is". The screen takes the client off the front, because the client has its own column.

## Adding a field

1. Create the custom field on Projects in Productive (Settings > Custom fields).
2. Add one entry to `FIELDS` in `src/config/fields.ts` with the field's Productive id, a label and a type (`select`, `text`, `date` or `number`).

It then appears in the right panel, unless the entry is marked `hidden`. Every current entry is hidden. Two project fields in Productive, Funded (`292050`) and Engagement Type (`292165`), are no longer read by the app at all, and every save leaves their values as they were. Option lists for select fields are read from Productive, so adding or renaming an option needs no code change.

To change the first screen's groups, edit `GLANCE` in the same file. Each group lists the option ids that belong in it, the option written when a project is dragged there, and its colour.

## Settings (Vercel environment variables)

| Name | What it is |
|---|---|
| `PRODUCTIVE_API_TOKEN` | A Productive personal access token with Read/Write access. Mark it Sensitive. |
| `APP_PASSWORD` | The password for signing in to this app. Mark it Sensitive. |
| `PRODUCTIVE_ORG_ID` | Optional. Defaults to `58484`. |

Changing either of the first two signs everyone out. Environment variables only take effect on the next deployment.

## Layout

| Path | What it holds |
|---|---|
| `src/config/fields.ts` | The list of Productive fields and the first screen's rows |
| `src/lib/productive.ts` | Calls to Productive's API (server only) |
| `src/lib/data.ts` | Turns Productive's records into what the screens use |
| `src/lib/session.ts` | Password check and signed session cookie |
| `src/proxy.ts` | Puts everything behind the sign-in |
| `src/app/api/` | The app's own routes: projects, one project's tasks, a change to one or more of a project's fields, sign-in |
| `src/components/App.tsx` | The first screen and the sidebar |
| `dev/mock-productive.mjs` | A stand-in for Productive with made-up projects, for local runs |

## Running it locally

```
npm install
npm run mock      # in one terminal: a stand-in for Productive on port 4010
PRODUCTIVE_API_BASE=http://127.0.0.1:4010/api/v2 PRODUCTIVE_API_TOKEN=mock APP_PASSWORD=local-only npm run dev
```

To run every check (sign-in, reads, writes and each failure case) against the stand-in:

```
npm run check
```

Start the stand-in with `MOCK_EXTRA=1 npm run mock` to get 34 made-up projects, which is close to the real number, when checking how a layout holds up.

Dragging is the only way to change a project's status, now that the right panel has no fields. Dragging is not available on a touch screen, so on a phone the status cannot be changed, and the keyboard (Alt with an arrow) only moves a project within its status. The dot works everywhere.

## Deploying

The repository is linked to the `tnl-projects` project on the `datatnl` Vercel team. A push to `main` deploys to production. A push to any other branch gets its own preview address.
