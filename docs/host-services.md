# Host services and inference stacks: Node, PrefixRouter, OneCLI

The unprivileged host service user `hive-host` (separate from `david` the operator
and from every tenant deployment) holds the host's read-only deploy key and is the
identity for any future host services. **Inference itself is not a host service:**
users fund their own inference, so each deployment account runs its own OneCLI and
PrefixRouter (see "Scope change"). The shared pieces are Node.js and PrefixRouter's
pinned, root-owned code. Original design basis: architecture v0.5 sections 3, 10, 11
(superseded in part, as described below).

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
* **Resolved (option A, 2026-11-15): every deployment, including the operator's
  `nanotest`, has its own stack.** The stack first built under `hive-host` was
  retired: its services stopped and disabled, its data left on disk (it held no
  secrets). One pattern for everyone; ports and compose project names are
  allocated per stack (see `hive_inference_stacks`).
* Optional shared local inference (for example Ollama over Tailscale) remains a
  possible host service, offered as an endpoint tenants may list; the operator's
  hardware, so not billed to anyone.

The sections below were first written for the host stack; they now describe the
per-account stack, and `hive-host` remains the unprivileged identity that fetches the
shared PrefixRouter code and could run future host services.

## Layout

| Item | Where | Owner |
|---|---|---|
| Host service user | `hive-host` (uid/gid 1100, home `/home/hive-host`), declared in `hive_host_users` | itself |
| Node.js (pinned, official) | `/opt/hive/node/node-v<ver>-linux-<arch>/`, `/opt/hive/node/current` link | root |
| PrefixRouter code | one pinned commit of `dm-j/PrefixRouter` branch `hive` under `/opt/hive/prefixrouter/<commit12>`, shared by every stack | root (fetched with `hive-host`'s read-only deploy key) |
| Inference stack (OneCLI + PrefixRouter), per account | the account's own rootless Docker and user services; state in `~/.onecli` and `~/prefixrouter-data` | that account |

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
  admin port and for each inference stack's three ports (owner: that account). Other services are added in
  `hive_loopback_guards_extra`, e.g. the host OneCLI:
  `- { name: some-service, port: 12345, users: [someuser] }`.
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

## PrefixRouter deployment (roles `hive_prefixrouter_code`, `hive_prefixrouter`)

**Code, once per host (`hive_prefixrouter_code`).**
* One **pinned commit** of branch `hive` of the private repository, installed
  **root-owned and read-only** under `/opt/hive/prefixrouter/<commit12>`, shared by
  every stack. Users never need access to the repository.
* Fetched with a **read-only deploy key** generated on the host for `hive-host`
  (the private half never leaves it) and GitHub's published SSH host keys (taken
  over TLS from GitHub's API, so the first connection is not trusted blindly).
* Deployed version is set in the inventory (`group_vars/all.yml`:
  `hive_prefixrouter_commit`, `_tag`, `_code_root`). To upgrade: change the commit
  and tag, dry-run, apply (each stack's PrefixRouter restarts).

**Per inference stack (`hive_prefixrouter`), in the stack's own account.**
* User service `prefixrouter.service` (`node --use-env-proxy cli.js serve`),
  hardened (`NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict`, home
  read-only except `~/prefixrouter-data`, no address families beyond IP and Unix
  sockets).
* State in `~/prefixrouter-data/` (0700): `config.json` (managed; **no provider
  keys**), `logs/`, `ledger/` (0750; only `ledger/sealed/` is meant to be
  replicated, if the user wants), `onecli-ca.pem`, `env`.
* Listens on `127.0.0.1:<prefixrouter_port>` only, and the loopback guard
  restricts that port to the account. Because of that, **token authentication is
  off by default** for a per-account router (`prefixrouter_auth: token` in the
  stack entry turns it on). The ledger carries a fixed identity
  (`tenant_id`/`deployment_id`, default the account name).
* **Outbound through the account's own OneCLI:**
  `HTTPS_PROXY=http://x:<agent token>@127.0.0.1:<onecli_gateway_port>` and
  `NODE_EXTRA_CA_CERTS` (the gateway CA, fetched by the role and refreshed if it
  changes). Local backends bypass it via `NO_PROXY`.
* **Fail-closed on the credential:** the unit has
  `ConditionFileNotEmpty=~/prefixrouter-proxy.env`, so PrefixRouter will not start
  until the user's OneCLI proxy credential is provided (it would otherwise bypass
  OneCLI). Verification asserts it is stopped in that state.

### Stacks in the inventory

```yaml
# inventories/hive/group_vars/all.yml
hive_inference_stacks:
  - account: nanotest
    onecli_dashboard_port: 10254     # + 10 per additional stack
    onecli_gateway_port: 10255       # + 10 per additional stack
    prefixrouter_port: 8787          # + 1 per additional stack
```

Ports must be unique on the host (the roles check). The loopback guard rules for
all three ports are **derived from this list**, so a stack cannot be deployed
unguarded; the OneCLI role also checks the *loaded* kernel rules name the
account before it starts anything.

### Operator steps to bring a stack up

1. **Deploy key (once per host).** If `scripts/hive verify` lists "PrefixRouter code
   not installed", add the host's *public* key as a **read-only** deploy key on
   `dm-j/PrefixRouter` (GitHub: Settings, Deploy keys, leave "Allow write access"
   unticked): `sudo cat /home/hive-host/.ssh/prefixrouter_deploy.pub`. Then
   `scripts/hive apply --tags prefixrouter`. Done for this host.
2. **The user's OneCLI.** Open the account's dashboard through the SSH tunnel
   (`ssh -L <dashboard_port>:127.0.0.1:<dashboard_port> hive`), create an agent
   `prefixrouter`, enter **the user's own provider keys** there (never through
   provisioning or an assistant), grant them to that agent. The user pays for
   their own inference, so this is the user's step. (How a non-operator human
   reaches their dashboard, given non-login accounts, is a control-plane question
   still open.)
3. **Proxy credential.** `scripts/hive prefixrouter-proxy <account>` reads the
   agent token silently, writes `HTTPS_PROXY=...` to
   `~<account>/prefixrouter-proxy.env` (0600) and restarts that PrefixRouter.
   `scripts/hive verify` lists every step still pending.

### Leftovers of the retired `hive-host` stack

Its OneCLI and PrefixRouter services are stopped and disabled; their data was
left on disk: `~hive-host/.onecli` (containers and volumes
`onecli_app-data`, `onecli_pgdata`; the database held no secrets),
`~hive-host/prefixrouter` and `~hive-host/prefixrouter-data`. They are inert and
can be removed by hand when convenient (provisioning never deletes data), for
example `sudo -u hive-host XDG_RUNTIME_DIR=/run/user/1100
DOCKER_HOST=unix:///run/user/1100/docker.sock docker compose -p onecli -f
/home/hive-host/.onecli/docker-compose.yml down -v`, then `rm -rf` those
directories. `~hive-host/PrefixRouter` is the clone used to run PrefixRouter's
tests as `hive-host` (see the end of this document).

## Ledger layout

Each stack's ledger directory (`~/prefixrouter-data/ledger`, 0750, owned by the
account) holds `active/` (never replicated) and `sealed/` (the part that may be
replicated, if the user wants their own usage record). Since users fund their own
inference the ledger is no longer a billing mechanism; any operator-side
aggregation is optional. Importers de-duplicate by `eventId`. Costs are
estimates, not invoices.

## OneCLI (researched and built 2026-11-15)

**Status: deployed** as v1.45.0 in each inference stack's account, behind the
loopback guard (role `hive_onecli`). Originally built for `hive-host`, now per
account. The research and reasoning follow.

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
4. **Needs rootless Docker for the account** (system Docker is disabled by
   design). Done: the rootless Docker role covers deployments and host service
   users; Docker Compose v5.7.0 is available.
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

* Runs a Docker Compose project (`onecli`) under the stack account's own rootless
  Docker, managed as that account's user service `onecli.service`
  (`systemctl --user`). `stop` keeps containers and volumes.
* Vendors upstream's compose file (Apache-2.0) as a template, with deliberate
  changes noted in its header: **images pinned by digest** (OneCLI
  `1.45.0@sha256:d017...`, Postgres `18-alpine@sha256:b697...`; multi-arch),
  **Postgres not published** on the host, **database password required**
  (generated), ports fixed to `127.0.0.1`, `no-new-privileges`.
* Generates `~<account>/.onecli/.env` **once** (mode 0600, by the account):
  `POSTGRES_PASSWORD` and `SECRET_ENCRYPTION_KEY`. Never rewritten, never in
  the inventory, Git, logs or arguments. **Back up `SECRET_ENCRYPTION_KEY`**
  (an operator task): losing it makes every stored secret unrecoverable. The
  file is readable only by its account, so the operator needs `sudo` (copy it
  with `sudo install -m 600 -o <operator> ...` rather than printing it). The
  key alone is not a full backup: the secrets live in the Postgres database,
  which needs its own dump; keep dump and key apart. A scheduled, tested
  encrypted dump is not built yet.
* Ports per stack (`hive_inference_stacks`): dashboard and gateway proxy on
  `127.0.0.1`, guarded to the stack's account (+ root + operators). Verified for
  `nanotest` (10254/10255): `nobody` and `hive-host` time out; `nanotest` and the
  operator connect.
* `scripts/hive verify` checks: service active, both containers healthy,
  images pinned by digest and no `latest`, no database port mapping or
  listener, secrets file private, ports loopback-only, dashboard answers, and
  the guard probes.

### Using the dashboard (operator)

```bash
ssh -L 10254:127.0.0.1:10254 hive      # nanotest's stack; from your own machine; then open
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
| Node (`hive_node`), `hive-host` account, rootless Docker, loopback guard | Done, verified |
| PrefixRouter code (`hive_prefixrouter_code`): shared, root-owned, pinned `hive-v0.3.0` | Done, verified |
| Per-account stack for `nanotest`: OneCLI v1.45.0 (healthy) and PrefixRouter (stopped until the proxy credential exists, by design) | Applied; operator steps pending |
| Retired `hive-host` stack | Stopped and disabled; data left on disk (see above) |
| PrefixRouter `hive` branch: bind address, private debug dump, token authentication, sealed ledger, outbound proxy wiring, static ledger identity | Done, tests pass as `hive-host` with no network (`hive-v0.3.0`) |
| Operator steps for `nanotest` | **Pending (yours), from a computer, not a phone.** Over an SSH tunnel (`ssh -L 10254:127.0.0.1:10254 hive`, http://127.0.0.1:10254): copy the **personal API key** from the dashboard Overview page, then in a terminal run `cd ~/hive-infra && scripts/hive prefixrouter-proxy nanotest` and paste it at the hidden prompt. The Ollama test secret and the `PrefixRouter` agent (selective grants, Ollama only) already exist. After that: one test request through `role/cheap-worker` (needs your go-ahead; it spends your key) |
| OneCLI backup (database + `.env`, encrypted to your public key, daily) | **Built, dormant** until you set a public key (see "OneCLI backups"). Pipeline verified on every `scripts/hive verify`. Needed before any real secret goes into OneCLI |
| How a non-operator human reaches their own OneCLI dashboard (non-login accounts) | Open (control plane) |
| NanoClaw install role, using the account's existing OneCLI (`/add-onecli --reuse`) | Not started |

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


## Routing configuration layers (16 November 2026)

Each account's PrefixRouter reads three layers (PrefixRouter `hive-v0.4.0`):

1. `~/prefixrouter-data/config.json`: platform settings written by Ansible (port, bind, auth, ledger identity, `layers`). Not user-editable by design.
2. `/etc/hive/prefixrouter/host.json`: shared, root-owned, read-only to accounts; content in `roles/hive_prefixrouter_code/defaults/main.yml` (`hive_prefixrouter_host_config`). Linked from `~/prefixrouter-host.json`.
3. `~/prefixrouter-user.json`: the account's own file, created once as an empty starter and never overwritten.

Rules from the user file are checked first, then the host file's; endpoints merge by name, field by field. Edits apply on the next request. Validate with `prefixrouter config check` (run as the account with `PREFIXROUTER_CONFIG=~/prefixrouter-data/config.json`). The host file's Ollama Cloud model names are carried over from the operator's local-daemon setup and are **unverified** against `https://ollama.com`; Ollama Cloud's key must be added in the user's OneCLI as a secret for host `ollama.com` (header injection support in OneCLI v1.45.0 not yet checked). Local backends (LM Studio, local Ollama) are not in the host file.

**Lesson recorded:** Ansible's `file` module with `state: link` applies `owner`/`group` to the link's *target*. An early version handed the host file to the account; the verification (`hostfile=root 644`, `hostwrite=readonly`) caught it. The link task sets no owner.


## How a client gets its OneCLI credential (16 November 2026)

OneCLI's dashboard never shows an agent's access token ("Rotate token" only
replaces it). Programs fetch it through OneCLI's API, authenticated with the
project's **personal API key** (dashboard Overview page): `POST /v1/agents`
(create; 409 = exists) and `GET /v1/container-config?agent=<identifier>`,
which returns the proxy URL with the token and the proxy's CA certificate.
NanoClaw's OneCLI adapter (`/add-onecli`, SDK `@onecli-sh/sdk` 2.2.1) makes the
same two calls for every agent group, so nobody copies tokens by hand.

PrefixRouter `hive-v0.5.0` has `prefixrouter onecli-setup` for this. It is
**one-shot**: it uses the API key (read from the terminal or stdin) and drops
it, writing only the proxy env file (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, mode
0600) and the CA. The API key can manage every agent and secret, so the running
router never holds it. After rotating a token, run `scripts/hive
prefixrouter-proxy <account>` again. Reading the token from OneCLI's database
was considered and rejected: it depends on internal schema.


## OneCLI backups (16 November 2026)

What is saved, per inference stack: the OneCLI **database** (which holds the
*encrypted* provider secrets) and `~/.onecli/.env` (which holds the key that
decrypts them). Neither is useful without the other, so both are always saved.
Losing either means re-entering every secret.

**Encryption is to a public key** ([age](https://age-encryption.org)). The
server can create backups but cannot read them, so a compromised host exposes no
old backups. The private key stays with you, off this host. Role `hive_backup`,
script `/usr/local/sbin/hive-backup`:

* Always installed: the `age` package, the script and its self-test. Every
  `scripts/hive verify` runs the **real** pipeline for each stack (live dump and
  `.env`, encrypted to a throwaway key, decrypted, checked for the `agents`
  table and a matching `.env` hash). Nothing is stored. A broken pipeline is
  found before it matters. Failure was tested: a stack with no running OneCLI
  makes the self-test, and therefore verify, fail.
* Dormant until `hive_backup_age_recipients` (group_vars) lists a public key. Then:
  a root-only `/var/backups/hive/<account>/` (0700, files 0600), a daily timer
  (03:30 plus up to 15 minutes), a first backup at apply time, and 14 kept per
  kind. The backup is written only if the whole pipeline succeeded, so a failed
  dump never leaves a truncated file. No plaintext is ever written to disk.
  Verify then also checks timer, permissions and that every account has a backup
  younger than 36 hours.

**To switch on (from a computer; `sudo apt install age` or `brew install age`):**

```bash
age-keygen -o hive-backup-key.txt      # prints "Public key: age1..."; keep the file SAFE and OFF the server
```

Put the `age1...` public key in `inventories/hive/group_vars/all.yml`
(`hive_backup_age_recipients: ["age1..."]`), then `scripts/hive dryrun` and
`scripts/hive apply`. The role refuses anything that is not an `age1` public key.
**Do a first restore yourself** to prove you can: copy a backup file to the
computer and decrypt it (`age -d -i hive-backup-key.txt <file>`).

**Restore** (OneCLI stopped; as the account): decrypt the `.env` to
`~/.onecli/.env` (mode 0600), start the database container, then
`age -d -i key.txt onecli-db-<stamp>.sql.age | docker exec -i onecli-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`.
Backups stay on this disk unless copied elsewhere; they protect against mistakes
and corruption, not loss of the machine. Copying the encrypted files off-host is
safe (they are encrypted) and is a separate, open decision.


## Vault storage (16 November 2026)

The vault is a **directory**, not a container: `~/vault` on the account's own
filesystem (architecture v0.5 section 8). Role `hive_syncthing` (`vault.yml`) provisions:

* The top-level folders, **configurable per deployment** (`syncthing_vault_dirs`; account-owned,
  0775, created if missing, never recursive, never removed or renamed). The default is the
  architecture v0.5 layout (`Transcripts/`, `Inbox/`, `Entities/`, `Projects/`, `Personal/`,
  `History/`); a vault with another convention overrides it. `nanotest` uses `00-Inbox`, `10-Entities`,
  `20-Daily`, `21-Weekly`, `22-Monthly`, `23-Yearly`, `99-Archive`. Names must be plain and unique ignoring case (Windows and
  Obsidian ignore case). Verify checks every declared folder exists. Only top-level names are
  provisioned; what goes inside (for example dated transcripts, digests, journals) belongs to the
  writers and the curator, and the worker mounts that enforce who may write where will need a
  mapping from roles (inbox, entities, daily ...) to these names.
* `.stignore` (managed, overwritten on every apply): device-local `**/tmp`, rebuildable
  worker state `.hive-local`, and editor/OS metadata (Obsidian workspace and cache,
  `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$*`). It first `#include`s `.stignore-user`,
  so the account's own patterns take precedence. `.stignore-user` is created once, empty,
  never overwritten, and is itself never synced.
* A Syncthing folder with ID `vault` (type `sendreceive`, `ignorePerms` on, since Hive and
  not Syncthing enforces who may write what), shared with **this device only**. Created
  through Syncthing's API, live, no restart. The helper (`files/syncthing_gui.py`, mode
  `folder`) never touches other folders (the default `~/Sync` folder is left alone),
  never removes anything, and refuses to repoint an existing folder ID at a different path.

**Not managed, by design:** peers. Pairing devices (the Windows mirror, the Reachy Pi) is
an operator-approved step; the folder ID (`hive-<deployment>`, for example `hive-nanotest`; overridable with
`syncthing_folder_id`) must match on every replica of one Hive root (the folder is the root that holds `vault/`, `agents/` and `.hive/`; see procedures 6d). Use
`receiveonly` (`syncthing_folder_type`) for an inspection-only mirror: it is not a backup
(Syncthing propagates accidental edits and deletions).

Verified on every `scripts/hive verify`: the folder exists with the declared path, label
and type; Syncthing reports it healthy (state, no errors, not invalid); `.stignore`
matches the managed copy (tampering was tested: verify failed, apply repaired it). The
Vault Manager sentinel check (root-owned, outside the home and every Syncthing folder)
already existed. The `vault-manager` curator worker (Claude Code in a disposable container,
inference via the account's PrefixRouter) is **not** built; see the architecture document
section 8.4 for its open details.

### Pairing a device with the vault

`scripts/hive vault-peer <deployment> add|remove <device-id> [name]` (helper mode `peer` in
`syncthing_gui.py`). Deliberately separate from `apply`: pairing exposes the vault to another
machine, so each pairing is an operator act. It shows the plan (device added / folder shared),
asks you to type `pair`, then makes the change through Syncthing's API. The new device is
never an introducer and never auto-accepts folders. Idempotent; `remove` unshares the vault
and deletes the device. A mistyped ID is refused (Syncthing's check characters).

Pairing is also done on the other device (it must add this host's ID and accept the shared
folder). This host's own ID: `grep -o '<device id="[A-Z0-9-]*" name="hive"'
/home/nanotest/.local/state/syncthing/config.xml` (run with sudo), or the Syncthing GUI.
The sync port is 23400 (TCP and QUIC); a peer reaches it by global discovery and relays, or
directly at `tcp://<tailscale-ip>:23400`.


## PrefixRouter as a container (2026-11-17)

Per inference stack, `hive_prefixrouter` writes `~/prefixrouter-data/docker-compose.yml`
and a `prefixrouter.service` user unit that runs it. The container joins two internal
networks, `router_up` (created by the OneCLI compose project, which also attaches
OneCLI to it) and `router_down` (created by the PrefixRouter project). Neither has a
route out, and no port is published, so:

* the only way out of the router is the OneCLI gateway (`onecli:10255` on `router_up`);
* clients must be containers on `router_down`, using `http://prefixrouter:<port>`;
* host-side checks go through `docker exec prefixrouter ...` (see
  `playbooks/verify-inference-stack.yml`).

Changing the proxy credential (`scripts/hive prefixrouter-proxy <account>`) recreates the
container. To inspect it: `sudo -u <account> env XDG_RUNTIME_DIR=/run/user/<uid> docker logs prefixrouter`.

Revert path: the previous host-service unit is in git history (`roles/hive_prefixrouter/templates/prefixrouter.service.j2`);
stop the container unit, restore it, and re-add the router's `127.0.0.1:<port>` entry to the loopback guard.


## Shared embedding worker (2026-11-18, opt-in, dormant by default)

`hive_embed_worker` installs one embedding worker for deployments that set `embedding_mode: host`
(see decisions.md for the privacy trade-off: **the operator can read those tenants' note text in transit**).
Nothing is installed or running while every deployment is in `user` mode (the default).

| Item | Where | Owner |
|---|---|---|
| Embedding model | `/opt/hive/models/embeddinggemma-300M-Q8_0.gguf` (pinned by SHA-256) | root |
| Worker code | `/opt/hive/embed-worker/<commit12>/repo` (pinned commit of `hive-vault-dev`) and `.../node_modules` (CPU binary only unless a GPU is requested) | root |
| Worker | `hive-embed-worker.service`, runs as `hive-host`, socket-activated, no network | systemd |
| Tenant sockets | `/var/lib/hive-embed/<tenant>/embed.sock`, one `hive-embed-<tenant>.socket` unit each, mode 0600 | the tenant |

A tenant's search container mounts `/var/lib/hive-embed/<tenant>` (the directory, not the file) and sets
`EMBED_LOCAL_SOCKET=/embed/embed.sock`. To opt a deployment in: set `embedding_mode: host` in its `host_vars` entry,
dry-run, apply (`scripts/hive apply --tags embed`; the first apply downloads about 320 MB), verify. To opt out, set
`user` and apply: the socket, its directory and unit are removed (the model and code stay cached).
GPU: set `hive_embed_gpu` (`auto`, `cuda`, `vulkan`) and install the driver first.


## Vault services: search, seeker, manager (2026-11-18, opt-in per deployment, dormant by default)

`hive_vault_host` (shared) and `hive_vault_services` (per deployment). See `deployment-standard.md` and decisions.md.
One compose project (`vaultservices`) per deployment with up to three containers, each opt-in.

| Item | Where | Owner |
|---|---|---|
| Pinned source | `/opt/hive/hive-vault/<commit12>/repo` | root |
| Image tarball + checksum | `/opt/hive/images/hive-vault-<commit12>.tar` (`.sha256`) | root |
| Builder | `hive-host`'s rootless Docker (images `hive-vault-qmd-base:<qmd>`, `hive-vault:<commit12>`) | hive-host |
| Services | the deployment's `vault-services.service` (user unit, Compose project `vaultservices`, containers `search`, `seeker`, `manager`) | the deployment |
| Search state | `~/vault-services/search/{cache,config}` (the index; rebuildable) | the deployment |
| Seeker socket | `~/vault-services/api/seeker.sock`, mode 600 | the deployment |
| Manager state | `~/vault-services/manager/` (`git/` history of every change: NOT rebuildable; `heartbeat.json`) | the deployment |
| Pause switch | `~/vault-services/control/paused` (mounted read-only into the manager, outside every Syncthing folder) | the deployment |

The first apply after this change migrates the old search-only layout (`vault-search.service`, project `vaultsearch`,
`~/vault-search`): the old unit and project are taken down and the index is moved. Manager and seeker need the
deployment's inference stack (they reach PrefixRouter on `router_down`); apply `--tags prefixrouter` first if it is not up.

**Switching the manager on** is deliberate: it is deployed paused. Check the vault has arrived (Syncthing up to date) and
what is in `00-Inbox/`, then set `manager_paused: false` for the deployment, dry-run, `scripts/hive apply --tags manager`,
`scripts/hive verify` (it then expects heartbeat state `running`). To pause again: `manager_paused: true` and apply.

To opt a deployment in: set `embedding_mode: host` in its `host_vars` entry,
dry-run, apply (`scripts/hive apply --tags embed`; the first apply downloads about 320 MB), verify. To opt out, set
`user` and apply: the socket, its directory and unit are removed (the model and code stay cached).
GPU: set `hive_embed_gpu` (`auto`, `cuda`, `vulkan`) and install the driver first.


## Vault search service (2026-11-18, opt-in per deployment, dormant by default)

`hive_vault_host` (shared) and `hive_vault_search` (per deployment). See `deployment-standard.md` and decisions.md.

| Item | Where | Owner |
|---|---|---|
| Pinned source | `/opt/hive/hive-vault/<commit12>/repo` | root |
| Image tarball + checksum | `/opt/hive/images/hive-vault-<commit12>.tar` (`.sha256`) | root |
| Builder | `hive-host`'s rootless Docker (images `hive-vault-qmd-base:<qmd>`, `hive-vault:<commit12>`) | hive-host |
| Service | the deployment's `vault-search.service` (user unit, Compose project `vaultsearch`, container `search`) | the deployment |
| State | `~/vault-search/{cache,config}` (the index; rebuildable) | the deployment |

To opt a deployment in to search: `search: true` in its `host_vars` entry (it needs `rootless_docker` and `vault_path`; its
`embedding_mode` picks where the CPU model runs), dry-run, `scripts/hive apply --tags search` (the first apply builds
the image, about 15 minutes), `scripts/hive verify`. To opt out: `search: false` and apply: the unit and container are
removed (the index and the tarball are kept). Upgrading: change `hive_vault_tools_commit`; the new tarball is built
and each deployment reloads it (only changed parts are recreated).
