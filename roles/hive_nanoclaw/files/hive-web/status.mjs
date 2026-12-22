// What the page shows about the tenant. FACTS ONLY: names, settings, counts, times. Never message text, never secrets.
// It asks the tenant's own ncl socket a closed list of read verbs (the same list as the Concierge shims tenant/status and agent/list).
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const AGENT_CAP = 5;
const READ = new Set(['status', 'groups list', 'groups config get', 'wirings list', 'messaging-groups list', 'shims list']);

export function ncl(sock, command, args = {}) {
  if (!READ.has(command)) return Promise.reject(new Error(`refused: ${command}`));
  return new Promise((resolve, reject) => {
    const c = net.createConnection(sock);
    let buf = '';
    const t = setTimeout(() => { c.destroy(); reject(new Error('the host did not answer')); }, 10000);
    c.on('connect', () => c.write(JSON.stringify({ id: randomUUID(), command: command.split(' ').join('-'), args }) + '\n'));
    c.on('data', (d) => {
      buf += d.toString('utf8');
      const i = buf.indexOf('\n');
      if (i < 0) return;
      clearTimeout(t); c.end();
      try { const r = JSON.parse(buf.slice(0, i)); r.ok ? resolve(r.data) : reject(new Error(`${command} failed: ${String(r.error?.message ?? '').slice(0, 120)}`)); } catch (e) { reject(e); }
    });
    c.on('error', (e) => { clearTimeout(t); reject(new Error(`cannot reach the host (${e.code ?? e.message})`)); });
  });
}

function kv(file, key) {
  try {
    const l = fs.readFileSync(file, 'utf8').split('\n').filter((x) => x.startsWith(key + '=')).pop();
    return l ? l.slice(key.length + 1).trim() : '';
  } catch { return ''; }
}

/** Failures in the last 24 h from the digest failure log (one JSON object per line); null when there is no log to read. */
export function digestFailures(file, now = Date.now()) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  let n = 0, last = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o.final === false) continue; // a retry or a fallback that was then answered is not a failure
      const t = Date.parse(o.at ?? o.time ?? o.ts ?? '');
      if (Number.isFinite(t) && now - t < 86400000) { n++; last = { at: new Date(t).toISOString(), class: String(o.class ?? 'error') }; }
    } catch { /* skip a bad line */ }
  }
  return { last24h: n, last };
}

/**
 * The Seeker's own summary of its last 24 h of briefings (GET /health on its socket): counts and times only, never any text. Null when the Seeker
 * cannot be reached or is an older build with no summary, so the page simply shows nothing rather than a false "no briefings".
 */
export function seekerBriefing(sock, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const num = (v) => (Number.isFinite(v) ? v : null);
    const req = http.get({ socketPath: sock, path: '/health', timeout: timeoutMs }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; if (b.length > 100000) req.destroy(); });
      res.on('end', () => {
        try {
          const s = JSON.parse(b).briefing;
          if (!s || typeof s !== 'object') return resolve(null);
          const rules = {};
          for (const [k, v] of Object.entries(s.rejected_rules ?? {})) if (/^[a-z-]{1,40}$/.test(k) && Number.isFinite(v)) rules[k] = v;
          resolve({ hours: num(s.window_h), n: num(s.n) ?? 0, ok: num(s.ok) ?? 0, failed: num(s.failed) ?? 0, p50Ms: num(s.p50_ms), maxMs: num(s.max_ms), resubmitted: num(s.resubmitted) ?? 0, rules });
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

export async function collect(cfg, now = Date.now()) {
  const out = { at: new Date(now).toISOString(), cap: AGENT_CAP, problems: [] };
  try {
    const st = await ncl(cfg.sock, 'status');
    out.host = { startedAt: st.started_at, channels: (st.channels || []).map((c) => ({ name: String(c.instance ?? c.type), type: String(c.type), connected: !!c.connected })) };
    const groups = await ncl(cfg.sock, 'groups list');
    const wirings = await ncl(cfg.sock, 'wirings list');
    const mgs = await ncl(cfg.sock, 'messaging-groups list');
    const shims = await ncl(cfg.sock, 'shims list').catch(() => []);
    const chat = new Map(mgs.map((m) => [m.id, { name: m.name || m.channel_type, type: m.channel_type, platform: m.platform_id }]));
    out.agents = [];
    for (const g of groups) {
      const cfgs = await ncl(cfg.sock, 'groups config get', { id: g.id });
      const mine = wirings.filter((w) => w.agent_group_id === g.id).map((w) => chat.get(w.messaging_group_id)).filter(Boolean);
      out.agents.push({
        name: g.name, folder: g.folder, model: cfgs.model ?? 'default', created: String(g.created_at).slice(0, 10),
        chats: [...new Set(mine.map((m) => m.name))],
        onCli: mine.some((m) => m.type === 'cli' && m.platform === 'local'),
        shims: shims.filter((s) => s.agent_group_id === g.id && s.state === 'active').map((s) => s.shim_id).sort(),
        shimProblems: shims.filter((s) => s.agent_group_id === g.id && s.state !== 'active').length,
      });
    }
    out.agents.sort((a, b) => a.name.localeCompare(b.name));
    if (out.host.channels.some((c) => !c.connected)) out.problems.push('A chat is not connected.');
    if (out.agents.length > AGENT_CAP) out.problems.push('More agents than the usual limit.');
  } catch (e) {
    out.problems.push(`The host could not be read: ${e.message}.`);
  }
  // The root-run local backup publishes its last good time here (hive-restic-run); the tenant cannot read the root-only status file.
  const last = Number(kv(cfg.backupFile || path.join('/var/lib/hive-restic-request', path.basename(cfg.home), 'last-success'), 'last_success'));
  out.backup = { lastLocal: last ? new Date(last * 1000).toISOString() : null };
  if (!last) out.problems.push('No local backup is recorded.');
  else if (now / 1000 - last > 36 * 3600) out.problems.push('The last local backup is more than a day and a half old.');
  out.digest = cfg.digestFailLog ? digestFailures(cfg.digestFailLog, now) : null;
  if (out.digest && out.digest.last24h > 0) out.problems.push(`${out.digest.last24h} memory-digest failure(s) in the last day.`);
  out.briefing = cfg.seekerSock ? await seekerBriefing(cfg.seekerSock) : null;
  const b = out.briefing;
  if (b && b.n >= 5 && b.failed / b.n >= 0.3) out.problems.push(`${b.failed} of ${b.n} memory briefings failed in the last day.`);
  else if (b && b.n >= 5 && b.p50Ms > 20000) out.problems.push(`Memory briefings are slow (typically ${Math.round(b.p50Ms / 1000)} s).`);
  return out;
}
