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

## Loopback guard (per-user restriction of local services)

Loopback (127.0.0.1) is shared by every account on the host, so a service
bound there is reachable by all of them; a login is then the only barrier.
The `hive_loopback_guard` role adds a second one: an nftables table of its own
(`inet hive_guard`, loaded by `hive-loopback-guard.service`; other firewall
configuration is untouched) that **silently drops connections to chosen TCP
ports from every user except root, the operator accounts
(`hive_operator_users`) and the port's owner.**

* Rules are derived automatically for each deployment's loopback Syncthing
  admin port (owner: that deployment's user). Other services are added in
  `hive_loopback_guards_extra`, e.g. the host OneCLI:
  `- { name: onecli, port: 10255, users: [hive-host] }`.
* Verified on 2026-11-15: before the guard, `nobody` and `hive-host` could reach
  `nanotest`'s Syncthing admin port (8384); after it they time out, while
  `nanotest`, `david` and `root` connect. `scripts/hive verify` repeats this
  check on every run (a blocked user must time out, the owner must not be
  blocked) and fails if the guard is down.
* The rule matches the user that opens the connection. Connections made from
  a rootless container are opened by that account's own rootless Docker
  processes, so they count as that account.
* Limits: TCP on loopback only. It does not restrict ports on external
  interfaces, and root can always connect.

## Ledger and accounting layout

The router's ledger directory (`ledger.dir`, owned by `hive-host`) holds
`active/` (never replicated) and `sealed/` (the only part to replicate, to the
operator-owned accounting collector over a separate Syncthing folder, never an
agent vault; architecture v0.5 11.3). Importers de-duplicate by `eventId`.
Costs are estimates, not invoices. Provisioning must create the directory
outside any tenant-accessible path, mode 0750.

## Host OneCLI (researched 2026-11-15; not yet built)

Holds the *operator's* inference-provider secrets for PrefixRouter. It is not
the tenant OneCLI (each agent deployment has its own, owned by the agent's
owner, holding that agent's external-service secrets and not handling
inference).

### What OneCLI is and how it installs

* Open-source credential vault plus a TLS-intercepting gateway: clients send
  requests through it as an HTTP(S) proxy and it injects the real credentials.
  Clients authenticate to the proxy with an access token (`Proxy-Authorization`)
  and must trust the gateway's own CA to accept the interception.
* **It runs as a Docker Compose project**, not a native package. The upstream
  installer (`curl https://onecli.sh/install | sh`) writes `~/.onecli/`
  (`docker-compose.yml`, `.env` mode 0600), pulls `ghcr.io/onecli/*` images and
  runs `docker compose up -d --wait`. Provisioning will not pipe a remote
  script into a shell: the role will place a vendored, pinned compose file and
  a generated `.env` itself.
* NanoClaw's `/add-onecli` skill pins **gateway 1.45.0** ("exactly"; CLI 2.11.0,
  SDK 2.2.1). Upstream is at 2.20.0.

| | v1.45.0 (NanoClaw's pin) | 2.20.0 (current) |
|---|---|---|
| Containers | Postgres + one `onecli` (dashboard 10254, gateway 10255) | Postgres, migrations, api 10256, web 10254, gateway 10255 (+ optional runner, ssh, slack) |
| Dashboard login | **None by default** ("local mode, single-user, no login"); or Google OAuth for teams | Built-in accounts (create your account) |
| Requirements | Docker Compose | Docker Compose 2.19 or newer |

### Findings that shape the design

1. **Shared-host exposure.** Everything is published on `127.0.0.1`, and
   loopback is shared by every account on this host (the same problem found with
   the Syncthing admin page). In v1.45.0 local mode the management side
   bypasses authentication entirely: any local process reaching the dashboard
   or gateway ports is the administrator. v2 has real accounts, but the proxy
   and dashboard are still reachable by every local user. Mitigation, needed
   for either version: restrict those ports to specific local users with the
   loopback guard (above), already built and verified.
2. **Postgres is published on `127.0.0.1:5432` with default credentials**
   (`onecli`/`onecli`) unless overridden. The role must remove that port
   mapping and set a random `POSTGRES_PASSWORD`.
3. **Secrets are generated on the host, once** (`SECRET_ENCRYPTION_KEY`,
   `BETTER_AUTH_SECRET`/`NEXTAUTH_SECRET`, `GATEWAY_INTERNAL_SECRET`,
   Postgres password): `.env` mode 0600, created only if absent, never in the
   inventory, Git, logs or command arguments. `SECRET_ENCRYPTION_KEY` must be
   backed up: losing it orphans every stored secret.
4. **Needs rootless Docker for `hive-host`** (system Docker is disabled by
   design). Done: the rootless Docker role now covers host service users and
   `hive-host` runs its own daemon (Docker Compose v5.7.0 available).
5. **How PrefixRouter will use it.** PrefixRouter goes out through the host
   OneCLI gateway: `HTTPS_PROXY=http://x:<token>@127.0.0.1:10255` plus
   `NODE_EXTRA_CA_CERTS=<gateway CA pem>` (the CA is downloadable from the
   gateway API, or read from its data volume). The operator creates a
   `prefixrouter` agent in the dashboard, stores the provider keys there, grants
   them to it, and places the agent token in a 0600 `EnvironmentFile` for the
   service (never in process arguments: see the roadmap leak noted above). The
   provider keys never touch PrefixRouter's config.
6. **PrefixRouter's own scripts point the proxy at port 10254**, which is the
   OneCLI *dashboard*; the gateway proxy is 10255. The `hive` branch must make
   the proxy URL explicit and configurable, not rely on that default.
7. **Port collisions.** Each OneCLI instance defaults to 10254/10255/5432.
   Tenant deployments run their own, so ports (and compose project names) need
   per-instance allocation, as for Syncthing.
8. **Image pinning.** Pin images by version tag at least; pinning by digest is
   better and is still to be decided.

### Open decisions

* Version: v1.45.0 (matches NanoClaw, smaller, but no dashboard login) or 2.x
  (login built in, larger, not NanoClaw's sanctioned version). Either needs the
  per-UID port restriction.
* How the operator reaches the dashboard (suggested: SSH tunnel as the
  operator only).

Provider keys are entered by the operator directly into OneCLI's dashboard,
never passed through provisioning, the inventory, logs or an AI assistant.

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
