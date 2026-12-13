// Tests for the Concierge's read-only shims (tenant/status, agent/list) against a stand-in for the tenant's ncl socket.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const POOL = new URL('../roles/hive_nanoclaw/files/system-shims/pool/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const LIST = POOL + 'agent/list_host';
const STATUS = POOL + 'tenant/status_host';
const READ_ONLY = new Set(['status', 'groups-list', 'groups-config-get', 'wirings-list', 'messaging-groups-list']);

const DATA = {
  status: { started_at: '2026-12-11T07:23:22.891Z', channels: [{ instance: 'cli', type: 'cli', connected: true }] },
  'groups-list': [
    { id: 'g1', name: 'Marshall', folder: 'marshall', created_at: '2026-12-12T01:43:01Z' },
    { id: 'g2', name: 'Concierge', folder: 'concierge', created_at: '2026-12-07T05:33:13Z' },
  ],
  'wirings-list': [{ agent_group_id: 'g1', messaging_group_id: 'm1' }],
  'messaging-groups-list': [{ id: 'm1', channel_type: 'cli', name: 'CLI' }],
  'groups-config-get': null,
};

function fakeHost(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'crs-'));
  const sock = process.platform === 'win32' ? `\\\\.\\pipe\\crs-${process.pid}-${Date.now()}` : join(dir, 'ncl.sock');
  const seen = [];
  const server = net.createServer((c) => {
    let buf = '';
    c.on('data', (d) => {
      buf += d;
      if (!buf.includes('\n')) return;
      const req = JSON.parse(buf.split('\n')[0]);
      seen.push(req.command);
      if (req.command.includes(' ')) return c.end(JSON.stringify({ id: req.id, ok: false, error: { message: 'unknown-command' } }) + '\n');
      let data = overrides[req.command] ?? DATA[req.command];
      if (req.command === 'groups-config-get') data = { model: req.args.id === 'g1' ? 'role/conversational-agent' : 'role/medium-worker' };
      c.end(JSON.stringify(data === undefined ? { id: req.id, ok: false, error: { message: 'nope' } } : { id: req.id, ok: true, data }) + '\n');
    });
  });
  return new Promise((res) => server.listen(sock, () => res({ sock, seen, dir, close: () => { server.close(); rmSync(dir, { recursive: true, force: true }); } })));
}

function run(file, env, args = []) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [file, ...args], { env: { PATH: process.env.PATH, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

test('both shims describe themselves in the shape NanoClaw needs', async () => {
  for (const f of [LIST, STATUS]) {
    const r = await run(f, {}, ['--help']);
    assert.equal(r.code, 0);
    const h = JSON.parse(r.out);
    assert.match(h.description, /^Use when/);
    assert.ok(h.description.length < 300);
    assert.equal(h.inputSchema.type, 'object');
    assert.equal(h.inputSchema.additionalProperties, false);
  }
});

test('agent/list prints each agent with model and chats, and asks only read verbs', async () => {
  const h = await fakeHost();
  const r = await run(LIST, { HIVE_NCL_SOCKET: h.sock });
  h.close();
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Concierge \(folder concierge\): model role\/medium-worker; chats: none/);
  assert.match(r.out, /Marshall \(folder marshall\): model role\/conversational-agent; chats: CLI/);
  assert.ok(h.seen.length > 0 && h.seen.every((c) => READ_ONLY.has(c)), h.seen.join(','));
});

test('tenant/status gives host, agent count against the cap and the backup age; read verbs only', async () => {
  const h = await fakeHost();
  const home = mkdtempSync(join(tmpdir(), 'crs-home-'));
  const pub = join(home, 'last-success');
  writeFileSync(pub, `last_success=${Math.floor(Date.now() / 1000) - 7200}\n`);
  const r = await run(STATUS, { HIVE_NCL_SOCKET: h.sock, HIVE_TENANT_HOME: home, HIVE_BACKUP_PUBLISHED: pub });
  h.close(); rmSync(home, { recursive: true, force: true });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /chats connected 1 of 1/);
  assert.match(r.out, /Agent names: Concierge, Marshall/);
  assert.match(r.out, /Agents: 2 of 5 allowed/);
  assert.match(r.out, /Last local backup: 2 hours ago/);
  assert.ok(h.seen.every((c) => READ_ONLY.has(c)), h.seen.join(','));
});

test('tenant/status says so when a chat is down and when no backup is recorded', async () => {
  const h = await fakeHost({ status: { started_at: '2026-12-11T07:00:00Z', channels: [{ instance: 'telegram', connected: false }] } });
  const r = await run(STATUS, { HIVE_NCL_SOCKET: h.sock, HIVE_TENANT_HOME: join(tmpdir(), 'no-such-home'), HIVE_BACKUP_PUBLISHED: join(tmpdir(), 'no-such-file') });
  h.close();
  assert.match(r.out, /NOT connected: telegram/);
  assert.match(r.out, /none recorded/);
});

test('an unreachable host is a clear failure, not a hang or a stack trace', async () => {
  const r = await run(LIST, { HIVE_NCL_SOCKET: join(tmpdir(), 'no-such.sock') });
  assert.equal(r.code, 1);
  assert.match(r.err, /Could not list the agents: cannot reach the host/);
  assert.doesNotMatch(r.err, /at .*\.js|node:internal/);
});

test('arguments from the agent change nothing (no way to widen it)', async () => {
  const h = await fakeHost();
  const r = await run(LIST, { HIVE_NCL_SOCKET: h.sock }, ['{"command":"groups delete","id":"g1"}']);
  h.close();
  assert.equal(r.code, 0);
  assert.ok(h.seen.every((c) => READ_ONLY.has(c)));
});
