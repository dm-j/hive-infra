#!/usr/bin/env node
// Plans a new tenant for a running Hive host: picks the account ids, ports and Syncthing settings that do not collide with what is already
// there, and writes ONE declaration file (JSON, which YAML reads too) into the host's tenant directory (default /etc/hive/tenants.d).
// The playbooks read every file there (vars_plugins/hive_tenants.py), so adding a tenant never touches the repository.
//
//   node scripts/hive-tenant.mjs plan --name NAME [--vault none|new] [--owner "Display Name"] [--embeddings user|host] [--recipe NAME] [--channels a,b] [--timezone Z] [--dir D] [--passwd F] [--subuid F]   (JSON to stdout)
//   node scripts/hive-tenant.mjs list [--dir D]
//
// Read-only: it writes nothing itself. scripts/hive tenant add shows the plan, asks, then installs the file with sudo.
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TENANT_DIR = '/etc/hive/tenants.d';
// Lower-case, starts with a letter, no dashes: the name is a Linux account, a directory, a Syncthing folder id and part of the transcript writer ids.
export const NAME_RE = /^[a-z][a-z0-9]{1,23}$/;
export const RESERVED = new Set(['root', 'hive', 'hivehost', 'admin', 'daemon', 'sudo', 'users', 'nobody', 'syncthing', 'docker', 'ssh', 'sshd']);
export const nameProblem = (n) =>
  !NAME_RE.test(n) ? 'use 2 to 24 characters: lower-case letters and digits, starting with a letter' :
  RESERVED.has(n) ? `"${n}" is reserved` : null;
export const ownerProblem = (s) => (/^[^\n\r"\\]{1,80}$/.test(s) ? null : 'use 1 to 80 characters, no quotes, backslashes or line breaks');

// The vault layout is the live one (docs/decisions.md, roles map decided 2026-11-19): numbered top-level folders, system roles under 90-System.
export const VAULT_MAP = {
  inbox: '00-Inbox', entities: '10-Entities', transcripts: '20-Daily/Transcripts', daily: '20-Daily/Digests', weekly: '21-Weekly',
  monthly: '22-Monthly', quarterly: '23-Quarterly', yearly: '24-Yearly', archive: '99-Archive',
  originals: '90-System/Originals', knowledge: '90-System/Knowledge', registry: '90-System/Registry',
};
export const VAULT_DIRS = ['00-Inbox', '10-Entities', '20-Daily', '21-Weekly', '22-Monthly', '23-Quarterly', '24-Yearly', '90-System', '99-Archive'];

const SUBID_BASE = 165536, SUBID_COUNT = 65536;
const overlaps = (a, b) => a.start < b.start + b.count && b.start < a.start + a.count;

// Facts about what exists: tenants already declared (parsed files), plus the host's own accounts (passwd uids, subuid ranges).
export function allocate({ tenants = [], passwdUids = [], subidRanges = [] }) {
  const deps = tenants.map((t) => t.deployment);
  const stacks = tenants.map((t) => t.stack);
  const usedUids = new Set([...passwdUids, ...deps.flatMap((d) => [d.uid, d.gid])]);
  let uid = 1001;
  while (usedUids.has(uid)) uid++;
  const taken = [...subidRanges, ...deps.map((d) => ({ start: d.subid_start, count: d.subid_count }))];
  let start = SUBID_BASE;
  while (taken.some((r) => overlaps({ start, count: SUBID_COUNT }, r))) start += SUBID_COUNT;
  // One index n for every per-tenant port, so the pattern in group_vars holds: OneCLI 10254+10n and 10255+10n, PrefixRouter 8787+n,
  // Syncthing admin 8384+n, Syncthing sync 23400+n, the browser page 8480+n.
  const used = (p) => stacks.some((s) => [s.onecli_dashboard_port, s.onecli_gateway_port, s.prefixrouter_port].includes(p))
    || deps.some((d) => d.syncthing_sync_port === p || d.syncthing_gui?.address === `127.0.0.1:${p}` || d.web?.port === p);
  let n = 0;
  while ([10254 + 10 * n, 10255 + 10 * n, 8787 + n, 8384 + n, 23400 + n, 8480 + n].some(used)) n++;
  return { uid, subid_start: start, n };
}

export const newOwnerId = () => `own-${randomBytes(16).toString('hex')}`;

// What a tenant is: its own account and rootless Docker, its own inference stack and NanoClaw with the concierge. With vault 'new' also the
// Hive root (the ONE Syncthing folder holding vault/, agents/ and .hive/) with the vault services on top of it; with 'none', none of that.
// embeddings: 'user' (inside the tenant) or 'host' (the shared worker: note text leaves the tenant). Only meaningful with a vault.
export const VAULT_CHOICES = ['none', 'new'];
export const EMBEDDING_CHOICES = ['user', 'host'];

export function parseChannels(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
  for (const c of out) if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(c)) throw new Error(`channels: ${JSON.stringify(c)} is not a channel name (lower-case letters, digits, hyphens)`);
  return out;
}

export function buildTenant({ name, owner, timezone = 'UTC', alloc, ownerId = newOwnerId(), vault = 'new', embeddings = 'user', recipe, channels }) {
  const chs = parseChannels(channels);
  if (recipe !== undefined && !/^[a-z0-9][a-z0-9+-]{0,63}$/.test(recipe)) throw new Error('recipe: lower-case letters, digits, hyphens and +');
  if (!VAULT_CHOICES.includes(vault)) throw new Error(`vault: use one of ${VAULT_CHOICES.join(', ')}`);
  if (!EMBEDDING_CHOICES.includes(embeddings)) throw new Error(`embeddings: use one of ${EMBEDDING_CHOICES.join(', ')}`);
  const home = `/home/${name}`;
  const root = `${home}/Hive`;
  const { uid, subid_start, n } = alloc;
  return {
    format: 1,
    deployment: {
      name, uid, gid: uid, home, shell: '/bin/bash', groups: ['users'],
      // Which build of NanoClaw and the vault tooling this tenant runs (docs/recipes.md). Absent = the host's default recipe.
      ...(recipe ? { recipe } : {}),
      // Chat channels this tenant may use (the host catalogue lists what exists). Declared only: the token comes later (`scripts/hive channel-secret`).
      ...(chs.length ? { channels: chs } : {}),
      // Never change once applied: rootless Docker's files are owned by ids in this range.
      subid_start, subid_count: SUBID_COUNT,
      linger: true, rootless_docker: true,
      ...(vault === 'none' ? {} : {
        syncthing: true,
        syncthing_gui: { address: `127.0.0.1:${8384 + n}`, user: name },
        syncthing_sync_port: 23400 + n,
        persistent_paths: [{ path: root, mode: '0775' }],
        syncthing_root: root,
        vault_path: `${root}/vault`,
        vault_manager: true,
        vault_map: VAULT_MAP,
        syncthing_vault_dirs: VAULT_DIRS,
        embedding_mode: embeddings,
        // Search, the briefing API and the manager. The manager is deployed PAUSED: nothing writes to the vault until the operator unpauses it.
        search: true, seeker: true, manager: true, manager_paused: true,
        transcript: true, transcript_conversations: [],
        // Memory for projected-context agents (docs/agent-creation.md): every agent group is recorded, and its previous day is digested at 03:00 local time even
        // while the manager's other jobs stay paused. The last two keys need a vault-tools build that has them; older builds ignore them.
        transcript_all_groups: true, digest: true, digest_by_prefix: true, digest_when_paused: true,
        transcript_groups: [{ folder: 'concierge', writer: `hive-${name}-concierge`, agent_name: 'Concierge' }],
      }),
      // Whom the tenant is for. Always recorded (the browser page shows it); `create` makes the vault's owner file, so only a vault tenant has it.
      owner: { id: ownerId, display_name: owner, ...(vault === 'none' ? {} : { create: true }) },
      nanoclaw: true,
      // The browser page (docs/web-page.md): on by default, loopback only, published on the tailnet when Tailscale runs. No password until the operator runs `scripts/hive web-password`.
      web: { port: 8480 + n },
      nanoclaw_shims: { ceiling: ['agent/list', 'backup/now', 'operator/request', 'tenant/status'] },
      restic: { adhoc: true },
      home_timezone: timezone,
      ssh_keys: [],
      agents: [{
        folder: 'concierge', name: 'Concierge', template: 'hive/concierge', shims: ['agent/list', 'backup/now', 'operator/request', 'tenant/status'],
        config: { cli_scope: 'disabled', provider: 'pi', model: 'role/medium-worker' },
        wirings: [{ channel_type: 'cli', platform_id: 'local', instance: 'cli', name: 'CLI', unknown_sender_policy: 'public',
          engage_mode: 'pattern', engage_pattern: '.', sender_scope: 'all', ignored_message_policy: 'drop', session_mode: 'shared', priority: 0 }],
      }],
    },
    stack: { account: name, onecli_dashboard_port: 10254 + 10 * n, onecli_gateway_port: 10255 + 10 * n, prefixrouter_port: 8787 + n },
  };
}

export function readTenants(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const t = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (!t.deployment?.name || !t.stack?.account) throw new Error(`${join(dir, f)} is not a tenant declaration`);
    return t;
  });
}

// "name:start:count" lines of /etc/subuid; "name:x:uid:gid:..." lines of /etc/passwd.
export const parseSubids = (text) => text.split('\n').map((l) => l.split(':')).filter((p) => p.length >= 3 && +p[1] >= 0 && +p[2] > 0)
  .map((p) => ({ start: +p[1], count: +p[2] }));
export const parsePasswdUids = (text) => text.split('\n').map((l) => l.split(':')).filter((p) => p.length >= 4).flatMap((p) => [+p[2], +p[3]]).filter(Number.isFinite);
const parsePasswdNames = (text) => text.split('\n').map((l) => l.split(':')[0]).filter(Boolean);

export function plan({ name, owner, timezone, dir = TENANT_DIR, passwd = '/etc/passwd', subuid = '/etc/subuid', vault = 'new', embeddings = 'user', recipe, channels }) {
  let p = nameProblem(name); if (p) throw new Error(`name: ${p}`);
  // The owner's name is always recorded (the page shows it; a vault's owner file carries it).
  p = ownerProblem(owner || ''); if (p) throw new Error(`owner: ${p}`);
  const tenants = readTenants(dir);
  const passwdText = existsSync(passwd) ? readFileSync(passwd, 'utf8') : '';
  if (tenants.some((t) => t.deployment.name === name)) throw new Error(`name: a tenant called ${name} is already declared in ${dir}`);
  if (parsePasswdNames(passwdText).includes(name)) throw new Error(`name: an account called ${name} already exists on this machine`);
  const alloc = allocate({ tenants, passwdUids: parsePasswdUids(passwdText), subidRanges: existsSync(subuid) ? parseSubids(readFileSync(subuid, 'utf8')) : [] });
  return buildTenant({ name, owner, timezone, alloc, vault, embeddings, recipe, channels });
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const o = {};
  for (let i = 0; i < rest.length; i += 2) o[rest[i].replace(/^--/, '')] = rest[i + 1];
  if (cmd === 'plan') {
    try { process.stdout.write(JSON.stringify(plan({ name: o.name, owner: o.owner, timezone: o.timezone, dir: o.dir, passwd: o.passwd, subuid: o.subuid, vault: o.vault, embeddings: o.embeddings, recipe: o.recipe, channels: o.channels }), null, 2) + '\n'); }
    catch (e) { console.error(`error: ${e.message}`); process.exit(2); }
  } else if (cmd === 'list') {
    for (const t of readTenants(o.dir || TENANT_DIR)) console.log(`${t.deployment.name}\t${t.deployment.owner?.display_name ?? '-'}\tuid ${t.deployment.uid}\t${t.deployment.syncthing_sync_port ? `sync ${t.deployment.syncthing_sync_port}` : 'no vault'}`);
  } else { console.error('usage: hive-tenant.mjs plan --name N [--vault none|new] [--owner "Name"] [--embeddings user|host] [--timezone Z] | list'); process.exit(64); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
