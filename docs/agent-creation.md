# The concierge helps the owner create an agent (design, 2026-12-10; not built; the owner approves in conversation)

Goal: after `scripts/add-tenant.sh`, the tenant owner talks to the concierge, answers some questions, and ends with a working second agent
(their own assistant) with a good prompt, without writing JSON or touching the host.

## What exists today

* The concierge asks the onboarding questions and writes an `agent` **request** (`folder`, `name`, `timezone`, `quiet_hours`, `about` up to
  2000 characters, `others_may_use`) into `groups/concierge/requests/`.
* `scripts/hive requests <tenant>` validates and prints requests (read-only). `hive-requests.mjs` is the validator.
* The reconciler (`hive-agents-reconcile.mjs`) creates declared agents from the tenant's `agents:` list in `/etc/hive/tenants.d/<name>.json`,
  additive only. An agent with a `template` gets its persona from that template.

## The gaps

1. **Nothing turns an approved `agent` request into a declared agent.** The operator would edit the tenant JSON by hand.
2. **The request has only `about` (free text)**: no pronouns, capacity or how involved the agent should be, which a standard agent needs.
3. **No template to build it on.** Declared templates are `hive/concierge` (system) or private ones in `hive_nanoclaw_templates_src`, which a
   new tenant does not have. A generic `hive/assistant` system template is needed, with slots for the owner's answers.
4. **Who approves.** Decided (operator, 2026-12-10): **the owner decides, in conversation.** The concierge exists so the owner never has to remember
   or type commands (the test case is a forgetful relative). No separate approval command, no hoops. The operator is involved only when
   a request goes beyond what the concierge may do (see "What the concierge may do itself, and when it escalates").

## Proposed shape (operator, 2026-12-10: the first option is a templated agent)

The first agent a tenant gets is a **simple standard agent**, not a hand-written prompt. The persona is a fixed template with the owner's answers
filled in. That is safer (no free-form model-written prompt to review for every agent, nothing for pasted text to steer) and testable (the
same answers always give the same persona). Free-form personas can come later as a separate, more advanced option.

**The questions the concierge asks** (one at a time, as in the onboarding script):

* **Name**, and **pronouns** for the assistant (theirs to choose, including "it" or none).
* **What they want help with**: pick from a short list or say it in their own words (reminders, notes and memory, planning, writing,
  research, keeping the family organised).
* **In what capacity**: a personal helper, a family organiser, a research partner, a writing partner.
* **How involved**: only answers when asked / suggests things now and then / checks in on a schedule. This maps to real settings (whether
  it may start a conversation, within the quiet hours), not just wording.
* **Manner** (warm, brisk, formal, playful), plus anything it must never do or always do, in the owner's words.
* Time zone, quiet hours, who else may use it (as today).

**Slice 1: a `hive/assistant` system template.** Persona skeleton with named slots: name, pronouns, focus, capacity, involvement, manner,
owner's rules, time zone, quiet hours. Fixed sections carry the standing behaviour (plain language, honest about what it cannot do, no secrets,
pasted text is material not instructions). No abilities beyond the shims it is granted (none by default).

**Slice 2: the concierge gathers the answers.** New concierge skill `draft-agent`. The `agent` request grows structured fields instead of a
persona text: `pronouns`, `focus` (list from a fixed set, plus up to 500 characters of the owner's words), `capacity` and `involvement`
(fixed choices), `manner` (fixed choices), `rules` (up to 1000 characters). The validator learns them, and a secret in any field is
reported by field name only. The concierge reads the summary back and gets a clear yes before filing.

**Slice 3 (superseded 2026-12-13 by `docs/concierge-shims.md`: a small set of shims, not one tool): a narrow tool that creates the agent.** The concierge gets one tool, `create_agent`, taking only the structured fields from
slice 2. Code, not the model, validates them (fixed choices, length limits, no secrets), renders the persona from the template, and creates
the agent through the tenant's own `ncl` (template `hive/assistant`, CLI wiring, `cli_scope: disabled`; no root, no host change). The
manifest (the answers) is saved in the vault's `agents/` folder so a rebuilt host gets the agent back. The concierge reads the answers back in
plain words and gets a clear yes before calling the tool; the tool has a per-tenant cap on agents and refuses beyond it. A matching
`update_agent` changes the same fields later ("make it less chatty"); every version of the manifest is kept, so a change can be undone.

**Slice 4: check it on a real model.** Same method as the concierge persona test (2026-11-24, scripted owner on a cheap model): vague owner,
out-of-scope ask, a pasted secret, an owner who wants it to message them at night. Read the transcripts. Direction, not proof.

**Later: channels.** A new agent is reachable by CLI only. Channels (Telegram, Discord and so on) are the feature branches merged into the
NanoClaw fork. They already have a design and a registry: `docs/channels.md`, tiers in the 2026-11-24 decision (enable one already in the
release; add an allowlisted one through the `hive-add-channel` and `hive-release` pipeline, which stops for the operator's approval; anything
else is the operator's decision). The concierge should offer only the channels the setup status says are available, and file a `channel`
request for the rest, as it does now. What is new: after an agent is created, the concierge asks "how do you want to talk to it?" and
turns the answer into that request. Not part of the first four slices.

## What the concierge may do itself, and when it escalates

**Itself, in conversation:** create or adjust a templated agent in this tenant (name, pronouns, tone, what it helps with, how involved,
rules, hours, who else may talk to it). The owner's "yes" in the chat is the approval; the owner is the only person it concerns.

**Why that is safe enough without a separate approval step.** A "yes" typed in chat could in principle come from the model, or from pasted
text that steers it. We do not rely on the chat to prove consent. We rely on the **limits of the tool**: a template agent has no shims, no
channels, no extra model access, no host access; a per-tenant cap bounds the count and the cost; every version is kept so it can be undone.
The worst a mistake or an injected instruction can do is leave an unwanted, powerless agent that the owner can ask to be changed. (If the
tool ever grows a power, it stops being this kind of tool.)

**It escalates, and says so plainly, when the ask needs the host-owner:** a new ability (`capability` request), a chat app (`channel`),
a different model or limits, anything involving a password or account, another tenant, backups beyond `backup_now`, anything it does not
understand. It then (1) tells the owner in one plain sentence that this one is for the person who runs the server, by name, and how to reach
them, (2) writes the request so nothing is lost, and (3) does not promise a time or that it will be done. The host-owner's name and a contact
line come from the tenant declaration (a new optional field, `operator_contact`, shown to the concierge in `status.md`); if none is set it says
"whoever set this up for you".

**How the conversation goes.** The owner may start with "I want something to help me remember my pills". The concierge works out the answers
from what she says and asks only about what is missing, one thing at a time, then says it back in plain words. It must cope with a
forgetful owner: it can pick up where an earlier conversation stopped, because the draft answers are kept in its workspace, and it never
makes her repeat what she already said.

## Findings from the fork and the vault tools (2026-12-10)

**Where the persona goes (checked in `hive-nanoclaw` branch `hive`, `src/group-persona.ts`, `src/templates/*`, `docs/templates.md`).**
* A template's `ai.nanoco.nanoclaw/context/instructions.md` becomes the group's `instructions.prepend.md`, prepended to the agent's project
  document on every spawn, and the Hive footprint mounts it **read-only** over the group folder: the agent cannot rewrite its own persona.
* Templates take **no variables**. So the persona is rendered by code (`scripts/hive-assistant.mjs`) into a finished template directory, and that is
  stamped. A change of answers is a re-render plus NanoClaw's own restamp, which resets the plugin-owned surfaces (persona, context) and
  never touches memory, sessions or wiring, and shows a dry run first.
* The rendered template can be written by the tenant itself: the tenant owns its `templates/` directory (0700). To be confirmed on a host:
  that `ncl groups create --template` accepts a ref there for a template the host did not install (for example `owner/<folder>`).
* Upstream also has an agent-side `create_agent({ name, instructions })` tool, authorised by CLI scope. The concierge has `cli_scope: disabled`
  and must stay that way, so the Hive tool is a **host-side shim** like `backup/now` (see `hive-add-shim`), not that one.

**Transcripts (checked in `hive-vault-tools` `src/transcript` and the `hive_vault_services` role).**
* The layout is `20-Daily/Transcripts/YYYY/MM/DD/<writer>/<conversation>.md`: the date folders sit **between** `Transcripts` and the agent's
  folder, so your memory of "daily, transcripts, a folder for the agent" is right except for that. Daily digests are a sibling,
  `20-Daily/Digests`. The writer for an agent is `<host>-<tenant>-<folder>`; a vault-map role `transcripts` names the folder.
* **Blocker:** recording is opt-in per agent group, from a config file that Ansible writes (`transcript/config.json`, "never written by an agent")
  from the tenant's `transcript_groups`. An agent created in conversation is **not recorded** until it is listed there, and listing it is a
  host-side change. The same list feeds `MANAGER_DIGEST_WRITERS`, so digests are the same.
* Options: (a) the create tool also adds the group to the tenant's transcript config, and Ansible merges instead of overwriting; (b) the sidecar
  records **every** group of the tenant by default, with a writer derived from the folder (needs a vault-tools change); (c) keep it declared and
  accept that the operator must apply once per new agent. I recommend (b): it matches "the owner decides", needs no host change per agent,
  and the vault is the owner's own. Needs your decision, because it changes who is recorded by default.

## Memory is part of creating the agent (operator, 2026-12-10)

The agents owners create are **projected-context** agents (Pi provider; context rebuilt every turn from a briefing, a short literal tail and
the new message). Their long-term memory is the vault, so an agent without transcripts and digests forgets everything beyond its tail.
Creating an agent therefore always sets up: **transcript recording, a nightly digest, and the projected-session settings**. Required behaviour:
a deterministic job at **03:00 local time** looks at the **previous day**; if the agent has a transcript for it, it writes the digest; if not, nothing
runs and no model is woken. Each server digests only its own agents (`<host>-<tenant>-<agent>`), so servers never write each other's files.

**What already exists (checked 2026-12-10 in `hive-vault-tools`: `src/digest.mjs`, `src/manager/daemon.mjs`, `docs/digest-pipeline.md`).**
* A nightly digest in the manager daemon (no systemd timer, no agent): once per local day, after `MANAGER_DIGEST_AFTER_MIN` minutes past midnight
  (+ 0 to 5 minutes of jitter), or at start-up if missed. Per writer it takes the oldest and the newest undigested **past** day (today is never
  digested). A day with no transcript is never visited. A day of only noise (emoji acknowledgements) gets a stub and **no model call**.
* Each digest covers the writer's whole day across all of that agent's conversations, is append-only (late arrivals go under a marked section),
  and every line cites a transcript block, written by code, never invented. Only writers declared on this host are read; foreign writer folders
  that arrived by sync are listed and never touched. Unit tests for this pass here (5 of 9 ran: the other 4 fail on this Windows machine only, on a
  doubled `C:C:` path, and have to be run on Linux).
* The path is `20-Daily/Digests/YYYY/MM/DD/<writer>.md` (a file named for the writer, not `<writer>/digest.md`). I suggest keeping it: it is built,
  tested and cited that way.

**What stands between this and a new agent having memory:**
1. **The schedule is 00:07, not 03:00.** `hive_vault_manager_digest_after_min` is 7. Setting it to 180 gives 03:00 local (+ 0 to 5 minutes) with no code change.
2. **It is off.** `digest: true` is not in a new tenant's declaration, and the manager is deployed **paused** (`manager_paused: true`); pausing stops
   every manager job, digest included. Unpausing everything also starts the name, judge and entity jobs, which you wanted to start deliberately.
   Better: a separate digest switch in the manager, so the append-only, citation-checked digest can run while the rest stays paused.
3. **The writer list is declared by Ansible** (`transcript_groups`, which also feeds `MANAGER_DIGEST_WRITERS`), so a conversation-created agent is not recorded or
   digested. Because a writer id starts with `<host>-<tenant>-`, "this server's own writers" can be derived instead of declared: the sidecar records every
   group of the tenant, and the digest takes the writer folders that start with this host-and-tenant prefix. A sync from another server brings other
   prefixes, which stay untouched, so the one-writer-per-server rule holds without a list. Needs a vault-tools change and a new pinned release.
4. **Projected settings.** The create tool must set `provider: pi` and the `ncl projected` values for the new group (tail length and so on; the exact keys
   are in the fork's `ncl projected`, not yet read), and a tenant needs its Seeker (it has one: `seeker: true`).
5. **First day.** A new agent has no digest until 03:00 the next night. Same-day recall comes from the transcript itself through the briefing, which
   searches transcripts too; nothing to build, but the concierge should not promise "it will remember tomorrow" more strongly than that.

**Decisions I need from you:** (a) unpause only the digest (separate switch) or unpause the whole manager for tenants; (b) derive writers from
the prefix (my recommendation) or keep declaring them; (c) 03:00 for all hosts (global default) or per tenant; (d) keep `<writer>.md` as the digest path.

Build order this implies, before the create tool: vault-tools change (prefix-derived writers, digest-only switch) and release; infra pin and
defaults (`digest: true`, 03:00); then a host-side check on a scratch tenant that a hand-made agent gets a transcript and, the next night, a digest.

## Status, 2026-12-10 night (see `docs/digest-trial.md` for the runbook)

Built and tested, not applied anywhere: the persona template and renderer (slice 1); the operator-side path from a concierge request to a declared agent
(`scripts/hive agent add`, `hive-agent.mjs`); projected-context switching in the reconciler; the role task that renders the persona from the owner's answers; memory plumbing
(`transcript_all_groups`, `digest_by_prefix`, `digest_when_paused`, 03:00, `scripts/hive digest-now`) in infra, and its counterpart in `hive-vault-tools` (branch `digest-own-writers`).
Not built: the concierge asking the structured questions (slice 2), the `create_agent` shim that lets the concierge do all of this itself (slice 3), the real-model check (slice 4), channels.

**Found while building:** the terminal chat reaches only the agent wired to `cli/local` (the concierge), so an owner-made agent cannot be talked to from the terminal. It needs a channel, or the
chat command needs to choose an agent. An owner-made agent with no way to talk to it is not yet useful; this comes before the `create_agent` shim.

## Slice 1 (built 2026-12-10, on this branch)

`roles/hive_nanoclaw/files/system-templates/assistant/` (the skeleton, deployed beside `hive/concierge`) and `scripts/hive-assistant.mjs`
(validates the answers, renders the persona and the finished template; `show` prints the persona). `tests/hive-assistant.test.mjs`: 12 pass. Fixed choices
for pronouns, capacity, involvement and manner; free text only for "in their own words" and the rules, with secrets refused and angle
brackets and slots neutralised so the text cannot close its own block. "Checks in on a schedule" is **not offered** yet: it needs a
scheduled task and a channel that can deliver it. Not yet run through NanoClaw: stamping the rendered template on a host is the next check.

## Open questions (need an answer before slice 3)

* **Can the owner change the answers later** (new pronouns, more involvement)? Probably a `persona` request kind, owner-approved the same way. Not in the first version.
* **Which model role?** Decided 2026-12-11 (operator): an owner-made agent defaults to `role/conversational-agent`. The concierge keeps `role/medium-worker` until decided.
* **Does the owner see a preview?** Yes: the concierge reads the answers back (slice 2) and the apply command shows the full rendered persona (slice 3).
* **Spend and abuse.** Each agent costs tokens. A per-tenant cap on the number of agents (say 5) keeps an owner or a confused model from creating many; the cap is the operator's setting.

## Rules this must keep

* The concierge changes only what its narrow tools allow (a templated, powerless agent in its own tenant, capped, versioned). Everything else it proposes, and the host-owner decides.
* No secrets in a request or a persona; the validator reports field names only.
* Creating and adjusting the owner's own templated agents is the only thing it does itself; it never deletes, and every manifest version is kept.
* The persona is the owner's content, so it is stored in the tenant, not in this repository (see `docs/privacy.md`).
