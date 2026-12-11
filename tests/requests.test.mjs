// Tests for scripts/hive-requests.mjs. Run: PATH=/opt/hive/node/current/bin:$PATH node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { validateRequest, render } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../scripts/hive-requests.mjs')).href);
const base = { version: 1, kind: 'agent', summary: 'A personal assistant for Sam.', created: '2026-11-24T21:30:00Z',
  details: { folder: 'sam', name: 'Juniper', timezone: 'America/Chicago', about: 'Warm and brisk. Reminders and family planning.', quiet_hours: { from: '23:00', to: '07:00' }, others_may_use: ['Alex'] } };
const check = (o, name = '20261124-sam-agent.json') => validateRequest(name, JSON.stringify(o));

test('created is optional', () => { const { created, ...rest } = base; assert.deepEqual(check(rest).errors, []); assert.ok(check({ ...base, created: 'yesterday' }).errors.some((e) => e.includes('created'))); });
test('a good agent request passes', () => assert.deepEqual(check(base).errors, []));
test('file name, version, kind and unknown fields are enforced', () => {
  assert.ok(check(base, 'sam.json').errors.some((e) => e.includes('file name')));
  assert.ok(check({ ...base, version: 2 }).errors.some((e) => e.includes('version')));
  assert.ok(check({ ...base, kind: 'delete-everything' }).errors.some((e) => e.includes('kind')));
  assert.ok(check({ ...base, extra: 1 }).errors.some((e) => e.includes('unknown field extra')));
  assert.ok(check({ ...base, details: { ...base.details, root: true } }).errors.some((e) => e.includes('unknown field root')));
});
test('agent details are checked', () => {
  assert.ok(check({ ...base, details: { ...base.details, folder: 'Sam Smith' } }).errors.some((e) => e.includes('folder')));
  assert.ok(check({ ...base, details: { ...base.details, timezone: 'Chicago' } }).errors.some((e) => e.includes('IANA')));
  assert.ok(check({ ...base, details: { ...base.details, quiet_hours: { from: '25:00', to: '07:00' } } }).errors.some((e) => e.includes('quiet_hours')));
  assert.ok(check({ ...base, details: { ...base.details, about: 'x'.repeat(2001) } }).errors.some((e) => e.includes('about')));
});
test('other kinds', () => {
  assert.deepEqual(check({ ...base, kind: 'channel', details: { channel: 'telegram', who_may_talk: ['Sam'] } }).errors, []);
  assert.ok(check({ ...base, kind: 'channel', details: { channel: 'telegram' } }).errors.some((e) => e.includes('who_may_talk')));
  assert.deepEqual(check({ ...base, kind: 'timezone', details: { timezone: 'Europe/Lisbon' } }).errors, []);
  assert.deepEqual(check({ ...base, kind: 'other', details: { text: 'Please add a calendar.' } }).errors, []);
});
test('secret-looking text is rejected and never echoed', () => {
  const tok = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0';
  for (const bad of [tok, 'sk-abcdefghijklmnopqrstuvwx', 'ghp_' + 'a'.repeat(30), '-----BEGIN OPENSSH PRIVATE KEY-----', 'x'.repeat(40)]) {
    const res = check({ ...base, details: { ...base.details, about: `my key is ${bad}` } });
    assert.ok(res.errors.some((e) => e.includes('looks like a secret')), bad);
    assert.ok(!render('f.json', res).includes(bad), 'the value must not be printed');
  }
});
test('not JSON, and not an object', () => {
  assert.ok(validateRequest('20261124-x.json', '{nope').errors.includes('not valid JSON'));
  assert.ok(validateRequest('20261124-x.json', '[]').errors.some((e) => e.includes('object')));
});

test('capability requests', () => {
  const ok = { ...base, kind: 'capability', summary: 'Let Juniper add notes to my daily journal.', details: { agent: 'juniper', goal: 'When I say "note this", keep it in today\'s journal.', limits: 'Never anywhere else, never overwrite.', example: 'Note for today: Alex\'s recital went well.' } };
  assert.deepEqual(check(ok).errors, []);
  assert.deepEqual(check({ ...ok, details: { ...ok.details, existing: 'journal/append' } }).errors, []);
  assert.ok(check({ ...ok, details: { ...ok.details, existing: 'Journal Append' } }).errors.some((e) => e.includes('shim id')));
  assert.ok(check({ ...ok, details: { agent: 'juniper' } }).errors.some((e) => e.includes('goal')));
  assert.ok(check({ ...ok, details: { ...ok.details, agent: 'Juniper!' } }).errors.some((e) => e.includes('agent')));
});
