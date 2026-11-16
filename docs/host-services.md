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
* **Gaps against the architecture**, closed on the `hive` branch of the
  PrefixRouter repo (not in Ansible) as follows:

  | Gap | State |
  |---|---|
  | Listened on all interfaces with no way to restrict it | Done: `--host` / `PREFIXROUTER_HOST` / config `host` (default unchanged) |
  | Wrote every OpenAI-shaped request body (prompts) to a fixed world-readable `/tmp/prefixrouter-last-request.json` | Done: opt-in via `PREFIXROUTER_DEBUG_LAST_REQUEST`, mode 0600. Found because the test suite failed for any account but the first to run it |
  | No caller authentication; attribution headers forgeable | Done (token mode): per-deployment token, verified `tenantId`/`deploymentId` in logs. **mTLS planned** |
  | Verified identity only in JSONL logs, not SQLite | Open: with the ledger change |
  | Logs rotated away after 5 days, not sealed append-only segments (v0.5 11.3) | Done: optional `ledger` (sealed segments, hash manifests, `ledger verify`). Open within it: segment signatures, price version on events, strict fail-closed mode |
  | Only a macOS launchd installer | Open: hardened systemd unit |
  | Roadmap note: a proxy credential leaking via container process arguments | Open: understand before go-live |

  Deploying with `auth.mode: "token"` also requires the router to be reachable
  only on loopback or a private network (the token is a shared secret).

## Ledger and accounting layout

The router's ledger directory (`ledger.dir`, owned by `hive-host`) holds
`active/` (never replicated) and `sealed/` (the only part to replicate, to the
operator-owned accounting collector over a separate Syncthing folder, never an
agent vault; architecture v0.5 11.3). Importers de-duplicate by `eventId`.
Costs are estimates, not invoices. Provisioning must create the directory
outside any tenant-accessible path, mode 0750.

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
| PrefixRouter `hive` branch: bind address, private debug dump, token authentication | Done, tests pass as `hive-host` with no network (commit `2b29380`) |
| PrefixRouter `hive` branch: sealed ledger | Done, tests pass as `hive-host` with no network (commit `57ec8ab`) |
| PrefixRouter `hive` branch: SQLite identity columns, hardened systemd unit | Not started |

## Running PrefixRouter's tests (development)

Tests run as `hive-host`, not the operator account, inside an empty network
namespace so the code under test cannot reach the internet or the LAN:

```bash
# one-time: hive-host holds a clone at ~hive-host/PrefixRouter (private repo,
# so it is updated from a git bundle until it has a read-only deploy key)
sudo unshare --net bash -c 'ip link set lo up && exec setpriv --reuid=$(id -u hive-host) \
  --regid=$(id -g hive-host) --init-groups env -i HOME=/home/hive-host \
  PATH=/opt/hive/node/current/bin:/usr/bin:/bin bash -c "cd ~/PrefixRouter && node test.js"'
```

Expected last line: `all tests passed`.
