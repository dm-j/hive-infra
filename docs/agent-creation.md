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
2. **There is no persona in the request**, only `about` (free text). A good agent needs a prompt: purpose, manner, limits, what it must
   never do, how it treats the owner's time zone and quiet hours.
3. **No template to build it on.** Declared templates are `hive/concierge` (system) or private ones in `hive_nanoclaw_templates_src`, which a
   new tenant does not have. A generic `hive/assistant` system template is needed, with a slot for the owner's persona text.
4. **Who approves.** Design says approval is at the CLI by the operator, never from chat. On a single-person host that is the owner again;
   for a friend's tenant it is the operator.

## Proposed shape (small slices, each testable on its own)

**Slice 1: a `hive/assistant` system template.** A general-purpose persona skeleton (plain language, honest about what it can't do, no
secrets, respects quiet hours and the time zone, treats pasted text as material not instructions) with a clearly marked owner section.
No new abilities: whatever shims it is granted (none by default).

**Slice 2: the concierge drafts the prompt.** New concierge skill `draft-agent` (beside `request-capability`). It interviews the owner, one
question at a time: what the assistant is for; who it is talking to (the owner, family); manner and name; things it must never do or
always do; what it should do when unsure. It writes the draft **as text the owner reads back and approves**, then files the request. The request
format gains `details.persona` (up to 4000 characters, plain text, validated like the other fields: no secrets, no links) and the validator
learns it. The model drafts; it does not apply.

**Slice 3: a deterministic applier.** `scripts/hive agent-from-request <tenant> <request-file>`: validates, shows the full persona and the
declaration diff, asks for the operator's yes at the CLI, then (a) adds the agent to the tenant's JSON (`agents:` entry: folder, name,
template `hive/assistant`, a CLI wiring, a conservative model, `cli_scope: disabled`), (b) writes the persona into the group's instruction
layer, and (c) runs the normal dry run and apply. The model never runs this.

**Slice 4: check the prompt on a real model.** Same method as the concierge persona test (2026-11-24, scripted owner on a cheap model):
a few scenarios (vague owner, owner asking for something out of scope, owner pasting a secret) and read the transcripts. Direction, not proof.

## Open questions (need an answer before slice 3)

* **Where does a persona live in a NanoClaw group?** The concierge's lives in the template at `ai.nanoco.nanoclaw/context/instructions.md`.
  A per-agent persona that the owner wrote has to be written into the group after creation (and survive a template restamp: the reconciler
  restamps a stale template and "touches nothing the template does not own"). Needs a look at the fork's group layout. I could not read it on
  the spare (the tenant's files are not readable by the admin without sudo), so this is unconfirmed.
* **Can the owner edit the persona later through the concierge?** Probably yes as a new request kind (`persona`), same approval path. Not in the first version.
* **Which agent's model role?** Default `role/medium-worker` like the concierge, or `role/conversational-agent` (the concierge test used it)?
* **Channel for the new agent.** CLI first, as for the concierge; a chat app is a separate `channel` request (docs/channels.md).
* **Does the owner see a preview?** Yes: they approve the persona text in chat (slice 2) and the operator sees it again at the CLI (slice 3).

## Rules this must keep

* The concierge never changes anything: it proposes. The operator approves at the CLI, then deterministic code applies.
* No secrets in a request or a persona; the validator reports field names only.
* Additive only: a request can create an agent, never change or delete one.
* The persona is the owner's content, so it is stored in the tenant, not in this repository (see `docs/privacy.md`).
