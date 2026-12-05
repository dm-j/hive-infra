// Run: node --test tests/make-preseed.test.mjs   (Windows, Linux or macOS)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('../scripts/make-preseed.mjs', import.meta.url));
const m = await import(pathToFileURL(script).href);
const HASH = `$6$saltsalt$${'A'.repeat(86)}`;
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl dave@pc';
const tmp = () => mkdtempSync(join(tmpdir(), 'preseed-'));

test('sha512crypt matches Drepper\'s published vectors and openssl', () => {
  assert.equal(m.sha512crypt('Hello world!', 'saltstring'), '$6$saltstring$svn8UoSVapNtMuq1ukKS4tPQd8iKwSMHWjl/O817G3uBnIFNjnQJuesI68u4OTLiBFdcbYEdFCoEOfaS35inz1');
  assert.equal(m.sha512crypt('Hello world!', 'saltstringsaltstring', 10000), '$6$rounds=10000$saltstringsaltst$OW1/O6BYHV6BcXZu8QVeXbDWra3Oeqh0sbHbbMCVNSnCM/UrjmM0Dp8vOuZeHBy/YTBmSK6H9qs/y3RnOaw5v.');
  // values produced by `openssl passwd -6`: a long salt, a 100-character password (more than one block), and non-ASCII (UTF-8)
  assert.equal(m.sha512crypt('correct horse battery staple', 'abcdefghijklmnop'), '$6$abcdefghijklmnop$UY4jc6.rVibJ9tqDqiG0GMdZRHkv1j4sPRRH2eUSo3Kszltzbk30CmYcWPNRTD/KsYFHF7WTtNkAxF3dZ3zPE.');
  assert.equal(m.sha512crypt('x'.repeat(100), 'Zz9./'), '$6$Zz9./$7y82eBe466M9F7KetL8Bzof88o3RCd4SYI6.mkbXvno9oy6k4jqMavOvhVwh7FDMLXRUOJOXrIyl1n8dHIAee0');
  assert.equal(m.sha512crypt('é ünïcode ✓ pass', 's4lt'), '$6$s4lt$FAHm9980q0thO3QoR.OwBThbNHvzjj1I0UpFPoeJ.M2TOL7DHjqktnM/NIPv8trjNyYuJ8QdzHR/2F.bLMnfx.');
});

test('default salt is random, 16 characters, and the result is accepted by the renderer', () => {
  const a = m.sha512crypt('password123'), b = m.sha512crypt('password123');
  assert.notEqual(a, b);
  assert.match(a, /^\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}$/);
  assert.doesNotThrow(() => m.render({ user: 'dave', hash: a }));
});

test('render: defaults, accounts, software, and what is deliberately NOT preseeded', () => {
  const { text } = m.render({ user: 'dave', hash: HASH, keys: [KEY] });
  const lines = text.split('\n');
  const has = (l) => assert.ok(lines.includes(l), `missing line: ${l}`);
  has('d-i passwd/username string dave'); assert.ok(lines.some((l) => /^d-i netcfg\/get_hostname string hive-[0-9a-f]{4}$/.test(l)), 'default hostname is hive-XXXX'); has('d-i passwd/root-login boolean false');
  has(`d-i passwd/user-password-crypted password ${HASH}`); has('d-i debian-installer/locale string en_GB.UTF-8'); has('d-i debian-installer/country string GB');
  has('tasksel tasksel/first multiselect ssh-server, standard');
  assert.ok(!/@[A-Z]+@/.test(text), 'no placeholder left');
  assert.ok(!/passwd\/user-password password/.test(text), 'never a plain-text password');
  const active = lines.filter((l) => !l.startsWith('#')).join('\n');
  assert.ok(!/partman\/confirm|confirm_write_new_label|partman-auto\/disk|device_remove|priority/.test(active), 'no disk is named, and nothing that destroys data is confirmed for the human');
  has('d-i partman/choose_partition select finish'); has('d-i hw-detect/load_firmware boolean true'); has('d-i partman-efi/non_efi_system boolean true');
  assert.ok(!/PRIVATE|BEGIN/.test(text));
});

test('render: late_command installs the public key for the admin, locked down; no keys means no key step', () => {
  const withKey = m.render({ user: 'dave', hash: HASH, keys: [KEY] }).late;
  assert.ok(withKey.includes(`echo '${KEY}' >> /target/home/dave/.ssh/authorized_keys`));
  assert.ok(withKey.includes('chmod 600 /home/dave/.ssh/authorized_keys') && withKey.includes('install -d -m 700 -o dave -g dave /home/dave/.ssh'));
  assert.ok(!m.render({ user: 'dave', hash: HASH }).late.includes('authorized_keys'));
  const sh = spawnSync('sh', ['-n'], { input: withKey, encoding: 'utf8' });
  if (!sh.error) assert.equal(sh.status, 0, `late_command must be valid shell: ${sh.stderr}`);
});

test('render: the password is mandatory, and bad or hostile inputs are refused', () => {
  const bad = (o) => assert.throws(() => m.render({ user: 'dave', hash: HASH, ...o }), m.Refusal);
  assert.throws(() => m.render({ user: 'dave' }), m.Refusal);
  assert.throws(() => m.render({ user: 'dave', hash: '' }), m.Refusal);
  bad({ hash: 'plaintext' }); bad({ hash: '$1$abc$xyz' });
  assert.throws(() => m.render({ hash: HASH }), m.Refusal);
  bad({ user: 'root' }); bad({ user: 'dave;reboot' }); bad({ user: 'Dave' });
  bad({ host: 'Bad_Host' }); bad({ tz: '../etc' }); bad({ locale: 'en_GB' }); bad({ keymap: 'GB' });
  bad({ keys: ["ssh-ed25519 AAAA' ; reboot ; echo '"] }); bad({ keys: ['ssh-ed25519 AAAAC3Nza dave@pc $(reboot)'] });
});

test('parseKeys: comments, blank lines, CRLF; refuses private keys and junk', () => {
  assert.deepEqual(m.parseKeys(`# mine\r\n\r\n${KEY}\r\n`, 'k.pub'), [KEY]);
  assert.throws(() => m.parseKeys('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n', 'id'), /PRIVATE key/);
  assert.throws(() => m.parseKeys('not a key\n', 'x'), m.Refusal);
  assert.deepEqual(m.parseKeys('', 'empty'), []);
});

test('isPrivateAddress: LAN yes, internet no', () => {
  for (const a of ['192.168.1.5', '10.1.2.3', '172.16.0.1', '172.31.255.1', '127.0.0.1', '::1', '::ffff:192.168.0.9', '169.254.1.1', 'fd12::1']) assert.ok(m.isPrivateAddress(a), a);
  for (const a of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '2001:db8::1', '', undefined]) assert.ok(!m.isPrivateAddress(a), String(a));
});

function listen(opts) {
  return new Promise((resolve) => {
    let port; let result;
    const done = m.serveOnce({ ...opts, host: '127.0.0.1', port: 0, log: (msg, p) => { if (p) { port = p; resolve({ get port() { return port; }, done }); } } });
    done.then((r) => { result = r; });
  });
}

test('serveOnce: serves the file once, ignores wrong paths, then stops', async () => {
  const s = await listen({ content: 'PRESEED\n', minutes: 1 });
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/other`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/hive.preseed.cfg`, { method: 'POST' })).status, 404);
  const r = await fetch(`http://127.0.0.1:${s.port}/hive.preseed.cfg`);
  assert.equal(r.status, 200); assert.equal(await r.text(), 'PRESEED\n');
  assert.equal(await s.done, 'served');
  await assert.rejects(fetch(`http://127.0.0.1:${s.port}/hive.preseed.cfg`), 'the server has stopped');
});

test('serveOnce: gives up after its time limit', async () => {
  const s = await listen({ content: 'x', minutes: 0.002 });
  assert.equal(await s.done, 'timeout');
});

// The Debian installer may ask for the preseed file more than once. After the first fetch the same address is still served for a grace period
// (restarted by each fetch); then the server stops.
test('serveOnce: with a grace period the same installer can fetch again, then it stops', async () => {
  const s = await listen({ content: 'PRESEED\n', minutes: 1, graceMs: 400 });
  const url = `http://127.0.0.1:${s.port}/hive.preseed.cfg`;
  assert.equal(await (await fetch(url)).text(), 'PRESEED\n');
  assert.equal((await fetch(url)).status, 200, 'a second fetch from the same address is served');
  assert.equal(await s.done, 'served');
  await assert.rejects(fetch(url), 'the server stopped after the grace period');
});

test('serveOnce: after the first fetch a different address is refused', async (t) => {
  const s = await listen({ content: 'SECRET-HASH', minutes: 1, graceMs: 2000 });
  const url = `http://127.0.0.1:${s.port}/hive.preseed.cfg`;
  assert.equal((await fetch(url)).status, 200);
  // Same machine, another source address (127.0.0.2): not every system allows it.
  const other = await new Promise((resolve) => {
    const req = http.get(url, { localAddress: '127.0.0.2', agent: false, timeout: 1500 }, (r) => { r.resume(); resolve(r.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
  if (other === null) t.skip('this system cannot connect from 127.0.0.2');
  else assert.equal(other, 403);
  assert.equal((await fetch(url)).status, 200, 'the original address is still served');
  s.done.then(() => {}); // the grace timer ends it; the test does not need to wait
});

// The live terminal reader feeds raw keystrokes through applyKeys; a test cannot open a real terminal, so the key handling is tested directly.
test('applyKeys: typing, backspace and Enter; a hidden prompt echoes nothing', () => {
  let r = m.applyKeys('', 'abc');
  assert.deepEqual([r.buf, r.echo, r.done], ['abc', 'abc', undefined]);
  r = m.applyKeys('abc', '\u007f');
  assert.deepEqual([r.buf, r.echo], ['ab', '\b \b']);
  assert.equal(m.applyKeys('', '\u007f').echo, '', 'backspace on an empty line does nothing');
  r = m.applyKeys('ab', 'c\r');
  assert.deepEqual([r.buf, r.done], ['abc', true]);
  r = m.applyKeys('', 'sEcret', true);
  assert.deepEqual([r.buf, r.echo], ['sEcret', ''], 'hidden: kept but never echoed');
});

test('applyKeys: arrow keys, Delete and Home never become part of the line (they would silently corrupt a password)', () => {
  for (const key of ['\u001b[A', '\u001b[B', '\u001b[C', '\u001b[D', '\u001b[3~', '\u001b[H', '\u001b[1;5C', '\u001bOP', '\u001bx']) {
    const r = m.applyKeys('pa', key + 'ss', true);
    assert.equal(r.buf, 'pass', `escape sequence ${JSON.stringify(key)} must be ignored`);
  }
  assert.equal(m.applyKeys('', 'a\u001b[Ab').buf, 'ab');
});

test('applyKeys: Ctrl+C and Ctrl+D cancel; a pasted CRLF is one Enter, not two', () => {
  assert.equal(m.applyKeys('x', '\u0003').cancel, true);
  assert.equal(m.applyKeys('x', '\u0004').cancel, true);
  const first = m.applyKeys('', 'name\r\n');
  assert.deepEqual([first.buf, first.done], ['name', true]);
  // the LF arrived in a later chunk: with skipLF it is swallowed, so the next prompt is not answered with an empty line
  const next = m.applyKeys('', '\nmore', false, first.skipLF);
  assert.deepEqual([next.buf, next.done], ['more', undefined]);
  assert.equal(m.applyKeys('', '\n').done, true, 'a bare LF still ends a line (some terminals send it)');
});

test('applyKeys: backspace removes a whole character, including an emoji', () => {
  assert.equal(m.applyKeys('a\u{1F600}', '\u007f').buf, 'a');
  assert.equal(m.applyKeys('', 'café').buf, 'café');
});

test('lanAddresses: a home network address on a real adapter comes first; Tailscale, WSL and Docker adapters never do', () => {
  const nic = (address, family = 'IPv4') => [{ address, family, internal: false }];
  const r = m.lanAddresses({
    Tailscale: nic('100.126.58.46'),
    'vEthernet (WSL)': nic('172.25.208.1'),
    'vEthernet (Default Switch)': nic('172.29.0.1'),
    'Wi-Fi': nic('192.168.0.102'),
    Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    Link: nic('169.254.10.2'),
    V6: nic('fe80::1', 'IPv6'),
  });
  assert.equal(r[0].address, '192.168.0.102');
  assert.equal(r.at(-1).address, '100.126.58.46', 'a Tailscale address is the last resort: nothing on the home network can reach it');
  assert.deepEqual(r.map((x) => x.address).sort(), ['100.126.58.46', '172.25.208.1', '172.29.0.1', '192.168.0.102'], 'link-local, loopback and IPv6 are never offered');
});

test('lanAddresses: private ranges rank 192.168, then 10, then 172.16/12; other addresses last; nothing found is an empty list', () => {
  const nic = (address) => [{ address, family: 'IPv4', internal: false }];
  assert.deepEqual(m.lanAddresses({ a: nic('172.20.0.5'), b: nic('10.0.0.7'), c: nic('192.168.5.5'), d: nic('8.8.4.4') }).map((x) => x.address),
    ['192.168.5.5', '10.0.0.7', '172.20.0.5', '8.8.4.4']);
  assert.deepEqual(m.lanAddresses({}), []);
  assert.equal(m.lanAddresses({ e: [{ address: '10.1.1.1', family: 4, internal: false }] })[0].address, '10.1.1.1', 'old Node reports the family as a number');
});

const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, HIVE_PRESEED_HASH: '', ...env }, input: '' });

test('CLI: writes the file, prints the boot line, and no password means refusal', () => {
  const out = tmp(); const keyf = join(out, 'a.pub'); writeFileSync(keyf, `${KEY}\r\n`);
  const r = run(['--user', 'dave', '--ssh-key-file', keyf, '--out', out, '--no-serve'], { HIVE_PRESEED_HASH: HASH });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /auto=true url=http:\/\/[^ ]+:8000\/hive\.preseed\.cfg hostname=hive-[0-9a-f]{4} domain=/);
  assert.match(r.stdout, /Do NOT add priority=critical/);
  assert.ok(readFileSync(join(out, 'hive.preseed.cfg'), 'utf8').includes(`password ${HASH}`));
  const np = run(['--user', 'dave', '--out', join(out, 'none'), '--no-serve']);   // no hash, no terminal
  assert.equal(np.status, 2); assert.match(np.stderr, /no terminal|password/);
  assert.ok(!existsSync(join(out, 'none', 'hive.preseed.cfg')), 'nothing is written without a password');
  assert.equal(run(['--out', out, '--no-serve'], { HIVE_PRESEED_HASH: HASH }).status, 2, '--user required');
  assert.equal(run(['--user', 'root', '--out', out, '--no-serve'], { HIVE_PRESEED_HASH: HASH }).status, 2);
  assert.equal(run(['--user', 'dave', '--bogus'], { HIVE_PRESEED_HASH: HASH }).status, 2);
});

test('CLI: serves the installer that fetches it, then exits 0 after the grace period', async () => {
  const out = tmp();
  const child = spawn(process.execPath, [script, '--user', 'dave', '--out', out, '--port', '18741', '--serve-grace', '1'], { env: { ...process.env, HIVE_PRESEED_HASH: HASH } });
  let stdout = ''; child.stdout.on('data', (d) => { stdout += d; });
  const exited = new Promise((res) => child.on('close', res));
  let body;
  for (let i = 0; i < 50 && body === undefined; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try { const r = await fetch('http://127.0.0.1:18741/hive.preseed.cfg'); if (r.status === 200) body = await r.text(); } catch { /* not listening yet */ }
  }
  assert.ok(body && body.includes('d-i passwd/username string dave'), `served body missing; output: ${stdout}`);
  assert.equal(await exited, 0); assert.match(stdout, /installer fetched the preseed/);
});

// ---------- the guided workflow (scripted: a test has no real terminal)
// Prompt order: account, hostname, time zone, locale, keyboard; then SSH-key prompts (repeat until Enter); then password (hidden, twice);
// then "serve now?"; then the summary confirmation.
function scripted(lines, hidden = []) {
  const said = []; const asked = [];
  return {
    said, asked,
    io: {
      say: (t) => said.push(t),
      line: async (p) => { asked.push(p); if (!lines.length) throw new Error(`unexpected prompt: ${p}`); return lines.shift(); },
      hidden: async (p) => { asked.push(p); if (!hidden.length) throw new Error(`unexpected password prompt: ${p}`); return hidden.shift(); },
    },
  };
}
const DEF = { user: undefined, host: 'hive', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'gb' };

test('wizard: Enter accepts every default; the password is asked twice; serving defaults to yes', async () => {
  const s = scripted(['dave', '', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, DEF, tmp());
  assert.deepEqual(r, { user: 'dave', host: 'hive', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'gb', keys: [], password: 'longenough1', serve: true, usb: undefined });
  assert.ok(s.asked.some((p) => /Admin account name \(required\)/.test(p)), 'the account has no default and says so');
  assert.ok(s.asked.some((p) => /Machine hostname \[hive\]/.test(p)), 'defaults are shown in brackets');
  assert.ok(s.said.join('\n').includes('which disk is erased'), 'the summary says what is left to the human');
});

test('wizard: a suggested account name from the login is offered as the default', async () => {
  const s = scripted(['', '', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, m.detectDefaults({ login: 'Sming' }), tmp());
  assert.equal(r.user, 'sming');
});

test('wizard: bad answers are explained and re-asked, never accepted and never fatal', async () => {
  const s = scripted(['root', 'dave', 'Bad_Host', 'nas', 'not a zone', '', 'en_GB', '', 'GB', 'us', '', '', 'no', 'y'],
    ['short', 'longenough1', 'different1', 'longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, DEF, tmp());
  assert.deepEqual({ ...r, password: '-' }, { user: 'dave', host: 'nas', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'us', keys: [], password: '-', serve: false, usb: undefined });
  assert.equal(r.password, 'longenough1');
  const said = s.said.join('\n');
  for (const re of [/not root/, /lowercase letters, digits and hyphens/, /IANA time zone/, /form like en_GB\.UTF-8/, /keyboard layout code/, /at least 8 characters/, /They differ/]) assert.match(said, re);
});

test('wizard: SSH keys are optional, offered by number, validated, repeatable; private keys refused; the password is never echoed', async () => {
  const dir = tmp(); const second = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQAB laptop';
  writeFileSync(join(dir, 'id_a.pub'), `${KEY}\n`);
  writeFileSync(join(dir, 'junk.pub'), 'hello\n');
  writeFileSync(join(dir, 'id_a'), '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n');
  const other = join(dir, 'other.txt'); writeFileSync(other, `${second}\n`);
  const s = scripted(['dave', '', '', '', '', '1', '/no/such/file', join(dir, 'id_a'), '2', `"${other}"`, '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, DEF, dir);
  assert.deepEqual(r.keys, [KEY, second]);
  const said = s.said.join('\n');
  assert.match(said, /No such file/); assert.match(said, /PRIVATE key/); assert.match(said, /not a plain public key line/);
  assert.ok(s.asked.some((p) => /number from the list/.test(p)), 'the .pub files found are offered');
  assert.ok(s.asked.filter((p) => /SSH key:/.test(p)).at(-1).includes('finish'), 'once a key is added, Enter means finish');
  assert.ok(!said.includes('longenough1') && !s.asked.join('\n').includes('longenough1'));
});

test('wizard: settings given as flags are not asked; "n" at the summary starts the questions again', async () => {
  const preset = { user: 'dave', host: 'nas', locale: 'en_GB.UTF-8', keymap: 'gb', keys: [KEY], serve: false };
  // round 1: time zone, confirm "n"; round 2: time zone, confirm
  const s = scripted(['', '', 'n', '', '', ''], ['longenough1', 'longenough1', 'longenough1', 'longenough1']);
  const r = await m.wizard(s.io, preset, DEF, tmp());
  assert.deepEqual({ ...r, password: '-' }, { user: 'dave', host: 'nas', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'gb', keys: [KEY], password: '-', serve: false, usb: undefined });
  assert.ok(!s.asked.some((p) => /Admin account|Machine hostname|Keyboard|Locale|SSH key|Serve the file/.test(p)), 'flagged settings are not asked');
  assert.equal(s.asked.filter((p) => /Time zone/.test(p)).length, 2, 'asked again after starting over');
  assert.ok(s.said.join('\n').includes('Starting over'));
});

test('default hostname is hive-XXXX (4 random hex digits), valid, and varies', () => {
  const seen = new Set(Array.from({ length: 40 }, () => m.randomHostname()));
  for (const h of seen) { assert.match(h, /^hive-[0-9a-f]{4}$/); assert.equal(m.CHECK.host(h), null); }
  assert.ok(seen.size > 1, 'not constant');
  assert.match(m.detectDefaults().host, /^hive-[0-9a-f]{4}$/);
});

test('CLI: the file and the printed boot line carry the SAME random hostname; --hostname overrides it', () => {
  const out = tmp();
  const a = run(['--user', 'dave', '--out', out, '--no-serve'], { HIVE_PRESEED_HASH: HASH });
  const name = /hostname=(hive-[0-9a-f]{4}) domain=/.exec(a.stdout)?.[1];
  assert.ok(name, a.stdout);
  const cfg = readFileSync(join(out, 'hive.preseed.cfg'), 'utf8');
  assert.ok(cfg.includes(`d-i netcfg/get_hostname string ${name}
`) && cfg.includes(`d-i netcfg/hostname string ${name}
`));
  const b = run(['--user', 'dave', '--hostname', 'nas', '--out', out, '--no-serve'], { HIVE_PRESEED_HASH: HASH });
  assert.match(b.stdout, /hostname=nas domain=/);
});

test('wizard: the offered hostname default is the random one, and flagged host is honoured', async () => {
  const s = scripted(['dave', '', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, { ...DEF, host: 'hive-ab12' }, tmp());
  assert.equal(r.host, 'hive-ab12');
  assert.ok(s.asked.some((p) => p.includes('Machine hostname [hive-ab12]')));
});

test('detectDefaults: a valid login name is suggested, an invalid one is not', () => {
  assert.equal(m.detectDefaults({ login: 'Sming' }).user, 'sming');
  for (const login of ['root', 'Jane Doe', '']) assert.equal(m.detectDefaults({ login }).user, undefined, login);
  assert.equal(m.detectDefaults({}).user, undefined);
  assert.match(m.detectDefaults().tz, /^(UTC|[A-Za-z]+\/[A-Za-z0-9_+-]+)/);
});

test('CLI: --help shows the whole header; with no terminal and no hash it refuses, naming the mandatory password', () => {
  const h = run(['--help']);
  assert.equal(h.status, 0); assert.match(h.stdout, /guided: asks each setting/); assert.match(h.stdout, /HIVE_PRESEED_HASH/);
  const out = tmp();
  const r = run(['--user', 'dave', '--out', out]);
  assert.equal(r.status, 2); assert.match(r.stderr, /password is mandatory/);
  assert.ok(!existsSync(join(out, 'hive.preseed.cfg')), 'nothing written without a password');
});

// ---------- the answers on the installer USB stick (menus as shipped on the Debian 13.7 netinst ISO)
const GRUB = `menuentry --hotkey=g 'Graphical install' {
    set background_color=black
    linux    /install.amd/vmlinuz vga=788 --- quiet
    initrd   /install.amd/gtk/initrd.gz
}
menuentry --hotkey=i 'Install' {
    set background_color=black
    linux    /install.amd/vmlinuz vga=788 --- quiet
    initrd   /install.amd/initrd.gz
}
submenu --hotkey=a 'Advanced options ...' {
    menuentry '... Expert install' {
        linux    /install.amd/vmlinuz priority=low vga=788 ---
        initrd   /install.amd/initrd.gz
    }
    menuentry '... Rescue mode' {
        linux    /install.amd/vmlinuz vga=788 rescue/enable=true --- quiet
        initrd   /install.amd/initrd.gz
    }
    menuentry '... Automated install' {
        linux    /install.amd/vmlinuz auto=true priority=critical vga=788 --- quiet
        initrd   /install.amd/initrd.gz
    }
}
`;
const GTK = 'default installgui\nlabel installgui\n\tmenu label ^Graphical install\n\tmenu default\n\tkernel /install.amd/vmlinuz\n\tappend vga=788 initrd=/install.amd/gtk/initrd.gz --- quiet\n';
const TXT = 'label install\n\tmenu label ^Install\n\tkernel /install.amd/vmlinuz\n\tappend vga=788 initrd=/install.amd/initrd.gz --- quiet \nlabel rescue\n\tkernel /install.amd/vmlinuz\n\tappend vga=788 initrd=/install.amd/initrd.gz rescue/enable=true --- quiet\n';

test('bootArgs: points the installer at the file on the stick, with the hostname', () => {
  assert.equal(m.bootArgs('nas'), 'auto=true preseed/file=/cdrom/hive.preseed.cfg cdrom-detect/try-usb=true hostname=nas domain=');
});

test('patchGrubCfg: only Install and Graphical install change; arguments go before "---"; patching again replaces, not stacks', () => {
  const a = m.patchGrubCfg(GRUB, m.bootArgs('nas'));
  assert.equal(a.patched, 2);
  const orig = GRUB.split('\n');
  const changed = a.text.split('\n').filter((l, i) => l !== orig[i]);
  assert.equal(changed.length, 2);
  for (const l of changed) assert.match(l, /vga=788 auto=true preseed\/file=\/cdrom\/hive\.preseed\.cfg cdrom-detect\/try-usb=true hostname=nas domain= --- quiet/);
  assert.ok(a.text.includes('rescue/enable=true --- quiet') && a.text.includes('priority=low vga=788 ---\n') && a.text.includes('auto=true priority=critical vga=788'), 'expert, rescue and automated entries are untouched');
  const b = m.patchGrubCfg(a.text, m.bootArgs('other'));
  assert.equal(b.patched, 2);
  assert.equal(b.text.split('hostname=').length - 1, 2, 'two entries, one hostname each');
  assert.ok(b.text.includes('hostname=other') && !b.text.includes('hostname=nas'));
  assert.equal(m.patchGrubCfg("menuentry 'Something else' {\n linux /vmlinuz\n}\n", 'x').patched, 0);
});

test('patchIsolinuxCfg: the install labels change; rescue does not; no "---" means the arguments are appended', () => {
  const g = m.patchIsolinuxCfg(GTK, m.bootArgs('nas'));
  assert.equal(g.patched, 1); assert.match(g.text, /append vga=788 initrd=\/install\.amd\/gtk\/initrd\.gz auto=true .* domain= --- quiet/);
  const t = m.patchIsolinuxCfg(TXT, m.bootArgs('nas'));
  assert.equal(t.patched, 1);
  assert.ok(t.text.includes('initrd=/install.amd/initrd.gz rescue/enable=true --- quiet'), 'rescue untouched');
  const bare = m.patchIsolinuxCfg('label install\n\tappend initrd=/i.gz\n', 'ARGS');
  assert.equal(bare.text, 'label install\n\tappend initrd=/i.gz ARGS\n');
  assert.equal(m.patchIsolinuxCfg(t.text, m.bootArgs('x')).text.split('auto=true').length - 1, 1);
});

function fakeStick({ label = 'Debian GNU/Linux 13.7.0 "Trixie" - Official amd64 NETINST', kernel = true, grub = GRUB } = {}) {
  const root = tmp();
  mkdirSync(join(root, '.disk'), { recursive: true }); writeFileSync(join(root, '.disk', 'info'), `${label}\n`);
  mkdirSync(join(root, 'install.amd'), { recursive: true }); if (kernel) writeFileSync(join(root, 'install.amd', 'vmlinuz'), 'k');
  mkdirSync(join(root, 'boot', 'grub'), { recursive: true }); writeFileSync(join(root, 'boot', 'grub', 'grub.cfg'), grub);
  mkdirSync(join(root, 'isolinux'), { recursive: true });
  writeFileSync(join(root, 'isolinux', 'gtk.cfg'), GTK); writeFileSync(join(root, 'isolinux', 'txt.cfg'), TXT);
  return root;
}

test('checkStick: accepts a Debian 13 installer tree; refuses others in words (DD-mode stick, Debian 12, missing kernel)', () => {
  assert.equal(m.checkStick(fakeStick()), null);
  assert.match(m.checkStick(tmp()), /ISO Image mode/);
  assert.match(m.checkStick(fakeStick({ label: 'Debian GNU/Linux 12.5.0 "Bookworm"' })), /not a Debian 13/);
  assert.match(m.checkStick(fakeStick({ kernel: false })), /install\.amd\/vmlinuz/);
});

test('findInstallerSticks: only roots that pass checkStick', () => {
  const good = fakeStick(); const bad = tmp();
  assert.deepEqual(m.findInstallerSticks([bad, good, join(bad, 'nope')]), [good]);
});

test('prepareUsb: writes the preseed, patches both menus, keeps the originals once; a repeat run keeps the FIRST original', () => {
  const root = fakeStick();
  const r = m.prepareUsb(root, 'PRESEED-1', 'nas');
  assert.deepEqual([r.uefiEntries, r.biosEntries], [2, 2]);
  assert.equal(readFileSync(join(root, 'hive.preseed.cfg'), 'utf8'), 'PRESEED-1');
  assert.equal(readFileSync(join(root, 'boot', 'grub', 'grub.cfg.hive-orig'), 'utf8'), GRUB);
  assert.equal(readFileSync(join(root, 'isolinux', 'gtk.cfg.hive-orig'), 'utf8'), GTK);
  assert.match(readFileSync(join(root, 'isolinux', 'txt.cfg'), 'utf8'), /hostname=nas/);
  m.prepareUsb(root, 'PRESEED-2', 'other');
  assert.equal(readFileSync(join(root, 'boot', 'grub', 'grub.cfg.hive-orig'), 'utf8'), GRUB, 'original not overwritten by the patched one');
  assert.equal(readFileSync(join(root, 'hive.preseed.cfg'), 'utf8'), 'PRESEED-2');
  assert.ok(!readFileSync(join(root, 'boot', 'grub', 'grub.cfg'), 'utf8').includes('hostname=nas'));
});

test('prepareUsb: a stick it cannot understand is refused with nothing written', () => {
  const root = fakeStick({ grub: "menuentry 'Other' {\n linux /vmlinuz\n}\n" });
  assert.throws(() => m.prepareUsb(root, 'P', 'nas'), /no "Install" or "Graphical install" entry/);
  assert.ok(!existsSync(join(root, 'hive.preseed.cfg')) && !existsSync(join(root, 'isolinux', 'gtk.cfg.hive-orig')) && !readFileSync(join(root, 'isolinux', 'gtk.cfg'), 'utf8').includes('auto=true'));
  assert.throws(() => m.prepareUsb(tmp(), 'P', 'nas'), /not a Debian installer stick/);
});

test('CLI --usb: writes the stick, starts no server, says to delete the file afterwards; a bad path fails clearly', () => {
  const root = fakeStick();
  const r = run(['--user', 'dave', '--hostname', 'nas', '--usb', root, '--out', tmp()], { HIVE_PRESEED_HASH: HASH });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /is ready/); assert.match(r.stdout, /delete that file/);
  const cfg = readFileSync(join(root, 'hive.preseed.cfg'), 'utf8');
  assert.ok(cfg.includes('d-i passwd/username string dave') && cfg.includes('d-i netcfg/get_hostname string nas'));
  const bad = run(['--user', 'dave', '--usb', tmp(), '--out', tmp()], { HIVE_PRESEED_HASH: HASH });
  assert.notEqual(bad.status, 0); assert.match(bad.stderr + bad.stdout, /not a Debian installer stick/);
});

test('wizard: a stick found is offered and Enter takes it (no serve question); "no" serves instead; a bad path is explained and re-asked', async () => {
  const stick = fakeStick();
  let s = scripted(['dave', '', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  let r = await m.wizard(s.io, {}, { ...DEF, sticks: [stick] }, tmp());
  assert.equal(r.usb, stick); assert.equal(r.serve, false);
  assert.ok(!s.asked.some((p) => /Serve the file/.test(p)));
  s = scripted(['dave', '', '', '', '', '', 'no', '', ''], ['longenough1', 'longenough1']);
  r = await m.wizard(s.io, {}, { ...DEF, sticks: [stick] }, tmp());
  assert.equal(r.usb, undefined); assert.equal(r.serve, true);
  s = scripted(['dave', '', '', '', '', '', tmp(), '2', stick, '', ''], ['longenough1', 'longenough1']);
  r = await m.wizard(s.io, {}, DEF, tmp());
  assert.equal(r.usb, stick);
  assert.match(s.said.join('\n'), /ISO Image mode/);
});

// ---------- making the stick from the ISO (the disk operations are faked; the Windows ones are exercised only on real hardware)
import { createHash } from 'node:crypto';
const SUMS = (name, hex) => `${'0'.repeat(128)}  other.iso\n${hex} *${name}\n`;
function fakeIso(content = 'pretend iso') { const f = join(tmp(), 'debian-13.7.0-amd64-netinst.iso'); writeFileSync(f, content); return { f, hex: createHash('sha512').update(content).digest('hex') }; }
const VOL = { letter: 'E', disk: 3, name: 'SanDisk Cruzer', size: 16e9, system: false };
function fakeSys({ vols = [VOL], copyFails = false, admin = true } = {}) {
  const calls = []; const target = tmp();
  return {
    calls, target,
    usbVolumes: () => vols,
    isAdmin: () => admin,
    wipeAndFormat: (disk) => { calls.push(`wipe ${disk}`); return target; },
    mountIso: () => { calls.push('mount'); return { root: 'ISO:', unmount: () => calls.push('unmount') }; },
    copyTree: (from, to) => {
      calls.push('copy'); if (copyFails) throw new Error('disk full');
      const s = fakeStick(); for (const e of ['.disk', 'install.amd', 'boot', 'isolinux']) cpSync(join(s, e), join(to, e), { recursive: true });
    },
    clearReadOnly: () => calls.push('attrib'),
  };
}

test('parseSums finds the ISO by name, with or without the binary-mode asterisk', () => {
  const h = 'a'.repeat(128);
  assert.equal(m.parseSums(SUMS('x.iso', h), 'x.iso'), h);
  assert.equal(m.parseSums(`${h}  x.iso\r\n`, 'x.iso'), h);
  assert.equal(m.parseSums(SUMS('x.iso', h), 'y.iso'), null);
});

test('verifyIso: given hash, published list, mismatch, not listed, offline', async () => {
  const { f, hex } = fakeIso(); const name = 'debian-13.7.0-amd64-netinst.iso';
  assert.equal((await m.verifyIso(f, { expected: hex.toUpperCase() })).status, 'ok');
  assert.equal((await m.verifyIso(f, { expected: 'b'.repeat(128) })).status, 'mismatch');
  assert.equal((await m.verifyIso(f, { fetchSums: async () => SUMS(name, hex) })).status, 'ok');
  assert.equal((await m.verifyIso(f, { fetchSums: async () => SUMS(name, 'c'.repeat(128)) })).status, 'mismatch');
  const none = await m.verifyIso(f, { fetchSums: async () => SUMS('other.iso', hex) });
  assert.equal(none.status, 'unverified'); assert.match(none.note, /not in Debian's current list/);
  const off = await m.verifyIso(f, { fetchSums: async () => { throw new Error('offline'); } });
  assert.equal(off.status, 'unverified'); assert.match(off.note, /offline/);
});

test('planStick: refuses a damaged ISO, a drive that is not a USB stick, a system disk, a huge disk, a bad letter; accepts a real stick', async () => {
  const { f, hex } = fakeIso(); const ok = { iso: f, drive: 'E:\\', sys: fakeSys(), expected: hex };
  const p = await m.planStick(ok);
  assert.equal(p.letter, 'E'); assert.equal(p.vol.disk, 3);
  await assert.rejects(m.planStick({ ...ok, expected: 'd'.repeat(128) }), /does NOT match/);
  await assert.rejects(m.planStick({ ...ok, drive: 'F:' }), /not a USB drive that Windows lists \(USB drives with a drive letter: E: SanDisk Cruzer/);
  await assert.rejects(m.planStick({ ...ok, sys: fakeSys({ vols: [] }) }), /none found/);
  await assert.rejects(m.planStick({ ...ok, sys: fakeSys({ vols: [{ ...VOL, system: true }] }) }), /system or boot disk/);
  await assert.rejects(m.planStick({ ...ok, sys: fakeSys({ vols: [{ ...VOL, size: 2e12 }] }) }), /too big/);
  await assert.rejects(m.planStick({ ...ok, drive: 'usb' }), /not a drive letter/);
  await assert.rejects(m.planStick({ ...ok, sys: fakeSys({ admin: false }) }), /needs Administrator rights/);
  await assert.rejects(m.planStick({ ...ok, iso: join(tmp(), 'nope.iso') }), /no such ISO/);
});

test('buildStick: nothing is touched unless confirmed; then erase, mount, copy, clear read-only, unmount, and the result is a valid installer tree', async () => {
  const { f, hex } = fakeIso(); const sys = fakeSys();
  const plan = await m.planStick({ iso: f, drive: 'e', sys, expected: hex });
  await assert.rejects(m.buildStick(plan, { sys, confirm: async () => false }), /cancelled: nothing was changed/);
  assert.deepEqual(sys.calls, []);
  const root = await m.buildStick(plan, { sys, confirm: async (v) => v.letter === 'E' });
  assert.deepEqual(sys.calls, ['wipe 3', 'mount', 'copy', 'unmount', 'attrib']);
  assert.equal(m.checkStick(root), null);
  m.prepareUsb(root, 'P', 'nas');   // the same stick then takes the answers
  assert.ok(existsSync(join(root, 'hive.preseed.cfg')));
});

test('buildStick: a failed copy still unmounts the ISO and says so; an incomplete result is reported', async () => {
  const { f, hex } = fakeIso(); const bad = fakeSys({ copyFails: true });
  const plan = await m.planStick({ iso: f, drive: 'E', sys: bad, expected: hex });
  await assert.rejects(m.buildStick(plan, { sys: bad, confirm: async () => true }), /disk full/);
  assert.ok(bad.calls.includes('unmount'));
  const empty = fakeSys(); empty.copyTree = () => {};
  await assert.rejects(m.buildStick(plan, { sys: empty, confirm: async () => true }), /erased and is not usable/);
});

test('CLI --iso: needs --usb; a missing ISO and a non-USB drive are refused before any question, with nothing written', () => {
  const { f, hex } = fakeIso();
  const env = { HIVE_PRESEED_HASH: HASH };
  let r = run(['--user', 'dave', '--iso', f, '--iso-sha512', hex], env);
  assert.notEqual(r.status, 0); assert.match(r.stderr + r.stdout, /--iso needs --usb/);
  r = run(['--user', 'dave', '--iso', join(tmp(), 'no.iso'), '--usb', 'Z:\\'], env);
  assert.match(r.stderr + r.stdout, /no such ISO/);
  r = run(['--user', 'dave', '--iso', f, '--iso-sha512', hex, '--usb', 'Z:\\', '--out', tmp()], env);
  assert.notEqual(r.status, 0); assert.match(r.stderr + r.stdout, /not a USB drive that Windows lists|Windows only/);
  r = run(['--user', 'dave', '--iso', f, '--iso-sha512', 'e'.repeat(128), '--usb', 'Z:\\'], env);
  assert.match(r.stderr + r.stdout, /does NOT match/);
});

// ---------- Wi-Fi
test('render: Wi-Fi is preseeded only when asked for; WPA and open networks; values go in literally; unsafe values are refused', () => {
  const r = (wifi) => m.render({ user: 'dave', hash: HASH, wifi }).text.split('\n');
  assert.ok(!r(undefined).some((l) => /^d-i netcfg\/wireless/.test(l)));
  const a = r({ ssid: 'My Home $& @USERNAME@', password: 'pass word #1$' });
  for (const l of ['d-i netcfg/wireless_show_essids select manual', 'd-i netcfg/wireless_essid string My Home $& @USERNAME@', 'd-i netcfg/wireless_essid_again string My Home $& @USERNAME@',
    'd-i netcfg/wireless_security_type select wpa', 'd-i netcfg/wireless_wpa string pass word #1$']) assert.ok(a.includes(l), l);
  const open = r({ ssid: 'cafe', password: '' });
  assert.ok(open.includes('d-i netcfg/wireless_security_type select wep/open') && open.includes('d-i netcfg/wireless_wep string'));
  for (const wifi of [{ ssid: '' }, { ssid: 'x'.repeat(33) }, { ssid: 'a\nd-i evil' }, { ssid: ' pad' }, { ssid: 'n', password: 'short' }, { ssid: 'n', password: 'longenough\n' }, { ssid: 'n', password: 'trailing-slash\\' }]) {
    assert.throws(() => r(wifi), m.Refusal, JSON.stringify(wifi));
  }
});

test('parseNetsh and parseNmcli: names, kinds, hidden networks dropped, duplicates merged', () => {
  const block = (i, name, auth, cipher) => `SSID ${i} : ${name}\r\n    Network type            : Infrastructure\r\n    Authentication          : ${auth}\r\n    Encryption              : ${cipher}\r\n\r\n`;
  const text = `\r\nInterface name : Wi-Fi\r\nThere are 6 networks currently visible.\r\n\r\n${block(1, 'Home: 5G', 'WPA2-Personal', 'CCMP')}${block(2, '', 'WPA2-Personal', 'CCMP')}`
    + `${block(3, 'cafe', 'Open', 'None')}${block(4, 'work', 'WPA2-Enterprise', 'CCMP')}${block(5, 'old', 'Open', 'WEP')}${block(6, 'new', 'WPA3-Personal', 'CCMP')}`;
  assert.deepEqual(m.parseNetsh(text).map((n) => [n.ssid, n.kind]), [['Home: 5G', 'wpa'], ['cafe', 'open'], ['work', 'enterprise'], ['old', 'wep'], ['new', 'wpa3']]);
  assert.deepEqual(m.parseNmcli('Home\\: 5G:WPA2\nHome\\: 5G:WPA2\ncafe:\n:WPA2\nmix:WPA2 WPA3\n').map((n) => [n.ssid, n.kind]), [['Home: 5G', 'wpa'], ['cafe', 'open'], ['mix', 'wpa']]);
});

test('scanWifi: a failing or unsupported listing is reported, never thrown', () => {
  assert.match(m.scanWifi('darwin').problem, /not supported/);
  assert.match(m.scanWifi('win32', () => ({ status: 1, stdout: '' })).problem, /Location services/);
  assert.deepEqual(m.scanWifi('linux', () => ({ status: 0, stdout: 'a:WPA2\n' })).networks, [{ ssid: 'a', kind: 'wpa' }]);
});

test('wizard Wi-Fi: pick from the list or type a name; the password is hidden and never shown; unsupported networks are refused', async () => {
  const stick = fakeStick();
  const scanWifi = () => ({ networks: [{ ssid: 'work', kind: 'enterprise' }, { ssid: 'home', kind: 'wpa' }, { ssid: 'cafe', kind: 'open' }] });
  const go = async (answers, hidden, scan = scanWifi) => {
    // account, 4 defaults, no SSH key, Enter takes the stick, the Wi-Fi answers, confirm
    const s = scripted(['dave', '', '', '', '', '', '', ...answers, ''], ['longenough1', 'longenough1', ...hidden]);
    const r = await m.wizard(s.io, {}, { ...DEF, sticks: [stick], scanWifi: scan }, tmp());
    return { r, said: s.said.join('\n') };
  };
  let x = await go(['2', '1', '2', '2'], ['', 'wifisecret1', 'wifisecret1']);
  assert.deepEqual(x.r.wifi, { ssid: 'home', password: 'wifisecret1' });
  assert.match(x.said, /cannot be preseeded for that kind/); assert.match(x.said, /needs a password/); assert.match(x.said, /Wi-Fi {9}: home \(password set\)/);
  assert.ok(!x.said.includes('wifisecret1'));
  x = await go(['2', '3'], []);
  assert.deepEqual(x.r.wifi, { ssid: 'cafe', password: '' });
  x = await go(['3', 'hidden net'], ['wifisecret1', 'different12', 'wifisecret1', 'wifisecret1']);
  assert.deepEqual(x.r.wifi, { ssid: 'hidden net', password: 'wifisecret1' });
  x = await go(['2', '1'], [], () => ({ networks: [], problem: 'no networks found' }));
  assert.equal(x.r.wifi, undefined); assert.match(x.said, /Choose 3/);
});
