// Bundles public/ into one self-contained HTML page for the private claude.ai
// preview. Same UI and agent core; storage switches to the viewer's private
// db area and the model call goes through claude.ai's sample capability.
// The pinned agent instructions (agent/vendor, hash-verified) are embedded as
// inert JSON data: the page never loads instructions from a URL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');
await import(path.join(root, 'public', 'agent-core.js'));
const Core = globalThis.GTMAgentCore;
const vendor = path.join(root, 'agent', 'vendor');
const version = JSON.parse(fs.readFileSync(path.join(vendor, 'VERSION.json'), 'utf8'));
const files = Object.fromEntries(Core.NEEDED_FILES.map((p) => [p, fs.readFileSync(path.join(vendor, p), 'utf8')]));
const agentJson = JSON.stringify({ version: { commit: version.commit, upstream: version.upstream }, files }).replace(/</g, '\\u003c');

const inlineJs = (f) => `<script>\n${pub(f).replace(/<\/script/gi, '<\\/script')}\n</script>`;
let html = pub('index.html');
const START = '<!--artifact:start-->';
html = html.slice(html.indexOf(START) + START.length, html.indexOf('<!--artifact:end-->'));
html = html.replace('</head>', '').replace('<body>', '');
html = html.replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${pub('styles.css')}\n</style>`);
html = html.replace('<script src="agent-core.js"></script>',
  () => `<script type="application/json" id="agent-sources">${agentJson}</script>\n${inlineJs('agent-core.js')}`);
// pdf.js (pinned npm dependency, Apache-2.0) for reading PDFs added as context. Embedded as
// inert text and only started when someone adds a PDF, so normal page loads stay light.
const pdfjsDir = path.join(root, 'node_modules', 'pdfjs-dist', 'build');
const inert = (id, f) => `<script type="text/plain" id="${id}">${fs.readFileSync(path.join(pdfjsDir, f), 'utf8').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>`;
const pdfjs = `${inert('pdfjs-worker', 'pdf.worker.min.js')}\n${inert('pdfjs-lib', 'pdf.min.js')}`;
html = html.replace('<script src="app.js"></script>', () => `${pdfjs}\n${inlineJs('app.js')}`);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'gtm-workspace.html'), html.trim() + '\n');
console.log(`Wrote dist/gtm-workspace.html (${html.length} bytes; agent ${version.commit.slice(0, 7)}, ${Object.keys(files).length} instruction files)`);
