# Putting this on a blank test server

Status (2026-11-25): **on `main`; never run on a blank machine.** The guided version for a newcomer is `docs/blank-to-agent.md` with `scripts/install-hive.sh`; this page is the manual, supervised version. What is untested is marked **(untested)**. Read this
once from top to bottom before you start: the order matters, and some steps are yours alone.

(2026-11-26) The test inventory now also declares daily restic backups with the concierge's on-demand `backup_now` tool, so a test machine ends with local
backups and a password to copy off (`scripts/hive backup-key testowner`, then `--acknowledge`; `docs/backups.md`). Its sources are fetched over HTTPS from the public
repositories (or with a read-only token): the deploy-key steps below apply only if you switch the sources back to SSH.

The aim: a Debian 13 machine that ends up with one tenant, the **concierge**, reachable by `ssh` or `chat` in a terminal. It builds exactly the
pinned releases the live host runs. It has no vault, no Syncthing, no persona and none of your private files. It does have daily local restic backups.

## What you need first

1. **A machine:** Debian 13 (the playbooks refuse anything else), a user account for you with `sudo`, and `ansible-core` plus `git` installed.
   (A fresh install of Debian 13 with "SSH server" and "standard system utilities" is enough.)
2. **Network:** outbound internet (GitHub, container registries, the Node and model downloads). No inbound ports. If you reach it from outside
   your home, use Tailscale on it as on the live host (`docs/owner-guide.md`).
3. **A provider key and a spend limit** for the inference the test tenant will use. Entered by you later, through the tenant's own dashboard.
4. **Your GitHub account** to add three read-only deploy keys (below).

## Steps

| # | Who | What |
|---|---|---|
| 1 | You | Log in to the test server as your own user. Clone `hive-infra` there (it is private: use `gh auth login` on that machine, or an HTTPS token you type once, **not** in a script). `git clone https://github.com/dm-j/hive-infra.git && cd hive-infra && git switch main` |
| 2 | You | Edit `inventories/test-server/host_vars/hive.yml`: set `hive_operator_users` to your Linux account name (the apply stops with "Unable to find" until you do). Check the timezone. Nothing else is required. |
| 3 | You | `export HIVE_INVENTORY=inventories/test-server/hosts.yml` (every `scripts/hive` command in this session then uses the test inventory). |
| 4 | Claude/you | `scripts/hive lint`, then `scripts/hive dryrun`. It must show `failures: 0`. On a blank machine a dry run skips steps for the accounts that do not exist yet; the real run does them. |
| 5 | You | **First apply:** `scripts/hive apply` (type `apply` when asked). It will **stop** with a "PENDING" message that lists **public** deploy keys. |
| 6 | You | For each listed repository on GitHub: **Settings, Deploy keys, Add deploy key**, paste the public key, leave **Allow write access UNCHECKED**, save. With the test inventory that is two repositories: `hive-nanoclaw` (the fork) and `PrefixRouter`, whose role prints its own key the same way. (`hive-vault-tools` joins the list only when a deployment declares a vault service; the console never.) |
| 7 | You | Apply again: `scripts/hive apply`. This builds the host, the account, rootless Docker, the tenant's OneCLI and PrefixRouter, and NanoClaw. The first start pulls images (minutes); if a pull stalls past the unit's timeout, apply again. |
| 8 | You | **The provider key** (a secret, so this is only ever typed by you): follow `docs/staging.md`, step 2 ("First apply"), with the account name `testowner` and the ports 10254 (dashboard): `ssh -L 10254:127.0.0.1:10254 <test-server>`, copy the personal API key from the overview page, run `scripts/hive prefixrouter-proxy testowner`, add the provider key in the dashboard with a spend limit at the provider. |
| 9 | Claude/you | `scripts/hive verify` must end `VERIFY: PASS`. Then `scripts/hive setup-status testowner`. |
| 10 | You | Talk to the concierge: `sudo -u testowner env XDG_RUNTIME_DIR=/run/user/1001 bash -c 'cd ~/nanoclaw && PATH=/opt/hive/node/current/bin:$PATH corepack pnpm run chat "hello"'` **(untested)**. To reach it by `ssh` instead, add a `chat` key under `ssh_keys` in the tenant's entry and apply. |
| 11 | You | `scripts/hive setup-status testowner --publish` so the concierge knows the state, then have the conversation. Read what it asks for with `scripts/hive requests testowner`. |

## What to look for (these are the things we have not seen on a blank machine)

* Step 4: a dry run that fails somewhere other than "account does not exist yet". Report the task name and the message.
* Step 5/6: the PENDING message lists each key once and says exactly what to do; a repository that cannot be read after you added its key.
* Step 7: image pulls and builds on a machine with different hardware or network; the `corepack`/`pnpm` build step.
* Step 9: any verify assertion that assumes something only the live host has (Syncthing, a vault, your account). If one does, the fix goes in
  the role, not on the test server.
* Step 10/11: the concierge group is created on the first apply once NanoClaw's CLI socket is up; `ncl groups config get` should show
  `cli_scope: disabled`.

## What is deliberately missing

No Syncthing and no vault (so no memory services or digests), no OneCLI age backups (declare a recipient key to enable them; restic backups are on), no chat channel, no persona
templates (the `hive/concierge` template ships with the system), no shims, no console. The nightly updater and the escalation channel are not built.

## Removing it

The playbooks never delete users. As the proof run was removed (`docs/setup-walkthrough.md`, 8b): stop the user services,
`loginctl disable-linger`, `loginctl terminate-user`, `userdel -r`. Or reinstall the machine, which is the point of a test server.

## Fixes made on the test server

The server's GitHub token is read-only on purpose, so a fix made there cannot be pushed from there. Collect it instead, on the server:

```
cd ~/hive-infra && bash scripts/export-local-changes.sh . ~/local-changes
```

It writes `uncommitted.patch` (edits and new files), `commits/*.patch` (local commits not upstream) and `STATUS.txt`, changes nothing in the checkout, and warns if the
patch looks like it holds a secret (read it first). Copy the folder to a development checkout, then `git am commits/*.patch` and `git apply --index uncommitted.patch`,
review, commit on a branch and push.
