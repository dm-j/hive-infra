import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const m = await import(join(dirname(fileURLToPath(import.meta.url)), '../scripts/hive-setup-status.mjs'));
const by = (items, id) => items.find((i) => i.id === id);
const lumen = { folder: 'lumen', name: 'Lumen', wirings: [{ channel_type: 'cli', platform_id: 'local' }] };

test('a blank deployment has everything to do and says what', () => {
  const items = m.buildStatus({ dep: { name: 'x' } });
  assert.equal(items.filter((i) => i.done).length, 1, 'only "no requests waiting" holds');
  assert.ok(by(items, 'agents').next.includes('concierge'));
});
test('the nanotest shape: assistant yes, chat app no, memory off', () => {
  const dep = { name: 'nanotest', nanoclaw: true, agents: [lumen], manager: true, manager_paused: true, ssh_keys: [{ access: 'files' }] };
  const items = m.buildStatus({ dep, probe: { socket: true, agents_rc: 0 } });
  assert.ok(by(items, 'running').done && by(items, 'agents').done && by(items, 'assistant').done && by(items, 'login').done);
  assert.ok(!by(items, 'channel').done && !by(items, 'memory').done && !by(items, 'concierge').done);
});
test('a channel wiring counts, a cli wiring does not', () => {
  const dep = { name: 't', agents: [{ ...lumen, wirings: [{ channel_type: 'telegram', platform_id: '1' }] }] };
  assert.ok(by(m.buildStatus({ dep }), 'channel').done);
  assert.ok(!by(m.buildStatus({ dep: { name: 't', agents: [lumen] } }), 'channel').done);
});
test('requests waiting and invalid are reported', () => {
  const items = m.buildStatus({ dep: { name: 't' }, probe: { requests_valid: 2, requests_invalid: 1 } });
  assert.ok(!by(items, 'requests').done);
  assert.ok(by(items, 'requests').next.includes('invalid'));
});
test('the owner view says nothing about the host', () => {
  const dep = { name: 'secretname', nanoclaw: true, agents: [lumen], ssh_keys: [{ access: 'files' }] };
  const text = m.renderOwner(dep, m.buildStatus({ dep }), '2026-11-24');
  assert.ok(text.includes('2026-11-24') && text.includes('No chat app is set up yet'));
  for (const leak of ['secretname', 'ssh', 'SSH', 'Ansible', 'socket', 'host_vars', '/home']) assert.ok(!text.includes(leak), leak);
});
