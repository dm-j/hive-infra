// scripts/hive-channel-secret.mjs against a stand-in for the tenant's OneCLI: the secret is stored with the right host and injection, an earlier one of
// the same name is replaced, it is granted to the NanoClaw host identity (created when missing) and nobody else, and the token is never printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/hive-channel-secret.mjs', import.meta.url));

function fakeOneCLI({ hostAgent = true, refuseCreate = false } = {}) {
  const st = { secrets: [], agents: hostAgent ? [{ id: 'a1', identifier: 'nanoclaw-host' }] : [], grants: {}, bodies: [], calls: [] };
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      st.calls.push(`${req.method} ${req.url.replace(/[0-9a-f-]{8,}/g, ':id')}`);
      const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (req.method === 'GET' && req.url === '/api/secrets') return send(200, st.secrets);
      if (req.method === 'GET' && req.url === '/api/agents') return send(200, st.agents);
      if (req.method === 'DELETE' && req.url.startsWith('/api/secrets/')) { st.secrets = st.secrets.filter((s) => s.id !== req.url.split('/').pop()); return send(204); }
      if (req.method === 'POST' && req.url === '/api/secrets') {
        if (refuseCreate) return send(400, { error: 'no' });
        const body = JSON.parse(b); st.bodies.push(body);
        const s = { id: `s${st.secrets.length + 1}-${st.bodies.length}`, name: body.name }; st.secrets.push(s); return send(200, s);
      }
      if (req.method === 'POST' && req.url === '/v1/agents') { st.agents.push({ id: 'a1', identifier: JSON.parse(b).identifier }); return send(200, { id: 'a1' }); }
      if (req.method === 'PUT' && req.url.startsWith('/v1/agents/')) { const [, , , aid, , , sid] = req.url.split('/'); (st.grants[aid] ||= []).push(sid); return send(200, {}); }
      send(404, {});
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, st, url: `http://127.0.0.1:${server.address().port}` })));
}

function run(url, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT], {
      env: { PATH: process.env.PATH, ONECLI_URL: url, SECRET_NAME: 'channel-telegram', HOST: 'api.telegram.org', INJECT: '{"pathTemplate":"/bot{value}/"}', CHANNEL_SECRET_VALUE: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abc', ...env },
    });
    let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

test('stores the secret with host and injection, grants it to the host identity only, and prints no part of the token', async () => {
  const f = await fakeOneCLI();
  const r = await run(f.url);
  f.server.close();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(f.st.bodies.map((b) => [b.name, b.type, b.hostPattern, b.injectionConfig]), [['channel-telegram', 'generic', 'api.telegram.org', { pathTemplate: '/bot{value}/' }]]);
  assert.equal(f.st.bodies[0].value, '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abc');
  assert.deepEqual(Object.keys(f.st.grants), ['a1'], 'only the host identity is granted anything');
  assert.ok(!r.out.includes('ABCDEFGH') && !r.out.includes('123456:'), 'the token is not echoed');
});

test('a second run replaces the secret instead of adding another; a missing host identity is created', async () => {
  const f = await fakeOneCLI({ hostAgent: false });
  assert.equal((await run(f.url)).code, 0);
  assert.equal((await run(f.url, { CHANNEL_SECRET_VALUE: '654321:ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210zyx' })).code, 0);
  f.server.close();
  assert.equal(f.st.secrets.length, 1);
  assert.equal(f.st.bodies.length, 2);
  assert.ok(f.st.calls.includes('POST /v1/agents'));
});

test('stops with a plain message when OneCLI refuses, and when its inputs are missing', async () => {
  const f = await fakeOneCLI({ refuseCreate: true });
  const r = await run(f.url);
  f.server.close();
  assert.equal(r.code, 1);
  assert.match(r.out, /refused the secret/);
  assert.ok(!r.out.includes('ABCDEFGH'));
  const m = await run('http://127.0.0.1:1', { CHANNEL_SECRET_VALUE: '' });
  assert.equal(m.code, 2);
});

test('a Hermes tenant: the secret is granted to the Hermes host identity; an unknown identity is refused', async () => {
  const f = await fakeOneCLI({ hostAgent: false });
  const r = await run(f.url, { HOST_IDENTITY: 'hermes-host' });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(f.st.agents.map((a) => a.identifier), ['hermes-host']);
  const bad = await run(f.url, { HOST_IDENTITY: 'someone-else' });
  f.server.close();
  assert.equal(bad.code, 2);
  assert.equal(f.st.bodies.length, 1, 'nothing stored for the refused identity');
});
