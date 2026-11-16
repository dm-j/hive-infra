# Design decisions affecting provisioning

Short record of decisions and their reasons, so they are not rediscovered.
Architecture documents (outside this repo): *Hive Platform Architecture v0.5*
(14 Nov 2026) and *Lumen: Syncthing-Based Distributed Control Plane*
(15 Nov 2026). Where they differ on Syncthing layout, the control-plane
document is newer and governs.

| Date | Decision | Why |
|---|---|---|
| 2026-11-15 | One Linux account per deployment, each with its own rootless Docker and its own Syncthing instance | OS-level isolation between tenants; a second user cannot see another's vault. Separate agents inside one account are separated by folders and mounts only |
| 2026-11-15 | Syncthing replicates both the vault and per-deployment workspaces (`hosts/<host>/groups/<group>/<incarnation>/{fs,tmp,mgt}`); `vault/` and `hosts/` are separate Syncthing folders | Supports migration and recovery without reusing a writable directory; separate folders allow different peers and modes (for example a receive-only desktop mirror of the vault) |
| 2026-11-15 | The control-plane document's "Deployment ID" (one incarnation of an Agent Group on a host) is called an *incarnation* in working notes | v0.5 already uses *deployment* for a tenant's installation on a host |
| 2026-11-15 | Syncthing admin passwords for new deployments are generated randomly; only the bcrypt hash is stored (`~/hive-private/hive.yml`) | Nobody needs to invent a password; the owner can be given access later. Hive's automation uses Syncthing's API key, not the password |
| 2026-11-15 | The Vault Manager sentinel is root-owned, outside the home and every Syncthing folder | It must never replicate or be writable by a worker |
| 2026-11-15 | Passwordless sudo for the operator is a *temporary* setup-time grant | Removed when setup is finished; `scripts/hive` works with or without it |
| 2026-11-15 | Each deployment declares a fixed Syncthing sync port, counting up from 23400 (TCP and QUIC) | Below the ephemeral range (32768+) so outgoing connections never take it, clear of the default 22000, and deterministic so peers and firewalls can be configured |
| 2026-11-15 | The host provisions a **PrefixRouter** (inference proxy, records usage) and a **host OneCLI** that holds the *operator's* inference-provider secrets for it | Platform-funded inference is controlled and accounted at host scope (architecture v0.5 sections 3, 10, 11) |
| 2026-11-15 | Each agent deployment has its own **tenant OneCLI** holding *that agent's* secrets, configured by the agent's owner. It does **not** handle inference | Platform inference credentials and tenant external-service credentials never share a store (v0.5 design rule 7) |
| 2026-11-15 | Host services run as the unprivileged user `hive-host` (uid/gid 1100), declared in `hive_host_users`, separate from deployments | v0.5 section 3.2: host service identity must differ from tenant accounts |
| 2026-11-15 | Node.js is the official tarball pinned by version and SHA-256, root-owned under `/opt/hive/node` (currently v24.22.3, "Krypton" LTS) | Debian 13 ships Node 20 but PrefixRouter and NanoClaw need 22+; a pin is reproducible and works on x64 and arm64 |
| 2026-11-15 | Hive-specific PrefixRouter changes live on branch `hive` of `dm-j/PrefixRouter`; provisioning pins a commit of it | Keeps `main` unaffected; see host-services.md |
| 2026-11-15 | PrefixRouter authenticates callers with a **per-deployment token** first (`x-prefixrouter-token`, hash-only storage, `prefixrouter token add/list/revoke`). **Mutual TLS between each deployment's egress gateway and PrefixRouter is the planned stronger mode** (architecture v0.5 section 10.2) and is a recorded future feature | A token is simple to provision and revoke; mTLS needs enrollment, rotation and revocation designed first. The router separates the credential from the identity it yields, so mTLS can be added without changing routing, logging or the ledger |
| 2026-11-15 | PrefixRouter development tests run as `hive-host` inside an empty network namespace (no network), never as the operator account | Minimises exposure: the code under test cannot reach the internet or the LAN, and the operator account stays clean |
| 2026-11-15 | Local services bound to loopback are restricted per user with an nftables guard (root, operators and the owner only; others are dropped), verified on every `scripts/hive verify` | Loopback is shared by all accounts on the host, so a login alone is not tenant isolation. Also protects `nanotest`'s Syncthing admin port, which previously any account could reach |
| 2026-11-15 | Host OneCLI is **v1.45.0** (NanoClaw's pin), deployed only behind the loopback guard, dashboard reached by **SSH tunnel as the operator only** | Smallest stack and the version NanoClaw supports; v1.45.0's local mode has no dashboard login, so the guard is what protects it |
| 2026-11-15 | Host OneCLI images are pinned by digest; its database is never published; its secrets are generated once on the host, mode 0600 | Upstream publishes Postgres on loopback with default credentials; digests stop a moved tag changing what runs |
| 2026-11-15 | PrefixRouter is deployed pinned to a commit (`hive-v0.2.0`), fetched with a read-only deploy key generated on the host and GitHub's TLS-fetched SSH host keys; it will not start until the operator provides the OneCLI proxy credential (fail-closed) | A moving branch or a tag can change what runs; running without the proxy credential would bypass OneCLI |
| 2026-11-15 | PrefixRouter runs with token authentication on and no tokens issued, so every request is refused until per-deployment tokens exist | Secure default; token issuance and delivery to tenant gateways is the next step |
| 2026-11-15 | **Inference is never platform-funded for other users.** Each user configures their own inference secrets (they pay for it); the operator funds only their own deployments | Removes the need for a shared, cross-tenant credential path. Supersedes the part of architecture v0.5 (sections 3, 10, 11) that makes a host PrefixRouter/OneCLI the funding and accounting point for tenants. Consequences and the open question on where the operator's own stack lives are in host-services.md ("Scope change") |
| 2026-11-15 | **Every deployment has its own inference stack** (OneCLI + PrefixRouter in its own account); the first stack built under `hive-host` was retired (stopped, data kept). PrefixRouter's code is installed once, root-owned and pinned, shared by all stacks; per-account routers run with token authentication off (the loopback guard restricts their port) and a fixed ledger identity; stack ports are allocated in `hive_inference_stacks` and guard rules are derived from it | Option A of the "users fund their own inference" decision: one pattern for everyone, no cross-tenant credential path, no per-user access to the private repository |
| 2026-11-16 | **Routing config is layered**: a root-owned, read-only host file (`/etc/hive/prefixrouter/host.json`: provider endpoints, prefix rules, starter `role/*` aliases; overwritten on every apply and checked with `prefixrouter config check` first) under a per-account user file (`~/prefixrouter-user.json`: created once, never overwritten, rules checked first, endpoints merged field by field). Layers hold only `endpoints` and `rules`; port, bind, auth and ledger stay in the Ansible-written platform file. No keys in any layer; literal keys refused in shared layers. Host aliases may be incomplete: a user without the provider key gets an error and fixes it in their own file | Shared defaults managed in one place, per-user aliases and fallback chains editable by hand (PrefixRouter `hive-v0.4.0`) |
| 2026-11-16 | **OneCLI credentials for PrefixRouter come from OneCLI's API, once**: `prefixrouter onecli-setup` (PrefixRouter `hive-v0.5.0`) uses the personal API key to create the agent and fetch its token and CA, writes the 0600 env file and the CA, and discards the key | The dashboard never shows agent tokens; NanoClaw's adapter fetches them the same way. The master API key must not live in the running router. DB reads rejected (internal schema) |
| 2026-11-16 | **OneCLI backups are encrypted to a public key and dormant until one is set** (`hive_backup`, age): database and `.env` saved together, root-only, written only if the whole pipeline succeeds, pipeline self-tested on every verify | The operator has no place to keep a decryption key on the server, and a key on the server defeats the backup. A public key lets the server write backups it cannot read. Dormant, because a backup nobody can decrypt is worse than none |
| 2026-11-15 | Provisioning never deletes users or data | Decommissioning is a separate, explicitly approved act |

## Open, to resolve before the relevant stage

* Host OneCLI: back-up procedure for `SECRET_ENCRYPTION_KEY`; creating the `prefixrouter` agent and entering provider keys (operator steps); PrefixRouter wiring (proxy URL port 10255, CA trust, token in a protected env file).
* Syncthing folders, `.stignore` (`**/tmp`, device-local, not synced) and
  device pairing as an automated role.
* mTLS between deployment gateways and PrefixRouter (token is the interim credential); certificate enrollment, rotation, revocation.
* A read-only GitHub deploy key for `hive-host` so provisioning can clone the private PrefixRouter repo (today `hive-host` has no GitHub access and gets code by git bundle).
* Authentication of control-plane command records (filenames are not proof of
  authorship).
* Installing NanoClaw into a deployment; the upstream-sync account.

## Planned provisioning components (not yet built)

| Component | Scope | Notes |
|---|---|---|
| PrefixRouter | Per host | Runs as a host service user, not as a tenant. Source/deployment form to be confirmed |
| Host OneCLI | Per host | Operator-owned provider secrets, inaccessible to tenant workloads |
| Tenant OneCLI | Per deployment | Owner-configured; external-service secrets only. NanoClaw's credential-gateway seam (`NANOCLAW_GATEWAY_PROVIDER`, `/add-onecli`) fits here |
| Inference path | Per deployment | Agent containers reach PrefixRouter through the deployment's egress gateway with deployment-level authentication, **not** through the tenant OneCLI. Upstream NanoClaw normally injects model credentials through its gateway, so this needs a NanoClaw seam (architecture v0.5 section 14, "Credential seam") |
| Per-account control panel | Per deployment | One page for the account's owner: create agents and hand their token to PrefixRouter, PrefixRouter settings (limits, endpoints, ledger/usage), NanoClaw agent settings (context limits), stack status. **Provider key entry stays in the OneCLI dashboard** (the panel links to it), so secrets never pass through Hive code or logs. Also a candidate answer to how a non-operator reaches their own settings (non-login accounts). |

**Control panel: before building.** (1) Check what OneCLI v1.45.0's API offers for creating agents and tokens; if it has no stable documented API, the alternatives (scraping the dashboard, writing to its database) are fragile across upgrades. (2) Do the dashboard steps by hand first and list which are painful; automate those. (3) Settle authentication and reachability together with the control-plane design (`lumen-syncthing-control-plane.md`).
