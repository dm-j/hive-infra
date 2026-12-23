# Where we are (2026-11-26)

The question this answers: if you took this Ansible setup and ran it on a blank computer, how much of a useful agent would you get?

**Short answer.** You would get a hardened host with its own rootless Docker, Syncthing, a private inference stack, the NanoClaw fork running an agent on the Pi provider, and the vault services (search, briefer, `ask`, transcript capture). You could chat with that agent in a terminal, it would remember your conversations as transcripts, and it could brief itself from whatever is in its vault. It would not yet:

1. **Be reachable.** There is no chat channel. You could not message it from your phone.
2. **Grow its own memory.** The vault manager is paused. The compiled-knowledge layer (facts, entities, digests, the judge) is built but switched off, so nothing turns yesterday's conversation into tomorrow's recall until you enable it.
3. **Come with a persona, secrets or a vault.** Those are yours to supply. The persona lives in your private repo, secrets are written by hand, and the vault comes from Syncthing pairing.

Evidence labels used below: **Live** (applied and checked by `scripts/hive verify`), **Built, dormant** (code exists and passes tests, switched off), **Designed** (a written design, no code), **Not started**.

## 1. Host and tenancy

| Part | State | Notes |
|---|---|---|
| Debian 13 host base (packages, power, updates, sudo handling) | Live | `hive_base`. The playbooks refuse other OSes. |
| One Linux account per deployment, rootless Docker per account | Live | Isolation between tenants is at OS level. |
| Node pinned by version and checksum | Live | |
| Loopback guard (nftables: only the right users reach local services) | Live | Checked on every verify. |
| Syncthing per deployment, vault folder and ignore file managed | Live | **Peer pairing is manual.** |
| Clock sync (NTP) fix | Built, not applied | Found 2026-11-23: timesyncd was stuck on a dead DHCP-supplied server. Declared with a verify assertion, tag `base`, not applied. |
| Claude Code on the host | Built, dormant | `hive_claude_code`, one line to enable. |
| Container broker (tenants with no Docker socket) | Designed | `docs/container-broker.md`. Not urgent while only you use it. |
| Scratch storage with a quota | Built, dormant | Nothing uses it until the fork changes land. |

## 2. Inference

| Part | State | Notes |
|---|---|---|
| OneCLI host (holds your provider keys), digest-pinned | Live | Reached by SSH tunnel as operator only. |
| PrefixRouter (inference proxy, per-deployment tokens, usage records) | Live | Roles such as `cheap-worker` and `conversational-agent` are the contract the agents use. |
| restic backups per tenant (root-owned local repository, daily 04:15, 14d/8w/12m/3y, weekly prune and check; tenant-configured remote; `docs/backups.md`) | Live (2026-11-25) | On `nanotest` and `nanostage`; first backups taken, restore test passed on both. The administrator still has to copy each repository password off the machine (`scripts/hive backup-key`). No remote configured by anyone yet. |
| Encrypted backups of OneCLI state (age) | Live | Restore proven once, 2026-11-16. Off-machine copy not decided. |
| Off-box embedding worker | Designed, partly built | CPU worker is Live; remote fallback needs the same model or it is refused. |
| Embeddings through PrefixRouter to Ollama on the Mac Mini (`docs/embeddings-via-router.md`) | Built, dormant | Alias `role/embedding`, OneCLI hosts pin, opt-in `embedding_remote: true`, CPU fallback. Never run against a live Ollama; enable when the Mac serves (`hive_embed_remote`). |
| Images (a `look` tool with a sandbox and a multimodal role) | Designed | Agreed 2026-11-19 (`operator-todo.md` B3). Not built. |

## 3. Agent runtime (the NanoClaw fork)

| Part | State | Notes |
|---|---|---|
| Fork `hive-v0.1.12` with the Pi provider, projected sessions, briefing module | Live | Pinned by tag and commit, built by Ansible. Tags are pushed to GitHub (private). |
| Tasks and reminders run in the conversation they were made in | Live (v0.1.8) | |
| Home time zone declared and asserted, `ncl timezone`, zone line in prompts | Live (v0.1.10) | |
| Time-zone work for travelling: task anchors, quiet hours, console field, calendar-driven prompt | Designed | `docs/time-zones.md`. Needs your calendar source decision. |
| Chat channels (Telegram first) | Not started | The release also builds the channel declaration, `.env.template` and `hive channel-secret` (a OneCLI wrapper). Biggest single gap for usefulness. |
| Declared agents (additive reconcile on every apply, asserted by verify) | Live (2026-11-24) | `hive-agents-reconcile.mjs`; keyed by folder; undeclared groups reported, never deleted. |
| SSH entry (per-key restricted keys in a root-owned file; `hive-chat` for a terminal chat) | Live (2026-11-24) | `files` key live on `nanotest`; no `chat` key declared yet. Operator login moves to Tailscale SSH (not yet enabled). |
| Concierge (`hive/concierge` template, requests, `scripts/hive requests`, `setup-status`, `hive-concierge` skill) | Live on `nanostage` (2026-11-25) | Answers through the CLI chat on the real model (cheap model via PrefixRouter and the owner's Ollama key); asks for details before it files a request. Not declared on `nanotest`. |
| Staging tenant `nanostage` (own account, inference stack, NanoClaw; concierge; no vault) | Live (2026-11-25) | Applied, verified, provider key added by the operator; first real conversation done. `docs/staging.md`. |
| Shims: `_host` convention, server-then-name order, checker, adherence test, `request-capability` and `hive-add-shim` skills; Pi agents are offered their granted shims (hive-v0.1.12) | Live on `nanostage` (2026-11-26) | First real shim: `backup/now`, a system shim shipped in hive-infra and granted to the concierge, which can then take a backup on request (local, and off-site when the tenant has one). Reconcile grants declared `shims:` and restamps agents behind their template. |
| Nightly updates with rollback; reports and escalation channel | Designed (2026-11-24) | `decisions.md`; build order: concierge, staging, nightly runner. |
| Inbound credential-verifying and stripping proxy (for webhooks) | Roadmap, not designed | `operator-todo.md`. Until then channels use outbound-only transports. |
| Agent groups and wirings | Manual | Created with NanoClaw's `ncl`; I found no Ansible declaration for them. A rebuilt host would need them recreated by hand. |
| Persona, includes from the instance directory, lease gate, file exchange | Designed | `docs/portable-agents.md`. Items 4 to 7 await discussion. |
| The agent calling `ask` as a tool | Not started | `ask` exists on the seeker socket; the fork has no tool for it yet. |
| Slimmer system prompt (about 29 KB now) | Not started | Wait for real request captures. |
| Reachy Mini as Lumen's body (voice channel, camera, attention, wake judge, motion governor) | Designed; partly built, not on the robot (2026-12-23) | `docs/reachy.md`. Robot-free code is built and simulator-tested in `dm-j/lumen-reachy` (`dev`); nothing has touched the robot. Hard requirement: the robot owns its physical limits. Roadmap and what is left: `docs/reachy-roadmap.md`. Image handling in the Pi provider is **live** (hive-v0.1.19 to v0.1.21; `docs/lumen-vision.md`). |

## 4. Vault and memory

This is where most of the recent work went. The vault is a Syncthing-synced Obsidian vault; every agent writes to it, one manager is allowed to write knowledge.

| Part | State | Notes |
|---|---|---|
| Roles map (folder names are data, rendered by Ansible, asserted by verify) | Live | |
| Transcript sidecar: every conversation recorded with block ids, per writer and per day | Live | Writers are `{server}-{user}-{agent}`, e.g. `hive-nanotest-lumen`. |
| Search (qmd with local embeddings) | Live | Transcripts are deliberately **not** searched yet. |
| Seeker: `brief`, `search`, `read` | Live | The briefer re-ranks facts first, cites precisely, and validates every sentence. |
| **`ask`** (cited answers, `detail` levels, free-text `ask_as` perspective) | Live (v0.6.7) | Works on the real vault, about 4 of 5 live runs on the first try; the cheap model sometimes fails after 5 rejected submissions. |
| Vault manager (single writer) with the page compiler | Live but **paused** | Un-pausing is your decision. |
| Move and rename that rewrites links; case and dash hygiene; incoming-links tool; blind-link finder | Built, CLI only | The nightly name fixer runs only when the manager is unpaused. |
| Fact model: one fact per file, supersession, stage-then-commit compile, held conflicts, no schedules as facts | Built, dormant | `MANAGER_COMPILER=facts`. Real-model tests passed on real notes. |
| Entity pages generated from facts; entity agent | Built, dormant | Nightly at 05, facts mode only. |
| Nightly judge for conflicts between facts | Built, dormant | Nightly at 04, facts mode only. Found a planted conflict and no false ones in 7 other pairs. |
| **Daily digests of a host's own agents** (memory variant, append-only, `^001` ids, noise filter) | Built, dormant | `digest: true` on a deployment turns it on. 12 of 12 on the retrieval test (one day, 12 questions). |
| Weekly, monthly, quarterly, yearly rollups | Designed | `digest-pipeline.md`. Needs the daily digests running first. |
| Sealing days with a ledger and a grace period | Designed | Today a day is "final" once local midnight has passed. |
| Transcripts in search and citations | Not started | Needs staged indexing; earlier bulk indexing caused briefing timeouts. |
| Importing the existing curated vault into the new compiled model | Not started | The Option A/B decision is open. |
| Citation-support verifier (does the cited text support the claim) | Not started | Citations resolve; support is not checked. |
| Attention file (Now / Soon / Back Burner) | Designed | |
| Privacy page (`docs/privacy.md`) and the split-vault design (`docs/split-vault.md`: the vault on the owner's own machine behind a scoped, logged, revocable API) | Written (2026-11-26); split vault not built | Tenant-held backup keys, per-tenant capture and guard exceptions, audit trail and encrypted volumes are listed there with their status. |
| Management page (`hive-console`) | Built, not deployed | Local repo only; independent security review due before real use. |

## 5. Operations

| Part | State | Notes |
|---|---|---|
| `scripts/hive verify` | Live | Last result `VERIFY: PASS` (2026-11-26, after hive-v0.1.12 and the on-demand backup). Asserts pins, containers, isolation, config, prompts in the build. |
| Pinned builds (tag and commit, both checked) | Live | |
| Release process and three skills (release, add-channel, sync-upstream) | Live | Release log is append-only. |
| Everything is pushed to GitHub remotes | Yes (2026-11-25) | `hive-infra`, vault tools (v0.6.7), fork (`hive` and all `hive-v*` tags), console. All private. Sources on the live host still use local paths; a blank machine fetches them over HTTPS once the repos are public (`docs/blank-to-agent.md`). |
| Blank machine to conversing agent (`docs/blank-to-agent.md`, `scripts/install-hive.sh`, skill `hive-install`) | Written, not run on a blank machine | The first run (a sacrificial desktop, 2026-11-26) is the proof. Installer flow tested with stand-ins; every component ran on a staging tenant. Needs the three repositories public, or a read-only GitHub token. Unattended OS install and API-driven provider key are designed, not built (`operator-todo.md`). |
| Debug capture of inference traffic | On by your decision | Re-check at the end of each task. |

## 6. What a blank-computer deployment needs from you

In order, and honestly:

1. **Prerequisites.** Debian 13, `ansible-core`, this repo, and the source repos at the paths in `group_vars` (see the gap above), plus temporary sudo.
2. **Describe it.** Host and deployment entries in `host_vars` (account, ports, vault map, `transcript_groups`, home zone).
3. **Dry run, apply, verify.** This builds the host, the inference stack, the fork and the vault services. The Syncthing admin password is generated and only its hash is stored.
4. **Secrets, by hand.** Provider and channel keys into OneCLI (never a `.env`; channel tokens use OneCLI's URL-template injection), PrefixRouter tokens, the NanoClaw `.env` for connection settings and dummy placeholders only (a `.env.template` is planned), the age backup key (kept off the machine). No secrets live in the repo.
5. **Persona and agent group.** Persona from `~/hive-private/`, group and wiring through `ncl`. This is the part least automated today.
6. **Vault.** Pair a Syncthing peer, or let it start empty.
7. **Switch things on, one decision each.** Un-pause the manager, set `manager_compiler: facts`, set `digest: true`, add a channel. Each is a single declared setting plus verify.

## 7. What I would build next, in order of "makes the agent more useful"

1. **A real channel (Telegram).** Without it the agent is a terminal toy. Includes who may talk to it.
2. **Turn the memory loop on.** Unpause the manager with `digest: true`, then facts mode, after deciding how the existing vault relates to the compiled wiki (Option A/B).
3. **Transcripts in search**, staged, so the briefer and `ask` can reach what was said and not only what was compiled.
4. **A fork tool so the agent can call `ask`.**
5. **Time zones for travel**, then **images**, then **portability** and the **management page**.
6. **Housekeeping that blocks a clean rebuild**: push repos and tags to remotes, declare agent groups in Ansible, apply the NTP fix.

## 8. Caveats on this document

* "Live" means applied and verified on `hive`/`nanotest`. It is a single host and a single tenant, so multi-host behaviour (partitions, rejoining) is designed and unit-tested, not exercised.
* Model quality claims come from a cheap model on small tests: four briefs, 12 questions, one day of transcript. They show direction, not production reliability.
* I did not run this on a blank machine. The "blank computer" description comes from the roles, the setup walkthrough and the verify checks, plus the one proof run of a second deployment (`nanotest2`) recorded in the walkthrough.
