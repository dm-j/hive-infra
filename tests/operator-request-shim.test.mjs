// Tests for the Concierge's request_operator shim (operator/request): format, hostile input, fixed target, limits, and agreement with
// the host-side validator (scripts/hive-requests.mjs) so the two cannot drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, symlinkSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const SHIM = join(here, '../roles/hive_nanoclaw/files/system-shims/pool/operator/request_host');
const require = createRequire(import.meta.url);
const shim = require(SHIM);
const { validateRequest } = await import(pathToFileURL(join(here, '../scripts/hive-requests.mjs')).href);
const { checkShim, checkHelp } = await import(pathToFileURL(join(here, '../scripts/hive-shim-check.mjs')).href);

const agent = { kind: 'agent', summary: 'Create Lumen.', details: { folder: 'lumen', name: 'Lumen', timezone: 'America/Chicago', about: 'Day-to-day help.' } };
const NOW = new Date('2026-12-20T16:00:00Z');
const tmp = () => mkdtempSync(join(tmpdir(), 'req-'));
const run = (args, dir) => spawnSync(process.execPath, [SHIM, JSON.stringify(args)], { env: { ...process.env, HIVE_REQUESTS_DIR: dir }, encoding: 'utf8' });

test('--help passes the shim checker', () => {
  assert.deepEqual(checkHelp(JSON.stringify(shim.HELP), 'operator/request_host'), { errors: [], warnings: [] });
  if (process.platform !== 'win32') assert.deepEqual(checkShim(SHIM).errors, []);   // runs the file itself (a shebang script needs a POSIX host)
});

test('a valid agent request is written once, to the fixed folder, and the host validator accepts it', () => {
  const dir = join(tmp(), 'requests');
  const name = shim.file(agent, { HIVE_REQUESTS_DIR: dir }, NOW);
  assert.equal(name, '20261220-agent-lumen.json');
  const raw = readFileSync(join(dir, name), 'utf8');
  assert.deepEqual(validateRequest(name, raw).errors, []);
  assert.equal(JSON.parse(raw).created, '2026-12-20T16:00:00.000Z');
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, name)).mode & 0o777, 0o664);
});

test('the same request twice makes a second file, never overwrites', () => {
  const dir = join(tmp(), 'requests');
  const a = shim.file(agent, { HIVE_REQUESTS_DIR: dir }, NOW), b = shim.file(agent, { HIVE_REQUESTS_DIR: dir }, NOW);
  assert.notEqual(a, b);
  assert.equal(readdirSync(dir).length, 2);
});

test('every kind validates and agrees with the host validator', () => {
  const samples = [
    agent,
    { kind: 'channel', summary: 'Telegram.', details: { channel: 'telegram', who_may_talk: ['David'] } },
    { kind: 'timezone', summary: 'Travelling.', details: { timezone: 'Europe/London' } },
    { kind: 'capability', summary: 'A journal.', details: { agent: 'lumen', goal: 'Keep a daily journal.' } },
    { kind: 'other', summary: 'Something.', details: { text: 'Please look at the backups.' } },
    // invalid ones: the two validators must reject them too
    { kind: 'agent', summary: 'x', details: { folder: 'Lumen', name: 'L', timezone: 'Chicago', about: 'a' } },
    { kind: 'agent', summary: 'x', details: { folder: 'lumen', name: 'L', timezone: 'America/Chicago', about: 'a', extra: 1 } },
    { kind: 'shell', summary: 'x', details: {} },
    { kind: 'other', summary: 'x', details: { text: 'a'.repeat(2001) } },
    { kind: 'timezone', summary: 'x', details: { timezone: 'Not a zone' } },
  ];
  for (const s of samples) {
    const mine = shim.validate({ version: 1, ...s });
    const host = validateRequest('20261220-x.json', JSON.stringify({ version: 1, ...s })).errors;
    assert.equal(mine.length === 0, host.length === 0, `validators disagree on ${JSON.stringify(s)}: ${mine} | ${host}`);
  }
});

test('a secret-looking value is refused and never echoed', () => {
  const dir = join(tmp(), 'requests');
  const secret = 'sk-' + 'a1B2c3D4'.repeat(4);
  const r = run({ kind: 'other', summary: 'Use this key.', details: { text: `my key is ${secret}` } }, dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /looks like a secret/);
  assert.ok(!r.stderr.includes(secret) && !r.stdout.includes(secret));
  assert.ok(!existsSync(dir) || readdirSync(dir).length === 0);
});

test('hostile input is refused: a path in the folder, unknown fields, wrong types, oversize, not JSON', () => {
  const dir = join(tmp(), 'requests');
  for (const bad of [
    { ...agent, path: '../../etc/passwd' },
    { kind: 'agent', summary: 'x', details: { ...agent.details, folder: '../../x' } },
    { kind: 'other', summary: 5, details: { text: 'x' } },
    { kind: 'other', summary: 'x', details: 'text' },
    { kind: 'other', summary: 'x'.repeat(301), details: { text: 'x' } },
    { kind: 'other', summary: 'x', details: { text: 'x'.repeat(3000) } },
    null, [], 'string',
  ]) {
    const r = run(bad, dir);
    assert.equal(r.status, 1, JSON.stringify(bad)?.slice(0, 60));
  }
  assert.equal(spawnSync(process.execPath, [SHIM, 'not json'], { env: { ...process.env, HIVE_REQUESTS_DIR: dir } }).status, 1);
  assert.ok(!existsSync(dir) || readdirSync(dir).length === 0);
});

test('the target folder cannot be chosen by the caller and a symlinked folder is refused', () => {
  const base = tmp(); const real = join(base, 'elsewhere'); mkdirSync(real);
  const link = join(base, 'requests');
  try { symlinkSync(real, link, 'dir'); } catch { return; }   // no symlink rights (Windows without developer mode): skip
  assert.throws(() => shim.file(agent, { HIVE_REQUESTS_DIR: link }, NOW), /plain folder/);
  assert.deepEqual(readdirSync(real), []);
});

test('too many waiting requests: refused with a plain message', () => {
  const dir = join(tmp(), 'requests'); mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 40; i++) writeFileSync(join(dir, `20261220-x-${i}.json`), '{}');
  assert.throws(() => shim.file(agent, { HIVE_REQUESTS_DIR: dir }, NOW), /many requests waiting/);
});

test('without NanoClaw (no state dir) it refuses rather than guessing a folder', () => {
  assert.throws(() => shim.requestsDir({}), /not run by NanoClaw/);
  assert.match(shim.requestsDir({ NANOCLAW_SHIM_STATE_DIR: '/home/lumen/nanoclaw-shims/state/concierge' }).replace(/\\/g, '/'), /\/home\/lumen\/nanoclaw\/groups\/concierge\/requests$/);
});
