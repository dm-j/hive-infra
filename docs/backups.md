# Backups (restic)

Status (2026-11-25): **built, dry-run clean, not applied.** Decided with the operator the same day; see `docs/decisions.md`.

## The idea

Every deployment that declares `restic: {}` in `host_vars` gets two independent backups of its own state:

| | Local | Remote |
|---|---|---|
| Where | `/var/backups/hive-restic/<deployment>` (a repository on this machine's disk) | the **tenant's own** restic repository: a restic REST server, sftp host, S3 or B2 bucket |
| Run by | **root**, system timer `hive-restic-local-<deployment>.timer`, 04:15 (host time, staggered up to 20 min) | **the tenant**, user timer `hive-restic-remote.timer`, 05:30 |
| Can the tenant alter or delete it? | **No.** Repository, password and status are root-only, so a mistake or a compromised agent cannot erase its own history | It is theirs: they hold the settings and the credentials |
| Configured by | Ansible (nothing to do) | The tenant, with `scripts/hive backup-remote <deployment>` (hidden prompts; the timer stays dormant until then) |
| Protects against | Mistakes, bad edits, a corrupted database, an agent that deletes files | Loss of the machine or its disk, theft, fire |
| Does **not** protect against | Loss of the machine or the disk | Whatever the remote server's own failures are |

**The local repository is not a disaster backup**: it is on the same disk as the data. A real second copy is the remote one, or the local
repository pointed at a second drive (`restic: {repo_dir: /mnt/backup/<deployment>}`; the unit then requires that mount to be present).

## What is backed up

Per deployment, paths relative to its home (`hive_restic_paths` in `group_vars`): `nanoclaw/data`, `nanoclaw/groups`, `nanoclaw/.env`,
`prefixrouter-data`, `prefixrouter-user`, `prefixrouter-user.json`, the Syncthing root (the vault) when the deployment has one, and anything in
`restic: {paths: [...]}`.

**SQLite databases are never copied live.** Before each run the tenant's own account makes a consistent copy of every `*.db` under
`nanoclaw/data` and `prefixrouter-data` with SQLite's `.backup` (the central database is in WAL mode, session databases are not), and the live
`*.db`, `*.db-wal`, `*.db-shm`, sockets and lock files are excluded. A restore uses the `*.snap` copies. If any database cannot be copied the run
still backs up everything else, then **reports failure**, so verify goes red instead of a quietly incomplete backup.

**Not in restic:** the inference stack's OneCLI database (it keeps its own encrypted `age` backups, `docs/host-services.md`), container images and
volumes (rebuilt by Ansible), and anything rebuilt from the pinned releases. Syncthing is not a backup: the vault is included here so that a deleted
or damaged file can be recovered.

## Schedule and retention

Daily. Kept: 14 daily, 8 weekly, 12 monthly, 3 yearly snapshots (`hive_restic_keep`, overridable per deployment with `restic: {keep: {...}}`).
Sundays the local run also **prunes** to that policy and runs `restic check` with a 5 % read sample of the data (so over about 20 weeks every pack
gets read). A failed check fails the run. The remote run prunes only if the tenant allowed it (an append-only server must say no).

## The password: the one thing you must do

Each local repository has a random password generated on this machine at first apply (`/etc/hive/restic/<deployment>.pass`, root-only). **A backup
nobody can open is no backup.** So:

1. In your own terminal: `scripts/hive backup-key <deployment>`. It refuses to print unless it is a terminal.
2. Put the password in your password manager (and a printed copy in a drawer).
3. `scripts/hive backup-key <deployment> --acknowledge`. Until you do, `scripts/hive verify` lists it as PENDING.

The remote repository has its own password, chosen by the tenant, stored in their account (`~/.config/hive-backup/`). They keep their own copy.

## The tenant's remote

`scripts/hive backup-remote <deployment>` asks for: the repository (`rest:https://host:8000/name`, `sftp:user@host:/path`, `s3:...`), its password (hidden),
whether the repository is new (it is created on the first run, only because you said so), whether this backup may prune there, and any backend
settings such as `RESTIC_REST_USERNAME` or `AWS_SECRET_ACCESS_KEY` (hidden). It writes `~/.config/hive-backup/remote.env` (0600, the tenant's
own), starts the first run, and from then on the timer keeps it fresh. Verify checks that a configured remote is fresh.

## A backup on demand (the concierge's `backup_now` tool)

A deployment with `restic: {adhoc: true}`, `nanoclaw_shims: {ceiling: [backup/now]}` and `shims: [backup/now]` on an agent lets that agent take a
backup right now. It is a **system shim** (`roles/hive_nanoclaw/files/system-shims/pool/backup/now_host`, copied into the tenant's pool only when
the ceiling names it, granted by the reconcile like any grant). The agent sees one tool, `backup_now`, with no arguments.

What happens: the shim creates one file in a request directory the tenant owns (`/var/lib/hive-restic-request/<tenant>/now`); a root path unit
sees it and runs `hive-restic-now`, which starts the tenant's local backup service, waits, and writes `result` (done, exit code, snapshot time)
for the shim to read; then, if the tenant has configured a remote, the shim starts the tenant's own `hive-restic-remote.service` and reports
that too. The reply to the agent is plain text, for example `Local backup: saved at 14:02 on 25 Nov.` and `Off-site backup: not set up`.

What the tenant (and so the agent) can and cannot do: it can ask for a backup, nothing more. It cannot choose paths, the repository or the
password, cannot read or delete the local repository, and cannot make root run anything but the fixed backup unit. The helper never follows
a link planted in the request directory (it renames a root-made file over the answer), and ignores the request file's contents entirely. A
second request less than a minute after a successful backup returns "already up to date" instead of running again.

Failure is always said aloud (`FAILED`, `could not be copied`, `no answer within N seconds`), and the concierge's instructions tell it to repeat
the tool's words and to offer an off-site setup request when none exists. A running agent container picks the new tool up when its group is
restarted (`ncl groups restart`).

## Checks

* `scripts/hive verify`: pinned binary, root-only password and repository, timer on, at least one snapshot, newest younger than 36 hours, last
  run ok, databases copied, last integrity check clean, a configured remote fresh, the password escrow nudge.
* `scripts/hive backup-status [deployment]`: the recorded status and the newest snapshots.
* `scripts/hive backup-restore-test <deployment>`: restores the newest local snapshot into a scratch directory and runs SQLite's
  `integrity_check` on every restored database. Do this once a quarter and after every restic upgrade.

## Restoring (by hand)

```
sudo env RESTIC_REPOSITORY=/var/backups/hive-restic/<d> RESTIC_PASSWORD_FILE=/etc/hive/restic/<d>.pass restic snapshots
sudo env ... restic restore latest --host <d> --target /var/tmp/restore            # everything
sudo env ... restic restore latest --host <d> --target /var/tmp/restore --include '*/groups/*'   # part of it
```
Stop the tenant's NanoClaw service first when putting databases back, and copy each `*.db.snap` to its original name (without `.snap`).
On a rebuilt machine with only the remote: install restic, `restic -r <remote> restore latest --target /var/tmp/restore` with the tenant's
remote settings, then copy files into place.

## Not done / limits

* **Not applied to any host yet.** Applying downloads restic (checksum-pinned), creates repositories and runs the first backup (`--tags restic`).
* Never tested against the real restic binary in this build (an attempt to run a downloaded binary in the scratch directory was refused by the
  sandbox). The scripts were tested against a stub `restic` and real SQLite; the first apply and `backup-restore-test` are the real proof.
* The checksum comes from the same GitHub release as the binary; it catches corruption and a swapped download, not a compromised release.
* A restore of the *whole machine* is the Ansible rebuild plus a restore of these files; that end-to-end drill has not been done.
