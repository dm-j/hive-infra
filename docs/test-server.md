# Putting this on a blank test server

Status (2026-11-25): **on `main`; never run on a blank machine.** The guided version for a newcomer is `docs/blank-to-agent.md` with `scripts/install-hive.sh`; this page is the manual, supervised version. What is untested is marked **(untested)**. Read this
once from top to bottom before you start: the order matters, and some steps are yours alone.

(2026-12-02) **The test inventory declares the host only. Tenants are created on the running host:** `scripts/hive tenant add` writes one declaration file per
tenant into `/etc/hive/tenants.d/` (`hosts.yml` sets `hive_tenants_dir`; `vars_plugins/hive_tenants.py` feeds `hive_deployments` and `hive_inference_stacks` from those
files), then builds it. A tenant gets its own account and Docker, its inference stack, NanoClaw with the **concierge**, daily local restic backups with the concierge's
`backup_now` tool (a password to copy off: `scripts/hive backup-key NAME`, then `--acknowledge`; `docs/backups.md`), and its **Hive folder**: the Syncthing folder holding
`vault/`, `agents/` and `.hive/`, with search, the briefing service and transcript recording on and the vault manager paused. Sources are fetched over HTTPS from the public
repositories (or with a read-only token): the deploy-key steps below apply only if you switch the sources back to SSH.

The aim: a Debian 13 machine that ends up with a tenant, the **concierge**, reachable by `ssh` or `chat` in a terminal. It builds exactly the
pinned releases the live host runs. It has no persona and none of your private files, and nothing is paired with any device until you do it.

## What you need first

1. **A machine:** Debian 13 (the playbooks refuse anything else), a user account for you with `sudo`, and `ansible-core` plus `git` installed.
   (A fresh install of Debian 13 with "SSH server" and "standard system utilities" is enough.)
2. **Network:** outbound internet (GitHub, container registries, the Node and model downloads). No inbound ports. If you reach it from outside
   your home, use Tailscale on it as on the live host (`docs/owner-guide.md`).
3. **A provider key and a spend limit** for the inference the test tenant will use. Entered by you later, through the tenant's own dashboard.
4. **Your GitHub account** to add read-only deploy keys (below): `hive-nanoclaw`, `hive-vault-tools` and `PrefixRouter`.

## Steps

| # | Who | What |
|---|---|---|
| 1 | You | Log in to the test server as your own user. Clone `hive-infra` there (it is private: use `gh auth login` on that machine, or an HTTPS token you type once, **not** in a script). `git clone https://github.com/dm-j/hive-infra.git && cd hive-infra && git switch main` |
| 2 | You | Edit `inventories/test-server/host_vars/hive.yml`: set `hive_operator_users` to your Linux account name (the apply stops with "Unable to find" until you do). Nothing else is required: no tenant is declared there. |
| 3 | You | `export HIVE_INVENTORY=inventories/test-server/hosts.yml` (every `scripts/hive` command in this session then uses the test inventory). |
| 4 | Claude/you | `scripts/hive lint`, then `scripts/hive dryrun`. It must show `failures: 0` (the host only: there is no tenant yet). On a blank machine a dry run skips steps for the accounts that do not exist yet; the real run does them. |
| 5 | You | **First apply:** `scripts/hive apply` (type `apply` when asked). It will **stop** with a "PENDING" message that lists **public** deploy keys. |
| 6 | You | For each listed repository on GitHub: **Settings, Deploy keys, Add deploy key**, paste the public key, leave **Allow write access UNCHECKED**, save. With the test inventory that is `PrefixRouter` for the host build, and `hive-nanoclaw` (the fork) and `hive-vault-tools` once a tenant exists (every tenant has the vault services). The console never. |
| 7 | You | Apply again: `scripts/hive apply`. This builds the host: packages, Node, the platform account `hive-host` with its rootless Docker, the loopback guard. `scripts/hive verify` must end `VERIFY: PASS` with no tenant. |
| 8 | You | **Create the tenant:** `scripts/hive tenant add`. Name, owner, then the Syncthing admin password (hidden); it writes `/etc/hive/tenants.d/NAME.json`, shows a dry run, and builds when you type `apply`. This builds the account, rootless Docker, the tenant's OneCLI and PrefixRouter, NanoClaw, Syncthing with its Hive folder, and the vault services. The first start pulls images (minutes); if a pull stalls past the unit's timeout, apply again. |
| 9 | You | **The provider key** (a secret, so this is only ever typed by you): `tenant add` offers it (or `bash scripts/install-hive.sh onboard NAME`). Follow `docs/staging.md`, step 2 ("First apply"), with the tenant's name and its dashboard port (10254 for the first tenant, then 10264, 10274, ...): `ssh -L 10254:127.0.0.1:10254 <test-server>`, copy the personal API key from the overview page, run `scripts/hive prefixrouter-proxy NAME`, add the provider key in the dashboard with a spend limit at the provider. |
| 10 | Claude/you | `scripts/hive verify` must end `VERIFY: PASS`. Then `scripts/hive setup-status NAME`. |
| 11 | You | Talk to the concierge: `bash scripts/install-hive.sh chat NAME` **(untested)**. To reach it by `ssh` instead, add a `chat` key under `ssh_keys` in the tenant's file (`/etc/hive/tenants.d/NAME.json`) and apply. |
| 12 | You | `scripts/hive setup-status NAME --publish` so the concierge knows the state, then have the conversation. Read what it asks for with `scripts/hive requests NAME`. |
| 13 | You | **Pair the Hive folder** with your own device when you want the memory on it: `docs/blank-to-agent.md`, Part 3, step 8 (`scripts/hive vault-peer NAME add DEVICE-ID`). Until then nothing leaves the machine. |

## What to look for (these are the things we have not seen on a blank machine)

* Step 4: a dry run that fails somewhere other than "account does not exist yet". Report the task name and the message.
* Step 5/6: the PENDING message lists each key once and says exactly what to do; a repository that cannot be read after you added its key.
* Step 7: image pulls and builds on a machine with different hardware or network; the `corepack`/`pnpm` build step.
* Step 7: **verify and the roles on a host with no tenant** (empty `hive_deployments` and `hive_inference_stacks`): never run, only read. Any task that assumes a
  tenant exists is a bug; the fix goes in the role.
* Step 8: that the `hive_tenants` vars plugin loads (`ansible-inventory --host hive` must show the tenant under `hive_deployments`); the pre-task "Every inference stack
  belongs to a declared tenant" stops the run if it did not. And the first Syncthing start: config generated, admin password applied, folder `hive-NAME` created.
* Step 10: any verify assertion that assumes something only the live host has (your account, the private personas). If one does, the fix goes in
  the role, not on the test server.
* Step 11/12: the concierge group is created on the first apply once NanoClaw's CLI socket is up; `ncl groups config get` should show
  `cli_scope: disabled`.

## What is deliberately missing

No paired device (the Hive folder exists and is empty until you pair one), the vault manager paused (so no compiled memory, facts or digests), no OneCLI age backups (declare a recipient key to enable them; restic backups are on), no chat channel, no persona
templates (the `hive/concierge` template ships with the system), no private shims, no console. The nightly updater and the escalation channel are not built.

## Removing it

The playbooks never delete users. As the proof run was removed (`docs/setup-walkthrough.md`, 8b): stop the user services,
`loginctl disable-linger`, `loginctl terminate-user`, `userdel -r`. Or reinstall the machine, which is the point of a test server.

## The first run on a blank machine (2026-12-17 to 19): what it found

Debian 13 installed by hand (Wi-Fi, ssh, no GUI), the stick (`scripts/usb/hive-bootstrap.sh`, a public key, a card) used for the first look, then `install-hive.sh` driven over ssh, tenant `lumen`. Every item below was a defect in our scripts or roles that only a blank machine shows (the old machine already had the thing). All are fixed on `main`.

| What happened | Cause | Fix |
|---|---|---|
| The installer ended silently after "updating ..." | The heartbeat is killed with `kill`, and `wait` returned 143 under `set -e` | `|| true` on both; a test under `set -e` |
| `sudo -v` waited for a password with passwordless sudo on | `sudo -v` is not covered by a NOPASSWD rule when a normal sudo-group rule also matches | `sudo -n true` first, in four scripts |
| Dry run: "No package matching 'docker-ce'" | A first dry run cannot see packages whose apt source is only described | Skip the install in a dry run until Docker exists |
| Verify: the system Docker socket exists | The package starts the daemon once; stopping leaves the socket file | The role removes it once the daemon is stopped |
| Verify: "expected ports []" | A host with no tenant has no guarded ports | The check requires ports only when tenants are declared |
| Dry run for a new tenant: vault directory missing, "unknown user lumen" | Dry-run probes ran before the account and the Syncthing role existed | Vault services skip a tenant in a dry run until its account exists; the directory assertion is real-apply only |
| Apply: `from_json` of None | An empty answer from NanoClaw (not running yet) passed `default('{}')`, which replaces undefined only | `default('{}', true)` |
| Apply: "network router_down not found" | PrefixRouter cannot run before the model key, so the network does not exist yet | PENDING, not a failure; the installer starts the services after the key step |
| Apply: backup unit status 226 | The request directory was created after the first backup ran | Created before the service |
| Inference check: "Cannot find module" | The tenant cannot read the operator's home (mode 700) | (superseded by the next row) |
| Inference check: ECONNREFUSED 127.0.0.1:8787 | The router publishes no host port (decisions 2026-11-17); the check still used the host | The probe runs inside the router's container |

**Lessons.** (1) A dry run on a blank machine must not assume anything an earlier task in the same run is about to create; write such checks as "skip in a dry run until it exists". (2) Probes that run as the tenant need the tenant to exist and to be able to read what it is given: never point it at a file under the operator's home. (3) Anything "pending until the operator acts" (the model key) must be a PENDING line, not a failure. (4) Wiping and reinstalling is cheap; do it after every change to the installer or the roles (operator, 2026-12-19: "run face first into every pothole").

**Done on the real machine:** host built, `VERIFY: PASS`, Tailscale joined, tenant `lumen` built, model answered a real request through PrefixRouter and OneCLI. Not yet done: the chat with the concierge, the backup password, Telegram, the Lumen agent, the Syncthing folder.

## Fixes made on the test server

The server's GitHub token is read-only on purpose, so a fix made there cannot be pushed from there. Collect it instead, on the server:

```
cd ~/hive-infra && bash scripts/export-local-changes.sh . ~/local-changes
```

It writes `uncommitted.patch` (edits and new files), `commits/*.patch` (local commits not upstream) and `STATUS.txt`, changes nothing in the checkout, and warns if the
patch looks like it holds a secret (read it first). Copy the folder to a development checkout, then `git am commits/*.patch` and `git apply --index uncommitted.patch`,
review, commit on a branch and push.

### 2026-12-20, second blank install: the stale Docker socket came back
The fix of 2026-12-19 looked at the Docker unit before the install, so on a first apply (package not yet there) it was skipped, and the package's one start of the system daemon left `/run/docker.sock` behind: verify failed "No rootful Docker daemon socket". Fixed by looking again after the install (`Is the Docker unit there now?`). Lesson: a check that gates a cleanup must be taken after the thing it cleans up after. Also learnt: the installer now prints the failing task result on screen (`FAILED: fatal: ...`), and the bootstrap leaves no ssh key for a remote helper when there is no stick (see my-todo).

### 2026-12-20: the concierge could not file a request (first real use)
Asked to create an agent, the concierge on `lumen` said honestly that it could not write the request file ("CLI access is disabled"): it has no file tool by design (`docs/concierge-shims.md`, 2026-12-13). No `requests/` folder existed. Worked round it by hand: the operator turned its write-up into a request file and ran `scripts/hive agent add lumen --request FILE`. Fixed in the repo by the `operator/request` shim (tool `operator_request`) and instructions that say to use it and never to claim a filing the tool did not confirm. Lesson: a tenant whose concierge cannot reach the operator is silent; the install should prove the request path (a test request filed and read) before the owner needs it.

### 2026-12-20: the spare's tailnet name (CORRECTED the same day: it is `hive`, not `hive-2`)
After the reinstall the spare first showed as `hive-2` because an older `hive` entry still existed in the tailnet. Once that entry was gone the spare is `hive.tail1527b2.ts.net` (address `100.75.32.69`); `tailscale serve status` still printed the old `hive-2` name. I wrongly told the operator that `hive` was the live host and that the spare was `hive-2`; `ssh`/`nslookup` showed `hive-2` does not resolve. Lesson: read the name from `tailscale status --json` (`Self.DNSName`) on the machine itself, never from `serve status` or from an earlier note; every wipe and re-join can change the name and the address.
