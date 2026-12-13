// hive-web authentication: one password per tenant, scrypt-hashed, in ~/.config/hive-web/auth.json (0600).
// Sessions are signed cookies; the signing secret lives in the same file, so changing the password (or `--sessions-only`) rotates the secret
// and every session already issued stops working at once (the server re-reads the file when it changes; no restart).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SESSION_SECONDS = 12 * 3600;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L: easy to read out and type

export function authFile(env = process.env) {
  return env.HIVE_WEB_AUTH || path.join(env.HIVE_WEB_HOME || process.env.HOME || '.', '.config', 'hive-web', 'auth.json');
}

export function newPassword() {
  // 4 groups of 5 from a 31-character alphabet: about 99 bits. Rejection sampling keeps it unbiased.
  const out = [];
  while (out.length < 20) for (const b of crypto.randomBytes(32)) if (b < 248 && out.length < 20) out.push(ALPHABET[b % 31]);
  return [0, 5, 10, 15].map((i) => out.slice(i, i + 5).join('')).join('-');
}

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export function hashPassword(pw, salt) { return crypto.scryptSync(normalise(pw), salt, 32, SCRYPT); }
// Typing habits: case and the dashes do not matter.
export function normalise(pw) { return String(pw).toUpperCase().replace(/[\s-]/g, ''); }

/** Write a new auth file. `password` null keeps the current one and only rotates the session secret. Returns the new password or null. */
export function writeAuth(file, { password = undefined } = {}) {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  let pw = null;
  if (password === undefined || password === 'new') {
    pw = newPassword();
  } else if (password === null) {
    if (!rec) throw new Error('no password is set yet; run without --sessions-only first');
  } else pw = password;
  const salt = pw ? crypto.randomBytes(16) : Buffer.from(rec.salt, 'base64');
  const hash = pw ? hashPassword(pw, salt) : Buffer.from(rec.hash, 'base64');
  const next = {
    v: 1, salt: salt.toString('base64'), hash: hash.toString('base64'),
    secret: crypto.randomBytes(32).toString('base64'), changed: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return pw;
}

/** Reads the auth file again only when it changed on disk. */
export function authStore(file) {
  let sig = '', rec = null;
  return () => {
    let st;
    try { st = fs.statSync(file); } catch { rec = null; sig = ''; return null; }
    const s = `${st.mtimeMs}:${st.size}:${st.ino}`;
    if (s !== sig) {
      try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); sig = s; } catch { rec = null; }
    }
    return rec;
  };
}

export function checkPassword(rec, pw) {
  if (!rec || typeof pw !== 'string' || pw.length > 200) return false;
  const got = hashPassword(pw, Buffer.from(rec.salt, 'base64'));
  return crypto.timingSafeEqual(got, Buffer.from(rec.hash, 'base64'));
}

const b64u = (b) => Buffer.from(b).toString('base64url');
export function makeSession(rec, now = Date.now()) {
  const payload = b64u(JSON.stringify({ iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + SESSION_SECONDS, n: crypto.randomBytes(8).toString('hex') }));
  const sig = crypto.createHmac('sha256', Buffer.from(rec.secret, 'base64')).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
export function checkSession(rec, cookie, now = Date.now()) {
  if (!rec || typeof cookie !== 'string') return false;
  const [payload, sig, extra] = cookie.split('.');
  if (!payload || !sig || extra !== undefined) return false;
  const want = crypto.createHmac('sha256', Buffer.from(rec.secret, 'base64')).update(payload).digest();
  let got; try { got = Buffer.from(sig, 'base64url'); } catch { return false; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return false;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).exp * 1000 > now; } catch { return false; }
}

/** Failed-login limiter: after 5 failures, locks for 2^(n-5) seconds up to 15 minutes. One success resets. Global on purpose (one owner, tailnet only). */
export function limiter(now = () => Date.now()) {
  let fails = 0, until = 0;
  return {
    locked() { return Math.max(0, Math.ceil((until - now()) / 1000)); },
    fail() { fails++; if (fails >= 5) until = now() + Math.min(900, 2 ** (fails - 5)) * 1000; },
    ok() { fails = 0; until = 0; },
  };
}
