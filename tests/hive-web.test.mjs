// Tests for hive-web (the tenant's browser page): login, sessions, password change, status, chat bridge, hostile input.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = new URL('../roles/hive_nanoclaw/files/hive-web/', import.meta.url);
const dirPath = DIR.pathname.replace(/^\/([A-Za-z]:)/, '$1');
const { makeServer } = await import(new URL('server.mjs', DIR).href);
const { writeAuth, newPassword, normalise, limiter, checkSession, makeSession } = await import(new URL('auth.mjs', DIR).href);
const { digestFailures } = await import(new URL('status.mjs', DIR).href);
const { JS } = await import(new URL('static.mjs', DIR).href);

const pipe = (d, n) => (process.platform === 'win32' ? `\\\\.\\pipe\\hw-${process.pid}-${Date.now()}-${n}` : join(d, n));
const DATA = {
  status: { started_at: '2026-12-11T07:23:22Z', channels: [{ instance: 'cli', type: 'cli', connected: true }] },
  'groups-list': [{ id: 'g1', name: '<script>alert(1)</script>', folder: 'x', created_at: '2026-12-12T01:00:00Z' }],
  'wirings-list': [{ agent_group_id: 'g1', messaging_group_id: 'm1' }],
  'messaging-groups-list': [{ id: 'm1', channel_type: 'cli', platform_id: 'local', name: 'CLI' }],
  'shims-list': [{ agent_group_id: 'g1', shim_id: 'backup/now', state: 'active' }],
  'groups-config-get': { model: 'role/conversational-agent' },
};

async function world() {
  const d = mkdtempSync(join(tmpdir(), 'hw-'));
  const home = join(d, 'home'); mkdirSync(join(home, '.config', 'hive-web'), { recursive: true });
  const seenNcl = [], sentCli = []; let cliClient = null;
  const ncl = net.createServer((c) => { let b = ''; c.on('data', (x) => { b += x; if (!b.includes('\n')) return; const r = JSON.parse(b.split('\n')[0]); seenNcl.push(r.command);
    if (r.command.includes(' ')) return c.end(JSON.stringify({ id: r.id, ok: false, error: { message: 'unknown-command' } }) + '\n'); c.end(JSON.stringify({ id: r.id, ok: true, data: DATA[r.command] }) + '\n'); }); });
  const cli = net.createServer((c) => { cliClient = c; let b = ''; c.on('data', (x) => { b += x; let i; while ((i = b.indexOf('\n')) >= 0) { sentCli.push(JSON.parse(b.slice(0, i))); b = b.slice(i + 1); } }); });
  const nclSock = pipe(d, 'ncl.sock'), cliSock = pipe(d, 'cli.sock');
  await Promise.all([new Promise((r) => ncl.listen(nclSock, r)), new Promise((r) => cli.listen(cliSock, r))]);
  const env = { HIVE_BACKUP_PUBLISHED: join(d, 'last-success'), HIVE_WEB_HOME: home, HIVE_NCL_SOCKET: nclSock, HIVE_CLI_SOCKET: cliSock, HIVE_WEB_SECURE: '0', HIVE_WEB_NO_LISTEN: '1' };
  const auth = join(home, '.config', 'hive-web', 'auth.json');
  const pw = writeAuth(auth, { password: 'new' });
  const server = makeServer(env);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { d, home, auth, pw, base, env, seenNcl, sentCli, cliOut: (o) => cliClient.write(JSON.stringify(o) + '\n'), close: () => { server.close(); server.closeAllConnections?.(); ncl.close(); cli.close(); rmSync(d, { recursive: true, force: true }); } };
}
const login = async (w, password) => {
  const r = await fetch(w.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  return { r, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};

test('generated passwords are 20 characters, grouped, and typed forgivingly', () => {
  const p = newPassword();
  assert.match(p, /^[A-HJKMNP-Z2-9]{5}(-[A-HJKMNP-Z2-9]{5}){3}$/);
  assert.notEqual(p, newPassword());
  assert.equal(normalise(' ab cd-ef '), 'ABCDEF');
});

test('nothing but the login page is served without a session', async () => {
  const w = await world();
  assert.equal((await fetch(w.base + '/')).status, 200);
  assert.equal((await fetch(w.base + '/api/status')).status, 401);
  assert.equal((await fetch(w.base + '/api/chat?after=0')).status, 401);
  assert.equal((await fetch(w.base + '/api/chat', { method: 'POST', body: '{"text":"hi"}' })).status, 401);
  assert.deepEqual(w.seenNcl, [], 'the host is not even asked');
  w.close();
});

test('right password signs in (and typing case/dashes does not matter); wrong one does not; cookie is locked down', async () => {
  const w = await world();
  const bad = await login(w, 'WRONG');
  assert.equal(bad.r.status, 401);
  const ok = await login(w, w.pw.toLowerCase().replaceAll('-', ' '));
  assert.equal(ok.r.status, 200);
  const sc = ok.r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  const st = await fetch(w.base + '/api/status', { headers: { cookie: ok.cookie } });
  assert.equal(st.status, 200);
  w.close();
});

test('status is facts only, from read verbs only, and hostile names stay data', async () => {
  const w = await world();
  const { cookie } = await login(w, w.pw);
  const d = await (await fetch(w.base + '/api/status', { headers: { cookie } })).json();
  assert.equal(d.agents[0].name, '<script>alert(1)</script>');
  assert.equal(d.agents[0].onCli, true);
  assert.deepEqual(d.agents[0].shims, ['backup/now']);
  assert.match(d.problems.join(' '), /No local backup/);
  writeFileSync(join(w.d, 'last-success'), `last_success=${Math.floor(Date.now() / 1000) - 3600}\n`);
  const d2 = await (await fetch(w.base + '/api/status', { headers: { cookie } })).json();
  assert.ok(d2.backup.lastLocal && !d2.problems.some((p) => /backup/.test(p)), 'a published backup time clears the warning');
  assert.ok(w.seenNcl.every((c) => ['status', 'groups-list', 'groups-config-get', 'wirings-list', 'messaging-groups-list', 'shims-list'].includes(c)), w.seenNcl.join());
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(JS), 'the page script never writes HTML');
  w.close();
});

test('changing the password ends every session at once, with no restart; the new one works, the old one does not', async () => {
  const w = await world();
  const a = await login(w, w.pw);
  assert.equal((await fetch(w.base + '/api/status', { headers: { cookie: a.cookie } })).status, 200);
  const r = spawnSync(process.execPath, [dirPath + 'passwd.mjs'], { env: { PATH: process.env.PATH, HIVE_WEB_HOME: w.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const np = r.stdout.match(/[A-Z2-9]{5}(-[A-Z2-9]{5}){3}/)[0];
  assert.notEqual(np, w.pw);
  assert.equal((await fetch(w.base + '/api/status', { headers: { cookie: a.cookie } })).status, 401, 'old session is dead');
  assert.equal((await login(w, w.pw)).r.status, 401, 'old password is dead');
  assert.equal((await login(w, np)).r.status, 200, 'new password works');
  if (process.platform !== 'win32') assert.equal(statSync(w.auth).mode & 0o777, 0o600);
  assert.ok(!readFileSync(w.auth, 'utf8').includes(np), 'the password is not stored in readable form');
  w.close();
});

test('--sessions-only ends sessions and keeps the password', async () => {
  const w = await world();
  const a = await login(w, w.pw);
  const r = spawnSync(process.execPath, [dirPath + 'passwd.mjs', '--sessions-only'], { env: { PATH: process.env.PATH, HIVE_WEB_HOME: w.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal((await fetch(w.base + '/api/status', { headers: { cookie: a.cookie } })).status, 401);
  assert.equal((await login(w, w.pw)).r.status, 200);
  w.close();
});

test('five wrong passwords lock logins for a while, even the right one', async () => {
  const w = await world();
  for (let i = 0; i < 5; i++) assert.equal((await login(w, 'NOPE' + i)).r.status, 401);
  assert.equal((await login(w, w.pw)).r.status, 429);
  w.close();
});

test('limiter backs off and resets', () => {
  let t = 0; const l = limiter(() => t);
  for (let i = 0; i < 4; i++) l.fail();
  assert.equal(l.locked(), 0);
  l.fail(); assert.equal(l.locked(), 1);
  l.fail(); assert.equal(l.locked(), 2);
  t += 3000; assert.equal(l.locked(), 0);
  l.ok(); l.fail(); assert.equal(l.locked(), 0);
});

test('forged, tampered and expired sessions are refused', () => {
  const rec = { secret: Buffer.from('a'.repeat(32)).toString('base64') };
  const other = { secret: Buffer.from('b'.repeat(32)).toString('base64') };
  const s = makeSession(rec);
  assert.ok(checkSession(rec, s));
  assert.ok(!checkSession(other, s));
  assert.ok(!checkSession(rec, s.slice(0, -2) + 'xx'));
  assert.ok(!checkSession(rec, s.split('.')[0]));
  assert.ok(!checkSession(rec, s, Date.now() + 13 * 3600 * 1000));
  assert.ok(!checkSession(null, s));
});

test('a login from another origin is refused', async () => {
  const w = await world();
  const r = await fetch(w.base + '/api/login', { method: 'POST', headers: { origin: 'http://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ password: w.pw }) });
  assert.equal(r.status, 403);
  w.close();
});

test('chat: text goes to the CLI channel as plain {text} (never a route), replies come back, long-poll works', async () => {
  const w = await world();
  const { cookie } = await login(w, w.pw);
  const send = await fetch(w.base + '/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello', to: { channelType: 'telegram' } }) });
  assert.equal(send.status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(w.sentCli, [{ text: 'hello' }]);
  const poll = fetch(w.base + '/api/chat?after=0', { headers: { cookie } });
  await new Promise((r) => setTimeout(r, 100));
  w.cliOut({ text: 'hi there' });
  const j = await (await poll).json();
  assert.deepEqual(j.messages, [{ text: 'hi there', failure: false }]);
  assert.equal(j.next, 1);
  assert.equal((await fetch(w.base + '/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(5000) }) })).status, 400);
  w.close();
});

test('digest failure log: counts only the last day, ignores bad lines, null when unreadable', () => {
  const d = mkdtempSync(join(tmpdir(), 'hw-f-')); const f = join(d, 'f.jsonl'); const now = Date.parse('2026-12-13T12:00:00Z');
  writeFileSync(f, [JSON.stringify({ at: '2026-12-13T03:00:00Z', class: 'timeout', final: true }), JSON.stringify({ at: '2026-12-13T04:00:00Z', class: 'http', final: false }), 'garbage', JSON.stringify({ at: '2026-12-01T03:00:00Z', class: 'http' })].join('\n'));
  assert.deepEqual(digestFailures(f, now), { last24h: 1, last: { at: '2026-12-13T03:00:00.000Z', class: 'timeout' } });
  assert.equal(digestFailures(join(d, 'none'), now), null);
  rmSync(d, { recursive: true, force: true });
});

test('the page says which tenant it is for: the account name to anyone, the owner name only after sign-in', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hwid-'));
  const idf = join(d, 'identity.json');
  writeFileSync(idf, JSON.stringify({ tenant: 'maple', owner: 'Pat <b>Doe</b>' }));
  const w = await world();
  w.close();
  const home = join(d, 'home'); mkdirSync(join(home, '.config', 'hive-web'), { recursive: true });
  const pw = writeAuth(join(home, '.config', 'hive-web', 'auth.json'), { password: 'new' });
  const server = makeServer({ HIVE_WEB_HOME: home, HIVE_WEB_IDENTITY: idf, HIVE_WEB_SECURE: '0', HIVE_WEB_NO_LISTEN: '1', HIVE_NCL_SOCKET: join(d, 'none'), HIVE_CLI_SOCKET: join(d, 'none2') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const pub = await (await fetch(base + '/api/who')).json();
  assert.deepEqual(pub, { tenant: 'maple' }, 'public: the tenant only, never the owner');
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const st = await (await fetch(base + '/api/status', { headers: { cookie } })).json();
  assert.equal(st.tenant, 'maple'); assert.equal(st.owner, 'Pat <b>Doe</b>');
  assert.ok(/who/.test(JS) && /textContent/.test(JS), 'shown with textContent');
  server.close(); server.closeAllConnections?.(); rmSync(d, { recursive: true, force: true });
});

test('seekerBriefing: reads the Seeker health summary as numbers only; unreachable or an older build gives null', async () => {
  const { seekerBriefing, collect } = await import(new URL('status.mjs', DIR).href);
  const http = await import('node:http');
  const d = mkdtempSync(join(tmpdir(), 'hs-'));
  let body = { ok: true, briefing: { window_h: 24, n: 6, ok: 4, failed: 2, p50_ms: 15000, p95_ms: 24000, max_ms: 25003, resubmitted: 5, rejected_rules: { 'tag-count': 3, 'x<script>': 9, voice: 'lots' } } };
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(body)); });
  const sock = pipe(d, 'seeker.sock');
  await new Promise((r) => srv.listen(sock, r));
  try {
    const b = await seekerBriefing(sock);
    assert.deepEqual(b, { hours: 24, n: 6, ok: 4, failed: 2, p50Ms: 15000, maxMs: 25003, resubmitted: 5, rules: { 'tag-count': 3 } });   // a hostile rule name or value is dropped
    body = { ok: true };                                                // an older Seeker: no summary, so no claim either way
    assert.equal(await seekerBriefing(sock), null);
    assert.equal(await seekerBriefing(pipe(d, 'nothing-here.sock')), null);
  } finally { srv.close(); rmSync(d, { recursive: true, force: true }); }
});

test('status: many failed or slow briefings become a problem; a few do not', async () => {
  const { collect } = await import(new URL('status.mjs', DIR).href);
  const http = await import('node:http');
  const d = mkdtempSync(join(tmpdir(), 'hs-'));
  let s = { n: 10, ok: 5, failed: 5, p50_ms: 9000, max_ms: 25000, resubmitted: 0, window_h: 24 };
  const srv = http.createServer((q, r) => r.end(JSON.stringify({ briefing: s })));
  const sock = pipe(d, 'seeker.sock');
  await new Promise((r) => srv.listen(sock, r));
  const cfg = { home: d, sock: pipe(d, 'no-ncl.sock'), seekerSock: sock, backupFile: join(d, 'none') };
  try {
    assert.ok((await collect(cfg)).problems.some((p) => /5 of 10 memory briefings failed/.test(p)));
    s = { ...s, failed: 1, ok: 9 };
    assert.ok(!(await collect(cfg)).problems.some((p) => /briefings/.test(p)));
    s = { ...s, p50_ms: 30000 };
    assert.ok((await collect(cfg)).problems.some((p) => /slow \(typically 30 s\)/.test(p)));
    s = { n: 2, ok: 0, failed: 2, p50_ms: 30000, window_h: 24 };         // too few to say anything
    assert.ok(!(await collect(cfg)).problems.some((p) => /briefings/.test(p)));
  } finally { srv.close(); rmSync(d, { recursive: true, force: true }); }
});
