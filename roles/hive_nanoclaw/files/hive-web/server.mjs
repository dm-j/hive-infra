#!/usr/bin/env node
// hive-web: the tenant's browser page (status and chat). Zero dependencies. Loopback only; publish it with `tailscale serve`.
// Everything except the login page needs a signed session cookie (auth.mjs). Message text is held in memory only, never logged or stored.
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { authFile, authStore, checkPassword, checkSession, makeSession, limiter, SESSION_SECONDS } from './auth.mjs';
import { collect } from './status.mjs';
import { HTML, CSS, JS } from './static.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function makeServer(env = process.env) {
  const home = env.HIVE_WEB_HOME || env.HOME;
  const cfg = {
    home,
    sock: env.HIVE_NCL_SOCKET || path.join(home, 'nanoclaw', 'data', 'ncl.sock'),
    cliSock: env.HIVE_CLI_SOCKET || path.join(home, 'nanoclaw', 'data', 'cli.sock'),
    backupFile: env.HIVE_BACKUP_PUBLISHED || undefined,
    digestFailLog: env.HIVE_WEB_DIGEST_LOG || path.join(home, 'vault-services', 'manager', 'git', 'digest-failures.jsonl'),
  };
  // Who this page is for: written by Ansible from the tenant's declaration (root-owned, next to the code); read each time, never trusted as HTML.
  const identFile = env.HIVE_WEB_IDENTITY || fileURLToPath(new URL('./identity.json', import.meta.url));
  const who = () => {
    try { const j = JSON.parse(readFileSync(identFile, 'utf8')); return { tenant: String(j.tenant || '').slice(0, 64), owner: String(j.owner || '').slice(0, 120) }; }
    catch { return { tenant: '', owner: '' }; }
  };
  const secure = env.HIVE_WEB_SECURE !== '0';
  const store = authStore(authFile(env));
  const lim = limiter();
  const MAX_BODY = 8192;

  // ---- chat bridge: one connection to the CLI channel, replies kept in memory (last 200) ----
  const log = []; let seq = 0; let conn = null; let waiters = [];
  const push = (m) => { log.push({ n: ++seq, ...m }); if (log.length > 200) log.shift(); const w = waiters; waiters = []; w.forEach((f) => f()); };
  function ensureConn() {
    if (conn && !conn.destroyed) return Promise.resolve(conn);
    return new Promise((resolve, reject) => {
      const c = net.createConnection(cfg.cliSock);
      let buf = '';
      c.once('connect', () => { conn = c; resolve(c); });
      c.once('error', (e) => { if (conn === c) conn = null; reject(e); });
      c.on('data', (d) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try { const o = JSON.parse(line); if (typeof o.text === 'string') push({ text: o.text.slice(0, 20000), failure: !!o.failureNotice }); } catch { /* ignore */ }
        }
      });
      c.on('close', () => { if (conn === c) conn = null; });
    });
  }
  let lastSend = 0;

  const send = (res, code, body, type = 'application/json', extra = {}) => {
    res.writeHead(code, {
      'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      ...extra,
    });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const cookieOf = (req) => (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith('hw='))?.slice(3) ?? '';
  const sessionOk = (req) => checkSession(store(), cookieOf(req));
  const readJson = (req) => new Promise((resolve, reject) => {
    let n = 0, s = '';
    req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { reject(new Error('too big')); req.destroy(); } else s += d; });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { reject(new Error('bad json')); } });
  });
  const sameOrigin = (req) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET') {
        if (url.pathname === '/') return send(res, 200, HTML, 'text/html');
        if (url.pathname === '/app.js') return send(res, 200, JS, 'text/javascript');
        if (url.pathname === '/app.css') return send(res, 200, CSS, 'text/css');
        // The tenant's account name is public (the login page says which page this is); the owner's name only after sign-in.
        if (url.pathname === '/api/who') return send(res, 200, { tenant: who().tenant });
        if (url.pathname === '/api/status') {
          if (!sessionOk(req)) return send(res, 401, { error: 'sign in' });
          return send(res, 200, { ...(await collect(cfg)), ...who() });
        }
        if (url.pathname === '/api/chat') {
          if (!sessionOk(req)) return send(res, 401, { error: 'sign in' });
          const after = Number(url.searchParams.get('after')) || 0;
          const out = () => ({ messages: log.filter((m) => m.n > after).map(({ text, failure }) => ({ text, failure })), next: seq });
          if (seq > after) return send(res, 200, out());
          const t = setTimeout(() => { waiters = waiters.filter((f) => f !== done); done(); }, 25000);
          function done() { clearTimeout(t); if (!res.writableEnded) send(res, 200, out()); }
          waiters.push(done); req.on('close', () => { waiters = waiters.filter((f) => f !== done); clearTimeout(t); });
          return;
        }
        return send(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, { error: 'wrong origin' });
        if (url.pathname === '/api/login') {
          const wait = lim.locked();
          if (wait) return send(res, 429, { error: `Too many tries. Wait ${wait} seconds.` }, undefined, { 'retry-after': String(wait) });
          const body = await readJson(req);
          const rec = store();
          if (rec && checkPassword(rec, body.password)) {
            lim.ok();
            const ck = `hw=${makeSession(rec)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
            return send(res, 200, { ok: true }, undefined, { 'set-cookie': ck });
          }
          lim.fail();
          await new Promise((r) => setTimeout(r, 600));
          return send(res, 401, { error: rec ? 'That password is not right.' : 'No password has been set up yet. Ask the administrator.' });
        }
        if (url.pathname === '/api/logout') {
          return send(res, 200, { ok: true }, undefined, { 'set-cookie': `hw=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}` });
        }
        if (url.pathname === '/api/chat') {
          if (!sessionOk(req)) return send(res, 401, { error: 'sign in' });
          const body = await readJson(req);
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (!text || text.length > 4000) return send(res, 400, { error: 'Message is empty or too long.' });
          if (Date.now() - lastSend < 700) return send(res, 429, { error: 'Slow down a little.' });
          lastSend = Date.now();
          try { const c = await ensureConn(); c.write(JSON.stringify({ text }) + '\n'); } // never a `to`: the page can only talk to cli/local
          catch { return send(res, 502, { error: 'The chat is not reachable right now.' }); }
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'not found' });
      }
      return send(res, 405, { error: 'method not allowed' });
    } catch (e) {
      return send(res, 400, { error: 'bad request' });
    }
  });
  server.on('close', () => { if (conn) conn.destroy(); });
  return server;
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs') && !process.env.HIVE_WEB_NO_LISTEN) {
  const port = Number(process.env.HIVE_WEB_PORT || 8480);
  makeServer().listen(port, '127.0.0.1', () => process.stdout.write(`hive-web listening on 127.0.0.1:${port}\n`));
}
