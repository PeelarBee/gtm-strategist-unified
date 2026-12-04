// GTM Strategist workspace — local server.
// Zero dependencies (Node 20+). Serves the UI, stores each company and each
// project as its own JSON file under DATA_DIR, and (from Screen 2) makes the
// model call server-side so no API key ever reaches the browser.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import './public/agent-core.js';

const Core = globalThis.GTMAgentCore;

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || '127.0.0.1'; // private by default: loopback only
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PUBLIC_DIR = path.join(ROOT, 'public');
const KINDS = { companies: 'company', projects: 'project', runs: 'run', plans: 'plan', sources: 'source' };
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const VENDOR_DIR = path.join(ROOT, 'agent', 'vendor');
const ID_RE = /^[a-z0-9]{8,32}$/;
const MAX_BODY = 1024 * 1024;

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

const dirFor = (coll) => path.join(DATA_DIR, coll);
const fileFor = (coll, id) => path.join(dirFor(coll), `${id}.json`);

async function readAll(coll) {
  await fs.mkdir(dirFor(coll), { recursive: true });
  const names = (await fs.readdir(dirFor(coll))).filter((n) => n.endsWith('.json'));
  const out = [];
  for (const n of names) {
    try { out.push(JSON.parse(await fs.readFile(path.join(dirFor(coll), n), 'utf8'))); }
    catch { /* skip a corrupt file rather than failing the whole workspace */ }
  }
  return out;
}

async function writeDoc(coll, id, doc) {
  await fs.mkdir(dirFor(coll), { recursive: true });
  const tmp = fileFor(coll, id) + `.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(doc, null, 2));
  await fs.rename(tmp, fileFor(coll, id)); // atomic replace
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('Body is not valid JSON'), { status: 400 }); }
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
  res.end(data);
}

async function api(req, res, parts) {
  // GET /api/status
  if (parts[0] === 'status' && req.method === 'GET') {
    return send(res, 200, {
      mode: 'server',
      storage: { kind: 'local-files', location: DATA_DIR },
      model: { configured: Boolean(process.env.ANTHROPIC_API_KEY), id: MODEL },
      agent: { commit: AGENT.version.commit, upstream: AGENT.version.upstream },
    });
  }
  // POST /api/projects/:id/runs -> start a GTM analysis (server-side model call)
  if (parts[0] === 'projects' && parts[2] === 'runs' && ID_RE.test(parts[1] || '')) {
    if (req.method === 'GET') {
      const runs = (await readAll('runs')).filter((r) => r.projectId === parts[1]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return send(res, 200, runs);
    }
    if (req.method === 'POST') return startRun(res, parts[1]);
  }
  // GET /api/projects/:id/sources -> the project's files and notes
  if (parts[0] === 'projects' && parts[2] === 'sources' && req.method === 'GET' && ID_RE.test(parts[1] || '')) {
    const list = (await readAll('sources')).filter((x) => x.projectId === parts[1]).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return send(res, 200, list);
  }
  if (parts[0] === 'runs' && parts[2] === 'cancel' && req.method === 'POST' && ID_RE.test(parts[1] || '')) {
    const ctl = active.get(parts[1]);
    if (ctl) ctl.abort();
    return send(res, 200, { cancelled: Boolean(ctl) });
  }
  // GET /api/workspace -> every company and project
  if (parts[0] === 'workspace' && req.method === 'GET') {
    const [companies, projects] = await Promise.all([readAll('companies'), readAll('projects')]);
    return send(res, 200, { companies, projects });
  }
  const [coll, id] = parts;
  if (!KINDS[coll] || !ID_RE.test(id || '')) return send(res, 404, { error: 'Not found' });

  if (req.method === 'GET') {
    try { return send(res, 200, JSON.parse(await fs.readFile(fileFor(coll, id), 'utf8'))); }
    catch { return send(res, 404, { error: 'Not found' }); }
  }
  if (req.method === 'PUT' && coll === 'runs') return send(res, 405, { error: 'Analyses are written by the server only' });
  if (req.method === 'PUT') {
    const doc = await readBody(req);
    if (doc.id !== id || doc.kind !== KINDS[coll]) return send(res, 400, { error: 'id/kind mismatch' });
    if (coll === 'projects' && !ID_RE.test(doc.companyId || '')) return send(res, 400, { error: 'Missing companyId' });
    if (coll === 'sources' && (!ID_RE.test(doc.projectId || '') || typeof doc.text !== 'string')) return send(res, 400, { error: 'Missing projectId or text' });
    await writeDoc(coll, id, doc);
    return send(res, 200, doc);
  }
  if (req.method === 'DELETE') {
    await fs.rm(fileFor(coll, id), { force: true });
    const doomed = new Set(coll === 'projects' ? [id] : []);
    if (coll === 'companies') { // a company's projects go with it
      for (const p of await readAll('projects')) {
        if (p.companyId === id) { doomed.add(p.id); await fs.rm(fileFor('projects', p.id), { force: true }); }
      }
    }
    for (const sub of ['runs', 'plans', 'sources']) { // and every project's results, plan, files and notes
      for (const r of await readAll(sub)) if (doomed.has(r.projectId)) await fs.rm(fileFor(sub, r.id), { force: true });
    }
    return send(res, 200, { deleted: id });
  }
  return send(res, 405, { error: 'Method not allowed' });
}

// pdf.js (Mozilla, pinned npm dependency) reads text from PDFs you add as context, in the browser.
const PDFJS = { '/vendor/pdf.min.js': 'pdf.min.js', '/vendor/pdf.worker.min.js': 'pdf.worker.min.js' };
async function serveStatic(req, res, urlPath) {
  if (PDFJS[urlPath]) {
    try {
      const buf = await fs.readFile(path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', PDFJS[urlPath]));
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'max-age=86400' }); return res.end(buf);
    } catch { res.writeHead(404); return res.end('Run npm install to enable PDF reading'); }
  }
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.slice(1));
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  try {
    const buf = await fs.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('Not found'); }
}

/* ---------- Agent: vendored instructions, loaded once ---------- */
const AGENT = {
  version: JSON.parse(await fs.readFile(path.join(VENDOR_DIR, 'VERSION.json'), 'utf8')),
  sources: Object.fromEntries(await Promise.all(Core.NEEDED_FILES.map(async (p) => [p, await fs.readFile(path.join(VENDOR_DIR, p), 'utf8')]))),
};
const active = new Map(); // runId -> AbortController
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
const today = () => new Date().toISOString().slice(0, 10);

let client = null;
function modelClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY on the server only
  return client;
}

// One structured-output call. Opus 5.5 does not allow forced tool use, so the
// JSON shape comes from output_config.format (constrained decoding).
async function callModel(prompt, schema, effort, signal) {
  const stream = modelClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // re-run on a fallback model if a safety classifier declines
    messages: [{ role: 'user', content: prompt }],
  }, { signal });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw Object.assign(new Error('The model declined this request.'), { code: 'refusal' });
  if (msg.stop_reason === 'max_tokens') throw Object.assign(new Error('The answer was cut off by the length limit. Try again.'), { code: 'max_tokens' });
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return { data: JSON.parse(text), usage: msg.usage, model: msg.model }; }
  catch { throw Object.assign(new Error('The model returned malformed JSON. Try again.'), { code: 'invalid_json' }); }
}

function describeError(e) {
  if (e instanceof Anthropic.AuthenticationError) return { code: 'auth', message: 'The Anthropic API key was rejected (401). Check ANTHROPIC_API_KEY on the server.' };
  if (e instanceof Anthropic.PermissionDeniedError) return { code: 'permission', message: `This API key cannot use ${MODEL} (403). Check the key's workspace and model access, or set ANTHROPIC_MODEL.` };
  if (e instanceof Anthropic.NotFoundError) return { code: 'model_not_found', message: `Model ${MODEL} was not found for this key (404). Set ANTHROPIC_MODEL to a model your key can use.` };
  if (e instanceof Anthropic.RateLimitError) return { code: 'rate_limited', message: 'Rate limited by the Anthropic API (429). Wait a minute and retry.' };
  if (e instanceof Anthropic.APIUserAbortError || e?.name === 'AbortError') return { code: 'cancelled', message: 'Cancelled.' };
  if (e instanceof Anthropic.APIConnectionError) return { code: 'network', message: 'Could not reach the Anthropic API from the server. Check its network access to api.anthropic.com.' };
  if (e instanceof Anthropic.APIError) return { code: 'api', message: `Anthropic API error ${e.status ?? ''}: ${e.message}` };
  return { code: e?.code || 'error', message: e?.message || String(e) };
}

async function startRun(res, projectId) {
  if (!modelClient()) {
    return send(res, 503, { code: 'model_not_configured', error: 'No model access is configured on the server. Set ANTHROPIC_API_KEY in the environment that starts the server (for example: ANTHROPIC_API_KEY=sk-ant-... npm start), then restart it. The key stays on the server.' });
  }
  let project, company;
  try {
    project = JSON.parse(await fs.readFile(fileFor('projects', projectId), 'utf8'));
    company = JSON.parse(await fs.readFile(fileFor('companies', project.companyId), 'utf8'));
  } catch { return send(res, 404, { error: 'Project not found. Save it first.' }); }
  const runs = (await readAll('runs')).filter((r) => r.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (runs.some((r) => r.status === 'running' && active.has(r.id))) return send(res, 409, { error: 'An analysis is already running for this project.' });

  const run = {
    kind: 'run', id: newId(), projectId, companyId: company.id, createdAt: new Date().toISOString(),
    status: 'running', stage: 'routing', backend: 'server', model: MODEL,
    agent: { commit: AGENT.version.commit, upstream: AGENT.version.upstream },
    input: { projectName: project.name, context: project.context || {}, company: { name: company.name, offering: company.offering || '', notes: company.notes || '', website: company.website || '' } },
    sent: Core.sendManifest(company, project, runs, (await readAll('sources')).filter((x) => x.projectId === projectId)),
  };
  await writeDoc('runs', run.id, run);
  send(res, 202, run);

  const ctl = new AbortController(); active.set(run.id, ctl);
  const t0 = Date.now();
  const save = (patch) => writeDoc('runs', run.id, Object.assign(run, patch));
  try {
    const sources = (await readAll('sources')).filter((x) => x.projectId === projectId);
    const ctxMd = Core.contextMarkdown(company, project, sources);
    const priorMd = Core.priorOutputsMarkdown(runs);
    const r1 = await callModel(Core.routePrompt(AGENT.sources, ctxMd, priorMd), Core.ROUTE_SCHEMA, 'medium', ctl.signal);
    const route = Core.validateRoute(r1.data, AGENT.sources);
    const gen = Core.generationPrompt(AGENT.sources, route, ctxMd, priorMd, today());
    await save({ stage: 'generating', route, loaded: gen.loaded });
    const r2 = await callModel(gen.prompt, Core.RESULT_SCHEMA, 'high', ctl.signal);
    const result = Core.normalizeResult(r2.data, route, gen.loaded);
    await save({ status: 'done', stage: 'done', result, servedBy: [r1.model, r2.model],
      usage: { input_tokens: (r1.usage.input_tokens || 0) + (r2.usage.input_tokens || 0), output_tokens: (r1.usage.output_tokens || 0) + (r2.usage.output_tokens || 0) },
      sentChars: { routing: Core.routePrompt(AGENT.sources, ctxMd, priorMd).length, generation: gen.prompt.length },
      durationMs: Date.now() - t0, finishedAt: new Date().toISOString() });
  } catch (e) {
    const err = describeError(e);
    console.error('run failed', run.id, err.code, e?.message);
    await save({ status: err.code === 'cancelled' ? 'cancelled' : 'error', error: err, durationMs: Date.now() - t0, finishedAt: new Date().toISOString() });
  } finally { active.delete(run.id); }
}

// A run left "running" by a previous server process can never finish.
for (const r of await readAll('runs')) {
  if (r.status === 'running') await writeDoc('runs', r.id, { ...r, status: 'error', error: { code: 'interrupted', message: 'The server stopped while this analysis was running. Run it again.' } });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      return await api(req, res, url.pathname.slice(5).split('/').filter(Boolean));
    }
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.status ? err.message : 'Server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`GTM Strategist workspace: http://${HOST}:${PORT}  (data: ${DATA_DIR})`);
});
