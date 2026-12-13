// Tests for roles/hive_restic/files: hive-restic-prep (real sqlite3) and hive-restic-run (a stub restic that records its arguments).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PREP = new URL('../roles/hive_restic/files/hive-restic-prep', import.meta.url).pathname;
const RUN = new URL('../roles/hive_restic/files/hive-restic-run', import.meta.url).pathname;

function scratch() { return mkdtempSync(join(tmpdir(), 'restic-test-')); }

function stubRestic(dir, { catRc = 0, backupRc = 0, checkRc = 0 } = {}) {
  const p = join(dir, 'restic');
  writeFileSync(p, `#!/bin/bash
echo "$@" >> "${dir}/calls.log"
case "$1" in
  cat) exit ${catRc};;
  backup) cat "$3" > "${dir}/backup-list.txt"; exit ${backupRc};;
  check) exit ${checkRc};;
  init) mkdir -p "${dir}/inited"; exit 0;;
  *) exit 0;;
esac
`);
  chmodSync(p, 0o755);
  return p;
}

function runEnv(dir, extra = {}) {
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(join(dir, 'include'), `${dir}/exists\n${dir}/missing\n# comment\n`);
  mkdirSync(join(dir, 'exists'));
  writeFileSync(join(dir, 'exclude'), '*.db\n');
  writeFileSync(join(dir, 'pass'), 'x\n');
  return {
    PATH: process.env.PATH,
    HIVE_RESTIC_MODE: 'local', HIVE_RESTIC_TENANT: 't1',
    HIVE_RESTIC_INCLUDE: join(dir, 'include'), HIVE_RESTIC_EXCLUDE: join(dir, 'exclude'), HIVE_RESTIC_STATE: join(dir, 'state'),
    RESTIC_REPOSITORY: join(dir, 'repo'), RESTIC_PASSWORD_FILE: join(dir, 'pass'),
    HIVE_RESTIC_BIN: join(dir, 'restic'), ...extra,
  };
}
const run = (env) => spawnSync('bash', [RUN], { env, encoding: 'utf8' });
const status = (dir) => Object.fromEntries(readFileSync(join(dir, 'state', 'status.env'), 'utf8').trim().split('\n').map((l) => l.split('=')));

test('prep copies every database consistently, and only databases', () => {
  const d = scratch();
  mkdirSync(join(d, 'data/sub'), { recursive: true });
  for (const f of ['data/a.db', 'data/sub/b.db']) {
    const r = spawnSync('sqlite3', [join(d, f), 'create table t(x); insert into t values (42);']);
    assert.equal(r.status, 0);
  }
  writeFileSync(join(d, 'data/notes.txt'), 'hi');
  writeFileSync(join(d, 'dirs'), `${join(d, 'data')}\n${join(d, 'nonexistent')}\n`);
  const r = spawnSync('bash', [PREP, join(d, 'dirs'), join(d, 'stage')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = spawnSync('sqlite3', [join(d, 'stage', d, 'data/a.db.snap'), 'select x from t']).stdout.toString().trim();
  assert.equal(out, '42');
  assert.ok(existsSync(join(d, 'stage', d, 'data/sub/b.db.snap')));
  assert.ok(!existsSync(join(d, 'stage', d, 'data/notes.txt.snap')));
  rmSync(d, { recursive: true, force: true });
});

test('prep reports failure for a file that is not a database but still copies the rest', () => {
  const d = scratch();
  mkdirSync(join(d, 'data'));
  spawnSync('sqlite3', [join(d, 'data/good.db'), 'create table t(x);']);
  writeFileSync(join(d, 'data/bad.db'), 'this is not sqlite');
  writeFileSync(join(d, 'dirs'), `${join(d, 'data')}\n`);
  const r = spawnSync('bash', [PREP, join(d, 'dirs'), join(d, 'stage')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.ok(existsSync(join(d, 'stage', d, 'data/good.db.snap')));
  rmSync(d, { recursive: true, force: true });
});

test('run backs up only paths that exist, records success, and does not prune on a weekday', () => {
  const d = scratch(); stubRestic(d);
  const r = run(runEnv(d, { HIVE_RESTIC_MAINT: '' }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(join(d, 'backup-list.txt'), 'utf8').trim(), join(d, 'exists'));
  const s = status(d);
  assert.equal(s.last_rc, '0');
  assert.ok(Number(s.last_success) > 1e9);
  rmSync(d, { recursive: true, force: true });
});

test('forced maintenance prunes with the retention and checks integrity (local)', () => {
  const d = scratch(); stubRestic(d);
  const r = run(runEnv(d, { HIVE_RESTIC_MAINT: '1', HIVE_RESTIC_KEEP_DAILY: '7' }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = readFileSync(join(d, 'calls.log'), 'utf8');
  assert.match(calls, /forget --prune --host t1 --keep-daily 7 /);
  assert.match(calls, /check --read-data-subset=5%/);
  const s = status(d); assert.equal(s.check_rc, '0');
  rmSync(d, { recursive: true, force: true });
});

test('remote mode never prunes unless the tenant allows it', () => {
  const d = scratch(); stubRestic(d);
  run(runEnv(d, { HIVE_RESTIC_MODE: 'remote', HIVE_RESTIC_MAINT: '1' }));
  assert.doesNotMatch(readFileSync(join(d, 'calls.log'), 'utf8'), /forget/);
  rmSync(d, { recursive: true, force: true });
  const e = scratch(); stubRestic(e);
  run(runEnv(e, { HIVE_RESTIC_MODE: 'remote', HIVE_RESTIC_MAINT: '1', HIVE_RESTIC_FORGET: '1' }));
  assert.match(readFileSync(join(e, 'calls.log'), 'utf8'), /forget --prune/);
  rmSync(e, { recursive: true, force: true });
});

test('a vanished repository is an error, never silently recreated (local)', () => {
  const d = scratch(); stubRestic(d, { catRc: 1 });
  const r = run(runEnv(d));
  assert.equal(r.status, 1);
  assert.ok(!existsSync(join(d, 'inited')));
  assert.equal(status(d).last_rc, '1');
  rmSync(d, { recursive: true, force: true });
});

test('remote init happens only when the tenant asked for it, once', () => {
  const d = scratch(); stubRestic(d, { catRc: 1 });
  const initFile = join(d, 'init-requested');
  writeFileSync(initFile, '');
  const r = run(runEnv(d, { HIVE_RESTIC_MODE: 'remote', HIVE_RESTIC_INIT_FILE: initFile }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(d, 'inited')));
  assert.ok(!existsSync(initFile));
  rmSync(d, { recursive: true, force: true });
});

test('restic exit 3 (files vanished) is a warning; any other failure fails the run', () => {
  const d = scratch(); stubRestic(d, { backupRc: 3 });
  assert.equal(run(runEnv(d)).status, 0);
  rmSync(d, { recursive: true, force: true });
  const e = scratch(); stubRestic(e, { backupRc: 1 });
  const r = run(runEnv(e));
  assert.equal(r.status, 1);
  assert.equal(status(e).last_rc, '1');
  assert.ok(!('last_success' in status(e)));
  rmSync(e, { recursive: true, force: true });
});

test('a failed integrity check fails the run and is recorded', () => {
  const d = scratch(); stubRestic(d, { checkRc: 1 });
  const r = run(runEnv(d, { HIVE_RESTIC_MAINT: '1' }));
  assert.equal(r.status, 1);
  assert.equal(status(d).check_rc, '1');
  rmSync(d, { recursive: true, force: true });
});

test('prep failures and a missing stage directory make the run report failure after backing up', () => {
  const d = scratch(); stubRestic(d);
  const stage = join(d, 'stage'); mkdirSync(stage);
  writeFileSync(join(stage, '.prep-failed'), '/x/y.db\n');
  const r = run(runEnv(d, { HIVE_RESTIC_STAGE: stage }));
  assert.equal(r.status, 1);
  assert.equal(status(d).last_prep_rc, '1');
  assert.ok(Number(status(d).last_success) > 1e9, 'the backup itself still ran');
  rmSync(d, { recursive: true, force: true });
  const e = scratch(); stubRestic(e);
  assert.equal(run(runEnv(e, { HIVE_RESTIC_STAGE: join(e, 'nope') })).status, 1);
  rmSync(e, { recursive: true, force: true });
  const f = scratch(); stubRestic(f); mkdirSync(join(f, 'stage'));
  assert.equal(run(runEnv(f, { HIVE_RESTIC_STAGE: join(f, 'stage') })).status, 0);
  rmSync(f, { recursive: true, force: true });
});

test('prep leaves a .prep-failed marker naming the database it could not copy', () => {
  const d = scratch(); mkdirSync(join(d, 'data'));
  writeFileSync(join(d, 'data/bad.db'), 'not sqlite');
  writeFileSync(join(d, 'dirs'), `${join(d, 'data')}\n`);
  spawnSync('bash', [PREP, join(d, 'dirs'), join(d, 'stage')]);
  assert.match(readFileSync(join(d, 'stage', '.prep-failed'), 'utf8'), /bad\.db/);
  rmSync(d, { recursive: true, force: true });
});

test('local run publishes the last good time where the tenant can read it, and a failed run does not', () => {
  const d = scratch(); stubRestic(d);
  const pub = join(d, 'pub'); mkdirSync(pub);
  const env = runEnv(d, { HIVE_RESTIC_PUBLISH_DIR: pub });
  assert.equal(run(env).status, 0);
  const got = readFileSync(join(pub, 'last-success'), 'utf8');
  assert.match(got, /^last_success=\d{10}\n$/);
  assert.equal(got.trim().split('=')[1], status(d).last_success);
  rmSync(join(pub, 'last-success'));
  stubRestic(d, { backupRc: 1 });
  assert.equal(run(env).status, 1);
  assert.ok(!existsSync(join(pub, 'last-success')), 'a failed backup publishes nothing');
});

test('a symlink planted at the published name is replaced, never followed', () => {
  const d = scratch(); stubRestic(d);
  const pub = join(d, 'pub'); mkdirSync(pub);
  writeFileSync(join(d, 'victim'), 'keep me\n');
  spawnSync('ln', ['-s', join(d, 'victim'), join(pub, 'last-success')]);
  assert.equal(run(runEnv(d, { HIVE_RESTIC_PUBLISH_DIR: pub })).status, 0);
  assert.equal(readFileSync(join(d, 'victim'), 'utf8'), 'keep me\n');
  assert.match(readFileSync(join(pub, 'last-success'), 'utf8'), /last_success=\d+/);
});

test('remote mode never publishes', () => {
  const d = scratch(); stubRestic(d);
  const pub = join(d, 'pub'); mkdirSync(pub);
  assert.equal(run(runEnv(d, { HIVE_RESTIC_PUBLISH_DIR: pub, HIVE_RESTIC_MODE: 'remote' })).status, 0);
  assert.ok(!existsSync(join(pub, 'last-success')));
});
