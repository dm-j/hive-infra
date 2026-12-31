# Joined vaults: a second tenant with a full copy of an existing Hive root

Written 2026-12-28. **Built and merged to `main` 2026-12-28, unit-tested and linted; never applied.** First use: a `hermes` tenant that runs Hermes Agent
next to Lumen and shares Lumen's memory. Nothing here is specific to Hermes; a second NanoClaw tenant joins the same way.

## The rules (operator, 2026-12-28)

* **Any number of tenants may hold a full copy of one Hive root.** Syncthing keeps the copies the same. This already works by design: every file
  has one writer (`docs/portable-agents.md`, decision 2026-11-16), so Syncthing has nothing to merge.
* **A joiner manages only its own digests.** Its transcripts and digests are named for its own writers (`hive-<tenant>-<agent>`), so they never share
  a file with another copy.
* **The manager runs on the root's creator (today `lumen`), and only the manager modifies shared data** (entities, facts, knowledge, the registry,
  name fixes, the judge).
* **Every copy may add knowledge to the inbox** (`00-Inbox/<writer-id>/<submission-id>.md`). Only the manager processes it.

## The declaration

`scripts/hive tenant add` offers "3) join an existing one on this machine". It calls
`hive-tenant.mjs plan --vault join --join-tenant lumen`, which takes these from `lumen`'s declaration:

| Key | Joiner's value | Why |
|---|---|---|
| `owner.id` | the root's owner id, **no `create`** | `hive_root.yml` waits for `.hive/owner.json` to arrive by sync, and the wrong-root guard compares it |
| `syncthing_folder_id` | the root's folder id (`hive-lumen`) | the peers must hold one folder, not two |
| `vault_map`, `syncthing_vault_dirs` | the root's | one layout per root |
| `vault_of` | `lumen` | informational: `tenant list` and the plan summary show it |
| `vault_manager` | `false` | one designated writer per root; no sentinel |
| `manager`, `manager_scope` | `true`, `digests` | the manager service runs only its digests |
| `manager_paused` | `true` (always) | the digest runs while paused (`digest_when_paused`); nothing else does |
| `digest`, `digest_by_prefix`, `digest_when_paused` | `true` | its own agents' digests, including agents made later |

Its own account, rootless Docker, OneCLI, PrefixRouter, ports and Syncthing instance come from the allocator, as for any tenant. For a root on another
machine use `--join-owner own-<32 hex> --join-folder <folder id> --owner "<name>"` (`hive-tenant.mjs vaults` lists the joinable tenants here).

## What the roles do with it

* `hive_vault_services` accepts `manager: true` without `vault_manager` **only** with `manager_scope: digests`. That scope must not be the vault
  manager, must stay paused, and needs `digest` and `digest_when_paused`. A host-wide check refuses two `vault_manager: true` deployments with the same
  owner id.
* The digests-only manager mounts **the vault read-only**, plus **only** the digest folders writable: `daily`, `weekly`, `monthly`, `quarterly`,
  `yearly` and `registry/Questions` (open question 1, decided: kept). The folders are created first, tenant-owned, so Docker never makes a bind source.
* `verify` asserts this for a joiner: vault read-only, exactly those writable sub-mounts, pause file present, no sentinel. For the full manager it now
  also asserts that there are **no** writable sub-mounts.
* Syncthing and the Hive root's registration need no change: the registration is per host and tenant (`.hive/hosts/hive-hermes.json`).

## Steps for the `hermes` tenant (each with the operator's go-ahead)

1. `scripts/hive tenant add hermes`, choose 3 (join), then `lumen`. Dry run, then apply. The Hive root step **waits** until the two Syncthings are paired.
2. Pair `hermes`'s Syncthing with `lumen`'s for the folder `hive-lumen` (`vault-peer`), let it sync, then apply again. The wrong-root guard checks the
   owner id, and the registration appears.
3. Add the model key to `hermes`'s OneCLI, as for any tenant.
4. Until the Hermes runtime exists (next section), the tenant runs NanoClaw with its Concierge. Its transcripts and digests land as `hive-hermes-*`.

## Hermes as the runtime (designed, not built)

| Piece | Plan | State |
|---|---|---|
| Runtime choice | `runtime: hermes` in the declaration (or a recipe); `nanoclaw: false` | not built |
| `hive_hermes` role | pinned build; Hermes in a container on the egress-locked agents network, models via PrefixRouter, other egress via the account's OneCLI | not built; needs the facts below checked |
| Memory in | `hermes-memory` plugin (`dm-j/hermes-memory`, empty so far): a context engine that briefs from the tenant's own seeker socket and offers search, read and `ask`; Hermes' built-in memory off or scratch only | not started |
| Memory out | the transcript sidecar reads Hermes sessions (it reads NanoClaw's `v2-sessions` today; `transcript: true` asserts `nanoclaw: true`) | vault-tools change, not started |
| Inbox | the plugin writes submissions as the agent's writer id | not started |
| Channels | Telegram through OneCLI (token as a OneCLI secret, never in `.env`), a second bot while trying it | not started |
| Manifest, `verify`, release | Hermes version and commit pinned and asserted | not started |

Hermes facts to check before writing the role: an OpenAI-compatible base URL (PrefixRouter), where it keeps sessions and in what format, how a
persona is supplied, whether it honours `HTTPS_PROXY` and a custom CA, and what its own sandbox does.

### Trial build on `hive`, 2026-12-30 (`hermes-runtime` branch)

* The pins build: `hive-hermes:f97608f178d1-071ff54b76b4`, 4.3 GB, tarball in `/opt/hive/images`. Fetch the release alone (`depth: 1`): the history is over 1 GB.
* **File ownership: run the container without upstream's entrypoint**, as container root, with `HERMES_HOME=/opt/data` and `HERMES_ALLOW_ROOT_GATEWAY=1`.
  In rootless Docker container root is the tenant's account, so everything written belongs to it. With the normal entrypoint Hermes drops to uid 10000,
  which is a subordinate id on the host. The gateway started this way and stayed up (no channel, no network, no model).

## Open questions

1. **Decided (operator, 2026-12-28): the digest's "transcript changed" question stays as built.** It goes to
   `<registry>/Questions/digest-<date>-<writer>.md`, one file per writer and day, so it cannot collide. It is rare (a digest is made hours into the
   next day, so a late transcript change is unlikely) and the operator fixes such a day by hand.
2. **Untested:** whether the manager daemon writes anywhere else in the vault while paused (start-up, maintenance). The code says maintenance must not
   write while paused; a read-only vault would show any exception as a failing health check on the first apply. Watch it.
3. `lumen`'s manager is itself paused today (digests only), so inbox submissions from any copy wait until it is unpaused (decision C2 in `my-todo.md`).
