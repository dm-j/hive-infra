# Management page (design 2026-11-19; build step 1 prepared, not applied)

Status: `hive-console` v0.1.0 (repo `~/hive-console-dev`, local only) and the dormant role `roles/hive_console` exist. Nothing is deployed:
no deployment declares `console:` yet. Steps 2 to 5 below are not built, and an independent security review is due before the first real use (self-review done 2026-11-22: `docs/console-review-2026-11-22.md`, not independent).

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

## Prompt editing and context feeds (revised 2026-11-21)

Decided: **one editable layer per agent is enough** (its persona and standing instructions: Lumen's character, Computation's "solve
calculation and data tasks with ad-hoc Python, JavaScript, TypeScript and Bash scripts"). The four-layer idea (hive, owner, group, agent)
is shelved; the Hive-wide text already ships in the pinned build (`PROJECTED_CONTRACT`), and a shared layer can be added later as a second
file in the same mechanism.

### 1. The persona editor (one layer)

* Today the persona is `instructions.prepend.md` in the group folder, which the agent can rewrite (the folder is mounted read-write). The
  page edits it where the agent cannot: `~/console/prompts/agents/<agentGroupId>/NNNN.md` with a `current` pointer, history kept, rollback
  = a new version, diff against the previous version, size shown against the cap, composed preview. The host reads that file in
  `readGroupPersona`'s place (fork change, environment variable for the directory, same safe-read rules; the old file is the fallback until
  imported once). Edit mode required. Applies at the agent's next start.

### 2. Context feeds (requested: the calendar "at her fingertips")

What exists: a projected-session agent's context is rebuilt every turn as ONE message (`<briefing>`, `<recent-turns>`, new message) after a
system prompt that is stable (persona, contract). So the persistent cache prefix is the system prompt, and anything before the changing part
of the message extends it.

* **A feed** is a small markdown file, written by the host (never by an agent), that the container reads at every turn and places FIRST in
  the per-turn message as `<calendar as-of="...">`, ahead of `<briefing>`. While the feed is unchanged it extends the cached prefix; when it
  changes, only text after it loses the cache. That is the trade-off the operator accepted: tokens spent only when the calendar changes
  instead of a fetch every few turns.
* **Delivery:** the feeds directory (`~/nanoclaw-feeds/<agentGroupId>/`) is bind-mounted read-only into the container as a directory, so a
  refresh is seen on the next turn with no restart. The mount is added by the existing spawn-prepare hook. Fork change (own hive-v release):
  mount, read at turn build, size cap per feed and in total, an "as of" stamp, a staleness note in the contract text ("a feed older than its
  stated limit may be out of date: say so").
* **Refresh:** a host-side job (systemd timer under the tenant, dormant until declared) fetches, renders and writes atomically; it is code in
  its own repo, pinned like everything else. For a calendar: today plus the next N days, local time zone, one line per event with time,
  title, place, attendees count, and the next free slots; changes only rewrite the file when the rendered text differs (so the cache is not
  invalidated by a timestamp). Agents opt in per agent: Routine (today, scheduling) and Lumen (today and the week).
* **Untrusted text:** event titles, descriptions and attendee names come from other people (an invite from a stranger is an injection path).
  Feed text is rendered as quoted `> ` blocks under an untrusted-text rule, descriptions are cut to a short length or left out, and the
  feed never carries links or instructions as such.
* **Privacy:** a feed puts calendar content into the inference provider's context. It is per agent, declared in `host_vars`, and listed in
  the page.
* **In the page:** per agent, the feeds it receives (on/off inside the operator's ceiling), last refresh time, age, size, a preview of
  exactly what the agent sees, and a refresh-now button (a refresh is a read of the source, not a change of the agent).
* **Open decision:** the calendar source. Options: Google Calendar API with a read-only OAuth grant (expands recurring events properly,
  needs a client and a refresh token stored 0600), or the calendar's private iCal address (a bearer secret in one file, needs a
  recurrence-capable parser, simplest to start). Also whether the calendar is Google, iCloud or something else.

### Build order

0. Independent security review of `hive-console` (due; it precedes any feature that writes prompt text).
1. Projected settings with ranges.
2. Fork: persona from the instance directory, and the feeds mount and turn-time injection; release; pin; apply with go-ahead.
3. Feed refresher for the calendar (dormant role), then declare it for Routine and Lumen.
4. Console: persona editor, feeds panel.
5. `scripts/hive` helpers: show the composed prompt and the feeds an agent receives.
