#!/usr/bin/env node
// Make a Debian 13 preseed for a Hive host, and serve it once to the installer. Runs the same on Windows, Linux and macOS; needs only Node 20+
// (no packages, no bash, no openssl).
//
//   node scripts/make-preseed.mjs                 guided: asks each setting in turn (Enter accepts the default), then a summary to confirm
//   node scripts/make-preseed.mjs --user NAME ... any setting given as a flag is not asked: --user --hostname --timezone --locale --keymap
//                                 --ssh-key-file FILE (repeatable) --ssh-key "ssh-ed25519 AAAA..." --out DIR --port 8000 --no-serve
//                                 --serve-minutes 30 --non-interactive (never ask; needs --user and HIVE_PRESEED_HASH)
//
//   The admin PASSWORD is mandatory: typed twice at a hidden prompt (at least 8 characters), stored only as a SHA-512 crypt hash.
//   SSH public keys are optional; with none, you log in by password. Private keys are refused.
//   Unless --no-serve (or you answer no), it then serves the file ONCE to a private-network address and stops itself.
//   HIVE_PRESEED_HASH supplies an existing $6$ hash instead of the prompt (scripted use; implies no questions).
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, networkInterfaces, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(here, '..', 'installer', 'preseed', 'hive.preseed.tmpl');
const B64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const sha512 = (...parts) => { const h = createHash('sha512'); for (const p of parts) h.update(p); return h.digest(); };

// --- SHA-512 crypt ($6$), as specified by Drepper's "Unix crypt using SHA-256 and SHA-512" (verified against its test vectors in the tests).
export function sha512crypt(password, salt = randomSalt(), rounds = 5000) {
  const key = Buffer.from(password, 'utf8');
  const s = Buffer.from(salt.slice(0, 16), 'utf8');
  const B = sha512(key, s, key);
  const ctx = [key, s];
  for (let n = key.length; n > 0; n -= 64) ctx.push(B.subarray(0, Math.min(n, 64)));
  for (let n = key.length; n > 0; n >>= 1) ctx.push(n & 1 ? B : key);
  let A = sha512(...ctx);
  const repeat = (buf, times) => Buffer.concat(Array.from({ length: times }, () => buf));
  const DP = sha512(repeat(key, key.length));
  const P = Buffer.alloc(key.length); for (let i = 0; i < key.length; i++) P[i] = DP[i % 64];
  const DS = sha512(repeat(s, 16 + A[0]));
  const S = Buffer.alloc(s.length); for (let i = 0; i < s.length; i++) S[i] = DS[i % 64];
  for (let i = 0; i < rounds; i++) {
    const c = [i & 1 ? P : A];
    if (i % 3) c.push(S);
    if (i % 7) c.push(P);
    c.push(i & 1 ? A : P);
    A = sha512(...c);
  }
  let out = '';
  const enc = (b2, b1, b0, n) => { let w = (A[b2] << 16) | (A[b1] << 8) | A[b0]; for (let i = 0; i < n; i++) { out += B64[w & 63]; w >>= 6; } };
  const order = [[0, 21, 42], [22, 43, 1], [44, 2, 23], [3, 24, 45], [25, 46, 4], [47, 5, 26], [6, 27, 48], [28, 49, 7], [50, 8, 29], [9, 30, 51],
    [31, 52, 10], [53, 11, 32], [12, 33, 54], [34, 55, 13], [56, 14, 35], [15, 36, 57], [37, 58, 16], [59, 17, 38], [18, 39, 60], [40, 61, 19], [62, 20, 41]];
  for (const [a, b, c] of order) enc(a, b, c, 4);
  w3(A[63]);
  function w3(last) { let w = last; for (let i = 0; i < 2; i++) { out += B64[w & 63]; w >>= 6; } }
  return `$6$${rounds === 5000 ? '' : `rounds=${rounds}$`}${salt.slice(0, 16)}$${out}`;
}
function randomSalt() { return Array.from(randomBytes(16), (b) => B64[b & 63]).join(''); }

// --- validation
const RE = {
  host: /^[a-z0-9][a-z0-9-]{0,62}$/, user: /^[a-z_][a-z0-9_-]{0,31}$/, tz: /^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/,
  locale: /^([a-z]{2})_([A-Z]{2})\.UTF-8$/, keymap: /^[a-z]{2}(-[a-z0-9]+)?$/,
  hash: /^\$6\$[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{86}$/,
  key: /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]+=*( [A-Za-z0-9@._:+=-]+)*$/,
};
// The default hostname: hive- plus 4 random hex digits, so two machines on one network do not collide.
export const randomHostname = () => `hive-${randomBytes(2).toString('hex')}`;
export class Refusal extends Error {}
const refuse = (m) => { throw new Refusal(m); };

// One place for the rules, used by the wizard (to re-ask) and by render (to refuse). Each returns null when fine, else what is wrong.
export const CHECK = {
  user: (v) => (RE.user.test(v) && v !== 'root' ? null : 'use a normal lowercase account name: letters, digits, _ and -, starting with a letter; not root'),
  host: (v) => (RE.host.test(v) ? null : 'use lowercase letters, digits and hyphens (up to 63), starting with a letter or digit'),
  tz: (v) => (RE.tz.test(v) ? null : 'use an IANA time zone such as Europe/London or UTC'),
  locale: (v) => (RE.locale.test(v) ? null : 'use a form like en_GB.UTF-8'),
  keymap: (v) => (RE.keymap.test(v) ? null : 'use a keyboard layout code such as gb or us'),
  password: (v) => (v.length >= 8 ? null : 'use at least 8 characters'),
};

// Public keys only; one per line; characters limited so a key can never break out of the quoted late_command.
export function parseKeys(text, source) {
  const keys = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line.includes('PRIVATE KEY')) refuse(`${source} contains a PRIVATE key. Give the .pub file.`);
    if (!RE.key.test(line)) refuse(`${source}: not a plain public key line: ${line.slice(0, 40)}...`);
    keys.push(line);
  }
  return keys;
}

export function render(o, template = readFileSync(TEMPLATE, 'utf8')) {
  const { host = randomHostname(), user, tz = 'Europe/London', locale = 'en_GB.UTF-8', keymap = 'gb', hash, keys = [] } = o;
  if (!user) refuse('--user is required (the admin account; it gets sudo)');
  for (const [k, v] of [['host', host], ['user', user], ['tz', tz], ['locale', locale], ['keymap', keymap]]) { const e = CHECK[k](v); if (e) refuse(`${k}: ${e}`); }
  const lm = RE.locale.exec(locale);
  if (!hash || !RE.hash.test(hash)) refuse('a SHA-512 password hash ($6$...) is required: the password is mandatory');
  for (const k of keys) if (!RE.key.test(k)) refuse(`not a plain public key line: ${k.slice(0, 40)}...`);

  // late_command runs in the installer with the new system at /target. Every value in it is validated above.
  const late = [`in-target install -d -m 755 -o ${user} -g ${user} /home/${user}`];
  if (keys.length) {
    late.push(`in-target install -d -m 700 -o ${user} -g ${user} /home/${user}/.ssh`);
    for (const k of keys) late.push(`echo '${k}' >> /target/home/${user}/.ssh/authorized_keys`);
    late.push(`in-target chown ${user}:${user} /home/${user}/.ssh/authorized_keys`, `in-target chmod 600 /home/${user}/.ssh/authorized_keys`);
  }
  const note = 'Hive host. Next: git clone https://github.com/dm-j/hive-infra.git && bash hive-infra/scripts/install-hive.sh  (see docs/blank-to-agent.md Part 2)';
  late.push(`echo '${note}' > /target/home/${user}/START-HERE.txt`, `in-target chown ${user}:${user} /home/${user}/START-HERE.txt`);

  const values = { LOCALE: locale, LANG: lm[1], COUNTRY: lm[2], KEYMAP: keymap, TIMEZONE: tz, HOSTNAME: host, USERNAME: user, PASSHASH: hash, LATE: late.join('; ') };
  // function replacers: the values are inserted literally ("$&" and friends mean nothing here)
  const out = template.replace(/@([A-Z]+)@/g, (m, k) => (k in values ? values[k] : refuse(`template placeholder ${m} has no value`)));
  return { text: out.replace(/\r\n/g, '\n'), late: values.LATE };
}

// --- serving: once, to private addresses only, then stop
export function isPrivateAddress(a = '') {
  a = a.replace(/^::ffff:/, '');
  if (a === '::1' || /^fe80:/i.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a)) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a); if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
}

export function serveOnce({ content, port = 8000, host = '0.0.0.0', minutes = 30, name = 'hive.preseed.cfg', log = () => {} }) {
  return new Promise((resolveServe) => {
    let done = false;
    const finish = (how) => { if (done) return; done = true; clearTimeout(timer); server.close(); server.closeAllConnections?.(); resolveServe(how); };
    const server = createServer((req, res) => {
      if (!isPrivateAddress(req.socket.remoteAddress)) { log(`refused ${req.socket.remoteAddress} (not a private network address)`); res.writeHead(403).end(); return; }
      if (req.method !== 'GET' || req.url.split('?')[0] !== `/${name}`) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(content), connection: 'close' });
      res.end(content, () => { log(`served to ${req.socket.remoteAddress}`); finish('served'); });
    });
    const timer = setTimeout(() => finish('timeout'), minutes * 60000);
    server.listen(port, host, () => log(`listening on port ${server.address().port}`, server.address().port));
    server.on('error', (e) => { log(`cannot listen: ${e.message}`); finish('error'); });
  });
}

// --- terminal input: one line, optionally hidden (works in cmd, PowerShell, Windows Terminal, and POSIX terminals)
function readLine(prompt, hidden = false) {
  return new Promise((res, rej) => {
    if (!process.stdin.isTTY) return rej(new Refusal('no terminal to ask questions on (give the options as flags and set HIVE_PRESEED_HASH for scripted use)'));
    process.stderr.write(prompt);
    let buf = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const stop = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { stop(); process.stderr.write('\n'); return res(buf); }
        if (ch === '\u0003' || ch === '\u0004') { stop(); process.stderr.write('\n(cancelled: nothing was written)\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') { if (buf) { buf = buf.slice(0, -1); if (!hidden) process.stderr.write('\b \b'); } }
        else if (ch >= ' ') { buf += ch; if (!hidden) process.stderr.write(ch); }
      }
    };
    process.stdin.on('data', onData);
  });
}

// --- the guided workflow. `io` = { say(text), line(prompt), hidden(prompt) }, so tests can script it. `preset` holds anything already given
// as a flag: those questions are skipped. Returns the settings once the operator confirms the summary (or asks to start over).
export function detectDefaults(env = {}) {
  let tz = 'Europe/London';
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z && RE.tz.test(z)) tz = z; } catch { /* keep the fallback */ }
  const login = (env.login ?? '').toLowerCase();
  return { user: login && !CHECK.user(login) ? login : undefined, host: randomHostname(), tz, locale: 'en_GB.UTF-8', keymap: 'gb' };
}

export function listPublicKeyFiles(dir) {
  try { return readdirSync(dir).filter((f) => f.endsWith('.pub')).sort().map((f) => join(dir, f)); } catch { return []; }
}

export async function wizard(io, preset = {}, defaults = detectDefaults(), sshDir = join(homedir(), '.ssh')) {
  const { say } = io;
  say('\nHive host preseed: a few questions. Press Enter to accept the value in [brackets]. Ctrl+C cancels (nothing is written).\n');
  for (;;) {
    const ask = async (name, label, check, help) => {
      if (preset[name] !== undefined) { say(`  ${label}: ${preset[name]}   (given as a flag)`); return preset[name]; }
      for (;;) {
        if (help) say(`  ${help}`);
        const def = defaults[name];
        const v = ((await io.line(`${label}${def ? ` [${def}]` : ' (required)'}: `)).trim()) || def;
        if (!v) { say('  A value is needed.'); continue; }
        const err = check(v); if (!err) return v;
        say(`  ${err}`);
      }
    };
    const user = await ask('user', 'Admin account name', CHECK.user, 'The account you will log in as. It gets sudo. (Not root.)');
    const host = await ask('host', 'Machine hostname', CHECK.host, 'The name on your network. Any valid name works; the Ansible inventory name stays "hive" regardless.');
    const tz = await ask('tz', 'Time zone', CHECK.tz);
    const locale = await ask('locale', 'Locale', CHECK.locale);
    const keymap = await ask('keymap', 'Keyboard layout', CHECK.keymap);

    const keys = [...(preset.keys ?? [])];
    if (preset.keys?.length) say(`  SSH keys: ${keys.length}   (given as flags)`);
    else {
      say('\n  SSH public keys are optional: with one you can log in without typing the password. Public keys only (the .pub file).');
      for (;;) {
        const found = listPublicKeyFiles(sshDir);
        found.forEach((f, i) => say(`    ${i + 1}) ${f}`));
        const a = (await io.line(`SSH key: ${found.length ? 'number from the list, ' : ''}path to a .pub file, or Enter to ${keys.length ? 'finish' : 'skip'}: `)).trim().replace(/^"(.*)"$/, '$1');
        if (!a) break;
        const file = /^\d+$/.test(a) ? found[Number(a) - 1] : a;
        if (!file || !existsSync(file)) { say('  No such file.'); continue; }
        try { const k = parseKeys(readFileSync(file, 'utf8'), file); if (!k.length) { say('  That file holds no key.'); continue; } keys.push(...k); say(`  added ${k.length} key(s) from ${file}`); }
        catch (e) { if (e instanceof Refusal) say(`  ${e.message}`); else throw e; }
      }
    }

    let password;
    if (preset.password !== undefined) password = preset.password;
    else {
      say('\n  The admin password is required (it is what sudo asks for). Stored only as a hash.');
      for (;;) {
        const p1 = await io.hidden(`Password for ${user}: `);
        const err = CHECK.password(p1); if (err) { say(`  ${err}`); continue; }
        if (p1 !== await io.hidden('Again: ')) { say('  They differ. Try again.'); continue; }
        password = p1; break;
      }
    }
    const serve = preset.serve === false ? false
      : ['', 'y', 'yes'].includes((await io.line('\nServe the file to the installer from this computer now? [Y/n]: ')).trim().toLowerCase());

    say(`\nSummary\n  admin account : ${user}\n  hostname      : ${host}\n  time zone     : ${tz}\n  locale        : ${locale}\n  keyboard      : ${keymap}\n  SSH keys      : ${keys.length ? `${keys.length} (login without password possible)` : 'none (password login)'}\n  password      : set\n  serve now     : ${serve ? 'yes (once, then stops)' : 'no'}`);
    say('  Not preseeded, by design: which disk is erased, and the final "write the changes" confirmation. You answer those.');
    const c = (await io.line('\nWrite it? [Y]es / [n]o, start over: ')).trim().toLowerCase();
    if (['', 'y', 'yes'].includes(c)) return { user, host, tz, locale, keymap, keys, password, serve };
    say('\nStarting over.');
  }
}

async function main(argv) {
  const o = { keys: [], serve: true, out: './preseed-out', port: 8000, minutes: 30 };
  const val = (i) => argv[i + 1] ?? refuse(`${argv[i]} needs a value`);
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case '--user': o.user = val(i++); break; case '--hostname': o.host = val(i++); break; case '--timezone': o.tz = val(i++); break;
      case '--locale': o.locale = val(i++); break; case '--keymap': o.keymap = val(i++); break; case '--out': o.out = val(i++); break;
      case '--port': o.port = Number(val(i++)); break; case '--serve-minutes': o.minutes = Number(val(i++)); break;
      case '--no-serve': o.serve = false; break;
      case '--non-interactive': o.nonInteractive = true; break;
      case '--ssh-key-file': { const f = val(i++); if (!existsSync(f)) refuse(`no such key file: ${f}`); o.keys.push(...parseKeys(readFileSync(f, 'utf8'), f)); break; }
      case '--ssh-key': o.keys.push(...parseKeys(val(i++), '--ssh-key')); break;
      case '-h': case '--help': console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return 0;
      default: refuse(`unknown option: ${argv[i]}`);
    }
  }
  if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) refuse('--port must be 0-65535');
  // Interactive (the default on a terminal): the wizard asks for everything not already given as a flag. A supplied hash, or --non-interactive,
  // skips it; then --user and the hash are required (the password is mandatory either way).
  const hostGiven = o.host !== undefined;
  o.host ??= randomHostname();   // the same default as the wizard offers; chosen once so the file and the boot line agree
  if (process.env.HIVE_PRESEED_HASH) o.hash = process.env.HIVE_PRESEED_HASH;
  else if (process.stdin.isTTY && !o.nonInteractive) {
    const io = { say: (t) => console.error(t), line: (p) => readLine(p, false), hidden: (p) => readLine(p, true) };
    const preset = { user: o.user, host: hostGiven ? o.host : undefined, tz: o.tz, locale: o.locale, keymap: o.keymap, keys: o.keys.length ? o.keys : undefined, serve: o.serve ? undefined : false };
    const w = await wizard(io, preset, { ...detectDefaults({ login: userInfo().username }), host: o.host });
    Object.assign(o, { user: w.user, host: w.host, tz: w.tz, locale: w.locale, keymap: w.keymap, keys: w.keys, serve: w.serve });
    o.hash = sha512crypt(w.password);
  } else {
    if (!o.user) refuse('--user is required when not asking questions (the admin account; it gets sudo)');
    refuse('the password is mandatory and there is no terminal to ask for it: run this in a terminal, or set HIVE_PRESEED_HASH to a $6$ hash');
  }
  const { text } = render(o);
  mkdirSync(o.out, { recursive: true });
  const file = join(o.out, 'hive.preseed.cfg');
  writeFileSync(file, text, { mode: 0o600 });
  console.log(`wrote ${resolve(file)}  (admin: ${o.user}, host: ${o.host}, ${o.keys.length} SSH key(s), password: set; the file holds a password hash: do not publish it)`);
  const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);
  const ip = ips[0] ?? 'THIS-COMPUTERS-IP';
  console.log(`
Boot the Debian 13 netinst USB on the server. At its boot menu press Esc (UEFI menu: 'e') and add this to the boot line:
    auto=true url=http://${ip}:${o.port || 8000}/hive.preseed.cfg hostname=${o.host} domain=
Do NOT add priority=critical. Everything is answered except which disk to erase and the final "write the changes" confirmation: you do those.
After the reboot, ssh in as ${o.user} and follow docs/blank-to-agent.md Part 2 (the file ~/START-HERE.txt says what to type).`);
  if (ips.length > 1) console.log(`(This computer has several addresses; use the one on the server's network: ${ips.join(', ')})`);
  if (!o.serve) { console.log('\n--no-serve: serve the folder yourself, or copy the file somewhere the installer can fetch it.'); return 0; }
  console.log(`\nServing it now (once, to private-network addresses only; it stops by itself after the installer has fetched it or after ${o.minutes} minutes).`
    + '\nIf Windows asks about allowing Node.js through the firewall, allow it on PRIVATE networks.\nWaiting for the installer...');
  const how = await serveOnce({ content: text, port: o.port, minutes: o.minutes, log: (m) => console.log(`  ${m}`) });
  console.log(how === 'served' ? 'Done: the installer fetched the preseed. Server stopped.' : `Server stopped (${how}). Run it again to serve again.`);
  return how === 'served' ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`make-preseed: ${e instanceof Refusal ? e.message : e.stack}`); process.exit(e instanceof Refusal ? 2 : 3); });
}
