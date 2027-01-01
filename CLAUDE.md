# hive-infra: notes for Claude (and for the operator, who forgets too)

This repo declares and verifies the Hive host. The operator is the only one who decides to change a host.

## Before you do any of these, read the doc and use the skill

| Task | Read | Skill (in `.claude/skills/`, also linked from `~/.claude/skills/`) |
|---|---|---|
| Any change to the NanoClaw fork that must reach a host; rollback | `docs/nanoclaw-release-process.md` | `hive-release` |
| Add a chat channel (Telegram, Discord, ...) | `docs/channels.md` | `hive-add-channel` |
| Merge upstream NanoClaw into the fork | `hive-nanoclaw-dev/docs/hive-footprint.md` | `hive-sync-upstream` |
| Setup status, a tenant's concierge requests, "what's next" for a deployment | `docs/decisions.md` (concierge entries) | `hive-concierge` |
| A shim for an agent (host capability, wrapped CLI or MCP tool, vault writer); a `capability` request | `.claude/skills/hive-add-shim/` (`nanoclaw.md` or `hermes.md`), `tests/shim-adherence/README.md` | `hive-add-shim` |
| Install Hive on a blank or test machine; the installer stopped | `docs/blank-to-agent.md`, `docs/test-server.md` | `hive-install` |

Do not reinvent these procedures, and do not use upstream's `add-<channel>` / `update-nanoclaw` skills inside a tenant.

## Standing rules

* Source in repos, pinned builds (tag AND hash), declared in Ansible, asserted by `scripts/hive verify`, optional parts dormant.
* No host change (apply, restart, anything outward-facing) without the operator's go-ahead for that change.
* No secrets in repos, command lines, logs or chat. Tenant secrets: `~/nanoclaw/.env` (0600) written by the operator. Personal agent
  content (personas): `~/hive-private/`, only its path is declared here.
* Git pushes (operator, 2026-11-24): push freely to any branch that is not a main line (`main` in hive-infra and hive-vault-tools, `hive` in the fork);
  branch when work would otherwise sit on a main line; merging or pushing a main line needs the operator's go-ahead; remind the operator of
  unmerged branches. Never force-push.
* **`docs/my-todo.md` is the operator's action list and must stay current** (operator, 2026-11-26): whenever work leaves something only the operator can do or decide, add it there in the same session with the exact steps and a "done when" check; tick it off or delete it when it is done; then copy the file to the Syncthing root (`/home/nanotest/Hive/my-todo.md`). Never let a to-do live only in chat.
* Each release is logged in `docs/release-log.md` (append only).
* Debug capture of inference traffic (`debug_inference`) is for looking, not for production; check it is off when a task ends.

## Where things are

`docs/status.md` (where we are: what is live, dormant, designed, not started; start here), `docs/staging.md` (the staging tenant: what it is, first apply, checks), `docs/owner-guide.md` (the operator's own to-do for running the server safely: Tailscale, login, backups), `docs/as-built.md` (the host), `docs/decisions.md`, `docs/procedures.md`, `docs/secrets-and-data.md`, `docs/my-todo.md` (the operator's action list: one place, ordered, exact steps; keep it current) and `docs/operator-todo.md` (history and roadmap), `docs/container-broker.md` (design: tenants without a Docker socket), `docs/management-page.md` (design: per-instance management page), `docs/portable-agents.md` (design: agents that can move between hosts, scratch and file exchange; build status), `docs/time-zones.md` (design: the assistant keeps the owner's clock when travelling; not built), `docs/privacy.md` (who can see what; the four tiers; the rules for anything that touches tenant data), `docs/split-vault.md` (design: the vault on the owner's own machine; not built), `docs/backups.md`, `docs/embeddings-via-router.md`, `docs/tenant-inference.md` (a tenant with its own inference endpoint), `docs/blank-to-agent.md` (the install guide).
