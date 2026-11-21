# Management page (design 2026-11-19; build step 1 prepared, not applied)

Status: `hive-console` v0.1.0 (repo `~/hive-console-dev`, local only) and the dormant role `roles/hive_console` exist. Nothing is deployed:
no deployment declares `console:` yet. Steps 2 to 5 below are not built, and an independent security review is due before the first real use.

**Decided while building step 1:** it runs as a sandboxed host process (systemd user unit, loopback only) under the deployment's account, not in a
container. NanoClaw recreates `data/ncl.sock` on every start, so a bind-mounted socket goes stale, and mounting `data/` would expose the
database. The unit's sandbox (read-only home except `~/console`, no new privileges, syscall filter, memory cap) was tested under an
unprivileged user manager. To switch it on for a deployment: declare `console: {port: N}` in host_vars, run `scripts/hive console-login <dep>`,
dry run, then apply with `--tags console`. The unit is installed but never started until the login record exists.

A per-deployment web page, behind a login, where the person who runs an agent instance can look at and change how it behaves: which MCP
shims and skills are on, the projected-session settings (literal tail length and so on), the base prompt. Security first: this page can
change what an agent is allowed to do, so it is the most sensitive surface Hive has.

## Findings that shape the design

* Everything the page needs to change already has a validated write path in NanoClaw: `ncl` over the host's local socket. Groups carry
  `skills` and `mcp_servers` (container config); `ncl projected` holds `n` (the tail), `cueTurns`, `keep`, `retention`, `ttlMs`,
  `briefDeadlineMs`; the persona is the group's template (`ai.nanoco.nanoclaw/context/instructions.md`) and the composed project document is
  rebuilt on every container start. So **the page is a thin UI over `ncl`, not a second way to write the database.** No new write path, and
  the fork's footprint does not grow for version 1 (a missing operation, if any, is added to `ncl` first).
* The infra rule is "declared in Ansible, asserted by `scripts/hive verify`". A page that changes settings at run time deviates from the
  declaration by design, so the split has to be stated (below).

## Authority split (the rule to record in `docs/decisions.md`)

* **The operator declares ceilings** in `host_vars`, asserted by `verify`: the catalog of shims and skills a deployment MAY enable (enabling
  a shim grants a capability, so a person managing their own instance chooses from what the operator has allowed), the allowed range of
  each numeric setting (for example `n` 4 to 40), the maximum prompt size, and whether the page exists at all for that deployment (dormant
  until declared).
* **The page manages values inside those bounds.** They are data, not infrastructure: not asserted by `verify`, kept in the instance, with
  history. A request outside a bound is refused by the page's server, never only in the browser.
* **Never in the page** (operator only): debug capture, egress and network settings, secrets and tokens, the host model and router
  settings, anything that widens what the container can reach.

## What version 1 manages

1. **Shims and skills**: checkboxes from the declared catalog; shows what each grants in one sentence; applying restarts the group.
2. **Projected settings**: tail length and the other keys above, with the allowed range shown beside each; the effect on cost stated
   (a longer tail means more tokens each turn).
3. **Base prompt**: edit the persona text, with the size of the composed prompt shown, a preview of what the agent will receive, a diff against
   the previous version, and one-click rollback. Every saved version is kept (a small git history in the instance's private area).
4. **Read-only views**: the groups and their wirings, engagement mode and whether each conversation is recorded, the attention file per
   conversation once it exists, last heartbeat of the services.

## Read-only by default, edit mode on request (decided 2026-11-19)

The page opens read-only. An "Edit mode" button asks for a fresh authenticator code (newer than the one used to log in), then allows
changes for a limited time (`editMinutes`, default 10, at most 30), until the user leaves edit mode, or until logout. The server refuses every
request that changes something unless the session is in edit mode, so future change endpoints inherit the rule; entering, leaving and
refused attempts are audited. This replaces the per-action step-up for shims and prompt: entering edit mode is the step-up.

## Step 2 status (shims built, skills waiting on the fork)

* **Shims (v0.1.3):** the page lists the shim pool limited by the deployment's `ceiling.json` (NanoClaw already enforces pool and ceiling on every
  grant; the page checks the same first and fails closed if no ceiling is declared). Grant and revoke are `ncl shim-grant/revoke` with only
  `group` and `shim` (never `env`: a shim that needs credentials is granted by the operator). A grant works at once; the agent's tool list
  updates when its container restarts, so there is a separate restart button. **Not yet provisioned:** nanotest has no shim pool or ceiling, so
  the page shows none until hive-infra declares them (next item).
* **Skills:** not possible through `ncl` today (`groups config update` takes scalar fields only). Needs a new `ncl` operation in the fork and its
  own release.

## Security

* **Not on the public internet by default.** The server binds to loopback on the host and is reached over an SSH tunnel or the operator's
  private network. Opening it wider is a separate, explicit declaration, with TLS terminated in front of it.
* **Login**: a password (stored only as a salted scrypt or argon2 hash in a 0600 file in the instance's private area, written by the operator
  through `scripts/hive`, never in a repo or a command line) plus a mandatory second factor (TOTP, or a passkey). Failed attempts are
  rate-limited and lock out; no password reset by email (the operator resets it on the host).
* **Sessions**: server-side, short idle timeout, `HttpOnly`, `Secure`, `SameSite=Strict` cookies; a CSRF token on every change; re-enter
  the second factor to change the prompt or enable a shim.
* **Least privilege**: the page's process runs as the tenant's own account and can do only what that account can do through `ncl`. It has no
  Docker socket, no secrets, no write access to the vault.
* **Untrusted text**: anything that came from a conversation or an agent (names, subjects, prompt previews) is escaped; strict
  Content-Security-Policy, no external scripts, fonts or images, no inline script.
* **Audit**: every change (who, when, what, before and after hashes; never secrets) is appended to a log the page cannot edit, and
  `verify` shows its tail.
* **Tenant privacy**: the page runs in the tenant's account and shows that tenant's content only to that tenant. The operator authenticates to
  nothing here by default.

## Decisions needed from the operator

1. **How will it be reached?** Recommended: loopback plus an SSH tunnel to begin with (nothing new exposed); a private network later.
2. **Who logs in?** Recommended: one login per deployment, held by whoever runs that instance (the operator for nanotest; each tenant for their
   own later), not a shared operator login across tenants.
3. **Second factor**: recommended TOTP first (simple, no extra hardware), passkeys later.
4. **Is "operator declares ceilings, the page manages inside them" the right split?** (the section above.)

## Build order

1. A tiny server (Node, no framework dependencies beyond a vetted session/crypto set; its own repo with tags, pinned by tag and hash like
   everything else) that talks to `ncl` over the instance's socket, with login, second factor, sessions, CSRF, audit log, and a read-only
   view of groups and settings. Dormant until declared.
2. The shims and skills page with the operator's catalog (`host_vars`, asserted by `verify`).
3. Projected settings with ranges.
4. The prompt editor with history, preview and rollback.
5. `scripts/hive` helpers: create the login, reset it, show the audit tail.

## Layered prompts (requested 2026-11-21; design, nothing built)

The operator wants to edit, in the page, four prompt layers that are joined in this order (outermost first):

1. **Hive**: what every agent on the deployment is told about the system (tools, memory, briefings, safety habits).
2. **Owner** ("the user's agents"): standing instructions for all of one person's agents (who they serve, house style, preferences).
3. **Group**: instructions for a named set of agents (for example the "workers" or "family" set).
4. **Agent**: that one agent's personality and standing instructions (Lumen's character; Computation's "solve calculation and data tasks
   with ad-hoc Python, JavaScript, TypeScript and Bash scripts").

The composed text is `Hive + Owner + Group + Agent`, each under its own heading, placed ahead of NanoClaw's canon and module sections.

### What exists today (checked in the fork, 2026-11-21)

* One layer: a per-group file `instructions.prepend.md` in the group folder, read by `readGroupPersona` and emitted as a `# Persona` section
  first in the composed `CLAUDE.md`; created once from the template (`stageGroupPersona`, flag `wx`: never overwrites). The composed file is
  rebuilt on every container start, so a change reaches the agent at its next spawn.
* The group folder is mounted read-write into the agent's container. So **today the agent can rewrite its own persona file**. For layers 1 to 3
  that is wrong, and for layer 4 it should be a choice, not an accident.

### Design

* **Storage outside the agent's reach.** Layers live in the instance's private area (`~/console/prompts/`, the console's one writable path),
  not in `groups/<folder>`. The host reads them when it composes. Layout: `hive/`, `owner/`, `groups/<name>/`, `agents/<agentGroupId>/`, each
  with numbered versions (`0001.md`, ...) and a `current` pointer, plus `layers.json` (group membership: which agents belong to which named
  group, validated against `ncl groups-list`). History is the version files plus the audit log (who, when, layer, before/after hashes).
* **One small fork change** (its own hive-v release): the compose step also reads the four layers from a directory named by an environment
  variable (the same pattern as `NANOCLAW_SHIMS_DIR`), with the same safe-read rules as `readGroupPersona` (no symlinks, regular files
  only, size cap per layer). Absent directory = today's behaviour. The existing `instructions.prepend.md` becomes the fallback agent layer
  until migrated, then is imported once as layer 4 and retired. No new `ncl` operation is needed.
* **Authority.** Layer 1 is the operator's. For nanotest the operator holds the login, so it is editable in the page; for a tenant it is shown
  read-only and shipped by infra (declared per deployment, `prompt_layers: {hive: editable|readonly}`). Layers 2 to 4 are the instance
  holder's. Editing needs edit mode (fresh TOTP), as for shims.
* **The editor.** Per layer: text, byte size beside the budget (per-layer cap and the composed total), a diff against the previous version,
  preview of the composed document for a chosen agent (which layers, in order, which sections the cap would drop), save, and one-click
  rollback (a rollback is a new version). "Applies at the agent's next start" with the existing restart button.
* **Safety.** Prompt text is operator-authored but displayed escaped; a save never includes secrets by construction, but the page warns when a
  layer looks like it holds a token or key. Agent-authored text is never a layer (an agent that wants its prompt changed asks; the page shows
  the request). Layers are not in the vault or in any repo: they are private instance data, backed up with the instance.
* **Open questions for the operator:** whether "group" means a set of agents you name (this design) or something NanoClaw already has; whether
  an agent may propose edits to its own layer 4 (a queue the operator approves) or never.

### Build order (replaces steps 3 and 4 above)

0. Independent security review of `hive-console` (due; before any feature that writes persona text).
1. Projected settings with ranges (read, validate, write through `ncl`).
2. Fork: layered-prompt compose + migration of existing personas; release; pin; apply with go-ahead.
3. Console: layer storage, editor, diff, preview, rollback, group membership.
4. `scripts/hive` helpers: show the composed prompt for an agent, list versions.
