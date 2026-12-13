# Your to-do list (the one place; kept current)

Updated 2026-11-26. This replaces the scattered lists in `operator-todo.md` and `owner-guide.md` for **things only you can do or decide**. Each item says
what, why, the exact steps, and **how you know it is done**. If an item is not here, it is not waiting on you.

**Rules that make every step safe**
* **Never paste a key, token or password into a chat with Claude** (or anywhere except the prompt a step names). If you do, revoke it and make a new one.
* **Server commands** are run after `ssh david@hive` (PowerShell on your PC, Tailscale on). Then `cd ~/hive-infra` first.
* **"Tell Claude"** means start a session in `~/hive-infra` and say what you did or what went wrong. Claude does the repo and server work; you do the
  accounts, devices and secrets.
* Nothing here changes the server by itself. Claude changes it only when you say "apply" to a specific change.

---

## A. Your first test install on the spare computer (do these in order)

The guide is `Hive/blank-to-agent.md` in your Syncthing folder (also `docs/blank-to-agent.md`). Open it on your phone or a second screen.

**A1. Make the code readable by the new machine** (15 minutes). The three repositories (`hive-infra`, `hive-nanoclaw`, `PrefixRouter`) are private right now.
Pick ONE:
* **Easiest and safest for a first test: a read-only token.**
  1. On github.com signed in as `dm-j`: your picture, **Settings**, **Developer settings**, **Personal access tokens**, **Fine-grained tokens**, **Generate new token**.
  2. Name `hive-install-test`. Expiration **7 days**. Resource owner `dm-j`. **Repository access: Only select repositories**: choose exactly `hive-infra`, `hive-nanoclaw`, `PrefixRouter`.
  3. **Repository permissions**: **Contents: Read-only**. Everything else stays "No access".
  4. **Generate token**, copy it (GitHub shows it once), put it in your password manager.
  5. During the install you paste it **only** when git asks for a password and at the installer's hidden prompt.
  * Done when: the token is in your password manager and you can see it listed under Fine-grained tokens with the 3 repositories.
* **Or make the three repositories public.** Before you do, search each one's full history for anything personal (hostnames, addresses, private paths); making a
  repository public exposes its whole history, not just today's files. Tell Claude to do the scan with you.

**A2. Your model key** (5 minutes). At ollama.com create an **API key** and, if your plan offers one, set a **small spending limit**. Keep the key in your
password manager. You paste it later at a hidden prompt, nowhere else.

**A3. Follow the guide** (about 2 hours, mostly waiting). Part 1 makes the USB and installs Debian; Part 2 runs the installer; Part 3 gives the agent its model
(a web page through a tunnel); Part 4 is the chat. Write down **every place the guide was wrong, unclear or surprising**, as you go.
* Done when: the installer ended "VERIFY: PASS" and the concierge answered you.

**A4. Afterwards, on the new machine** (10 minutes).
  1. In a terminal on it: `cd ~/hive-infra && export HIVE_INVENTORY=inventories/test-server/hosts.yml`, then `scripts/hive backup-key testowner`. Copy the password
     into your password manager, then `scripts/hive backup-key testowner --acknowledge`.
  2. `scripts/hive backup-restore-test testowner`. Done when the last line says `database(s) restored and intact, 0 bad`.
  3. **Revoke the GitHub token** (Settings, Fine-grained tokens, the token, Delete) once you are finished with the install.
  4. Tell Claude: the last 60 lines of `~/.config/hive-install/install.log` and your notes from A3. Claude fixes the guide or the installer in the repo.

---

## B. Make the live server safe (once; about an hour in total)

**B1. Check the router is not exposing the server** (5 minutes, from your Windows PC).
Go to https://www.grc.com (Services, ShieldsUP!) or https://canyouseeme.org and test ports **22** and **9090** against your home's public address.
* Done when both say "closed", "stealth" or "timed out". If either says **open**, tell Claude (usually a router setting called UPnP; turning it off fixes it).

**B2. Copy the backup passwords off the server** (5 minutes; a secret is shown, so only in your own terminal).
  1. `ssh david@hive`, then `cd ~/hive-infra && scripts/hive backup-key nanotest`. Copy the password into your password manager. Label it "hive backup nanotest".
  2. `scripts/hive backup-key nanotest --acknowledge`.
  3. Repeat both for `nanostage`.
* Done when `scripts/hive verify` ends `VERIFY: PASS` and no longer lists "the restic password exists only on this machine".
* Why: the nightly backups are encrypted; the password exists only on the server until you do this, and a backup nobody can open is no backup.

**B3. Confirm the OneCLI backup key is off the server** (5 minutes). These (older, daily) backups hold your provider keys and are encrypted to a key you made
(`hive-backup-key.txt`, a file starting `AGE-SECRET-KEY`).
* Done when you have it in your password manager and a printed copy somewhere safe, and **no copy** is on the server (`ls ~ | grep -i backup-key` shows nothing).

**B4. Tailscale account settings** (10 minutes, https://login.tailscale.com/admin).
  1. Turn on **two-factor sign-in** for the account you use for Tailscale (if it is a Google account: Google's 2-Step Verification).
  2. **Machines**: find `hive`, **...**, **Disable key expiry** (otherwise the server falls off your tailnet every few months and you cannot reach it).
     Leave expiry on for phones and tablets.
  3. Remove any device you do not recognise or no longer own.
* Done when two-factor is on and `hive` shows "Key expiry disabled".

**B5. Test the file-sync login** (10 minutes, from your Windows PC). Your desktop's key is allowed to use file transfer only, on the account `nanotest`.
  1. In PowerShell, with the private key whose public half starts `ssh-ed25519 AAAAC3...Kqw` (the `files-desktop` key; it should be in `C:\Users\you\.ssh\`):
     `sftp -i C:\Users\you\.ssh\YOURKEYFILE nanotest@hive`. You should get an `sftp>` prompt; type `ls Hive`, then `exit`.
  2. Then `ssh -i C:\Users\you\.ssh\YOURKEYFILE nanotest@hive` should be **refused** (no shell). That is correct.
* Done when step 1 works and step 2 refuses. If you cannot find the key, tell Claude; do not generate a new one yourself.

**B6. Choose how you log in, so the doors can be closed.** Decision for you: **Route A, Tailscale SSH** (nothing to generate or lose; your Tailscale
identity is the key) or **Route B, an ordinary SSH key** (works anywhere; see `docs/owner-guide.md` section 3 for the PowerShell steps). Recommendation: **A**.
Then say "do the lock-down" and Claude proposes (and you approve, change by change): Tailscale SSH on, password login off for the whole server, the temporary
sudo file removed, the admin page on port 9090 (Cockpit) switched off or restricted to Tailscale.
* Today (checked 2026-11-26): password login is **on**, `/etc/sudoers.d/90-david-temp` is **present**, Cockpit listens on **all** network interfaces,
  Tailscale SSH is **off**. None of this is urgent while the router check (B1) is clean, but it is the biggest hardening left.

**B7. Where does a copy of the backups go off this machine?** Everything is on the server's own disk today, which protects against mistakes, not against losing
the server. Decide: a second drive (`restic: {repo_dir: ...}`), your own restic server or storage (`scripts/hive backup-remote nanotest`, prompts for details), or
"later". Recommendation: a cheap external USB drive for the local repository now, a remote later.

**B8. A small UPS** (an hour of shopping). A power cut mid-write is the commonest way to damage a home server. Cheap and worth it.

---

## C. Decisions waiting for you (none blocks anything; each says what happens next)

| # | Decision | My recommendation | If you say yes |
|---|---|---|---|
| C1 | **Turn on a real chat channel (Telegram first).** The biggest gap in usefulness: today you talk to the agent only in a terminal. | Yes, after the test install | Claude builds it with the `hive-add-channel` skill. You create the bot with Telegram's BotFather and type its token at a hidden prompt. |
| C2 | **Memory loop**: un-pause the vault manager, switch on daily digests (`digest: true`), later the fact model. Needs your decision on how the existing curated vault relates to the compiled one (Option A or B, `docs/decisions.md`). | Decide after C1; start with digests only | Claude shows the exact setting, you approve, it applies and watches the first nights. |
| C3 | **Your calendar source** for the time-zone work (Google read-only, or a private iCal link). | When you want travel handled | Claude finishes the time-zone design (`docs/time-zones.md`). |
| C4 | **Disk-health monitoring** (`smartmontools`, not installed). | Yes | Claude adds it to the host, with a verify check. |
| C5 | **Clock sync fix** (declared, not applied). The clock reports synchronised today, so this is low priority. | When convenient | Claude applies tag `base`. |
| C6 | **Embeddings on the Mac Mini** (`docs/embeddings-via-router.md`): set up Ollama there first (the doc has the steps), then give Claude its name and `100.x` address. | When the Mac is free | Claude enables it per tenant; search falls back to the CPU whenever the Mac is away. |
| C7 | **Make the repositories public** (with the history scan), plus the anonymising pass on `hive-vault-tools`. | Before a friend installs it without a token | Claude does the scan and the pass. |
| C8 | **A hosted friend** (not yourself). Read `docs/privacy.md` section 9 first; it lists what must be true before they join. | Offer them "run it yourself" first | Claude works the checklist with you. |
| C9 | **Un-pause nothing, switch nothing on, until you say.** The manager stays paused, digests stay off, channels stay off. | (standing) | |

Standing decisions, for the record: `debug_inference` stays **on** (your decision 2026-11-23; Claude re-checks it at the end of each task);
approvals are per change, never standing.

---

## D. Habits

* **Monthly (10 minutes):** `ssh david@hive`, `cd ~/hive-infra && scripts/hive verify` (the last line must be `VERIFY: PASS`; if not, tell Claude and do nothing else),
  `sudo reboot`, and glance at the Tailscale Machines page for devices you do not recognise.
* **Every three months:** `scripts/hive backup-restore-test nanotest` (and any tenant that matters). Done when it says `0 bad`.
* **The day a phone or laptop is lost or sold:** Tailscale Machines page, **Remove** it. Tell Claude if it had its own SSH key so the line is removed.
* **After any session with Claude:** it should have pushed the repos; if you are unsure, ask "is everything committed and pushed?".

## E. Tidy up, whenever (no urgency)

* The agent group `trial-computation` on `nanotest` is un-wired; delete it or keep it as a scratch agent.
* Old build folders and image files pile up in `/opt/hive/nanoclaw/` and `/opt/hive/images/`; ask Claude to prune (it keeps the pinned and the previous).
* Lumen's old folders in `nanotest`'s home (`~/hive-nanoclaw`, `~/hive-nanoclaw.old`) can go once you are sure you do not need them.

## F. Where Claude is waiting for your word

Claude will not do these until you say so, for that specific change: the lock-down in B6, safe-keeping items in B3/B7 that touch the host, C1 to C6 as you decide,
a fork release for anything new, merging to `main`.

## G. If you get stuck

Start Claude in `~/hive-infra` and describe what you did and what you saw (error text is fine, **secrets are not**). For the install test, send
`~/.config/hive-install/install.log` (it holds no secrets). Everything else Claude can look up in `docs/status.md` (where we are) and `docs/decisions.md` (why).

---

## Z. The maple agent trial (updated 2026-12-11, late)

Claude's own notes, state and plan are in `docs/trial-handoff.md`. This section is only what **you** do or decide.

**Z1. The spare (done 2026-12-11; keep for rebuilds).** The spare uses the `test-server` inventory. Its GitHub repositories are private and root has no credentials, so `~/.config/hive-install/extra-vars.yml` points Ansible at local clones: `~/hive-nanoclaw-dev`, `~/hive-vault-dev`, `~/PrefixRouter-dev` (cloned with the read-only token; `hive_nanoclaw_repo`, `hive_vault_tools_repo`, `hive_prefixrouter_repo`). `~/hive-infra` is a real clone of `main`. `~/hive-console-dev` was not cloned (no readable repository). Old copy: `~/hive-infra.old-20261210`.
* Done when: `scripts/hive-trial check` runs on the spare. To delete when you are happy: `rm -rf ~/hive-infra.old-20261210`.

**Z2. The vault-tools logging branch is built and merged (2026-12-11); v0.6.9 = 2748da7 (typed lines + failure logging). Not yet deployed.** hive-infra branch `digest-failures-visible` has the pin bump, `scripts/hive digest-failures <tenant>`, the PENDING line in verify and the failure print in `hive-trial digest`.
* What you do: say "merge digest-failures-visible", then approve the deploy steps one at a time (`docs/trial-handoff.md`, "Deploy sequence"): plan, apply on the spare, delete the three old digests so they regenerate in the new format (already authorised), run the digest.
* Done when: `digest now` after a forced failure prints the cause and the manager's log line carries it; the three digests are regenerated with lines like `- PREFERENCE: ...` and no section headers.

**Z3. Later, not urgent:** ask the Operator Claude Code on the host to point a model role at your desktop's big model (a router role pointing at a `100.x` address), so the digest catch-up does not use your Ollama allowance. Model routing is the Operator's kind of job: small configuration changes you approve one at a time.

**Z4. Decisions and chores waiting for you**
* `role/medium-worker` could not make a digest (twice); the digest stays on `role/cheap-worker`. Revisit when the logging branch shows why.
* Passwordless sudo on the spare is ON until the next reboot. Turn it off when you stop testing: `sudo scripts/hive-testsudo off` (`scripts/hive-testsudo status` shows the state).
* Merged branches are still on GitHub (`concierge-creates-agents`, `roadmap-remote-install`, `my-todo`, `fix-z1`, `fix-sudo-cache`, `boot-dns`, `trial-script`, `fix-dropin-dir`, `agent-add-enables-digest`, `agent-default-model`, `trial-citations`, `digest-umask`; vault-tools `digest-own-writers`, `digest-typed-lines`). Say "delete the merged branches" and Claude does it.
* `trial-convert` (the converter for your old day files) is not merged: say "merge trial-convert" when you want it.
* The Concierge on maple could not write its request file; Claude will investigate (see the handoff). Nothing for you to do yet.
* Copy this file to the Syncthing root on the live server (`/home/nanotest/Hive/my-todo.md`) the next time you are on that machine; Claude cannot reach it from here.
* Older and still open: demote the USB/preseed builder to "experimental" in `docs/blank-to-agent.md` (say yes or no); save maple's backup password (`scripts/hive backup-key maple`, then `--acknowledge`).

## Y. Before the Lumen tenant (drafted 2026-12-12; Claude's list, from `docs/status.md`, the trial and `docs/portable-agents.md`)

**Decisions only you can make**
* **Y1. Where Lumen lives.** A new tenant on this server (`hive`) next to `nanotest`, or on the new machine? Agent names must be unique across your vault (`docs/portable-agents.md`): the old `lumen` on `nanotest` and a new one cannot both run on the same vault. Say which one stops, and when.
* **Y2. Importing the curated vault** (`status.md`: "Option A/B decision is open"). The old notes need a path into the facts/entities model, or they stay as plain files. Not started.
* **Y3. Lumen's persona and identity.** Persona files live in `~/hive-private/`; "composable identities and includes from the instance directory" (`portable-agents.md` items 4 to 7) still await discussion. Lumen's identity is richer than Marshall's one-paragraph persona.
* **Y4. Channels.** Telegram is "Not started" and is "the biggest single gap for usefulness". Decide which channel(s) Lumen needs on day one; the CLI-only chat we use now is a test tool.

**Must be built or finished (Claude, on your say-so)**
* **Y5. Deploy the digest chain (v0.6.10)** and test the fallback both ways (Strata up, Strata down). In progress; apply needs your go-ahead.
* **Y6. A real catch-up of Lumen's history.** Your two sample days took 33 s (cheap-worker) or 354 s (Strata) each. Count the days first; convert all old day files (`trial-convert` is not merged); run the catch-up; check formats and citations. Decide the model for it (Strata is free but slow).
* **Y7. Does Marshall's memory work well enough?** The first broad question ("what do you know about me?") was thin; specific ones were right. Needs a proper question set, and a look at whether he searches or only receives injected context.
* **Y7b. Transcripts in search (built and applied on the spare 2026-12-12 with search_transcripts: true for maple; searchers do not see them yet).** vault-tools branch `search-stable-transcripts` indexes a transcript once it has been quiet for 5 minutes; hive-infra flags `search_transcripts` (index) and `search_transcripts_visible` (searchers see it). Decide: may the briefer cite raw transcript blocks? Today its validator rejects that ("cite the digest"). Then: set search_transcripts_visible in maple and apply. Measured on the spare: a warm semantic query through the search service takes 13-50 ms (the slow case was only the cold qmd CLI).
* **Y8. The agent-creation slices not built:** the Concierge asking pronouns, capacity, involvement and manner; a host-side `create_agent` shim; a way to chat with a second agent (today the CLI wiring is swapped by hand; the Concierge is currently unwired); a cap on agents per tenant (suggest 5); the per-tenant 03:00 option.
* **Y9. Known faults from the trial:** the Concierge on maple could not write its request file (cause not found); `inference-check` gives a false ECONNREFUSED; `hive-trial reset` is untested end to end and cannot remove a NanoClaw group.

**Needed on the real machine for any new tenant** (see `docs/blank-to-agent.md`; the blank-machine install itself has never been run)
* A tenant declaration, then apply; the Ollama key as a OneCLI secret for `ollama.com`; the Strata secret if `strata-local` is wanted; the restic backup password saved off the machine (`scripts/hive backup-key`); Syncthing pairing for the vault; the Docker DNS pin takes effect only at the next Docker restart.

**Not blocking** (designed, can wait): weekly/monthly rollups; sealing days; transcripts in search; the citation-support verifier; time-zone travelling; images; Reachy embodiments.

**Housekeeping from the trial:** turn passwordless sudo off (`sudo scripts/hive-testsudo off`); delete merged GitHub branches; merge `trial-convert`; delete the scratch digest files in maple's manager `/tmp`; `docs/blank-to-agent.md` "experimental" decision; restore the Concierge CLI wiring when the Marshall tests are done.

**Y10. Streamline the tenant-to-agent path (2026-12-13).** The as-is steps and the cut list are in `docs/tenant-to-agent.md`. Decide which of its seven cuts to do first; Claude suggests 1 (key straight into OneCLI), 2 (chat to a named agent) and 4 (declare extra model servers in one place).

**Y11. Concierge shims (design in `docs/concierge-shims.md`; the five open questions were answered 2026-12-13).** Revisit later: approval cards in the CLI chat are a stopgap until there is a real channel. Next, when you say so: Claude builds step 1 (`tenant_status`, `agent_list`) to settle the pattern, after checking how a shim raises an approval card.

**Y12. The fresh-machine rehearsal (operator, 2026-12-13): before the final wipe, prove the whole install works from nothing.** When the system reaches alpha you will wipe the box and install for real, as the final deliverable. The spare has been built up by hand and by ad-hoc edits, so a clean install is NOT yet proven. Things on the spare that are not (or may not be) declared in the repo: local-repo overrides in `~/.config/hive-install/extra-vars.yml` (incl. `hive_embed_remote`); the tenant declaration `/etc/hive/tenants.d/maple.json` edited by hand (`digest_model`, `search_transcripts`, `embedding_remote`); the router file `prefixrouter-user/routing.json` (`strata-local`); OneCLI secrets entered in the dashboard; Ollama and `tailscale serve` on `angel`; the wiring swap (CLI to Marshall); passwordless sudo; the Docker DNS pin (needs a Docker restart); the 2026-12 `hive-trial reset` that has never been run end to end. Plan: (1) Claude lists every hand-made change and moves each into the repo or into `docs/blank-to-agent.md` as a named step; (2) a rehearsal on a scratch VM or the spare after `hive-trial reset`, following only the written guide, with `scripts/hive verify` = PASS and a Marshall-style test at the end; (3) fix what the rehearsal finds; (4) only then the real wipe. Done when: one clean run from a blank machine needs nothing that is not in the guide.

**Y13. A browser page for talking to the Concierge (operator idea, 2026-12-13).** So a tenant owner needs no ssh. Claude's proposal: one small web app per tenant, run as the tenant, talking only to its own CLI channel socket (`data/cli.sock`); loopback only, published over HTTPS with `tailscale serve` (tailnet-only); a password (operator-set hash, never in chat; rate limited; session cookie) as the second lock; approval cards as real buttons; a "give a secret" box that goes straight to OneCLI and never through the model (tenant-to-agent cut 1). Open decision for you: Streamlit (fast, adds Python and a large dependency tree to pin) or a small Node server with one static page (easier to pin and audit). Build after the shim approval step, designed together with the cards. Done when: an owner opens the page, logs in, chats with the Concierge and answers a card with no terminal.

**Y13 decision (operator, 2026-12-13): Node, one static page, small.** The page also shows the tenant at a glance: agents and what each is wired to, the model each uses, host and chat connection, last backup, last digest and any digest failures, search and index state, agent count against the cap. Facts only, no message text (`docs/privacy.md`); it reads through the same closed list of read verbs as the `tenant_status` and `agent_list` shims, so there is one source of truth for "what is the state". Build order: (1) read-only status page with the login; (2) chat; (3) cards and the secret box once the shim approval step exists.

**Y13 status (2026-12-13):** parts 1 and 2 (status page, chat, password and session reset) are built and tested on branch `web-status-page`; see `docs/web-page.md` for the turn-on steps (declare `web: {port: N}` for the tenant, apply with your go-ahead, `scripts/hive web-password <tenant>`, `tailscale serve`). Part 3 (cards, secret box) waits for the shim approval step. Not deployed.

**Y14. Image "recipes" (asked 2026-12-13).** Built today: ONE prefab agent image per pinned NanoClaw commit (`hive-nanoclaw-agent:<c12>`, tarball in `/opt/hive/images`, checked by verify). Decided but NOT built: building everything a tenant runs centrally, keyed by its inputs (decisions 2026-12-02, `docs/artifact-composition.md`); channels (Telegram) are overlays on the host runtime, not image variants; image variants (browser, python, Google Calendar tools) only when a tenant needs one, as a catalogue pinned by digest (`docs/container-broker.md`). Open: a short "what is in this image and what is it for" manifest per image (today only the commit in the name), and a recipe list in the repo. Decide when the first non-base variant is wanted.

**Y15. Dry run does not preview a tenant's NanoClaw tasks (found 2026-12-13).** `scripts/hive-trial plan` on the spare lists no `hive_nanoclaw : maple |` tasks (the include is skipped in check mode), so it cannot show the page, shim or unit changes before an apply. Investigate the `getent_passwd` condition in `roles/hive_nanoclaw/tasks/main.yml`. **Fixed on branch `fix-verify-web` (2026-12-13): the dry run now shows 36 per-tenant NanoClaw tasks for maple; merge it.**

**Y16 update (2026-12-13):** the four unused vault-services images were removed (tarballs on the host, copies in maple's Docker and in the builder's); 76eabf5eb604 and the agent image remain.
**The page on maple (2026-12-13):** installed and running by the apply (12 changed, 0 failed); published on the tailnet as `https://hive.tail1527b2.ts.net:8480`. Your part: `scripts/hive web-password maple` in your own terminal; then open the address. `fix-verify-web` makes verify understand the page (merge it, then `VERIFY: PASS`).

**Y14 progress (2026-12-13):** `docs/recipes.md` written (artifacts, recipes, the manifest). The tenant manifest is built on branch `tenant-manifest` (not merged, not applied): written by every apply to `/var/lib/hive-manifest/<tenant>.json`, checked by `verify`, shown by `scripts/hive manifest <tenant> [--live]`. Tested read-only on the spare: renders for maple and `--live` agrees with what runs. Your part: merge it when you are happy, and it appears at the next apply.

**Y16. Image garbage collection (operator, 2026-12-13):** about 20 tarballs, drop the 5 least recently used when full; plan and protections in `docs/recipes.md` ("Image garbage collection"), including the per-tenant loaded copies (3.7 GB each for the agent image). Not built; today 4 of the 5 vault-services tarballs on the spare are unused (about 0.8 GB, plus their loaded copies in maple's Docker, about 4 GB). Decide: OK to clean those four by hand now?
