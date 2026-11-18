# hive-infra

Ansible provisioning for Hive hosts. Its first target is the existing
Debian 13 server `hive` and its deployment user `nanotest`, which it adopts
**without recreating anything**.

NanoClaw itself, its configuration and its data are out of scope. This repo
only provides the host substrate each deployment runs on.

## What it manages

| Role | Manages |
|---|---|
| `hive_base` | Docker CE apt source and key, base packages (install only), unattended-upgrades policy, masked sleep targets, `/usr/local/bin/manage` |
| `hive_account` | Deployment and host-service (`hive-host`) groups and users (locked password), subordinate UID/GID range, systemd lingering, home and platform directory ownership, deployment-specific persistent paths |
| `hive_rootless_docker` | Docker CE packages, system (rootful) Docker kept disabled, per-deployment rootless `docker.service` user unit enabled and running |
| `hive_syncthing` | Syncthing package, per-deployment Syncthing user service enabled and running, no duplicate `syncthing@` instance, **authenticated admin GUI/API** on loopback TCP or a private Unix socket (set live through the REST API, password hash from private vars) |
| `hive_node` | Pinned official Node.js (root-owned, `/opt/hive/node`); see docs/host-services.md |
| `hive_vault_host`, `hive_vault_services` | Opt-in vault services per deployment (`search`, `seeker`, `manager`): pinned source, model and a build-once image tarball on the host; one compose project per deployment, internal networks only; the manager is deployed paused; see docs/deployment-standard.md |
| `hive_embed_worker` | Opt-in shared embedding worker (`embedding_mode: host` per deployment; dormant by default; the operator can read opted-in tenants' note text, see docs/decisions.md) |
| `hive_onecli`, `hive_prefixrouter`, `hive_prefixrouter_code` | Per-account inference stack: OneCLI (credential gateway) and PrefixRouter as a container on internal Docker networks with no route out and no published port; see docs/host-services.md |
| `hive_vault_sentinel` | Host-owned, unsynchronized Vault Manager sentinel at `/etc/hive/deployments/<deployment>/vault-manager` |

Desired state is in `inventories/hive/host_vars/hive.yml` (deployments) and
`inventories/hive/group_vars/all.yml` (platform settings).

## Safety properties

* Users, Docker state, credentials, vault contents and source checkouts are
  never deleted or recreated. Ownership is never changed recursively.
* An existing account's UID, GID or home is never changed. An in-use
  subuid/subgid range is never rewritten. In either case the run fails
  instead.
* Running user services (rootless dockerd, Syncthing) are never restarted.
* Packages are installed if missing, never upgraded.
* Every guard runs before the change it protects.

## Quick start

```bash
scripts/hive lint      # no sudo
scripts/hive dryrun    # what would change (--check --diff)
scripts/hive apply     # converge
scripts/hive verify    # read-only assertions
scripts/hive accept    # idempotence + protected-state acceptance test
scripts/hive syncthing-password nanotest   # one-time: Syncthing admin password (hash only)
```

New here? Follow [docs/setup-walkthrough.md](docs/setup-walkthrough.md) from
start to finish. See [docs/deployment-standard.md](docs/deployment-standard.md) for the rules every component follows and the component register. See [docs/procedures.md](docs/procedures.md) for details,
[docs/as-built.md](docs/as-built.md) for the observed configuration and
findings, and [docs/secrets-and-data.md](docs/secrets-and-data.md) for the
boundary between infrastructure and private data.

## Layout

```
ansible.cfg
inventories/hive/hosts.yml           host list (local connection on hive)
inventories/hive/group_vars/all.yml  platform settings (sentinel location)
inventories/hive/host_vars/hive.yml  deployments on hive (nanotest)
playbooks/site.yml                   converge
playbooks/verify.yml                 read-only verification (+ verify-deployment.yml)
roles/                               hive_base, hive_account, hive_rootless_docker,
                                     hive_syncthing, hive_vault_sentinel
scripts/hive                         operator entry point (one sudo prompt per run)
scripts/inspect-host.sh              read-only as-built inspection (root)
scripts/snapshot-protected.sh        protected-state fingerprint (root)
docs/                                setup walkthrough, decisions, as-built record, procedures, data boundary,
                                     Syncthing admin design
```
