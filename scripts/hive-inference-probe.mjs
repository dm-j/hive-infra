#!/usr/bin/env node
// Bounded real-inference probe for one tenant's PrefixRouter. The router publishes no host port (docs/decisions.md, 2026-11-17), so scripts/hive
// inference-check runs this INSIDE the router's container (docker exec, HIVE_PROBE_MAIN=1, code passed with -e):
//   hive-inference-probe.mjs --port 8787 [--model role/cheap-worker] [--timeout-ms 45000]
//
// Sends one tiny chat request (max 8 tokens) and says which layer failed, so the operator is not left guessing:
//   dns         the router or its proxy could not resolve a host (resolver went stale, e.g. after Tailscale changed it)
//   credential  the provider rejected the key, or OneCLI did not inject one (secret missing, wrong host pattern, no grant)
//   provider    the provider answered with an error (rate limit, unknown model, outage)
//   delivery    the router itself did not answer in time, or refused the connection
//   unknown     anything else
// The classification is by status code and error text; the router's error bodies are not a stable contract, so unmatched cases fall to
// "provider" or "unknown" rather than guessing. Exit 0 = real inference worked; 1 = failed (category on stdout); 2 = usage.
// Prints no secret: the request carries none, and a failure shows at most the first 160 characters of the router's error text.

export function classify({ status, body = '', error = '' }) {
  const text = `${error} ${body}`;
  if (status === 200) {
    try { const j = JSON.parse(body); if (j?.choices?.length || j?.message || j?.content) return { ok: true, category: 'ok' }; } catch { /* fall through */ }
    return { ok: false, category: 'provider', hint: 'HTTP 200 but no completion in the reply' };
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|dns|resolve/i.test(text)) return { ok: false, category: 'dns', hint: 'name resolution failed inside the stack' };
  if (status === 401 || status === 403 || /unauthori[sz]ed|forbidden|invalid.{0,12}(api )?key|no credential|not injected/i.test(text)) {
    return { ok: false, category: 'credential', hint: 'the provider rejected the request or no key was injected' };
  }
  if (status === undefined) {
    if (/ECONNREFUSED|ETIMEDOUT|timeout|aborted|ECONNRESET|fetch failed/i.test(text)) return { ok: false, category: 'delivery', hint: 'the router did not answer' };
    return { ok: false, category: 'unknown', hint: 'no HTTP reply' };
  }
  if (status === 429 || status >= 500 || status === 404 || status === 400) return { ok: false, category: 'provider', hint: `provider or router returned HTTP ${status}` };
  return { ok: false, category: 'unknown', hint: `HTTP ${status}` };
}

export async function probe({ port, model = 'role/cheap-worker', timeoutMs = 45000, fetchImpl = fetch }) {
  let status; let body = ''; let error = '';
  try {
    const r = await fetchImpl(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: 'user', content: 'Reply with the single word: ok' }] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = r.status; body = await r.text();
  } catch (e) {
    // undici reports "fetch failed" and hides the real code in the cause (an AggregateError for multi-address connects).
    const c = e.cause; const codes = [c?.code, c?.message, ...(c?.errors || []).map((x) => x.code)].filter(Boolean).join(' ');
    error = `${e.name}: ${e.message} ${codes}`;
  }
  return { ...classify({ status, body, error }), status, detail: (error || (status === 200 ? '' : body)).replace(/\s+/g, ' ').slice(0, 160) };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('hive-inference-probe.mjs') || process.env.HIVE_PROBE_MAIN === '1') {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const port = Number(arg('port'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('usage: hive-inference-probe.mjs --port N [--model M] [--timeout-ms N]'); process.exit(2); }
  const t0 = Date.now();
  const r = await probe({ port, model: arg('model'), timeoutMs: Number(arg('timeout-ms', 45000)) });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.ok) { console.log(`inference: OK (${secs}s)`); process.exit(0); }
  console.log(`inference: FAILED category=${r.category} (${secs}s) ${r.hint}${r.detail ? ` | ${r.detail}` : ''}`);
  process.exit(1);
}
