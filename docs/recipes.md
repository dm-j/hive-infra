# Recipes: what a tenant runs, where it comes from, and the manifest that records it

Written 2026-12-13 (operator: "we don't just hope we remember what's in a tenant"). A **recipe** is a named, pinned combination of artifacts. A **manifest** is the per-tenant record of what is actually installed.

## The artifacts (what exists today)

| Artifact | What it is / for | Built where | Pinned by | Update by |
|---|---|---|---|---|
| **Agent container image** `hive-nanoclaw-agent:<c12>` | The sandbox every agent runs in (runtime, `bun`, `node`, agent runner). Same bytes for all tenants. Not changed by channels. | Once, on `hive-host`, tarball in `/opt/hive/images` | NanoClaw commit | `hive-release` skill: bump `hive_nanoclaw_version/commit`, apply |
| **NanoClaw host runtime** | The tenant's switchboard: channels (Telegram etc.), router, approvals, shims, starts containers. Where a "NanoClaw plus Telegram" recipe lives. | **In each tenant** from the pinned checkout (design: once on `hive-host`, `docs/artifact-composition.md`, not built) | NanoClaw commit (+ channel adapter SHAs when channels exist; none yet) | same |
| **Vault services image** `hive-vault:<c12>` | search (qmd), seeker, manager (digests, entities), transcript recorder, web of the vault | Once, on `hive-host` | vault-tools commit (and tag) | `hive-release`-style: tag, pin tag AND hash, apply |
| **Shims** (system shims shipped by hive-infra) | Host-side tools an agent may be granted (`backup/now`, `tenant/status`, `agent/list`) | hive-infra repo | file hash in the manifest; ceiling declared per tenant | change the file, apply |
| **Web page** (`hive-web`) | The tenant's browser page | hive-infra repo | file hashes in the manifest | change, apply |
| **Host services** | Node, restic, OneCLI image (by digest), PrefixRouter commit, Tailscale, Syncthing | host roles | `group_vars` / role defaults | change pin, apply |

## Recipes (named combinations; the first is the only one in use)

| Recipe | Contents | Used by |
|---|---|---|
| **hive-base** | NanoClaw `hive-v0.1.12` (`2d92376`) host runtime, no channels; agent image `2d92376947c8`; Hive shims; vault services `v0.6.12` | every tenant today (`maple`) |
| **hive-base + telegram** (not built) | hive-base host runtime + the Telegram adapter at a recorded upstream SHA, dependencies resolved once and the lockfile hash recorded; the channel's bot token is a OneCLI secret. Agent image unchanged. | first channel; `docs/channels.md`, `docs/artifact-composition.md` |
| **hive-base + agent tools** (not built) | an image variant only if a tool must run INSIDE the agent's container (a browser, python). Google Calendar as an MCP server or shim needs no new image. | when a tenant needs it; a catalogue entry pinned by digest (`docs/container-broker.md`) |

Rule: a new recipe is a row here (inputs, purpose, who uses it) in the same change that builds it.

## The tenant manifest

* Written by every apply, from the same variables that drove it: `/var/lib/hive-manifest/<tenant>.json` (root-owned, world-readable; the tenant and its Concierge can read it, nothing a tenant runs can change it). No secrets, no tenant content, no timestamps (an unchanged system rewrites an identical file).
* Contents: NanoClaw version, commit, agent image, host-runtime note and channel list; vault-tools version, commit, image, qmd version, which services are on, embedding mode, digest model; shim ceiling and the SHA-256 of every system shim shipped; each agent's folder, template, model and granted shims; the web page's port and file hashes; host pins that apply to it (Node, restic, OneCLI image digest, PrefixRouter commit).
* `scripts/hive manifest <tenant>` prints it; `--live` also compares it with what is really there (the checkout's HEAD, the loaded agent image, the running vault image) and exits non-zero on any difference.
* `scripts/hive verify` fails if the file on disk differs from what the declaration would write (edited by hand, or the declaration moved on without an apply).
* Known gaps: it records the DECLARED pins plus a few live probes, not an image-content inventory; the host runtime's resolved `node_modules` are not hashed (the design for central builds records a lockfile hash); installed-but-undeclared things (a hand-installed package inside an agent) are not seen. Channels will add their adapter SHA and lockfile hash here when they exist.

## Keeping them current
1. A pin changes in one commit (`group_vars`), with its release-log line. 2. Apply (the operator's go-ahead). 3. The manifest changes in the same apply and `verify` passes. 4. `git log -p` on the pins and `docs/release-log.md` answer "what changed and when"; the manifest answers "what is it now".
