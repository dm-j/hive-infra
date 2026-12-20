// Tests for the page's secret box: validation, the fixed OneCLI shapes (written against OneCLI v1.45.0), no value anywhere but the one POST to OneCLI,
// sign-in required, same-origin only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = new URL('../roles/hive_nanoclaw/files/hive-web/', import.meta.url);
const { makeServer } = await import(new URL('server.mjs', DIR).href);
const { writeAuth } = await import(new URL('auth.mjs', DIR).href);
const { validateNew, validateReplace, oneCli } = await import(new URL('secrets.mjs', DIR).href);

const SECRET = 'sk-test-' + 'Zq9'.repeat(10);
const ID = '658b11bc-476d-494d-ad77-bfe1a2e05073';

async function world({ oneCliUp = true } = {}) {
  const seen = []; const store = [{ id: ID, name: 'Ollama Cloud API', type: 'generic', hostPattern: 'ollama.com', injectionConfig: { headerName: 'Authorization', valueFormat: 'Bearer {value}' } }];
  const fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body: b ? JSON.parse(b) : null });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && req.url === '/api/secrets') return res.end(JSON.stringify(store));
      if (req.method === 'POST' && req.url === '/api/secrets') { const j = JSON.parse(b); store.push({ id: 'new-1', name: j.name, hostPattern: j.hostPattern, injectionConfig: j.injectionConfig }); res.statusCode = 201; return res.end(JSON.stringify({ id: 'new-1' })); }
      if (req.method === 'PATCH' && req.url === `/api/secrets/${ID}`) return res.end(JSON.stringify({ success: true }));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const home = mkdtempSync(join(tmpdir(), 'hws-')); mkdirSync(join(home, '.config', 'hive-web'), { recursive: true });
  const pw = writeAuth(join(home, '.config', 'hive-web', 'auth.json'), { password: 'new' });
  const logs = []; const origWrite = process.stdout.write.bind(process.stdout);
  const server = makeServer({ HIVE_WEB_HOME: home, HIVE_WEB_SECURE: '0', HIVE_WEB_NO_LISTEN: '1', HIVE_NCL_SOCKET: join(home, 'x'), HIVE_CLI_SOCKET: join(home, 'y'),
    HIVE_ONECLI_URL: oneCliUp ? `http://127.0.0.1:${fake.address().port}` : '', HIVE_BACKUP_PUBLISHED: join(home, 'b'), HIVE_WEB_DIGEST_LOG: join(home, 'd') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const post = (path, body, extra = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...extra }, body: JSON.stringify(body) });
  const close = () => { server.close(); fake.close(); };
  return { base, cookie, seen, store, post, close, logs, origWrite };
}
const good = { name: 'my-provider', host: 'llm.example.com', preset: 'bearer', value: SECRET };

test('validation: a good form passes; hostile or malformed ones fail, and no message contains the key', () => {
  assert.deepEqual(validateNew(good).errors, []);
  for (const bad of [
    { ...good, host: 'https://llm.example.com' }, { ...good, host: 'llm.example.com/path' }, { ...good, host: '*.example.com' }, { ...good, host: '127.0.0.1' },
    { ...good, host: 'localhost' }, { ...good, host: 'a b.com' }, { ...good, name: '' }, { ...good, name: '../x' }, { ...good, preset: 'x-custom' },
    { ...good, value: 'short' }, { ...good, value: 'has a space in it long enough' }, { ...good, value: 'line\nbreak-long-enough' }, null, [], 'x',
  ]) {
    const r = validateNew(bad);
    assert.ok(r.errors.length, JSON.stringify(bad)?.slice(0, 50));
    assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  assert.ok(validateReplace({ id: 'not-a-uuid', value: SECRET }).errors.length);
  assert.deepEqual(validateReplace({ id: ID, value: SECRET }).errors, []);
});

test('create: one fixed-shape POST to OneCLI, the preset decides the header, nothing else is sent', async () => {
  const w = await world();
  const r = await w.post('/api/secrets', good);
  assert.equal(r.status, 200);
  const sent = w.seen.find((s) => s.method === 'POST');
  assert.deepEqual(sent.body, { name: 'my-provider', type: 'generic', valueSource: 'inline', value: SECRET, hostPattern: 'llm.example.com', injectionConfig: { headerName: 'Authorization', valueFormat: 'Bearer {value}' } });
  const r2 = await w.post('/api/secrets', { ...good, name: 'second', preset: 'apikey' });
  assert.equal(r2.status, 429, 'rate limited');
  w.close();
});

test('the list shows names, hosts and how each is sent, never a value', async () => {
  const w = await world();
  const r = await fetch(w.base + '/api/secrets', { headers: { cookie: w.cookie } });
  const j = await r.json();
  assert.deepEqual(j.secrets, [{ id: ID, name: 'Ollama Cloud API', host: 'ollama.com', how: 'Authorization (Bearer)' }]);
  assert.ok(Object.keys(j.presets).includes('bearer'));
  w.close();
});

test('a duplicate name is refused (use Replace); replace sends only the value to the matching id', async () => {
  const w = await world();
  const dup = await w.post('/api/secrets', { ...good, name: 'ollama cloud api' });
  assert.equal(dup.status, 409);
  await new Promise((r) => setTimeout(r, 1100));
  const rep = await w.post('/api/secrets/replace', { id: ID, value: SECRET });
  assert.equal(rep.status, 200);
  const sent = w.seen.find((s) => s.method === 'PATCH');
  assert.deepEqual(sent.body, { valueSource: 'inline', value: SECRET });
  await new Promise((r) => setTimeout(r, 1100));
  const missing = await w.post('/api/secrets/replace', { id: '00000000-0000-4000-8000-000000000000', value: SECRET });
  assert.equal(missing.status, 404);
  w.close();
});

test('sign-in is required, other origins are refused, and the box is off without a OneCLI address', async () => {
  const w = await world();
  assert.equal((await fetch(w.base + '/api/secrets')).status, 401);
  assert.equal((await fetch(w.base + '/api/secrets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good) })).status, 401);
  assert.equal((await w.post('/api/secrets', good, { origin: 'http://evil.example' })).status, 403);
  assert.equal(w.seen.length, 0, 'OneCLI was not touched');
  w.close();
  const off = await world({ oneCliUp: false });
  assert.equal((await fetch(off.base + '/api/secrets', { headers: { cookie: off.cookie } })).status, 503);
  off.close();
});

test('the key never appears in a response or in what the page logs', async () => {
  const w = await world();
  const chunks = []; const orig = process.stdout.write;
  process.stdout.write = (c, ...a) => { chunks.push(String(c)); return orig.call(process.stdout, c, ...a); };
  const r = await w.post('/api/secrets', good);
  const text = await r.text();
  process.stdout.write = orig;
  assert.ok(!text.includes(SECRET));
  assert.ok(!chunks.join('').includes(SECRET));
  assert.match(chunks.join(''), /key added: my-provider \(llm\.example\.com\)/);
  w.close();
});

test('an error from OneCLI that repeats the key is replaced by a plain message', async () => {
  const api = oneCli('http://x', async () => ({ status: 400, json: async () => ({ error: `bad value ${SECRET}` }) }));
  await assert.rejects(api.create({ name: 'n', host: 'a.example.com', preset: 'bearer', value: SECRET }), (e) => !e.message.includes(SECRET));
});
