/* GTM Strategist workspace — front end.
   One UI, two storage back ends:
   - ServerStore: the local Node server (files under app/data/).
   - ClaudeDbStore: the private claude.ai preview (per-user private db subtree).
   Every company and every project is its own record, so projects never share data. */
{
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
const nowIso = () => new Date().toISOString();
const fmtTime = (iso) => { try { return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* convenience only */ } };

/* ---------- Context schema (from the agent's my-gtm-context.md template) ---------- */
const STAGES = ['', 'Idea', 'Pre-launch', 'Just launched', 'Post-launch', 'Scaling', 'Not sure'];
const CORE = [
  { key: 'changing', label: 'What is changing?', help: 'The product, offer, market, price or launch this project is about.', ph: 'e.g. Launching a self-serve plan for teams under 20 people' },
  { key: 'audience', label: 'Who is it for?', help: 'The customer or buyer you have in mind. Roles, segment, geography.', ph: 'e.g. Ops leads at 10–50 person logistics companies in Spain' },
  { key: 'stage', label: 'Current stage', type: 'stage' },
  { key: 'known', label: 'What do we know?', help: 'Confirmed facts and evidence: interviews, usage, revenue, pilots. Leave guesses for the next field.', ph: 'e.g. 12 discovery calls; 4 asked for pricing; 2 paid pilots at €400/mo' },
  { key: 'decision', label: 'What decision are you trying to make?', help: 'One decision. The agent will work toward it.', ph: 'e.g. Which segment do we launch to first in Q1?' },
];
const MORE = [
  { key: 'unknowns', label: 'Open questions and assumptions', help: 'What you believe but have not confirmed.' },
  { key: 'alternatives', label: 'Competitors and alternatives', help: 'Include spreadsheets, agencies, doing nothing.' },
  { key: 'businessModel', label: 'Business model and pricing' },
  { key: 'goals', label: 'Goal for the next 90 days' },
  { key: 'constraints', label: 'Constraints', help: 'Timeline, budget, regulatory, team limits.' },
  { key: 'team', label: 'Team and resources', help: 'Who can do the work, budget for GTM.' },
  { key: 'voice', label: 'Voice and brand' },
];
const MORE_SHORT = [
  { key: 'productType', label: 'Product type', ph: 'SaaS, service, physical product…' },
  { key: 'market', label: 'B2B, B2C or both' },
  { key: 'geography', label: 'Geography' },
  { key: 'website', label: 'Project or product URL', help: 'Stored as text. The app never opens it.' },
];
const COMPANY_FIELDS = [
  { key: 'offering', label: 'What the company does', help: 'Shared by every project in this company.', area: true },
  { key: 'website', label: 'Website', help: 'Stored as text. The app never opens it.' },
  { key: 'notes', label: 'Shared context', help: 'Facts true for every project: team, business model, constraints.', area: true },
];

/* ---------- Storage back ends ---------- */
class ServerStore {
  label = 'Local server';
  async init() {
    const r = await fetch('api/status');
    if (!r.ok) throw new Error('The local server did not answer.');
    this.status = await r.json();
    this.where = `JSON files on the machine running the server: ${this.status.storage.location}/companies, /projects, /runs and /plans (one file per company, project, analysis and plan).`;
  }
  async req(method, url, body) {
    const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status})`), { status: r.status });
    return data;
  }
  listAll() { return this.req('GET', 'api/workspace'); }
  saveCompany(c) { return this.req('PUT', `api/companies/${c.id}`, c); }
  saveProject(p) { return this.req('PUT', `api/projects/${p.id}`, p); }
  getProject(id) { return this.req('GET', `api/projects/${id}`); }
  deleteProject(id) { return this.req('DELETE', `api/projects/${id}`); }
  async deleteCompany(id) { return this.req('DELETE', `api/companies/${id}`); }
  modelStatus() {
    return this.status.model.configured
      ? { ok: true, label: `${this.status.model.id} via the server's Anthropic API key` }
      : { ok: false, label: 'Not configured', help: 'Model access is not configured on this server. Stop the server and start it with your Anthropic API key in its environment:<br><code>ANTHROPIC_API_KEY=sk-ant-… npm start</code><br>Get a key at console.anthropic.com → API keys. The key stays on the server and is never sent to this page.' };
  }
  listRuns(projectId) { return this.req('GET', `api/projects/${projectId}/runs`); }
  async getPlan(projectId) {
    try { return await this.req('GET', `api/plans/${projectId}`); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }
  savePlan(plan) { return this.req('PUT', `api/plans/${plan.id}`, plan); }
  deletePlan(projectId) { return this.req('DELETE', `api/plans/${projectId}`); }
  listSources(projectId) { return this.req('GET', `api/projects/${projectId}/sources`); }
  saveSource(src) { return this.req('PUT', `api/sources/${src.id}`, src); }
  deleteSource(id) { return this.req('DELETE', `api/sources/${id}`); }
  async exportFile(filename, text) { // local server: an ordinary browser download
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: filename.endsWith('.pdf') ? 'application/pdf' : 'text/markdown;charset=utf-8' }));
    a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'saved';
  }
  // Starts a server-side run, then polls it until it finishes.
  async startRun(project, company, priorRuns, onUpdate, signal) {
    let run = await this.req('POST', `api/projects/${project.id}/runs`);
    onUpdate(run);
    while (run.status === 'running') {
      await new Promise((r) => setTimeout(r, 1500));
      if (signal.aborted) { await this.req('POST', `api/runs/${run.id}/cancel`).catch(() => {}); }
      try { run = await this.req('GET', `api/runs/${run.id}`); onUpdate(run); } catch { /* transient; keep polling */ }
    }
    return run;
  }
  async resumeRun(run, onUpdate, signal) { // a run started before this page loaded
    while (run.status === 'running') {
      await new Promise((r) => setTimeout(r, 1500));
      if (signal.aborted) { await this.req('POST', `api/runs/${run.id}/cancel`).catch(() => {}); }
      try { run = await this.req('GET', `api/runs/${run.id}`); onUpdate(run); } catch { /* keep polling */ }
    }
    return run;
  }
}

class ClaudeDbStore {
  label = 'Private claude.ai storage';
  async init() {
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    if (!db || !user) throw new Error('Storage is not available in this view. Open the preview while signed in to claude.ai.');
    const uid = await user.id();
    if (!uid) throw new Error('Could not identify your claude.ai account for private storage.');
    const embedded = document.getElementById('agent-sources');
    if (embedded) { const a = JSON.parse(embedded.textContent); this.sources = a.files; this.version = a.version; }
    this.sample = await window.claude.use('sample');
    this.db = db; this.user = user; this.uid = uid;
    this.isOwner = Boolean(await user.isOwner().catch(() => false));
    this.col = db.collection(`data/users/${uid}`);
    this.where = 'Your private area of this artifact\'s claude.ai database (data/users/<your id>). Nobody else who opens the link can read it, including editors. One record per company, project, analysis and plan.';
  }
  async listAll() {
    const snap = await this.col.get();
    const companies = [], projects = [];
    for (const d of snap.docs) {
      const v = structuredClone(d.data());
      if (v.kind === 'company') companies.push(v); else if (v.kind === 'project') projects.push(v);
    }
    return { companies, projects };
  }
  async saveCompany(c) { await this.col.doc(`c_${c.id}`).set(c); return c; }
  async saveProject(p) { await this.col.doc(`p_${p.id}`).set(p); return p; }
  async getProject(id) { const s = await this.col.doc(`p_${id}`).get(); if (!s.exists) throw new Error('Project not found'); return structuredClone(s.data()); }
  async deleteProject(id) {
    for (const r of await this.listRuns(id)) await this.col.doc(`r_${r.id}`).delete();
    for (const x of await this.listSources(id)) await this.col.doc(`s_${x.id}`).delete();
    await this.col.doc(`plan_${id}`).delete();
    await this.col.doc(`p_${id}`).delete();
  }
  async deleteCompany(id, projectIds) {
    for (const pid of projectIds) await this.deleteProject(pid);
    await this.col.doc(`c_${id}`).delete();
  }
  modelStatus() {
    if (!this.sources) return { ok: false, label: 'Agent files missing', help: 'This copy of the page was built without the agent\'s instruction files. Rebuild it with <code>npm run build:preview</code>.' };
    if (!this.sample) return { ok: false, label: 'Unavailable here', help: 'Claude access is not available in this view. Open the preview at claude.ai while signed in. It runs on your own Claude account; no API key is needed or stored.' };
    return { ok: true, label: 'Claude on your claude.ai account (asks permission on first run)' };
  }
  async getPlan(projectId) { const s = await this.col.doc(`plan_${projectId}`).get(); return s.exists ? structuredClone(s.data()) : null; }
  // Usage record: one per person at usage/<their id>. They write only their own;
  // only the artifact's owner can read the list. No content, only counts and dates.
  async trackUsage(patch = {}) {
    try {
      const ref = this.db.collection('usage').doc(this.uid);
      const snap = await ref.get(); const cur = snap.exists ? snap.data() : null; const now = nowIso();
      const next = { userId: this.uid, firstSeen: cur?.firstSeen || now, lastSeen: now,
        opens: (cur?.opens || 0) + (patch.open ? 1 : 0), runs: (cur?.runs || 0) + (patch.run ? 1 : 0),
        companies: patch.companies ?? cur?.companies ?? 0, projects: patch.projects ?? cur?.projects ?? 0 };
      await ref.set(next);
    } catch { /* view-only access or offline: usage is best-effort */ }
  }
  async listUsage() {
    const snap = await this.db.collection('usage').get();
    const rows = snap.docs.map((d) => structuredClone(d.data()));
    let profiles = {};
    try { profiles = await this.user.profiles(rows.map((r) => r.userId)); } catch { /* names unavailable */ }
    return rows.map((r) => ({ ...r, name: profiles[r.userId]?.name || '', guest: Boolean(profiles[r.userId]?.guest), avatarUrl: profiles[r.userId]?.avatarUrl || '' }));
  }
  async savePlan(plan) { await this.col.doc(`plan_${plan.id}`).set(plan); return plan; }
  async deletePlan(projectId) { await this.col.doc(`plan_${projectId}`).delete(); }
  async listSources(projectId) {
    const snap = await this.col.where('kind', '==', 'source').where('projectId', '==', projectId).get();
    return snap.docs.map((d) => structuredClone(d.data())).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async saveSource(src) { await this.col.doc(`s_${src.id}`).set(src); return src; }
  async deleteSource(id) { await this.col.doc(`s_${id}`).delete(); }
  async exportFile(filename, text) { // claude.ai: the viewer confirms the download
    const dl = await window.claude.use('downloads');
    if (!dl) throw Object.assign(new Error('Downloads are not available in this view. Use Copy Markdown instead.'), { code: 'unavailable' });
    try { await dl.save({ filename, data: text }); return 'saved'; }
    catch (e) {
      if (e?.code === 'declined') return 'declined';
      throw Object.assign(new Error(e?.code === 'rate_limited' ? 'A download prompt is already open. Finish it, then try again.' : 'The download could not be offered here. Use Copy Markdown instead.'), { code: e?.code });
    }
  }
  async listRuns(projectId) {
    const snap = await this.col.where('kind', '==', 'run').where('projectId', '==', projectId).get();
    return snap.docs.map((d) => structuredClone(d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async resumeRun(run) { // an in-page run cannot outlive its page
    if (Date.now() - Date.parse(run.createdAt) < 15 * 60 * 1000 && runsInPage.has(run.id)) return run;
    const r = { ...run, status: 'error', error: { code: 'interrupted', message: 'The page was closed or reloaded while this analysis was running. Run it again.' } };
    await this.col.doc(`r_${r.id}`).set(r); return r;
  }
  // Runs the same two-step agent as the server, from this page, through
  // claude.ai's sample capability (the viewer's own Claude account; no key).
  async startRun(project, company, priorRuns, onUpdate, signal) {
    const C = window.GTMAgentCore;
    const run = {
      kind: 'run', id: newId(), projectId: project.id, companyId: company.id, createdAt: nowIso(),
      status: 'running', stage: 'routing', backend: 'claude.ai', model: 'claude.ai (complex tier)',
      agent: { commit: this.version.commit, upstream: this.version.upstream },
      input: { projectName: project.name, context: project.context || {}, company: { name: company.name, offering: company.offering || '', notes: company.notes || '', website: company.website || '' } },
    };
    const sources = await this.listSources(project.id).catch(() => []);
    run.sent = C.sendManifest(company, project, priorRuns, sources);
    runsInPage.add(run.id);
    const ref = this.col.doc(`r_${run.id}`);
    const save = async (patch) => { Object.assign(run, patch); onUpdate(structuredClone(run)); await ref.set(run); };
    await save({});
    const t0 = Date.now();
    try {
      const ctxMd = C.contextMarkdown(company, project, sources);
      const priorMd = C.priorOutputsMarkdown(priorRuns);
      const routeText = C.routePrompt(this.sources, ctxMd, priorMd);
      const r1 = await this.sample.json(routeText, { modelTier: 'default', effort: 'medium', cache: false, signal });
      const route = C.validateRoute(r1, this.sources);
      const gen = C.generationPrompt(this.sources, route, ctxMd, priorMd, localDate());
      await save({ stage: 'generating', route, loaded: gen.loaded });
      const r2 = await this.sample.json(gen.prompt, { modelTier: 'complex', effort: 'high', cache: false, signal });
      const result = C.normalizeResult(r2, route, gen.loaded);
      await save({ status: 'done', stage: 'done', result, sentChars: { routing: routeText.length, generation: gen.prompt.length }, durationMs: Date.now() - t0, finishedAt: nowIso() });
    } catch (e) {
      const err = sampleError(e);
      await save({ status: err.code === 'cancelled' ? 'cancelled' : 'error', error: err, durationMs: Date.now() - t0, finishedAt: nowIso() }).catch(() => {});
    } finally { runsInPage.delete(run.id); }
    return run;
  }
}
const runsInPage = new Set();
const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function sampleError(e) {
  const code = e?.code || 'error';
  const M = {
    not_granted: 'You declined Claude access for this page. Allow it from the artifact\'s Permissions menu, then retry.',
    rate_limited: 'Your Claude usage limit or the page\'s rate limit was reached. Wait a few minutes, then retry.',
    sampling_disabled: 'Claude access from artifacts is turned off for your account or organization.',
    session_expired: 'Your claude.ai session expired. Reload the page, then retry.',
    prompt_too_large: 'The context is too large to send. Shorten the longest fields, then retry.',
    invalid_json: 'The agent\'s answer could not be read as structured data. Retry.',
    refused: 'Claude declined this request.',
    empty_completion: 'Claude returned an empty answer. Retry.',
    upstream_error: 'Claude had a temporary problem. Retry.',
    cancelled: 'Cancelled.',
  };
  return { code, message: M[code] || e?.message || String(e) };
}

/* ---------- State ---------- */
const S = {
  store: null, companies: [], projects: [],
  view: { kind: 'boot' }, // {kind:'empty'} | {kind:'company', id} | {kind:'project', id, step}
  draft: null,           // working copy of the open record
  dirty: false, saving: false, lastError: null,
  runs: [], selectedRunId: null, live: new Map(), // projectId -> {run, ctl}
  plan: null, planError: null, // the open project's plan (Screen 3)
  sources: [], sourceBusy: '', // the open project's files and notes
};
const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
const companyOf = (id) => S.companies.find((c) => c.id === id);
const projectOf = (id) => S.projects.find((p) => p.id === id);
const projectsIn = (cid) => S.projects.filter((p) => p.companyId === cid).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

/* ---------- Navigation with unsaved-changes guard ---------- */
async function go(view, { skipGuard = false } = {}) {
  if (!skipGuard && S.dirty) {
    const choice = await ask({
      title: 'Save changes first?',
      body: '<p>You have unsaved changes in this record.</p>',
      buttons: [{ v: 'cancel', label: 'Stay here', cls: 'ghost' }, { v: 'discard', label: 'Discard changes', cls: 'danger-ghost' }, { v: 'save', label: 'Save and continue', cls: 'primary' }],
    });
    if (choice === 'cancel' || choice == null) return false;
    if (choice === 'save' && !(await save())) return false;
  }
  S.view = view; S.dirty = false; S.lastError = null;
  if (view.kind === 'project') {
    try { S.draft = structuredClone(await S.store.getProject(view.id)); }
    catch { S.draft = structuredClone(projectOf(view.id)); }
    view.step = view.step || 'context';
    await loadRuns(view.id);
    S.plan = null; S.planError = null; S.sourceBusy = '';
    try { S.sources = await S.store.listSources(view.id); } catch { S.sources = []; }
    try { S.plan = await S.store.getPlan(view.id); } catch (e) { S.planError = e.message || String(e); }
    const tag = `project-${view.id}${view.step === 'context' ? '' : '-' + view.step}`;
    lsSet('gtm:last', tag);
    setHash(tag);
  } else if (view.kind === 'company') {
    S.draft = structuredClone(companyOf(view.id));
    lsSet('gtm:last', `company-${view.id}`);
    setHash(`company-${view.id}`);
  } else { S.draft = null; setHash(''); }
  closeSide();
  render();
  $('#main').focus({ preventScroll: true });
  window.scrollTo(0, 0);
  return true;
}
function setHash(h) {
  const want = h ? `#${h}` : '';
  if (location.hash !== want) history.replaceState(null, '', want || location.pathname + location.search);
}
function viewFromHash(h) {
  const m = /^#?(project|company)-([a-z0-9]{8,32})(?:-(recommendation|plan))?$/.exec(h || '');
  if (!m) return null;
  if (m[1] === 'project' && projectOf(m[2])) return { kind: 'project', id: m[2], step: m[3] || 'context' };
  if (m[1] === 'company' && companyOf(m[2])) return { kind: 'company', id: m[2] };
  return null;
}

/* ---------- Saving ---------- */
async function save() {
  if (S.view.kind === 'project' && S.view.step === 'plan') return savePlan();
  if (!S.draft || S.saving) return false;
  S.saving = true; S.lastError = null; renderSaveState();
  const rec = structuredClone(S.draft);
  rec.name = (rec.name || '').trim() || (rec.kind === 'company' ? 'Untitled company' : 'Untitled project');
  rec.updatedAt = nowIso();
  try {
    if (rec.kind === 'company') {
      await S.store.saveCompany(rec);
      S.companies = S.companies.filter((c) => c.id !== rec.id).concat(rec);
    } else {
      await S.store.saveProject(rec);
      S.projects = S.projects.filter((p) => p.id !== rec.id).concat(rec);
    }
    S.draft = rec; S.dirty = false; S.saving = false;
    render(); toast('Saved');
    return true;
  } catch (e) {
    S.saving = false; S.lastError = `Not saved: ${e.message || e}. Your edits are still on screen. Try again.`;
    renderSaveState();
    return false;
  }
}

async function createCompany(name, offering) {
  const c = { kind: 'company', id: newId(), name: name.trim() || 'Untitled company', offering: offering.trim(), website: '', notes: '', createdAt: nowIso(), updatedAt: nowIso() };
  await S.store.saveCompany(c);
  S.companies.push(c);
  S.store.trackUsage?.({ companies: S.companies.length, projects: S.projects.length });
  return c;
}
async function createProject(companyId, name) {
  const p = { kind: 'project', id: newId(), companyId, name: name.trim() || 'Untitled project', context: { stage: '' }, createdAt: nowIso(), updatedAt: nowIso() };
  await S.store.saveProject(p);
  S.projects.push(p);
  S.store.trackUsage?.({ companies: S.companies.length, projects: S.projects.length });
  return p;
}

/* ---------- Rendering ---------- */
function render() {
  renderTree(); renderCrumbs(); renderRoute();
  const v = S.view, main = $('#main');
  if (v.kind === 'empty') main.innerHTML = viewEmpty();
  else if (v.kind === 'company') main.innerHTML = viewCompany();
  else if (v.kind === 'usage') { main.innerHTML = viewUsage(); setTimeout(loadUsage); }
  else if (v.kind === 'project' && v.step === 'recommendation') main.innerHTML = viewRecommendation();
  else if (v.kind === 'project' && v.step === 'plan') main.innerHTML = viewPlan();
  else if (v.kind === 'project') main.innerHTML = viewProject();
  if (v.kind === 'project' && v.step === 'recommendation') {
    const live = S.live.get(v.id);
    $('#top-actions').innerHTML = live
      ? '<span class="save-state" role="status">Analysis running…</span><button class="btn primary" disabled>Running…</button>'
      : `<button class="btn primary" id="run-btn">${S.runs.length ? 'Rerun GTM analysis' : 'Run GTM analysis'}</button>`;
    $('#run-btn')?.addEventListener('click', runAnalysis);
  } else if (v.kind === 'project' && v.step === 'plan') {
    $('#top-actions').innerHTML = S.plan ? '<span class="save-state" id="save-state" role="status"></span><button class="btn primary" id="save-btn">Save plan</button>' : '';
    $('#save-btn')?.addEventListener('click', save);
  } else {
    $('#top-actions').innerHTML = S.draft ? '<span class="save-state" id="save-state" role="status"></span><button class="btn primary" id="save-btn">Save</button>' : '';
    $('#save-btn')?.addEventListener('click', save);
  }
  bindMain();
  renderSaveState();
}

function renderTree() {
  const tree = $('#tree');
  if (!S.companies.length) { tree.innerHTML = '<p class="tree-empty">No companies yet.</p>'; return; }
  const cur = S.view;
  tree.innerHTML = S.companies.slice().sort(byName).map((c) => {
    const pjs = projectsIn(c.id);
    const coCurrent = (cur.kind === 'company' && cur.id === c.id) || (cur.kind === 'project' && projectOf(cur.id)?.companyId === c.id);
    return `<div class="co">
      <button class="co-btn" data-go-company="${esc(c.id)}" aria-current="${coCurrent}">${esc(c.name)}<span class="co-count">${pjs.length} project${pjs.length === 1 ? '' : 's'}</span></button>
      <ul class="pj-list">
        ${pjs.map((p) => `<li><button class="pj-btn" data-go-project="${esc(p.id)}" ${cur.kind === 'project' && cur.id === p.id ? 'aria-current="page"' : ''}>${esc(p.name)}<span class="pj-meta">${p.context?.stage ? esc(p.context.stage) + ' · ' : ''}edited ${esc(fmtTime(p.updatedAt))}</span></button></li>`).join('')}
        <li><button class="add-pj" data-new-project="${esc(c.id)}">+ New project</button></li>
      </ul>
    </div>`;
  }).join('');
}

function renderCrumbs() {
  const v = S.view, el = $('#crumbs');
  if (v.kind === 'project') {
    const p = S.draft || projectOf(v.id), c = companyOf(p?.companyId);
    el.innerHTML = `<span class="c-co">${esc(c?.name)}</span><span class="c-sep">/</span><span class="c-pj">${esc(p?.name || 'Untitled project')}</span>`;
  } else if (v.kind === 'company') {
    el.innerHTML = `<span class="c-pj">${esc(S.draft?.name || companyOf(v.id)?.name)}</span><span class="c-none">· no project open</span>`;
  } else if (v.kind === 'usage') el.innerHTML = '<span class="c-pj">Usage</span><span class="c-none">· owner only</span>';
  else el.innerHTML = '<span class="c-none">No company open</span>';
}

const STEPS = [
  { key: 'context', label: 'Context' },
  { key: 'recommendation', label: 'Recommendation' },
  { key: 'plan', label: 'Plan & decisions' },
];
function renderRoute() {
  const v = S.view, el = $('#route');
  if (v.kind !== 'project') { el.innerHTML = ''; return; }
  el.innerHTML = STEPS.map((s, i) => `<li><button class="stn" data-step="${s.key}" ${s.soon ? 'disabled title="Built in the next screen"' : ''} ${v.step === s.key ? 'aria-current="step"' : ''}><span class="dot" aria-hidden="true"></span>${i + 1}.<span class="lbl"> ${s.label}</span>${s.soon ? ' <span class="soon">(next build)</span>' : ''}</button></li>`).join('');
}

function renderSaveState() {
  const el = $('#save-state'); const btn = $('#save-btn'); const err = $('#save-error');
  const onPlan = S.view.kind === 'project' && S.view.step === 'plan';
  if (btn) { btn.disabled = S.saving || !S.dirty; btn.textContent = S.saving ? 'Saving…' : onPlan ? 'Save plan' : 'Save'; }
  if (err) { err.hidden = !S.lastError; err.textContent = S.lastError || ''; }
  if (!el) return;
  if (S.saving) { el.className = 'save-state'; el.textContent = 'Saving…'; }
  else if (S.lastError) { el.className = 'save-state err'; el.textContent = 'Not saved'; }
  else if (S.dirty) { el.className = 'save-state dirty'; el.textContent = 'Unsaved changes'; }
  else if (onPlan && S.plan?.savedAt) { el.className = 'save-state ok'; el.textContent = `Saved ${fmtTime(S.plan.savedAt)}`; }
  else if (onPlan) { el.className = 'save-state dirty'; el.textContent = 'Not saved yet'; }
  else if (S.draft?.updatedAt) { el.className = 'save-state ok'; el.textContent = `Saved ${fmtTime(S.draft.updatedAt)}`; }
  else el.textContent = '';
}

function viewEmpty() {
  return `<section class="empty">
    <h1>Start with a company</h1>
    <p>Your workspace is empty. Add a company, then a project for each change you are taking to market. Each project keeps its own context, recommendations and plan.</p>
    <div class="route-art" aria-hidden="true"><i></i><span></span><i class="off"></i><span></span><i class="off"></i></div>
    <div class="route-labels" aria-hidden="true"><span>Context</span><span>Recommendation</span><span>Plan</span></div>
    <form id="first-company" autocomplete="off">
      <div class="field"><label for="fc-name">Company name</label><input type="text" id="fc-name" required maxlength="120" placeholder="e.g. Northwind Analytics"></div>
      <div class="field"><label for="fc-offering">What the company does <span class="opt">(optional)</span></label><textarea id="fc-offering" maxlength="4000" placeholder="One or two sentences"></textarea></div>
      <div class="actions"><button class="btn primary" type="submit">Create company</button></div>
    </form>
  </section>`;
}

function fieldHtml(f, value, prefix) {
  const id = `${prefix}-${f.key}`;
  const help = f.help ? `<p class="help" id="${id}-help">${esc(f.help)}</p>` : '';
  const desc = f.help ? ` aria-describedby="${id}-help"` : '';
  if (f.type === 'stage') {
    return `<div class="field"><label for="${id}">${esc(f.label)}</label>
      <select id="${id}" data-field="${f.key}">${STAGES.map((s) => `<option value="${esc(s)}" ${s === (value || '') ? 'selected' : ''}>${s ? esc(s) : 'Not set'}</option>`).join('')}</select></div>`;
  }
  const input = f.short
    ? `<input type="text" id="${id}" data-field="${f.key}" value="${esc(value)}" maxlength="500" placeholder="${esc(f.ph || '')}"${desc}>`
    : `<textarea id="${id}" data-field="${f.key}" maxlength="8000" placeholder="${esc(f.ph || '')}"${desc}>${esc(value)}</textarea>`;
  return `<div class="field"><label for="${id}">${esc(f.label)}</label>${help}${input}</div>`;
}

function viewCompany() {
  const c = S.draft; const pjs = projectsIn(c.id);
  return `<div class="wrap">
    <div class="page-head">
      <div><h1>${esc(c.name)}</h1><p class="lede">Company details are shared by all of its projects. Project details stay inside each project.</p></div>
      
    </div>
    <p class="banner err" id="save-error" role="alert" hidden></p>
    <div class="grid2"><div>
      <section class="section"><h2>Projects</h2>
        ${pjs.length ? '' : '<p class="hint">No projects yet. A project is one change you are taking to market: a launch, a new segment, a pricing change.</p>'}
        <div class="pj-cards">${pjs.map((p) => `<button class="pj-card" data-go-project="${esc(p.id)}"><strong>${esc(p.name)}</strong><span>${esc(p.context?.stage || 'Stage not set')} · edited ${esc(fmtTime(p.updatedAt))}</span></button>`).join('')}</div>
        <form id="new-project-form" class="actions" style="margin-top:16px" autocomplete="off">
          <label for="np-name" class="opt" style="width:100%">New project name</label>
          <input type="text" id="np-name" maxlength="120" placeholder="e.g. Q1 self-serve launch" style="flex:1 1 240px">
          <button class="btn ${pjs.length ? 'ghost' : 'primary'}" type="submit">Create project</button>
        </form>
      </section>
      <section class="section"><h2>Company details</h2>
        <div class="field"><label for="co-name">Company name</label><input type="text" id="co-name" data-field="name" value="${esc(c.name)}" maxlength="120"></div>
        ${COMPANY_FIELDS.map((f) => fieldHtml({ ...f, short: !f.area }, c[f.key], 'co')).join('')}
      </section>
      <div class="danger-zone"><p>Delete this company and its ${pjs.length} project${pjs.length === 1 ? '' : 's'}, including their saved context and results.</p><button class="btn danger-ghost" id="delete-company">Delete company</button></div>
    </div>
    <aside class="rail">${privacyCard()}</aside></div>
  </div>`;
}

function readiness(ctx) {
  const items = CORE.map((f) => ({ label: f.label, ok: Boolean((ctx[f.key] || '').trim()) }));
  return { items, n: items.filter((i) => i.ok).length };
}

function viewProject() {
  const p = S.draft; const ctx = p.context || {}; const c = companyOf(p.companyId);
  const r = readiness(ctx);
  const extra = MORE.concat(MORE_SHORT).filter((f) => (ctx[f.key] || '').trim()).length;
  return `<div class="wrap">
    <div class="page-head">
      <div><h1>Project context</h1><p class="lede">Capture what you know. Every field is optional; the agent will list what it still needs.</p></div>
      
    </div>
    <p class="banner err" id="save-error" role="alert" hidden></p>
    <div class="grid2"><form id="ctx-form" autocomplete="off" novalidate>
      <section class="section">
        <div class="field"><label for="pj-name">Project name</label><input type="text" id="pj-name" data-name value="${esc(p.name)}" maxlength="120"></div>
      </section>
      <section class="section"><h2>The decision</h2><p class="hint">The five things the agent uses first.</p>
        ${CORE.map((f) => fieldHtml(f, ctx[f.key], 'pj')).join('')}
      </section>
      <details class="more" ${extra ? 'open' : ''}><summary>More context <span class="opt">optional · ${extra} filled</span></summary>
        <div class="row2">${MORE_SHORT.map((f) => fieldHtml({ ...f, short: true }, ctx[f.key], 'pj')).join('')}</div>
        ${MORE.map((f) => fieldHtml(f, ctx[f.key], 'pj')).join('')}
      </details>
      ${sourcesSection()}
      <div class="danger-zone"><p>Delete this project and everything saved in it. Other projects are not affected.</p><button class="btn danger-ghost" type="button" id="delete-project">Delete project</button></div>
    </form>
    <aside class="rail">
      <div class="card" id="ready-card"><h3>Context checklist</h3>
        <p class="small"><strong>${r.n} of 5</strong> core inputs filled</p>
        <div class="meter" aria-hidden="true"><span style="width:${r.n * 20}%"></span></div>
        <ul class="ready">${r.items.map((i) => `<li class="${i.ok ? 'y' : 'n'}"><span class="mk" aria-hidden="true">${i.ok ? '✓' : ''}</span><span>${esc(i.label)}<span class="sr-only">${i.ok ? ' (filled)' : ' (empty)'}</span></span></li>`).join('')}</ul>
        <p class="small" style="margin-top:12px">Company context from <strong>${esc(c?.name)}</strong> is included. <button class="link-btn" type="button" data-go-company="${esc(c?.id)}">Edit company</button></p>
        <button class="btn ghost full" type="button" data-step-go="recommendation" style="margin-top:12px">Next: Recommendation →</button>
      </div>
      ${privacyCard()}
    </aside></div>
  </div>`;
}

function privacyCard() {
  return `<div class="card"><h3>Your data</h3>
    <dl class="kv"><dt>Stored</dt><dd>${esc(S.store.label)}</dd><dt>Sent to a model</dt><dd>Only when you press Run GTM analysis: this project's saved context, company details and earlier results.</dd>${S.store.trackUsage ? '<dt>Owner sees</dt><dd>That you opened the app, when, and your number of projects and analyses. Not their content.</dd>' : ''}</dl>
    <button class="link-btn" type="button" data-privacy>Details and deleting data</button></div>`;
}

/* ---------- Files and notes (project context) ----------
   Notes and uploaded files are stored per project as text only. Text files are
   read as-is; PDFs are read in the browser with pdf.js. The original file is
   not kept. Their text goes to the model only when you run an analysis. */
const SRC_ACCEPT = '.txt,.md,.markdown,.csv,.tsv,.json,.pdf';
const SRC_MAX_BYTES = 15 * 1024 * 1024;
const SRC_MAX_CHARS = 200000;
const fmtChars = (n) => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k characters` : `${n} characters`;
function sourcesSection() {
  const C = window.GTMAgentCore; const plan = C.sourcesForPrompt(S.sources);
  const sent = plan.reduce((a, x) => a + (x.sentChars || 0), 0);
  const byId = Object.fromEntries(plan.map((x) => [x.id, x]));
  return `<section class="section" id="sources"><h2>Files and notes</h2>
    <p class="hint">Add notes or upload files (.txt, .md, .csv, .json, PDF). The agent reads their text when you run the analysis. Only the text is kept, not the original file. Saved as soon as you add them.</p>
    ${S.sources.length ? `<ul class="src-list">${S.sources.map((x) => { const p = byId[x.id] || {}; return `<li class="src">
      <div class="src-top"><span class="pill ${x.type === 'note' ? 'note' : 'file'}">${x.type === 'note' ? 'Note' : esc((x.ext || 'file').toUpperCase())}</span>
        <strong class="src-name">${esc(x.name)}</strong>
        <button class="icon-btn" type="button" data-src-del="${esc(x.id)}" aria-label="Remove ${esc(x.name)}">Remove</button></div>
      <p class="small">${fmtChars(x.text.length)}${x.pages ? ` · ${x.pages} page${x.pages === 1 ? '' : 's'}` : ''}${x.truncatedAtImport ? ' · long file, first 200k characters kept' : ''} · added ${esc(fmtTime(x.createdAt))}${p.sentChars === 0 ? ' · <strong>over the size limit, not sent</strong>' : p.cut ? ` · first ${fmtChars(p.sentChars)} sent` : ''}</p>
      <details class="more"><summary class="small">View text</summary><pre class="src-text">${esc(x.text.slice(0, 4000))}${x.text.length > 4000 ? '\n…' : ''}</pre></details>
    </li>`; }).join('')}</ul>
    <p class="small">${fmtChars(sent)} of ${fmtChars(C.SOURCE_BUDGET.total)} will be sent with the next analysis${plan.some((x) => x.cut) ? '. Notes go first; long files are cut' : ''}.</p>` : ''}
    <div class="src-add">
      <div class="field"><label for="note-title">New note</label><input type="text" id="note-title" placeholder="Title, e.g. Call with Product, Dec 3" maxlength="120"></div>
      <div class="field"><label for="note-text" class="sr-only">Note text</label><textarea id="note-text" rows="4" placeholder="Anything the agent should know: meeting notes, quotes, numbers, decisions."></textarea></div>
      <div class="actions" style="margin-top:10px">
        <button class="btn ghost" type="button" data-note-add>Add note</button>
        <label class="btn ghost file-btn">Upload files<input type="file" id="src-file" multiple accept="${SRC_ACCEPT}"></label>
        <span class="small" id="src-status" role="status" aria-live="polite">${esc(S.sourceBusy)}</span>
      </div>
    </div></section>`;
}
let pdfjsPromise = null;
function loadPdfjs() { // pdf.js runs on this page (no worker thread, no network for the PDF itself)
  if (window.pdfjsLib && globalThis.pdfjsWorker) return Promise.resolve(window.pdfjsLib);
  pdfjsPromise ||= (async () => {
    const add = (attrs) => new Promise((res, rej) => { const el = document.createElement('script'); Object.assign(el, attrs); el.onload = res; el.onerror = () => rej(new Error('PDF reader could not load')); document.head.append(el); if (attrs.text) res(); });
    const embedded = [document.getElementById('pdfjs-worker'), document.getElementById('pdfjs-lib')];
    if (embedded[0] && embedded[1]) { for (const e of embedded) await add({ text: e.textContent }); }
    else { await add({ src: 'vendor/pdf.worker.min.js' }); await add({ src: 'vendor/pdf.min.js' }); }
    if (!window.pdfjsLib || !globalThis.pdfjsWorker) throw new Error('PDF reader could not start in this view');
    return window.pdfjsLib;
  })().catch((e) => { pdfjsPromise = null; throw e; });
  return pdfjsPromise;
}
async function pdfText(file, onPage) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const parts = []; let total = 0;
  try {
    for (let i = 1; i <= doc.numPages && total < SRC_MAX_CHARS; i++) {
      onPage?.(i, doc.numPages);
      const tc = await (await doc.getPage(i)).getTextContent();
      const t = tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (t) { parts.push(`[Page ${i}]\n${t}`); total += t.length; }
    }
  } finally { doc.destroy(); }
  return { text: parts.join('\n\n'), pages: doc.numPages };
}
async function addFiles(files) {
  const pid = S.view.id; const p = projectOf(pid) || S.draft;
  const setBusy = (m) => { S.sourceBusy = m; const el = $('#src-status'); if (el) el.textContent = m; };
  let added = 0; const problems = [];
  for (const file of files) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    try {
      if (!SRC_ACCEPT.split(',').includes('.' + ext)) throw new Error('this file type is not supported yet. Paste its text into a note.');
      if (file.size > SRC_MAX_BYTES) throw new Error('larger than 15 MB.');
      setBusy(`Reading ${file.name}…`);
      let text, pages;
      if (ext === 'pdf') ({ text, pages } = await pdfText(file, (i, n) => setBusy(`Reading ${file.name}: page ${i} of ${n}…`)));
      else text = (await file.text()).replace(/\r\n?/g, '\n');
      text = text.replace(/\u0000/g, '').trim();
      if (!text) throw new Error(ext === 'pdf' ? 'no readable text (it may be a scanned image). Paste the key points into a note.' : 'the file is empty.');
      const src = { kind: 'source', id: newId(), projectId: pid, companyId: p.companyId, type: 'file', name: file.name.slice(0, 160), ext, size: file.size, pages: pages || null,
        text: text.slice(0, SRC_MAX_CHARS), truncatedAtImport: text.length > SRC_MAX_CHARS, createdAt: nowIso() };
      await S.store.saveSource(src);
      if (S.view.id === pid) S.sources.push(src);
      added++;
    } catch (e) { problems.push(`${file.name}: ${e.message || e}`); }
  }
  S.sourceBusy = '';
  if (S.view.kind === 'project' && S.view.id === pid) rerenderSources();
  if (problems.length) await ask({ title: problems.length === files.length ? 'Could not add the file' : 'Some files were not added', body: `<ul>${problems.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`, buttons: [{ v: 'ok', label: 'OK', cls: 'primary' }] });
  else if (added) toast(`${added} file${added === 1 ? '' : 's'} added`);
}
function rerenderSources() { // refresh only this section so unsaved context edits stay
  const el = $('#sources'); if (!el) return;
  const t = document.createElement('div'); t.innerHTML = sourcesSection(); el.replaceWith(t.firstElementChild);
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'src-file' && e.target.files?.length) { const fl = [...e.target.files]; e.target.value = ''; addFiles(fl); }
});
document.addEventListener('submit', (e) => { if (e.target.id === 'ctx-form') e.preventDefault(); });
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-note-add],[data-src-del]');
  if (!t || S.view.kind !== 'project') return;
  const pid = S.view.id; const p = projectOf(pid) || S.draft;
  if (t.hasAttribute('data-note-add')) {
    const title = $('#note-title').value.trim(); const text = $('#note-text').value.trim();
    if (!text) { $('#note-text').focus(); toast('Write the note first'); return; }
    const src = { kind: 'source', id: newId(), projectId: pid, companyId: p.companyId, type: 'note', name: title || `Note, ${fmtTime(nowIso())}`, text: text.slice(0, SRC_MAX_CHARS), createdAt: nowIso() };
    t.disabled = true;
    try { await S.store.saveSource(src); S.sources.push(src); rerenderSources(); toast('Note added'); $('[data-note-add]')?.focus(); }
    catch (err) { t.disabled = false; toast(`Could not add the note: ${err.message}`); }
  } else {
    const x = S.sources.find((y) => y.id === t.dataset.srcDel); if (!x) return;
    const v = await ask({ title: `Remove “${x.name}”?`, body: '<p>Its text is deleted from this project. Earlier analyses keep what they already used.</p>', buttons: [{ v: 'no', label: 'Cancel', cls: 'ghost' }, { v: 'yes', label: 'Remove', cls: 'danger' }] });
    if (v !== 'yes') return;
    try { await S.store.deleteSource(x.id); S.sources = S.sources.filter((y) => y.id !== x.id); rerenderSources(); toast('Removed'); }
    catch (err) { toast(`Could not remove: ${err.message}`); }
  }
});

/* ---------- Screen 2: Recommendation ---------- */
const FIELD_LABELS = Object.fromEntries([...CORE, ...MORE, ...MORE_SHORT].map((f) => [f.key, f.label.replace(/\?$/, '')]));
const ctxVal = (v) => (typeof v === 'string' ? v.trim() : '');

async function loadRuns(projectId) {
  try { S.runs = await S.store.listRuns(projectId); } catch { S.runs = []; }
  for (const r of S.runs) {
    if (r.status === 'running' && !S.live.has(projectId)) {
      const ctl = new AbortController();
      S.live.set(projectId, { run: r, ctl });
      S.store.resumeRun(r, (u) => onRunUpdate(projectId, u), ctl.signal).then((fin) => onRunUpdate(projectId, fin, true));
    }
  }
  S.selectedRunId = S.runs.find((r) => r.status === 'done')?.id || S.runs[0]?.id || null;
}

function onRunUpdate(projectId, run, finished = false) {
  const live = S.live.get(projectId);
  if (finished || run.status !== 'running') S.live.delete(projectId); else if (live) live.run = run;
  const i = S.runs.findIndex((r) => r.id === run.id);
  if (S.view.kind === 'project' && S.view.id === projectId) {
    if (i >= 0) S.runs[i] = run; else S.runs.unshift(run);
    if (run.status !== 'running') { S.selectedRunId = run.id; if (finished) toast(run.status === 'done' ? 'Analysis ready' : run.status === 'cancelled' ? 'Analysis cancelled' : 'Analysis failed'); }
    if (S.view.step === 'recommendation') { const y = window.scrollY; render(); window.scrollTo(0, y); }
  }
}

async function runAnalysis() {
  const pid = S.view.id;
  if (S.live.has(pid)) return;
  const ms = S.store.modelStatus();
  if (!ms.ok) { render(); $('#model-help')?.scrollIntoView({ block: 'center' }); return; }
  const project = projectOf(pid), company = companyOf(project.companyId);
  const ctl = new AbortController();
  S.live.set(pid, { run: { status: 'running', stage: 'starting', createdAt: nowIso() }, ctl });
  render();
  S.store.trackUsage?.({ run: true });
  try {
    const prior = S.runs.filter((r) => r.status === 'done');
    const fin = await S.store.startRun(project, company, prior, (u) => onRunUpdate(pid, u), ctl.signal);
    onRunUpdate(pid, fin, true);
  } catch (e) {
    S.live.delete(pid);
    S.runError = { projectId: pid, message: e.message || String(e) };
    if (S.view.id === pid) render();
  }
}

function changedSince(run) {
  const p = projectOf(run.projectId), c = companyOf(run.companyId);
  if (!p) return [];
  const now = p.context || {}, then = run.input?.context || {};
  const keys = [...new Set([...Object.keys(now), ...Object.keys(then)])].filter((k) => ctxVal(now[k]) !== ctxVal(then[k]));
  const out = keys.map((k) => FIELD_LABELS[k] || k);
  for (const k of ['offering', 'notes', 'website']) if (ctxVal(c?.[k]) !== ctxVal(run.input?.company?.[k])) out.push(`Company ${k === 'offering' ? 'description' : k}`);
  if ((p.name || '') !== (run.input?.projectName || '')) out.push('Project name');
  return out;
}

/* Minimal, escape-first Markdown renderer for agent output. */
function md(text, shift = 2) {
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let html = '', list = null, para = [], i = 0;
  const flushP = () => { if (para.length) { html += `<p>${inline(para.join(' '))}</p>`; para = []; } };
  const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { flushP(); flushL(); const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; html += `<pre class="scroll"><code>${esc(buf.join('\n'))}</code></pre>`; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flushP(); flushL(); const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      html += `<div class="scroll"><table class="md-table"><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { flushP(); flushL(); const lv = Math.min(6, h[1].length + shift); html += `<h${lv}>${inline(h[2])}</h${lv}>`; i++; continue; }
    const li = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(l);
    if (li) { flushP(); const want = li[1] ? 'ol' : 'ul'; if (list !== want) { flushL(); html += `<${want}>`; list = want; } html += `<li>${inline(li[2])}</li>`; i++; continue; }
    if (/^\s*>\s?/.test(l)) { flushP(); flushL(); html += `<blockquote>${inline(l.replace(/^\s*>\s?/, ''))}</blockquote>`; i++; continue; }
    if (!l.trim()) { flushP(); flushL(); i++; continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { flushP(); flushL(); html += '<hr>'; i++; continue; }
    flushL(); para.push(l.trim()); i++;
  }
  flushP(); flushL();
  return html;
}

const stageLabel = { starting: 'Starting', routing: 'Selecting workflow and references', generating: 'Writing the recommendation', done: 'Done' };
function viewRecommendation() {
  const pid = S.view.id; const p = projectOf(pid) || S.draft; const c = companyOf(p.companyId);
  const live = S.live.get(pid);
  const ms = S.store.modelStatus();
  const run = S.runs.find((r) => r.id === S.selectedRunId);
  const latestDone = S.runs.find((r) => r.status === 'done');
  const r = readiness(p.context || {});
  let body = '';
  if (live) body = progressCard(live.run);
  else if (run?.status === 'done') body = resultView(run);
  else if (run && (run.status === 'error' || run.status === 'cancelled')) body = errorCard(run.error?.message || 'The analysis did not finish.', run.status === 'cancelled');
  else body = emptyRec(r);
  const runErr = S.runError?.projectId === pid ? S.runError.message : '';
  const changed = run?.status === 'done' && !live ? changedSince(run) : [];
  return `<div class="wrap">
    <div class="page-head"><div><h1>Recommendation</h1><p class="lede">The agent reads this project's saved context and earlier results, selects a workflow and references from the GTM Strategist library, and drafts your next step.</p></div></div>
    ${!ms.ok ? `<div class="banner warn" id="model-help" role="alert"><strong>Model access needed.</strong> ${ms.help}</div>` : ''}
    ${runErr ? `<div class="banner err" role="alert">Could not start the analysis: ${esc(runErr)}</div>` : ''}
    ${changed.length ? `<div class="banner warn">Context changed since this analysis: ${esc(changed.join(', '))}. Rerun to update it. This result stays in the history.</div>` : ''}
    ${run && latestDone && run.id !== latestDone.id && run.status === 'done' ? '<div class="banner info">You are viewing an earlier analysis.</div>' : ''}
    <div class="grid2"><div class="rec-main">${body}</div>
    <aside class="rail">
      <div class="card"><h3>Analyses</h3>${S.runs.length ? `<ol class="runs">${S.runs.map((x, i) => `<li><button class="run-item" data-run="${esc(x.id)}" ${x.id === S.selectedRunId && !live ? 'aria-current="true"' : ''}>
        <span class="run-top"><span class="pill ${x.status}">${x.status === 'done' ? (i === S.runs.findIndex((y) => y.status === 'done') ? 'Latest' : 'Earlier') : esc(x.status)}</span><span class="run-time">${esc(fmtTime(x.createdAt))}</span></span>
        <span class="run-head">${esc(x.result?.headline || (x.status === 'running' ? stageLabel[x.stage] || 'Running' : x.error?.message || ''))}</span>
        ${x.route ? `<span class="run-meta">Phase ${x.route.phase} · Task ${esc(x.route.tasks.join(', '))}</span>` : ''}</button></li>`).join('')}</ol>` : '<p class="small">No analyses yet.</p>'}</div>
      <div class="card"><h3>What a run sends</h3>
        <ul class="plain small">
          <li>This project's saved context (${r.n} of 5 main fields, plus any extra context)</li>
          <li>${esc(c?.name)} company details</li>
          <li>Up to 3 earlier results from this project</li>
          <li>${S.sources.length ? `${S.sources.length} file${S.sources.length === 1 ? '' : 's'} and note${S.sources.length === 1 ? '' : 's'} (text only)` : 'No files or notes added'}</li>
          <li>The agent's instructions: SKILL.md, FRAMEWORK.md, LIBRARY.md, then the selected workflow and reference sections</li>
        </ul>
        <p class="small" style="margin-top:8px"><strong>Model:</strong> ${esc(ms.label)}</p>
        <p class="small">Unsaved edits on the Context step are not sent.</p>
        <button class="link-btn" type="button" data-step-go="context">Edit context</button></div>
    </aside></div></div>`;
}

function emptyRec(r) {
  return `<section class="card big"><h2>No analysis yet</h2>
    <p class="muted" style="margin-top:8px">Press <strong>Run GTM analysis</strong>. The agent will pick the workflow task that moves your decision forward and draft it. Missing inputs are listed as questions, not invented.</p>
    <p class="small" style="margin-top:12px"><strong>${r.n} of 5</strong> main context fields filled. ${r.n < 3 ? 'You can run now, but more context gives a more specific recommendation.' : ''}</p>
    <div class="actions" style="margin-top:16px"><button class="btn primary" data-run-now>Run GTM analysis</button><button class="btn ghost" data-step-go="context">Review context</button></div></section>`;
}

function progressCard(run) {
  const st = run.stage || 'starting';
  const steps = [['routing', 'Read context, select workflow and references'], ['generating', 'Write recommendation and draft deliverable']];
  const idx = steps.findIndex((x) => x[0] === st);
  return `<section class="card big progress" aria-live="polite" aria-busy="true"><h2>Running analysis</h2>
    <ol class="steps">${steps.map(([k, label], i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}"><span class="mk" aria-hidden="true">${i < idx ? '✓' : ''}</span>${esc(label)}${i === idx ? ' <span class="spinner" aria-hidden="true"></span>' : ''}</li>`).join('')}</ol>
    ${run.route ? `<p class="small" style="margin-top:12px">Selected: <strong>Phase ${run.route.phase} ${esc(run.route.phase_name)}</strong>, Task ${esc(run.route.tasks.join(', '))}${run.route.references.length ? ` · ${esc(run.route.references.map((x) => x.file).join(', '))}` : ''}</p>` : ''}
    <p class="small" style="margin-top:8px">Elapsed <span id="elapsed" data-since="${esc(run.createdAt)}">0s</span>. A run usually takes 1–3 minutes. You can switch projects; it keeps going.</p>
    <div class="actions" style="margin-top:14px"><button class="btn ghost" data-cancel-run>Cancel</button></div></section>`;
}

function errorCard(msg, cancelled) {
  return `<section class="card big ${cancelled ? '' : 'err-card'}" role="alert"><h2>${cancelled ? 'Analysis cancelled' : 'The analysis did not finish'}</h2>
    <p style="margin-top:8px">${esc(msg)}</p>
    <p class="small" style="margin-top:8px">No result was produced. The attempt stays in the history; earlier results are unchanged.</p>
    <div class="actions" style="margin-top:14px"><button class="btn primary" data-run-now>Retry analysis</button><button class="btn ghost" data-step-go="context">Review context</button></div></section>`;
}

function resultView(run) {
  const x = run.result; const w = x.workflow_used;
  const loaded = run.loaded || [];
  const li = (a) => a.length ? `<ul>${a.map((v) => `<li>${esc(v)}</li>`).join('')}</ul>` : '<p class="small">None listed.</p>';
  return `<section class="hero-rec"><p class="eyebrow-plain">Recommended next step</p><h2 class="rec-head">${esc(x.headline)}</h2><div class="prose">${md(x.recommendation)}</div>
    ${x.next_validation_action?.action ? `<div class="nva"><strong>Next validation action:</strong> ${esc(x.next_validation_action.action)}${x.next_validation_action.success_measure ? `<br><span class="small">Success measure: ${esc(x.next_validation_action.success_measure)}</span>` : ''}</div>` : ''}</section>

  <section class="rec-sec"><h3>Why the agent chose this</h3>${li(x.why)}
    ${x.alternatives.length ? `<h4>Alternatives it considered</h4><ul>${x.alternatives.map((a) => `<li><strong>${esc(a.option)}</strong>: ${esc(a.why_not_now)}</li>`).join('')}</ul>` : ''}
    ${run.route?.rationale ? `<h4>Routing rationale</h4><p>${esc(run.route.rationale)}</p>` : ''}</section>

  <section class="rec-sec"><h3>Workflow and references used</h3>
    <dl class="kv wide"><dt>Mode</dt><dd>${esc((w.mode || '').replace(/_/g, ' '))}</dd>
    <dt>Workflow</dt><dd>Phase ${w.phase}: ${esc(w.phase_name)} <span class="small">(${esc(w.slug || '')})</span></dd>
    <dt>Task${w.tasks.length > 1 ? 's' : ''}</dt><dd>${w.tasks.map((t) => `Task ${t.number}${t.name ? `: ${esc(t.name)}` : ''}${t.output_file ? ` → <code>${esc(t.output_file)}</code>` : ''}`).join('<br>')}</dd></dl>
    ${x.references_used.length ? `<h4>References</h4><ul>${x.references_used.map((r) => `<li><strong>${esc(r.file)}</strong>${r.section ? ` · ${esc(r.section)}` : ''}${r.loaded ? '' : ' <span class="pill warn">not in loaded set</span>'}<br><span class="small">${esc(r.how_used)}</span></li>`).join('')}</ul>` : '<p class="small">No supporting references were needed.</p>'}
    <details class="more"><summary>Instructions loaded for this run (${loaded.length})</summary><ul class="small">${loaded.map((l) => `<li><code>${esc(l.file)}</code> · ${esc(l.section)}</li>`).join('')}</ul></details></section>

  <section class="rec-sec confirm"><h3>Still needs your confirmation</h3>
    ${x.to_confirm.length ? `<ul class="qs">${x.to_confirm.map((q) => `<li>${q.blocking ? '<span class="pill err">Blocking</span> ' : ''}<strong>${esc(q.question)}</strong><br><span class="small">${esc(q.why_it_matters)}</span></li>`).join('')}</ul>` : '<p class="small">Nothing listed.</p>'}
    ${x.approvals_required.length ? `<h4>Approvals required before any external action</h4>${li(x.approvals_required)}` : ''}</section>

  <section class="rec-sec two"><div><h3>Confirmed facts used</h3>${li(x.confirmed_facts)}</div><div><h3>Assumptions</h3>${li(x.assumptions)}</div></section>
  ${x.risks.length ? `<section class="rec-sec"><h3>Risks</h3>${li(x.risks)}</section>` : ''}

  <section class="rec-sec"><h3>Draft deliverable: ${esc(x.deliverable.title || 'Draft')}</h3><p class="small">Suggested filename <code>${esc(x.deliverable.filename)}</code> · Draft, not approved</p>
    <details class="more deliverable"><summary>Show draft</summary><div class="prose">${md(x.deliverable.markdown)}</div></details></section>

  <section class="rec-sec next-plan"><h3>Turn this into a plan</h3><p class="small">${x.proposed_actions.length} proposed action${x.proposed_actions.length === 1 ? '' : 's'}. On the next step you edit owners, dates and success measures, then approve. Nothing is sent or published.</p>
    <button class="btn ghost" type="button" data-step-go="plan">Next: Plan &amp; decisions →</button></section>

  <details class="more run-details"><summary>Run details</summary><dl class="kv wide">
    <dt>Run</dt><dd>${esc(fmtTime(run.createdAt))} · ${Math.round((run.durationMs || 0) / 1000)}s</dd>
    <dt>Model</dt><dd>${esc(run.model)}${run.servedBy ? ` (served by ${esc([...new Set(run.servedBy)].join(', '))})` : ''}</dd>
    ${run.usage ? `<dt>Tokens</dt><dd>${run.usage.input_tokens} in · ${run.usage.output_tokens} out</dd>` : ''}
    <dt>Agent version</dt><dd><code>${esc((run.agent?.commit || '').slice(0, 7))}</code> of ${esc(run.agent?.upstream || '')}</dd>
    <dt>Context sent</dt><dd>${esc((run.sent?.projectFields || []).map((k) => FIELD_LABELS[k] || k).join(', ') || 'none')}; company: ${esc((run.sent?.companyFields || []).join(', ') || 'name only')}</dd>
    <dt>Files and notes sent</dt><dd>${run.sent?.sources?.length ? esc(run.sent.sources.filter((x) => x.sentChars).map((x) => x.name + (x.cut ? ' (cut)' : '')).join(', ') || 'none') : 'none'}</dd>
    <dt>Prior results sent</dt><dd>${run.sent?.priorRunIds?.length || 0}</dd>
    ${run.sentChars ? `<dt>Prompt size</dt><dd>${run.sentChars.routing.toLocaleString()} + ${run.sentChars.generation.toLocaleString()} characters</dd>` : ''}
  </dl></details>`;
}

/* ---------- PDF export (self-contained, no external libraries) ----------
   Lays out the report Markdown as an A4 PDF using the standard Helvetica fonts.
   Text is written as WinAnsi hex strings, so the whole file is plain ASCII. */
const HELV = (() => { // Helvetica advance widths for ASCII 32..126 (1/1000 em)
  const w = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const m = new Map(); w.forEach((v, i) => m.set(32 + i, v)); return m;
})();
const WINANSI = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };
const PDF_SUBST = { '→': '->', '←': '<-', '✓': 'v', '≥': '>=', '≤': '<=', '×': 'x', ' ': ' ' };
function pdfCodes(s) { // string -> WinAnsi byte codes
  const out = [];
  for (const ch of String(s).normalize('NFC')) {
    if (PDF_SUBST[ch] && PDF_SUBST[ch] !== ch) { for (const c of PDF_SUBST[ch]) out.push(c.charCodeAt(0)); continue; }
    const cp = ch.codePointAt(0);
    if (cp >= 32 && cp <= 126) out.push(cp);
    else if (cp >= 160 && cp <= 255) out.push(cp);
    else if (WINANSI[ch]) out.push(WINANSI[ch]);
    else if (cp === 9) out.push(32);
    else out.push(63); // '?'
  }
  return out;
}
const pdfWidth = (s, size, bold) => pdfCodes(s).reduce((a, c) => a + (HELV.get(c) || 556), 0) * size / 1000 * (bold ? 1.07 : 1);
const pdfHex = (s) => '<' + pdfCodes(s).map((c) => c.toString(16).padStart(2, '0')).join('') + '>';
function pdfWrap(text, size, bold, maxW) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryL = line ? line + ' ' + word : word;
      if (pdfWidth(tryL, size, bold) <= maxW) { line = tryL; continue; }
      if (line) lines.push(line);
      if (pdfWidth(word, size, bold) <= maxW) { line = word; continue; }
      let part = ''; // break a very long word
      for (const ch of word) { if (pdfWidth(part + ch, size, bold) > maxW) { lines.push(part); part = ch; } else part += ch; }
      line = part;
    }
    lines.push(line);
  }
  return lines;
}
const mdPlain = (t) => String(t).replace(/\\\|/g, '|').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');

function markdownToPdf(markdown, { title = '', footer = '' } = {}) {
  const W = 595.28, H = 841.89, ML = 50, MR = 50, MT = 56, MB = 56, CW = W - ML - MR;
  const pages = []; let ops = [], y = H - MT;
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = H - MT; };
  const need = (h) => { if (y - h < MB) newPage(); };
  const text = (s, x, yy, size, bold, gray = 0) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${x.toFixed(2)} ${yy.toFixed(2)} Td ${pdfHex(s)} Tj ET`);
  const rule = (x1, x2, yy, gray = 0.75, wdt = 0.6) => ops.push(`${gray} G ${wdt} w ${x1.toFixed(2)} ${yy.toFixed(2)} m ${x2.toFixed(2)} ${yy.toFixed(2)} l S`);
  const para = (s, { size = 10, bold = false, indent = 0, gray = 0, gap = 4, bullet = '' } = {}) => {
    const lh = size * 1.38; const lines = pdfWrap(mdPlain(s), size, bold, CW - indent);
    lines.forEach((l, i) => {
      need(lh); y -= lh;
      if (i === 0 && bullet) text(bullet, ML + indent - 11, y + 2, size, false, gray);
      text(l, ML + indent, y + 2, size, bold, gray);
    });
    y -= gap;
  };
  const table = (rows) => {
    const cells = (r) => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => mdPlain(c.trim()));
    const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map(cells);
    if (!body.length) return;
    const n = Math.max(...body.map((r) => r.length)); const size = n > 5 ? 7.5 : 8.5; const lh = size * 1.3; const pad = 3;
    // column widths: proportional to content length, with a floor
    const weight = Array.from({ length: n }, (_, i) => Math.max(...body.map((r) => Math.min(60, (r[i] || '').length)), 3));
    const minW = Array.from({ length: n }, (_, i) => Math.min(CW / n, Math.max(24, ...body.map((r, k) => Math.max(0, ...(r[i] || '').split(/\s+/).map((wd) => pdfWidth(wd, size, k === 0)))))) + pad * 2 + 1);
    const tot = weight.reduce((a, b) => a + b, 0); let cw = weight.map((v, i) => Math.max(minW[i], CW * v / tot));
    const over = cw.reduce((a, b) => a + b, 0) - CW; const slack = cw.reduce((a, v, i) => a + (v - minW[i]), 0);
    if (over > 0 && slack > 0) cw = cw.map((v, i) => v - over * (v - minW[i]) / slack); // shrink only the wide columns
    else { const sc = CW / cw.reduce((a, b) => a + b, 0); cw = cw.map((v) => v * sc); }
    const drawRow = (r, bold) => {
      const wrapped = cw.map((w, i) => pdfWrap(r[i] || '', size, bold, w - pad * 2));
      const h = Math.max(...wrapped.map((l) => l.length)) * lh + pad * 2;
      if (y - h < MB) { newPage(); if (!bold) drawRow(body[0], true); }
      let x = ML; const top = y;
      if (bold) ops.push(`0.94 g ${ML.toFixed(2)} ${(top - h).toFixed(2)} ${CW.toFixed(2)} ${h.toFixed(2)} re f`);
      wrapped.forEach((ls, i) => { ls.forEach((l, k) => text(l, x + pad, top - pad - (k + 1) * lh + 2, size, bold)); x += cw[i]; });
      ops.push(`0.7 G 0.5 w ${ML.toFixed(2)} ${(top - h).toFixed(2)} ${CW.toFixed(2)} ${h.toFixed(2)} re S`);
      x = ML; for (let i = 0; i < n - 1; i++) { x += cw[i]; ops.push(`${x.toFixed(2)} ${top.toFixed(2)} m ${x.toFixed(2)} ${(top - h).toFixed(2)} l S`); }
      y = top - h;
    };
    body.forEach((r, i) => drawRow(r, i === 0));
    y -= 8;
  };
  const lines = String(markdown).replace(/\r/g, '').split('\n'); let buf = [];
  const flush = () => { if (buf.length) { para(buf.join(' '), { gap: 6 }); buf = []; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) { flush(); i++; while (i < lines.length && !/^```/.test(lines[i])) { para(lines[i] || ' ', { size: 8.5, gap: 0 }); i++; } y -= 4; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { flush(); const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); i--; table(rows); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) {
      flush(); const lv = h[1].length; const size = [18, 14, 12, 10.5, 10, 10][lv - 1];
      y -= lv <= 2 ? 10 : 6; need(size * 3);
      para(h[2], { size, bold: true, gap: lv <= 2 ? 2 : 3 });
      if (lv <= 2) { rule(ML, W - MR, y + 1); y -= 6; }
      continue;
    }
    const li = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(l);
    if (li) { flush(); const ind = 14 + Math.min(2, Math.floor(li[1].length / 2)) * 12; para(li[4], { indent: ind, bullet: li[3] ? li[3] + '.' : '•', gap: 2 }); continue; }
    if (/^\s*>\s?/.test(l)) { flush(); para(l.replace(/^\s*>\s?/, ''), { indent: 10, gray: 0.35, size: 9.5 }); continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { flush(); need(10); y -= 5; rule(ML, W - MR, y); y -= 5; continue; }
    if (!l.trim()) { flush(); continue; }
    buf.push(l.trim());
  }
  flush(); newPage();
  // footers, then serialize
  const N = pages.length;
  pages.forEach((p, i) => {
    p.push(`0.8 G 0.5 w ${ML} ${MB - 18} m ${W - MR} ${MB - 18} l S`);
    if (footer) p.push(`BT /F1 8 Tf 0.45 g ${ML} ${MB - 30} Td ${pdfHex(footer)} Tj ET`);
    const pn = `Page ${i + 1} of ${N}`;
    p.push(`BT /F1 8 Tf 0.45 g ${(W - MR - pdfWidth(pn, 8)).toFixed(2)} ${MB - 30} Td ${pdfHex(pn)} Tj ET`);
  });
  return pdfDocument(pages, title, W, H);
}
function pdfDocument(pages, title, W = 595.28, H = 841.89) {
  const N = pages.length; const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const font = (base) => `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`;
  objs[3] = font('Helvetica'); objs[4] = font('Helvetica-Bold');
  objs[5] = `<< /Title ${pdfHex(title)} /Producer ${pdfHex('GTM Strategist workspace')} >>`;
  const kids = [];
  pages.forEach((p, i) => {
    const pid = 6 + i * 2, cid = pid + 1; const stream = p.join('\n');
    objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`;
    objs[cid] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    kids.push(`${pid} 0 R`);
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${N} >>`;
  let out = '%PDF-1.4\n'; const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/* ---------- Screen 3: Plan & decisions ---------- */
// One plan per project (record id = project id). It starts as a Draft seeded
// from an analysis; you edit it, save it and approve it. Approving only changes
// its status here: the app never sends, publishes, schedules or spends.
const TBD = 'TBD';
const tbd = (v) => { const t = (v ?? '').toString().trim(); return !t || /^(tbd|unknown|n\/a|none|tba)$/i.test(t) ? TBD : t; };
const PA_FIELDS = [
  { key: 'action', label: 'Action', area: true },
  { key: 'asset', label: 'Asset' },
  { key: 'owner', label: 'Owner', ph: TBD },
  { key: 'due', label: 'Due', ph: 'TBD or a date' },
  { key: 'success_measure', label: 'Success measure', area: true },
];
const latestDoneRun = () => S.runs.find((r) => r.status === 'done');
const actionFromProposal = (a) => ({
  id: newId(), action: (a.action || '').trim(), asset: (a.asset || '').trim(), owner: tbd(a.owner), due: tbd(a.due),
  success_measure: (a.success_measure || '').trim(), depends_on: /^(none|n\/a)?$/i.test((a.depends_on || '').trim()) ? '' : a.depends_on.trim(),
});
function newPlan(run) {
  const p = projectOf(S.view.id) || S.draft; const x = run?.result;
  return {
    kind: 'plan', id: p.id, projectId: p.id, companyId: p.companyId, status: 'draft', approvedAt: null,
    decision: x ? x.headline : '', sourceRunId: run?.id || null, sourceHeadline: x?.headline || '', sourceAt: run?.createdAt || null,
    actions: x ? x.proposed_actions.map(actionFromProposal) : [{ id: newId(), action: '', asset: '', owner: TBD, due: TBD, success_measure: '', depends_on: '' }],
    approvals: x ? x.approvals_required.slice() : [],
    openQuestions: x ? x.to_confirm.map((q) => (q.blocking ? '[Blocking] ' : '') + q.question) : [],
    notes: '', createdAt: nowIso(), savedAt: null,
  };
}
function cleanPlan(pl) { // TBD wherever an owner or date was not confirmed
  const lines = (a) => a.map((v) => v.trim()).filter(Boolean);
  return { ...pl, actions: pl.actions.filter((a) => a.action.trim() || a.asset.trim() || a.success_measure.trim()).map((a) => ({ ...a, owner: tbd(a.owner), due: tbd(a.due) })), approvals: lines(pl.approvals), openQuestions: lines(pl.openQuestions) };
}
async function savePlan() {
  if (!S.plan || S.saving) return false;
  S.saving = true; S.lastError = null; renderSaveState();
  const rec = { ...cleanPlan(S.plan), savedAt: nowIso() };
  try {
    await S.store.savePlan(rec);
    S.plan = rec; S.dirty = false; S.saving = false;
    render(); toast('Plan saved');
    return true;
  } catch (e) {
    S.saving = false; S.lastError = `Not saved: ${e.message || e}. Your edits are still on screen. Try again.`;
    renderSaveState(); const el = $('#save-error'); if (el) { el.hidden = false; el.textContent = S.lastError; }
    return false;
  }
}
let ovTimer;
function planEdited() {
  clearTimeout(ovTimer); ovTimer = setTimeout(() => { if (!document.activeElement?.closest('#plan-overview')) rerenderOverview(); }, 400);
  if (S.plan.status === 'approved') { // any change after approval needs a new approval
    S.plan.status = 'draft'; S.plan.approvedAt = null;
    const st = $('#plan-status'); if (st) st.outerHTML = planStatusHtml();
    toast('Edited: back to Draft until you approve again');
  }
  markDirty();
}
function planStatusHtml() {
  const pl = S.plan; const ok = pl.status === 'approved';
  return `<div class="card plan-status ${ok ? 'approved' : ''}" id="plan-status">
    <p><span class="pill ${ok ? 'done' : 'draft'}">${ok ? 'Approved' : 'Draft'}</span></p>
    <p class="small" style="margin-top:8px">${ok ? `Approved ${esc(fmtTime(pl.approvedAt))}. Editing it returns it to Draft.` : 'Not approved. Review owners, dates and measures, save, then approve.'}</p>
    <div class="actions" style="margin-top:12px">
      ${ok ? '<button class="btn ghost" type="button" data-plan-unapprove>Return to draft</button>' : '<button class="btn ghost" type="button" data-plan-approve>Approve plan…</button>'}
    </div>
    <p class="small" style="margin-top:10px">Approval is recorded here only. The app does not send, publish, schedule or spend anything.</p>
  </div>`;
}
function viewPlan() {
  const p = projectOf(S.view.id) || S.draft; const pl = S.plan; const latest = latestDoneRun();
  if (S.planError) return `<div class="wrap"><div class="banner err" role="alert">Could not load this project's plan: ${esc(S.planError)}</div><button class="btn primary" data-step-go="plan">Try again</button></div>`;
  if (!pl) {
    return `<div class="wrap"><div class="page-head"><div><h1>Plan &amp; decisions</h1><p class="lede">Turn the recommendation into actions with owners, dates and success measures. It stays a draft until you approve it.</p></div></div>
      <section class="card big">${latest
        ? `<h2>Start from the latest recommendation</h2><p class="muted" style="margin-top:8px">“${esc(latest.result.headline)}”</p>
           <p class="small" style="margin-top:8px">${latest.result.proposed_actions.length} proposed actions from the analysis of ${esc(fmtTime(latest.createdAt))}. Owners and dates you have not confirmed are set to TBD.</p>
           <div class="actions" style="margin-top:16px"><button class="btn primary" data-plan-create="run">Create plan from recommendation</button><button class="btn ghost" data-plan-create="blank">Start a blank plan</button></div>`
        : `<h2>No recommendation yet</h2><p class="muted" style="margin-top:8px">Run the GTM analysis first and the plan starts from its proposed actions. You can also start a blank plan.</p>
           <div class="actions" style="margin-top:16px"><button class="btn primary" data-step-go="recommendation">Go to Recommendation</button><button class="btn ghost" data-plan-create="blank">Start a blank plan</button></div>`}
      </section></div>`;
  }
  const newer = latest && latest.id !== pl.sourceRunId;
  return `<div class="wrap">
    <div class="page-head"><div><h1>Plan &amp; decisions</h1><p class="lede">Edit the actions, then save. Owners and dates stay TBD until you confirm them.</p></div></div>
    <p class="banner err" id="save-error" role="alert" hidden></p>
    ${newer ? `<div class="banner info">A newer analysis (${esc(fmtTime(latest.createdAt))}) has ${latest.result.proposed_actions.length} proposed actions. <button class="link-btn" type="button" data-plan-merge>Add its actions to this plan</button></div>` : ''}
    <div class="grid2"><div class="plan-main">
      ${overviewHtml()}
      <section class="section"><h2>Decision</h2>
        <div class="field"><label for="pl-decision">What we are deciding to do</label><textarea id="pl-decision" data-pl="decision" rows="3">${esc(pl.decision)}</textarea>
        ${pl.sourceHeadline ? `<p class="help">Started from the analysis of ${esc(fmtTime(pl.sourceAt))}.</p>` : ''}</div>
      </section>
      <section class="section"><h2>Edit actions <span class="opt">${pl.actions.length}</span></h2>
        <ol class="pa-list">${pl.actions.map((a, i) => `<li class="pa" data-i="${i}">
          <div class="pa-head"><span class="pa-n">${i + 1}</span>${a.depends_on ? `<span class="small">Depends on: ${esc(a.depends_on)}</span>` : ''}<button class="icon-btn" type="button" data-pa-del="${i}" aria-label="Remove action ${i + 1}">Remove</button></div>
          <div class="pa-grid">${PA_FIELDS.map((f) => `<div class="field pa-${f.key}"><label for="pa-${i}-${f.key}">${f.label}</label>${f.area
            ? `<textarea id="pa-${i}-${f.key}" data-pa="${i}" data-k="${f.key}" rows="2">${esc(a[f.key])}</textarea>`
            : `<input type="text" id="pa-${i}-${f.key}" data-pa="${i}" data-k="${f.key}" value="${esc(a[f.key])}" placeholder="${esc(f.ph || '')}" class="${(f.key === 'owner' || f.key === 'due') && tbd(a[f.key]) === TBD ? 'is-tbd' : ''}">`}</div>`).join('')}</div>
        </li>`).join('')}</ol>
        <button class="btn ghost" type="button" data-pa-add>+ Add action</button>
      </section>
      <section class="section"><h2>Before anything goes out</h2>
        <div class="field"><label for="pl-approvals">Approvals required</label><p class="help">One per line. Nothing leaves this workspace from the app.</p><textarea id="pl-approvals" data-pl="approvals" rows="4">${esc(pl.approvals.join('\n'))}</textarea></div>
        <div class="field"><label for="pl-questions">Open questions to confirm</label><p class="help">One per line.</p><textarea id="pl-questions" data-pl="openQuestions" rows="5">${esc(pl.openQuestions.join('\n'))}</textarea></div>
        <div class="field"><label for="pl-notes">Notes</label><textarea id="pl-notes" data-pl="notes" rows="3">${esc(pl.notes)}</textarea></div>
      </section>
      <div class="danger-zone"><p>Remove this plan. The project and its analyses stay.</p><button class="btn danger-ghost" type="button" data-plan-delete>Delete plan</button></div>
    </div>
    <aside class="rail">
      ${planStatusHtml()}
      <div class="card"><h3>Export</h3>
        <p class="small">Downloads what is on screen, including unsaved edits, marked ${pl.status === 'approved' ? 'Approved' : 'Draft'}.</p>
        <div class="export-btns" style="margin-top:10px">
          <button class="btn ghost full" type="button" data-export="summary-pdf">One-page summary (PDF)</button>
          <button class="btn ghost full" type="button" data-export="plan-pdf">Plan (PDF)</button>
          <button class="btn ghost full" type="button" data-export="report-pdf">Full project report (PDF)</button>
          <details class="more"><summary class="small">Other formats</summary>
            <div class="export-btns" style="margin-top:8px">
              <button class="btn ghost full" type="button" data-export="plan-md">Plan (.md)</button>
              <button class="btn ghost full" type="button" data-export="report-md">Full report (.md)</button>
              <button class="link-btn" type="button" data-export="copy">Copy plan Markdown</button>
            </div></details>
        </div>
        <p class="small" style="margin-top:10px"><strong>Summary</strong>: one page with the numbers, checklist, blockers and timeline. <strong>Plan</strong>: the decision, actions, approvals and open questions. <strong>Full report</strong> adds the context, the latest recommendation and its draft deliverable.</p>
      </div>
      ${privacyCard()}
    </aside></div></div>`;
}

/* ---------- Plan overview: numbers, checklist, timeline ---------- */
const DAY = 86400000;
const todayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
function parseDue(v) {
  const t = (v || '').trim(); if (!t || tbd(t) === TBD) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : (/\d{4}/.test(t) ? new Date(t) : null);
  return d && !isNaN(d) ? d : null;
}
const fmtDay = (d, withYear) => d.toLocaleDateString([], withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
function planStats(pl) {
  const t0 = todayStart();
  const acts = pl.actions.filter((a) => (a.action || '').trim()).map((a, i) => {
    const idx = pl.actions.indexOf(a); const date = parseDue(a.due);
    return { ...a, n: idx + 1, idx, date, hasOwner: tbd(a.owner) !== TBD, overdue: !!date && date < t0 && !a.done };
  });
  const blocking = pl.openQuestions.map((q) => q.trim()).filter((q) => /^\[blocking\]/i.test(q)).map((q) => q.replace(/^\[blocking\]\s*/i, ''));
  return { acts, n: acts.length, done: acts.filter((a) => a.done).length, owners: acts.filter((a) => a.hasOwner).length,
    dated: acts.filter((a) => a.date).length, overdue: acts.filter((a) => a.overdue).length, blocking };
}
function kpiHtml(st) {
  const tile = (label, v, of, note, tone = '') => `<div class="kpi ${tone}"><p class="kpi-label">${label}</p><p class="kpi-value">${v}<span>${of != null ? ` of ${of}` : ''}</span></p>${of ? `<div class="meter" aria-hidden="true"><span style="width:${Math.round(100 * v / of)}%"></span></div>` : ''}${note ? `<p class="kpi-note">${note}</p>` : ''}</div>`;
  return `<div class="kpis">
    ${tile('Done', st.done, st.n || 0, st.n ? '' : 'No actions yet')}
    ${tile('Owners named', st.owners, st.n || 0, st.n - st.owners ? `${st.n - st.owners} TBD` : 'All named', st.n - st.owners ? 'warn' : '')}
    ${tile('Dates set', st.dated, st.n || 0, st.overdue ? `<strong>${st.overdue} overdue</strong>` : st.n - st.dated ? `${st.n - st.dated} TBD` : 'All dated', st.overdue ? 'err' : st.n - st.dated ? 'warn' : '')}
    ${tile('Blocking questions', st.blocking.length, null, st.blocking.length ? 'Answer before anything goes out' : 'None open', st.blocking.length ? 'err' : 'ok')}
  </div>`;
}
function timelineSvg(st) {
  const rows = st.acts.filter((a) => a.date).sort((a, b) => a.date - b.date);
  const undated = st.acts.filter((a) => !a.date);
  if (!rows.length) return `<p class="small">No dates set yet. Add due dates to the actions to see them on a timeline.${undated.length ? ` ${undated.length} action${undated.length === 1 ? ' has' : 's have'} no date.` : ''}</p>`;
  const t0 = todayStart();
  let lo = Math.min(t0, rows[0].date) - 3 * DAY, hi = Math.max(+rows[rows.length - 1].date, +t0 + 14 * DAY) + 3 * DAY;
  const W = 760, L = 230, R = 20, top = 26, rh = 30, H = top + rows.length * rh + 14;
  const x = (d) => L + (W - L - R) * (d - lo) / (hi - lo);
  const span = (hi - lo) / DAY; const ticks = [];
  if (span <= 60) { const d = new Date(lo); d.setDate(d.getDate() + ((8 - d.getDay()) % 7)); for (; d <= hi; d.setDate(d.getDate() + 7)) ticks.push(new Date(d)); }
  else { const d = new Date(lo); d.setDate(1); d.setMonth(d.getMonth() + 1); const stepM = span > 400 ? 3 : 1; for (; d <= hi; d.setMonth(d.getMonth() + stepM)) ticks.push(new Date(d)); }
  const multiYear = new Date(lo).getFullYear() !== new Date(hi).getFullYear();
  const lab = (a) => { const s = `${a.n}. ${a.action}`; return s.length > 34 ? s.slice(0, 33) + '…' : s; };
  const state = (a) => a.done ? 'done' : a.overdue ? 'overdue' : 'scheduled';
  return `<div class="tl-wrap"><svg class="timeline" viewBox="0 0 ${W} ${H}" role="img" aria-label="Timeline of ${rows.length} dated actions">
    ${ticks.map((d) => `<line x1="${x(d)}" x2="${x(d)}" y1="${top - 6}" y2="${H - 10}" class="tl-grid"/><text x="${x(d)}" y="${top - 12}" class="tl-tick" text-anchor="middle">${esc(span <= 60 ? fmtDay(d) : d.toLocaleDateString([], multiYear ? { month: 'short', year: '2-digit' } : { month: 'short' }))}</text>`).join('')}
    <line x1="${x(t0)}" x2="${x(t0)}" y1="${top - 6}" y2="${H - 10}" class="tl-today"/><text x="${x(t0) + 4}" y="${H - 2}" class="tl-tick tl-today-l">Today</text>
    ${rows.map((a, i) => { const y = top + i * rh + rh / 2; const cx = x(a.date); const s = state(a);
      return `<g class="tl-row ${s}"><title>${esc(`${a.n}. ${a.action} · ${a.hasOwner ? a.owner : 'Owner TBD'} · due ${fmtDay(a.date, true)} · ${s}`)}</title>
        <rect x="0" y="${y - rh / 2}" width="${W}" height="${rh}" class="tl-hit"/>
        <text x="0" y="${y + 4}" class="tl-label">${esc(lab(a))}</text>
        <line x1="${L}" x2="${cx}" y1="${y}" y2="${y}" class="tl-lead"/>
        ${s === 'done' ? `<rect x="${cx - 6}" y="${y - 6}" width="12" height="12" rx="3" class="tl-mark"/><path d="M${cx - 3} ${y} l2.2 2.4 l4 -4.8" class="tl-check"/>` : s === 'overdue' ? `<path d="M${cx} ${y - 7} L${cx + 7} ${y} L${cx} ${y + 7} L${cx - 7} ${y} Z" class="tl-mark"/>` : `<circle cx="${cx}" cy="${y}" r="6" class="tl-mark"/>`}
        <text x="${cx + (cx > W - 120 ? -10 : 10)}" y="${y + 4}" class="tl-date" text-anchor="${cx > W - 120 ? 'end' : 'start'}">${esc(fmtDay(a.date))}${a.hasOwner ? ` · ${esc(a.owner.length > 16 ? a.owner.slice(0, 15) + '…' : a.owner)}` : ''}</text></g>`; }).join('')}
  </svg></div>
  <p class="tl-legend small"><span class="lg scheduled"><i></i>Scheduled</span><span class="lg done"><i></i>Done</span><span class="lg overdue"><i></i>Overdue</span>${undated.length ? `<span>· ${undated.length} without a date: ${undated.map((a) => a.n).join(', ')}</span>` : ''}</p>`;
}
function overviewHtml() {
  const st = planStats(S.plan);
  return `<section class="section overview" id="plan-overview"><h2>Overview</h2>
    ${kpiHtml(st)}
    <h3 class="ov-h">Checklist</h3>
    ${st.n ? `<ul class="checklist">${st.acts.map((a) => `<li class="${a.done ? 'is-done' : ''}">
      <input type="checkbox" id="ck-${a.idx}" data-done="${a.idx}" ${a.done ? 'checked' : ''}>
      <label for="ck-${a.idx}"><span class="ck-n">${a.n}.</span> ${esc(a.action)}</label>
      <span class="ck-meta">${a.hasOwner ? esc(a.owner) : '<span class="pill warn">Owner TBD</span>'} · ${a.date ? `<span class="${a.overdue ? 'od' : ''}">${a.overdue ? '⚠ Overdue · ' : ''}${esc(fmtDay(a.date, true))}</span>` : '<span class="pill warn">Date TBD</span>'}</span>
    </li>`).join('')}</ul>` : '<p class="small">No actions yet.</p>'}
    ${st.blocking.length ? `<h3 class="ov-h">Answer first</h3><ul class="blockers">${st.blocking.map((q) => `<li><span class="pill err">Blocking</span> ${esc(q)}</li>`).join('')}</ul>` : ''}
    <h3 class="ov-h">Timeline</h3>
    ${timelineSvg(st)}
  </section>`;
}
function rerenderOverview(focusId) {
  const el = $('#plan-overview'); if (!el) return;
  const t = document.createElement('div'); t.innerHTML = overviewHtml(); el.replaceWith(t.firstElementChild);
  if (focusId) document.getElementById(focusId)?.focus();
}
document.addEventListener('change', (e) => {
  const t = e.target; if (t.dataset?.done === undefined || !S.plan || S.view.step !== 'plan') return;
  S.plan.actions[Number(t.dataset.done)].done = t.checked; // progress, not a plan change: approval stays
  markDirty(); rerenderOverview(t.id);
});

/* One-page summary PDF: status, numbers, checklist, blockers, timeline. */
function summaryPdf(pl, p, c) {
  pl = cleanPlan(pl); const st = planStats(pl);
  const W = 595.28, H = 841.89, M = 42, CW = W - 2 * M; const ops = []; let y = H - M;
  const text = (s, x, yy, size, bold, gray = 0) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${x.toFixed(2)} ${yy.toFixed(2)} Td ${pdfHex(s)} Tj ET`);
  const fillRgb = (r, g, b) => `${r} ${g} ${b} rg`; const strokeRgb = (r, g, b) => `${r} ${g} ${b} RG`;
  const BLUE = [0.10, 0.36, 0.85], GREEN = [0.0, 0.44, 0.25], RED = [0.75, 0.12, 0.12], AMBER = [0.54, 0.35, 0.0];
  const lines = (s, size, bold, maxW, max) => { const l = pdfWrap(s, size, bold, maxW); return l.length > max ? [...l.slice(0, max - 1), l[max - 1].replace(/\s*\S*$/, '') + ' …'] : l; };
  // header
  const status = pl.status === 'approved' ? 'APPROVED' : 'DRAFT';
  text(c?.name || '', M, y - 10, 9, false, 0.4);
  y -= 32; for (const l of lines(p.name, 18, true, CW - 90, 2)) { text(l, M, y, 18, true); y -= 22; }
  ops.push(`${fillRgb(...(pl.status === 'approved' ? [0.89, 0.96, 0.92] : [1, 0.96, 0.84]))} ${(W - M - 78).toFixed(2)} ${(H - M - 40).toFixed(2)} 78 20 re f`);
  text(status, W - M - 78 + (78 - pdfWidth(status, 9, true)) / 2, H - M - 33, 9, true, 0);
  text(`One-page summary · ${fmtTime(nowIso())}`, M, y + 4, 8.5, false, 0.45); y -= 14;
  // decision
  text('DECISION', M, y, 8, true, 0.45); y -= 14;
  for (const l of lines(pl.decision || TBD, 11, false, CW, 4)) { text(l, M, y, 11, false); y -= 15; }
  y -= 8;
  // KPI tiles
  const tiles = [['Done', `${st.done}/${st.n}`], ['Owners named', `${st.owners}/${st.n}`], ['Dates set', `${st.dated}/${st.n}`], ['Blocking questions', `${st.blocking.length}`]];
  const tw = (CW - 3 * 8) / 4;
  tiles.forEach(([lab, v], i) => {
    const x = M + i * (tw + 8);
    ops.push(`0.96 g ${x.toFixed(2)} ${(y - 44).toFixed(2)} ${tw.toFixed(2)} 44 re f`);
    text(lab, x + 8, y - 14, 8, false, 0.4); text(v, x + 8, y - 34, 16, true, 0);
  });
  y -= 60;
  // checklist
  text('CHECKLIST', M, y, 8, true, 0.45); y -= 6;
  const colOwner = M + CW - 150, colDue = M + CW - 66;
  const maxRows = 12; const shown = st.acts.slice(0, maxRows);
  for (const a of shown) {
    const ls = lines(`${a.n}. ${a.action}`, 9, false, colOwner - M - 26, 2);
    const h = ls.length * 11.5 + 6; y -= h;
    ops.push(`${strokeRgb(0.85, 0.85, 0.85)} 0.5 w ${M} ${y.toFixed(2)} m ${(M + CW).toFixed(2)} ${y.toFixed(2)} l S`);
    const by = y + h - 13; // checkbox
    ops.push(`0.4 G 0.8 w ${M + 2} ${by.toFixed(2)} 9 9 re S`);
    if (a.done) ops.push(`${strokeRgb(...GREEN)} 1.4 w ${M + 3.5} ${(by + 4.5).toFixed(2)} m ${M + 6} ${(by + 2).toFixed(2)} l ${M + 10} ${(by + 7.5).toFixed(2)} l S`);
    ls.forEach((l, k) => text(l, M + 18, y + h - 11.5 - k * 11.5, 9, false, a.done ? 0.5 : 0));
    text(a.hasOwner ? (a.owner.length > 22 ? a.owner.slice(0, 21) + '…' : a.owner) : 'Owner TBD', colOwner, y + h - 11.5, 8.5, false, a.hasOwner ? 0 : 0.5);
    const due = a.date ? fmtDay(a.date, true) : 'Date TBD';
    if (a.overdue) ops.push(fillRgb(...RED));
    ops.push(`BT /F${a.overdue ? 2 : 1} 8.5 Tf ${a.overdue ? fillRgb(...RED) : a.date ? '0 g' : '0.5 g'} ${colDue} ${(y + h - 11.5).toFixed(2)} Td ${pdfHex(due)} Tj ET`);
  }
  if (st.acts.length > maxRows) { y -= 13; text(`+ ${st.acts.length - maxRows} more actions in the full plan`, M + 18, y, 8.5, false, 0.45); }
  if (!st.acts.length) { y -= 14; text('No actions yet.', M, y, 9, false, 0.45); }
  y -= 20;
  // blockers
  if (st.blocking.length) {
    text('ANSWER FIRST (BLOCKING)', M, y, 8, true, 0.45); y -= 4;
    for (const q of st.blocking.slice(0, 4)) { for (const [k, l] of lines(q, 9, false, CW - 14, 2).entries()) { y -= 12; if (!k) ops.push(`${fillRgb(...RED)} ${M + 2} ${(y + 2).toFixed(2)} 4 4 re f`); text(l, M + 12, y, 9); } y -= 3; }
    if (st.blocking.length > 4) { y -= 12; text(`+ ${st.blocking.length - 4} more`, M + 12, y, 8.5, false, 0.45); }
    y -= 18;
  }
  // timeline
  const rows = st.acts.filter((a) => a.date).sort((a, b) => a.date - b.date);
  const room = y - (M + 26);
  if (rows.length && room > 60) {
    text('TIMELINE', M, y, 8, true, 0.45); y -= 22;
    const rh = Math.max(9, Math.min(16, (room - 40) / rows.length)); const L = M + 24, R = M + CW - 70;
    const t0 = todayStart(); const lo = Math.min(t0, rows[0].date) - 3 * DAY, hi = Math.max(+rows[rows.length - 1].date, +t0 + 14 * DAY) + 3 * DAY;
    const x = (d) => L + (R - L) * (d - lo) / (hi - lo);
    const bottom = y - rows.length * rh;
    ops.push(`0.6 G 0.5 w ${L} ${(bottom - 4).toFixed(2)} m ${R} ${(bottom - 4).toFixed(2)} l S`);
    text(fmtDay(new Date(lo + 3 * DAY)), L, bottom - 14, 7.5, false, 0.45);
    const endL = fmtDay(new Date(hi - 3 * DAY)); text(endL, R - pdfWidth(endL, 7.5), bottom - 14, 7.5, false, 0.45);
    ops.push(`[2 2] 0 d ${strokeRgb(...BLUE)} 0.7 w ${x(t0).toFixed(2)} ${(y + 6).toFixed(2)} m ${x(t0).toFixed(2)} ${(bottom - 4).toFixed(2)} l S [] 0 d`);
    text('Today', x(t0) + 3, y + 2, 7, false, 0.35);
    rows.slice(0, Math.floor(room / 9)).forEach((a, i) => {
      const yy = y - i * rh - rh / 2; const cx = x(a.date);
      text(String(a.n), M + 4, yy - 3, 8, true, 0.35);
      ops.push(`0.85 G 0.5 w ${L} ${yy.toFixed(2)} m ${cx.toFixed(2)} ${yy.toFixed(2)} l S`);
      const col = a.done ? GREEN : a.overdue ? RED : BLUE;
      ops.push(`${fillRgb(...col)} ${(cx - 3.5).toFixed(2)} ${(yy - 3.5).toFixed(2)} 7 7 re f`);
      text(fmtDay(a.date), cx + 6, yy - 3, 7.5, false, 0.3);
    });
    y = bottom - 26;
    const lg = [['Scheduled', BLUE], ['Done', GREEN], ['Overdue', RED]]; let lx = M;
    for (const [l, col] of lg) { ops.push(`${fillRgb(...col)} ${lx} ${(y + 1).toFixed(2)} 6 6 re f`); text(l, lx + 9, y, 7.5, false, 0.35); lx += 18 + pdfWidth(l, 7.5); }
    const und = st.acts.length - rows.length; if (und) text(`${und} action${und === 1 ? '' : 's'} without a date`, lx + 6, y, 7.5, false, 0.35);
  }
  // footer
  ops.push(`0.8 G 0.5 w ${M} ${M - 6} m ${W - M} ${M - 6} l S`);
  text(`${c?.name || ''} · ${p.name} · Prepared in the GTM Strategist workspace. Nothing was sent, published or spent by the app.`.slice(0, 140), M, M - 18, 7, false, 0.45);
  return pdfDocument([ops], `Summary: ${p.name}`, W, H);
}

/* Markdown export */
const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const slug = (v) => String(v || 'project').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 60) || 'project';
function planMarkdown(pl, p, c) {
  pl = cleanPlan(pl);
  const status = pl.status === 'approved' ? `Approved (${fmtTime(pl.approvedAt)})` : 'DRAFT, not approved';
  const out = [`# Plan: ${p.name}`, '', `- **Company:** ${c?.name || ''}`, `- **Status:** ${status}`,
    pl.sourceHeadline ? `- **Based on:** analysis of ${fmtTime(pl.sourceAt)}` : '- **Based on:** written by hand',
    `- **Exported:** ${fmtTime(nowIso())}`, '',
    '> Prepared in the GTM Strategist workspace. The app has not sent, published or spent anything. Owners and dates marked TBD are not confirmed.', '',
    '## Decision', '', pl.decision.trim() || TBD, '', '## Actions', ''];
  if (pl.actions.length) {
    out.push('| # | Done | Action | Asset | Owner | Due | Success measure | Depends on |', '|---|---|---|---|---|---|---|---|');
    pl.actions.forEach((a, i) => out.push(`| ${i + 1} | ${a.done ? 'Yes' : 'No'} | ${mdCell(a.action)} | ${mdCell(a.asset)} | ${mdCell(a.owner)} | ${mdCell(a.due)} | ${mdCell(a.success_measure)} | ${mdCell(a.depends_on)} |`));
  } else out.push('No actions yet.');
  const list = (h, a) => { out.push('', `## ${h}`, ''); if (a.length) a.forEach((v) => out.push(`- ${v}`)); else out.push('None listed.'); };
  list('Approvals required before anything goes out', pl.approvals);
  list('Open questions to confirm', pl.openQuestions);
  if (pl.notes.trim()) out.push('', '## Notes', '', pl.notes.trim());
  return out.join('\n') + '\n';
}
const demote = (m, by) => String(m || '').replace(/^(#{1,6})(\s)/gm, (_, h, s) => '#'.repeat(Math.min(6, h.length + by)) + s);
function reportMarkdown(pl, p, c) {
  const run = latestDoneRun(); const ctx = p.context || {};
  const out = [`# GTM project report: ${p.name}`, '', `- **Company:** ${c?.name || ''}`, `- **Exported:** ${fmtTime(nowIso())}`, '', '## 1. Context', ''];
  const co = [['What the company does', c?.offering], ['Company website', c?.website], ['Shared company context', c?.notes]].filter(([, v]) => ctxVal(v));
  const fields = [...CORE, ...MORE_SHORT, ...MORE].filter((f) => ctxVal(ctx[f.key]));
  if (!fields.length && !co.length) out.push('No context saved.');
  for (const f of fields) out.push(`**${FIELD_LABELS[f.key]}**`, '', ctx[f.key].trim(), '');
  for (const [k, v] of co) out.push(`**${k}**`, '', v.trim(), '');
  out.push('## 2. Recommendation', '');
  if (run) {
    const x = run.result; const w = x.workflow_used;
    out.push(`*Analysis of ${fmtTime(run.createdAt)} · ${run.model} · agent ${(run.agent?.commit || '').slice(0, 7)}*`, '', `### ${x.headline}`, '', demote(x.recommendation, 3), '',
      '### Why', '', ...x.why.map((v) => `- ${v}`), '');
    if (x.alternatives.length) out.push('### Alternatives considered', '', ...x.alternatives.map((a) => `- **${a.option}**: ${a.why_not_now}`), '');
    out.push('### Workflow and references used', '', `- Mode: ${(w.mode || '').replace(/_/g, ' ')}`, `- Workflow: Phase ${w.phase}, ${w.phase_name}`,
      ...w.tasks.map((t) => `- Task ${t.number}${t.name ? `: ${t.name}` : ''}`), ...x.references_used.map((r) => `- Reference: ${r.file}${r.section ? ` · ${r.section}` : ''}`), '');
    if (x.to_confirm.length) out.push('### Still needs confirmation', '', ...x.to_confirm.map((q) => `- ${q.blocking ? '**[Blocking]** ' : ''}${q.question} (${q.why_it_matters})`), '');
    if (x.confirmed_facts.length) out.push('### Confirmed facts', '', ...x.confirmed_facts.map((v) => `- ${v}`), '');
    if (x.assumptions.length) out.push('### Assumptions', '', ...x.assumptions.map((v) => `- ${v}`), '');
    if (x.risks.length) out.push('### Risks', '', ...x.risks.map((v) => `- ${v}`), '');
    out.push(`## 3. Draft deliverable: ${x.deliverable.title || 'Draft'}`, '', '*Draft, not approved.*', '', demote(x.deliverable.markdown, 2), '');
  } else out.push('No analysis yet.', '');
  out.push(demote(planMarkdown(pl, p, c).replace(/^# Plan: .*\n/, '## 4. Plan\n'), 1).replace(/^### 4\. Plan/m, '## 4. Plan'));
  return out.join('\n');
}
async function exportPlan(kind) {
  const p = projectOf(S.view.id) || S.draft; const c = companyOf(p.companyId);
  const base = `${slug(p.name)}-${S.plan.status === 'approved' ? 'approved' : 'draft'}`;
  const planMd = planMarkdown(S.plan, p, c);
  if (kind === 'copy') {
    try { await navigator.clipboard.writeText(planMd); toast('Plan Markdown copied'); }
    catch { await ask({ title: 'Copy the plan', body: `<p class="small">Select the text and copy it.</p><textarea class="copy-box" readonly rows="14">${esc(planMd)}</textarea>`, buttons: [{ v: 'ok', label: 'Done', cls: 'primary' }] }); }
    return;
  }
  const files = {
    'plan-md': [`${base}-plan.md`, planMd],
    'report-md': [`${base}-report.md`, reportMarkdown(S.plan, p, c)],
  };
  const footer = `${c?.name || ''} · ${p.name} · ${S.plan.status === 'approved' ? 'Approved' : 'DRAFT, not approved'}`;
  if (kind === 'summary-pdf') files[kind] = [`${base}-summary.pdf`, summaryPdf(S.plan, p, c)];
  if (kind === 'plan-pdf') files[kind] = [`${base}-plan.pdf`, markdownToPdf(planMd, { title: `Plan: ${p.name}`, footer })];
  if (kind === 'report-pdf') files[kind] = [`${base}-report.pdf`, markdownToPdf(reportMarkdown(S.plan, p, c), { title: `GTM report: ${p.name}`, footer })];
  const [name, text] = files[kind];
  try {
    const r = await S.store.exportFile(name, text);
    toast(r === 'declined' ? 'Download cancelled' : `Downloaded ${name}`);
  } catch (e) { toast(e.message || 'Download failed'); }
}

async function planAction(t) {
  const i = (k) => Number(t.dataset[k]);
  if (t.dataset.planCreate) {
    S.plan = newPlan(t.dataset.planCreate === 'run' ? latestDoneRun() : null);
    S.dirty = true; render(); toast('Plan created as Draft. Save to keep it.');
    $('#pl-decision')?.focus();
  } else if (t.hasAttribute('data-pa-add')) {
    S.plan.actions.push({ id: newId(), action: '', asset: '', owner: TBD, due: TBD, success_measure: '', depends_on: '' });
    planEdited(); render(); $(`#pa-${S.plan.actions.length - 1}-action`)?.focus();
  } else if (t.dataset.paDel !== undefined) {
    S.plan.actions.splice(i('paDel'), 1); planEdited(); render();
    $('[data-pa-add]')?.focus();
  } else if (t.hasAttribute('data-plan-merge')) {
    const run = latestDoneRun(); const have = new Set(S.plan.actions.map((a) => a.action.trim().toLowerCase()));
    const add = run.result.proposed_actions.map(actionFromProposal).filter((a) => !have.has(a.action.toLowerCase()));
    S.plan.actions.push(...add); S.plan.sourceRunId = run.id; S.plan.sourceAt = run.createdAt; S.plan.sourceHeadline = run.result.headline;
    planEdited(); render(); toast(`${add.length} action${add.length === 1 ? '' : 's'} added. Save to keep them.`);
  } else if (t.hasAttribute('data-plan-approve')) {
    const tbdCount = cleanPlan(S.plan).actions.filter((a) => a.owner === TBD || a.due === TBD).length;
    const v = await ask({ title: 'Approve this plan?', body: `<p>This marks the plan as approved in this workspace and saves it.</p>${tbdCount ? `<p><strong>${tbdCount} action${tbdCount === 1 ? ' still has' : 's still have'} TBD owner or date.</strong></p>` : ''}<p class="small">Approving does not send, publish, schedule or spend anything.</p>`, buttons: [{ v: 'no', label: 'Cancel', cls: 'ghost' }, { v: 'yes', label: 'Approve and save', cls: 'primary' }] });
    if (v !== 'yes') return;
    const prev = { status: S.plan.status, approvedAt: S.plan.approvedAt };
    S.plan.status = 'approved'; S.plan.approvedAt = nowIso();
    if (!(await savePlan())) Object.assign(S.plan, prev);
  } else if (t.hasAttribute('data-plan-unapprove')) {
    S.plan.status = 'draft'; S.plan.approvedAt = null; await savePlan();
  } else if (t.hasAttribute('data-plan-delete')) {
    const v = await ask({ title: 'Delete this plan?', body: '<p>The plan is removed permanently. The project, its context and its analyses stay.</p>', buttons: [{ v: 'no', label: 'Cancel', cls: 'ghost' }, { v: 'yes', label: 'Delete plan', cls: 'danger' }] });
    if (v !== 'yes') return;
    try { await S.store.deletePlan(S.view.id); S.plan = null; S.dirty = false; render(); toast('Plan deleted'); }
    catch (e) { toast(`Delete failed: ${e.message}`); }
  } else if (t.dataset.export) exportPlan(t.dataset.export);
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-plan-create],[data-pa-add],[data-pa-del],[data-plan-merge],[data-plan-approve],[data-plan-unapprove],[data-plan-delete],[data-export]');
  if (t && S.view.kind === 'project' && S.view.step === 'plan') planAction(t);
});
document.addEventListener('input', (e) => {
  const t = e.target; if (!S.plan || S.view.step !== 'plan' || !t.closest('#main')) return;
  if (t.dataset.pa !== undefined) {
    S.plan.actions[Number(t.dataset.pa)][t.dataset.k] = t.value;
    if (t.dataset.k === 'owner' || t.dataset.k === 'due') t.classList.toggle('is-tbd', tbd(t.value) === TBD);
    planEdited();
  } else if (t.dataset.pl) {
    S.plan[t.dataset.pl] = ['approvals', 'openQuestions'].includes(t.dataset.pl) ? t.value.split('\n') : t.value;
    planEdited();
  }
});

setInterval(() => { const el = document.getElementById('elapsed'); if (el) el.textContent = `${Math.max(0, Math.round((Date.now() - Date.parse(el.dataset.since)) / 1000))}s`; }, 1000);
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-run],[data-run-now],[data-cancel-run],[data-step-go],.stn[data-step]');
  if (!t || S.view.kind !== 'project') return;
  if (t.dataset.run) { S.selectedRunId = t.dataset.run; S.runError = null; render(); $('#main').focus({ preventScroll: true }); }
  else if (t.hasAttribute('data-run-now')) { S.runError = null; runAnalysis(); }
  else if (t.hasAttribute('data-cancel-run')) { S.live.get(S.view.id)?.ctl.abort(); t.disabled = true; t.textContent = 'Cancelling…'; }
  else { const step = t.dataset.stepGo || t.dataset.step; if (step !== S.view.step) go({ kind: 'project', id: S.view.id, step }); }
});

/* ---------- Event wiring ---------- */
function bindMain() {
  const main = $('#main');
  const fc = $('#first-company', main);
  if (fc) fc.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#fc-name').value;
    if (!name.trim()) { $('#fc-name').focus(); return; }
    try { const c = await createCompany(name, $('#fc-offering').value); await go({ kind: 'company', id: c.id }, { skipGuard: true }); $('#np-name')?.focus(); }
    catch (err) { toast(`Could not create company: ${err.message}`); }
  });
  const np = $('#new-project-form', main);
  if (np) np.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.dirty && !(await save())) return;
    try { const p = await createProject(S.view.id, $('#np-name').value); await go({ kind: 'project', id: p.id, step: 'context' }, { skipGuard: true }); $('#pj-changing')?.focus(); }
    catch (err) { toast(`Could not create project: ${err.message}`); }
  });
  main.querySelectorAll('[data-field]').forEach((el) => el.addEventListener('input', () => {
    if (S.draft.kind === 'company') S.draft[el.dataset.field] = el.value;
    else { S.draft.context = S.draft.context || {}; S.draft.context[el.dataset.field] = el.value; }
    markDirty();
  }));
  const pn = $('#pj-name', main);
  if (pn) pn.addEventListener('input', () => { S.draft.name = pn.value; markDirty(); renderCrumbs(); });
  $('#delete-project', main)?.addEventListener('click', deleteProjectFlow);
  $('#delete-company', main)?.addEventListener('click', deleteCompanyFlow);
}
let readyTimer;
function markDirty() {
  if (!S.dirty) { S.dirty = true; renderSaveState(); }
  if (S.view.kind === 'project') { clearTimeout(readyTimer); readyTimer = setTimeout(refreshReadiness, 250); }
}
function refreshReadiness() {
  const card = $('#ready-card'); if (!card || S.view.kind !== 'project' || !S.draft?.context) return;
  const r = readiness(S.draft.context || {});
  card.querySelector('.small strong').textContent = `${r.n} of 5`;
  card.querySelector('.meter span').style.width = `${r.n * 20}%`;
  card.querySelectorAll('.ready li').forEach((li, i) => { li.className = r.items[i].ok ? 'y' : 'n'; li.querySelector('.mk').textContent = r.items[i].ok ? '✓' : ''; });
}

async function deleteProjectFlow() {
  const p = S.draft;
  const ok = await ask({ title: `Delete “${p.name}”?`, body: '<p>This permanently removes the project\'s context and anything saved in it. It cannot be undone.</p>', buttons: [{ v: 'no', label: 'Cancel', cls: 'ghost' }, { v: 'yes', label: 'Delete permanently', cls: 'danger' }] });
  if (ok !== 'yes') return;
  try {
    await S.store.deleteProject(p.id);
    S.projects = S.projects.filter((x) => x.id !== p.id);
    S.store.trackUsage?.({ companies: S.companies.length, projects: S.projects.length });
    S.dirty = false; toast('Project deleted');
    await go({ kind: 'company', id: p.companyId }, { skipGuard: true });
  } catch (e) { toast(`Delete failed: ${e.message}`); }
}
async function deleteCompanyFlow() {
  const c = S.draft; const ids = projectsIn(c.id).map((p) => p.id);
  const ok = await ask({ title: `Delete “${c.name}”?`, body: `<p>This permanently removes the company and its ${ids.length} project${ids.length === 1 ? '' : 's'}. It cannot be undone.</p>`, buttons: [{ v: 'no', label: 'Cancel', cls: 'ghost' }, { v: 'yes', label: 'Delete permanently', cls: 'danger' }] });
  if (ok !== 'yes') return;
  try {
    await S.store.deleteCompany(c.id, ids);
    S.companies = S.companies.filter((x) => x.id !== c.id);
    S.projects = S.projects.filter((x) => x.companyId !== c.id);
    S.store.trackUsage?.({ companies: S.companies.length, projects: S.projects.length });
    S.dirty = false; toast('Company deleted');
    const next = S.companies.slice().sort(byName)[0];
    await go(next ? { kind: 'company', id: next.id } : { kind: 'empty' }, { skipGuard: true });
  } catch (e) { toast(`Delete failed: ${e.message}`); }
}

/* ---------- Dialog, toast, drawer ---------- */
let lastFocus = null;
function ask({ title, body, buttons }) {
  return new Promise((resolve) => {
    lastFocus = document.activeElement;
    const wrap = $('#modal'), box = $('#modal-box');
    box.innerHTML = `<h2 id="modal-title">${esc(title)}</h2>${body}<div class="actions">${buttons.map((b) => `<button class="btn ${b.cls}" data-v="${esc(b.v)}">${esc(b.label)}</button>`).join('')}</div>`;
    wrap.hidden = false;
    const btns = [...box.querySelectorAll('button')];
    btns[btns.length - 1].focus();
    const done = (v) => { wrap.hidden = true; document.removeEventListener('keydown', onKey, true); lastFocus?.focus?.(); resolve(v); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      if (e.key === 'Tab') { // keep focus inside the dialog
        const f = [...box.querySelectorAll('button,a[href]')]; const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    btns.forEach((b) => b.addEventListener('click', () => done(b.dataset.v)));
    wrap.onclick = (e) => { if (e.target === wrap) done(null); };
  });
}
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600); }
function openSide() { $('#shell').classList.add('side-open'); $('#open-side').setAttribute('aria-expanded', 'true'); $('#scrim').hidden = false; $('#side').querySelector('button')?.focus(); }
function closeSide() { $('#shell').classList.remove('side-open'); $('#open-side')?.setAttribute('aria-expanded', 'false'); $('#scrim').hidden = true; }

function showPrivacy() {
  ask({ title: 'Where your data lives', buttons: [{ v: 'ok', label: 'Close', cls: 'primary' }], body: `
    <p><strong>Storage.</strong> ${esc(S.store.where)}</p>
    <p style="margin-top:10px"><strong>What is sent to the model.</strong> Nothing is sent while you edit. When you press Run GTM analysis, the app sends this project's context, its company's details, and the project's earlier results, together with the agent's instructions. Other projects are never included.</p>
    <p style="margin-top:10px"><strong>Deleting.</strong> Open a project and use Delete project at the bottom of the page. Deleting a company deletes all its projects. Deletion is permanent.</p>
    ${S.store.trackUsage ? '<p style="margin-top:10px"><strong>Usage the owner can see.</strong> The owner of this app sees that you opened it, when, and how many companies, projects and analyses you have. Never their content.</p>' : ''}
    <p style="margin-top:10px"><strong>No outside actions.</strong> The app drafts and stores. It never sends messages, publishes or spends on your behalf.</p>` });
}

/* ---------- Usage (owner only, claude.ai preview) ---------- */
function viewUsage() {
  return `<div class="wrap"><div class="page-head"><div><h1>Usage</h1><p class="lede">Who has opened the app, when, and how much they use it. Never what they wrote: projects stay private to each person.</p></div></div>
    <div id="usage-body"><p class="loading">Loading…</p></div>
    <p class="small" style="margin-top:14px">Counts start from when this was added (Dec 4, 2026). Someone shared as Viewer cannot save anything, so they are not counted: share as Contributor. Only you, the owner, can see this page.</p></div>`;
}
async function loadUsage() {
  const el = $('#usage-body'); if (!el) return;
  try {
    const rows = (await S.store.listUsage()).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (S.view.kind !== 'usage') return;
    const active = rows.filter((r) => r.projects > 0 || r.runs > 0).length;
    el.innerHTML = `<div class="kpis usage-kpis">
        <div class="kpi"><p class="kpi-label">People who opened it</p><p class="kpi-value">${rows.length}</p></div>
        <div class="kpi"><p class="kpi-label">Created a project</p><p class="kpi-value">${rows.filter((r) => r.projects > 0).length}</p></div>
        <div class="kpi"><p class="kpi-label">Ran an analysis</p><p class="kpi-value">${rows.filter((r) => r.runs > 0).length}</p></div>
        <div class="kpi"><p class="kpi-label">Only opened</p><p class="kpi-value">${rows.length - active}</p></div></div>
      ${rows.length ? `<div class="scroll"><table class="md-table usage-table"><thead><tr><th>Person</th><th>First opened</th><th>Last opened</th><th>Opens</th><th>Projects</th><th>Analyses run</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><span class="who"><img src="${esc(r.avatarUrl)}" alt="" width="24" height="24">${esc(r.name || 'Someone')}${r.userId === S.store.uid ? ' <span class="small">(you)</span>' : ''}${r.guest ? ' <span class="pill warn">Guest</span>' : ''}</span></td>
          <td>${esc(fmtTime(r.firstSeen))}</td><td>${esc(fmtTime(r.lastSeen))}</td><td>${r.opens || 0}</td><td>${r.projects || 0}</td><td>${r.runs || 0}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="small" style="margin-top:12px">Nobody has opened it yet.</p>'}`;
  } catch (e) { el.innerHTML = `<div class="banner err" role="alert">Could not load usage: ${esc(e.message || e)}</div>`; }
}
$('#open-usage').addEventListener('click', () => go({ kind: 'usage' }));

/* ---------- Global wiring ---------- */
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-go-project],[data-go-company],[data-new-project],[data-privacy]');
  if (!t) return;
  if (t.dataset.goProject) go({ kind: 'project', id: t.dataset.goProject, step: 'context' });
  else if (t.dataset.goCompany) go({ kind: 'company', id: t.dataset.goCompany });
  else if (t.dataset.newProject) { if (await go({ kind: 'company', id: t.dataset.newProject })) $('#np-name')?.focus(); }
  else if (t.hasAttribute('data-privacy')) showPrivacy();
});
$('#new-company').addEventListener('click', () => go({ kind: 'empty' }).then((ok) => ok && $('#fc-name')?.focus()));
$('#open-privacy').addEventListener('click', showPrivacy);
$('#open-side').addEventListener('click', openSide);
$('#close-side').addEventListener('click', closeSide);
$('#scrim').addEventListener('click', closeSide);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && S.draft) { e.preventDefault(); save(); }
  if (e.key === 'Escape' && $('#shell').classList.contains('side-open')) closeSide();
});
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('hashchange', () => { const v = viewFromHash(location.hash); if (v && JSON.stringify(v) !== JSON.stringify(S.view)) go(v); });

/* ---------- Boot ---------- */
async function boot() {
  const inClaude = typeof window.claude?.use === 'function';
  S.store = inClaude ? new ClaudeDbStore() : new ServerStore();
  try {
    await S.store.init();
    const all = await S.store.listAll();
    S.companies = all.companies; S.projects = all.projects;
    S.store.trackUsage?.({ open: true, companies: S.companies.length, projects: S.projects.length });
    if (S.store.isOwner) $('#open-usage').hidden = false;
  } catch (e) {
    $('#main').innerHTML = `<div class="banner err" role="alert">${esc(e.message || e)}</div><button class="btn primary" id="retry-boot">Try again</button>`;
    $('#retry-boot').addEventListener('click', () => location.reload());
    return;
  }
  const start = viewFromHash(location.hash) || viewFromHash(lsGet('gtm:last') || '');
  if (start) return go(start, { skipGuard: true });
  if (S.companies.length) return go({ kind: 'company', id: S.companies.slice().sort(byName)[0].id }, { skipGuard: true });
  return go({ kind: 'empty' }, { skipGuard: true });
}
boot();
}
