#!/usr/bin/env node
// Fails (exit 1) if a tracked file or commit message holds a secret, or if an
// env/key file is tracked. Prints locations, never the secret values.
// Run before every commit and in CI:  node scripts/check-secrets.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { findSecrets, redactPreview } from './lib/secret-shapes.mjs';

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const errors = [];
let files = [];
try { files = git(['ls-files', '-z']).split('\0').filter(Boolean); } catch {
  console.error('check-secrets: not a git repository (run it from the repo root).'); process.exit(2);
}
const NEVER = /(^|\/)\.env$|(^|\/)\.env\.(?!example$)[^/]+$|\.(pem|key|p12|jks|keystore)$|(^|\/)keystore\/|(^|\/)id_(rsa|ed25519)/i;
const SKIP = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum)$|(^|\/)(node_modules|lib\/forge-std|lib\/openzeppelin[^/]*)\//;
const lineOf = (t, i) => t.slice(0, i).split('\n').length;

for (const f of files) {
  if (NEVER.test(f)) errors.push(`${f}: tracked env or key file`);
  if (SKIP.test(f)) continue;
  let st; try { st = statSync(f); } catch { continue; }
  if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
  const buf = readFileSync(f); if (buf.includes(0)) continue;
  const text = buf.toString('utf8');
  for (const h of findSecrets(text)) errors.push(`${f}:${lineOf(text, h.index)}: ${h.label}: ${redactPreview(text.substr(h.index, h.length))}`);
}
let log = ''; try { log = git(['log', '--all', '--format=%H%x00%B%x01']); } catch { /* no commits yet */ }
for (const entry of log.split('\x01')) {
  const [hash, body = ''] = entry.trim().split('\0');
  if (hash) for (const h of findSecrets(body)) errors.push(`commit ${hash.slice(0, 8)}: ${h.label} in message`);
}
for (const e of errors) console.log(`ERROR ${e}`);
console.log(`check-secrets: ${files.length} tracked files, ${errors.length} error(s).`);
process.exit(errors.length ? 1 : 0);
