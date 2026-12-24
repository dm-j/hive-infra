// Tests for roles/hive_nanoclaw/files/hive-agents-reconcile.mjs against a fake ncl that keeps its state in a JSON file.
// Run: PATH=/opt/hive/node/current/bin:$PATH node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mod = await import(pathToFileURL(join(here, '../roles/hive_nanoclaw/files/hive-agents-reconcile.mjs')).href);

function fake(initial) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-recon-'));
  const state = join(dir, 'state.json');
  const calls = join(dir, 'calls.log');
  writeFileSync(state, JSON.stringify(initial));
  writeFileSync(calls, '');
  const bin = join(dir, process.platform === 'win32' ? 'ncl.cjs' : 'ncl');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2).filter((x) => x !== '--json');
const s = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));
const get = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : undefined; };
const out = (data) => { console.log(JSON.stringify({ ok: true, data })); };
const fail = (m) => { console.log(JSON.stringify({ ok: false, error: { code: 'handler-error', message: m } })); };
const cmd = a.slice(0, 2).join(' ');
const save = () => fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify(s));
if (['groups create', 'messaging-groups create', 'wirings create', 'shims grant'].includes(cmd) && !(cmd === 'groups create' && get('id') !== undefined) || a.slice(0, 3).join(' ') === 'groups config update') fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
if (cmd === 'groups create' && get('id') !== undefined) {
  const plan = (s.plans || {})[get('template')] || { changes: [{ surface: 'plugin', name: 'plugins/x', action: 'unchanged' }], report: [] };
  if (a.includes('--yes')) { fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n'); s.plans = s.plans || {}; s.plans[get('template')] = { changes: [{ surface: 'plugin', name: 'plugins/x', action: 'unchanged' }], report: [] }; save(); out({ applied: true }); }
  else out({ applied: false, ...plan });
}
else if (cmd === 'groups list') out(get('folder') ? s.groups.filter((g) => g.folder === get('folder')) : s.groups);
else if (a.slice(0, 3).join(' ') === 'groups config get') out({ timezone: (s.tz || {})[get('id')] ?? null, ...((s.cfg || {})[get('id')] || {}) });
else if (a.slice(0, 3).join(' ') === 'groups config update') { s.cfg = s.cfg || {}; const c = (s.cfg[get('id')] = s.cfg[get('id')] || {}); if (get('cli-scope') !== undefined) c.cli_scope = get('cli-scope'); if (get('provider') !== undefined) c.provider = get('provider'); if (get('model') !== undefined) c.model = get('model'); save(); out({}); }
else if (cmd === 'messaging-groups list') out(s.messagingGroups);
else if (cmd === 'wirings list') out(s.wirings);
else if (cmd === 'groups create') { const id = 'ag-' + (s.groups.length + 1); s.groups.push({ id, name: get('name'), folder: get('folder') || get('name').toLowerCase() }); save(); out({}); }
else if (cmd === 'messaging-groups create') { s.messagingGroups.push({ id: 'mg-' + (s.messagingGroups.length + 1), channel_type: get('channel-type'), platform_id: get('platform-id'), instance: get('instance') || get('channel-type'), unknown_sender_policy: get('unknown-sender-policy') || 'strict' }); save(); out({}); }
else if (cmd === 'wirings create') {
  const mg = s.messagingGroups.find((m) => m.channel_type === get('channel-type') && m.platform_id === get('platform-id'));
  const g = s.groups.find((x) => x.folder === get('agent-group'));
  if (!mg || !g) { fail('not found'); process.exit(0); }
  s.wirings.push({ id: 'w' + s.wirings.length, messaging_group_id: mg.id, agent_group_id: g.id, engage_mode: get('engage-mode') || 'pattern', engage_pattern: get('engage-pattern') ?? null, sender_scope: get('sender-scope') || 'all', ignored_message_policy: get('ignored-message-policy') || 'drop', session_mode: get('session-mode') || 'shared', threads: null, priority: Number(get('priority') || 0) });
  save(); out({});
} else if (cmd === 'shims list') out(s.shims || []);
else if (cmd === 'shims grant') {
  const g = s.groups.find((x) => x.folder === get('group')); if (!g) { fail('group not found'); process.exit(0); }
  s.shims = s.shims || []; s.shims.push({ agent_group_id: g.id, shim_id: get('shim'), state: 'active', env_keys: [] }); save(); out({ granted: true });
} else if (cmd === 'projected show') {
  const g = s.groups.find((x) => x.folder === get('group')); if (!g) { fail('group not found'); process.exit(0); }
  const p = (s.projected || {})[g.id]; out({ agent_group_id: g.id, enabled: !!p, settings: p || { n: 12, cueTurns: 5 }, configured: !!p });
} else if (cmd === 'projected enable') {
  const g = s.groups.find((x) => x.folder === get('group')); if (!g) { fail('group not found'); process.exit(0); }
  fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
  s.projected = s.projected || {}; s.projected[g.id] = { n: get('n') !== undefined ? Number(get('n')) : 12, cueTurns: 5 }; save(); out({ enabled: true });
} else fail('unknown ' + cmd);
`);
  chmodSync(bin, 0o755);
  process.env.HIVE_NCL = bin;
  return { state: () => JSON.parse(readFileSync(state, 'utf8')), calls: () => readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean) };
}

const concierge = { folder: 'concierge', name: 'Concierge', wirings: [{ channel_type: 'cli', platform_id: 'local', engage_mode: 'pattern', engage_pattern: '.', sender_scope: 'all', session_mode: 'shared' }] };
const blank = () => ({ groups: [], messagingGroups: [], wirings: [] });
const logs = () => { const l = []; return [l, (m) => l.push(m)]; };

test('projected: declared and off is switched on after the group exists; settings that differ are only reported; invalid settings are refused', () => {
  const f = fake(blank());
  const decl = [{ ...concierge, config: { provider: 'pi' }, projected: { n: 20 } }];
  const [l1, log1] = logs();
  assert.equal(mod.run({ mode: 'check', decl, dir: '.' }, log1), 1);
  assert.ok(l1.some((x) => x.startsWith('projected-off: concierge')));
  const [l2, log2] = logs();
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, log2), 0, l2.join('\n'));
  assert.ok(f.calls().some((c) => c.startsWith('projected enable --group concierge') && c.includes('--n 20')));
  const [, log3] = logs();
  assert.equal(mod.run({ mode: 'check', decl, dir: '.' }, log3), 0);
  const [l4, log4] = logs();
  assert.equal(mod.run({ mode: 'check', decl: [{ ...decl[0], projected: { n: 30 } }], dir: '.' }, log4), 1);
  assert.ok(l4.some((x) => x.includes('projected n is 20, declared 30')));
  assert.ok(mod.validateDecl([{ folder: 'a', name: 'A', projected: { n: 1 } }]).some((e) => e.includes('projected.n')));
  assert.ok(mod.validateDecl([{ folder: 'a', name: 'A', projected: { bogus: 1 } }]).some((e) => e.includes('unknown setting')));
  assert.ok(mod.validateDecl([{ folder: 'a', name: 'A', projected: true, config: { provider: 'claude' } }]).some((e) => e.includes('provider pi')));
  assert.deepEqual(mod.validateDecl([{ folder: 'a', name: 'A', projected: true, config: { provider: 'pi' } }]), []);
});

test('check on a blank host reports what is missing and changes nothing', () => {
  const f = fake(blank());
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'check', decl: [concierge], dir: '.' }, log), 1);
  assert.ok(l.some((x) => x.startsWith('missing-group: concierge')));
  assert.deepEqual(f.calls(), []);
});

test('apply creates group, messaging group and wiring, then passes; a second apply creates nothing', () => {
  const f = fake(blank());
  const [, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl: [concierge], dir: '.' }, log), 0);
  assert.equal(f.calls().length, 3);
  assert.equal(mod.run({ mode: 'apply', decl: [concierge], dir: '.' }, log), 0);
  assert.equal(f.calls().length, 3);
});

test('undeclared groups are informational and never fail or get deleted', () => {
  const f = fake({ groups: [{ id: 'ag-9', name: 'Old', folder: 'old' }], messagingGroups: [], wirings: [] });
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl: [concierge], dir: '.' }, log), 0);
  assert.ok(l.some((x) => x === 'undeclared: old'));
  assert.ok(f.state().groups.some((g) => g.folder === 'old'));
});

test('drift on an existing wiring is reported, never changed', () => {
  const f = fake({
    groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }],
    messagingGroups: [{ id: 'mg-1', channel_type: 'cli', platform_id: 'local', instance: 'cli', unknown_sender_policy: 'public' }],
    wirings: [{ id: 'w0', messaging_group_id: 'mg-1', agent_group_id: 'ag-1', engage_mode: 'pattern', engage_pattern: '.', sender_scope: 'known', ignored_message_policy: 'drop', session_mode: 'shared', threads: null, priority: 0 }],
  });
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl: [concierge], dir: '.' }, log), 1);
  assert.ok(l.some((x) => x.includes('drift') && x.includes('sender_scope is known')));
  assert.deepEqual(f.calls(), []);
});

test('timezone drift is reported only when declared', () => {
  fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], tz: { 'ag-1': 'UTC' } });
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'check', decl: [{ folder: 'concierge', name: 'Concierge', timezone: 'America/Chicago' }], dir: '.' }, log), 1);
  assert.ok(l.some((x) => x.includes('timezone is UTC, declared America/Chicago')));
  const [l2, log2] = logs();
  assert.equal(mod.run({ mode: 'check', decl: [{ folder: 'concierge', name: 'Concierge' }], dir: '.' }, log2), 0, l2.join());
});

test('a bad declaration is refused before any ncl call', () => {
  const f = fake(blank());
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl: [{ folder: 'Bad Folder', name: '' }, { folder: 'x', name: 'X', wirings: [{ channel_type: 'cli' }] }], dir: '.' }, log), 2);
  assert.ok(l.length >= 3);
  assert.deepEqual(f.calls(), []);
});

test('declared config is set at creation, checked afterwards, and drift on an existing group is only reported', () => {
  const decl = [{ ...concierge, config: { cli_scope: 'disabled' } }];
  const f = fake(blank());
  const [, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, log), 0);
  assert.ok(f.calls().some((c) => c.startsWith('groups config update') && c.includes('--cli-scope disabled')));
  const n = f.calls().length;
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, log), 0);
  assert.equal(f.calls().length, n);
  // an existing group with another scope: reported, never changed
  const g = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], cfg: { 'ag-1': { cli_scope: 'group' } } });
  const [l, log2] = logs();
  assert.equal(mod.run({ mode: 'apply', decl: [{ folder: 'concierge', name: 'Concierge', config: { cli_scope: 'disabled' } }], dir: '.' }, log2), 1);
  assert.ok(l.some((x) => x.includes('config cli_scope is group, declared disabled')));
  assert.deepEqual(g.calls(), []);
});

test('config values are validated', () => {
  const [l, log] = logs();
  fake(blank());
  assert.equal(mod.run({ mode: 'check', decl: [{ folder: 'x', name: 'X', config: { cli_scope: 'root', skills: 'x' } }], dir: '.' }, log), 2);
  assert.ok(l.some((x) => x.includes('cli_scope')) && l.some((x) => x.includes('unknown key skills')));
});

test('template refs are relative paths: nested refs pass, escapes and absolute paths do not', () => {
  fake(blank());
  for (const ok of ['concierge', 'hive/concierge', 'sales/sdr', 'a-b/c_d.e']) {
    const [l, log] = logs();
    assert.notEqual(mod.run({ mode: 'check', decl: [{ folder: 'x', name: 'X', template: ok }], dir: '.' }, log), 2, `${ok}: ${l.join()}`);
  }
  for (const bad of ['../x', 'hive/../x', '/etc/passwd', 'hive//x', '.hidden/x', 'a b', '~/x', 'hive/']) {
    const [l, log] = logs();
    assert.equal(mod.run({ mode: 'check', decl: [{ folder: 'x', name: 'X', template: bad }], dir: '.' }, log), 2, bad);
    assert.ok(l.some((x) => x.includes('template')), bad);
  }
});

test('unset config is filled in on an existing group; a set but different value is only reported', () => {
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], cfg: { 'ag-1': { cli_scope: 'disabled', provider: null, model: 'role/other' } } });
  const decl = [{ folder: 'concierge', name: 'Concierge', config: { cli_scope: 'disabled', provider: 'pi', model: 'role/conversational-agent' } }];
  const [l0, log0] = logs();
  assert.equal(mod.run({ mode: 'check', decl, dir: '.' }, log0), 1);
  assert.ok(l0.some((x) => x.startsWith('config-unset') && x.includes('provider')) && l0.some((x) => x.startsWith('drift') && x.includes('model is role/other')));
  const [l, log] = logs();
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, log), 1, 'the differing model still fails the run');
  assert.ok(f.calls().some((c) => c.includes('--provider pi')));
  assert.ok(!f.calls().some((c) => c.includes('--model')), 'a set value is never overwritten');
  assert.ok(!l.some((x) => x.startsWith('config-unset')), 'the unset one is filled and gone from the final report');
});

test('declared shims are granted (additive), re-run is clean, undeclared grants are only reported', () => {
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], shims: [{ agent_group_id: 'ag-1', shim_id: 'old/thing', state: 'active', env_keys: [] }] });
  const decl = [{ folder: 'concierge', name: 'Concierge', shims: ['backup/now'] }];
  const lines = []; const rc = mod.run({ mode: 'apply', decl, dir: '.' }, (l) => lines.push(l));
  assert.deepEqual(f.calls().filter((c) => c.startsWith('shims grant')), ['shims grant --group concierge --shim backup/now']);
  assert.ok(f.state().shims.some((r) => r.shim_id === 'old/thing'), 'nothing is revoked');
  assert.equal(rc, 1, 'the undeclared grant is drift');
  assert.ok(lines.some((l) => /drift: concierge shim old\/thing is granted but not declared/.test(l)));
  const again = []; mod.run({ mode: 'apply', decl, dir: '.' }, (l) => again.push(l));
  assert.equal(f.calls().filter((c) => c.startsWith('shims grant')).length, 1, 'no second grant');
});

test('declared shim settings are passed with the grant, and filled in on a grant that lacks them; secrets are refused', () => {
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], shims: [{ agent_group_id: 'ag-1', shim_id: 'vision/detect', state: 'active', env_keys: [] }] });
  const decl = [{ folder: 'concierge', name: 'Concierge', shims: ['vision/detect', 'vision/look_at'], shim_env: { 'vision/detect': { HIVE_URL: 'http://d' }, 'vision/look_at': { HIVE_URL: 'http://d' } } }];
  mod.run({ mode: 'apply', decl, dir: '.' }, () => {});
  const grants = f.calls().filter((c) => c.startsWith('shims grant'));
  assert.equal(grants.length, 2);
  assert.ok(grants.every((c) => c.includes('--env {"HIVE_URL":"http://d"}')));
  assert.ok(mod.validateDecl([{ folder: 'a', name: 'A', shims: ['x/y'], shim_env: { 'x/y': { API_KEY: 'v' } } }]).some((e) => e.includes('secret')));
  assert.ok(mod.validateDecl([{ folder: 'a', name: 'A', shim_env: { 'x/y': {} } }]).some((e) => e.includes('not in this agent')));
});

test('an inactive grant is reported as drift; a bad shim id is an invalid declaration', () => {
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], shims: [{ agent_group_id: 'ag-1', shim_id: 'backup/now', state: 'inactive: not in the pool', env_keys: [] }] });
  const lines = []; const rc = mod.run({ mode: 'check', decl: [{ folder: 'concierge', name: 'Concierge', shims: ['backup/now'] }], dir: '.' }, (l) => lines.push(l));
  assert.equal(rc, 1);
  assert.ok(lines.some((l) => /inactive: not in the pool/.test(l)));
  assert.equal(mod.run({ mode: 'check', decl: [{ folder: 'concierge', name: 'C', shims: ['../etc/passwd'] }], dir: '.' }, () => {}), 2);
});

test('an agent behind its template is restamped on apply, and left alone when it is current', () => {
  const stale = { changes: [{ surface: 'plugin', name: 'plugins/concierge', action: 'update' }, { surface: 'persona', name: 'instructions.prepend.md', action: 'update' }], report: [] };
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], plans: { 'hive/concierge': stale } });
  const decl = [{ folder: 'concierge', name: 'Concierge', template: 'hive/concierge' }];
  const check = []; assert.equal(mod.run({ mode: 'check', decl, dir: '.' }, (l) => check.push(l)), 1);
  assert.ok(check.some((l) => /template-stale: concierge .*plugins\/concierge/.test(l)));
  const lines = []; assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, (l) => lines.push(l)), 0);
  assert.ok(lines.some((l) => /restamped concierge from hive\/concierge/.test(l)));
  assert.equal(f.calls().filter((c) => c.includes('--yes')).length, 1);
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, () => {}), 0);
  assert.equal(f.calls().filter((c) => c.includes('--yes')).length, 1, 'a current agent is not restamped again');
});

test('a restamp that would overwrite local customisations is reported, never applied', () => {
  const risky = { changes: [{ surface: 'persona', name: 'instructions.prepend.md', action: 'update' }], report: ['CUSTOMIZED instructions.prepend.md'] };
  const f = fake({ groups: [{ id: 'ag-1', name: 'Concierge', folder: 'concierge' }], messagingGroups: [], wirings: [], plans: { 'hive/concierge': risky } });
  const lines = []; const rc = mod.run({ mode: 'apply', decl: [{ folder: 'concierge', name: 'Concierge', template: 'hive/concierge' }], dir: '.' }, (l) => lines.push(l));
  assert.equal(rc, 1);
  assert.equal(f.calls().filter((c) => c.includes('--yes')).length, 0);
  assert.ok(lines.some((l) => /overwrite local customisations/.test(l)));
});

test('a fresh agent with declared shims: check reports the grant missing, one apply creates the group AND grants, second apply is clean', () => {
  const f = fake({ groups: [], messagingGroups: [], wirings: [], shims: [] });
  const decl = [{ folder: 'concierge', name: 'Concierge', shims: ['backup/now'] }];
  const lines = [];
  assert.equal(mod.run({ mode: 'check', decl, dir: '.' }, (l) => lines.push(l)), 1);
  assert.ok(lines.some((l) => l.startsWith('missing-group: concierge')));
  assert.ok(lines.some((l) => l.startsWith('missing-grant: concierge backup/now')), 'the grant is owed before the group exists');
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, () => {}), 0, 'first apply converges');
  assert.deepEqual(f.calls().filter((c) => c.startsWith('shims grant')), ['shims grant --group concierge --shim backup/now']);
  assert.equal(mod.run({ mode: 'apply', decl, dir: '.' }, () => {}), 0);
  assert.equal(f.calls().filter((c) => c.startsWith('shims grant')).length, 1, 'no second grant');
});
