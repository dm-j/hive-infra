// The secret box (docs/web-page.md, part 3): the owner adds or replaces a provider key from the page. The key goes straight from the browser to
// the tenant's own OneCLI (loopback) and nowhere else: never to the model, a log, a file or a response. Everything is fixed-shape and validated here:
// the secret is always a generic secret injected into a header, chosen from two presets, for one plain host name. Written against OneCLI v1.45.0
// (packages/api/src/routes/secrets.ts and validations/secret.ts at that tag): POST /api/secrets, PATCH /api/secrets/:id.
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;      // one host name: no wildcard, no scheme, no path, not an IP address
const VALUE = /^[\x21-\x7e]{8,4000}$/;                                        // printable ASCII, no spaces or newlines
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PRESETS = {
  bearer: { headerName: 'Authorization', valueFormat: 'Bearer {value}', label: 'Authorization: Bearer KEY (most providers)' },
  apikey: { headerName: 'x-api-key', valueFormat: '{value}', label: 'x-api-key: KEY' },
};

// Returns { errors, clean }. Errors never contain the value.
export function validateNew(b) {
  const errors = [], clean = {};
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { errors: ['Fill in the form.'], clean };
  if (typeof b.name !== 'string' || !NAME.test(b.name.trim())) errors.push('Name: letters, digits, spaces, dots, dashes and underscores, up to 60.'); else clean.name = b.name.trim();
  const host = typeof b.host === 'string' ? b.host.trim().toLowerCase() : '';
  if (!HOST.test(host)) errors.push('Host: just the provider\'s host name, such as llm.example.com (no https://, no path, no *).'); else clean.host = host;
  if (!Object.hasOwn(PRESETS, b.preset)) errors.push('Choose how the key is sent.'); else clean.preset = b.preset;
  if (typeof b.value !== 'string' || !VALUE.test(b.value.trim())) errors.push('Key: 8 or more visible characters, no spaces.'); else clean.value = b.value.trim();
  return { errors, clean: errors.length ? {} : clean };   // a half-valid form keeps no part of the key
}

export function validateReplace(b) {
  const errors = [], clean = {};
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { errors: ['Fill in the form.'], clean };
  if (typeof b.id !== 'string' || !UUID.test(b.id)) errors.push('Unknown key.'); else clean.id = b.id;
  if (typeof b.value !== 'string' || !VALUE.test(b.value.trim())) errors.push('Key: 8 or more visible characters, no spaces.'); else clean.value = b.value.trim();
  return { errors, clean: errors.length ? {} : clean };
}

// A client for the tenant's own OneCLI. `base` is http://127.0.0.1:<port>; `fetchFn` is injectable for tests.
export function oneCli(base, fetchFn = fetch) {
  const call = async (method, path, body) => {
    const r = await fetchFn(base + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
    let j = null; try { j = await r.json(); } catch { /* no body */ }
    return { status: r.status, body: j };
  };
  const safeError = (r, value) => {
    let m = typeof r.body?.error === 'string' ? r.body.error : `OneCLI answered ${r.status}`;
    if (value && m.includes(value)) m = `OneCLI answered ${r.status}`;
    return m.slice(0, 160);
  };
  return {
    // Names, hosts and how each is sent. OneCLI does not return values; this keeps only the fields the page shows.
    async list() {
      const r = await call('GET', '/api/secrets');
      if (r.status !== 200 || !Array.isArray(r.body)) throw new Error('OneCLI did not list the keys.');
      return r.body.filter((s) => s && typeof s.id === 'string').map((s) => ({
        id: s.id, name: String(s.name ?? '').slice(0, 80), host: String(s.hostPattern ?? '').slice(0, 120),
        how: s.injectionConfig?.headerName ? `${s.injectionConfig.headerName}${/^Bearer\b/.test(s.injectionConfig.valueFormat ?? '') ? ' (Bearer)' : ''}` : 'other',
      }));
    },
    async create(c) {
      const p = PRESETS[c.preset];
      const r = await call('POST', '/api/secrets', { name: c.name, type: 'generic', valueSource: 'inline', value: c.value, hostPattern: c.host, injectionConfig: { headerName: p.headerName, valueFormat: p.valueFormat } });
      if (r.status !== 201 && r.status !== 200) throw new Error(safeError(r, c.value));
    },
    async replace(c) {
      const r = await call('PATCH', `/api/secrets/${c.id}`, { valueSource: 'inline', value: c.value });
      if (r.status !== 200) throw new Error(safeError(r, c.value));
    },
  };
}
