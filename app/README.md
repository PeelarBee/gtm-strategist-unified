# GTM Strategist Workspace

A web workspace for the [GTM Strategist agent](https://github.com/PeelarBee/gtm-strategist-unified).
You keep companies and projects, capture each project's context, run the agent,
review its recommendation and turn it into a plan.

| Screen | Status |
|---|---|
| 1. Projects & context | Built and verified |
| 2. Recommendation | Built; a live run verified in the preview (a second, different project still to run) |
| 3. Plan & decisions | Built and verified (edit, save, reload, approve, export) |

## Two ways to run it

The same front end runs in both. Only storage and the model connection differ.

### A. Private claude.ai preview (no setup)

The published preview runs inside claude.ai and is private to your account until you share it.
Data is stored in your **own private area** of the artifact's database (`data/users/<your id>`).
Nobody else who opens the link can read it, including editors.

Rebuild after changing the source:

```bash
npm run build:preview
```

This writes `dist/gtm-workspace.html`, which is what gets published.

### B. Local server (your machine)

Requirements: Node 20 or newer.

Install the one dependency (the official Anthropic SDK) from the `app` folder:

```bash
cd app
```

```bash
npm install
```

Then start it with your key (create one at console.anthropic.com → API keys):

```bash
ANTHROPIC_API_KEY=sk-ant-your-key npm start
```

Then open http://127.0.0.1:4317. The server listens on loopback only, so other machines cannot reach it.
Options (environment variables):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4317` | Port to listen on |
| `HOST` | `127.0.0.1` | Bind address. Keep loopback unless you add your own auth. |
| `DATA_DIR` | `app/data` | Where companies and projects are stored |
| `ANTHROPIC_API_KEY` | (unset) | Required to run analyses. Read only by the server, never sent to the browser. Without it, Run GTM analysis shows these setup steps and makes no call. |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Model for both agent steps |

Data is stored as one JSON file per company (`data/companies/<id>.json`), project (`data/projects/<id>.json`),
analysis (`data/runs/<id>.json`) and plan (`data/plans/<project id>.json`). `data/` is git-ignored.

## How a GTM analysis runs

Each run makes two model calls, both built by `public/agent-core.js` from the vendored instructions:

1. **Route.** The agent reads `SKILL.md`, `FRAMEWORK.md`, `LIBRARY.md`, the task catalog of all 12 phases (100 tasks) and the
   reference section list, plus this project's context and up to 3 earlier results. It returns the mode, one phase, 1–3 tasks
   and up to 3 reference sections. The app checks that the phase and tasks exist.
2. **Generate.** The agent reads `SKILL.md`, `COMPATIBILITY.md`, the selected workflow's preamble and task sections, and the
   selected reference sections, and returns the recommendation as structured JSON: next step, reasons, alternatives, workflow
   and references used, facts versus assumptions, questions to confirm, a draft deliverable and proposed actions (owners and
   dates TBD unless you gave them).

Every run is kept. Rerunning after editing the context adds a new result; earlier ones stay in the history, and the app flags
when the context has changed since the result you are viewing. Each result records the model, agent commit, the exact
instruction sections loaded and which context fields were sent.

| | Local server | claude.ai preview |
|---|---|---|
| Model call | `server.js` via the Anthropic SDK, `claude-opus-5-5`, adaptive thinking, structured JSON output | claude.ai's built-in Claude access on your account (asks permission on first run) |
| Credentials | `ANTHROPIC_API_KEY` on the server | None; nothing stored in the page |
| Missing access | Run shows setup steps, no call is made | Run shows why (declined, rate limited, unavailable) |

## Plan & decisions

Each project has one plan. Create it from the latest recommendation (its proposed actions become editable rows) or start
blank. Every action has an asset, owner, due date and success measure; owners and dates you have not confirmed are saved
and exported as `TBD`. The plan is a **Draft** until you press **Approve plan**; editing an approved plan returns it to Draft.
Approving only records the status. The app never sends, publishes, schedules or spends anything.

Exports (what is on screen, including unsaved edits):

- **Plan (.md)**: decision, action table, approvals, open questions, notes.
- **Full project report (.md)**: context, latest recommendation with workflow and references, draft deliverable, and the plan.
- **Full report, printable (.html)**: the same report as a standalone page with no scripts. Open it and use Print → Save as PDF.

In the claude.ai preview, claude.ai asks you to confirm each download.

## Where data goes

- **Stored:** see the two options above. Nothing is stored in a third-party service.
- **Sent to a model:** nothing while you edit. Pressing **Run GTM analysis** sends:
  this project's context, its company's details, this project's earlier results, and the agent
  instructions selected for the task. Other projects are never included.
- **Deleting:** open a project and use **Delete project** at the bottom of the page. Deleting a company
  deletes all its projects. Deleting a project also deletes its analyses and plan; **Delete plan** on the Plan step removes only the plan. Deletion is permanent. For the local server you can also delete the JSON files.
- **No outside actions:** the app drafts and stores. It never sends messages, publishes or spends.

## Agent instructions: pinned and verified

The agent's Markdown files are copied into `agent/vendor/` from a known commit, and every archived
source file is checked against the repository's `SOURCE-MANIFEST.json` SHA-256 hashes.
`agent/vendor/VERSION.json` records the upstream URL, commit and hash of every file.
The app reads instructions only from this vendored copy and never loads instructions from a URL.

To update to a newer version of the agent, pull the repository and run:

```bash
npm run vendor
```

The script refuses to vendor if any hash does not match.

## Files

```
app/
  server.js                 local server: static files + JSON API + (Screen 2) model call
  public/index.html         app shell
  public/styles.css         styles (light and dark)
  public/app.js             UI, plus storage/model back ends for local server and claude.ai preview
  public/agent-core.js      routing, instruction loading, prompts, schemas (shared by server and preview)
  agent/vendor/             pinned copy of the agent's instructions + VERSION.json
  scripts/vendor-agent.mjs  re-vendor the agent with hash checks
  scripts/build-preview.mjs bundle public/ into one page for the claude.ai preview
```
