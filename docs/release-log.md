# Release log

Append-only. One entry per release that reached a host (fork tag, what changed, what was verified). Written by the
`hive-release` skill; do not rewrite old entries, add a correcting entry instead.

Format: `date | component tag (hash12) | what | verify | smoke test`

## NanoClaw (fork `hive-nanoclaw`, pinned in `inventories/hive/group_vars/all.yml`)

2026-11-18 | hive-v0.1.0 (aa94628201a0) | First pinned build: shims, Pi provider, briefing, projected sessions, OneCLI gateway overlay | PASS | trial agent answered through PrefixRouter (after v0.1.1)
2026-11-18 | hive-v0.1.1 (dc06bc431852) | `NANOCLAW_CONTAINER_USER` for rootless Docker | PASS | trial agent: "pong"; projected turn recalled a fact
2026-11-18 | hive-v0.1.2 (b821293ced2c) | Agents reach the router directly (`NO_PROXY`); agents' own internal network with a forwarder; unit sandbox | PASS (incl. isolation probe) | agent answered through the forwarder
2026-11-18 | hive-v0.1.3 (83731a6ef589) | Projected-session contract appended to the Pi system prompt | PASS | Lumen described its context correctly
2026-11-18 | hive-v0.1.4 (d9b0d0bc09eb) | Pi sends the composed project document (persona first); prefab agent image (tenants load, never build) | PASS (tarball checksum, image id equals prefab) | Lumen answered in persona; captured request showed persona, runtime contract, projected contract in order
2026-11-18 | hive-v0.1.5 (71129b5c4a95) | `ncl` offered to Pi agents as a tool | PASS | Lumen ran `ncl groups get`, reported group scope
2026-11-19 | hive-v0.1.6 (2b36aaf68b89) | `read_wiki_path`: projected agents follow a briefing's citation to its source (host-mediated through the Seeker's deterministic read; quote-block output; rate limited) | NOT APPLIED: gates green (container 752 pass/3 skip, host failures identical to baseline, tsc clean), pinned, lint PASS, dry run 2 changes | pending operator go-ahead
2026-11-20 | hive-v0.1.7 (8a546935955e) | Routine upstream sync: NanoClaw v2026.11.0 (stable, 9+7 upstream commits since the base), merged clean; OneCLI overlay re-copied (pins unchanged); footprint unchanged (15 files) | NOT APPLIED: typecheck clean, container 752/3/0, host failures = environmental baseline, Hive paths 140+59 pass, lint PASS, dry run | pending operator go-ahead
2026-11-22 | hive-v0.1.8 (21bb47baccb9) | Tasks created in a chat run in that conversation: a due task with an origin session, no gate script and no `--isolated` is forwarded by the host (`task_forward`, new module `task-wake`) into the origin session as a turn with the conversation's reply route; projected sessions brief on it; refusal or timeout falls back to the task session; `--isolated` flag; tool descriptions say where a task runs. Footprint 17 files. Motivated by the boop test (a bare "boop" prompt woke an empty session whose reply was never delivered) | NOT APPLIED: container 759 pass/3 skip/0 fail, host failures = environmental baseline (identical with and without the change), both tsc clean, lint PASS, dry run 2 changes. Tag local only, not pushed | pending operator go-ahead
2026-11-23 | hive-v0.1.9 (b1282055fbb2) | The persona (`instructions.prepend.md`) is mounted read-only over the writable group folder, so an agent cannot rewrite its own persona (regular files only; a swapped-in symlink is not mounted); the owner edits it on the host | APPLIED 2026-11-23: host 5363 pass/0 fail (pinned pnpm, umask 022, 60 s timeout), container 759 pass/3 skip/0 fail, both tsc clean, footprint 17 files, lint PASS, dry run (tag nanoclaw) 4 changes. Tag local only | applied with the operator's go-ahead
2026-11-23 | hive-v0.1.10 (3be379f16405) | Time zone follows the owner: `ncl timezone show|set` (an agent sets the owner's current zone for its OWN group, no approval, validated; the result lists standing and upcoming events with a review telling the agent to ask the owner once); projected prompts carry `<time-zone current home ahead-of-home-hours/>` only while the owner is away from home (byte-identical at home); Pi tool text; infra: `home_timezone` declared per deployment (unit `TZ=`, transcript default) and asserted. Design: docs/time-zones.md | APPLIED 2026-11-23 (with hive-v0.1.9): host 5378 pass/0 fail, container 765 pass/3 skip/0 fail, both tsc clean, footprint 17 files, lint PASS, dry run (tag nanoclaw) 4 changes. Tag local only | applied with the operator's go-ahead

## Vault tooling (`hive-vault-tools`)

2026-11-18 | v0.3.0 (993b879c4710) | Briefer caps 80/30 words, inference debug tap (off by default), Pi cache warming off | PASS | briefings 3 to 5 s
2026-11-19 | v0.4.0 (a33863e51a05) | Transcript sidecar (`src/transcript/`): session mailboxes to `Journal/Transcripts`; service in the vault-services stack (no network, sessions read-only, only Journal/Transcripts writable) | PASS (incl. transcript isolation, heartbeat, writers) | live: Lumen test message recorded within seconds; 10 records from the previous evening captured on first pass
2026-11-19 | v0.5.4 (8770215d768e) | Vault tools: sqlite-vec platform package in the qmd base (r3; embedding could store nothing before), smoke test loads the extension, embed backoff; warm embedding cache for bulk indexing on CPU (only tiny requests computed synchronously); transcripts in a configurable directory (`20-Daily/Transcripts`) under writer id `hive-nanotest-lumen`, agent ids in headers and block ids. Releases v0.4.1 to v0.5.3 were intermediate steps of this | PASS (embedding progress shown, transcript isolation, writers) | 31 chunks embedded within minutes of the last apply; transcripts regenerated and compared block for block with the old ones (12 of 12 identical), old `Journal/Transcripts` removed
2026-11-19 | host setting | `hive_embed_cpu_quota: 600%` for the shared embedding worker (was 300%), operator-approved overnight use for the first bulk index; lower it when the index is built | n/a | worker at about 360% CPU, 5 s per real chunk

2026-11-19 | v0.6.3 (a19c46e8b112) | Vault tools: roles map (`vault-map.json`, read-only in every service, `VAULT_MAP`), per-conversation transcripts (`<day>/<writer>/<conversation>.md`; recorded only if declared, DMs found in NanoClaw declared automatically), message subjects on headers when present, text and file-name hygiene (`src/hygiene.mjs`, `src/lint.mjs`), `read_wiki_path` (any path form, ids at any depth, line ranges, start and end lines). v0.6.0 to v0.6.2 were intermediate and never deployed | PASS (map hash and read-only mounts, transcript isolation, search ignores the mapped transcripts folder) | transcripts re-recorded in the new layout, block for block identical to the old day files (10 + 2 of 12); 3387 chunks embedded at verify time

## Management console (`hive-console`, local repo)

2026-11-19 | v0.1.0 (81c6e5072e81) | Console core (login with scrypt and TOTP, sessions, CSRF, audit chain, allowlisted read-only ncl client); role `hive_console`, verify section, `scripts/hive console-login` / `console-audit` prepared | lint PASS | NOT APPLIED: no deployment declares `console:`
2026-11-19 | v0.1.1 (977ad8401fc1) | check-totp CLI (`scripts/hive console-totp`); first applied, console started after login and TOTP enrolled | verify PASS | anonymous 401, foreign host 421, CSP present
2026-11-19 | v0.1.2 (bdd9db675b04) | Read-only by default; edit mode (fresh code, time-limited, server-enforced) | lint PASS | NOT APPLIED
2026-11-19 | v0.1.3 (e2ef9f5dbf50) | Shims page: grant and revoke inside the operator's ceiling (edit mode only), restart a group's container; no ceiling means nothing is offered | lint PASS | NOT APPLIED
2026-11-19 | infra | NanoClaw shims provisioning (pool from a private source, operator ceiling, `NANOCLAW_SHIMS_DIR`, verify section) | lint PASS, dormant dry run: 0 shim changes | NOT DECLARED for any deployment, nothing applied

## Applied 2026-11-20 (entries above marked NOT APPLIED were applied then)

2026-11-20 | hive-v0.1.6 (2b36aaf68b89) and hive-v0.1.7 (8a546935955e) | Applied together with vault tools v0.6.4 (bc6812cd9947) and console v0.1.3 already live. NanoClaw is now at upstream v2026.11.0 with `read_wiki_path` | apply 32 changes, 0 failures; verify PASS | Lumen answered a Godot question and read `10-Entities/Tools/Godot.md` through `wiki_read` (host log: `wiki read ok=true ms=604`). NOTE: that turn's briefing timed out at 25 s (`brief_request` code=timeout) while bulk embedding was running; the same happened once on 2026-11-19 00:05. Before bulk embedding, briefings took 3 to 10 s.
2026-11-20 | v0.6.4 (bc6812cd9947) | Background embedding warm-up has its own timeout; vectors 3387 -> 3441 and pending 157 -> 152 within minutes of the apply (it was stalled before) | verify PASS | see the briefing note above

## 2026-11-21: vault tools v0.6.5 applied

Interactive embedding requests (briefing and search queries) now take priority over background warm-up work in the host worker (`x-embed-priority: background` header from the warm cache; per-tenant, per-input). Pinned v0.6.5 / f9b01196742a; applied with `--tags vault,embed,search,seeker,manager,vault-services` (14 changes, 0 failures); verify PASS. Cause being addressed: briefing timeouts at 25 s during bulk indexing (2026-11-19, 2026-11-20). Indexing itself finished 2026-11-21 (1,872 files, 4,941 vectors, nothing pending). Open: lower `hive_embed_cpu_quota` from 600% (needs approval); confirm a real briefing is fast.

## 2026-11-21: scripts/hive-sync-check (tooling, no host change)

Read-only checks for the upstream sync: `footprint` (modified upstream files equal the footprint table), `overlay` (OneCLI payload same/stale/local-edit/missing), `deps FROM TO` (upstream files Hive imports or relies on, changed between two refs), `baseline CANDIDATE REFERENCE` (host test failures on both trees, isolated reruns to drop flakes, new failures only). First run found the footprint table naming `bun.lock` instead of `container/agent-runner/bun.lock`; fixed in the fork (docs-only commit on `hive`, not tagged). `hive-sync-upstream` skill still to be updated to call it.

## 2026-11-21: sync skill uses hive-sync-check; formatting commit

`hive-sync-upstream` now calls `scripts/hive-sync-check` (footprint gate, `deps` before merging, `overlay` after re-copy, `baseline` instead of hand-compared counts) and records the tooling lessons (niced runs, stable node/pnpm PATH, `CI=true pnpm install --frozen-lockfile --offline`). Fork: prettier applied to the 20 Hive-added `src` files only (`4110684b` on `hive`, formatting only, untouched upstream files keep merges small; not tagged, not deployed; the hive-v0.1.7 pin is unchanged). `hive_embed_cpu_quota` left at 600% by operator decision pending (see below).

## 2026-11-21: pruned old images and build cache (operator: prune old containers freely)

nanotest rootless Docker: no stopped containers existed (8 running). Removed old image tags (hive-nanoclaw-agent v0.1.2 to v0.1.5; hive-vault tags older than v0.6.4; the pre-Hive `nanoclaw-agent-v2-3ea5148c`; hello-world), all unused build cache. Kept current and previous releases for rollback (hive-nanoclaw-agent 8a546935955e and 2b36aaf68b89, hive-vault f9b01196742a and bc6812cd9947, tag `nanoclaw-agent-v2-nanotest:latest`). Docker store 18 GB to 11 GB, root volume 48 GB to 42 GB used. All containers still healthy. The sync-check scratch builds are unaffected.

## 2026-11-21: host tooling and dormant roles (Ansible)

* `sqlite3` and `e2fsprogs` added to `hive_base_packages` and APPLIED (3 changes, 0 failures): sqlite3 3.46.1 to read NanoClaw's databases when managing a deployment, e2fsprogs for the scratch image.
* New role `hive_scratch` (dormant; `scratch: {quota_gb}` per deployment): a loop-mounted ext4 image per deployment as a hard cap for all its agents' scratch (docs/portable-agents.md), mount unit, grow-only resize, verify section (image 0600 root, size, mounted loop nosuid nodev, tenant 0700, usage warning at 80%). Lint passes; mkfs flags tested on a throwaway file; NOT applied and not yet exercised against a real declaration.
* New role `hive_claude_code` (dormant; `hive_claude_code_enabled`): Claude Code pinned to npm 2.1.330 with the registry integrity checked against the install's lockfile, root-owned under /opt/hive/claude-code, `/usr/local/bin/claude` linked; verify section. Install procedure tested in a throwaway directory (claude --version 2.1.330, integrity matches). NOT enabled or applied; the operator's own native install is untouched.

## Applied 2026-11-23
hive-v0.1.9 and hive-v0.1.10 applied with the full apply. Same day: Hive root migration (one Syncthing folder `hive-nanotest` at `/home/nanotest/Hive`, vault at `Hive/vault`; qmd collection path unchanged, no re-embedding), owner file and host registration, NTP drop-in, mount allowlist. Desktop peer re-paired; sync 100%, 0 errors.

## 2026-11-23: vault tools v0.6.6 applied
Move/rename with link rewriting, nightly name hygiene, backlinks, the fact model and compiler (`MANAGER_COMPILER=facts`), entity pages and agent, nightly judge and entity passes, briefer re-rank and `facts_about`. Pinned v0.6.6 / 55348f9b100c; applied with `--tags vault,embed,search,seeker,manager,vault-services` (14 changes, 0 failures); verify PASS; all four vault containers healthy on the new image. Declared and asserted: compiler (default `pages`), nightly hours 3/4/5, judge budget 20, optional `agent_writers`. Manager still PAUSED and compiler still `pages`: facts mode, the judge and the entity pass are dormant on nanotest. Open: switch facts mode on (needs the existing-vault import decision); a live briefing check.

## 2026-11-24: vault tools v0.6.7 applied
`ask` (`POST /v1/ask`, cited answers with detail levels and a free-text asker perspective), daily digests of a host's own agents (memory variant, append-only, `^001` ids; dormant: no deployment sets `digest: true`), nightly entity and judge passes (facts mode only), digest prompts asserted in the pinned build. Pinned v0.6.7 / e7d04ac26a43; applied with `--tags vault,embed,search,seeker,manager,vault-services` (14 changes, 0 failures); verify PASS; four vault containers healthy on the new image. Smoke test through the live seeker socket: `ask` answered from the real vault with entity-page citations in 4 of 5 runs (2 to 3 submissions each); one run failed after 5 rejected submissions (cheap-model variance, as with the briefer). Manager still PAUSED, compiler still `pages`, digests off. Open: set `digest: true` and unpause (operator decision), transcripts in search, the NanoClaw tool that calls `ask`.
