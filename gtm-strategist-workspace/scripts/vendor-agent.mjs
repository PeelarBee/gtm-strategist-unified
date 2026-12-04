// Copies a pinned, hash-verified snapshot of the GTM Strategist agent's
// Markdown instructions into app/agent/vendor/. The app only ever reads
// instructions from that vendored copy: never from a URL at runtime.
//
// Usage: node scripts/vendor-agent.mjs <path-to-repo-checkout>
// The checkout must be at a known commit; its SOURCE-MANIFEST.json hashes
// are verified for every archived source file.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(process.argv[2] || path.join(here, '..', '..'));
const out = path.join(here, '..', 'agent', 'vendor');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD']).toString().trim();
const remote = execFileSync('git', ['-C', repo, 'config', '--get', 'remote.origin.url']).toString().trim();

const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'SOURCE-MANIFEST.json'), 'utf8'));
const expected = new Map(manifest.map((e) => [e.path, e.sha256]));

// Entry-point files written for the unified agent + every Markdown source.
const files = ['README.md', 'SKILL.md', 'FRAMEWORK.md', 'LIBRARY.md', 'COMPATIBILITY.md',
  ...manifest.map((e) => e.path).filter((p) => p.endsWith('.md'))];

fs.rmSync(out, { recursive: true, force: true });
const record = [];
for (const rel of files) {
  const buf = fs.readFileSync(path.join(repo, rel));
  const hash = sha256(buf);
  if (expected.has(rel) && expected.get(rel) !== hash) {
    throw new Error(`Hash mismatch for ${rel}: manifest ${expected.get(rel)} vs ${hash}`);
  }
  const dest = path.join(out, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  record.push({ path: rel, sha256: hash, bytes: buf.length, manifestVerified: expected.has(rel) });
}
const version = { upstream: remote, commit, vendoredAt: new Date().toISOString(), files: record };
fs.writeFileSync(path.join(out, 'VERSION.json'), JSON.stringify(version, null, 2) + '\n');
console.log(`Vendored ${record.length} files from ${remote} @ ${commit.slice(0, 7)} ` +
  `(${record.filter((r) => r.manifestVerified).length} verified against SOURCE-MANIFEST.json)`);
