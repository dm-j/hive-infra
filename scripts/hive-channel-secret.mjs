// Store a channel's token in the tenant's OneCLI and grant it to one host identity ONLY (docs/channels.md).
// Run by `scripts/hive channel-secret` as the tenant (the OneCLI ports are guarded to that account). Nothing is printed that came from
// the token; the token arrives in the environment (CHANNEL_SECRET_VALUE), never in an argument, a file or a log.
//
//   env: ONECLI_URL  CHANNEL (name)  SECRET_NAME  HOST  INJECT (JSON: {"pathTemplate":"/bot{value}/"} or {"headerName":...,"valueFormat":...})
//        CHANNEL_SECRET_VALUE
const e = process.env;
// The one process that calls the channel: NanoClaw's host, or Hermes (a tenant with `runtime: hermes`).
const HOSTS = { 'nanoclaw-host': 'NanoClaw host', 'hermes-host': 'Hermes host' };
const HOST_IDENTITY = e.HOST_IDENTITY || 'nanoclaw-host';
if (!Object.hasOwn(HOSTS, HOST_IDENTITY)) { console.error(`unknown host identity ${HOST_IDENTITY}`); process.exit(2); }
const need = (k) => { const v = e[k]; if (!v) { console.error(`missing ${k}`); process.exit(2); } return v; };
const base = need('ONECLI_URL').replace(/\/+$/, '');
const name = need('SECRET_NAME');
const host = need('HOST');
const value = need('CHANNEL_SECRET_VALUE');
let inject;
try { inject = JSON.parse(need('INJECT')); } catch { console.error('INJECT is not JSON'); process.exit(2); }
delete e.CHANNEL_SECRET_VALUE;

async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { ok: res.ok, status: res.status, json };
}
const list = (j) => (Array.isArray(j) ? j : j?.secrets ?? j?.agents ?? j?.data ?? []);
const fail = (m) => { console.error(m); process.exit(1); };

// Replace any earlier secret of this name (a re-run with a new token is how a token is rotated).
const secrets = await api('GET', '/api/secrets');
if (!secrets.ok) fail(`OneCLI did not answer the secrets list (status ${secrets.status}). Is the tenant's OneCLI running?`);
for (const s of list(secrets.json).filter((x) => x.name === name)) {
  const d = await api('DELETE', `/api/secrets/${encodeURIComponent(s.id)}`);
  if (!d.ok) fail(`could not replace the old secret (status ${d.status})`);
}
const created = await api('POST', '/api/secrets', { name, type: 'generic', value, hostPattern: host, injectionConfig: inject });
if (!created.ok || !created.json?.id) fail(`OneCLI refused the secret (status ${created.status})`);

// The host identity (created on first need; it may already exist).
let agents = await api('GET', '/api/agents');
let agent = list(agents.json).find((a) => a.identifier === HOST_IDENTITY);
if (!agent) {
  await api('POST', '/v1/agents', { name: HOSTS[HOST_IDENTITY], identifier: HOST_IDENTITY });
  agents = await api('GET', '/api/agents');
  agent = list(agents.json).find((a) => a.identifier === HOST_IDENTITY);
}
if (!agent) fail('the host identity could not be created in OneCLI');
const granted = await api('PUT', `/v1/agents/${encodeURIComponent(agent.id)}/grants/secrets/${encodeURIComponent(created.json.id)}`);
if (!granted.ok) fail(`could not grant the secret to the host identity (status ${granted.status})`);
console.log(`stored "${name}" for ${host} and granted it to the ${HOSTS[HOST_IDENTITY]} identity only`);
