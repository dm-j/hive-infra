# Channels (NanoClaw chat adapters)

Procedure: the `hive-add-channel` skill. Why this way: `docs/nanoclaw-release-process.md`.

A channel is third-party code that runs inside the NanoClaw host process with network access and the bot token. So each one is
added to the fork once, from a **recorded upstream `channels` SHA**, its diff reviewed, then released and declared per deployment.
Never copy from the tip of the `channels` branch at install time; never apply a channel skill inside a tenant.

## Status

| Piece | State |
|---|---|
| Channels in the fork | the CLI channel (core, always on); Telegram (released with the next fork release, dormant until declared and given a token) |
| Host egress through OneCLI (fork module `host-egress`; per-deployment `egress_hosts`; unit env `HIVE_EGRESS_HOSTS`/`HIVE_EGRESS_GATEWAY`; verify asserts the unit matches) | **built 2026-12-13, released as hive-v0.1.14** (declared hosts only; "all outbound except a direct list" is a later mode). A channel adapter in the host process calls its API host through the gateway as the host's own OneCLI identity `nanoclaw-host`, so the real token lives in OneCLI and `.env` holds a dummy |
| Per-deployment declaration (`channels: [telegram]` in the tenant declaration; host catalogue `hive_channels` in group_vars: token key, placeholder, hosts, OneCLI secrets, setup steps; unit egress hosts derived from it; `.env` placeholder key added by the apply; verify asserts the key, mode, secret grants and that an undeclared channel has no key) | **built 2026-12-13** |
| `scripts/hive channel-secret <deployment> <channel>` (typed at a terminal, not shown, stored in the tenant's OneCLI as generic secrets with a path template and granted to the NanoClaw host identity ONLY; re-running rotates; **writes no file**) | **built 2026-12-13** (`scripts/hive-channel-secret.mjs`; proven against the real OneCLI with fake values) |
| `.env.template` (key names only) | not built as a file: the catalogue is the template (each declared channel's one key, holding a placeholder); verify checks the keys named in the catalogue |
| Transcript export to the vault (covers every channel: it reads the session databases) | **built** 2026-11-19 (vault tools v0.4.0). Capture only: recall needs the sealing and digest jobs (see `docs/operator-todo.md` B1) |

## Allowlist (decided 2026-11-24, not yet enforced by code)
The registry below IS the allowlist: a channel row (recorded SHA, reviewer, date) means it may be added by the pipeline without a new decision. Anything not here needs the operator to add the row first.
A deployment may set an explicit acknowledgement to use an unreviewed channel at its own risk; verify reports it, and pins, the review report and CLI approval still apply (`docs/decisions.md`, 2026-11-24).

## Registry (one row per channel in the fork)

| Channel | Upstream `channels` SHA | npm package@version | Placeholder key in `.env` (the real token is a OneCLI secret) | Hostnames it needs | Pairing / human steps | Reviewed | Released in |
|---|---|---|---|---|---|---|---|
| Telegram | `601a613d5a640a6245159ce6027e76ac597a95fa` (upstream `channels`) | `@chat-adapter/telegram@4.41.1` + `@chat-adapter/shared@4.41.1` (published 2026-09-28, Vercel maintainers, no install scripts, no other new packages) | `TELEGRAM_BOT_TOKEN` (placeholder only) | `api.telegram.org` (`/bot<token>/...`, files under `/file/bot<token>/...`) | create the bot with @BotFather; `scripts/hive channel-secret`; restart; pair (code sent to the bot) | 2026-12-13, Claude (operator sign-off pending); notes below | the release after hive-v0.1.14 |

## Where a channel's token lives (decided 2026-11-24)

The real token is a OneCLI secret, never a file. OneCLI injects it into outbound requests by URL template or regex (built for
Telegram: the token sits in the `/bot<token>/` path of `api.telegram.org`). The tenant `.env` holds only a **dummy placeholder** so
the adapter starts; a dummy is not a secret, so the concierge may read it. Per channel the catalogue records the hostname, the URL
template and the placeholder key. Verify asserts the OneCLI secret exists and is granted to the right agent (names and ids, never
values) and that the `.env` has no key outside the template. Inbound webhooks are out of scope until the inbound
verifying-and-stripping proxy exists (`docs/operator-todo.md`); until then use outbound-only transports (long polling).

## What the review checks (written into the row's notes)

Outbound hosts (`grep -n "fetch\|http\|https\|ws://\|wss://"`), how the token is read and whether it is logged or passed to a
container, filesystem writes, `child_process`/`eval`, install scripts of every new dependency (pnpm `onlyBuiltDependencies`
must not grow without the operator's approval), how inbound sender identity maps to users and the unknown-sender policy, and
that the adapter returns nothing (is dormant) when its token is absent.

## Who can talk to an agent (per wiring, operator-controlled)

`ncl messaging-groups` / `ncl wirings` (`sender_scope`, `unknown_sender_policy`, `engage_mode`, `engage_pattern`,
`session_mode`) and `ncl members`. Projected agents keep long-term memory in the vault, not in the session, so per-chat sessions
are fine once the transcript export covers every channel.

## Known limits with the Pi provider

Turns are text only: attachments arrive as placeholders ("[image: … saved to …]") that Pi cannot open. Replies are rendered
through the channel's formatter; check how they look on each new channel.

## Review notes: Telegram (2026-12-13, upstream channels@601a613d5a64, adapter 4.41.1)
Read: `createTelegramBridge`, the pairing interceptor, the pairing store, every `fetch` and `log` call; the rest of the 593-line adapter was read for the questions below, not line by line.
* **Hosts:** only `https://api.telegram.org/bot<token>/...` (getMe, getChat, sendMessage, and the SDK adapter's polling and file calls). `t.me` appears only as a link in a card. All of them are called by the host process, so they go through the OneCLI gateway (hive-v0.1.14 host egress, fail closed).
* **Token:** read from `.env` by `readEnvFile` and put into request URLs; with the placeholder that is not a secret. No log call includes it (the logs name the instance and chat ids). It is not passed to a container. Real token: OneCLI only.
* **Disk:** one file, `<data dir>/telegram-pairings.json` (pairing codes, atomic write). No `child_process`, `eval` or dynamic `import`.
* **Inbound identity:** `telegram:<user id>`. Default unknown-sender policy is `request_approval` (an approval request goes to an owner) for both DMs and groups. Pairing promotes the paired user to OWNER only when the install has no owner yet; on a Hive tenant the CLI user already is the owner, so a paired Telegram user is NOT an owner (and so cannot approve shim cards or sender requests) until the operator grants it. Attachments arrive as text placeholders for Pi agents.
* **Dormant without a token:** yes: the factory returns nothing (`src/channels/telegram-dormant.test.ts`).
* **Dependencies:** two packages added (adapter and shared), both from the same release; `chat` was already present; no install scripts; `onlyBuiltDependencies` unchanged.
* **Open:** the operator decides who may talk to an agent (unknown-sender policy, `sender_scope`, who is owner); a webhook mode exists upstream and must stay off (long polling is configured in code: `mode: 'polling'`).
