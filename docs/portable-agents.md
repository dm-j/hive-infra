# Portable agents: workspace in the vault (discussion record, 2026-11-21)

Status: design discussion with the operator, item by item (operator says when to move on). Nothing built.

Idea: an agent's whole workspace lives in the Syncthing-synced vault, so an agent that runs on one server can be moved to any server
that holds the vault.

## Naming (agreed)
* Server (`hive`) / Linux user = tenant = deployment (`nanotest`) / agent (`lumen`). Instance name = `hive-nanotest-lumen`.
* This is already the vault's scheme: transcripts carry `instance: hive-nanotest-lumen` and `conversation: cli-local`, stored at
  `20-Daily/Transcripts/<yyyy>/<mm>/<dd>/<instance>/<conversation>.md` (checked 2026-11-21).
* NanoClaw's internal `ag-<uuid>` is host-local and does not travel.
* After a move the agent has a NEW instance name (new host part) and writes a NEW transcript; the old transcripts stay. Briefings are built from
  everything in the vault (documents, entities, transcripts, digests), so the moved agent is briefed from the same collection. Identity
  across hosts therefore needs no stable transcript key. The vault is the tenant boundary (one tenant, one vault), so tenant names need
  not be globally unique; an agent name must be unique within a vault.
* A NAME collision needs two hosts with the same host name in one ecosystem (same instance name, same transcript paths): host names must be
  unique per ecosystem (to enforce: each host registers its name in the vault; a duplicate shows as Syncthing conflict files on the
  instance's transcript paths).
* Host registration (agreed in principle): each host drops a file named after the host into a `.hive/hosts/` folder of the vault (outside the
  memory index) holding the host name and an immutable identifier. Proposed identifier: a hash of the machine ID with an application key
  (not the raw `/etc/machine-id`, which is meant to stay private, and not a MAC: NICs are many and changeable). Check at apply and in
  `verify`: same name with a different id = duplicate host name, refuse; same id under two names = a cloned machine, warn. A guard
  against accidents, not a security boundary (any synced device can write there).
* Two different hosts running the same AGENT (`lumen`) at once is not a name collision: instance names differ and transcripts do not clash.
  The clash is in the shared agent workspace and manifest (item 2, lease).

* Owner (agreed 2026-11-21): the same person may own several host-tenants (`hive-nanotest`, `other-othertenant`). So the vault is the
  OWNER's boundary: one vault per owner, any number of that owner's host-tenants attach to it. A tenant account is a place where agents
  run, not the privacy boundary. Consequences: agent names are unique per vault (across all of the owner's tenants); `lumen` on two
  host-tenants is one agent unless named differently; the cross-host and tenant-privacy rules apply BETWEEN vaults (owners), e.g. a friend's
  vault is separate and the operator is blind to it. Where the owner is recorded: `.hive/owner.json` in the vault (id, display name, the
  attached host-tenants), to be designed.

## Principle (operator, 2026-11-21)
The vault is the point of integration for an owner's whole fleet, handled entirely by Syncthing and files: manifests, and 0-byte marker files
whose NAME carries the fact. No server, no database, no network protocol between hosts. Design rules that follow:
* One writer per file. A host writes only files named for itself (`hosts/<host>.json`, a lease marker for its own claim), so Syncthing has
  nothing to merge and conflict copies only appear when the rule is broken (which is the alarm).
* Syncthing is eventually consistent: a marker is a claim that others see later, not a lock. Item 2 must work with that (claims with expiry
  and a check on start, not mutual exclusion).
* Reports and markers are data, never commands (see cross-host note).

## Item 1 decisions (operator, 2026-11-21)
* Members (channel sender identifiers) ARE in the manifest, editable in the management page; reviewing them is a step of every transfer.
* No secrets, but the manifest carries a `needs` list so a transfer is never "broken with no idea what to put where": per entry a label,
  the KIND of thing (Telegram bot token, Discord bot API key, third-party service password, ...), what it is for and what stops working
  without it, and the exact OneCLI secret name/host pattern to store it under. Values never.
* The persona is NOT part of the manifest. Composable identities and tasks come from include files (a shared base identity for Lumen on any
  host; task fragments such as Computation's scripting instructions). Wiring: destinations by agent name travel, channel bindings are
  intent only (checklist). Shim grants: names only, applied inside the new host's pool and ceiling, rest reported. Import: dry-run plan,
  operator confirms, never triggered by a sync arrival.
* Include paths are vault-relative (operator's point): `~` and the other forms resolve against the host's configured vault root, so a moved
  vault or a different mount path changes nothing; includes never hold absolute paths, and `..` is refused.
* Include path convention (proposal under discussion): a Linux-like `~`. The operator suggested `~` for hive-nanotest-lumen resolving to
  `<vault>/hive/nanotest/lumen/home/`. Issue: that path is keyed on the host, so a moved Lumen would not find its identity; the shared
  identity wants a host-independent home. Candidate: `~/x` = the agent's portable home `Agents/<agent>/home/x`; `~inst/x` = its instance-local
  space `Agents/<agent>/instances/<host>-<tenant>/x`; `~other/x` = another agent's home, read-only and only when the include entry declares it.

## Item 2 design: the lease (operator, 2026-11-21; proposed names pending confirmation)
A lease is a queue of write-once claim files, one per claim, in `Agents/<agent>/.lease/`. A claim holds the host-tenant and the ISO timestamp of
the claim (proposed: also in the NAME, `<timestamp>.<host>-<tenant>`, so sorting by name is the queue and no file is ever modified or
recreated). The OLDEST claim holds the agent.
* A host writes only its own claims; any host may DELETE a claim (idempotent; deleting is the transfer). One-writer-per-file concerns
  content, and a write-once file has no content conflicts, only deletes, which Syncthing handles.
* The wake check (operator's formulation, 2026-11-21), claim names ending in the instance id (`<timestamp>.hive-nanotest-lumen`):
  list the claim files sorted by name.
  - The first one ends in my instance id: run.
  - The first one is another host's: do NOT execute; send a throttled request for an owner decision (surfaced in the management page and,
    where the host has a channel to the owner, as a message). My own claim, if I had one, stays in the queue as the transfer request.
  - No claim exists: write my own and execute (no settle wait).
  Two hosts waking inside the sync lag can both find the queue empty and both run one turn; the next wake of each finds two claims and the
  younger stands down. That window is accepted as rare and bounded by one turn.
* EVERY wake verifies the claim before executing (operator, 2026-11-21): the agent runs only if its own claim is the oldest in the queue.
  That replaces any directory watch or 'step up monitoring': a holder whose claim has been deleted (with another claim present) finds out at its next
  wake and stands down; the exposure is at most one turn. The check is a directory listing, so its cost is trivial.
* A holder never rewrites a claim: it is already claimed, and the information only changes on a transfer. If its claim is deleted and no other
  claim exists, nothing is transferred and nothing special happens: its next start finds an empty queue and makes a fresh claim in the normal way
  (new timestamp, settle wait). It stands down only when its claim is gone AND another claim exists.
* Transfer = owner confirmation, then deletion of the holder's claim by the holder (normal) or by the new host (holder dead or unreachable,
  after the owner has seen its `.alive` evidence). The prompt shows the queue and asks which host gets the agent.
* No per-agent heartbeat, no expiry: a crashed holder keeps its claim until the owner acts. Liveness is the per-host `.alive` file.
* Time: claims use UTC from NTP, always (operator); `verify` checks synchronisation per host; a claim stamped in the future is invalid.
* Enforcement: a gate at every wake in the fork (not only container spawn: a warm container takes turns without spawning), own release.

## Item 3/exchange design (operator discussion, 2026-11-21; open points marked)
* Scratch: the container's `/tmp` is its own throwaway layer (size-capped tmpfs, `nosuid,nodev`), NEVER the host's `/tmp`. `/var/tmp` is a
  per-agent host directory under the tenant's home (`~/nanoclaw/scratch/<agent>/var-tmp`, 0700, outside the vault): survives restarts, never
  synced, never travels; caches and the working directory point there (open: quota, cwd, any age cleanup, default off). Agents of one tenant
  share the Linux user, so only mounts separate them: no tenant-level shared scratch.
* Moving files between agents is NOT a shared folder. Vault inbox `Exchange/<recipient>/in/<request-id>/` plus tools (host-side, like
  `read_wiki_path`; TypeScript; container tool -> system message -> host handler):
  - `send_file_to_agent(agent, ...paths)` -> receipt `{requestId, to, files:[{name, bytes, sha256}]}`. Allowed only where the sender may message
    that agent; paths limited to the sender's own scratch and home; the host copies and writes a manifest LAST (names, sizes, hashes, sender,
    request id). One call = one request = one manifest.
  - receive (name pending): an agent can receive ONLY files explicitly sent to its OWN inbox, and only files listed in a validated manifest
    (sender permitted, size and hash match, plain names, regular files, caps); destination inside its own `/var/tmp/in/`.
  - Async: a file under its final name is complete (Syncthing renames when done). Results `arrived | not_yet(retry) | failed`; the
    container-side tool does exponential backoff with a cap (default 1s doubling to 60s, about 10 attempts or 5 minutes); host handlers stay stateless.
  - A2A: the request message carries the request id so the sender knows to send and the receiver knows where to look.
  - Retention: host sweep deletes a request folder some days after the last receive. Works across hosts, since the vault is the transport.
  - Trust: `Exchange/` is agent-written: outside the memory index (item 4), untrusted on every device (item 5), received files are data
    (untrusted-text rule). Manifests are unauthenticated: a device with vault write access could forge an inbox entry; a per-owner signing
    key is the later fix.
* Decided (operator, 2026-11-21): no `list_inbox` tool (an agent receives only what it was told about). As far as the agent knows, inbox
  files last 20 minutes (an incentive to receive promptly); the host may keep them longer in a colder, size-capped audit store (nice to
  have, not built first). Transfers are LOGGED, sends and receives: participants, file names, sizes, paths, request id, outcome (host log,
  not the vault). `/var/tmp` has a per-agent QUOTA. Operator's stance: trusting of agents, ferociously untrusting of their inputs.
* Quota is PER TENANT (operator): one cap shared by all of a tenant's agents' scratch, so ten agents cannot each store 2 GB of garbage; one
  agent going wild up to the tenant cap is acceptable. Declared per deployment (`scratch_quota`, proposed default 10 GB, optional per-agent
  ceiling), one quota object over the tenant's scratch parent directory, warning at 80%. Mechanism (filesystem project quota, loop image, or
  a size check) waits for a look at the host filesystem, not yet done.
* Quota mechanism (looked at 2026-11-21): `/` is one ext4 volume (221 GB, no `project`/`quota` feature, no `prjquota`), so a hard per-tenant
  cap uses a loop-mounted ext4 image per tenant (sparse file, systemd mount unit, size declared per deployment, grown with resize2fs),
  which works on any fresh install; a `project` mode is available when a host declares a volume with project quotas. Warning at 80% from a
  size check. Operator requirement: the system is re-creatable and re-deployable, and this server will be WIPED and rebuilt by Ansible when
  the project is done, so every feature here (scratch directories, the quota image, mounts, Syncthing folder and ignore settings, host
  registration, per-tenant declarations) is provisioned by a role and asserted by `scripts/hive verify`, never made by hand.
* No real timeout (operator): the agent is TOLD inbox files are short-lived so it does not procrastinate until the file drops out of its
  context; the host does not actually delete on that clock (the cold, size-capped audit store and the tenant quota bound the space). Proposed
  wording that stays true: "inbox files are meant to be collected within 20 minutes; collect them promptly". Late receives are served and
  logged; the log records lateness. A late receive carries a note to the agent (operator's wording): "File was scheduled for garbage collection
  but has not yet been collected."
* My defaults unless the operator objects: working directory `/var/tmp/work`; no age cleanup of `/var/tmp`; the quota above (tenant-wide, not per agent); a periodic size check that warns and refuses new sends if no hard cap is available.

## Layout and trust (items 4 and 5, operator discussion 2026-11-22)
This section SUPERSEDES the paths above that put `Agents/...`, `Exchange/` and `.hive/` inside the vault. One Syncthing folder is shared at the
owner root; the vault is a sibling directory, not the root:
```
<owner root>/            the one Syncthing folder (carries .stfolder and, per host, .stignore)
  vault/                 trusted memory: notes, entities, digests, transcripts. Seeker and the vault container mount ONLY this.
  agents/                agent territory, never indexed: <agent>/home/ (workspace, persona, feeds), <agent>/.lease/,
                         <agent>/instances/<host>-<tenant>/, Exchange/<recipient>/in/<request-id>/
  .hive/                 fleet control, written by hosts: hosts/<host>.json, owner.json, per-host .alive
```
Wherever earlier sections say `Agents/<agent>/...` read `agents/<agent>/...`, and `Exchange/` is `agents/Exchange/`.

### Item 4: agent-written files vs trusted memory (SETTLED)
* The exclusion is structural, not configured: the vault container and Seeker do not mount `agents/`, so no agent-written file can be indexed or
  appear in a briefing as the owner's own writing. Obsidian-style clients open `vault/` only.
* Promotion into trusted memory is an explicit host-side copy from `agents/<agent>/home/...` into `vault/...`, offered by the management page,
  which records who promoted what and when. Nothing crosses by itself.
* An opt-in lower-trust collection (read-only mount of one agent's home as a separate Seeker collection, never in briefings, always in `> `
  blocks) is deferred; the layout needs no change to add it later.
* An include of a file from `vault/` is trusted; an include from an agent's own home is agent-written and goes through approval by hash (item 6).
* Transcripts stay in `vault/` (system-written). Agents' writes into `vault/` through the vault tools are a separate, existing design question.

### Item 5: Syncthing spreads agent writes to every device (SETTLED)
All supported devices are hosts provisioned by hive-infra, so everything below is scripted at tenant creation and asserted by `verify`.
1. No permission bits travel: folder `ignorePerms: true`. Nothing in the system runs a file from `agents/`.
2. A shared ignore list, written to `.stignore` by the tenant-creation script (the file is per device and not synced):
   `*.db *.db-wal *.db-shm *.sqlite* node_modules .venv __pycache__ .cache *.pyc *.tmp`. It is a safety net; caches and working files live in
   `/var/tmp` (item 3).
3. Symlinks sync as symlinks. Every host-side reader of agent files (the `~` include resolver, promote, feeds mount, exchange handler) resolves the
   real path and refuses anything outside its allowed root. Symlinks that resolve inside an allowed root stay permitted.
4. One writer per agent home: only the lease holder writes `agents/<agent>/home/`; the conflict sweep notices when that breaks.
5. No Receive Only on agent hosts (they write).
6. Size: warn-only (no hard cap on a synced folder). `verify` and the page warn when one agent's home passes 2 GB or `agents/` as a whole passes
   10 GB (thresholds to be tuned).

### Item 6: approval state lives on the host, never in the vault (SETTLED 2026-11-22)
The agent-maintained prompt file (the "limited self-direction" file in the agent's home) is agent-writable and synced, so the record of what the
owner approved must live where no agent can write.
* The host stores the approved TEXT, not only its hash, in the console's own store (`~/console/approvals/<agent>/<file>/`: `approved.md` plus a
  record with sha256, size, approved-at, approved-by, auto or manual). The prompt is composed from the approved copy, never from the live file
  (no check-then-read window). The store is outside the owner root (never synced) and in no container's mounts.
* Pending edits are shown as a diff (live file against approved copy). Approval needs edit mode with a fresh TOTP. Until approved, the agent runs on
  the old approved text. A deletion or emptying is also a pending change.
* History: the last 8 approved versions (rollback from the page). File size cap 8 KB.
* Prompt placement: its own labelled section ranked below persona and contract ("the agent's own standing notes, approved by the owner on <date>");
  it changes only on approval, so the prefix cache is stable between approvals.
* Auto-accept: per-agent host-side flag, default off; when on, edits apply at once but each is logged in a visible changelog and the size cap
  still applies. Turning it on needs edit mode and TOTP.
* Approval scope is a per-host-tenant setting, default `host` (a moved agent starts unapproved and the owner reviews once on the new host). The
  owner may change it to `global` (operator: an approved change should not need approving again merely because the agent moved). In `global` mode
  approvals are shared through `.hive/approvals/<agent>/<file>/<sha256>` (content-addressed: the file name is the hash of its content, which the
  reading host re-checks; write-once records naming the approving host-tenant and time). `.hive/` is synced to hosts but mounted in no container.
  Caveat, stated in the page: records in `.hive/` are unauthenticated (any device that can write the synced root can plant one), the same gap as the
  manifest (a per-owner signing key is the later fix), which is why `host` is the default. Changing the scope needs edit mode and TOTP.
* The rule is general: any include that resolves into `agents/` goes through approval; includes into `vault/` are trusted and read live.
* Persona: the persona file is read-only to the agent (today `instructions.prepend.md` is mounted read-write at `/workspace/agent`; fork change:
  mount it read-only or keep it out of the agent's mounts). If the agent wants it changed, it asks the owner; the only agent-writable prompt input
  is the approved self-direction file.
* Agent containers cannot reach the console (checked 2026-11-22, `docs/console-review-2026-11-22.md`, which also lists requirements for the code that will read agent files).

### Item 7: owners stay separate (SETTLED 2026-11-22)
* An owner is identified by the ROOT, not by a person: the owner ID in `.hive/owner.json` is a random identifier created with the root, and every
  host-tenant attached to that root belongs to that owner. No separate cross-host identity is needed or designed.
* One tenant attaches to exactly one owner root. Two owners means two tenants and two roots (each its own Syncthing folder); a host may serve both.
  Nothing crosses between roots automatically.
* A transfer stays inside one root. There is no transfer to another owner: giving an agent to someone else is simply creating a new agent in
  their tenant (operator), so no export/import path between owners exists or is planned.
* `.hive/owner.json` is written once at root creation: owner ID, display name, creation time, format version. It carries no host list; each
  host-tenant writes its own `.hive/hosts/<host>-<tenant>.json` (host name, hashed machine ID, tenant), and the page derives the attachment list
  from those files (one writer per file).
* Wrong-root guard: each tenant's Ansible config declares its expected owner ID; the tenant script and `verify` refuse a root whose `owner.json`
  shows a different ID (stops a tenant being pointed at another owner's Syncthing folder).
* The hashed machine ID is salted with the owner ID, so the same machine has a different hash in each root and two owners cannot correlate hosts.
* Cross-host reports and logs are per root; the fleet view covers only roots the viewer owns. Aggregating across roots would need an owner to share
  status files deliberately; nothing assumes it.

### Unsupported devices (operator: a risky hack, not part of the workflow; not made easy, not made painful)
A device outside hive-infra's provisioning (for example a desktop running a sync client or Obsidian) is outside the design and gets none of its
checks. If one is used anyway: set its `.stignore` BEFORE the first sync, because the file is per device and not synced. Minimum content:
```
/agents
/.hive
```
(add the ignore list above if it will ever hold `agents/`). A device without these lines receives every agent's files, including scripts
written by agents. Nothing verifies this, and no procedure is promised.

## Items (in order)
1. Workspace files are not the whole agent: manifest (definition + portable wiring, no secrets; export, replayed through `ncl` on import).
   SETTLED 2026-11-21 (see 'Item 1 decisions'): agent name = identity within a vault, so same name = same agent; `~` is the portable home
   `Agents/<agent>/home/`, `~inst` the instance space. A move = OneCLI needs met + the fleet agrees which host-tenant holds the lease.
   Guards (operator: independent creation of one name shows up as Syncthing conflict files where the same path differs, and where the file sets are disjoint
   it simply merges into one agent, which is the model, so that case is academic and needs no sentinel): a periodic conflict sweep
   (`*.sync-conflict-*` under the vault, in `verify` and the management page) reports real conflicts; when the name is already visible locally,
   create offers 'adopt the existing agent' first. Running the same agent on two hosts is the lease's concern (item 2), not the files'. Names are
   lowercase `[a-z0-9-]` (case-insensitive desktops); a retired name leaves a tombstone so it is not reused by accident.
   (Earlier text, kept for the record:) Settled: identity needs no stable ID (see above). Still to settle: wiring (channel bindings stay out; agent-to-agent
   destinations and members?), shim grants (applied inside the new host's ceiling, rest reported), import authority (explicit operator step
   with a diff).
2. One host at a time: the claim queue above. SETTLED 2026-11-21 (timestamped claim names, per-wake verification).
3. Databases and caches must not sync: scratch via `/tmp` + per-agent `/var/tmp` (see exchange design); ignore list as backstop; sweep. SETTLED 2026-11-21 (see exchange design).
4. Agent-written files vs trusted memory: SETTLED 2026-11-22 (see 'Layout and trust'): `agents/` is a sibling of `vault/`, never mounted by the vault container; structural exclusion; promote is an explicit host-side copy.
5. Syncthing spreads agent writes to every device: SETTLED 2026-11-22 (see 'Layout and trust'): ignorePerms, scripted `.stignore`, symlink rule, warn-only size thresholds; desktops unsupported.
6. Approval state (approved text for agent-maintained prompt files) lives on the host, never in the vault: SETTLED 2026-11-22 (see 'Layout and trust'): scope `host` by default, owner may choose `global` via `.hive/approvals/`; 8 versions, 8 KB; persona read-only to the agent.
7. Owners stay separate: SETTLED 2026-11-22 (see 'Layout and trust'): one root per owner, `owner.json` write-once, declared owner ID checked, salted machine hash, no cross-owner transfer.

All seven items are settled (2026-11-22); what remains is the build (see 'Build status').

Related: `docs/management-page.md` (persona editor, includes, feeds).

## Later: cross-host management (noted 2026-11-21, not designed)
Hosts will need to report conflicts and send sanitized logs. Starting thoughts: the vault is already the shared channel, so each host could
write `.hive/hosts/<host>/` (status, conflict list, rotated sanitized logs); reports only, never commands (a command channel in a
synced folder is an injection path); content like the embed worker's logs (counts, timings, codes, no text, no secrets); everything read back is
untrusted data and escaped; one vault per tenant, so reports never cross tenants; surfaced in the console per tenant first.

## Out of scope at this level (operator, 2026-11-21)
Accidentally partitioned setups (two groups of hosts that each believe they hold the whole vault, so Syncthing sees no conflict) cannot be
detected by file conflicts and are not handled here. That is a policy question, likely for a host-level background agent that tries to
reconcile, designed later. Hosts' own heartbeat files (see the cross-host note) would be the evidence such an agent reads.

## Build status (2026-11-22)
| Piece | Where | State |
|---|---|---|
| `sqlite3`, `e2fsprogs` on the host | `hive_base_packages` | applied |
| Scratch space with a per-tenant hard cap | role `hive_scratch` (dormant), verify section | written, lint and dry run clean, not declared or applied |
| Claude Code on the host (pinned) | role `hive_claude_code` (dormant), verify section | written, install tested in a throwaway directory, not enabled or applied |
| Per-agent `/var/tmp`, `/tmp` tmpfs, scratch mounts | fork (`container-runner`) | not started |
| Lease gate at every wake, claim files | fork | not started |
| `send_file_to_agent` and receive, inbox in the vault, transfer log | fork module `exchange`, Pi tools | not started |
| Persona from the instance directory, host-resolved includes, `~` | fork | not started |
| Manifest export and import, `needs` list | fork and `scripts/hive` | not started |
| Host registration file (`.hive/hosts/<host>-<tenant>.json`, owner-salted machine hash), `owner.json`, declared owner ID check, conflict sweep, Syncthing ignore list, `ignorePerms`, size warnings | infra roles and `verify` | **declared 2026-11-23, NOT applied** (role `hive_syncthing`, `hive_root.yml`: owner.json written once by `owner.create`, wrong-root guard, registration with duplicate-name refusal and `host_reregister`; `verify`: owner and registration, clone, conflict and size warnings). The per-host `.alive` file comes with the lease gate. NTP: `hive_base` timesyncd drop-in plus a `verify` assertion (the host was NOT synchronised: its DHCP-provided NTP server did not answer) |
| Re-layout to `<owner root>/{vault,agents,.hive}` (Syncthing root moves up one level; vault mount source, Obsidian path change) | `hive_syncthing`, vault role, tenant script | **declared and dry-run 2026-11-23, NOT applied** (root `Hive`, folder `hive-<tenant>`, managed root `.stignore`, `verify` assertions; migration procedure in `docs/procedures.md` 6d) |
| Management page: persona editor, members, includes, feeds, transfers, approvals (pending diff, history of 8, scope, auto-accept) | hive-console | not started |
| Persona mounted read-only to the agent | fork (`container-runner`) | **built, hive-v0.1.9, pinned, NOT APPLIED** |
Procedures for the two dormant roles: `docs/procedures.md` section 6.

