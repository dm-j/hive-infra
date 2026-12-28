// Tests for scripts/hive-tenant.mjs. Run: node --test tests/hive-tenant.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { nameProblem, ownerProblem, allocate, buildTenant, plan, parseSubids, parsePasswdUids, VAULT_MAP, VAULT_DIRS, newOwnerId, joinFromTenant } from '../scripts/hive-tenant.mjs';

const tool = new URL('../scripts/hive-tenant.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sandbox = () => {
  const d = mkdtempSync(join(tmpdir(), 'tenant-'));
  // A fresh Debian after the host build: the admin (uid 1000, subids 100000), hive-host (1100, 231072).
  writeFileSync(join(d, 'passwd'), 'root:x:0:0:root:/root:/bin/bash\nalice:x:1000:1000::/home/alice:/bin/bash\nhive-host:x:1100:1100::/home/hive-host:/bin/bash\n');
  writeFileSync(join(d, 'subuid'), 'alice:100000:65536\nhive-host:231072:65536\n');
  return d;
};
const args = (d, extra = {}) => ({ name: 'maple', owner: 'Maple Owner', timezone: 'Europe/London', dir: join(d, 'tenants.d'), passwd: join(d, 'passwd'), subuid: join(d, 'subuid'), ...extra });

test('names: valid ones pass, bad and reserved ones are explained', () => {
  for (const ok of ['maple', 'a1', 'tenant42']) assert.equal(nameProblem(ok), null, ok);
  for (const bad of ['A', 'x', '1abc', 'has-dash', 'under_score', 'a'.repeat(25), '', 'root', 'hive']) assert.ok(nameProblem(bad), bad);
  assert.equal(ownerProblem('Maple Owner'), null);
  assert.ok(ownerProblem('say "hi"')); assert.ok(ownerProblem('')); assert.ok(ownerProblem('a\\b'));
});

test('the first tenant on a fresh host takes uid 1001, the first free subid range and index 0 ports', () => {
  const a = allocate({ passwdUids: [0, 1000, 1100], subidRanges: parseSubids('alice:100000:65536\nhive-host:231072:65536\n') });
  assert.deepEqual(a, { uid: 1001, subid_start: 165536, n: 0 });
});

test('a second tenant takes the next uid, a non-overlapping subid range and the next ports', () => {
  const first = buildTenant({ name: 'maple', owner: 'M', alloc: { uid: 1001, subid_start: 165536, n: 0 } });
  const a = allocate({ tenants: [first], passwdUids: [0, 1000, 1001, 1100], subidRanges: parseSubids('alice:100000:65536\nhive-host:231072:65536\nmaple:165536:65536\n') });
  assert.equal(a.uid, 1002);
  assert.equal(a.n, 1);
  assert.equal(a.subid_start, 296608); // 165536 and 231072 are taken; the range after hive-host's
  const second = buildTenant({ name: 'oak', owner: 'O', alloc: a });
  assert.equal(second.stack.onecli_dashboard_port, 10264);
  assert.equal(second.stack.onecli_gateway_port, 10265);
  assert.equal(second.stack.prefixrouter_port, 8788);
  assert.equal(second.deployment.syncthing_sync_port, 23401);
  assert.equal(second.deployment.syncthing_gui.address, '127.0.0.1:8385');
});

test('an uncommitted subid range that overlaps only partially is still skipped', () => {
  const a = allocate({ subidRanges: [{ start: 170000, count: 10 }] });
  assert.equal(a.subid_start, 231072);
});

test('the tenant carries the Syncthing root, the vault and the services on top of it, consistent with what the roles assert', () => {
  const t = buildTenant({ name: 'maple', owner: 'Maple Owner', timezone: 'Europe/London', alloc: { uid: 1001, subid_start: 165536, n: 0 } });
  const d = t.deployment;
  assert.equal(d.syncthing, true);
  assert.equal(d.syncthing_root, '/home/maple/Hive');
  assert.equal(d.vault_path, `${d.syncthing_root}/vault`);                     // hive_syncthing asserts exactly this
  assert.match(d.syncthing_root, new RegExp(`^${d.home}/[^/]+$`));              // directly below the home
  assert.deepEqual(d.persistent_paths, [{ path: d.syncthing_root, mode: '0775' }]); // the role does not create the root itself
  assert.match(d.owner.id, /^own-[0-9a-f]{32}$/);
  assert.equal(d.owner.create, true);
  assert.equal(d.owner.display_name, 'Maple Owner');
  // every vault_map folder sits under a declared top-level vault directory (hive_vault_services asserts this)
  for (const v of Object.values(VAULT_MAP)) assert.ok(VAULT_DIRS.includes(v.split('/')[0]), v);
  // transcript writers must be {inventory host}-{tenant}-{agent}
  assert.match(d.transcript_groups[0].writer, /^hive-maple-[a-z0-9][a-z0-9-]*$/);
  assert.equal(d.transcript_groups[0].folder, d.agents[0].folder);
  // services that need the stack, the manager that needs vault_manager, and a PAUSED manager
  assert.equal(d.vault_manager, true);
  assert.equal(d.manager_paused, true);
  // memory: every agent recorded, previous day digested at 03:00 even while the rest of the manager is paused
  assert.equal(d.transcript_all_groups, true);
  assert.equal(d.digest, true); assert.equal(d.digest_by_prefix, true); assert.equal(d.digest_when_paused, true);
  assert.equal(d.nanoclaw, true);
  assert.equal(t.stack.account, 'maple');
  assert.equal(d.home_timezone, 'Europe/London');
  assert.deepEqual(d.ssh_keys, []);
});

test('the owner id is random per tenant and well formed', () => {
  const a = newOwnerId(), b = newOwnerId();
  assert.match(a, /^own-[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});

test('plan: reads the host, refuses a taken name, and is read-only', () => {
  const d = sandbox();
  try {
    const t = plan(args(d));
    assert.equal(t.deployment.uid, 1001);
    assert.equal(t.deployment.subid_start, 165536);
    assert.throws(() => plan(args(d, { name: 'alice' })), /already exists on this machine/);
    assert.throws(() => plan(args(d, { name: 'Bad Name' })), /lower-case/);
    // plan() only reads: the tenant directory was not created
    assert.equal(existsSync(join(d, 'tenants.d')), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('CLI: plan prints a declaration that a second plan then avoids; a declared name is refused', () => {
  const d = sandbox();
  try {
    const tdir = join(d, 'tenants.d');
    const run = (name) => spawnSync(process.execPath, [tool, 'plan', '--name', name, '--owner', `${name} owner`, '--timezone', 'UTC', '--dir', tdir, '--passwd', join(d, 'passwd'), '--subuid', join(d, 'subuid')], { encoding: 'utf8' });
    mkdirSync(tdir);
    const a = run('maple');
    assert.equal(a.status, 0, a.stderr);
    const ta = JSON.parse(a.stdout);
    writeFileSync(join(tdir, 'maple.json'), a.stdout);
    const b = run('oak');
    assert.equal(b.status, 0, b.stderr);
    const tb = JSON.parse(b.stdout);
    assert.notEqual(tb.deployment.uid, ta.deployment.uid);
    assert.notEqual(tb.deployment.syncthing_sync_port, ta.deployment.syncthing_sync_port);
    assert.notEqual(tb.deployment.owner.id, ta.deployment.owner.id);
    const c = run('maple');
    assert.equal(c.status, 2);
    assert.match(c.stderr, /already declared/);
    const l = spawnSync(process.execPath, [tool, 'list', '--dir', tdir], { encoding: 'utf8' });
    assert.match(l.stdout, /^maple\tmaple owner\tuid 1001\tsync 23400/m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('parsers ignore malformed lines', () => {
  assert.deepEqual(parseSubids('junk\nbob:1:2\n::\n'), [{ start: 1, count: 2 }]);
  assert.deepEqual(parsePasswdUids('a:x:5:6:\nbroken\n'), [5, 6]);
});

test('vault none: only the account, its inference stack and NanoClaw with the concierge; the owner is still recorded', () => {
  const t = buildTenant({ name: 'maple', owner: 'Pat Doe', alloc: { uid: 1001, subid_start: 165536, n: 0 }, vault: 'none' });
  assert.deepEqual(Object.keys(t.deployment).filter((k) => /syncthing|vault|search|seeker|manager|transcript|embedding|persistent/.test(k)), []);
  assert.equal(t.deployment.owner.display_name, 'Pat Doe');
  assert.equal(t.deployment.owner.create, undefined, 'no vault, so no owner file to create');
  assert.throws(() => plan({ name: 'oak', vault: 'none', dir: '/nonexistent' }), /owner/, 'a tenant cannot be planned without an owner name');
  assert.equal(t.deployment.nanoclaw, true);
  assert.equal(t.deployment.agents[0].folder, 'concierge');
  assert.equal(t.stack.prefixrouter_port, 8787);
});

test('embeddings choice is recorded with a vault; unknown choices are refused', () => {
  const alloc = { uid: 1001, subid_start: 165536, n: 0 };
  assert.equal(buildTenant({ name: 'maple', owner: 'M', alloc, embeddings: 'host' }).deployment.embedding_mode, 'host');
  assert.equal(buildTenant({ name: 'maple', owner: 'M', alloc }).deployment.embedding_mode, 'user');
  assert.throws(() => buildTenant({ name: 'maple', alloc, vault: 'join' }), /vault/);
  assert.throws(() => buildTenant({ name: 'maple', owner: 'M', alloc, embeddings: 'cloud' }), /embeddings/);
});

test('a feature recipe is recorded when chosen, absent when not, and malformed names are refused', () => {
  const alloc = { uid: 1001, subid_start: 165536, n: 0 };
  assert.equal(buildTenant({ name: 'maple', owner: 'M', alloc }).deployment.recipe, undefined, 'default: nothing recorded');
  assert.equal(buildTenant({ name: 'maple', owner: 'M', alloc, recipe: 'hive-base+telegram' }).deployment.recipe, 'hive-base+telegram');
  assert.throws(() => buildTenant({ name: 'maple', owner: 'M', alloc, recipe: 'Bad Name' }), /recipe/);
});

test('channels are recorded as a de-duplicated list when chosen, absent when not, and malformed names are refused', () => {
  const alloc = { uid: 1001, subid_start: 165536, n: 0 };
  assert.equal(buildTenant({ name: 'maple', owner: 'M', alloc }).deployment.channels, undefined);
  assert.deepEqual(buildTenant({ name: 'maple', owner: 'M', alloc, channels: 'telegram, discord,telegram' }).deployment.channels, ['telegram', 'discord']);
  assert.deepEqual(buildTenant({ name: 'maple', owner: 'M', alloc, channels: [] }).deployment.channels, undefined);
  assert.throws(() => buildTenant({ name: 'maple', owner: 'M', alloc, channels: 'Tele gram' }), /channels/);
});

// ---- vault join (docs/joined-vault.md): a second full copy of an existing Hive root ----------------------------------------------------
const lumenLike = () => buildTenant({ name: 'lumen', owner: 'Lumen Owner', timezone: 'America/Chicago', alloc: { uid: 1001, subid_start: 165536, n: 0 } });

test('join: the joiner takes the root\'s owner id, folder id and layout, never creates the owner file, and is not the manager', () => {
  const root = lumenLike();
  const t = buildTenant({ name: 'hermes', timezone: 'America/Chicago', alloc: { uid: 1002, subid_start: 296608, n: 1 }, vault: 'join', join: joinFromTenant(root) });
  const d = t.deployment;
  assert.equal(d.owner.id, root.deployment.owner.id);
  assert.equal(d.owner.display_name, 'Lumen Owner');
  assert.equal(d.owner.create, undefined);                       // hive_root.yml: a joiner waits for owner.json to arrive by sync
  assert.equal(d.syncthing_folder_id, 'hive-lumen');              // one Syncthing folder across the peers
  assert.equal(d.vault_of, 'lumen');
  assert.deepEqual(d.vault_map, root.deployment.vault_map);
  assert.deepEqual(d.syncthing_vault_dirs, root.deployment.syncthing_vault_dirs);
  // its own copy, ports and account
  assert.equal(d.syncthing_root, '/home/hermes/Hive');
  assert.equal(d.vault_path, '/home/hermes/Hive/vault');
  assert.equal(d.syncthing_sync_port, 23401);
  assert.equal(t.stack.prefixrouter_port, 8788);
  // only the root's creator modifies shared data: the joiner's manager writes its own digests only, and stays paused
  assert.equal(d.vault_manager, false);
  assert.equal(d.manager, true);
  assert.equal(d.manager_scope, 'digests');
  assert.equal(d.manager_paused, true);
  assert.equal(d.digest, true); assert.equal(d.digest_by_prefix, true); assert.equal(d.digest_when_paused, true);
  // its own writers, so its transcripts and digests never share a file with the root's
  for (const g of d.transcript_groups) assert.match(g.writer, /^hive-hermes-/);
  // the creator side is unchanged
  assert.equal(root.deployment.vault_manager, true);
  assert.equal(root.deployment.manager_scope, undefined);
  assert.equal(root.deployment.syncthing_folder_id, undefined);
});

test('join: a root that set its own folder id is joined under that id', () => {
  const root = lumenLike(); root.deployment.syncthing_folder_id = 'hive-family';
  assert.equal(joinFromTenant(root).folderId, 'hive-family');
});

test('join: refused without a root, with a bad owner or folder id, from a tenant with no vault, or with join facts on another vault choice', () => {
  const alloc = { uid: 1002, subid_start: 296608, n: 1 };
  assert.throws(() => buildTenant({ name: 'hermes', owner: 'H', alloc, vault: 'join' }), /needs the root to join/);
  assert.throws(() => buildTenant({ name: 'hermes', owner: 'H', alloc, vault: 'join', join: { ownerId: 'own-xyz', folderId: 'hive-lumen' } }), /owner id/);
  assert.throws(() => buildTenant({ name: 'hermes', owner: 'H', alloc, vault: 'join', join: { ownerId: newOwnerId(), folderId: 'has space' } }), /folder id/);
  assert.throws(() => buildTenant({ name: 'hermes', owner: 'H', alloc, vault: 'new', join: { ownerId: newOwnerId(), folderId: 'x' } }), /only with vault join/);
  const novault = buildTenant({ name: 'stage', owner: 'S', alloc: { uid: 1003, subid_start: 362144, n: 2 }, vault: 'none' });
  assert.throws(() => joinFromTenant(novault), /has no vault to join/);
});

test('plan: joins a tenant declared on this host by name; refuses an unknown one and --join-* without --vault join', () => {
  const d = sandbox();
  try {
    const tdir = join(d, 'tenants.d'); mkdirSync(tdir);
    const root = plan(args(d, { name: 'lumen', owner: 'Lumen Owner' }));
    writeFileSync(join(tdir, 'lumen.json'), JSON.stringify(root));
    const t = plan(args(d, { name: 'hermes', owner: undefined, vault: 'join', joinTenant: 'lumen' }));
    assert.equal(t.deployment.owner.id, root.deployment.owner.id);
    assert.equal(t.deployment.owner.display_name, 'Lumen Owner');   // taken from the root when not given
    assert.equal(t.deployment.uid, 1002);
    assert.notEqual(t.deployment.syncthing_sync_port, root.deployment.syncthing_sync_port);
    assert.throws(() => plan(args(d, { name: 'hermes', vault: 'join', joinTenant: 'nobody' })), /no tenant called nobody/);
    assert.throws(() => plan(args(d, { name: 'hermes', joinTenant: 'lumen' })), /need --vault join/);
    // a root on another machine: owner id and folder id by hand, the owner's name required
    const id = newOwnerId();
    const r = plan(args(d, { name: 'hermes', vault: 'join', joinOwner: id, joinFolder: 'hive-lumen' }));
    assert.equal(r.deployment.owner.id, id);
    assert.equal(r.deployment.syncthing_folder_id, 'hive-lumen');
    assert.throws(() => plan(args(d, { name: 'hermes', owner: undefined, vault: 'join', joinOwner: id, joinFolder: 'hive-lumen' })), /owner:/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('CLI: vaults lists the joinable tenants; list marks a joiner', () => {
  const d = sandbox();
  try {
    const tdir = join(d, 'tenants.d'); mkdirSync(tdir);
    const run = (...a) => spawnSync(process.execPath, [tool, ...a, '--dir', tdir, '--passwd', join(d, 'passwd'), '--subuid', join(d, 'subuid')], { encoding: 'utf8' });
    const a = run('plan', '--name', 'lumen', '--owner', 'Lumen Owner', '--timezone', 'UTC');
    assert.equal(a.status, 0, a.stderr); writeFileSync(join(tdir, 'lumen.json'), a.stdout);
    const s = run('plan', '--name', 'stage', '--owner', 'S', '--timezone', 'UTC', '--vault', 'none');
    assert.equal(s.status, 0, s.stderr); writeFileSync(join(tdir, 'stage.json'), s.stdout);
    const b = run('plan', '--name', 'hermes', '--timezone', 'UTC', '--vault', 'join', '--join-tenant', 'lumen');
    assert.equal(b.status, 0, b.stderr); writeFileSync(join(tdir, 'hermes.json'), b.stdout);
    const v = run('vaults');
    assert.match(v.stdout, /^lumen\tLumen Owner$/m);
    assert.doesNotMatch(v.stdout, /^stage\t/m);
    assert.doesNotMatch(v.stdout, /^hermes\t/m);          // a joiner is not offered as a root
    assert.match(run('list').stdout, /^hermes\tLumen Owner\tuid 1003\tsync 23402\tjoins lumen$/m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
