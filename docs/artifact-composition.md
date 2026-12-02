# Build once, centrally; tenants consume (design)

Status (2026-12-02): **designed, not built.** Decided with the operator in discussion; nothing here exists as code yet. Each step in "Build order" says what is
testable where. Read with `docs/nanoclaw-release-process.md` (how changes reach the fork) and `docs/channels.md` (how a channel is reviewed).

## The rule

Everything a tenant runs is built **once, on `hive-host`**, from root-owned inputs, and saved as a root-owned, checksummed artifact keyed by its inputs. A tenant
**declares what it wants** and receives the matching artifact. No tenant runs a package manager, a compiler or a container build, and none needs the network to do so.
`verify` asserts that what a tenant runs is the artifact its declaration names.

## What is built where today (read from the fork and the roles, 2026-12-02)

| Artifact | Built | Contains | Channel adapters? |
|---|---|---|---|
| Agent container image | **Central** (`hive_nanoclaw/tasks/image.yml`): once per pinned commit by `hive-host`, saved as `/opt/hive/images/hive-nanoclaw-agent-<c12>.tar`, loaded by each tenant | System packages, global CLIs from `container/cli-tools.json`. The agent runner source is mounted read-only at run time ("never baked in") | No |
| Vault-tools images | Central (`/opt/hive/images`) | Search, seeker, manager | No |
| **NanoClaw host runtime** (`node_modules` + `dist`) | **In every tenant** (`hive_nanoclaw/tasks/tenant.yml`): `pnpm install --frozen-lockfile` and `pnpm run build` in `~/nanoclaw`, as the tenant, with network | The host process, including `src/channels/` and its barrel `index.ts` | **Yes** |

The host runtime is the one place that breaks the rule: a tenant runs third-party install scripts, with network access, as the account that holds its own data.
Moving it to `hive-host` is the first build step. Channel composition (below) then needs no new mechanism.

## The artifact key

`key = sha256(format, base commit, Node version, platform, sorted adapter pins)`, where an adapter pin is `name@upstream-channels-SHA@package@version` from the
registry. A tenant with no channels has the base key. Tenants with the same declared set share one artifact. The key names the directory
`/opt/hive/runtime/<key12>/`, holding `runtime.tar`, `runtime.tar.sha256` and `RECORD.json`.

## Building a host-runtime artifact (on `hive-host`)

1. **Source.** The pinned base from `/opt/hive/nanoclaw/<c12>/repo` (already root-owned), copied to a scratch tree.
2. **Overlay each adapter** (deterministic, never a git merge): the adapter's files copied **from the recorded upstream `channels` SHA** (`git show <sha>:<path>`; never a
   branch tip), plus the one `import './<name>.js';` line appended to `src/channels/index.ts` if absent. Both are what the skill `add-<name>` declares (`nc:copy`, `nc:append`).
3. **Resolve once.** For each adapter, `pnpm add <package>@<version> --save-exact`, which resolves the adapter's transitive dependencies from the registry
   **now**, producing this set's `pnpm-lock.yaml`. Install scripts stay limited to the existing `onlyBuiltDependencies`; `minimumReleaseAge` stays on.
4. **Install and build** from that lockfile with the pinned Node (`/opt/hive/node/current`): `pnpm install --frozen-lockfile`, `pnpm run build`.
5. **Record** in `RECORD.json`: base tag and commit, adapter pins, Node version, **sha256 of the resolved `pnpm-lock.yaml`**, sha256 of `runtime.tar`, the list of packages the
   set adds over the base lock (with which have install scripts), and the build time. A **new key stops for the operator** at the dry run, which prints that package list; the apply
   needs their go-ahead as always.
6. **Reuse.** A later build of the same key reuses the recorded lockfile with `--frozen-lockfile`, so it can only reproduce what was recorded; a missing or mismatching hash is a failure, not a re-resolve.

## What the tenant does

* Declares `nanoclaw_channels` (and later `cli_tools`) in its tenant file (`/etc/hive/tenants.d/<name>.json`). Ansible computes the key; `hive-host` builds the artifact if it is missing.
* Verifies the tarball checksum, unpacks `dist/` and `node_modules/` over its checkout, and runs **nothing** from a package manager. `data/`, `groups/`, `.env` and the working tree stay in
  place; the checkout is still detached at the base commit.
* An adapter with no token stays dormant (a rule of the add-channel review), so declaring a channel does not by itself connect anything.

## Updating and rolling back

* **Base moves** (`hive-release`): the pin changes, so every key in use is a new key. `hive-host` rebuilds each once; tenants take theirs at the next apply. Step 3 resolves again, so a base
  bump can change an adapter's transitive versions: the dry run shows the package diff against the previous record.
* **Adapter moves** (a new recorded SHA or version): a new key for the tenants that declare it; others are unaffected.
* **Rollback** re-pins the previous base and adapters. The previous artifact directory stays on disk (the current and the previous are kept), and its recorded lockfile makes it reproducible.

## Verify

For each tenant: the declared set maps to a key; `/opt/hive/runtime/<key12>/runtime.tar.sha256` matches the tarball and `RECORD.json`; the tenant's installed `pnpm-lock.yaml` hash equals the
recorded one; `src/channels/index.ts` imports exactly the declared adapters; the checkout is at the base commit with tracked files unmodified.

## What the recorded hash does and does not give

It **does**: make every tenant on a key byte-identical; make a later build of that key reproduce the recorded lockfile instead of re-resolving; let `verify` detect any drift; and show the
operator exactly which packages a channel adds before a tenant takes it.

It **does not** make the transitive dependencies *reviewed*. The hash records what was resolved the first time (trust on first use). The reviewed parts are the adapter source at its recorded SHA, the
exact adapter version, and the printed package list with install scripts; the rest of the tree is what the registry served that day, held back only by `minimumReleaseAge` and the install-script allowlist.
If that is not enough for a given channel, commit its resolved lockfile (the hash and the file) into this repository after reading the diff, and the build then uses the committed lock
(a stricter mode that costs one review per set).

The record lives only on the host. A **rebuilt host re-resolves**, so its transitive versions may differ from the old host's; committing the lockfile avoids that.

## Channels become data

The registry rows in `docs/channels.md` become machine-readable (for example `channels/registry.yml`: name, upstream SHA, package@version, hostnames, token placeholder key, reviewer, date) so
Ansible can read them; the markdown stays the human view. `scripts/hive tenant channel add <tenant> <channel>` (later) edits the tenant file deterministically, creates the dummy placeholder and the
wiring, runs `channel-secret` for the token (OneCLI, never a file), and applies after the operator's go-ahead. The concierge's `channel` request tells the admin which command to run.

## Not decided, and risks

* **Where the first channel's adapter source is fetched at build time** (the public upstream at the recorded SHA, checked by content address) and whether `container/skills` that a channel brings change
  the agent side (they would mean an image or a mounted-skills variant). Check against the fork's `add-telegram` skill when building step 3.
* **Native modules** (`better-sqlite3`) must be built with the Node and architecture the tenants run: one pinned Node on one machine makes that true; a second architecture would need its own key.
* **Disk**: one artifact per distinct set, current plus previous kept. Small at a handful of tenants.
* **Builder trust**: `hive-host` already builds the agent image with the same exposure. It must not hold tenant data or secrets.
* **Never run anywhere.** Ansible and Docker were not available while this was written; every step is untested until the first real host.

## Build order

1. This document, and the decision row in `docs/decisions.md`. (done)
2. Host runtime built centrally for the **base key only** (no channels): a `hive_nanoclaw` task file builds and records it; tenants unpack it instead of building; verify asserts it. Key computation is pure and unit-testable anywhere;
   the build needs a Linux host with Ansible.
3. Channel overlays keyed by adapter pins, starting with one channel (Telegram, from a recorded SHA, as `hive-add-channel` already requires), with the registry as data.
4. `scripts/hive tenant channel add`, then the concierge request mapping.
5. `cli_tools` image variants, only when a tenant needs one.
