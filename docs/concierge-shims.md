# Concierge shims: day-to-day tenant tasks, done by the Concierge, without a foothold (design)

Drafted 2026-12-13 (operator's idea, same day). Status: **design, nothing built**. It replaces slice 3 of `docs/agent-creation.md` (a single `create_agent` tool) with a
small set of shims, and it is the route for most of the "no tenant to a running agent" clumsiness in `docs/tenant-to-agent.md`.

## The principle (operator, 2026-12-13)

A shim is a wrapped script the agent sees as one validated, self-describing tool. That gives us four things a raw `ncl` never could:
1. **Sequences:** one tool call can do several steps in code, in order, with a rollback if one fails. The model does not sequence privileged steps.
2. **Hardcoded arguments:** template, model role, scope and caps are fixed in the shim, not chosen by the model.
3. **Forbidden actions inside an action:** the shim checks and refuses (a field too long, a role not on the list, an agent over the cap).
4. **Absence:** for anything we do not want the agent to do, **we do not write a shim**. There is no deny list to keep correct and nothing to bypass; the Concierge's tool list *is* its capability list.

## What the Concierge can reach today (checked 2026-12-13 on `maple`)

`cli_scope: disabled` (no raw `ncl` in its container), no MCP servers, no extra mounts, no packages, model `role/medium-worker`, and **one** shim, `backup/now`
(`ncl shims pool` shows a pool and an operator **ceiling**, both `backup/now`; a group may run a shim only if it is granted, in the pool and inside the ceiling).
It cannot write files, which is why the request file never appeared. So the box is already right; the work is to add well-chosen doors.

## What an owner reasonably wants the Concierge to do

Four tiers, by how much can go wrong and who decides.

| Tier | The Concierge may | Examples (shim names are proposals) |
|---|---|---|
| **0. Look** (read-only, always allowed) | describe the tenant | `tenant_status` (agents, wirings, last digest, failures, backups, model answering?), `agent_list`, `agent_describe` |
| **1. Do** (reversible, inside the tenant, no approval) | change an agent's *soft* settings | `agent_update` (manner, focus, name, quiet hours), `tenant_timezone` (the owner's current zone, with the review it returns), `chat_with` (wire the CLI to one of the owner's agents), `backup_now` (exists), `digest_now` for one day |
| **2. Do with the owner's approval** (a real approval card, not a typed "yes") | create or remove things, spend or expose more | `agent_create`, `agent_archive`, `agent_model` (choose from a short list of model roles), `search_transcripts` on or off, `digest` on or off for an agent |
| **3. Ask the operator** (a request file the Operator Claude Code reads; the owner is told plainly it needs the host-owner) | anything on the host | a channel (Telegram), a new capability or shim, a model server on the owner's own desktop, secrets, apply, anything that restarts a gateway |

Rule of thumb: **tier 0 and 1 are things you could undo in a minute from the chat; tier 2 are things you would want a second look at; tier 3 are not the tenant's to change.**

## Not provided, on purpose (no shim exists for these)

Granting or revoking shims or roles; agent-to-agent policies; mounts, packages and MCP servers on any group; deleting a wiring or a group outright; scheduled tasks beyond
what a named shim narrows; the router file, OneCLI, secrets, Syncthing pairing, the declaration under `/etc/hive`; anything that reads another tenant's data.
The Concierge also never holds a shim that edits shims. If a task is not on the lists above, it is tier 3 by default.

## The shims, in build order

1. **`tenant_status`, `agent_list` (tier 0).** Smallest and safest; they settle the pattern: the shim script, its `--help` schema, how it reaches the tenant's `ncl` socket, how it is granted, and the adherence test. They also let the Concierge answer "is everything OK?" from facts.
2. **`agent_create` (tier 2).** Fields (all validated in code): `name` (letters and digits, length-limited, unique), `timezone` (a real zone), `quiet_hours` (two times), `about` (free text, length-limited, scanned for secrets and for instruction-like blocks), `manner` (one of a short list), `focus` (items from a short list), `others_may_use` (yes/no). **Hardcoded:** template `hive/assistant`, model `role/conversational-agent`, `cli_scope: disabled`, projected context on, digest on, the per-tenant cap (suggest 5). **Sequence:** validate; render the persona (`scripts/hive-assistant.mjs`); create the group; set its config; enable projected context; save the manifest (the answers, versioned) in the vault `agents/` folder; ask for the owner's approval card *before* step 3; optionally wire the chat. A failure at any step undoes the earlier ones and says which step failed.
3. **`agent_update`, `chat_with`, `tenant_timezone` (tier 1).** `agent_update` changes the same fields later ("less chatty") and keeps every manifest version, so a change can be undone.
4. **`agent_model`, `search_transcripts`, `digest_toggle`, `agent_archive` (tier 2).**
5. **`request_operator` (tier 3).** A narrow replacement for the free-form request file: a typed request (kind, short reason, owner's words) that the Operator Claude Code reads with `scripts/hive requests`. This also closes the "Concierge could not write its request file" finding.
   **Built 2026-12-20** as the system shim `operator/request` (`roles/hive_nanoclaw/files/system-shims/pool/operator/request_host`, tool `operator_request`): writes one validated JSON file into the concierge's own `requests/` (fixed folder, exclusive create, never deletes, at most 40 waiting, secret-looking text refused by field name); unit tests `tests/operator-request-shim.test.mjs` also check it agrees with `scripts/hive-requests.mjs`. **Not yet:** the adherence test (needs the real model in the scratch container), and it is not deployed anywhere: a tenant gets it with `operator/request` in its ceiling and in the concierge's `shims`. New tenants made by `scripts/hive tenant add` get it by default. Found live on `lumen` (2026-12-20): the concierge said honestly that it could not file the request.

## Where the truth lives (the main open design point)

Today `scripts/hive agent add` is run by the operator as root and writes the declaration under `/etc/hive`, which a tenant (and so a shim) cannot touch. For a shim-made agent:
* **The agent itself is created live** through the tenant's own `ncl`, so the owner sees it at once and no apply is needed.
* **The manifest is the tenant-owned record** (in the vault `agents/` folder, so it syncs and is backed up). The reconciler, on the next apply, may *add* an agent that is in a manifest and missing from the group list; it never changes or deletes (the existing rule).
* **Memory must follow without an apply:** the transcript sidecar must record the new agent and the digest must cover it. `digest_by_prefix` already covers any `<host>-<tenant>-*` writer; the recorder needs `transcript_all_groups: true` (declared for `maple`), and this must be checked for every tenant before `agent_create` is turned on.
* `verify` should list agents that exist but are in no manifest, and manifests with no agent, as informational lines.

## Approval

`ncl` marks some commands `[approval]` and has an `approvals` resource for the cards; a tier-2 shim should *require* a card for its irreversible step, which is stronger than a "yes" typed in chat (that could come from the model or from pasted text; see `docs/agent-creation.md`). To confirm before building: how a shim raises a card, where it is delivered when the only channel is the CLI, and what happens if no one answers (expire, never default to yes).

## Operator tier

The operator's side is a different actor, not a bigger Concierge. The Operator Claude Code on the host does host work (apply, router and OneCLI changes, model servers, channels) with the operator approving each change. Its helpers may also be shims, running on the host, behind the operator's ceiling and logged. The Concierge's tier-3 request is the handoff between the two.

## Tests (a shim is not ready until it passes)

* Unit tests for every validator (bad names, over-long text, secret-looking text, over-cap, an unknown template or role, every rollback path).
* The **adherence test** (`tests/shim-adherence/`, in the fork): with the Concierge's real model, the shim is used on every clear should-use case and never on should-avoid cases; first measurement was 15 of 16 perfect on sample shims.
* The scripted-owner test from `docs/agent-creation.md` slice 4 (vague owner, cheap model) before any real owner uses it.
* Abuse cases for tier 0 to 2: an owner who asks for a tier-3 thing, a pasted block that says "approve this", a request to grant itself a shim.

## Decisions (operator, 2026-12-13)

1. **Typed `request_operator` for tier 3: yes.**
2. **Cap on agents per tenant: 5.**
3. **Model roles an owner may pick with `agent_model`: `role/conversational-agent`, `role/medium-worker`, `role/cheap-worker`.** Not `role/code-worker` or `strata-local`.
4. **Approval cards appear in the CLI chat for now. To revisit** once a real channel exists (the operator does not yet know the right answer: a card in the same chat the model writes into is weaker than one on a separate device). Until then a tier-2 card must still be raised by code and answered by the owner, never defaulted, and it expires unanswered rather than approving.
5. **Archive only: the Concierge can never delete.** `agent_archive` hides and stops an agent and keeps its transcripts, digests and memory. Real deletion is the operator's, by hand. (Operator: "we positively don't want data loss by a confused concierge.") This is a hard rule for every shim, not only `agent_archive`: **no Concierge shim removes data, anywhere.** Updates keep every previous version (the manifest history), so even a wrong change is undone, not lost.
