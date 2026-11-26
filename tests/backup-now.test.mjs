// Tests for the on-demand backup: the root helper (hive-restic-now) and the tenant shim (backup/now), with stand-ins for systemctl.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync, rmSync, symlinkSync, readlinkSync, lstatSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../roles/hive_restic/files/hive-restic-now', import.meta.url).pathname;
const SHIM = new URL('../roles/hive_nanoclaw/files/system-shims/pool/backup/now_host', import.meta.url).pathname;
const user = userInfo().username;

function world({ systemctlRc = 0, lastSuccessAgo = null } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'now-test-'));
  const req = join(d, 'req'), state = join(d, 'state'), bin = join(d, 'bin');
  for (const x of [req, state, bin, join(req, user), join(state, user)]) mkdirSync(x, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  const last = lastSuccessAgo === null ? '' : `last_success=${now - lastSuccessAgo}\nlast_prep_rc=0\n`;
  writeFileSync(join(state, user, 'status.env'), last);
  // systemctl stand-in: records the call; "starting" the local service refreshes the status like a real backup would.
  writeFileSync(join(bin, 'systemctl'), `#!/bin/bash
echo "$@" >> "${d}/systemctl.log"
if [[ "$*" == *hive-restic-local-* ]]; then printf 'last_success=%s\\nlast_prep_rc=0\\n' "$(date +%s)" > "${state}/${user}/status.env"; fi
exit ${systemctlRc}
`);
  chmodSync(join(bin, 'systemctl'), 0o755);
  return { d, req, state, bin, now, env: { PATH: `${bin}:${process.env.PATH}`, HIVE_NOW_REQ_ROOT: req, HIVE_NOW_STATE_ROOT: state } };
}
const calls = (w) => (existsSync(join(w.d, 'systemctl.log')) ? readFileSync(join(w.d, 'systemctl.log'), 'utf8').trim().split('\n') : []);

test('root helper: consumes the request, runs the local backup, writes the result', () => {
  const w = world();
  writeFileSync(join(w.req, user, 'now'), '');
  const r = spawnSync('bash', [ROOT, user], { env: w.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(w.req, user, 'now')), 'request consumed');
  assert.deepEqual(calls(w), [`start hive-restic-local-${user}.service`]);
  const res = readFileSync(join(w.req, user, 'result'), 'utf8');
  assert.match(res, /rc=0/); assert.match(res, /ran=yes/); assert.match(res, /snapshot=\d{10}/);
  rmSync(w.d, { recursive: true, force: true });
});

test('root helper: a backup less than a minute old is not repeated', () => {
  const w = world({ lastSuccessAgo: 10 });
  spawnSync('bash', [ROOT, user], { env: w.env, encoding: 'utf8' });
  assert.deepEqual(calls(w), []);
  assert.match(readFileSync(join(w.req, user, 'result'), 'utf8'), /ran=recent/);
  rmSync(w.d, { recursive: true, force: true });
});

test('root helper: a failing backup is reported with its exit code', () => {
  const w = world({ systemctlRc: 1 });
  spawnSync('bash', [ROOT, user], { env: w.env, encoding: 'utf8' });
  assert.match(readFileSync(join(w.req, user, 'result'), 'utf8'), /rc=1/);
  rmSync(w.d, { recursive: true, force: true });
});

test('root helper: a symlink planted as the result is replaced, never followed', () => {
  const w = world();
  const victim = join(w.d, 'victim'); writeFileSync(victim, 'untouched');
  symlinkSync(victim, join(w.req, user, 'result'));
  spawnSync('bash', [ROOT, user], { env: w.env, encoding: 'utf8' });
  assert.equal(readFileSync(victim, 'utf8'), 'untouched');
  assert.ok(!lstatSync(join(w.req, user, 'result')).isSymbolicLink());
  rmSync(w.d, { recursive: true, force: true });
});

test('root helper: refuses a name that is not a plain account name', () => {
  const w = world();
  const r = spawnSync('bash', [ROOT, '../etc'], { env: w.env, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  rmSync(w.d, { recursive: true, force: true });
});

// The shim, with the root side played by a helper process that answers a request the way the path unit would.
function shimRun(w, extra = {}) {
  const env = { ...w.env, HIVE_SHIM_TEST_PATH: w.env.PATH, HIVE_NOW_HOME: join(w.d, 'home'), HIVE_NOW_WAIT_SECONDS: '10', ...extra };
  mkdirSync(env.HIVE_NOW_HOME, { recursive: true });
  return env;
}
function answerer(w) {
  const script = `for i in $(seq 1 40); do if [ -e "${w.req}/${user}/now" ]; then bash "${ROOT}" ${user}; exit 0; fi; sleep 0.25; done`;
  return spawn('bash', ['-c', script], { env: w.env, stdio: 'ignore' });
}
const runShim = (env) => new Promise((resolve) => {
  const p = spawn('bash', [SHIM, '{}'], { env, encoding: 'utf8' }); let out = '';
  p.stdout.on('data', (c) => (out += c)); p.on('close', (code) => resolve({ code, out }));
});

test('shim: local backup done, off-site not set up', async () => {
  const w = world(); const env = shimRun(w); const a = answerer(w);
  const r = await runShim(env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Local backup: saved at/);
  assert.match(r.out, /Off-site backup: not set up/);
  a.kill(); rmSync(w.d, { recursive: true, force: true });
});

test('shim: with a remote configured the off-site service is started and reported', async () => {
  const w = world(); const env = shimRun(w); const a = answerer(w);
  const cfg = join(env.HIVE_NOW_HOME, '.config/hive-backup'); mkdirSync(cfg, { recursive: true }); writeFileSync(join(cfg, 'remote.env'), 'X=1\n');
  const st = join(env.HIVE_NOW_HOME, '.local/state/hive-backup'); mkdirSync(st, { recursive: true }); writeFileSync(join(st, 'status.env'), `last_success=${Math.floor(Date.now() / 1000)}\n`);
  const r = await runShim(env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Off-site backup: saved at/);
  assert.ok(calls(w).some((c) => c === 'start hive-restic-remote.service' || c.endsWith('hive-restic-remote.service')));
  a.kill(); rmSync(w.d, { recursive: true, force: true });
});

test('shim: a failed local backup tells the owner to contact the administrator and exits non-zero', async () => {
  const w = world({ systemctlRc: 1 }); const env = shimRun(w); const a = answerer(w);
  const r = await runShim(env);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /Local backup: FAILED/);
  a.kill(); rmSync(w.d, { recursive: true, force: true });
});

test('shim: no answer within the wait is reported, not hung', async () => {
  const w = world(); const env = shimRun(w, { HIVE_NOW_WAIT_SECONDS: '2' });
  const r = await runShim(env);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /no answer within 2 seconds/);
  rmSync(w.d, { recursive: true, force: true });
});

test('shim: --help is the self-description (a Use-when sentence, no arguments)', () => {
  const r = spawnSync('bash', [SHIM, '--help'], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  assert.match(j.description, /^Use when /);
  assert.deepEqual(j.inputSchema.properties, {});
  assert.ok(j.timeoutMs >= 300000 && j.timeoutMs <= 600000);
});

test('shim: if the request cannot be written it fails at once instead of waiting', async () => {
  const w = world(); const env = shimRun(w, { HIVE_NOW_WAIT_SECONDS: '30' });
  chmodSync(join(w.req, user), 0o500); // a read-only request directory, as under a sandboxed service
  const t0 = Date.now();
  const r = await runShim(env);
  chmodSync(join(w.req, user), 0o700);
  assert.notEqual(r.code, 0);
  assert.ok(Date.now() - t0 < 5000, 'returned quickly');
  rmSync(w.d, { recursive: true, force: true });
});
