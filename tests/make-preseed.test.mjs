// Run: node --test tests/make-preseed.test.mjs   (Windows, Linux or macOS)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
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
  assert.ok(!/partman\/confirm|confirm_write_new_label|partman-auto\/disk|partman\/choose_partition|priority/.test(active), 'disk choice and erase confirmation are left to a human');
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

test('CLI: serves once and exits 0 when the installer fetches it', async () => {
  const out = tmp();
  const child = spawn(process.execPath, [script, '--user', 'dave', '--out', out, '--port', '18741'], { env: { ...process.env, HIVE_PRESEED_HASH: HASH } });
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
  const s = scripted(['dave', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, DEF, tmp());
  assert.deepEqual(r, { user: 'dave', host: 'hive', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'gb', keys: [], password: 'longenough1', serve: true });
  assert.ok(s.asked.some((p) => /Admin account name \(required\)/.test(p)), 'the account has no default and says so');
  assert.ok(s.asked.some((p) => /Machine hostname \[hive\]/.test(p)), 'defaults are shown in brackets');
  assert.ok(s.said.join('\n').includes('which disk is erased'), 'the summary says what is left to the human');
});

test('wizard: a suggested account name from the login is offered as the default', async () => {
  const s = scripted(['', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, m.detectDefaults({ login: 'Sming' }), tmp());
  assert.equal(r.user, 'sming');
});

test('wizard: bad answers are explained and re-asked, never accepted and never fatal', async () => {
  const s = scripted(['root', 'dave', 'Bad_Host', 'nas', 'not a zone', '', 'en_GB', '', 'GB', 'us', '', 'no', 'y'],
    ['short', 'longenough1', 'different1', 'longenough1', 'longenough1']);
  const r = await m.wizard(s.io, {}, DEF, tmp());
  assert.deepEqual({ ...r, password: '-' }, { user: 'dave', host: 'nas', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'us', keys: [], password: '-', serve: false });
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
  const s = scripted(['dave', '', '', '', '', '1', '/no/such/file', join(dir, 'id_a'), '2', `"${other}"`, '', '', ''], ['longenough1', 'longenough1']);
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
  const s = scripted(['', 'n', '', ''], ['longenough1', 'longenough1', 'longenough1', 'longenough1']);
  const r = await m.wizard(s.io, preset, DEF, tmp());
  assert.deepEqual({ ...r, password: '-' }, { user: 'dave', host: 'nas', tz: 'Europe/London', locale: 'en_GB.UTF-8', keymap: 'gb', keys: [KEY], password: '-', serve: false });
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
  const s = scripted(['dave', '', '', '', '', '', '', ''], ['longenough1', 'longenough1']);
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
