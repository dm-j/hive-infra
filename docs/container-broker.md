# Container broker: design note (2026-11-18, not built)

Status: **design only**. Decided in conversation: build a prefab agent image first (done, `hive_nanoclaw` `image.yml`), then
prototype the broker for one tenant behind NanoClaw's session-driver seam, and settle the account layout from what the prototype
shows. This note records the reasoning so the prototype starts from it.

## Why

Today the NanoClaw host process runs as the tenant account and holds that account's rootless Docker socket. Whoever controls that
process can start a container with **any image and any bind mount** as the tenant. That is the tenant boundary, but it means:

* a compromised NanoClaw host (a malicious npm dependency, a channel-library bug) is the whole tenant, and
* the operator cannot let a less-trusted tenant "run NanoClaw" without also giving them arbitrary containers.

A broker takes the socket away. The tenant asks for a container; an operator-owned process decides.

## Shape

```
tenant account (nanotest)             operator side
  NanoClaw host  ──SessionSpec──▶  broker (unix socket, SO_PEERCRED identifies the tenant)
  (no docker socket)                  │ validates against the tenant's policy
                                      ▼
                                   the tenant's container runtime
                                      agent containers on the tenant's agents network
```

* **Client side: a session driver.** NanoClaw already separates composition from realization: `registerSessionDriver(kind, factory)`
  turns a `SessionSpec` into a running container, and `NANOCLAW_RUNTIME_DRIVER` selects it. A `hive-broker` driver implements the
  same `SessionDriver` (`prepare`, `start`, `status`, `stop`, `execSpec`, `listSessions`, `watchSessions`, `capabilities`,
  network reconcile) by sending the spec over the socket. No core edit; one module plus one import line in `drivers/installed.ts`.
* **Server side: validation reuses the seam's own rules.** `validateSpec(spec, MountPolicy)` already enforces mount classes
  (`group-state` pinned to the group subtree, `install-surface` read-only on enumerated roots, `identity-material` never in an
  agent, exactly one `agent` container, canonical absolute paths). The broker runs it with the **tenant's** roots, which it
  knows from its own configuration, never from the request.

## Policy (deny by default)

| Field | Rule |
|---|---|
| image | only a catalogue entry, by digest (tag allowed only as a pointer the broker resolves); no pulls |
| mounts | `validateSpec` with the tenant's roots, plus: no `allowlisted-extra` unless the operator listed the path for that tenant; no docker socket, no `/proc`, `/sys`, `/dev` |
| network | only the tenant's agents network (and none for auxiliary roles unless listed) |
| privilege | no `--privileged`, no added capabilities, `no-new-privileges`, no host pid/ipc/net/uts, no devices |
| identity | fixed user mapping per tenant (see the layout section); no `--user` from the request |
| limits | memory, pids, cpu fixed per tenant (request may ask for less, never more) |
| labels | broker stamps `hive.tenant`, `nanoclaw-install`; `list`/`stop`/`watch` only ever see the caller's own |
| env | request env is passed through but refused if a name or value looks like a credential (the spec contract already says so) |
| count | per-tenant limit on concurrent sessions |

Every refusal is a typed error with the rule name, logged without request content. The server is small enough to read in one
sitting; every rule has a test that proves the refusal, and `hive verify` asserts that the tenant account cannot reach any Docker
socket.

## The hard part: rootless uid mapping

Each tenant's isolation today is its **own rootless Docker**, which is its own uid mapping. Containers' root is the tenant, and
other uids land in that tenant's subuid range. Three layouts, none free:

* **A. A broker-owned account per tenant owns the daemon** (`nanotest-run`). The tenant account holds only the broker socket.
  Data the agents need (session databases, group folders) must be readable and writable by both accounts: a shared group with
  setgid directories, container root mapped to the broker account whose primary group is that shared group. Isolation between
  tenants stays uid-based. This is the one I expect to work; it needs a prototype for the group/umask details (SQLite session
  databases are written by both sides, one writer per file, which helps).
* **B. A root broker driving each tenant's existing rootless socket.** Simple mounts, but root holding every tenant's socket is a
  much bigger target, and it removes uid separation between tenants at the point where it matters.
* **C. One shared rootless Docker for all tenants.** Containers cannot read tenant-owned files (outside the daemon's uid
  mapping), and tenants lose their separate daemons. Rejected.

Decision for the prototype: **A**, one tenant, with the explicit goal of discovering whether the group-permission scheme works
for the session databases and the sockets (`cli.sock`, `ncl.sock` live in the data directory) before generalizing.

## What else changes

* **Image catalogue.** Entries: the agent image (built once per pinned commit, already), later variants (browser, python). The
  catalogue is operator-declared in `group_vars`, each entry pinned by digest, checked by `verify`.
* **NanoClaw self-modification (`install_packages`)** rebuilds an image per group. With a catalogue that path either maps to a
  catalogue variant or is refused; the host module stays, the approval handler decides which.
* **Agent network.** The forwarder and `agents_net` (built) become part of what the broker attaches; the tenant no longer names a
  network at all.
* **Egress lockdown** in NanoClaw's driver (`ensureEgressNetwork`) runs docker commands today; behind the broker it asks for the
  network by role instead.
* **Host-shim execution and builds** are unrelated and unchanged.

## Failure behaviour

The broker down means no new sessions, not unconstrained ones: the driver reports a typed failure and the host log says why.
Running containers keep running (they belong to the daemon, not the broker). A tenant never falls back to its own socket; the
socket is not there.

## Prototype plan (one tenant, `nanotest`)

1. Broker (Node, no dependencies, unix socket, SO_PEERCRED check) with `prepare/start/status/stop/list/watch`, the catalogue and
   the validator above; tests for every refusal.
2. `hive-broker` driver in the fork; contract tests (`conformance.test.ts` already exists for drivers) run against it with a fake
   runtime.
3. Layout A on nanotest: second account, daemon, shared group; move the session data under it; run the trial group.
4. `hive verify`: no docker socket reachable by the tenant; catalogue digests match; a deliberately bad spec (host mount, extra
   capability, unknown image) is refused.
5. Decide, from steps 3 and 4, whether to generalize or fall back to a socket proxy plus the existing rootless layout.

## Open questions

* Does `docker events` (used by `watchSessions` today) need to be proxied, or can the broker poll and push?
* Which `docker exec` flows does `ncl` or the CLI channel rely on (`execSpec`), and does the broker need an interactive attach?
* Builds that need the network (agent skills installing packages) have no home once tenants cannot build; is a catalogue variant
  request enough, or do we need an operator-approved build job?
