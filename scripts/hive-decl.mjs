#!/usr/bin/env node
// A tenant's declaration (/etc/hive/tenants.d/<tenant>.json) is its manifest: what the next apply builds. This is the only sanctioned way to change one.
//   hive-decl.mjs show <tenant>
//   hive-decl.mjs history <tenant>
//   hive-decl.mjs set <tenant> <path> <json-value>      e.g. set maple deployment.web '{"port":8480}'    (paths start with deployment. or stack.)
//   hive-decl.mjs unset <tenant> <path>
//   hive-decl.mjs rollback <tenant> [seq]                restore an archived version (default: the latest); the current one is archived first
// Every change first copies the current file to <dir>/.archive/<tenant>/<seq>-<UTC time>.json (append-only: nothing here deletes an archive).
// It changes the DECLARATION only; nothing is applied (the operator runs a dry run and then the apply).
// Options: --dir <tenants dir> (default /etc/hive/tenants.d), --recipes a,b (the recipe names that exist; `deployment.recipe` must be one of them).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const FROZEN = new Set(['format', 'deployment.name', 'deployment.uid', 'deployment.gid', 'deployment.home', 'deployment.subid_start', 'deployment.subid_count', 'deployment.owner.id', 'stack.account']);
const NAME_RE = /^[a-z][a-z0-9]{1,23}$/;

export function pathProblem(p) {
  if (!/^(deployment|stack)(\.[A-Za-z0-9_-]+)+$/.test(p)) return `the path must start with deployment. or stack. and use letters, digits, _ and - (got ${JSON.stringify(p)})`;
  for (const f of FROZEN) if (p === f || p.startsWith(f + '.') || f.startsWith(p + '.')) return `${f} must never change once applied (account ids and the owner id are fixed for the life of the tenant)`;
  return null;
}

export function getAt(obj, p) { return p.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }
export function setAt(obj, p, value) {
  const keys = p.split('.'); let o = obj;
  for (const k of keys.slice(0, -1)) { if (o[k] === undefined) o[k] = {}; if (typeof o[k] !== 'object' || o[k] === null || Array.isArray(o[k])) throw new Error(`${k} is not an object here`); o = o[k]; }
  const last = keys.at(-1);
  if (value === undefined) delete o[last]; else o[last] = value;
}

const file = (dir, t) => path.join(dir, `${t}.json`);
const archDir = (dir, t) => path.join(dir, '.archive', t);
export function listArchive(dir, t) {
  try { return fs.readdirSync(archDir(dir, t)).filter((f) => /^\d{4,}-\d{8}T\d{6}Z\.json$/.test(f)).sort(); } catch { return []; }
}
function stamp(now) { return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); }

export function archive(dir, t, now = new Date()) {
  const prev = listArchive(dir, t).at(-1);
  const seq = prev ? parseInt(prev, 10) + 1 : 1;
  fs.mkdirSync(archDir(dir, t), { recursive: true, mode: 0o700 });
  const name = `${String(seq).padStart(4, '0')}-${stamp(now)}.json`;
  fs.copyFileSync(file(dir, t), path.join(archDir(dir, t), name), fs.constants.COPYFILE_EXCL);
  fs.chmodSync(path.join(archDir(dir, t), name), 0o600);
  return name;
}

function load(dir, t) {
  if (!NAME_RE.test(t)) throw new Error(`not a tenant name: ${t}`);
  let d; try { d = JSON.parse(fs.readFileSync(file(dir, t), 'utf8')); } catch (e) { throw new Error(`cannot read ${file(dir, t)}: ${e.message}`); }
  return d;
}
function check(d, t, recipes, channels) {
  if (d.format !== 1 || d.deployment?.name !== t || d.stack?.account !== t) throw new Error('the result would not be a valid declaration for this tenant');
  const r = d.deployment.recipe;
  if (r !== undefined && (typeof r !== 'string' || (recipes && !recipes.includes(r)))) throw new Error(`recipe must be one of: ${recipes ? recipes.join(', ') : '(unknown)'}`);
  const c = d.deployment.channels;
  if (c !== undefined && (!Array.isArray(c) || c.some((x) => typeof x !== 'string' || (channels && !channels.includes(x))))) throw new Error(`channels must be a list drawn from: ${channels ? channels.join(', ') : '(unknown)'}`);
}
function write(dir, t, d) {
  const tmp = path.join(dir, `.${t}.json.tmp`);
  const mode = fs.statSync(file(dir, t)).mode & 0o777;
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', { mode });
  fs.renameSync(tmp, file(dir, t));
}
const short = (v) => { const s = JSON.stringify(v); return s === undefined ? '(not set)' : s.length > 160 ? s.slice(0, 157) + '...' : s; };

export function change(dir, t, p, value, { recipes, channels, now = new Date() } = {}) {
  const bad = pathProblem(p); if (bad) throw new Error(bad);
  const d = load(dir, t);
  const old = getAt(d, p);
  setAt(d, p, value);
  check(d, t, recipes, channels);
  const kept = archive(dir, t, now);
  write(dir, t, d);
  return { archived: kept, path: p, was: old, now: value };
}

export function rollback(dir, t, seq, { now = new Date() } = {}) {
  const list = listArchive(dir, t);
  if (!list.length) throw new Error(`no archived versions for ${t}`);
  const pick = seq === undefined ? list.at(-1) : list.find((f) => parseInt(f, 10) === Number(seq));
  if (!pick) throw new Error(`no archived version ${seq} (have ${list.map((f) => parseInt(f, 10)).join(', ')})`);
  const d = JSON.parse(fs.readFileSync(path.join(archDir(dir, t), pick), 'utf8'));
  check(d, t, undefined);
  const kept = archive(dir, t, now);
  write(dir, t, d);
  return { restored: pick, archived: kept };
}

function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
  const dir = opt('--dir') || '/etc/hive/tenants.d';
  const recipes = opt('--recipes')?.split(',').filter(Boolean);
  const channels = opt('--channels')?.split(',').filter(Boolean);
  const [cmd, t, a, b] = argv;
  const done = 'Declared only. Nothing is applied: run `scripts/hive-trial plan`, then apply with the operator\'s go-ahead.';
  try {
    if (!cmd || !t) throw new Error('usage: hive-decl.mjs show|history|set|unset|rollback <tenant> ...');
    if (cmd === 'show') { process.stdout.write(JSON.stringify(load(dir, t), null, 2) + '\n'); return; }
    if (cmd === 'history') {
      const l = listArchive(dir, t);
      process.stdout.write(l.length ? l.map((f) => `${parseInt(f, 10)}\t${f.slice(5, 20)}\t${f}`).join('\n') + '\n' : `No archived versions of ${t} (it has not been changed with hive-decl yet).\n`);
      return;
    }
    if (cmd === 'set') {
      if (a === undefined || b === undefined) throw new Error('usage: set <tenant> <path> <json-value>');
      let v; try { v = JSON.parse(b); } catch { throw new Error('the value must be JSON (a string needs quotes: \'"text"\')'); }
      const r = change(dir, t, a, v, { recipes, channels });
      process.stdout.write(`${a}: ${short(r.was)}  ->  ${short(r.now)}\nPrevious version archived as ${r.archived}\n${done}\n`); return;
    }
    if (cmd === 'unset') {
      if (a === undefined) throw new Error('usage: unset <tenant> <path>');
      const r = change(dir, t, a, undefined, { recipes, channels });
      process.stdout.write(`${a}: ${short(r.was)}  ->  (removed)\nPrevious version archived as ${r.archived}\n${done}\n`); return;
    }
    if (cmd === 'rollback') {
      const r = rollback(dir, t, a);
      process.stdout.write(`Restored ${r.restored}; the version it replaced is archived as ${r.archived} (so this is undoable too).\n${done}\n`); return;
    }
    throw new Error(`unknown command ${cmd}`);
  } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(1); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
