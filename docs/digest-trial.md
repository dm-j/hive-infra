# Trial: an owner-made agent with memory on `maple` (runbook, written 2026-12-10)

Goal: use the concierge on `maple` as it is to ask for an agent, turn that request into an agent with projected context, put some real
transcripts where its transcripts belong, and run the digest by hand. Every step that changes the host waits for the operator's go-ahead.
Design: `docs/agent-creation.md`. All the code below is on branches (`hive-infra`: `concierge-creates-agents`; `hive-vault-tools`: `digest-own-writers`), not merged.

## What was built overnight (all tested, none applied)

* **`hive-vault-tools` branch `digest-own-writers`** (commits d1b212d, bbf47ae; 11 digest tests pass here, which now run on Windows too):
  `DIGEST_PREFIX` / `MANAGER_DIGEST_PREFIX` (every writer folder named `<host>-<tenant>-<agent>` is this host's own), `MANAGER_DIGEST_WHEN_PAUSED=1`
  (the digest runs while the rest of the manager stays paused), `node src/cli.mjs digest now [--today D]` (the nightly pass once, by hand; it WRITES), `digest due --today`.
* **`hive-infra` branch `concierge-creates-agents`:**
  * `scripts/hive agent add <tenant> (--request FILE | --latest) [choices]`: shows the persona it would build, asks, writes the owner's answers
    (`~/hive-agents/<folder>.json`, 0600, in the tenant's home, never in `/etc`) and the declaration (agent with `template: owner/<folder>`, `projected: true`,
    provider pi, `cli_scope: disabled`, no shims, no wiring; its writer added to `transcript_groups`). It builds nothing.
  * The `hive_nanoclaw` role renders the persona template from the answers on every apply (writes only when it changed), and the reconciler switches the group to
    projected context (`ncl projected enable`; additive, differing settings are only reported).
  * New tenants declare `transcript_all_groups`, `digest`, `digest_by_prefix`, `digest_when_paused` (the last two need the new vault-tools build; older builds ignore them).
    `hive_vault_manager_digest_after_min` is now 180 (03:00 local). `scripts/hive digest-now <tenant> [--today D] [--due]` runs the pass by hand in the tenant's manager container.
  * `scripts/hive-assistant.mjs` (answers to persona), `scripts/hive-agent.mjs` (request to declaration), tests for both, the reconciler's projected support.
* **Not run anywhere:** the Ansible changes (no Ansible on this machine: syntax and the `render`/`projected`/prefix tasks are unproven until a dry run), stamping a rendered template through
  real NanoClaw, a digest with a real model. The pieces with unit tests: the renderer, the planner, the reconciler's projected step, the digest by prefix (with a fake model), `digest now` end to end on a noise-only day.

## Steps (each marked HOST needs your go-ahead)

1. **Ask for the agent.** Chat with the concierge on `maple` (`bash scripts/install-hive.sh chat maple`). It writes an `agent` request. Look: `scripts/hive requests maple`.
   (The request carries a name, folder, time zone, hours and an `about` text. Pronouns, capacity, involvement and manner are not asked yet; `agent add` takes them as options, default they / personal helper / answers when asked / warm.)
2. **The vault-tools build** (done 2026-12-10: `digest-own-writers` is merged into vault-tools `main`, tagged `v0.6.8`, and hive-infra pins `v0.6.8` + `bbf47ae`). **On the spare, `hive_vault_tools_repo` is the local checkout `/home/david/hive-vault-dev`, so fetch there first:** `git -C ~/hive-vault-dev fetch --tags origin` (see `my-todo.md`).
3. **Declare the agent:** `scripts/hive agent add maple --latest --owner <first name> --pronouns <she|he|they|it|none> [--manner ...] [--rules "..."]`. Read the persona, type `create`.
4. **HOST: dry run, then apply:** `scripts/hive dryrun` (read the plan: it should render `owner/<folder>`, create the group, enable projected, restart the manager and transcript
   containers for the new settings), then `scripts/hive apply`, then `scripts/hive verify`.
   An apply also rebuilds the vault-tools image for the new pin, and the manager is recreated because `MANAGER_DIGEST_AFTER_MIN` changed from 7 to 180.
5. **The sample transcripts.** One file per conversation, in the tenant's vault (inside its Syncthing folder):
   `20-Daily/Transcripts/YYYY/MM/DD/hive-maple-<folder>/<conversation>.md`  (the day is the LOCAL day of the messages; the writer folder name is exactly `hive-maple-<folder>`;
   a conversation name is lowercase letters, digits and hyphens). A file looks like:

   ```
   ---
   kind: transcript
   instance: hive-maple-juniper
   conversation: cli-local
   day: 2026-11-20
   ---

   > **Margaret - 2026-11-20T09:15:00+00:00**
   > Remind me about my pills tomorrow.

   ^margaret-20261120t091500-0000

   > **Juniper - 2026-11-20T09:15:20+00:00**
   > I'll keep that in mind. What time do you take them?

   ^juniper-20261120t091520-0000
   ```

   Every message is a quote block followed by a unique block id (`^id`), times with a UTC offset. The safest way to make these from old logs is the producer itself, which writes exactly
   this form: `VAULT_ROOT=<vault> INSTANCE=hive-maple-<folder> node src/cli.mjs append < message.json` (one message per call). I can write a converter once I have seen a sample of the old format.
   **Use dates before today** (today is never digested: a day is final once local midnight has passed).
6. **See what is due (HOST, read-only):** `scripts/hive digest-now maple --due`. It lists each writer's oldest and newest undigested past day and the foreign writer folders it will not read.
7. **HOST: run it:** `scripts/hive digest-now maple`. It calls the model through the tenant's own router (a small cost: about one call per day digested; a day of only emoji or no transcript calls nothing).
   Each digest is written to `20-Daily/Digests/YYYY/MM/DD/hive-maple-<folder>.md` and every line cites a transcript block. Run it again: it reports nothing new. Per run it digests each writer's **oldest and newest**
   undigested day, so a backlog of many days drains over several runs (or use `--today` to move the "today" line earlier or later).
8. **Check:** open the digest in Obsidian or `cat` it as the tenant; confirm the citations resolve to the transcript blocks. At 03:00 local the manager repeats the pass for yesterday by itself.

## Things to know before it works end to end

* **The new agent cannot be chatted with yet.** The terminal chat (`hive-chat`, `chat.ts`) reaches only the agent wired to the CLI channel, which is the concierge. A second agent needs a channel
  (Telegram and so on) or a small change to the chat command to choose an agent. The trial does not need it, because the transcripts are put in by hand; a real owner does need it.
* The concierge as deployed does not ask for pronouns, capacity or involvement (slice 2 of the design), so step 3 supplies them.
* The persona's text is built by code from fixed choices; the owner's own words (`about`, rules) are placed between markers and cannot close them.
* If step 4 fails on the `render` task: the answers file must exist at the path in the declaration, readable by the tenant; the error names the field that is wrong.

## Running it repeatedly: `scripts/hive-trial` (added 2026-12-11)

Stages: `check`, `declare`, `plan`, `apply`, `seed`, `digest`, `reset`, `all` (the header of the script explains each). Put your choices in `~/.config/hive-trial/trial.env`
(`TENANT=maple`, `OWNER=...`, `PRONOUNS=...`, `FIXTURES=~/hive-trial/transcripts`) and your sample transcripts in `<FIXTURES>/YYYY-MM-DD/<conversation>.md`.
`reset` removes the declaration, answers, transcripts, digests and ledger, but not a NanoClaw group an apply has already made: use a new `--folder` for a truly clean run.
Unproven until first run on the spare: every stage (written on a machine without Ansible or Docker; syntax-checked only).

## Where the trial stands (2026-12-11)

The agent (Marshall) is declared, applied and verified on the spare; two real days of transcripts are seeded; three digests exist (old format, all 145 citations resolve). The next build (typed digest lines and failure logging, v0.6.9) and the deploy steps are in `docs/trial-handoff.md`; the operator's own to-do is `docs/my-todo.md` section Z.
