#!/usr/bin/env node
// Checks a shim file against the conventions before it goes into the pool (docs: hive-nanoclaw-dev docs/shims.md, decisions 2026-11-24).
//   hive-shim-check.mjs <path/to/<server>/<name>_host[.ext]>...      exit 0 only when every shim passes
// It runs `<file> --help` (the shim's own self-description, the only thing it executes) and checks the name and the description contract.
// The DESCRIPTION RULE (operator, 2026-11-24): the description exists to answer "do I need to use this now?" and nothing else. It states
// when to use the tool (and when not to). What the tool does matters only as far as it answers that question; HOW it does it never belongs
// there. The checker enforces the shape (starts "Use when", one sentence or two, short) and warns on words that usually describe mechanism.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^([a-z0-9][a-z0-9_-]{0,31})_host(\.[A-Za-z0-9]+)?$/;
const SERVER = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const MAX_DESC = 300;
// Words that tend to describe mechanism rather than the decision to use the tool. A warning, not an error: a human reads it.
const MECHANISM = [/\bappends?\b/i, /\bsearch(es|ing)?\b(?! for)/i, /\breturns?\b/i, /\bby (calling|running|using|querying)\b/i, /\busing\b/i, /\bvia\b/i,
  /\bunder the hood\b/i, /\bwrapper\b/i, /\bAPI\b/, /\bCLI\b/, /\bJSON\b/, /\bendpoint\b/i, /\bwrites? (to|the)\b/i, /\bstores?\b/i];

export function checkHelp(helpText, label = 'shim') {
  const errors = [], warnings = [];
  let h;
  try { h = JSON.parse(helpText); } catch { return { errors: [`${label}: --help is not JSON`], warnings }; }
  const d = h.description;
  if (typeof d !== 'string' || !d.trim()) errors.push(`${label}: description is required`);
  else {
    if (!/^Use when\b/.test(d)) errors.push(`${label}: description must start "Use when"`);
    if (/\n/.test(d)) errors.push(`${label}: description must be one line`);
    if (d.length > MAX_DESC) errors.push(`${label}: description is ${d.length} characters (max ${MAX_DESC}); say only when to use it`);
    const hits = MECHANISM.filter((re) => re.test(d)).map((re) => d.match(re)[0]);
    if (hits.length) warnings.push(`${label}: description mentions how or what it does (${[...new Set(hits)].join(', ')}); keep only what helps decide "do I use this now?"`);
  }
  const s = h.inputSchema;
  if (!s || typeof s !== 'object' || s.type !== 'object') errors.push(`${label}: inputSchema must be an object schema`);
  else {
    const props = s.properties && typeof s.properties === 'object' ? s.properties : {};
    if (!Object.keys(props).length) warnings.push(`${label}: inputSchema has no properties (the agent will have to guess the arguments)`);
    for (const [k, v] of Object.entries(props)) if (!v || typeof v.description !== 'string' || !v.description.trim()) errors.push(`${label}: property "${k}" needs a description`);
    for (const r of s.required ?? []) if (!(r in props)) errors.push(`${label}: required field "${r}" is not a property`);
    if (!Array.isArray(s.required) && Object.keys(props).length) warnings.push(`${label}: no "required" list (say which arguments the agent must give)`);
  }
  if (h.timeoutMs !== undefined && !(Number.isInteger(h.timeoutMs) && h.timeoutMs >= 1000 && h.timeoutMs <= 600000)) errors.push(`${label}: timeoutMs must be 1000 to 600000`);
  return { errors, warnings };
}

export function checkShim(file) {
  const errors = [], warnings = [];
  const base = path.basename(file), server = path.basename(path.dirname(file));
  const label = `${server}/${base}`;
  const m = NAME.exec(base);
  if (!m) errors.push(`${label}: name must be <name>_host[.ext] (only _host files are shims)`);
  if (!SERVER.test(server)) errors.push(`${label}: folder (the server) must match ${SERVER}`);
  if (m && `${server}_${m[1]}`.length > 48) errors.push(`${label}: tool name ${server}_${m[1]} is over 48 characters`);
  try { fs.accessSync(file, fs.constants.X_OK); } catch { errors.push(`${label}: not executable`); return { errors, warnings }; }
  if (fs.lstatSync(file).isSymbolicLink()) errors.push(`${label}: must not be a symlink`);
  if (errors.length) return { errors, warnings };
  let out;
  try { out = execFileSync(file, ['--help'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH } }); }
  catch (e) { return { errors: [...errors, `${label}: --help failed (${e.status ?? e.code})`], warnings }; }
  const r = checkHelp(out, label);
  return { errors: [...errors, ...r.errors], warnings: [...warnings, ...r.warnings] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let bad = 0;
  for (const f of process.argv.slice(2)) {
    const { errors, warnings } = checkShim(path.resolve(f));
    if (errors.length) bad++;
    console.log(`${errors.length ? 'FAIL' : warnings.length ? 'WARN' : 'ok  '} ${f}`);
    for (const e of errors) console.log(`      error: ${e}`);
    for (const w of warnings) console.log(`      warning: ${w}`);
  }
  console.log(`shims: ${process.argv.length - 2}, failing: ${bad}`);
  process.exit(bad ? 1 : 0);
}
