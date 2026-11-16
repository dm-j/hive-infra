# Operator to-do (things only you can do)

Written 16 November 2026. Tick off in order. Steps 1 and 2 need a computer (the
phone cannot easily tunnel to the OneCLI dashboard); step 0 needs a real browser.

## 0. Let the server push to the new `dm-j/hive-infra` repo (needs a browser, not the GitHub phone app)

The GitHub token the server already uses is limited to chosen repositories, so a push is refused
(`403 Write access to repository not granted`). **No new token is needed**; widen the existing one:

1. In a desktop or normal mobile browser (the Android app lacks these pages):
   GitHub, then **Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Open the token starting `github_pat_11AJUGCAY0...`.
3. **Repository access**: add `dm-j/hive-infra`. **Permissions**: **Contents = Read and write**. Save.
4. Tell Claude; it pushes `main` (`git push -u origin main`). The history was scanned: no secrets.

## 1. Give PrefixRouter its OneCLI credential (nanotest)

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
