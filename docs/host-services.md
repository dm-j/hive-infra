# Host services: PrefixRouter, host OneCLI, Node.js

Host-level platform services run under the unprivileged host service user
`hive-host`, separate from `david` (operator) and from every tenant
deployment account. Tenants never get access to this account, its credentials
or its files. Design basis: architecture v0.5 sections 3, 10, 11.

## Scope change (decided 2026-11-15): users fund their own inference

The first design (architecture v0.5) had a host PrefixRouter and host OneCLI
holding the *operator's* provider keys as the funding and accounting point for
tenants. The decision is now that **inference is never platform-funded for other
users: each user configures their own inference secrets, since they pay for
them. The operator funds only their own deployments.**

What follows from that:

* With a different key per user there is little to share: pooled routing buys
  nothing and a shared cache would mix tenants' prompts. The natural shape is
  **one inference stack per deployment**, inside that deployment's own account
  (the user's OneCLI holds their keys; a PrefixRouter in the same account routes
  to the providers through it). Isolation then comes from the OS account
  boundary and the loopback guard, as for Syncthing.
* **Per-deployment PrefixRouter tokens and their delivery to tenant gateways
  mostly disappear**: the router is the tenant's own, and the guard restricts
  its port to that account. (Token authentication stays available as defence in
  depth.)
* The host-level sealed ledger is no longer a billing mechanism. Per-tenant
  usage records, if wanted, belong to that tenant; operator-side visibility is
  optional.
* **Open question:** the stack built under `hive-host` (OneCLI v1.45.0 and
  PrefixRouter) was written for the host. Either every deployment, including
  the operator's `nanotest`, gets its own stack and the `hive-host` one is
  retired (uniform, recommended), or the host stack is kept to serve only
  operator-owned deployments. The roles take the account and ports as
  parameters, so either is a modest change; ports and compose project names
  must be allocated per instance.
* Optional shared local inference (for example Ollama over Tailscale) remains a
  possible host service, offered as an endpoint tenants may list; the operator's
  hardware, so not billed to anyone.

The sections below describe the host stack as built; read them with this change in mind.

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

## PrefixRouter deployment (role `hive_prefixrouter`)

* Runs as the user service `prefixrouter.service` of `hive-host`
  (`node --use-env-proxy cli.js serve`), hardened (`NoNewPrivileges`,
  `PrivateTmp`, `ProtectSystem=strict`, read-only home except
  `~/prefixrouter-data`, no address families beyond IP and Unix sockets).
* Code: **pinned to one commit** of branch `hive` (currently `hive-v0.2.0`,
  `91c65b6`), fetched with a **read-only deploy key** generated on the host
  (private half never leaves it) and GitHub's published SSH host keys (fetched
  over TLS from GitHub's API, so the first connection is not trusted blindly).
  To upgrade: change `hive_prefixrouter_commit` / `_tag` in
  `roles/hive_prefixrouter/defaults/main.yml`, dry-run, apply (restarts the service).
* State in `~/prefixrouter-data/` (mode 0700): `config.json` (managed; **no provider
  keys**), `tokens.json` (hashes), `logs/`, `ledger/` (0750; only `ledger/sealed/`
  is meant to be replicated), `onecli-ca.pem`, `env`.
* **Authentication is on** (`auth.mode: token`) and the router listens on
  `127.0.0.1:8787` only. With no tokens issued every request gets 401
  (fail-closed). Issuing per-deployment tokens and delivering them to each
  tenant's egress gateway is the next step.
* **Outbound through OneCLI:** `HTTPS_PROXY=http://x:<agent token>@127.0.0.1:10255`
  and `NODE_EXTRA_CA_CERTS` (the gateway CA, fetched by the role from OneCLI
  and refreshed if it changes). Local backends bypass via `NO_PROXY`.
* **Fail-closed on the credential:** the unit has
  `ConditionFileNotEmpty=~/prefixrouter-proxy.env`, so PrefixRouter will not
  start until the operator provides the OneCLI proxy credential (it would
  otherwise bypass OneCLI). Verification asserts it is stopped in that state.

### Operator steps to bring it up

1. **Deploy key.** Add the host's *public* key as a **read-only** deploy key
   on `dm-j/PrefixRouter` (GitHub: Settings, Deploy keys, leave "Allow write
   access" unticked). The key is printed by `scripts/hive apply --tags
   prefixrouter` ("PENDING: add the deploy key...") or
   `sudo cat /home/hive-host/.ssh/prefixrouter_deploy.pub`. Then
   `scripts/hive apply --tags prefixrouter` deploys the pinned code.
2. **OneCLI agent and keys.** Open the OneCLI dashboard through the SSH tunnel,
   create an agent `prefixrouter`, enter the provider keys there (never
   through provisioning or an assistant), grant them to that agent.
3. **Proxy credential.** `scripts/hive prefixrouter-proxy` reads the agent
   token silently, writes `HTTPS_PROXY=...` to `~hive-host/prefixrouter-proxy.env`
   (0600) and restarts the service. `scripts/hive verify` lists any step still
   pending.

## Ledger and accounting layout

The router's ledger directory (`ledger.dir`, owned by `hive-host`) holds
`active/` (never replicated) and `sealed/` (the only part to replicate, to the
operator-owned accounting collector over a separate Syncthing folder, never an
agent vault; architecture v0.5 11.3). Importers de-duplicate by `eventId`.
Costs are estimates, not invoices. Provisioning must create the directory
outside any tenant-accessible path, mode 0750.

## Host OneCLI (built 2026-11-15)

**Status: deployed** as v1.45.0 under `hive-host`, behind the loopback guard (role
`hive_onecli`, details at the end of this section). The research and reasoning
follow.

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
6. **Proxy port.** Only PrefixRouter's `npm run serve` script pointed at 10254
   (OneCLI's *dashboard*); the `./prefixrouter` wrapper already used the
   gateway port 10255. Fixed on the `hive` branch (`hive-v0.2.0`), and the role
   sets the proxy explicitly.
7. **Port collisions.** Each OneCLI instance defaults to 10254/10255/5432.
   Tenant deployments run their own, so ports (and compose project names) need
   per-instance allocation, as for Syncthing.
8. **Image pinning.** Pin images by version tag at least; pinning by digest is
   better and is still to be decided.

### Decisions (2026-11-15)

* **Version v1.45.0**: NanoClaw's sanctioned pin, two containers. It has no
  dashboard login in local mode, so it is deployed only behind the loopback
  guard (the role refuses to deploy unless both ports are guarded).
* **Operator access to the dashboard: SSH tunnel, operator only** (see below).

### What the role does (`hive_onecli`)

* Runs a Docker Compose project (`onecli`) under `hive-host`'s own rootless
  Docker, managed as the user service `onecli.service`
  (`systemctl --user` as `hive-host`). `stop` keeps containers and volumes.
* Vendors upstream's compose file (Apache-2.0) as a template, with deliberate
  changes noted in its header: **images pinned by digest** (OneCLI
  `1.45.0@sha256:d017...`, Postgres `18-alpine@sha256:b697...`; multi-arch),
  **Postgres not published** on the host, **database password required**
  (generated), ports fixed to `127.0.0.1`, `no-new-privileges`.
* Generates `~hive-host/.onecli/.env` **once** (mode 0600, by `hive-host`):
  `POSTGRES_PASSWORD` and `SECRET_ENCRYPTION_KEY`. Never rewritten, never in
  the inventory, Git, logs or arguments. **Back up `SECRET_ENCRYPTION_KEY`**
  (an operator task): losing it makes every stored secret unrecoverable. The
  file is readable only by `hive-host`, so the operator needs `sudo` (copy it
  with `sudo install -m 600 -o <operator> ...` rather than printing it). The
  key alone is not a full backup: the secrets live in the Postgres database,
  which needs its own dump; keep dump and key apart. A scheduled, tested
  encrypted dump is not built yet.
* Ports: dashboard `127.0.0.1:10254`, gateway proxy `127.0.0.1:10255`,
  guarded to `hive-host` (+ root + operators). Verified: `nobody` and
  `nanotest` time out; `hive-host` and the operator connect.
* `scripts/hive verify` checks: service active, both containers healthy,
  images pinned by digest and no `latest`, no database port mapping or
  listener, secrets file private, ports loopback-only, dashboard answers, and
  the guard probes.

### Using the dashboard (operator)

```bash
ssh -L 10254:127.0.0.1:10254 hive      # from your own machine; then open
# http://127.0.0.1:10254
```

You connect as `david`, which the guard allows. In v1.45.0's local mode there
is no login (single local admin). **Not done yet (operator steps):** create a
`prefixrouter` agent, enter the provider keys (directly, never through
provisioning or an assistant), grant them to that agent, and put its access
token in PrefixRouter's protected environment file.

### Upgrading OneCLI

Change `hive_onecli_version`, `hive_onecli_image` and, if needed, the Postgres
image **and their digests** in `roles/hive_onecli/defaults/main.yml`; re-check
the vendored compose file against upstream's for that tag; dry-run; apply (the
service reloads and recreates only changed containers).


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
| PrefixRouter role (`hive_prefixrouter`) and user service | Built and applied up to the two operator steps: deploy key on GitHub, then the OneCLI proxy credential (see below). Fails closed: stays stopped without the credential |
| Host OneCLI role | Not started (install method undecided) |
| PrefixRouter `hive` branch: bind address, private debug dump, token authentication | Done, tests pass as `hive-host` with no network (commit `2b29380`) |
| PrefixRouter `hive` branch: sealed ledger | Done, tests pass as `hive-host` with no network (commit `57ec8ab`) |
| PrefixRouter `hive` branch: outbound proxy wiring (`hive-v0.2.0`) | Done |
| PrefixRouter `hive` branch: SQLite identity columns | Not started |
| Per-deployment PrefixRouter tokens and delivery to tenant gateways | Not started (until then every request is refused: 401) |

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
