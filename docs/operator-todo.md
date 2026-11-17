# Operator to-do (things only you can do)

Written 16 November 2026. Tick off in order. Steps 1 (done) and 2 need a computer (the
phone cannot easily tunnel to the OneCLI dashboard).

## 1. Give PrefixRouter its OneCLI credential (nanotest) — DONE 2026-11-16

Completed and proven: one request through `role/cheap-worker` returned HTTP 200 and the
gateway log showed agent `PrefixRouter` accepted for ollama.com. Steps kept for re-running
(for example after rotating the agent token).

1. On your computer: `ssh -L 10254:127.0.0.1:10254 hive`, then open http://127.0.0.1:10254.
2. Overview page: copy the **personal API key**. (Not an agent token; the dashboard
   never shows those.)
3. In the same SSH session: `cd ~/hive-infra && scripts/hive prefixrouter-proxy nanotest`
   and paste the key at the hidden prompt (nothing appears; press Enter).
   Expect: agent `prefixrouter` "already existed", env file and CA written, PrefixRouter restarted.
4. Tell Claude. It will check the gateway log and, **only with your go-ahead** (it spends your
   Ollama key), send one small test request through `role/cheap-worker`.

Already done for you: the `PrefixRouter` agent (selective grants), the Ollama secret
(header `Authorization: Bearer`, host `ollama.com`) and its grant to that agent.

## 2. Switch on OneCLI backups (before any real secret goes into OneCLI)

Switched on 2026-11-16 (public key in `group_vars/all.yml`, first backup made, verify passes).
First real restore done 2026-11-16 by the operator on their own computer: both files decrypted with the private key, contents looked right.

1. On a computer: `sudo apt install age` (or `brew install age`), then
   `age-keygen -o hive-backup-key.txt`. It prints `Public key: age1...`.
2. Keep `hive-backup-key.txt` somewhere safe and **off the server** (password manager, USB).
   Losing it makes every backup unreadable; leaking it exposes every backup.
3. Put only the `age1...` public key in `~/hive-infra/inventories/hive/group_vars/all.yml`:
   `hive_backup_age_recipients: ["age1..."]`. Then `scripts/hive dryrun` and `scripts/hive apply`.
4. Prove you can restore: copy one file from `/var/backups/hive/nanotest/` (needs sudo) to your
   computer and run `age -d -i hive-backup-key.txt <file> | head`. Details: `docs/host-services.md`,
   "OneCLI backups".

## 3. When setup is finished

* Remove the temporary passwordless sudo: `sudo rm /etc/sudoers.d/90-david-temp`.

## Decisions waiting for you (not urgent)

* Record "separate OneCLI agent identities are the default, not a requirement" in `docs/decisions.md`? (Claude asked; unanswered.)
* Where to copy encrypted backups off this machine.

## Done

* 16 November 2026: GitHub token widened; `hive-infra` pushed to the private repo `dm-j/hive-infra` (`origin/main`).
