// Run: node --test tests/inference-probe.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('../scripts/hive-inference-probe.mjs', import.meta.url));
const { classify, probe } = await import(pathToFileURL(script).href);

test('classify: success needs a completion, not just 200', () => {
  assert.equal(classify({ status: 200, body: '{"choices":[{"message":{"content":"ok"}}]}' }).ok, true);
  assert.equal(classify({ status: 200, body: '{}' }).category, 'provider');
  assert.equal(classify({ status: 200, body: 'not json' }).category, 'provider');
});

test('classify: DNS, credential, provider, delivery stay distinct', () => {
  assert.equal(classify({ status: 502, body: 'getaddrinfo EAI_AGAIN ollama.com' }).category, 'dns');
  assert.equal(classify({ error: 'TypeError: fetch failed ENOTFOUND' }).category, 'dns');
  assert.equal(classify({ status: 401, body: 'Unauthorized' }).category, 'credential');
  assert.equal(classify({ status: 403, body: '' }).category, 'credential');
  assert.equal(classify({ status: 502, body: 'invalid api key' }).category, 'credential');
  assert.equal(classify({ status: 429, body: 'rate limited' }).category, 'provider');
  assert.equal(classify({ status: 503, body: 'upstream down' }).category, 'provider');
  assert.equal(classify({ error: 'Error: connect ECONNREFUSED' }).category, 'delivery');
  assert.equal(classify({ error: 'TimeoutError: The operation was aborted due to timeout' }).category, 'delivery');
  assert.equal(classify({ status: 302 }).category, 'unknown');
});

function server(handler) {
  return new Promise((res) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => res(s)); });
}

test('probe against a live fake router: ok, credential failure, dns failure, hung router, nothing listening', async () => {
  let mode = 'ok'; let seen;
  const s = await server((req, resp) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      seen = { url: req.url, body: JSON.parse(b) };
      if (mode === 'hang') return;
      const [code, text] = mode === 'ok' ? [200, '{"choices":[{"message":{"content":"ok"}}]}'] : mode === 'cred' ? [401, '{"error":"Unauthorized"}'] : [502, 'getaddrinfo EAI_AGAIN ollama.com'];
      resp.writeHead(code, { 'content-type': 'application/json' }); resp.end(text);
    });
  });
  const port = s.address().port;
  try {
    assert.equal((await probe({ port })).ok, true);
    assert.equal(seen.url, '/v1/chat/completions');
    assert.equal(seen.body.max_tokens, 8, 'the request is bounded');
    mode = 'cred'; assert.equal((await probe({ port })).category, 'credential');
    mode = 'dns'; assert.equal((await probe({ port })).category, 'dns');
    mode = 'hang'; const t = Date.now(); const r = await probe({ port, timeoutMs: 300 });
    assert.equal(r.category, 'delivery'); assert.ok(Date.now() - t < 3000, 'bounded by the timeout');
  } finally { s.closeAllConnections(); s.close(); }
  assert.equal((await probe({ port, timeoutMs: 500 })).category, 'delivery', 'nothing listening');
});

test('CLI: exit codes and one-line output, usage error', async () => {
  const s = await server((req, resp) => { req.resume(); req.on('end', () => { resp.writeHead(200); resp.end('{"choices":[{}]}'); }); });
  try {
    const ok = await new Promise((res) => { // async: a sync spawn would block the fake server living in this process
      let out = ''; const c = spawn(process.execPath, [script, '--port', String(s.address().port)]);
      c.stdout.on('data', (d) => { out += d; }); c.on('close', (status) => res({ status, stdout: out }));
    });
    assert.equal(ok.status, 0); assert.match(ok.stdout, /^inference: OK/);
  } finally { s.closeAllConnections(); s.close(); }
  const bad = spawnSync(process.execPath, [script, '--port', '1', '--timeout-ms', '500'], { encoding: 'utf8' });
  assert.equal(bad.status, 1); assert.match(bad.stdout, /FAILED category=delivery/);
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
});
