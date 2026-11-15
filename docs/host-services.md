# Host services: PrefixRouter, host OneCLI, Node.js

Host-level platform services run under the unprivileged host service user
`hive-host`, separate from `david` (operator) and from every tenant
deployment account. Tenants never get access to this account, its credentials
or its files. Design basis: architecture v0.5 sections 3, 10, 11.

## Layout

| Item | Where | Owner |
|---|---|---|
| Host service user | `hive-host` (uid/gid 1100, home `/home/hive-host`), declared in `hive_host_users` | itself |
| Node.js (pinned, official) | `/opt/hive/node/node-v<ver>-linux-<arch>/`, `/opt/hive/node/current` link | root |
| PrefixRouter checkout | pinned branch/commit of `dm-j/PrefixRouter` branch `hive` (to be provisioned) | `hive-host` |
| Host OneCLI | to be decided (see below) | `hive-host` |

## Node.js

Debian 13 ships Node 20; PrefixRouter (uses `node:sqlite`) and NanoClaw need
22 or newer. Hive installs the official tarball, pinned by version and
SHA-256 (per CPU architecture: x64 for this server, arm64 for the Reachy Pi),
root-owned under `/opt/hive/node`. Current pin: **v24.22.3** (the "Krypton"
LTS line). To upgrade: change `hive_node_version` and both checksums in
`roles/hive_node/defaults/main.yml` (take them from
`https://nodejs.org/dist/v<version>/SHASUMS256.txt`), dry-run, apply. Services
follow the `current` link; old versions stay on disk until removed by hand.

## PrefixRouter (what was learned from the repository, 2026-11-15)

* Node program, **no npm dependencies**; `node cli.js serve`, default port
  8787; reads `config.json` (auto-created from `config.default.json`, may hold
  keys); writes daily JSONL logs (5 days retained) and a SQLite `usage.db`.
* Routes by model-name prefix to Anthropic/OpenAI/Ollama/LM Studio, with
  fallback chains, circuit breaker and named roles.
* Its start script sets `HTTPS_PROXY=http://127.0.0.1:10254`, a local
  credential-injecting proxy (OneCLI). So provider keys can live in the host
  OneCLI and never in PrefixRouter's own config.
* **Gaps against the architecture**, to be closed on the `hive` branch of the
  PrefixRouter repo (not in Ansible): it listens on all interfaces; it has no
  caller authentication (attribution headers such as `x-agent-group` are
  caller-supplied and forgeable); its logs are rotated away, not sealed
  append-only segments (v0.5 section 11.3); only a macOS launchd installer
  exists (Hive needs a hardened systemd unit); its own roadmap notes a proxy
  credential leaking through container process arguments, to be understood
  before go-live.

## Host OneCLI

Holds the *operator's* inference-provider secrets for PrefixRouter. It is not
the tenant OneCLI (each agent deployment has its own, owned by the agent's
owner, holding that agent's external-service secrets and not handling
inference). Install method and runtime (container or not, and whether it
needs rootless Docker under `hive-host`) are still to be decided; `hive-host`
already reserves a subordinate-ID range in case.

Provider keys are entered by the operator directly into OneCLI, never passed
through provisioning, the inventory, logs or an AI assistant.

## PrefixRouter branch policy

Work for Hive lives on branch `hive` of `dm-j/PrefixRouter`, so `main` is not
affected. The branch carries only what Hive needs; see `docs/HIVE.md` on that
branch. Provisioning pins a commit of `hive`, not a moving branch tip.

## Status

| Piece | State |
|---|---|
| `hive_node` role, `hive_host_users` / `hive-host` | Written, dry-run clean; applied only after approval |
| PrefixRouter role and systemd unit | Not started |
| Host OneCLI role | Not started (install method undecided) |
| PrefixRouter `hive` branch changes (bind address, authentication, ledger) | Not started |
