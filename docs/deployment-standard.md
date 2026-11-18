# Deployment standard and component register

Why this exists: components accreted faster than their discipline during early exploration (hand-run scripts, a dev
checkout as the source of truth, hand-built images). This page is the bar for anything that runs on a Hive host, and
the register that keeps sprawl visible.

## The rules
1. **Source.** Anything that runs is built from a pinned commit of a repo that has a remote, using a lockfile and
   digest-pinned base images. No running from a working copy.
2. **Declared.** Anything that runs is declared in Ansible, and `scripts/hive verify` asserts what the declaration
   promises (state, isolation, permissions), not just that a service is up.
3. **Optional means dormant.** Optional components are off by default, install nothing while off, and `verify` asserts
   they are ABSENT when off (a deployment that is not opted in has no socket, unit or container).
4. **No orphan scripts.** A spike script either becomes a smoke test inside a repo or is deleted. Nothing deployable
   lives only in a home directory.
5. **Recorded.** Every decision that shapes a component goes in `docs/decisions.md`; every component has a row below
   (what and why, source, who deploys it, who verifies it, how to remove it).
6. **Few repos, clear boundaries.** New code goes into an existing repo unless it has a different upstream, a different
   audience, or a different release cadence. Today: `hive-infra` (how this host is deployed), `hive-vault-tools` (what
   runs for the vault, with its design docs), `hive-nanoclaw` (a fork with an upstream), `PrefixRouter` (a general tool).
   Pins are release tags for readability plus the commit hash as the guard. Revisit merging `hive-infra` and
   `hive-vault-tools` only if the pin routine becomes tiresome; the argument for keeping them apart is reuse of the
   tooling by someone who is not deploying this host's inventory.
7. **Privacy trade-offs are named.** Where a component makes something operator-readable (see the embedding worker),
   the drawback is written down next to it and the default is the private option.

## Component register
| Component | What and why | Source | Deployed by | Verified by | Remove with |
|---|---|---|---|---|---|
| Accounts, rootless Docker | one Linux user per deployment, its own Docker | this repo | `hive_account`, `hive_rootless_docker` | verify (deployment play) | not removed (never deletes users) |
| Syncthing + vault folder | replicates the vault between machines | upstream package | `hive_syncthing` | verify (deployment play) | `syncthing: false` |
| Vault Manager sentinel | marks the single designated vault manager | this repo | `hive_vault_sentinel` | verify | `vault_manager: false` |
| Loopback guard | restricts tenant loopback ports to their owners | this repo | `hive_loopback_guard` | verify (blocked-user probe) | clear `hive_inference_stacks` |
| Node.js (pinned) | runtime for host services | nodejs.org tarball, SHA-256 | `hive_node` | verify | n/a |
| OneCLI | credential-injecting gateway, per deployment | upstream image by digest | `hive_onecli` | verify (inference stack) | remove from `hive_inference_stacks` |
| PrefixRouter | model routing container, per deployment, no route out | `dm-j/PrefixRouter` @ pinned commit | `hive_prefixrouter_code`, `hive_prefixrouter` | verify (inference stack) | remove from `hive_inference_stacks` |
| OneCLI backups | encrypted backups of OneCLI | this repo | `hive_backup` | verify (when keys set) | empty recipients |
| Vault tooling artifacts | pinned source, embedding model, image tarball (built once) | `hive-vault-tools` @ pinned commit | `hive_vault_host` | verify (tarball checksum) | no search/host-embedding tenants |
| **Vault search service** | qmd + embedding gateway: semantic search over a deployment's vault; internal network only, vault read-only | `hive-vault-tools` @ pin | `hive_vault_services` | verify (services play) | `search: false`, then apply |
| Embedding worker (host) | shared CPU embedding, one socket per opted-in tenant. **Operator can read host-mode tenants' note text** | `hive-vault-tools` @ pin | `hive_embed_worker` | verify (embedding play) | `embedding_mode: user`, then apply |
| **Seeker** | read-only briefing API on a private Unix socket (`~/vault-services/api/seeker.sock`); vault read-only; reaches PrefixRouter and, if on, search | `hive-vault-tools` @ pin | `hive_vault_services` | verify (services play) | `seeker: false`, then apply |
| **Vault manager** | the single vault writer (ingest, compile, conflict maintenance); needs `vault_manager: true`; **deployed paused** (`manager_paused: true`, a file in a directory it can only read); history in `~/vault-services/manager/git` | `hive-vault-tools` @ pin | `hive_vault_services` | verify (services play: state matches the declaration, heartbeat fresh) | `manager: false`, then apply (history is kept) |
| Off-box embedder, tunnel | optional: embeddings from another box over Tailscale | designed in `hive-vault-tools/docs` | **not built** | none | n/a |

Open items against the rules: `hive-vault-tools` has no GitHub remote yet, so its pin is a local path; the off-box path is
unbuilt; NanoClaw (the `hive` branch with shims) is built and tested but not yet deployed.

## Adding a component
Write the register row first. If it cannot name its source, its Ansible role, its `verify` assertion and its removal
path, it is not ready to run.
