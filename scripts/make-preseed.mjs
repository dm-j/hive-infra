#!/usr/bin/env node
// Make a Debian 13 preseed for a Hive host, and serve it once to the installer. Runs the same on Windows, Linux and macOS; needs only Node 20+
// (no packages, no bash, no openssl).
//
//   node scripts/make-preseed.mjs                 guided: asks each setting in turn (Enter accepts the default), then a summary to confirm
//   node scripts/make-preseed.mjs --user NAME ... any setting given as a flag is not asked: --user --hostname --timezone --locale --keymap
//                                 --ssh-key-file FILE (repeatable) --ssh-key "ssh-ed25519 AAAA..." --out DIR --port 8000 --no-serve
//                                 --serve-minutes 30 --serve-grace 300 (seconds it keeps serving the installer that fetched it) --non-interactive (never ask; needs --user and HIVE_PRESEED_HASH)
//                                 --usb E:\ (put the answers on the Debian installer USB stick: it must be a writable stick made with Rufus in ISO Image mode)
//                                 --iso FILE.iso --usb E:\ (Windows, UEFI: ERASE the USB drive E:, build the installer on it from the ISO, then add the answers; the ISO is checked
//                                 against debian.org's SHA512SUMS first; --iso-sha512 HEX supplies the hash yourself; --confirm-erase E skips the typed confirmation)
//
//   Wi-Fi (guided only, and only when the answers go on a USB stick): skip, pick a network this computer can see, or type its name; then its password.
//   There is deliberately no flag for it. The Wi-Fi password is stored in PLAIN TEXT in the preseed file (the installer needs it as typed).
//
//   The admin PASSWORD is mandatory: typed twice at a hidden prompt (at least 8 characters), stored only as a SHA-512 crypt hash.
//   SSH public keys are optional; with none, you log in by password. Private keys are refused.
//   Unless --no-serve (or you answer no), it then serves the file to the first private-network installer that fetches it (and keeps serving only that machine for a short grace period) and stops itself.
//   HIVE_PRESEED_HASH supplies an existing $6$ hash instead of the prompt (scripted use; implies no questions).
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, cpSync, createReadStream } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { homedir, networkInterfaces, userInfo } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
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

// --- Wi-Fi. A network is { ssid, password }; an empty password means an open network. The values go on preseed lines as they are, so anything the
// line format would change (control characters, outer spaces, a trailing backslash) is refused rather than silently altered.
const lineSafe = (v) => (/[\u0000-\u001f\u007f]/.test(v) ? 'control characters are not allowed'
  : v !== v.trim() ? 'a space at the start or end cannot be preseeded: choose Skip and type it at the installer instead'
  : v.endsWith('\\') ? 'a backslash at the end cannot be preseeded: choose Skip and type it at the installer instead' : null);
CHECK.ssid = (v) => (!v ? 'a network name is needed' : Buffer.byteLength(v, 'utf8') > 32 ? 'a network name is at most 32 bytes' : lineSafe(v));
CHECK.wifiPassword = (v) => (v === '' ? null : lineSafe(v) ?? (/^[\x20-\x7e]{8,63}$/.test(v) ? null : 'a WPA password is 8 to 63 plain (ASCII) characters'));

function wifiLines(wifi) {
  if (!wifi) return '# Wi-Fi: not preseeded; if there is no cable, the installer asks.';
  const { ssid, password = '' } = wifi;
  const bad = CHECK.ssid(ssid) ?? CHECK.wifiPassword(password); if (bad) refuse(`Wi-Fi: ${bad}`);
  return [
    '# Wi-Fi. The installer still shows its list of networks: "Enter ESSID manually" is preselected, so press Enter there.',
    'd-i netcfg/wireless_show_essids select manual',
    `d-i netcfg/wireless_essid string ${ssid}`,
    `d-i netcfg/wireless_essid_again string ${ssid}`,
    ...(password ? ['d-i netcfg/wireless_security_type select wpa', `d-i netcfg/wireless_wpa string ${password}`]
      : ['d-i netcfg/wireless_security_type select wep/open', 'd-i netcfg/wireless_wep string']),
  ].join('\n');
}

// What kind of network, from what the operating system calls its security. Anything unrecognised is treated as password-protected.
const wifiKind = (auth) => (/enterprise|802\.1x/i.test(auth) ? 'enterprise' : /wep/i.test(auth) ? 'wep' : /^(open|--)?$/i.test(auth) ? 'open'
  : /wpa3/i.test(auth) && !/wpa2/i.test(auth) ? 'wpa3' : 'wpa');
const uniqueNetworks = (list) => [...new Map(list.filter((n) => n.ssid).map((n) => [n.ssid, n])).values()];

// `netsh wlan show networks`: blocks headed "SSID n : name", then Network type, Authentication, Encryption. The labels are translated on
// non-English Windows, so the fields are taken by position.
export function parseNetsh(text) {
  const found = []; let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const head = /^SSID \d+ :\s?(.*)$/.exec(line);
    if (head) { cur = { ssid: head[1].trim(), fields: [] }; found.push(cur); continue; }
    const field = /^\s+[^:]+:\s*(.*)$/.exec(line);
    if (cur && field && cur.fields.length < 3) cur.fields.push(field[1].trim());
  }
  return uniqueNetworks(found.map(({ ssid, fields: [, auth = '', cipher = ''] }) => ({ ssid, kind: wifiKind(/wep/i.test(cipher) ? 'WEP' : auth) })));
}

// `nmcli -t -f SSID,SECURITY device wifi list`: name:security, with ":" and "\" inside the name escaped by a backslash.
export function parseNmcli(text) {
  return uniqueNetworks(text.split(/\r?\n/).map((line) => {
    const m = /^((?:\\.|[^\\:])*):(.*)$/.exec(line);
    return m ? { ssid: m[1].replace(/\\(.)/g, '$1'), kind: wifiKind(m[2].trim()) } : { ssid: '' };
  }));
}

// The networks THIS computer can see: Windows (netsh) or Linux with NetworkManager (nmcli). Returns { networks, problem? }; never throws.
export function scanWifi(platform = process.platform, spawn = spawnSync) {
  const [cmd, args, parse] = platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'chcp 65001>nul & netsh wlan show networks'], parseNetsh]
    : platform === 'linux' ? ['nmcli', ['-t', '-f', 'SSID,SECURITY', 'device', 'wifi', 'list'], parseNmcli] : [];
  if (!cmd) return { networks: [], problem: 'listing networks is not supported on this system' };
  const r = spawn(cmd, args, { encoding: 'utf8', timeout: 20000 });
  const networks = r.error || r.status !== 0 ? [] : parse(r.stdout);
  if (networks.length) return { networks };
  return { networks, problem: `no networks found (is Wi-Fi on?${platform === 'win32' ? ' Windows may also need Location services turned on to list them' : ''})` };
}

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
  const { host = randomHostname(), user, tz = 'Europe/London', locale = 'en_GB.UTF-8', keymap = 'gb', hash, keys = [], wifi } = o;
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

  const values = { LOCALE: locale, LANG: lm[1], COUNTRY: lm[2], KEYMAP: keymap, TIMEZONE: tz, HOSTNAME: host, USERNAME: user, PASSHASH: hash, LATE: late.join('; '), WIFI: wifiLines(wifi) };
  // function replacers: the values are inserted literally ("$&" and friends mean nothing here)
  const out = template.replace(/@([A-Z]+)@/g, (m, k) => (k in values ? values[k] : refuse(`template placeholder ${m} has no value`)));
  return { text: out.replace(/\r\n/g, '\n'), late: values.LATE };
}

// --- serving: to private addresses only, to the first installer that fetches it, then stop
const GRACE_SECONDS = 300;
export function isPrivateAddress(a = '') {
  a = a.replace(/^::ffff:/, '');
  if (a === '::1' || /^fe80:/i.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a)) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a); if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
}

// Which of this computer's addresses to put on the boot line. The installer is a NEW machine on the home network, so the right one is a home-network
// address on a real adapter. A Tailscale address (100.64.0.0/10) is not reachable from it, and the virtual adapters of WSL, Hyper-V, Docker and VMs
// are not on the home network either; they are listed last, never first. Best first.
const VIRTUAL_ADAPTER = /vethernet|wsl|hyper-v|docker|vbox|virtualbox|vmware|vmnet|veth|virbr|br-|tailscale|zerotier|utun|bluetooth|loopback/i;
export function lanAddresses(ifaces = networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(ifaces)) for (const n of list || []) {
    if (!n || n.internal || !(n.family === 'IPv4' || n.family === 4)) continue;
    const [a, b] = n.address.split('.').map(Number);
    let score;
    if (a === 169 && b === 254) continue;                       // link-local: no address was given
    else if (a === 192 && b === 168) score = 0;
    else if (a === 10) score = 1;
    else if (a === 172 && b >= 16 && b <= 31) score = 2;
    else if (a === 100 && b >= 64 && b <= 127) score = 8;       // carrier-grade NAT range: Tailscale
    else score = 9;                                             // anything else is not a home network
    if (VIRTUAL_ADAPTER.test(name)) score += 20;
    found.push({ address: n.address, adapter: name, score });
  }
  return found.sort((x, y) => x.score - y.score);
}

// Serves `content` to private-network addresses only. After the first successful fetch it keeps serving THAT SAME address for `graceMs` after its
// last fetch (the Debian installer may ask for the file more than once) and then stops; any other address is refused from then on.
export function serveOnce({ content, port = 8000, host = '0.0.0.0', minutes = 30, graceMs = 0, name = 'hive.preseed.cfg', log = () => {} }) {
  return new Promise((resolveServe) => {
    let done = false, owner = null, graceTimer = null, fetches = 0;
    const finish = (how) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(graceTimer); server.close(); server.closeAllConnections?.(); resolveServe(how); };
    const server = createServer((req, res) => {
      const from = req.socket.remoteAddress;
      if (!isPrivateAddress(from)) { log(`refused ${from} (not a private network address)`); res.writeHead(403).end(); return; }
      if (req.method !== 'GET' || req.url.split('?')[0] !== `/${name}`) { res.writeHead(404).end(); return; }
      if (owner && from !== owner) { log(`refused ${from} (the file was already fetched by ${owner})`); res.writeHead(403).end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(content), connection: 'close' });
      res.end(content, () => {
        owner = from; fetches++;
        log(`served to ${from}${fetches > 1 ? ` (fetch ${fetches})` : ''}`);
        clearTimeout(graceTimer);
        if (graceMs > 0) graceTimer = setTimeout(() => finish('served'), graceMs); else finish('served');
      });
    });
    const timer = setTimeout(() => finish('timeout'), minutes * 60000);
    server.listen(port, host, () => log(`listening on port ${server.address().port}`, server.address().port));
    server.on('error', (e) => { log(`cannot listen: ${e.message}`); finish('error'); });
  });
}

// --- the answers on the installer USB stick itself (no network, no second computer)
// A stick made with Rufus in ISO Image mode (or the ISO extracted onto a FAT32 stick) is an ordinary writable drive. The installer mounts the stick as
// /cdrom, so the preseed sits at its root and the two install entries of its boot menus are told where to find it. Only those two entries (Graphical
// install, Install) change; rescue, expert and the rest do not. A stick written in DD mode (Etcher, Rufus DD mode) is read-only to Windows: not supported.
export const PRESEED_NAME = 'hive.preseed.cfg';
export const bootArgs = (host) => `auto=true preseed/file=/cdrom/${PRESEED_NAME} cdrom-detect/try-usb=true hostname=${host} domain=`;
// what bootArgs() added, in any earlier run (so patching again replaces it instead of stacking a second copy)
const OUR_ARGS = /\s+auto=true preseed\/file=\/cdrom\/hive\.preseed\.cfg cdrom-detect\/try-usb=true hostname=\S+ domain=(?=\s|$)/;
const withArgs = (line, args) => {
  const clean = line.replace(OUR_ARGS, '');
  return /\s---(\s|$)/.test(clean) ? clean.replace(/\s---(\s|$)/, ` ${args} ---$1`) : `${clean} ${args}`;
};
const GRUB_ENTRIES = new Set(['Graphical install', 'Install']);

// boot/grub/grub.cfg (UEFI): the `linux` line inside menuentry 'Graphical install' and 'Install'. Returns { text, patched }.
export function patchGrubCfg(text, args) {
  const lines = text.split('\n'); let want = false; let patched = 0;
  lines.forEach((l, i) => {
    const entry = /^\s*menuentry\b[^']*'([^']*)'/.exec(l);
    if (entry) { want = GRUB_ENTRIES.has(entry[1]); return; }
    if (/^\s*(submenu|\})/.test(l)) { if (/^\s*submenu/.test(l)) want = false; return; }
    if (want && /^\s*linux\s+\S*vmlinuz\b/.test(l)) { lines[i] = withArgs(l, args); patched++; want = false; }
  });
  return { text: lines.join('\n'), patched };
}

// isolinux/gtk.cfg and txt.cfg (BIOS): the `append` line under label installgui / install. Returns { text, patched }.
export function patchIsolinuxCfg(text, args) {
  const lines = text.split('\n'); let want = false; let patched = 0;
  lines.forEach((l, i) => {
    const label = /^\s*label\s+(\S+)/.exec(l);
    if (label) { want = label[1] === 'install' || label[1] === 'installgui'; return; }
    if (want && /^\s*append\b/.test(l) && /initrd=/.test(l)) { lines[i] = withArgs(l, args); patched++; want = false; }
  });
  return { text: lines.join('\n'), patched };
}

// Is `root` a Debian 13 installer stick we can write to? null when it is, otherwise what is wrong (in words the operator can act on).
export function checkStick(root) {
  const info = join(root, '.disk', 'info');
  if (!existsSync(info)) return `${root} is not a Debian installer stick: it has no .disk/info. A stick written in DD mode (balenaEtcher, or Rufus's DD mode) cannot be changed from Windows: write it again with Rufus in "ISO Image mode".`;
  const label = readFileSync(info, 'utf8').trim();
  if (!/^Debian GNU\/Linux 13\b/.test(label)) return `${root} holds "${label}", not a Debian 13 installer.`;
  for (const f of ['install.amd/vmlinuz', 'boot/grub/grub.cfg']) if (!existsSync(join(root, f))) return `${root} is missing ${f}: it does not look like a complete Debian 64-bit installer.`;
  return null;
}

// Debian installer sticks already plugged in: Windows drive letters, or the usual mount points elsewhere.
export function findInstallerSticks(roots) {
  if (!roots) {
    if (process.platform === 'win32') roots = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`);
    else {
      roots = [];
      for (const base of ['/media', '/run/media', '/Volumes', '/mnt']) {
        try { for (const d of readdirSync(base)) { roots.push(join(base, d)); try { for (const e of readdirSync(join(base, d))) roots.push(join(base, d, e)); } catch { /* not a directory of mounts */ } } } catch { /* base absent */ }
      }
    }
  }
  return roots.filter((r) => { try { return checkStick(r) === null; } catch { return false; } });
}

// Puts the preseed on the stick and points the install entries at it. Everything is checked and computed BEFORE the first write, so a refusal
// leaves the stick untouched; each boot file it changes is first copied once to <name>.hive-orig.
export function prepareUsb(root, presseed, host) {
  const problem = checkStick(root); if (problem) refuse(problem);
  const args = bootArgs(host);
  const plan = [];
  const grub = join(root, 'boot', 'grub', 'grub.cfg');
  const g = patchGrubCfg(readFileSync(grub, 'utf8'), args);
  if (!g.patched) refuse('the UEFI boot menu (boot/grub/grub.cfg) has no "Install" or "Graphical install" entry I recognise: this Debian image is laid out differently. Nothing was changed on the stick; use the boot line printed by --no-serve instead.');
  plan.push({ file: grub, text: g.text });
  let bios = 0;
  for (const name of ['gtk.cfg', 'txt.cfg']) {
    const f = join(root, 'isolinux', name);
    if (!existsSync(f)) continue;
    const r = patchIsolinuxCfg(readFileSync(f, 'utf8'), args);
    if (r.patched) { plan.push({ file: f, text: r.text }); bios += r.patched; }
  }
  for (const p of plan) { const orig = `${p.file}.hive-orig`; if (!existsSync(orig)) copyFileSync(p.file, orig); }
  for (const p of plan) writeFileSync(p.file, p.text);
  writeFileSync(join(root, PRESEED_NAME), presseed);
  return { uefiEntries: g.patched, biosEntries: bios, files: plan.map((p) => p.file) };
}

// --- making the stick from the Debian ISO (Windows, UEFI only)
// The stick is erased, given one FAT32 partition, and filled with the ISO's files. A UEFI machine boots such a stick from EFI/boot/bootx64.efi, which the ISO
// ships; no boot sector is written, so it will not boot a BIOS-only (legacy) machine. Everything touching the disk goes through `sys`, so the logic is tested
// without a disk; the Windows implementation below is the only part that cannot be.
export const DEBIAN_SUMS_URL = 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/SHA512SUMS';
const MAX_STICK_BYTES = 256 * 1024 ** 3;   // anything larger is an external disk, not a stick: refused, never offered

export function parseSums(text, name) {
  for (const l of text.split(/\r?\n/)) { const x = /^([0-9a-f]{128})\s+\*?(.+?)\s*$/i.exec(l); if (x && x[2] === name) return x[1].toLowerCase(); }
  return null;
}
export function sha512File(path) {
  return new Promise((ok, fail) => { const h = createHash('sha512'); createReadStream(path).on('data', (d) => h.update(d)).on('error', fail).on('end', () => ok(h.digest('hex'))); });
}
const fetchDebianSums = async () => { const r = await fetch(DEBIAN_SUMS_URL, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };

// Compares the ISO with a hash you give, or with Debian's published SHA512SUMS (the page is fetched over HTTPS; its GPG signature is NOT checked).
// A different hash is a refusal; a hash that cannot be looked up (offline, or an older point release than the current one) is reported, not fatal.
export async function verifyIso(iso, { expected, fetchSums = fetchDebianSums } = {}) {
  const hash = await sha512File(iso);
  if (expected) return { status: expected.toLowerCase() === hash ? 'ok' : 'mismatch', hash, source: 'the hash you gave' };
  let want = null; let why = '';
  try { want = parseSums(await fetchSums(), basename(iso)); if (!want) why = `${basename(iso)} is not in Debian's current list (an older release?)`; } catch (e) { why = `could not fetch Debian's list (${e.message})`; }
  if (!want) return { status: 'unverified', hash, note: why };
  return { status: want === hash ? 'ok' : 'mismatch', hash, source: 'Debian\'s published SHA512SUMS' };
}

const driveLetter = (s) => /^([A-Za-z]):?[\\/]?$/.exec(String(s).trim())?.[1].toUpperCase() ?? null;

// Step 1 (before any question is asked): is the ISO genuine, and is DRIVE a USB stick we may erase? Nothing is written.
export async function planStick({ iso, drive, sys = windowsSys, say = () => {}, expected, fetchSums }) {
  if (!existsSync(iso)) refuse(`no such ISO file: ${iso}`);
  const letter = driveLetter(drive) ?? refuse(`${drive} is not a drive letter such as E:\\`);
  say(`Checking ${basename(iso)} (a few seconds)...`);
  const v = await verifyIso(iso, { expected, fetchSums });
  if (v.status === 'mismatch') refuse(`${basename(iso)} does NOT match ${v.source} (its SHA-512 is ${v.hash.slice(0, 16)}...). The download is damaged or not Debian's: get it again. Nothing was changed.`);
  say(v.status === 'ok' ? `  matches ${v.source}.` : `  could not be checked: ${v.note}. Its SHA-512 is ${v.hash}; compare it with the one on debian.org yourself.`);
  const vols = sys.usbVolumes();
  const vol = vols.find((x) => x.letter === letter);
  const list = vols.length ? vols.map((x) => `${x.letter}: ${x.name} (${Math.round(x.size / 1e9)} GB)`).join('; ') : 'none found';
  if (!vol) refuse(`${letter}: is not a USB drive that Windows lists (USB drives with a drive letter: ${list}). A brand-new stick with no drive letter needs formatting once in Windows first. Nothing was changed.`);
  if (vol.system) refuse(`${letter}: is on a disk Windows uses to run (a system or boot disk). Refusing.`);
  if (vol.size > MAX_STICK_BYTES) refuse(`${letter}: is ${Math.round(vol.size / 1e9)} GB, too big to be an installer stick (limit 256 GB): refusing in case it is a backup disk.`);
  // last, so a wrong drive is reported even without rights; before any question, because Windows only refuses at the erase itself
  if (!sys.isAdmin()) refuse('erasing a drive needs Administrator rights: open PowerShell with "Run as administrator" and run the same command again. Nothing was changed.');
  return { iso, letter, vol };
}

// Step 2 (after the questions): erase, format, copy. `confirm(vol)` must return true, because the next thing that happens is the loss of everything on the drive.
export async function buildStick(plan, { sys = windowsSys, confirm, say = () => {} }) {
  if (!(await confirm(plan.vol))) refuse('cancelled: nothing was changed.');
  say(`Erasing ${plan.letter}: and formatting it FAT32...`);
  const root = sys.wipeAndFormat(plan.vol.disk);   // the new drive root, e.g. E:\
  say(`Copying the Debian installer onto ${root} (a minute or two)...`);
  const mount = sys.mountIso(plan.iso);
  try { sys.copyTree(mount.root, root); } finally { mount.unmount(); }
  sys.clearReadOnly(root);
  const problem = checkStick(root); if (problem) refuse(`${problem} (the stick has been erased and is not usable: run this again)`);
  return root;
}

// Windows implementation: PowerShell's Storage cmdlets, fs.cpSync and attrib. Values reach PowerShell only as numbers or as a path in single quotes.
const ps = (script) => {
  if (process.platform !== 'win32') refuse('making the stick works on Windows only. Elsewhere, write the ISO to the stick with your usual tool (dd, Rufus, Etcher): with Rufus ISO Image mode, run this with --usb instead.');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${script}`], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    refuse([
      `PowerShell failed (exit code: ${r.status})`,
      `Command: ${script}`,
      r.error?.message,
      r.stderr,
      r.stdout,
    ].filter(Boolean).join('\n'));
  }
  return r.stdout;
};
const q = (path) => `'${path.replace(/'/g, "''")}'`;
export const windowsSys = {
  usbVolumes() {
    const out = ps("$r=@(Get-Disk | Where-Object BusType -eq 'USB' | ForEach-Object { $d=$_; Get-Partition -DiskNumber $d.Number -ErrorAction SilentlyContinue | Where-Object DriveLetter | ForEach-Object { [pscustomobject]@{letter=[string]$_.DriveLetter;disk=[int]$d.Number;name=[string]$d.FriendlyName;size=[int64]$d.Size;system=[bool]($d.IsSystem -or $d.IsBoot)} } }); ConvertTo-Json -InputObject $r -Compress");
    return JSON.parse(out.trim() || '[]');
  },
  isAdmin() {
    return ps("([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)").trim() === 'True';
  },
  wipeAndFormat(disk) {
    if (!Number.isInteger(disk) || disk < 0) refuse('internal error: bad disk number');
    ps(`Clear-Disk -Number ${disk} -RemoveData -RemoveOEM -Confirm:$false | Out-Null`);
    ps(`
      $d = Get-Disk -Number ${disk};
      if ($d.PartitionStyle -eq 'RAW') {
        Initialize-Disk -Number ${disk} -PartitionStyle MBR | Out-Null
      } elseif ($d.PartitionStyle -ne 'MBR') {
        throw "Unexpected partition style: $($d.PartitionStyle)"
      }
    `);
    const L = ps(`
      if ((Get-Disk -Number ${disk}).Size -gt 30GB) {
        $p = New-Partition -DiskNumber ${disk} -Size 30GB -AssignDriveLetter
      } else {
        $p = New-Partition -DiskNumber ${disk} -UseMaximumSize -AssignDriveLetter
      };
      Format-Volume -Partition $p -FileSystem FAT32 -NewFileSystemLabel HIVEINST -Confirm:$false | Out-Null;
      [string]$p.DriveLetter
    `).trim();
    if (!/^[A-Z]$/i.test(L)) refuse('No valid drive letter returned after formatting');
    return `${L}:\\`;
  },
  mountIso(iso) {
    const L = ps(`(Mount-DiskImage -ImagePath ${q(resolve(iso))} -PassThru | Get-Volume).DriveLetter`).trim();
    return { root: `${L}:\\`, unmount: () => { try { ps(`Dismount-DiskImage -ImagePath ${q(resolve(iso))} | Out-Null`); } catch { /* leave it mounted rather than hide the real error */ } } };
  },
  copyTree(from, to) { for (const e of readdirSync(from)) cpSync(join(from, e), join(to, e), { recursive: true }); },
  clearReadOnly(root) { spawnSync('attrib', ['-R', join(root, '*'), '/S', '/D']); },
};

// --- terminal input: one line, optionally hidden (works in cmd, PowerShell, Windows Terminal, and POSIX terminals)
// Applies one chunk of raw keystrokes to the line being typed (pure, so it is tested without a terminal). Returns { buf, echo, done?, cancel?, skipLF? }:
// `echo` is what to print (nothing for a hidden prompt); `skipLF` says the line ended with a CR, so an LF straight after it (a pasted CRLF) is not an Enter.
export function applyKeys(buf, chunk, hidden = false, skipLF = false) {
  // Arrow keys, Home/End/Delete and function keys arrive as escape sequences; they are not text and must never end up in the line (or the password).
  chunk = chunk.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001bO[@-~]|\u001b./g, '');
  let echo = '';
  for (const ch of Array.from(chunk)) {
    if (ch === '\n' && skipLF) { skipLF = false; continue; }
    skipLF = false;
    if (ch === '\r' || ch === '\n') return { buf, echo, done: true, skipLF: ch === '\r' };
    if (ch === '\u0003' || ch === '\u0004') return { buf, echo, cancel: true };
    if (ch === '\u007f' || ch === '\b') {
      const chars = Array.from(buf);   // a whole character, not half of a surrogate pair
      if (chars.length) { chars.pop(); buf = chars.join(''); if (!hidden) echo += '\b \b'; }
    } else if (ch >= ' ') { buf += ch; if (!hidden) echo += ch; }
  }
  return { buf, echo };
}

let pendingLF = false;   // the previous line ended with a CR: swallow an LF that follows it
function readLine(prompt, hidden = false) {
  return new Promise((res, rej) => {
    if (!process.stdin.isTTY) return rej(new Refusal('no terminal to ask questions on (give the options as flags and set HIVE_PRESEED_HASH for scripted use)'));
    process.stderr.write(prompt);
    let buf = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const stop = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); };
    const onData = (chunk) => {
      const r = applyKeys(buf, chunk, hidden, pendingLF);
      pendingLF = false;
      buf = r.buf;
      if (r.echo) process.stderr.write(r.echo);
      if (r.cancel) { stop(); process.stderr.write('\n(cancelled: nothing was written)\n'); process.exit(130); }
      if (r.done) { pendingLF = r.skipLF; stop(); process.stderr.write('\n'); res(buf); }
    };
    process.stdin.on('data', onData);
  });
}

// Wi-Fi: skip, pick from what this computer sees, or type the name; then the password. Returns { ssid, password } or undefined (skipped).
async function askWifi(io, scan) {
  const { say } = io;
  say('\n  Wi-Fi for the server (optional). A plugged-in network cable wins over Wi-Fi, so unplug it during the install if you want Wi-Fi set up.');
  say('  The Wi-Fi password is stored in PLAIN TEXT on the stick and in the output folder on this computer.');
  say('    1) skip\n    2) pick a network this computer can see\n    3) type a network name');
  for (;;) {
    const choice = (await io.line('Wi-Fi [1]: ')).trim() || '1';
    if (choice === '1') return undefined;
    let ssid, kind;
    if (choice === '2') {
      const { networks, problem } = scan();
      if (!networks.length) { say(`  ${problem ?? 'no networks found'}. Choose 3 to type the name.`); continue; }
      const note = { open: '   (open, no password)', enterprise: '   (company login: not supported)', wep: '   (WEP: not supported)', wpa3: '   (WPA3 only: the installer may fail to join it)' };
      networks.forEach((n, i) => say(`    ${i + 1}) ${n.ssid.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?')}${note[n.kind] ?? ''}`));
      const a = (await io.line('Network number (Enter to go back): ')).trim();
      if (!a) continue;
      const n = /^\d+$/.test(a) ? networks[Number(a) - 1] : undefined;
      if (!n) { say(`  no entry ${a} in the list`); continue; }
      if (n.kind === 'enterprise' || n.kind === 'wep') { say('  The installer cannot be preseeded for that kind of network. Pick another.'); continue; }
      ({ ssid, kind } = n);
    } else if (choice === '3') {
      ssid = await io.line('Network name (exactly, capitals matter; Enter to go back): ');
      if (!ssid) continue;
    } else { say('  Answer 1, 2 or 3.'); continue; }
    const badName = CHECK.ssid(ssid); if (badName) { say(`  ${badName}`); continue; }
    if (kind === 'open') return { ssid, password: '' };
    for (;;) {
      const p1 = await io.hidden(`Wi-Fi password${kind ? '' : ' (Enter if the network has none)'}: `);
      const err = p1 === '' && kind ? 'This network needs a password.' : CHECK.wifiPassword(p1); if (err) { say(`  ${err}`); continue; }
      if (p1 !== await io.hidden('Again: ')) { say('  They differ. Try again.'); continue; }
      return { ssid, password: p1 };
    }
  }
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
      say('\n  The admin password is required (it is what sudo asks for). Stored only as a hash. Nothing shows as you type.');
      for (;;) {
        const p1 = await io.hidden(`Password for ${user}: `);
        const err = CHECK.password(p1); if (err) { say(`  ${err}`); continue; }
        if (p1 !== await io.hidden('Again: ')) { say('  They differ. Try again.'); continue; }
        password = p1; break;
      }
    }
    // Where the installer finds the answers: on the installer USB stick itself (no network, no second computer), or served from this computer.
    let usb;
    if (preset.usb !== undefined) { usb = preset.usb || undefined; if (usb) say(`  USB stick: ${usb}   (given as a flag${preset.erase ? '; it will be ERASED and rebuilt from the ISO' : ''})`); }
    else {
      const found = defaults.sticks ?? [];
      say('\n  The answers can go on the Debian installer USB stick itself, so the server needs no network to fetch them. The stick must have been written with Rufus in "ISO Image mode".');
      found.forEach((f, i) => say(`    ${i + 1}) ${f}   (a Debian 13 installer)`));
      for (;;) {
        const a = (await io.line(`USB stick: ${found.length ? 'number, ' : ''}drive or folder path, or ${found.length === 1 ? 'Enter for 1' : 'Enter to skip and serve over the network instead'}${found.length === 1 ? ', "no" to serve over the network' : ''}: `)).trim().replace(/^"(.*)"$/, '$1');
        if (!a) { usb = found.length === 1 ? found[0] : undefined; break; }
        if (/^(no|n|skip|none)$/i.test(a)) { usb = undefined; break; }
        const path = /^\d+$/.test(a) ? found[Number(a) - 1] : a;
        const problem = path ? checkStick(path) : `no entry ${a} in the list`;
        if (problem) { say(`  ${problem}`); continue; }
        usb = path; break;
      }
    }
    // Only the stick can carry Wi-Fi answers: over the network the installer must already be connected to fetch them.
    let wifi;
    if (usb) wifi = await askWifi(io, defaults.scanWifi ?? scanWifi);
    else say('\n  Wi-Fi is not set up here: that needs the answers on the USB stick. Without a cable, the installer asks on its screen.');
    const serve = usb ? false : preset.serve === false ? false
      : ['', 'y', 'yes'].includes((await io.line('\nServe the file to the installer from this computer now? [Y/n]: ')).trim().toLowerCase());

    say(`\nSummary\n  admin account : ${user}\n  hostname      : ${host}\n  time zone     : ${tz}\n  locale        : ${locale}\n  keyboard      : ${keymap}\n  SSH keys      : ${keys.length ? `${keys.length} (login without password possible)` : 'none (password login)'}\n  password      : set\n  Wi-Fi         : ${wifi ? `${wifi.ssid} (${wifi.password ? 'password set' : 'open network'})` : 'not set up'}\n  answers go to : ${usb ? (preset.erase ? `the USB drive ${usb}, which is ERASED and rebuilt from the Debian ISO first` : `the USB stick ${usb} (its boot menu is changed; originals are kept as *.hive-orig)`) : serve ? 'the installer, served from this computer (to the first installer that asks, then stops)' : 'a file only (you hand it over yourself)'}`);
    say('  Not preseeded, by design: the final "write the changes to disk" confirmation. If the machine has more than one disk, you also choose which disk is erased.');
    const c = (await io.line('\nWrite it? [Y]es / [n]o, start over: ')).trim().toLowerCase();
    if (['', 'y', 'yes'].includes(c)) return { user, host, tz, locale, keymap, keys, password, serve, usb, ...(wifi && { wifi }) };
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
      case '--no-serve': o.serve = false; break; case '--serve-grace': o.grace = Number(val(i++)); break;
      case '--usb': o.usb = val(i++); break; case '--iso': o.iso = val(i++); break;
      case '--iso-sha512': o.isoSha = val(i++); break; case '--confirm-erase': o.confirmErase = val(i++); break;
      case '--non-interactive': o.nonInteractive = true; break;
      case '--ssh-key-file': { const f = val(i++); if (!existsSync(f)) refuse(`no such key file: ${f}`); o.keys.push(...parseKeys(readFileSync(f, 'utf8'), f)); break; }
      case '--ssh-key': o.keys.push(...parseKeys(val(i++), '--ssh-key')); break;
      case '-h': case '--help': console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return 0;
      default: refuse(`unknown option: ${argv[i]}`);
    }
  }
  if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) refuse('--port must be 0-65535');
  // --iso: check the ISO and the drive BEFORE asking anything (nothing is written yet); the erasing happens only after the questions and a typed confirmation.
  let stickPlan;
  if (o.iso) {
    if (!o.usb) refuse('--iso needs --usb DRIVE: the drive that will be ERASED and rebuilt (for example --iso debian.iso --usb E:\\)');
    stickPlan = await planStick({ iso: o.iso, drive: o.usb, expected: o.isoSha, say: (t) => console.error(t) });
    o.usb = `${stickPlan.letter}:\\`;
  }
  // Interactive (the default on a terminal): the wizard asks for everything not already given as a flag. A supplied hash, or --non-interactive,
  // skips it; then --user and the hash are required (the password is mandatory either way).
  const hostGiven = o.host !== undefined;
  o.host ??= randomHostname();   // the same default as the wizard offers; chosen once so the file and the boot line agree
  if (process.env.HIVE_PRESEED_HASH) o.hash = process.env.HIVE_PRESEED_HASH;
  else if (process.stdin.isTTY && !o.nonInteractive) {
    const io = { say: (t) => console.error(t), line: (p) => readLine(p, false), hidden: (p) => readLine(p, true) };
    const preset = { user: o.user, host: hostGiven ? o.host : undefined, tz: o.tz, locale: o.locale, keymap: o.keymap, keys: o.keys.length ? o.keys : undefined, serve: o.serve ? undefined : false, usb: o.usb, erase: Boolean(stickPlan) };
    const w = await wizard(io, preset, { ...detectDefaults({ login: userInfo().username }), host: o.host, sticks: findInstallerSticks() });
    Object.assign(o, { user: w.user, host: w.host, tz: w.tz, locale: w.locale, keymap: w.keymap, keys: w.keys, serve: w.serve, usb: w.usb, wifi: w.wifi });
    o.hash = sha512crypt(w.password);
  } else {
    if (!o.user) refuse('--user is required when not asking questions (the admin account; it gets sudo)');
    refuse('the password is mandatory and there is no terminal to ask for it: run this in a terminal, or set HIVE_PRESEED_HASH to a $6$ hash');
  }
  const { text } = render(o);
  mkdirSync(o.out, { recursive: true });
  const file = join(o.out, 'hive.preseed.cfg');
  writeFileSync(file, text, { mode: 0o600 });
  console.log(`wrote ${resolve(file)}  (admin: ${o.user}, host: ${o.host}, ${o.keys.length} SSH key(s), password: set; the file holds a password hash${o.wifi?.password ? ' and the Wi-Fi password in plain text' : ''}: do not publish it)`);
  if (stickPlan) {
    const L = stickPlan.letter;
    const confirm = async (vol) => {
      if (o.confirmErase && driveLetter(o.confirmErase) === L) return true;
      if (!process.stdin.isTTY || o.nonInteractive) refuse(`erasing needs confirmation: add --confirm-erase ${L} (you are about to erase ${L}: ${vol.name}, ${Math.round(vol.size / 1e9)} GB)`);
      console.error(`
This ERASES EVERYTHING on ${L}: (${vol.name}, ${Math.round(vol.size / 1e9)} GB). It cannot be undone.`);
      return driveLetter(await readLine(`Type the drive letter ${L} to go ahead, anything else cancels: `, false)) === L;
    };
    o.usb = await buildStick(stickPlan, { confirm, say: (t) => console.error(t) });
  }
  if (o.usb) {
    const r = prepareUsb(o.usb, text, o.host);
    console.log(`
The USB stick ${o.usb} is ready: ${PRESEED_NAME} is on it, and ${r.uefiEntries} UEFI and ${r.biosEntries} BIOS menu entr${r.uefiEntries + r.biosEntries === 1 ? 'y' : 'ies'} (Install, Graphical install) now point at it. Originals are kept as *.hive-orig.
Plug it into the server and boot from it. Choose "Graphical install" or "Install": there is nothing to type, and this computer is not needed again.
Do NOT use the other menu entries (Advanced options, Automated install): they are not set up for this.
Everything is answered except the final "write the changes to disk" confirmation (and which disk, if the machine has more than one). Read the disk it names before saying Yes; to back out, switch the machine off.
After the reboot, ssh in as ${o.user} and follow docs/blank-to-agent.md Part 2 (the file ~/START-HERE.txt says what to type).
The stick now holds your password hash${o.wifi?.password ? ' and your Wi-Fi password (plain text)' : ''} in ${PRESEED_NAME}: when the install is done, delete that file (or reformat the stick), and do not leave the stick lying around.`);
    if (o.wifi) console.log(`
Wi-Fi: unplug any network cable from the server before booting. At the installer's list of wireless networks, "Enter ESSID manually" is already selected: press Enter.${o.wifi.password ? `
When the install is done, also delete ${resolve(file)}: it holds the Wi-Fi password.` : ''}`);
    return 0;
  }
  const grace = Number.isFinite(o.grace) && o.grace >= 0 ? o.grace : GRACE_SECONDS;
  const addrs = lanAddresses();
  const ip = addrs[0]?.address ?? 'THIS-COMPUTERS-IP';
  console.log(`
Boot the Debian 13 netinst USB on the server. At its boot menu press Esc (UEFI menu: 'e') and add this to the boot line:
    auto=true url=http://${ip}:${o.port || 8000}/hive.preseed.cfg hostname=${o.host} domain=
Do NOT add priority=critical. Everything is answered except the final "write the changes to disk" confirmation (and which disk, if the machine has more than one). Read the disk it names before saying Yes; to back out, switch the machine off.
After the reboot, ssh in as ${o.user} and follow docs/blank-to-agent.md Part 2 (the file ~/START-HERE.txt says what to type).`);
  if (addrs.length === 0) console.log('(No network address found: connect this computer to the home network, then run it again.)');
  else if (addrs[0].score >= 8) console.log(`(Warning: none of this computer's addresses looks like a home network address, so ${ip} may not be reachable from the server. Check you are on the same network.)`);
  if (addrs.length > 1) console.log(`(Other addresses on this computer, probably not the server's network: ${addrs.slice(1).map((a) => `${a.address} [${a.adapter}]`).join(', ')})`);
  if (!o.serve) { console.log('\n--no-serve: serve the folder yourself, or copy the file somewhere the installer can fetch it.'); return 0; }
  console.log(`\nServing it now (to private-network addresses only). Once the installer has fetched it, only that machine is served, for ${grace} more seconds in case it asks again, then it stops; it also stops after ${o.minutes} minutes.`
    + '\nIf Windows asks about allowing Node.js through the firewall, allow it on PRIVATE networks.\nWaiting for the installer...');
  const how = await serveOnce({ content: text, port: o.port, minutes: o.minutes, graceMs: grace * 1000, log: (m) => console.log(`  ${m}`) });
  console.log(how === 'served' ? 'Done: the installer fetched the preseed. Server stopped.' : `Server stopped (${how}). Run it again to serve again.`);
  return how === 'served' ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`make-preseed: ${e instanceof Refusal ? e.message : e.stack}`); process.exit(e instanceof Refusal ? 2 : 3); });
}
