'use strict';
// Managed by hive-infra. Helper for the inbox shims (not a shim: the leading underscore keeps it out of the pool's tool list).
// A drop goes into the CALLING agent's own inbox folder, <vault>/<inbox>/<prefix>-<agent folder>/, and nowhere else: the agent chooses neither the
// folder nor the file's place in it. Files are created, never overwritten. The instance's wiki watcher takes them from there.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const fail = (message) => { process.stderr.write(message + '\n'); process.exit(1); };

/** Where this account's vault is, and who is calling: from `_config.json` and the directory NanoClaw gives the calling group. */
function context(env = process.env) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '_config.json'), 'utf8')); } catch { /* the environment then */ }
  const root = env.VAULT_ROOT || cfg.root, prefix = env.HIVE_WRITER_PREFIX || cfg.writer_prefix, state = env.NANOCLAW_SHIM_STATE_DIR;
  if (!root || !prefix || !state) fail('the inbox is not set up for this account');
  const folder = path.basename(state), writer = `${prefix}-${folder}`;
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(writer)) fail('this agent has no usable inbox name');
  let inbox = '00-Inbox';
  const map = env.VAULT_MAP || cfg.map;
  if (map) {
    let m;
    try { m = JSON.parse(fs.readFileSync(map, 'utf8')); } catch { fail('the vault map cannot be read'); }
    inbox = (m.roles || m).inbox || inbox;
  }
  if (path.isAbsolute(inbox) || inbox.split(/[\\/]/).includes('..')) fail('the vault map is not usable');
  // the group's own folder: <home>/nanoclaw/groups/<folder>, which the container sees as /workspace/agent
  const home = path.dirname(path.dirname(path.dirname(state)));
  return { root: fs.realpathSync(root), inbox, writer, files: path.join(home, 'nanoclaw', 'groups', folder) };
}

/** Write `bytes` as a new file in the caller's inbox. Returns the vault-relative path. */
function drop({ root, inbox, writer }, name, bytes) {
  const dir = path.join(root, inbox, writer);
  fs.mkdirSync(dir, { recursive: true });
  const real = path.relative(root, fs.realpathSync(dir));
  if (!real || real.startsWith('..') || path.isAbsolute(real)) fail('the inbox is not inside the vault');
  const marker = path.join(dir, '.instance');
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, writer + '\n');
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  const tmp = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, bytes, { flag: 'wx' });
  try {
    for (let n = 1; n < 100; n++) {
      const file = n === 1 ? name : `${stem}-${n}${ext}`;
      try { fs.linkSync(tmp, path.join(dir, file)); return `${inbox}/${writer}/${file}`; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    return fail('too many files of that name are waiting');
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** A readable, portable file name stem. */
const slug = (s) => String(s).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const stamp = (d = new Date()) => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

module.exports = { context, drop, slug, stamp, fail };
