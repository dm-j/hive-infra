# Channels (NanoClaw chat adapters)

Procedure: the `hive-add-channel` skill. Why this way: `docs/nanoclaw-release-process.md`.

A channel is third-party code that runs inside the NanoClaw host process with network access and the bot token. So each one is
added to the fork once, from a **recorded upstream `channels` SHA**, its diff reviewed, then released and declared per deployment.
Never copy from the tip of the `channels` branch at install time; never apply a channel skill inside a tenant.

## Status

| Piece | State |
|---|---|
| Channels in the fork | none yet (the CLI channel ships with core and is always on) |
| Host egress through OneCLI (fork module `host-egress`; per-deployment `egress_hosts`; unit env `HIVE_EGRESS_HOSTS`/`HIVE_EGRESS_GATEWAY`; verify asserts the unit matches) | **built 2026-12-13, released as hive-v0.1.14** (declared hosts only; "all outbound except a direct list" is a later mode). A channel adapter in the host process calls its API host through the gateway as the host's own OneCLI identity `nanoclaw-host`, so the real token lives in OneCLI and `.env` holds a dummy |
| Per-deployment declaration (`nanoclaw_channels`, catalogue of token keys and hostnames in group_vars, verify assertions) | **not built**: build it with the first channel, in the same release |
| `scripts/hive channel-secret <deployment> <channel>` (silent prompt; stores the token in the tenant's OneCLI with `onecli secrets create` and a URL template, grants it to that group's agent only; **writes no file**) | **not built**: same |
| `.env.template` (key names with no values or dummy placeholders; rendered by the role as the tenant's starting `.env`; verify compares key NAMES in the real `.env` to it) | **not built**: same |
| Transcript export to the vault (covers every channel: it reads the session databases) | **built** 2026-11-19 (vault tools v0.4.0). Capture only: recall needs the sealing and digest jobs (see `docs/operator-todo.md` B1) |

## Allowlist (decided 2026-11-24, not yet enforced by code)
The registry below IS the allowlist: a channel row (recorded SHA, reviewer, date) means it may be added by the pipeline without a new decision. Anything not here needs the operator to add the row first.
A deployment may set an explicit acknowledgement to use an unreviewed channel at its own risk; verify reports it, and pins, the review report and CLI approval still apply (`docs/decisions.md`, 2026-11-24).

## Registry (one row per channel in the fork)

| Channel | Upstream `channels` SHA | npm package@version | Placeholder key in `.env` (the real token is a OneCLI secret) | Hostnames it needs | Pairing / human steps | Reviewed | Released in |
|---|---|---|---|---|---|---|---|
| (none) | | | | | | | |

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
