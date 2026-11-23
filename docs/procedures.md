# Procedures

Run everything from a normal terminal on `hive`, as `david`, from the repo root.

Commands that need root ask for your sudo password **once per invocation**.
The password is held in a 0600 file in your private `/run/user/<uid>`
(tmpfs) and removed when the command exits. Claude Code's `!` prompt can't
type that password because it has no terminal.

If passwordless sudo is active (a temporary setup-time grant), `scripts/hive`
detects it with `sudo -n` and skips the prompt and the password file, so it
can run from Claude Code. See [setup-walkthrough.md](setup-walkthrough.md)
step 1 for granting and removing it.

Logs, snapshots and summaries are written to `logs/`, which is git-ignored.

## 0. Prerequisites (one-time)

```bash
sudo apt install -y ansible-core      # 2.19 on trixie; no extra collections needed
scripts/hive lint                     # syntax check, no sudo
```

## 0b. Syncthing admin password (one-time per deployment, no sudo)

The Syncthing admin GUI/API of every deployment requires a login. Choose a
password, keep it in your password manager, and store its hash:

```bash
scripts/hive syncthing-password nanotest
```

This asks for the password twice (12-72 bytes). It writes **only a bcrypt
hash** to `~/hive-private/hive.yml` (mode 0600, directory 0700, outside this
repo), under `hive_private.nanotest.syncthing_gui_password_hash`. The
plaintext never goes to disk, argv, the environment or Ansible. Run the
command again to rotate the password, then apply.

`scripts/hive` loads that file automatically, and refuses it if its
permissions are looser. If you encrypt it with `ansible-vault encrypt`,
every run also asks for the vault password. Use `HIVE_PRIVATE_VARS=<path>`
to keep it somewhere else.

To log in to the GUI from your desktop, forward the loopback port over SSH
(e.g. `ssh -L 8384:127.0.0.1:8384 hive`) and open http://127.0.0.1:8384.

## 1. Dry run (no changes)

```bash
scripts/hive dryrun                   # ansible-playbook playbooks/site.yml --check --diff
scripts/hive dryrun --tags docker     # limit to one area: base, account, docker, syncthing, sentinel
```

Read the diff. On the **first** adoption of `nanotest`, the only expected
changes are the Syncthing admin authentication and the management sentinel:

```
changed: nanotest | converge admin GUI settings (live, no restart)
   msg: would change password, user (listener 127.0.0.1:8384)
changed: Sentinel root directories      (/etc/hive, /etc/hive/deployments)
changed: nanotest | sentinel directory  (/etc/hive/deployments/nanotest)
changed: nanotest | Vault Manager sentinel present   (+ file content diff)
Dry run: would change 4 task(s); failures: 0.
```

Anything else that shows as `changed` is drift between the host and the
inventory. Don't apply until you understand it. Fix the inventory if the
host is right, or apply if the inventory is right.

The safety guards stop the run, without changing anything, if:

* an existing account's UID, GID or home differs from the inventory;
* an existing subuid/subgid range differs from the inventory, or ranges overlap;
* the sentinel would land inside the home, the vault or any Syncthing folder;
* a deployment user is in the rootful `docker` group;
* a Syncthing admin listener is not loopback TCP or a private socket path,
  two deployments share one, or no valid password hash was provided.

## 2. Apply

```bash
scripts/hive apply                    # asks you to type 'apply'; HIVE_YES=1 skips the prompt
```

Apply never deletes or recreates users, Docker state, credentials, vault
contents or source checkouts. It never restarts a running user service.

If the rootless Docker unit file had to change, apply prints a "restart
deliberately NOT performed" message. Restart at a convenient time:
`manage nanotest`, then `systemctl --user restart docker`.

## 3. Verify (read-only)

```bash
scripts/hive verify
```

`playbooks/verify.yml` runs in check mode and asserts the following.

* **Host**
  * Required packages are installed.
  * System `docker.service` and `docker.socket` are disabled and
    `/run/docker.sock` is absent.
  * Sleep targets are masked and unattended-upgrades is enabled.
  * `manage`, the Docker apt source and key, and `90-hive-updates` match
    the repo byte for byte.
* **Account, per deployment**
  * UID, GID, home and shell match the inventory.
  * There is exactly one subuid and one subgid line, with the declared range.
  * The password is locked.
  * The user is in the declared groups and not in `docker`.
  * Linger is on and the user manager is active.
* **Paths**
  * The home and persistent paths have the declared owner and mode.
  * Source checkouts, `~/.local/share/docker` and the Syncthing state
    directory exist and are owned by the deployment.
* **Rootless Docker**
  * The user unit is enabled and active.
  * `docker info` reports the `rootless` security option and the data root
    under the home.
  * The unit file matches the repo.
* **Syncthing**
  * The user unit is enabled and active.
  * The `syncthing@` system instance is disabled.
  * The admin GUI address and user match the inventory, a password is set,
    and insecureAdminAccess/insecureSkipHostcheck are off.
  * The live password hash matches the private vars.
  * An anonymous local client (with a CSRF token) is refused by the REST API.
  * For a socket address, the socket is owned by the deployment and has no
    group/other permission bits.
* **Sentinel**
  * It is present exactly when `vault_manager: true`, with `root:root 0644`.
  * The deployment user can read it but can't write the file or its directory.
  * It is outside the home, the vault and every Syncthing folder.

The result line is `VERIFY: PASS` or `VERIFY: FAIL`. Any `failed` means a
deviation; any `changed` means drift or a bug.

## 4. Acceptance test (idempotence and protected state)

```bash
scripts/hive accept
```

| Step | Asserts |
|---|---|
| A0 | Both playbooks parse |
| — | Snapshot protected state (before) |
| A1 | First apply converges with `failed=0`. Reported, not judged: 4 changes on the very first adoption (Syncthing admin auth + sentinel), otherwise 0 |
| A2 | **Second apply reports `changed=0`** |
| A3 | **Dry run (`--check`) reports `changed=0`** |
| A4 | Verification passes with `changed=0`, `failed=0` |
| A5 | **Protected-state snapshot is identical before and after** |

`scripts/snapshot-protected.sh` fingerprints the following, using inode,
type, owner and mode only (no contents, no secrets):

* passwd/group entries, groups, subuid/subgid and password status;
* the linger flag;
* the home, vault, `Sync`, Docker data directories, Syncthing keys,
  SSH key, the Docker unit and the source checkouts (plus the checkout HEAD);
* Syncthing `config.xml` and the Claude credential/state files by type,
  owner and mode only, because their applications replace them by atomic
  rename;
* the MainPIDs of `user@1001`, rootless dockerd and Syncthing, which prove
  nothing was restarted;
* IDs of Docker images, containers, volumes and networks.

A5 is a deletion or recreation test, not a content test. A difference means
something was removed, recreated, re-owned or restarted. One known source of
false alarms: activity inside the deployment during the test, such as a
commit to `~/hive-nanoclaw` or a container being created by NanoClaw. Re-run
during a quiet period if that happens.

The summary goes to the terminal and to `logs/<stamp>-acceptance.txt`, and
ends with `RESULT: PASS` or `RESULT: FAIL`.

## 5. Re-inspect

```bash
scripts/hive inspect                  # read-only; writes logs/<stamp>-inspect-<user>.txt
scripts/hive snapshot                 # print the protected-state fingerprint
```

Use `inspect` after manual changes, and update `docs/as-built.md` or the
inventory to match.

## 6. Optional host features (dormant until declared)

Each is a role that does nothing until the host or deployment declares it, and each has a `verify` section that asserts the declared state.
Always dry-run first (`scripts/hive dryrun --tags <tag>`), then apply with the operator's go-ahead for that change.

### 6a. Per-deployment scratch space (role `hive_scratch`, tag `scratch`)
A loop-mounted ext4 image gives all of a deployment's agents ONE hard size cap for their scratch (design: `docs/portable-agents.md`).
1. In `inventories/hive/host_vars/hive.yml`, under the deployment: `scratch: {quota_gb: 10}` (1 to 500).
2. `scripts/hive dryrun --tags scratch`. It shows the image, the mount unit and the directory. Nothing is created in a dry run.
3. `scripts/hive apply --tags scratch`. It creates `/var/lib/hive/scratch/<name>.img` (sparse, 0600 root), formats it (the tenant owns the
   root of the filesystem), installs `/etc/systemd/system/<home-escaped>.mount` and mounts it at `~<name>/scratch` (nosuid, nodev, 0700).
4. `scripts/hive verify`: image, size, mount options, ownership. It also prints a warning when the mount is 80% full.
* Raising the cap: raise `quota_gb` and apply (the role grows the image, refreshes the loop device and runs resize2fs). Lowering is
  refused on purpose (an operator decision: check usage first and resize by hand).
* The role never deletes an image. Removing the declaration leaves the unit and image in place.
* Per-agent directories (`<mount>/<agent>/var-tmp`) are created by NanoClaw when it spawns an agent (a later fork release), not here.

### 6b. Claude Code on the host (role `hive_claude_code`, tag `claude-code`)
So a freshly built server can run Claude Code for management. Pinned like everything else: an exact npm version AND the registry integrity
of that package, both in `group_vars/all.yml`; the role checks the integrity against the install's lockfile.
1. `hive_claude_code_enabled: true` in `host_vars/hive.yml`.
2. `scripts/hive dryrun --tags claude-code`, then apply. It installs root-owned under `/opt/hive/claude-code/<version>` with the pinned Node
   and links `/usr/local/bin/claude`. A user's own installer-managed copy in `~/.local/bin` is untouched.
* Upgrading: `npm view @anthropic-ai/claude-code@<version> dist.integrity` (with the pinned Node on PATH), update both pins, dry-run, apply.
  Old versions stay on disk until removed by hand.

### 6c. sqlite3 on the host
`sqlite3` (and `e2fsprogs`) are in `hive_base_packages` and so on every host. Read a database without changing it:
`sudo sqlite3 -readonly /home/<name>/nanoclaw/data/v2.db '.tables'`. Do not write to NanoClaw's databases by hand.


### 6d. The Hive root: one Syncthing folder (`syncthing_root`), and migrating an existing vault into it

Declared per deployment: `syncthing_root: /home/<tenant>/Hive` and `vault_path: <syncthing_root>/vault` (asserted). The root is ONE Syncthing folder (id
`hive-<tenant>`, label `Hive (<tenant>)`) with three siblings: `vault/` (trusted memory; the only part the vault containers mount), `agents/` (never
indexed) and `.hive/` (fleet control). The managed `.stignore` is at the root (`roles/hive_syncthing/files/hive.stignore`: database, dependency, cache and
temporary files never sync; Obsidian workspace files under `vault/.obsidian`); your own patterns go in `<root>/.stignore-user`. The folder is `ignorePerms`
(no exec bits travel). `verify` asserts the folder, the three directories, the ignore file, that `vault/` holds no `.stignore*` or `.stfolder`, and that the
search, seeker and manager containers mount exactly `vault_path` at `/vault`.

**Migrating a live vault (done once per deployment, in a window you choose; the manager must stay paused).** qmd needs no re-embedding: its collection is
`/vault` inside the container and the relative paths and contents do not change; afterwards `qmd update` must report nothing new, changed or removed.
1. `scripts/hive verify` passes. On the desktop, pause the old `Vault (<tenant>)` folder in Syncthing.
2. Stop the vault stack (the sidecar catches up from the sessions when it restarts): as the tenant, `systemctl --user stop vault-services`.
3. As the tenant: `mkdir -m 0775 ~/Hive && mv ~/vault ~/Hive/vault`, then move the owner's patterns and drop the old markers so they do not sync as notes:
   `mv ~/Hive/vault/.stignore-user ~/Hive/.stignore-user; rm -f ~/Hive/vault/.stignore; rmdir ~/Hive/vault/.stfolder`.
4. The declaration (`syncthing_root`, `vault_path`, `persistent_paths`) is already in the inventory together with `syncthing_legacy_vault_path`, a guard: while the old location is populated
   and the new `vault/` is empty, the Syncthing role refuses to run, and the vault-services role refuses to start on a missing vault directory (so no apply, full or tagged, can point the
   containers at an empty directory). `scripts/hive verify` is red until the move is done. After step 3, `scripts/hive dryrun`, then `HIVE_YES=1 scripts/hive apply`: it creates `agents/` and
   `.hive/`, writes the root `.stignore`, adds the new folder to Syncthing, and starts the vault stack on the new mount.
5. Remove the OLD folder entry from the server's Syncthing (GUI over the tunnel; this removes the entry only, never files), then pair the desktop with the new
   folder: `scripts/hive vault-peer <tenant> add <device-id> windows-dev`.
6. On the desktop: move the existing vault directory to `<Hive>/vault` (so Obsidian opens that), create `<Hive>/.stignore` containing `/agents` and `/.hive` BEFORE
   accepting the folder (the file is per device and not synced), accept `hive-<tenant>` at `<Hive>`, keep Receive Only if that is how it ran, and remove the old
   folder entry without deleting files. Syncthing matches the identical blocks, so almost nothing is transferred.
7. The same apply writes `<root>/.hive/owner.json` once (the deployment declaring `owner.create: true`; its random `owner.id` is the wrong-root guard) and this host-tenant's `<root>/.hive/hosts/<host>-<tenant>.json`
   (an owner-salted hash of the machine id). A rebuilt machine has a new id: declare `owner.host_reregister: true` for one apply. A joining deployment declares the same `owner.id`, leaves out `create`, and waits for Syncthing to deliver `owner.json`.
   Delete `syncthing_legacy_vault_path` from the declaration (commit). `scripts/hive verify`; ask Lumen something that needs a briefing; check the search logs show a cycle with 0 new, changed and removed documents.

**When the desktop copy is disposable** (the case for nanotest: it is a replaceable copy of a part of Lumen's data), the server side (steps 2 to 5 and 7) can be done without the desktop, and the desktop can be
re-seeded afterwards instead of moved: delete the old vault folder on the desktop, accept `hive-<tenant>` at a new `<Hive>` directory (with the `/agents` and `/.hive` ignore lines in `<Hive>/.stignore` first), and let it download
the vault (about 57 MB for nanotest).

Rollback (before step 5): stop the stack, `mv ~/Hive/vault ~/vault`, restore the old declaration and apply.
