# Setup walkthrough: adopting `hive` / `nanotest`

A start-to-finish account of how the first Hive host was brought under
Ansible control, written so you can follow along, repeat it on another
Debian 13 server, or check what was done. For reference details see
[procedures.md](procedures.md); for the state before and after see
[as-built.md](as-built.md).

**Terms.** *Host* = the server (`hive`). *Deployment account* = the
unprivileged Linux user an agent deployment lives in (`nanotest`). *Operator*
= the administrator account you run Ansible from (`david`). *Ansible* applies
a declared desired state (the inventory) and only changes what differs.

## 0. What this does and does not do

It prepares the machine and the deployment account: packages, the account,
rootless Docker, Syncthing with a login on its admin page, and a
Vault Manager marker file. It does **not** install or configure NanoClaw,
create Syncthing folders or peers, or touch credentials, vault contents or
source checkouts. Those are later stages (see the architecture documents).

It *adopts* what already exists. It never deletes or recreates users, Docker
state or data, and never restarts a running service.

## 1. Prerequisites

On the host, as the operator:

1. Debian 13 ("trixie"). The playbooks refuse to run on anything else.
2. `sudo apt install -y ansible-core` (2.19 on trixie).
3. The repository at `~/hive-infra`.
4. Optional: `sudo apt install -y ansible-lint`. `scripts/hive lint` then also
   runs it, using the project's `.ansible-lint` (skipped rules are explained there).
5. Python modules `bcrypt` and `yaml` (used by the password helper; present
   on this host).
6. **Sudo.** Either let `scripts/hive` ask for your sudo password in a real
   terminal, or, on a setup machine, grant temporary passwordless sudo:

   ```bash
   echo 'david ALL=(ALL) NOPASSWD:ALL' > /tmp/90-david-temp
   sudo visudo -cf /tmp/90-david-temp && \
     sudo install -m 0440 -o root -g root /tmp/90-david-temp /etc/sudoers.d/90-david-temp
   rm /tmp/90-david-temp
   ```

   `visudo -cf` validates the rule first so a typo cannot lock you out.
   **Remove it when setup is finished:**
   `sudo rm /etc/sudoers.d/90-david-temp`. `scripts/hive` detects passwordless
   sudo and skips its password prompt.

## 2. Describe the desired state

Edit only these files (no secrets in them):

* `inventories/hive/host_vars/hive.yml`: the deployments on this host (user,
  UID/GID, home, subordinate ID range, which services, vault path).
* `inventories/hive/group_vars/all.yml`: platform settings (sentinel location).

For an existing account, the values must match reality. The roles fail rather
than change an existing UID, GID, home or subordinate-ID range.

## 3. Look before changing (read-only)

```bash
cd ~/hive-infra
scripts/hive lint                                    # syntax check; no sudo
sudo bash scripts/inspect-host.sh nanotest > logs/inspect-nanotest.txt   # as-built snapshot
```

Compare the inspection to `docs/as-built.md`. The inspection redacts
secrets, and `logs/` is git-ignored.

## 4. Set the Syncthing admin password (once per deployment)

In a **real terminal** (not the Claude Code prompt; it needs to read a
password without echo):

```bash
cd ~/hive-infra && scripts/hive syncthing-password nanotest
```

Enter a password of at least 12 characters, twice. Only a bcrypt hash is
stored, in `~/hive-private/hive.yml` (file mode 0600, directory 0700,
outside this repository). Keep the password itself in your password manager.

This step does not change Syncthing. It only prepares the hash that the
apply step uses. Each deployment account has its own Syncthing instance and
its own password.

## 5. Dry run

```bash
scripts/hive dryrun
```

Nothing is changed. On the first adoption of `nanotest` the expected result
is exactly four changes:

1. Syncthing admin login set (user `nanotest` + password), live, no restart.
2. `/etc/hive` and `/etc/hive/deployments` created (root-owned).
3. `/etc/hive/deployments/nanotest` created.
4. The `vault-manager` sentinel file created.

Anything else listed as `changed` is drift between host and inventory; do not
apply until you understand it.

## 6. Apply and accept

```bash
scripts/hive accept
```

`accept` runs the first apply, then proves the result: a second apply makes
no changes, a dry run reports nothing pending, read-only verification passes,
and a before/after fingerprint shows users, subordinate IDs, Docker objects,
credentials, vault, source checkouts and service process IDs were untouched.
It ends with `RESULT: PASS` or `RESULT: FAIL`. To apply on its own:
`scripts/hive apply` (asks you to type `apply`).

**Run on this host, 15 November 2026:** `RESULT: PASS`, with A1 = 4 changes,
A2 = 0, A3 = 0, A4 pass, A5 pass. Afterwards an anonymous request to
`nanotest`'s Syncthing admin address returned HTTP 403, and rootless Docker
and Syncthing were both still running without a restart.

## 7. Confirm and tidy up

```bash
scripts/hive verify                    # any time: read-only PASS/FAIL
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8384/rest/system/status   # expect 403
ls -l /etc/hive/deployments/nanotest/  # vault-manager, root-owned 0644
```

Then remove temporary passwordless sudo (step 1.6) if you granted it.

## 8. Adding another deployment or host

* **Another user on the same host:** add an entry to `hive_deployments`
  with a new UID/GID and a **non-overlapping** subordinate ID range, set its
  Syncthing password (step 4), dry-run, apply. Each account gets its own
  rootless Docker and its own Syncthing, so nothing is shared.
* **A fresh host:** install Debian 13, repeat steps 1 to 7 with its own
  inventory entry. Pairing its Syncthing with another machine's (device IDs,
  shared folder) is **not yet automated**; it belongs to the Stage 1 vault
  work.

## 8b. Proof run: creating a deployment from nothing (`nanotest2`)

To prove the roles can *create* an account (not only adopt one), a throwaway
deployment `nanotest2` was added on 15 November 2026 (UID/GID 1002,
subordinate range 231072+65536, Syncthing admin port 8385, not a vault
manager). Its Syncthing password was generated randomly and only the hash
stored, which is the intended pattern for future deployments.

Results:

* Account, subordinate IDs, lingering and rootless Docker all came up from
  nothing. `docker run hello-world` worked as `nanotest2`.
* Syncthing started with factory defaults, then the role moved its admin page
  to the declared port and set the login. Anonymous requests: HTTP 403.
  `nanotest`'s Syncthing was untouched.
* `scripts/hive accept` passed for both deployments.

Fixed along the way (all in the roles): a dry run no longer fails for a
deployment whose account does not exist yet (user-level steps are skipped and
the real run performs them), and the Syncthing step waits for the new config
file instead of racing it.

**Follow-up (done):** a new Syncthing picks a random sync port, so each
deployment now declares a fixed `syncthing_sync_port` (nanotest: 23400, then
23401 and so on), set live through Syncthing's API with the admin settings.
Ports must be unique per host and between 1025 and 32767 (above that, Linux
hands ports to outgoing connections). The roles check this.

`nanotest2` was removed by hand afterwards (the playbooks never delete users):
stop its user services, `loginctl disable-linger`, `loginctl terminate-user`,
then `userdel -r`, and delete its inventory entry and its hash in
`~/hive-private/hive.yml`.

## 8c. Host services substrate (Node, `hive-host`, rootless Docker, loopback guard)

Added 15 November 2026: pinned Node.js, the `hive-host` service account with
its own rootless Docker, and the loopback guard (see `host-services.md`).
They apply with the normal `scripts/hive accept`; `scripts/hive verify` checks
them. Before the guard, any local account could reach `nanotest`'s Syncthing
admin port; afterwards only root, the operator and `nanotest` can (the
verification proves it with real connections as a blocked and an allowed user).

## 8d. Inference stacks (OneCLI and PrefixRouter, one per account)

Added 15 November 2026, reworked the same day once it was decided that users fund
their own inference: each deployment account gets its own OneCLI (v1.45.0) and
PrefixRouter, declared in `hive_inference_stacks`. PrefixRouter's code is installed
once, root-owned and pinned, from a private repository using a read-only deploy
key generated on the host. Apply order is enforced: the loopback guard rules for a
stack's ports are loaded before its OneCLI starts (the role checks the *loaded*
rules). The first start pulls the images (a few minutes; a stalled pull can exceed
the unit's start timeout, in which case re-run the apply). Afterwards, as the
user: open the account's dashboard through an SSH tunnel, create a `prefixrouter`
agent and enter their own provider keys, then run
`scripts/hive prefixrouter-proxy <account>`. Back up
`~<account>/.onecli/.env` (it holds the encryption key). See `host-services.md`.

## 9. Troubleshooting

| Symptom | Meaning / action |
|---|---|
| `sudo: a password is required` | Passwordless sudo not active; run `scripts/hive` in a real terminal, or see step 1.6. |
| Run stops with "Refusing to modify an existing identity" | The inventory differs from the real account. Fix the inventory; never the account. |
| "no valid password hash" | Step 4 not done, or `~/hive-private/hive.yml` has wrong permissions. |
| `accept` A5 fails | Something was removed, re-owned or restarted. Read `logs/<stamp>-snapshot.diff`. A commit or container started *during* the test also shows; re-run when quiet. |
| Logs | `logs/` (git-ignored). Each run writes `<stamp>-<name>.log`; acceptance writes `<stamp>-acceptance.txt`. |

## 10. Known open items

* `hive-infra` has no Git commits yet.
* `~nanotest/nanoclaw-memory-handoff-v0.3-qmd-remote-mailbox/` is owned by
  `david` (0700); see as-built Finding 2.
* The Syncthing vault folder and `.stignore` are managed (see host-services.md); peer pairing is not.
* Tenant containerd (`containerd.service`) still runs unused (Finding 3).
