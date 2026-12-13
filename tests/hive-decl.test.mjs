// Tests for scripts/hive-decl.mjs: changing a tenant's declaration (its manifest) with an archive of every previous version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { change, rollback, listArchive, pathProblem } from '../scripts/hive-decl.mjs';

const SCRIPT = new URL('../scripts/hive-decl.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const decl = () => ({ format: 1, deployment: { name: 'maple', uid: 1001, gid: 1001, home: '/home/maple', subid_start: 100000, subid_count: 65536, owner: { id: 'own-x' }, digest: true }, stack: { account: 'maple', prefixrouter_port: 8787 } });
function world() { const d = mkdtempSync(join(tmpdir(), 'decl-')); writeFileSync(join(d, 'maple.json'), JSON.stringify(decl(), null, 2) + '\n'); return d; }
const read = (d) => JSON.parse(readFileSync(join(d, 'maple.json'), 'utf8'));
const at = (n) => new Date(Date.UTC(2026, 11, 13, 12, 0, n));

test('set changes one value and archives the previous version first', () => {
  const d = world();
  const r = change(d, 'maple', 'deployment.web', { port: 8480 }, { now: at(0) });
  assert.deepEqual(read(d).deployment.web, { port: 8480 });
  assert.equal(r.archived, '0001-20261213T120000Z.json');
  assert.equal(JSON.parse(readFileSync(join(d, '.archive', 'maple', r.archived), 'utf8')).deployment.web, undefined);
  rmSync(d, { recursive: true, force: true });
});

test('the archive grows, never shrinks, and numbers climb', () => {
  const d = world();
  change(d, 'maple', 'deployment.digest', false, { now: at(0) });
  change(d, 'maple', 'deployment.digest', true, { now: at(1) });
  change(d, 'maple', 'deployment.digest_model', 'a=>b', { now: at(2) });
  assert.deepEqual(listArchive(d, 'maple').map((f) => parseInt(f, 10)), [1, 2, 3]);
  rmSync(d, { recursive: true, force: true });
});

test('rollback restores a version, and archives the one it replaced (so it is undoable)', () => {
  const d = world();
  change(d, 'maple', 'deployment.digest_model', 'a=>b', { now: at(0) });
  change(d, 'maple', 'deployment.digest_model', 'c', { now: at(1) });
  assert.equal(read(d).deployment.digest_model, 'c');
  const r = rollback(d, 'maple', 2, { now: at(2) });       // archive 2 = the state with a=>b
  assert.equal(read(d).deployment.digest_model, 'a=>b');
  assert.equal(listArchive(d, 'maple').length, 3);
  assert.equal(JSON.parse(readFileSync(join(d, '.archive', 'maple', r.archived), 'utf8')).deployment.digest_model, 'c');
  rmSync(d, { recursive: true, force: true });
});

test('identities and the owner id can never be changed; paths are checked', () => {
  for (const p of ['deployment.name', 'deployment.uid', 'deployment.subid_start', 'deployment.owner.id', 'deployment.owner', 'stack.account', 'format', 'deployment', 'deployment.a b', '../x']) {
    assert.ok(pathProblem(p), p);
  }
  assert.equal(pathProblem('deployment.web'), null);
  assert.equal(pathProblem('deployment.owner.display_name'), null);
  const d = world();
  assert.throws(() => change(d, 'maple', 'deployment.uid', 5), /never change/);
  assert.equal(read(d).deployment.uid, 1001);
  assert.equal(existsSync(join(d, '.archive')), false, 'a refused change archives nothing');
  rmSync(d, { recursive: true, force: true });
});

test('a recipe must be one that exists', () => {
  const d = world();
  assert.throws(() => change(d, 'maple', 'deployment.recipe', 'nope', { recipes: ['hive-base'] }), /recipe must be one of/);
  change(d, 'maple', 'deployment.recipe', 'hive-base', { recipes: ['hive-base'] });
  assert.equal(read(d).deployment.recipe, 'hive-base');
  rmSync(d, { recursive: true, force: true });
});

test('the tenant loader ignores the archive folder (only <name>.json files in the directory itself are tenants)', () => {
  const d = world(); change(d, 'maple', 'deployment.digest', false);
  assert.deepEqual(readdirSync(d).filter((f) => f.endsWith('.json')), ['maple.json']);
  rmSync(d, { recursive: true, force: true });
});

test('command line: set, history, show, rollback, and a clear refusal', () => {
  const d = world();
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a, '--dir', d], { encoding: 'utf8' });
  let r = run('set', 'maple', 'deployment.web', '{"port":8481}');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Nothing is applied/);
  assert.match(run('history', 'maple').stdout, /^1\t/);
  assert.match(run('show', 'maple').stdout, /8481/);
  assert.equal(run('rollback', 'maple').status, 0);
  assert.equal(read(d).deployment.web, undefined);
  r = run('set', 'maple', 'deployment.uid', '5'); assert.equal(r.status, 1); assert.match(r.stderr, /never change/);
  r = run('set', 'maple', 'deployment.web', 'not json'); assert.equal(r.status, 1); assert.match(r.stderr, /JSON/);
  r = run('set', '../etc', 'deployment.web', '1'); assert.equal(r.status, 1);
  rmSync(d, { recursive: true, force: true });
});

test('channels must be a list of channels the host catalogue has', () => {
  const d = world();
  assert.throws(() => change(d, 'maple', 'deployment.channels', ['nope'], { channels: ['telegram'] }), /channels must be/);
  assert.throws(() => change(d, 'maple', 'deployment.channels', 'telegram', { channels: ['telegram'] }), /channels must be/);
  change(d, 'maple', 'deployment.channels', ['telegram'], { channels: ['telegram'] });
  assert.deepEqual(read(d).deployment.channels, ['telegram']);
  rmSync(d, { recursive: true, force: true });
});
