# TNL projects

One screen that shows where every Tell No Lies project sits, read live from Productive. Click a project for its detail. Changes made here are written to Productive, which is the only place anything is stored.

## How it works

- **No database.** The app reads Productive's API on every load and writes every change back to it.
- **The first screen** groups active projects by the Project Status field into Active, Waiting, Sales and Done. Drag a name to another row to change its status. A red dot marks a project flagged Needs Attention!.
- **The detail panel** shows a project's fields, which can be edited, and its open tasks.
- **Sign-in** is one password. The session cookie is signed, and every API route checks it.

## Adding a field

1. Create the custom field on Projects in Productive (Settings > Custom fields).
2. Add one entry to `FIELDS` in `src/config/fields.ts` with the field's Productive id, a label and a type (`select`, `text`, `date` or `number`).

It then appears in the detail panel. Option lists for select fields are read from Productive, so adding or renaming an option needs no code change.

To change the first screen's rows, edit `GLANCE` in the same file. Each row lists the option ids that belong in it and the option written when a project is dragged there.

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
| `src/app/api/` | The app's own routes: projects, one project's tasks, a field change, sign-in |
| `src/components/App.tsx` | The first screen and the detail panel |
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

On a touch screen, dragging is not available. Change a project's status from its detail panel instead.

## Deploying

The repository is linked to the `tnl-projects` project on the `datatnl` Vercel team. A push to `main` deploys to production. A push to any other branch gets its own preview address.
