# The blank-machine path: wipe, reinstall, create Lumen (operator plan 2026-12-13)

Status: **plan and inventory; nothing here is built yet.** The old tenant `maple` is a throwaway and goes with the wipe. This is the acceptance test of the whole setup and configuration process; the result is meant to be the final deliverable.

## Decisions (operator, 2026-12-13)
1. **The Debian installer stays manual.** It cannot be made truly unattended, so no preseed work and no fight with it (`scripts/make-preseed.mjs` stays in the repo but leaves the guide's main path).
2. **The USB drive carries a script, not a snapshot.** It pulls the **latest** from GitHub (tokens), so nothing can be stale. It does the initial host setup: dependencies, the host owner's details recorded, tokens used to pull the three private repositories (`hive-infra`, `hive-nanoclaw`, `hive-vault-tools`; PrefixRouter is a fourth private repo today).
3. **Every Concierge gets the shims** (`agent_create`, `agent_update`, `agent_model`, `chat_with`, `tenant_timezone`, `search_transcripts`, `digest_toggle`, `agent_archive`, `request_operator`, plus the two read-only ones), so each tenant owner's Concierge can help set up their own agents. Expect one agent per tenant; allow more (cap 5). This puts the **shim approval step in the fork** on the critical path.
4. **The agent's base prompt must become customizable** (later). Today the persona template is fixed at build; the owner/operator should be able to edit it, probably through the management page, with the previous version archived like the declaration.
5. **The management page grows**: setup, status, chat, configuration, external-service details (`docs/web-page.md`, "What the page is for").

## Everything hand-made on the spare that a blank machine will not have
Each row must end as "in the repo", "asked by the setup script", or "a documented step". Rows marked ? are from memory of the trial and need checking against the spare before they are closed.

| # | Hand-made today | Where it lives on the spare | Needs to become |
|---|---|---|---|
| 1 | Sources from local clones, not GitHub | `~/.config/hive-install/extra-vars.yml`: `hive_nanoclaw_repo`, `hive_vault_tools_repo`, `hive_prefixrouter_repo` | The setup script pulls from GitHub with tokens (decision 2); no extra-vars for sources. Remove the trial-only local-clone setup from the guide. |
| 2 | Remote embeddings on `angel` | extra-vars: `hive_embed_remote` (url, model, address) | A question in the setup script ("an embedding machine on your tailnet? URL") written to a settings file; documented as optional. |
| 3 | Strata (`strata-local`) route | `/home/maple/prefixrouter-user/routing.json` (hand-written), tenant `digest_model` | Part of tenant creation: an optional "extra model server" step (design row 10 in `docs/tenant-to-agent.md`): writes the user routing file and the digest model chain; or a repo template with the machine name asked. |
| 4 | Tenant declaration edits by hand (`digest_model`, `embedding_remote`, vault flags, agents list) | `/etc/hive/tenants.d/maple.json` | Everything the owner needs set through `scripts/hive tenant add` questions or `scripts/hive tenant set` (archived); no hand JSON edits in the guide. |
| 5 | Model provider keys | OneCLI dashboard and `~/nanoclaw/.env` (the operator types them) | Already a documented step; check the guide still matches (Part 3, "The model key"). |
| 6 | Tailscale login and `tailscale serve` for the page | the spare's tailscaled state | The setup script prints the one command to run (`tailscale up`) and waits; the page's publishing task already skips until Tailscale is running. |
| 7 | GitHub read-only token for the operator's own fetches | `~/hive-infra/dev-readonly-token` | The script asks for the token once, stores it root-only, and removes it at the end (as `install-hive.sh` does); the trial token file is not part of the new path. |
| 8 | Trial scripts (`scripts/hive-trial`, `hive-trial-convert.mjs`, sample transcripts in `~/hive-trial`) | repo + `~/hive-trial` | Lumen's history catch-up is a documented, repeatable procedure (convert all old day files, digest at about 6 minutes per day on Strata), separate from the trial script. |
| 9 | `scripts/hive-testsudo` (passwordless sudo) | the spare | Not part of the new path. |
| 10 | Ollama / Strata on `angel` (a different machine): `OLLAMA_HOST`, keep-alive, `tailscale serve` to loopback | `angel` | A short "extra model machine" page in the docs with the exact settings (not automated: it is the operator's own PC). |
| 11 | Web page password, tunnel lines | `scripts/hive web-password` | Already scripted; the setup's last step prints the page address and runs it. |
| 12 | Backup key copy-off, restic destination | `scripts/hive backup-key`, `docs/backups.md` | Part of "after the install" with a done-when check. |

## Order of work
1. Close the table above (read the spare, then move each row into the repo, the script or the guide). *No host change.*
2. Write the USB script (`bootstrap` on the stick: pulls the latest `hive-infra` with the token, then hands over to `scripts/install-hive.sh`), reconciling it with `install-hive.sh` (which already stores a token root-only, installs Ansible, rehearses, then builds). Retire the preseed material from the main guide.
3. Build the shim approval step in the fork and the Concierge shims, then make them the default ceiling and Concierge grants for every new tenant (`hive-tenant.mjs`).
4. Base-prompt customization (design first: where the template lives, archive and rollback).
5. Rehearse on the wiped spare following only the guide; every deviation is a defect in the guide or the scripts.
6. Create Lumen: Y1 to Y4 decisions, the history import, the channel.

## Lumen's seed: your own working configuration (operator, 2026-12-13)
Most owners never touch PrefixRouter; the tenant owner here is the operator, who already has a working setup and should not retype it. Captured from the spare on 2026-12-13, kept **outside any repo** in `C:\Users\Sming\hive-private\lumen-seed\` (it names your tailnet machine, so it stays private):
* `prefixrouter-user-routing.json`: the user routing file (the `strata-local` endpoint on `angel` and its rewrite rule). No keys in it.
* `spare-extra-vars.yml`: the host's extra vars (remote embeddings on `angel`; the trial's local-clone paths, which the new path drops).
* `maple-relevant-declaration-keys.json`: the declaration keys that shaped the digest and search behaviour (`digest_model`, `embedding_remote`, `transcript`/digest flags, timezone).
**Not captured, by design:** model provider keys (they live in OneCLI and `.env`; you retype them once) and the host router file (`/opt/hive/prefixrouter-host/host.json`), which the repo generates.
**To build:** `scripts/hive tenant add` (or a new `--seed DIR`) installs the owner's user routing file and applies the declaration keys, so Lumen starts with this setup; owners without a seed get the defaults. The seed directory is the same shape any owner could keep.

## The operator's sequence (2026-12-13; parked while another task goes first)
1. Close the inventory table above ("forge on"). 2. After the next increment, merge if confident, then **evaluate where we are against this plan and look for showstoppers** for deploying Lumen. 3. The deployment itself: create the new Hive host; create a tenant with the operator as owner; create Lumen as an agent within it; configure the services; **prepopulate the Syncthing folder from Lumen's existing data** (the vault import, Y2; `docs/tenant-to-agent.md`).

## Inventory status (2026-12-13, branch `tenant-seed`)
| Row | State |
|---|---|
| 1 sources from local clones | **Closed.** `scripts/usb/hive-bootstrap.sh` (the one file on the stick) installs git, takes the token at a hidden prompt, clones or pulls the **latest** `hive-infra`, and hands over to `install-hive.sh`, which already pulls all four private repositories with that token and removes it at the end. No extra-vars for sources. |
| 2 remote embeddings machine | **Closed in code.** `install-hive.sh` asks once ("a model server on another machine of yours? https address, its 100.x address, model") and writes `hive_embed_remote` into the machine's settings (kept across runs; `HIVE_EMBED_URL` / `_ADDRESS` / `_MODEL` skip the questions). The same pin lets containers resolve the tailnet name, so it serves `strata-local` too. |
| 3 `strata-local` route and 4 declaration edits | **Closed in code.** `scripts/hive tenant seed <tenant> <dir>` (`scripts/hive-seed.mjs`): installs the owner's `routing.json` into the tenant's router folder (previous kept as `.before-seed`) and sets a **closed list** of declaration keys through `hive-decl` (archived): `digest_model`, `digest`, `digest_by_prefix`, `digest_when_paused`, `embedding_remote`, `search_transcripts`, `search_transcripts_visible`, `transcript_all_groups`. Refuses anything secret-looking. The installer offers it for the first tenant when `~/.config/hive-install/seed` exists (the bootstrap copies the stick's `seed/` there). Tested on the spare against a copy of maple's declaration. **Unproven:** that the router picks up a replaced `routing.json` without a restart (the trial edited it live and it worked), and the order "tenant built, then seed, then `scripts/hive apply`" on a blank machine. |
| 5 provider keys | Unchanged: typed once (hidden prompt in `install-hive.sh`, or the OneCLI dashboard). |
| 6 Tailscale login | **Open.** The bootstrap does not log in; the guide must say "run `sudo tailscale up` before the tenant" (the page publishing already skips until Tailscale runs). To fold into the installer as a prompt. |
| 7 read-only token | **Closed**: the bootstrap and installer own it. |
| 8 trial scripts / history | **Closed for the transcripts:** `scripts/hive-transcripts-import.mjs` (`docs/transcripts-import.md`). The digest backfill with Strata is a documented step after the copy. |
| 9 passwordless sudo | Not part of the new path. |
| 10 Ollama and Strata on `angel` | **Open (docs only):** write `docs/model-machine.md` with the exact settings (`OLLAMA_HOST=127.0.0.1`, `OLLAMA_KEEP_ALIVE=24h`, `tailscale serve` to loopback, the model names). |
| 11 page password and addresses | Open: the installer's last step should run `scripts/hive web-password <tenant>`. |
| 12 backup key and destination | Open: add to "after the install" with a done-when check. |

## Evaluation: where we are against the Lumen plan (2026-12-13)
Plan: new host, then a tenant with the operator as owner, then Lumen as an agent in it, then services configured, then the Syncthing folder prepopulated from Lumen's existing data.

**Works today (proven on the spare, or tested):** the host build (`install-hive.sh` + Ansible, on the spare as an earlier version; never from a truly blank machine); `scripts/hive tenant add` (owner name now required); the Concierge; creating an agent from the Concierge's request with `scripts/hive agent add` (as Marshall was made; not Concierge-driven yet); the page (status, chat, tenant name); backups (local); the manifest and declaration history; the transcript import (13,004 messages read back clean); the seed (router file + digest keys); the USB bootstrap (written, `bash -n` only: **not run**).

**Showstoppers for deploying Lumen as planned (each needs a decision or a build before the day):**
1. **The curated vault has no import path.** Transcripts are done; the rest of `C:\Lumen-Vault` (82 MB: notes, entities, journals, digests) uses a different folder map (`05-Entities`, `07-Daily/Digests-readonly`, ...) from the new vault map (`10-Entities`, `20-Daily/Digests`, `99-Archive`, ...), and "joining an existing vault" is not built. Needs your Y2 decision (Option A or B in `docs/decisions.md`; what in the old vault is evidence, what is compiled output the manager will rebuild, what you hand-curated and want kept) and then a converter like the transcript one, with the same read-back check. Digests the old system wrote are probably better regenerated by Strata than imported; entities and journals are the question.
2. **Lumen's persona and base prompt (Y3).** The agent is built from a template; private personas live outside the repo (`hive_nanoclaw_templates_src`, now carried by the USB `templates/` folder and set by the installer). Today the template system makes a persona from the owner's answers; Lumen's existing instructions are richer. Either Lumen gets a private template written by hand from the existing instructions (doable now once you tell me where they live), or we build the **customizable base prompt** first. Decide which.
3. **A channel on day one (Y4).** No chat channel exists (Telegram not started). Day one would be the page chat (which talks to whichever agent is wired to the CLI) or the terminal. If Lumen must be reachable from your phone on day one, Telegram is a blocker (the `hive-add-channel` procedure exists; it needs a bot token from you and a fork build).

**Risks to expect on the blank-machine run (will show up in the first run; none needs a decision now):**
* `install-hive.sh` has never run on a blank machine, and the bootstrap and seed steps were added today. Plan on iterating; the scripts resume where they stopped.
* The Strata digest chain has never run end to end while Strata was up (owed since the trial); a backfill of about 200 days is on the order of 20 hours, and any model failure is read with `scripts/hive digest-failures`.
* The provider key is still a manual OneCLI step (tunnel, account, key, secret; `docs/tenant-to-agent.md` step 2).
* The page's chat reaches only the agent wired to the CLI (Lumen, or the Concierge), not both; a chooser is not built.
* The Concierge cannot yet create agents itself (the shim approval step in the fork is unbuilt), so Lumen is created with the CLI route; fine for Lumen, but not the product goal.
* The router picking up a replaced `routing.json` without a restart is observed on the spare, not proven on a fresh tenant.
* Writer id: the imported transcripts must use the same writer id as the tenant's transcript group (`hive-<tenant>-<agent>`), so the tenant name and Lumen's folder name must be fixed before the final import run (a dry run works before that).
* One old transcript already exists in the new layout from the earlier live instance (`hive-nanotest-lumen`, 2026-08-04); it has a different writer id, so nothing clashes.

**Not blockers:** image garbage collection, the Concierge shims (beyond the product goal), page how-to-fix text, Syncthing and backup details on the page.

## Decisions after the evaluation (operator, 2026-12-13)
* **Vault import is the operator's own**, by hand into a skeleton of the new folder structure. The only help needed is the **transcript conversion** (done: `scripts/hive-transcripts-import.mjs`). No vault converter will be built.
* **Lumen's persona and base prompt:** the operator will supply them (a private template; the USB's `templates/` folder carries it). Customizable base prompt remains a later feature.
* **Channels are not needed on day one**, but setup should offer a **simple list of options** (features such as Telegram), each a reviewed build, with a short explanation of the rest (token into OneCLI, pairing). Built as the **Features menu** in `scripts/hive tenant add` (recipes with a `setup:` list; `docs/recipes.md`). The menu works today; it has one entry until the first channel is built into a recipe in the fork (`hive-add-channel`: reviewed upstream SHA, registry row, released).
