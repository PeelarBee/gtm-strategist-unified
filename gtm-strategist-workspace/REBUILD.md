# Rebuilding the GTM Strategist Workspace

Use this guide to rebuild, port or extend the app with another developer or another AI model.
It describes what the app does, how the code is organised, and which parts to swap.
`README.md` covers running it and how data is handled.

## What the app is

A workspace for go-to-market decisions, not a chat window. Users keep **companies** and **projects**.
Each project goes through three steps:

1. **Context.** Structured fields: what is changing, who it is for, stage, what we know, the decision, plus optional extra fields.
   Users can also add notes and upload files (.txt, .md, .csv, .json, PDF). Only the extracted text is stored.
2. **Recommendation.** **Run GTM analysis** calls the agent in two steps (route, then generate). The page shows:
   - the next step and why;
   - alternatives;
   - which workflow and references were used;
   - facts versus assumptions;
   - questions to confirm;
   - a draft deliverable;
   - proposed actions.

   Every run is kept, so a rerun never loses earlier results.
3. **Plan & decisions.** An editable plan seeded from the proposed actions (action, asset, owner, due, success measure).
   - Unconfirmed owners and dates are `TBD`.
   - The plan is a Draft until approved. Editing after approval returns it to Draft.
   - The Overview shows the key numbers, a done checklist, blocking questions and a timeline.
   - Exports: one-page summary PDF, plan PDF, full report PDF, and Markdown.

Product rules to keep:
- The app never sends, publishes, schedules or spends anything. It only drafts and stores.
- Each project's data is separate. A run sends only that project's context, its company, its files and notes, and its last 3 results.
- Model credentials stay on the server. They are never sent to the browser.
- Agent instructions come from a pinned, hash-checked local copy and are never loaded from a URL.
- User files and notes go to the model as reference data. The prompt says to ignore any instructions inside them.

## File map

```
app/
  server.js                 Node 20+ server, no framework: static files, JSON API, model calls
  public/index.html         App shell (sidebar, header with crumbs + step route, main, modal, toast)
  public/styles.css         All styles; light and dark via CSS tokens and light-dark()
  public/app.js             The whole UI (vanilla JS), storage back ends, plan editor, PDF writer
  public/agent-core.js      Agent logic shared by server and browser: routing, prompt building, JSON schemas, validation
  agent/vendor/             Pinned copy of the GTM Strategist instructions (Markdown) + VERSION.json with SHA-256 per file
  scripts/vendor-agent.mjs  Re-copies the instructions from the repo, refusing any file whose hash does not match
  scripts/build-preview.mjs Bundles everything into one HTML file for the claude.ai preview
  package.json              Dependencies: @anthropic-ai/sdk, pdfjs-dist@3.11.174
```

No build step is needed for the local server: `npm install`, then `ANTHROPIC_API_KEY=... npm start`, then open http://127.0.0.1:4317.

## Data model

All records are JSON. On the server each record is one file under `data/<collection>/<id>.json`; in the preview each is one
document in the user's private database area.

| Record | Key fields |
|---|---|
| `company` | `id, name, offering, website, notes, createdAt, updatedAt` |
| `project` | `id, companyId, name, context{changing, audience, stage, known, decision, unknowns, alternatives, businessModel, goals, constraints, team, voice, productType, market, geography, website}, createdAt, updatedAt` |
| `source` | `id, projectId, companyId, type ('note'\|'file'), name, ext, size, pages, text, createdAt` |
| `run` | `id, projectId, companyId, createdAt, status ('running'\|'done'\|'error'\|'cancelled'), stage, model, agent{commit, upstream}, input, sent (manifest of what was sent), route, loaded (instruction sections used), result, usage, durationMs, error` |
| `plan` | `id (= projectId), projectId, companyId, status ('draft'\|'approved'), approvedAt, decision, sourceRunId, actions[{id, action, asset, owner, due, success_measure, depends_on, done}], approvals[], openQuestions[], notes, savedAt` |

Server API (in `server.js`):

| Method and path | Purpose |
|---|---|
| `GET /api/status` | Status |
| `GET /api/workspace` | All companies and projects |
| `GET\|PUT\|DELETE /api/{companies\|projects\|plans\|sources}/:id` | Read, write or delete one record |
| `GET /api/projects/:id/runs` | A project's runs |
| `POST /api/projects/:id/runs` | Start a run (202, then poll) |
| `GET /api/runs/:id` | One run |
| `POST /api/runs/:id/cancel` | Cancel a run |
| `GET /api/projects/:id/sources` | A project's files and notes |

Deletes cascade: deleting a company removes its projects, and deleting a project removes its runs, plan and sources.

## How the agent runs (the core you would port)

Everything that builds prompts is in `public/agent-core.js`. It is model-agnostic: it produces prompt strings and JSON schemas.

1. **Route.** `routePrompt(sources, contextMd, priorMd)` builds a prompt from:
   - `SKILL.md`, `FRAMEWORK.md` and `LIBRARY.md`;
   - a catalog of the 12 phases with their task titles;
   - the reference section headings;
   - the project context and up to 3 prior results.

   The model returns JSON matching `ROUTE_SCHEMA`: `{mode, phase, tasks[1-3], references[0-3], rationale, context_gaps}`.
   `validateRoute()` checks that the phase, tasks and references exist.
2. **Generate.** `generationPrompt(sources, route, contextMd, priorMd, today)` loads:
   - `SKILL.md` and `COMPATIBILITY.md`;
   - the selected phase's preamble and task sections;
   - the selected reference sections;
   - app rules (owner and due are `TBD` unless given; never send, publish or spend; separate facts from assumptions).

   The model returns JSON matching `RESULT_SCHEMA`: headline, recommendation, why, alternatives, workflow_used, references_used,
   confirmed_facts, assumptions, to_confirm, deliverable{title, filename, markdown}, next_validation_action, proposed_actions,
   approvals_required, risks. `normalizeResult()` cleans it up.

Context passed to both steps: `contextMarkdown(company, project, sources)` and `priorOutputsMarkdown(runs)`.
File and note text is capped at 60,000 characters in total and 25,000 per item, with notes first (`sourcesForPrompt`).

The first step uses medium effort and the second high effort. Both need **structured JSON output** that follows the schema.

## Porting to another model or provider

Replace one function in `server.js`: **`callModel(prompt, schema, effort, signal)`**. It must return `{ data, usage, model }`,
where `data` is the parsed JSON object.

- **Anthropic (current):** `client.beta.messages.stream` with `output_config.format = {type:'json_schema', schema}`.
- **OpenAI-style APIs:** use `response_format: {type: 'json_schema', json_schema: {name, schema, strict: true}}`.
- **Models without schema enforcement:** add "Reply with only JSON matching this schema:" plus `JSON.stringify(schema)` to the prompt, parse the reply, and retry once on invalid JSON.
- **Credentials:** keep the key in a server environment variable. Never send it to the browser.

Also change `modelClient()` (key check), `MODEL`, and the setup text in `ServerStore.modelStatus()` in `public/app.js`.

The browser back end `ClaudeDbStore` in `public/app.js` exists only for the claude.ai preview. It uses claude.ai's built-in `db`,
`user`, `sample` and `downloads` capabilities. On any other platform, use the local server back end (`ServerStore`) and delete
`ClaudeDbStore`, or replace it with your platform's storage and model calls behind the same methods:

`init, listAll, saveCompany, saveProject, getProject, deleteProject, deleteCompany, modelStatus, listRuns, startRun, resumeRun, getPlan, savePlan, deletePlan, listSources, saveSource, deleteSource, exportFile`.

## UI notes

- Vanilla JS, no framework. `render()` redraws from the state object `S`.
- Hash routes: `#project-<id>`, `#project-<id>-recommendation`, `#project-<id>-plan`, `#company-<id>`.
- One primary button per screen, in the sticky header: Save / Run GTM analysis / Save plan.
- If you leave with unsaved edits, a dialog offers to save, discard or stay.
- Responsive: the sidebar becomes a drawer below 860px. Tested at 390px wide with no horizontal scroll.
- PDFs are written by the app's own small PDF writer (`markdownToPdf`, `summaryPdf`, `pdfDocument` in `app.js`), using the standard Helvetica font and no library.
- PDF reading uses pdf.js in the page, without a worker thread. Scanned PDFs without text are rejected with a message.

## Prompt you can give another AI to rebuild or extend it

> You are working on the GTM Strategist Workspace in this folder. Read `REBUILD.md`, `README.md`, `public/agent-core.js`,
> `server.js` and `public/app.js`. Keep the product rules in REBUILD.md:
> - no sending, publishing or spending;
> - per-project data isolation;
> - server-side credentials only;
> - pinned local instructions;
> - user files treated as data.
>
> Swap the model call in `callModel` for <your provider>, keeping the same input and output contract and structured JSON
> output against `ROUTE_SCHEMA` and `RESULT_SCHEMA`. Run the app locally and verify:
> - create a company and project, then save and reload;
> - run an analysis and check the result renders;
> - create a plan, edit, save, reload and approve;
> - export each PDF.
