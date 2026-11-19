# Operator to-do (things only you can do)

Written 16 November 2026; items 4 to 6 added 18 November 2026. Tick off in order. Steps 1 (done) and 2 need a computer (the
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

## 4. Vault sync test (Syncthing) — waiting on you

The vault services are deployed on nanotest (search, seeker, and the manager PAUSED). Nothing writes to the real vault yet.

1. On your Windows PC, add a Syncthing folder with a throwaway copy of Lumen's vault: folder ID `vault-nanotest`, type
   Send & Receive, and pair the two devices (`scripts/hive vault-peer nanotest add <device-id> [name]` on the server).
2. Wait for **Up to Date** on both sides, then tell Claude. It will look at what arrived (counts and structure only) and
   at `00-Inbox/`, before anything else happens.
3. Only after that, decide whether to switch the manager on: set `manager_paused: false` for nanotest, dry-run, apply, verify.
   Until then it stays paused and touches nothing. (Pause again any time with `manager_paused: true` and an apply.)
4. Open Obsidian on the Windows PC and see what the manager produces (Knowledge/, Registry/Questions/, Originals/).

## 5. PrefixRouter cache settings (dormant until you add them) — your evening task

The router can now be asked about a request you PLAN to send (`POST /cache-status` with `plan`) and answers ok or cut
(release `hive-v0.6.0`, pushed, tested). It does nothing until the models have these settings, on the rule (wins) or the
endpoint, in the host or user routing file:

* `priceCliffTokens` — input size above which the provider reprices the whole request (Claude Haiku: 100000). Unset = no cliff.
* `cliffMargin` — fraction of the cliff to stay under (default 0.9).
* `coldCutUnits` — when the cache is cold, the largest request worth sending as is (for cheap-cached models such as DeepSeek Flash;
  units are about bytes / 4). Unset = never cut for coldness.
* `cacheTtlMs` (already exists) — 300000 for Haiku (5 minutes); check each model's real cache lifetime.

Also waiting: **go-ahead to deploy the router update** to nanotest (`hive_prefixrouter_commit` is bumped in the working tree,
uncommitted; dry run shows 2 changes: new code directory and a recreated PrefixRouter container, so inference through the
router drops for a few seconds). See `hive-vault-tools/docs/nanoclaw-integration.md` section 3d for the design.

## 6. Smaller things

* Create the private GitHub repo `hive-vault-tools` and push `main` and the tags (`v0.1.0` to `v0.3.0`); then the pin in
  `group_vars/all.yml` switches from the local path to the remote with a deploy key.
* NanoClaw is deployed on nanotest (`hive-v0.1.1`, agents egress-locked on the inference network). The trial group
  `trial-computation` (Pi, `role/cheap-worker`, projected on) answers through `~/nanoclaw` `pnpm run chat`. Next: a Lumen group
  on `role/conversational-agent` and a real channel (channel tokens go through OneCLI), the hive-nanoclaw GitHub remote
  (the pin is a local path today), and `debug_inference: true` on nanotest when you want to read the traffic.

## Decisions waiting for you (not urgent)

* Record "separate OneCLI agent identities are the default, not a requirement" in `docs/decisions.md`? (Claude asked; unanswered.)
* Where to copy encrypted backups off this machine.

## Done

* 16 November 2026: GitHub token widened; `hive-infra` pushed to the private repo `dm-j/hive-infra` (`origin/main`).

## Lumen on nanotest (2026-11-18)

* Group `lumen` (template `lumen` from `~/hive-private/nanoclaw-templates`, Pi, `role/conversational-agent`, projected on) is wired to
  the CLI channel (`pnpm run chat` in `~/nanoclaw` as nanotest; `trial-computation` was un-wired from it, not deleted).
* **Debug capture is ON** (`debug_inference: true` on nanotest, host_vars): full requests/replies are in
  `~/nanoclaw/data/v2-sessions/<group>/<session>/debug/inference` and `~/vault-services/debug`. Turn it off (and apply) when done reading.
* The persona was adapted from the old lumen-instance (what was left out and why: `hive-private/nanoclaw-templates/lumen/README.md`).
* Open: the system prompt is ~29 KB because the generic runtime contract (Claude-oriented) rides along after the persona; slim it
  for Pi once you have read a few real requests.

