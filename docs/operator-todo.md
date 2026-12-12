> **Your action list is now `docs/my-todo.md`** (one place, ordered, with the exact steps). This file keeps the history, the design notes and the roadmap; do not
> use it as a checklist. Written 2026-11-26.

# Operator to-do (things only you can do)

## RESUME HERE (written 2026-11-19, for when you pick this up again; your memory will have faded, this is meant to fix that)

**Where things stand.** Lumen runs on nanotest (Pi provider, `role/conversational-agent` = Gemma 4 31B via PrefixRouter, projected
sessions, persona from your private template). You talk to her with `pnpm run chat` (below); there is **no real channel yet**.
Her conversations are now recorded into the vault (`Journal/Transcripts/YYYY/MM/DD/lumen.md`) by the transcript sidecar, and that
folder syncs to your dev desktop. Everything is pinned, declared in this repo and checked by `scripts/hive verify` (PASS at the
time of writing). Releases so far: NanoClaw `hive-v0.1.5`, vault tools `v0.4.0` (`docs/release-log.md`).

**Capture is not recall yet.** Lumen's briefings still say "No relevant prior history found" because the Seeker and search
deliberately ignore raw transcripts and cite digests, and the sealing and daily-digest jobs do not exist. Building them is the
next thing that makes her memory real (item B1).

### Host test suite: SOLVED 2026-11-22 (kept for the record)
The fork's host suite showed about 24 failures that were not caused by our changes. Three environment causes, none in the code: the corepack pnpm shim picked pnpm 12 in
the tests' temporary projects and pruned `node_modules/.bin` (about 20 failures); this host's umask 0002 vs a test expecting mode 644 (1); three slow tests over vitest's
5 s timeout (6 tests). With a pinned pnpm 10.34.9, `umask 022` and `--testTimeout=60000` the full run is 5364 pass, 0 fail (recipe in `docs/nanoclaw-release-process.md`).
Left: `container/pull.test.ts` failed in 3 of 4 early runs (before the pnpm fix) and in none since; watch it. `hive-sync-check baseline` should run with the same
settings: update when next syncing upstream.
* **Re-run the boop test** on hive-v0.1.8 (tasks created in a chat now run in that conversation) and read the task row, the forwarded turn and the reply.
* **Seeker briefing timeouts: RESOLVED 2026-11-23 by setting.** Briefings take 36 to 58 s (91% model inference over 13 to 26 steps; CPU query embedding is about 100 ms per search and is not the cause). Lumen's `briefDeadlineMs` is now 120000 (was 25000), as in the old fork, which waits up to 300 s: a turn waits for its briefing. A per-agent database setting (`ncl projected enable --group <id> --briefDeadlineMs N`, max 120000), not declared in Ansible. Later options: a step cap for the briefer; catch a late result for the next turn.
* **Debug capture (`debug_inference`) stays ON by operator decision (2026-11-23)**, to study what makes up a request (the briefer's files are in the seeker container's `/debug`, 12 to 111 KB per step). Re-check at the end of any task that it is still wanted; it writes conversation content to disk.
* **Push the fork tag** `hive-v0.1.8` (and branch `hive`) to origin; local only so far. hive-console-dev commit 5637837 (step-up cleanup) is untagged and undeployed.

### Time zone follows the owner, not the host (design settled 2026-11-23; full design in `docs/time-zones.md`; not built)
A good human assistant's model: two zones (declared home, changeable current), tasks anchored floating or fixed, and at every zone change a grouped review that ASKS how to handle
standing events (recurring tasks) and upcoming events, once per trip, and remembers the answers (medication is always asked the first time). Build list and open items (calendar source, quiet hours) are in the doc.

### Found 2026-11-23: the host clock is not NTP-synchronised
`timedatectl` says "System clock synchronized: no": timesyncd uses only the server a DHCP client (dhcpcd, wlan) dropped into `/run/systemd/timesyncd.conf.d` (139.78.100.163, which never answers),
so the fallback pool is never tried. The clock itself is right (within 0.3 s of the public servers and an HTTP Date header). Declared in `hive_base` (a `zz-hive.conf` drop-in that resets the list and names
time.cloudflare.com, time.google.com and the Debian pool) with a `verify` assertion; NOT applied (tag `base`). Leases and cross-host timestamps need it.

### Open decisions (2026-11-22)
* **Claude Code on the host:** enable and apply `hive_claude_code` (one line in `host_vars/hive.yml`; `docs/procedures.md` 6b) so a rebuilt server
  can run it. Declared state only: your own installer-managed copy is untouched.
* **Scratch quota:** declare `scratch: {quota_gb: 10}` for nanotest (`docs/procedures.md` 6a) to dry-run the loop image. Nothing uses scratch until
  the fork changes land, so there is no urgency.
* **Portable agents discussion** (`docs/portable-agents.md`): items 1 to 3 settled; items 4 to 7 to discuss (agent-written files vs trusted memory,
  Syncthing spreading agent writes, approval state on the host, owners stay separate). Then the build: fork releases (lease gate at every wake,
  file exchange tools, persona from the instance directory, calendar feed), the management page editors, and the security review of hive-console.
* **Management page next steps** (`docs/management-page.md`): one persona layer per agent with history and rollback, host-resolved includes, a
  per-turn calendar feed (needs your calendar source: Google API with read-only OAuth, or the private iCal address).
* **The 20-minute inbox norm** and the late-receive note are decided; the retention, caps and backoff defaults are declared per deployment when built.

### State at 02:00 on 2026-11-19 (read this first)
* **Embedding is running overnight on the CPU** (shared worker capped at 600%, nice 10). qmd could store NOTHING before tonight
  (a missing sqlite-vec package, then a batch-size/timeout mismatch); both are fixed (vault tools v0.5.4). About 4,900 chunks at about
  5 s each is roughly 7 hours. Progress: `scripts/hive verify` prints "N chunks embedded, M documents still waiting". When it is done,
  lower `hive_embed_cpu_quota` in `group_vars/all.yml` (role default 300%).
* **Off-box embedding (your evening task):** use the SAME model (embeddinggemma-300M, same space) or the remote will be refused by the
  canary and the CPU index would have to be rebuilt for a different model. The gateway tries the remote first and falls back to CPU.
* **Transcripts moved** to `20-Daily/Transcripts/YYYY/MM/DD/hive-nanotest-lumen.md` with the full agent id in headers and block ids
  (`Lumen (hive-nanotest-lumen) → DMJ - ...`, `^hive-nanotest-lumen-dmj-...`). The old `Journal/` folder is gone.
* **Decided (2026-11-19):** per-conversation transcripts `<day>/<writer>/<conversation>.md`, DMs recorded and groups/channels not until
  declared; entity cap 10 per night; hygiene tooling in v0.6.0; join/change announcements generated by the host (with recorded or not);
  channel debounce 5 s, @-mention flushes, batch cap 30, per channel (DM 0). Details: `hive-vault-dev/docs/digest-pipeline.md` section 6
  and `docs/nanoclaw-integration.md`. Nothing built yet; next is v0.6.0 (roles map, per-conversation transcripts, hygiene).
* **Applied 2026-11-19 (verify PASS): vault tools v0.6.3** (pinned in `group_vars/all.yml`; dry run clean, 7 tasks). It adds the roles
  map (rendered to `~/vault-services/map/vault-map.json`, mounted read-only into every service), per-conversation transcripts
  (`20-Daily/Transcripts/YYYY/MM/DD/<writer>/<conversation>.md`; the cursors restart, so everything is re-recorded in the new layout; the
  old day-level `hive-nanotest-lumen.md` files stay until you approve deleting them after a block-for-block comparison), the new
  `syncthing_vault_dirs` (`23-Quarterly`, `24-Yearly`, `90-System` were added; the empty `23-Yearly` stays, remove it by hand if you like), hygiene tools
  (`node src/lint.mjs text|names <vault>`), `read_wiki_path` (any form of a path; ids at any depth; line ranges; start and end lines), and message subjects on transcript headers when the content has one (the fork does not emit them yet).
  The search service now ignores the mapped transcripts folder. **Still to do (your approval):** delete the two old day-level files `20-Daily/Transcripts/2026/11/{18,19}/hive-nanotest-lumen.md` (the new per-conversation files are identical block for block, compared).
* **Requirement recorded, not built:** the attention file (Now 2 / Soon 3 / Back Burner 4), `hive-vault-dev/docs/projected-sessions.md`.
* The old gaps still apply: no real channel yet, capture is not recall until the digest jobs exist (B1).

### Do first (15 minutes)
1. `cd ~/hive-infra && scripts/hive verify` should end `VERIFY: PASS`. If not, the failing line names the service.
2. Look at the transcript on your desktop (Obsidian or any editor): `Journal/Transcripts/2026/11/19/lumen.md`. Send a message
   (command below) and watch a new block arrive within about 5 seconds.
3. **Check the desktop's Syncthing folder type.** Since you are only watching, set it to **Receive Only**. Transcripts have one
   writer (the sidecar); an edit from the desktop would make a sync conflict in what is meant to be immutable evidence.
4. Debug capture is still ON (`debug_inference: true`, host_vars). It stores full conversations on disk
   (`~/vault-services/debug`, `~/nanoclaw/data/v2-sessions/*/*/debug/inference`). When you have finished reading, set it to
   `false`, dry run, apply (ask Claude, or `scripts/hive apply`).

### Housekeeping (small)
* Remove the temporary passwordless sudo when you are done with setup: `sudo rm /etc/sudoers.d/90-david-temp` (Claude has used it
  to run applies; removing it means `scripts/hive apply` will ask for your password).
* Push `hive-infra` after each session (`git push`); the vault-tools repo has no GitHub remote yet (item 6 below).
* Old things you can prune when you want: `/opt/hive/nanoclaw/<old commits>`, old tarballs in `/opt/hive/images/` (keep the pinned
  and the previous), the old agent image `nanoclaw-agent-v2-3ea5148c` and `~/hive-nanoclaw` / `~/hive-nanoclaw.old` in nanotest's home.
* The group `trial-computation` still exists but is un-wired (the CLI channel points at Lumen). Delete it or keep it as a test.

### Next builds, in order of value
Use the three skills (`hive-release`, `hive-add-channel`, `hive-sync-upstream`) and read `docs/nanoclaw-release-process.md` first.

* **B1. Make the transcripts recallable (Lumen's long-term memory).** Design and the four decisions waiting for you are in
  `hive-vault-dev/docs/digest-pipeline.md` (roles map for the numbered folders, nightly ladder day/week/month/season/year, blind links, entity scan).
  (a) the manager seals each day's transcript after
  UTC midnight plus a grace period; (b) a daily digest job (cheap model, deterministic prompt, cites transcript blocks) writes
  `Journal/Digests/Daily`; (c) the Seeker cites digests; (d) mark briefings as derived content before they are ever recorded
  (`vault-conventions-v0.md` 13b requirement 2) so memory cannot feed on itself. The manager is still PAUSED
  (`manager_paused: true`); un-pausing it is your decision and a separate step (item 4).
* **B2. A real channel for Lumen** (Telegram first is the suggestion) with `hive-add-channel`. That release also builds the missing
  support (channel declaration, `scripts/hive channel-secret`). Decide who may talk to her (`sender_scope`, `unknown_sender_policy`).
  `docs/channels.md` has the status table.
* **B3. Images** (design agreed 2026-11-19, below).
* **B4. Slim Lumen's system prompt** (about 29 KB, mostly the generic Claude-oriented runtime contract) once you have read a few real
  requests in the debug capture.
* **B5. Container broker prototype** (`docs/container-broker.md`): tenants without a Docker socket. Not urgent while only you use it.
* **Next after the concierge: staging tenant, then the nightly update runner** (decisions 2026-11-24). `scripts/hive nightly` (dry-run
  first), standing permission file in the repo, snapshot, automatic rollback, kill switch, `STATUS.md` and `reports/`, optional
  `escalation_channel`. Staging is the gate for unattended live updates but is not urgent on its own.
* **Future: secondary Linux support for NVIDIA JetPack (Jetson Orin Nano)** (operator, 2026-11-24; roadmap only; Debian 13 stays the primary target).
  JetPack is Ubuntu-based ARM64 Linux, so most roles should carry over. To do, in this order: check that every pinned container image has an arm64
  build; replace the Debian-only guard in `hive_base` with a declared list of supported systems (each with a verify note); check the Jetson kernel for
  rootless Docker (user namespaces, cgroup v2, overlay) before assuming it works; then run `docs/test-server.md` on the device and fix what breaks.
  Known limits: 8 GB of memory shared with the GPU is tight for a tenant with OneCLI, PrefixRouter and the search service; the embedding worker's GPU
  builds are x86-only, so embeddings stay on the CPU there. Best as a second test server once the Debian one works.
* **Future: Apple Containers as an optional runtime for the fork** (operator, 2026-11-24; roadmap only, not started; the Linux path comes first). The
  operator's real Lumen runs on a Mac Mini, converted from Docker to Apple Containers because SQLite on Docker volumes on macOS failed even with the
  usual fixes (not WAL). The old fork (`dm-j/lumen-nanoclaw`) holds that work and is the reference; upstream retired its own `/convert-to-apple-container`
  skill in v2. The new fork's driver seam (`src/drivers/`: a Docker driver, a generic CLI driver, a conformance suite) is where it belongs: an
  Apple Containers driver proved by the conformance tests, optional and dormant like every other optional part. Harder parts to design first: the
  egress lockdown (agents reach only PrefixRouter and the OneCLI gateway) has no direct equivalent in Apple's container networking, so it needs its
  own design and a verify check; macOS host roles (launchd, `pf`, `dscl`) in place of the Linux ones; supported systems as a declared list, not a
  Debian-only guard. Effort: weeks. Meanwhile the Mac Mini is better used as an inference box, and the real Lumen moves to the Linux host.
* **Future: anonymising pass on `hive-vault-tools`, before it could ever be public** (operator, 2026-11-24). It stays PRIVATE until then.
  Checked 2026-11-24: no secrets and no email addresses in the files or the history (85 commits); but "Lumen" is in 14 files, "DMJ" in 8, the
  operator's surname in 1, and `nanotest` and `Chicago` in a few, across docs, `prompts/digest/_common.md`, source (`transcript.mjs`, `vault.mjs`, the
  sidecar) and tests; no LICENSE file. To do: make the names generic (or move examples to fixtures), choose a licence, decide between publishing
  the history and starting from a clean commit, one more review for anything an outsider should not see. The other repos (`hive-infra`,
  the fork, PrefixRouter) are private and would need the same pass.
* **Future: inbound credential-verifying and stripping proxy** (raised by the operator 2026-11-24; not designed, not built). OneCLI
  applies credentials to OUTBOUND requests. Webhooks need the mirror image: a proxy in front of the channel adapter that verifies the
  inbound credential (signature, secret-token header, shared secret) and STRIPS it, so the adapter and the agent never hold or see
  it. Open questions for the design: per-provider verification schemes (Telegram secret-token header, HMAC signatures such as
  Slack's and GitHub's), replay protection, where the verification secret lives (OneCLI, beside the outbound ones), and how it
  fits the loopback guard and the one-account-per-tenant model. Until then channels use outbound-only transports (long polling).
* Later: per-group router tokens; the OneCLI path for shims that touch secrets; the host toolchain pinned in Ansible; a management page
  over `ncl shims`; attractor and curation overrides; off-box embedder; `hive_*_repo` pins switched from local paths to GitHub remotes.

### B3. Images: the design you described, with the refinements to carry in
Agents get a **look** tool (a granted shim, not code in the agent): the image is decoded in a sandbox (no network, memory and pixel
limits; RAW/HEIC converted to JPEG, EXIF orientation applied, metadata stripped), downsampled uniformly to fit 1024x1024 (never
upscaled), sent to `role/multimodal` (Gemma 4 31B) with the agent's **question** and an optional hint, text comes back. A second
tool looks at a **region** of the original (normalised box, copy never edit, 10% margin, downsample to fit 1024, repeat allowed
with a budget). The router already carries image blocks to Ollama (`image_url`); give the role its own model string and
`mimeTypes` so text-only roles never get images. Refinements: make the agent's question the primary input (a caption is lossy);
tell the model to report disagreements with the hint; treat text found in an image as data, never instructions; cache by (image
hash, question, model); return the sent size and scale so zooms compose; budget looks per turn. Text-heavy images need tiles or an
OCR path, not one downsampled frame. Detection (boxes, labels, confidence) as a separate optional tool: an open-vocabulary
detector so the agent can ask for "the red mug", run in its own sandboxed container on CPU, model pinned by hash; Gemma is not a
reliable box generator. A coordinate grid overlay on the overview lets the agent name regions without a detector. **Privacy:** images
go to Ollama Cloud, so strip EXIF and log hashes only; a local model later is a router change, not an agent change. Record "what
the agent saw" as derived content in the transcript. Keep originals as evidence (vault `Originals/`).

**Added 2026-11-19.** (1) **An OCR pass** as its own tool (`read_text`, whole image or a region), using a dedicated OCR engine in the
same sandbox, returning the text with per-line boxes and confidence; the vision model's reading of small text is not to be trusted, and
OCR on the full-resolution original (or tiles) beats it. The agent can then look at the image (meaning) and read it (text) separately.
(2) **Present all image-derived text in Markdown `> ` quote blocks** (descriptions, OCR output, detector labels), each tagged as
derived, never bare. Observed by the operator: agents are noticeably, though not completely, less likely to treat quoted text as an
instruction. It is a mitigation, not a defence, so keep the others (data-not-instructions wording in the tool prompt and in the
projected contract, no tools that act on image text without the agent's own decision, grants kept small). The projected tail and
briefings already use this format.

### Commands you will want (nanotest)
```sh
# talk to Lumen (the CLI channel points at her)
sudo -u nanotest bash -c 'cd ~/nanoclaw && export PATH=/opt/hive/node/current/bin:$PATH && corepack pnpm run chat "hello"'
# read her transcript, her logs
sudo bash -c 'tail -40 /home/nanotest/vault/Journal/Transcripts/$(date +%Y/%m/%d)/lumen.md'
sudo -u nanotest env XDG_RUNTIME_DIR=/run/user/1001 journalctl --user -u nanoclaw.service -n 50 --no-pager
# the whole host
cd ~/hive-infra && scripts/hive lint && scripts/hive verify
```
More in `docs/nanoclaw-release-process.md` ("Handy commands"). Claude starts from `~/hive-infra/CLAUDE.md` and the memory note
`hive-nanoclaw-release-process`; if it proposes something that sounds like reinventing the release, channel or sync procedure, point
it at those.

---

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

## 4. Vault sync test (Syncthing) — partly done 2026-11-19 (your dev desktop is paired and syncing; set it to Receive Only)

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

The router update (`hive-v0.6.0`) is deployed (2026-11-18). See `hive-vault-tools/docs/nanoclaw-integration.md` section 3d for the design.

## 6. Smaller things

* Create the private GitHub repo `hive-vault-tools` and push `main` and the tags (`v0.1.0` to `v0.4.0`); then the pin in
  `group_vars/all.yml` switches from the local path to the remote with a deploy key.
* NanoClaw is deployed on nanotest (`hive-v0.1.5`, agents on their own internal network behind a forwarder). The fork is pushed to
  `dm-j/hive-nanoclaw`, but the infra pin still reads it from a local path; switch `hive_nanoclaw_repo` to the remote (with a deploy
  key, as the router does) when you want.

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
* Management console: to switch it on for nanotest, add `console: {port: 8480}` to its host_vars entry, run `scripts/hive console-login nanotest`, dry run, then `scripts/hive apply --tags console`. Not before the independent security review of `hive-console`.
* When back at the desktop (console is running on nanotest since 2026-11-19, login and TOTP enrolled and tested): open an SSH tunnel
  (`ssh -L 8480:127.0.0.1:8480 <host>`), browse `http://127.0.0.1:8480`, log in (user, password, current code), and check the read-only
  view: groups, wirings, shims (no shim `env` values anywhere), projected settings. Report anything odd or missing before step 2 (shims and
  skills page) is built. Also: the independent security review of `hive-console` is still due.
* Shims for nanotest (prepared, dormant): put executable scripts at `~/hive-private/nanoclaw-shims/pool/<server>/<name>` (see
  `hive-nanoclaw-dev/docs/shims.md` for the `--help` contract), set `hive_nanoclaw_shims_src: /home/david/hive-private/nanoclaw-shims`, and
  declare `nanoclaw_shims: {ceiling: [server/name, ...]}` in nanotest's host_vars. Applying restarts NanoClaw (its unit gains
  `NANOCLAW_SHIMS_DIR`), so pick a quiet moment. Then the console's shims section lists the pool within the ceiling. The pool source is a
  private directory (your choice), so it is not pinned by hash like the other builds.

## Install and test roadmap (added 2026-11-25)

* **First supervised blank-machine run** of `docs/blank-to-agent.md` (the operator's spare computer, then a friend). Needs: `hive-infra`, `hive-nanoclaw`, `hive-vault-tools` and `PrefixRouter` public, or a fine-grained GitHub token (read-only Contents, only those four repos, short expiry, made by the operator, revoked afterwards; the installer prompts for it and removes it at the end). Before making any repo public: scan its full git history for personal details; `hive-vault-tools` needs the anonymising pass first.
* **Unattended install** (estimates): `--yes` flag (minutes); Debian preseed served from a URL, typed as `auto url=...` at the installer menu (about a day; leave the disk-erase confirmation to a human) **[BUILT 2026-12-02: `scripts/make-preseed.mjs`, `installer/preseed/`, blank-to-agent Part 1; generator tested, not yet run through a real installer]**; fetch OneCLI's personal API key and create/grant the Ollama secret through its local API (1 to 2 days, unverified: test on staging's OneCLI first, since the labels and routes were read from the pinned v1.45.0 image, not exercised). No hypervisor on the host (no KVM), so the spare machine is the test bed.
* **Owner access from another computer** (a `chat` SSH key added by the admin) and a chat channel at install time are not built.
* **Next: the concierge helps the owner create an agent and its prompt** (design 2026-12-10 in `docs/agent-creation.md`; not built). A templated standard agent (operator, 2026-12-10): name, pronouns, what help, capacity, how involved. Four slices: a `hive/assistant` template, a `draft-agent` concierge skill plus structured request fields, a narrow `create_agent` tool the concierge uses after the owner says yes in conversation (no separate approval step; escalates to the host-owner for shims, channels and host changes), a real-model check; channels offered after. One open question first: where a per-agent persona lives in a NanoClaw group.
* `scripts/fork-test` is the way to run the fork's suites; hand runs with the corepack pnpm shim give spurious failures.
* **Idea: remote-assisted install for friends and family** (operator, 2026-12-09; not designed, not started). The person plugs in a USB drive and
  runs one script from it. The script only makes sure the operator can SSH in: it installs and starts the SSH server if needed and authorises the
  operator's public key, which is already on the drive (a public key is not a secret, so the drive holds nothing secret). The operator then runs
  `install-host.sh` and `add-tenant.sh` over SSH. It must run without a desktop and on a plain Debian 13 with a user that has sudo.
  Reaching the machine is the open part. On the same network, or on a visit, the key is enough. From elsewhere there must be a way in without opening
  router ports (`docs/owner-guide.md`): Tailscale is the natural one and `install-host.sh` already installs it, but joining the operator's tailnet
  needs approval from the operator's account. Two ways. Preferred (decided 2026-12-09): the drive carries a one-time join key. That is acceptable
  because it is single use, expires in days, is tagged with an access rule that lets the operator reach the machine and not the other way round, and
  is made per drive (by hand in the Tailscale admin page, pasted into the drive-making tool, so no API credential lives on the operator's PC).
  A lost drive is handled by deleting the key in the admin page. The first connection must be checked against a fingerprint or code the friend reads
  out, and the operator's SSH agent is never forwarded to it. The other way: the operator is on a call and approves the link the machine prints.
  The friend should be told what the
  operator can see (`docs/privacy.md`). Related: the Debian installer's network console would let the OS install itself be finished over SSH too
  (wired network only unless Wi-Fi is solved; check the installer source and test in an emulated machine before building).

## First blank-machine install (the next thing, 2026-11-26)

Follow `docs/blank-to-agent.md` on the sacrificial desktop, as a newcomer would, and write down every place it was wrong or unclear. Before you start:
`hive-infra`, `hive-nanoclaw` and `PrefixRouter` must be public, or you make a read-only fine-grained GitHub token for those three repositories (Contents:
read-only, short expiry) and paste it when the installer asks. Have an Ollama Cloud API key (with a spending limit) ready. Afterwards: copy the backup
password off the machine (`scripts/hive backup-key NAME`, then `--acknowledge`), run `scripts/hive backup-restore-test NAME`, revoke the token,
and send the failures to Claude (the last 60 lines of `~/.config/hive-install/install.log`; the `hive-install` skill knows the traps).

## Roadmap note (2026-12-11): model routing is the Operator's job

Changes such as "point this role at my desktop's big model" (a PrefixRouter role with a `100.x` target, to spare the Ollama allowance for the digest catch-up) are the small configuration changes the Operator Claude Code on the host is for: the operator asks in plain words, the Operator proposes the exact change, the operator approves it, `verify` checks it. Low priority; see `docs/my-todo.md` Z3 and `docs/trial-handoff.md`.
