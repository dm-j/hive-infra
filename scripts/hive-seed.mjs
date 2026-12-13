#!/usr/bin/env node
// A tenant SEED: the owner's own working setup, kept outside every repository, applied to a new tenant so they do not retype it (docs/blank-machine-plan.md).
// Most owners have none; the defaults stand. A seed directory holds any of:
//   routing.json       the owner's PrefixRouter user routing file (extra model servers: `endpoints` and `rules`; never keys)
//   declaration.json   declaration keys to set under `deployment.` (a closed list below)
// It carries no secrets, and this refuses any file that looks as if it did. Provider keys are typed once into OneCLI as always.
//   node scripts/hive-seed.mjs check DIR       validate and print what would be applied (exit 1 when invalid)
//   node scripts/hive-seed.mjs keys DIR        one line per declaration key: <path><TAB><json value>
//   node scripts/hive-seed.mjs routing DIR     the routing file's path, or nothing
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DECLARATION_KEYS = ['digest_model', 'digest', 'digest_by_prefix', 'digest_when_paused', 'embedding_remote', 'search_transcripts', 'search_transcripts_visible', 'transcript_all_groups'];
const SECRETISH = /^(key|api_?key|token|secret|password|passwd|authorization|auth|bearer|credentials?)$/i;
const SECRET_VALUE = /(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_|-----BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._-]{16,})/;

function scan(v, path, bad) {
  if (Array.isArray(v)) v.forEach((x, i) => scan(x, `${path}[${i}]`, bad));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (SECRETISH.test(k)) bad.push(`${path}.${k}: a secret-looking field (seeds carry no secrets)`); scan(x, `${path}.${k}`, bad); }
  else if (typeof v === 'string' && SECRET_VALUE.test(v)) bad.push(`${path}: looks like a secret`);
}

export function checkRouting(r) {
  const bad = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['routing.json must be an object with `endpoints` and `rules`'];
  if (!r.endpoints || typeof r.endpoints !== 'object' || Array.isArray(r.endpoints)) bad.push('`endpoints` must be an object');
  else for (const [n, e] of Object.entries(r.endpoints)) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(n)) bad.push(`endpoint name ${JSON.stringify(n)}: lower-case letters, digits, hyphens`);
    if (!e || typeof e.target !== 'string' || !/^https?:\/\//.test(e.target)) bad.push(`endpoint ${n}: needs a target URL`);
    if (!Array.isArray(e?.shapes) || !e.shapes.length) bad.push(`endpoint ${n}: needs shapes`);
  }
  if (!Array.isArray(r.rules)) bad.push('`rules` must be a list');
  else r.rules.forEach((x, i) => { if (!x?.endpoint || !x?.match) bad.push(`rule ${i}: needs endpoint and match`); else if (r.endpoints && !(x.endpoint in r.endpoints)) bad.push(`rule ${i}: endpoint ${x.endpoint} is not defined`); });
  scan(r, 'routing', bad);
  return bad;
}

export function loadSeed(dir) {
  const d = resolve(dir), out = { routing: null, routingPath: null, keys: {}, problems: [] };
  const rp = join(d, 'routing.json');
  if (existsSync(rp)) {
    try { out.routing = JSON.parse(readFileSync(rp, 'utf8')); out.routingPath = rp; out.problems.push(...checkRouting(out.routing)); }
    catch (e) { out.problems.push(`routing.json: ${e.message}`); }
  }
  const dp = join(d, 'declaration.json');
  if (existsSync(dp)) {
    try {
      const k = JSON.parse(readFileSync(dp, 'utf8'));
      if (!k || typeof k !== 'object' || Array.isArray(k)) out.problems.push('declaration.json must be an object');
      else for (const [name, v] of Object.entries(k)) {
        if (!DECLARATION_KEYS.includes(name)) out.problems.push(`declaration.json: ${name} is not a key a seed may set (allowed: ${DECLARATION_KEYS.join(', ')})`);
        else out.keys[name] = v;
      }
      scan(k, 'declaration', out.problems);
    } catch (e) { out.problems.push(`declaration.json: ${e.message}`); }
  }
  if (!out.routing && !Object.keys(out.keys).length && !out.problems.length) out.problems.push('the seed directory has neither routing.json nor declaration.json');
  return out;
}

function main(argv) {
  const [cmd, dir] = argv;
  if (!cmd || !dir) { console.error('usage: hive-seed.mjs check|keys|routing DIR'); process.exit(64); }
  const s = loadSeed(dir);
  if (s.problems.length) { for (const p of s.problems) console.error(`seed: ${p}`); process.exit(1); }
  if (cmd === 'check') {
    if (s.routing) console.log(`routing: ${Object.keys(s.routing.endpoints).length} endpoint(s) (${Object.keys(s.routing.endpoints).join(', ')}), ${s.routing.rules.length} rule(s)`);
    for (const [k, v] of Object.entries(s.keys)) console.log(`declaration: deployment.${k} = ${JSON.stringify(v)}`);
  } else if (cmd === 'keys') { for (const [k, v] of Object.entries(s.keys)) console.log(`deployment.${k}\t${JSON.stringify(v)}`); }
  else if (cmd === 'routing') { if (s.routingPath) console.log(s.routingPath); }
  else { console.error(`unknown command ${cmd}`); process.exit(64); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
