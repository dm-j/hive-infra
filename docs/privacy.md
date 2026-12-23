# Privacy: who can see what, and what we can and cannot promise

Status (2026-11-26): the first version. It describes the system as built, not as hoped. Written for the operator, and for the plain-language page a
friend or family member reads before they let their agent run on this machine (section 6).

## 1. The principle

> "You can trust me, but you should never have to rely on trust alone." (the operator, 2026-11-26)

Where Hive cannot meet that, this document says so, in the place a tenant will read it. Where it can, the boundary is a technical one: a machine the
operator does not control, a key the operator does not hold, a log the operator cannot rewrite, or a limit enforced by someone else's computer.

The honest limit: **on a machine where someone is root, that person can read everything the machine's programs can read.** A running agent has to read
its owner's notes in memory to work with them. There is no software setting that makes root blind to that (see "Why not encryption?", section 7). So
the real boundary is *whose machine it runs on*, and the rest of this document is about moving that boundary and shrinking what sits on the wrong side.

## 2. The parties

| Party | What they are |
|---|---|
| **Administrator** | Whoever is root on the host (today the operator; `david` has passwordless sudo, and `hive_operator_users` are let through the loopback guard). |
| **Tenant owner** | The person an agent works for. Owns a vault. |
| **Model provider** | Ollama Cloud (and whatever else a router rule names). Sees the prompts it is sent. Outside Hive's control; each tenant's decision. |
| **Tailnet devices** | Other machines on the operator's Tailscale network. Reach what the tailnet access rules allow. |

## 3. What the administrator can read today (tenant data on the host)

Everything below is readable by root on the host. "Metadata only" means counts, sizes, timings and ids, never text.

| Data | Where | Administrator can read it? | Notes |
|---|---|---|---|
| The vault (notes, transcripts, Inbox) | the host's Syncthing copy, in the tenant's home | **Yes** | A tenant's home is mode 0700 for *other users*, which does not stop root. |
| Conversations, agent workspaces, memory | session databases and `groups/` in the tenant's NanoClaw directory | **Yes** | Plain SQLite and files. |
| The agent's working data in memory | the running container | **Yes** | Root can read process memory. |
| Inference requests and replies | the router's debug capture, when `debug_inference` is on | **Yes, while capture is on** | On for `nanotest` and `nanostage` today (the operator's decision, 2026-11-23). Content on disk, in the tenant's session directory. Per tenant, off by default for a new one. |
| Inference traffic otherwise | the router's logs and usage ledger | Metadata only | Model, bytes, tokens, timing, group and session ids (checked against a real log line, 2026-11-26). |
| The provider keys | the tenant's OneCLI | **Yes, with effort** | Stored encrypted, but the key that decrypts them is on the same host (`~/.onecli/.env`). |
| Backups (restic, local) | `/var/backups/hive-restic/<tenant>` | **Yes** | The repository password is generated on the host and the administrator holds it (`scripts/hive backup-key`). |
| Backups (OneCLI, age) | `/var/backups/hive/<tenant>` | **Yes** | Encrypted to a key the administrator holds. |
| Embeddings | `user` mode: the tenant's own search container; `host` mode: one shared process; router mode: the operator's Mac | **Yes** in every mode | Text passes through a process the administrator controls. The `host` mode is documented as a stopgap (`docs/embedding-modes.md`). |
| Camera frames, detections and face templates (**planned**, Reachy Mini, `docs/reachy.md`) | a ring-buffer frame store on the tenant host, outside Syncthing, restic and inference capture; face templates on the model machine | **Yes** | Designed, not built. Idle detection processes frames in memory only. Phase 1 may send frames and conversation text to Ollama Cloud (the judge): a disclosed, temporary exception. Home-office scope only; any public placement needs review. |
| Microphone audio from the robot (**planned**) | in memory on the model machine for speech-to-text, not stored | **Yes** (root of that machine) | Designed, not built. Logs hold ids and timings only. |
| The tenant's local ports (OneCLI dashboard, router, console) | loopback | **Yes** | The loopback guard admits root and `hive_operator_users`. |
| What the concierge writes (requests) | the tenant's workspace and `scripts/hive requests` | **Yes, by design** | Requests are meant for the administrator. They never carry secrets. |

What the administrator **cannot** do without the tenant noticing is not guaranteed either: there is no audit trail of root's reads yet (section 5).

## 4. The tiers

Four arrangements, from least to most protective. They can coexist on one host: the tier belongs to a tenant.

| Tier | Where the vault and agent run | Who has to be trusted | Status |
|---|---|---|---|
| **A. Trusted host** | Both on the operator's host | The administrator, completely | **Today.** The right tier for the operator's own agents. |
| **B. Hosted, reduced exposure** | Both on the host, with the exposure in section 5 reduced | The administrator, for what is left, with evidence of misuse | Partly built (section 5). |
| **C. Split vault** | The agent on the host; the vault services on the owner's own machine, reached through a narrow, scoped, logged, revocable API | The administrator, for what the agent was shown and for conversations only | **Designed**, not built: `docs/split-vault.md`. |
| **D. Owner hosts everything** | Both on the owner's own machine, installed with `docs/blank-to-agent.md` | Nobody but the owner | Installer written, **never run on a blank machine** (that is the first test, 2026-11-26). |

A fifth, **E. Confidential hosting** (a machine whose memory is sealed even from its own administrator, with a remote proof of what code is running), is not
possible on this hardware and is only a long-term option.

### What each tier does and does not promise

* **A** promises nothing beyond the operator's word. Tell anyone using it so.
* **B** promises evidence and shorter exposure, never blindness. It protects against the accidental, the casual and the later (a stolen or recycled disk, an
  old backup), not a determined administrator.
* **C** promises that the **administrator cannot read the vault as a whole**: only what the agent retrieved for its turns, and its conversations. Retrieval
  is scoped, rate limited and logged on the owner's side, and the owner can cut the host off at any moment. It does **not** promise that root on the host
  cannot call the same API the agent uses (it can, within the limits the owner's machine enforces), nor that the model provider does not see what the agent
  retrieves.
* **D** promises that the operator never holds the data. The remaining trust is in the software the owner runs, which is pinned, open and checked by `verify`.

## 5. Tier B: what reduces the exposure, and where each stands

| Control | What it does | Status |
|---|---|---|
| Inference capture off for every tenant except the operator | Stops conversation text landing on disk in the router's capture | Per-tenant flag exists (`debug_inference`); **default for a new tenant must be off**. The operator's own stay on. |
| Remove the operator accounts from the loopback guard for a tenant | Closes casual access to that tenant's service ports (not root) | Mechanism exists (`hive_operator_users`); **per-tenant exceptions not built**. |
| Backup keys held by the tenant, not the administrator | Backups the administrator cannot open | **Not built.** Today the administrator holds every restic password and the age key. A per-tenant key, shown to the tenant, not escrowed with the administrator, is a design change in `hive_restic`. |
| Per-tenant encrypted volume, key entered by the tenant at start | Protects a disk that is stolen, recycled or copied offline. Root can still read while it is unlocked | **Not built.** Cost: the agent stays stopped after a reboot until the tenant unlocks it. |
| Audit trail of root's access to tenant homes, readable by the tenant | Turns snooping into a recorded act | **Not built.** |
| No standing passwordless sudo for the operator's day-to-day account | Makes root deliberate | `/etc/sudoers.d/90-david-temp` is still present; removal needs the operator's go-ahead and a working login route (`docs/owner-guide.md` section 4). |
| Remove host-mode embeddings for the tenant | Takes the shared worker out of the path | Use `embedding_mode: user`, or tier C. |

A tenant on tier B should be told, in plain words, which of these are in place on the day they join (section 6).

## 6. The page a friend reads before joining (draft)

> **Where your agent runs, and who can see what**
>
> Your agent runs on a computer owned by [the operator]. The operator is the administrator of that computer, which means they *can* read everything it
> holds: your notes on it, your conversations with the agent, your backups. They have promised not to, but you do not have to take their word as the only
> protection, and these are your choices:
>
> 1. **Run it yourself.** Install Hive on your own computer with the guide (about an hour). Your data never reaches the operator.
> 2. **Keep your notes at home.** Your notes stay on your own computer. Your agent here asks them questions and only receives the answers it needs. The
>    operator never holds your notes, only what your agent was told and what you said to it. You can see exactly what was asked, and switch it off.
> 3. **Let the operator host it.** Easiest, and it relies on the operator's honesty. Ask which of these protections are in place today: [list from section 5].
>
> Whichever you choose, the AI model that thinks for your agent is run by a company ([provider]), and it sees whatever your agent sends it. That is the
> same as using any AI service.

## 7. Why not encryption alone?

* **At rest** (a locked disk, a locked backup) protects against loss and theft, and it is worth doing. It does not stop root while the volume is unlocked,
  and an agent that runs all day needs it unlocked.
* **In the database** (column encryption, secure enclaves in a database engine) protects a data store whose only consumer of plaintext is the engine inside
  the enclave. Here the consumer is the agent and the model prompts, outside any database.
* **End to end** (the server holds only ciphertext) works for storage and sync, and Syncthing already does it for the vault in transit. It cannot cover a
  server-side agent that has to read the notes.
* **Confidential computing** (sealed memory plus a remote attestation) is the real answer for a shared machine. It needs hardware we do not have, and the
  administrator of the guest system would still have to be taken out of the picture.

So the boundary is the machine, and the practical levers are tiers C and D.

## 8. Rules for anyone changing Hive (so this stays true)

1. **Never describe a tenant as "private from the operator" on tier A or B.** Use "the operator can read this; here is what limits it".
2. A new service that touches tenant text (an embedder, a logger, a cache, a dashboard) goes in the table in section 3 in the same change.
3. New logging records ids, counts and timings, never text. A test says so, as the shared embedding worker's does.
4. Anything that would put tenant data in a place the owner cannot see or delete is a decision, written in `docs/decisions.md`, before it is built.
5. Secrets never enter a tenant's `.env`, a repository or a log (`docs/secrets-and-data.md`); the same standard applies to a tenant's *data* on the way to a backup, a capture or a debug file.

## 9. Before the first hosted friend (checklist)

- [ ] `debug_inference` is off for them, and a test or verify check says so.
- [ ] The operator accounts are out of the loopback guard for their stack, or the exception is disclosed.
- [ ] Their backup key is theirs, or the page says the operator can open the backups.
- [ ] The standing passwordless sudo is gone, or disclosed.
- [ ] Embeddings are `user` mode or tier C.
- [ ] They have read section 6 with the true list filled in, and chosen.
- [ ] A way to leave: export their data and delete everything (a documented, tested procedure).
