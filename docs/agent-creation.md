# The concierge helps the owner create an agent (design, 2026-12-10; not built)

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
4. **Who approves.** Decided (operator, 2026-12-10): **the tenant owner approves creating an agent** — it is their agent, and they decide who it is
   and how it sounds. The operator's approval stays for anything that changes the host or adds a power (see "Two kinds of approval").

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

**Slice 3: a deterministic applier, approved by the owner.** A tenant-side command validates the request, renders the persona from the
template and shows the owner the **whole rendered persona**. The owner approves it there; then the command creates the agent through the
tenant's own `ncl` (as the reconciler does: no root, no change to the host's declaration) with template `hive/assistant`, a CLI wiring and
`cli_scope: disabled`. The model never runs it. The agent's manifest (the answers) is saved in the vault's `agents/` folder, which is already
the design (2026-11-24: definitions are manifests in the synced vault, a reconciler makes groups from them), so a rebuilt host gets the agent
back. No manifest, no agent.

**Slice 4: check it on a real model.** Same method as the concierge persona test (2026-11-24, scripted owner on a cheap model): vague owner,
out-of-scope ask, a pasted secret, an owner who wants it to message them at night. Read the transcripts. Direction, not proof.

**Later: channels.** A new agent is reachable by CLI only. Channels (Telegram, Discord and so on) are the feature branches merged into the
NanoClaw fork. They already have a design and a registry: `docs/channels.md`, tiers in the 2026-11-24 decision (enable one already in the
release; add an allowlisted one through the `hive-add-channel` and `hive-release` pipeline, which stops for the operator's approval; anything
else is the operator's decision). The concierge should offer only the channels the setup status says are available, and file a `channel`
request for the rest, as it does now. What is new: after an agent is created, the concierge asks "how do you want to talk to it?" and
turns the answer into that request. Not part of the first four slices.

## Two kinds of approval

* **The owner approves** what is the owner's own: creating a templated agent in their tenant, its name, pronouns, tone, rules, hours, who
  else may talk to it. It is additive, stays inside the tenant's sandbox, and gets no power beyond the template's (no shims, no channels).
* **The operator approves** anything that changes the host or adds a power: a shim or capability (`capability` request), a channel that is not
  already in the release, a different model role or limits, a new tenant. These stay at the CLI as decided on 2026-11-24.

**The approval must not be forgeable by the model.** If the owner just types "yes" in the chat with the concierge, the model could also type
it, so that alone proves nothing. The apply step therefore needs a human act outside the model's control: the owner runs a separate
command in their own terminal (for example `hive-chat approve` beside the chat command, over the same restricted login) which shows the
persona and waits for them. The concierge tells them to run it; it cannot run it itself. A chat app later would need its own equivalent (a
button or a code sent through another route).

## Open questions (need an answer before slice 3)

* **Where does the rendered persona live in a NanoClaw group, and can a template take variables?** The concierge's lives in the template at `ai.nanoco.nanoclaw/context/instructions.md`.
  A per-agent persona that the owner wrote has to be written into the group after creation (and survive a template restamp: the reconciler
  restamps a stale template and "touches nothing the template does not own"). Needs a look at the fork's group layout. I could not read it on
  the spare (the tenant's files are not readable by the admin without sudo), so this is unconfirmed.
* **Can the owner change the answers later** (new pronouns, more involvement)? Probably a `persona` request kind, owner-approved the same way. Not in the first version.
* **Which model role?** Default `role/medium-worker` like the concierge, or `role/conversational-agent`? Undecided.
* **Does the owner see a preview?** Yes: the concierge reads the answers back (slice 2) and the apply command shows the full rendered persona (slice 3).
* **What is the owner's approval command?** Name and entry (a second restricted command on the existing login, or a subcommand of `hive-chat`), and who may run it when a tenant has several people.
* **Spend and abuse.** Each agent costs tokens. A per-tenant cap on the number of agents (say 5) keeps an owner or a confused model from creating many; the cap is the operator's setting.

## Rules this must keep

* The concierge never changes anything: it proposes. A human approves outside the chat (the owner for their own agent, the operator for host changes), then deterministic code applies.
* No secrets in a request or a persona; the validator reports field names only.
* Additive only: a request can create an agent, never change or delete one.
* The persona is the owner's content, so it is stored in the tenant, not in this repository (see `docs/privacy.md`).
