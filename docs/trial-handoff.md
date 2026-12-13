# The maple agent trial: where it stands and what is left (written 2026-12-11, late; update it as you go)

This file exists so that work survives a loss of conversation context. Read it first when resuming. The operator's own to-do list is `docs/my-todo.md` (section Z);
this file is Claude's: state, findings, the plan for the next build, and the order of the steps.

## Setup that is easy to forget

* The test machine ("the spare") is ssh alias `hive` (david@hive). Its only tenant is `maple` (uid 1001). It uses `HIVE_INVENTORY=inventories/test-server/hosts.yml`.
* The GitHub repositories are private and root has no credentials. `~/.config/hive-install/extra-vars.yml` on the spare points Ansible at local clones:
  `hive_nanoclaw_repo: /home/david/hive-nanoclaw-dev`, `hive_vault_tools_repo: /home/david/hive-vault-dev`, `hive_prefixrouter_repo: /home/david/PrefixRouter-dev`.
  A new pin means fetching tags in the matching clone first (`git -C ~/hive-vault-dev fetch --tags origin`, using the read-only token as below). The NanoClaw build under
  `/opt/hive/nanoclaw/<commit12>/repo` has `origin` set to the local clone (set with sudo).
* Read-only token: `~/hive-infra/dev-readonly-token` on the spare (0600). Use it only through `git -c credential.helper='!f(){ echo username=x-access-token; echo password=$(cat $HOME/hive-infra/dev-readonly-token); };f'` with `GIT_TERMINAL_PROMPT=0`. Never print it or put it in a git config.
* Passwordless sudo on the spare was switched ON by `sudo scripts/hive-testsudo on` (2026-12-11). It ends at the next reboot, or with `sudo scripts/hive-testsudo off`. Check: `scripts/hive-testsudo status`.
* The trial is run with `scripts/hive-trial <stage>` (check, declare, plan, apply, seed, digest, reset, all); see the header of the script and `docs/digest-trial.md`.
  Choices: `OWNER=David PRONOUNS=he REQUEST_FILE=~/hive-trial/marshall-request.json`; sample transcripts in `~/hive-trial/transcripts/YYYY-MM-DD/old-day.md`.
  `scripts/hive-trial-convert.mjs` (on branch `trial-convert`, NOT merged) turned the operator's old day files into that layout through the vault tools' own parser and producer.
* Windows PC quirks: CRLF working copies (normalise before patching), no Ansible, no Python; use a patch script file in the scratchpad rather than long `node -e` strings.

## State of maple (2026-12-11 22:55 local)

* Agent **Marshall** (folder `marshall`, writer `hive-maple-marshall`): declared with `template: owner/marshall`, `projected: true`, provider pi, **model `role/conversational-agent`**, `cli_scope: disabled`, no shims, no wiring (no way to chat with him yet).
  His NanoClaw group exists (`ag-e82fe2e7-467e-479d-ac07-1308bca2d31f`). His persona file (`groups/marshall/CLAUDE.md`) had NOT appeared yet: NanoClaw may compose it at his first container start. Unproven.
  The live model was changed with `ncl groups config update` and the declaration edited to match; the agents declaration file the reconciler reads is regenerated at the next apply, so `verify` may report a model difference until then.
* maple's declaration (`/etc/hive/tenants.d/maple.json`) now has `digest`, `digest_by_prefix`, `digest_when_paused` all true. Manager digests at 03:00 local (`MANAGER_DIGEST_AFTER_MIN=180`), model `role/cheap-worker`, variant `memory`.
* An apply ran and `verify` passed (2026-12-11 evening). It also created the boot-time DNS settings: `~/.config/docker/daemon.json` (DNS 100.100.100.100) and the `user@1001.service` start-order drop-in. Those take effect at the next Docker start (never restarted by apply).
* Seeded transcripts: `Transcripts/2026/08/08/hive-maple-marshall/old-day.md` and `2026/12/02/...` (the operator's Lumen days, 126 and 48 messages). The Concierge's own chats are recorded as `hive-maple-concierge`.
* Digests written (OLD format, section headers): `20-Daily/Digests/2026/08/08/hive-maple-marshall.md`, `2026/12/02/hive-maple-marshall.md`, `2026/12/10/hive-maple-concierge.md`. All 145 citations resolve. Ledger: `/home/maple/vault-services/manager/git/digest.json`; last nightly pass stamp `.../manager/git/digest-last-run` = 2026-12-11.
  The operator authorised deleting these three files so they are regenerated in the new format (keep the transcripts). See "Deploy sequence": do it AFTER the new build runs, not before, or the 03:00 pass regenerates them in the old format.

## Findings (all unfixed unless marked)

1. **Failure reasons are lost.** `runNightly` (src/digest.mjs, `if (r.status === "failed") { out.failed++; continue; }`) drops `error` and `rejections`; `digest now` and the manager log print counts only; nothing persists. One of the first two digest runs failed on 2026-08-08 and could not be explained afterwards (a re-run succeeded). See "The logging branch".
2. **`role/medium-worker` cannot produce a digest** for 2026-08-08: twice `no accepted digest for part 1`, 1 call, 54-58 s, 0 rejections (the model's answer never became a digest the code accepted). Cause unknown until the logging branch shows what came back.
3. Model comparison on 2026-08-08 (one chunk, 126 blocks): `cheap-worker` (DeepSeek Flash) 56 items, 1501 words, 66 blocks cited, 33 s, best and cheapest; `conversational-agent` (Gemma 4) 18 items, 402 words, 7 s, got "Monday" wrong (2026-08-11; the Monday after Saturday 08-08 is 08-10) and has one "Decision" about 9mm versus .22LR/.380 not yet checked against the transcript. Operator decision: the digest stays on `role/cheap-worker` (cheap catch-up; later maybe a big model on the operator's desktop through the router; that is a job for the Operator Claude Code on the host).
4. **The Concierge on maple could not write its request file** ("file writes were not available to me"; it also could not read `status.md` or the request format). It replied in chat only, so `scripts/hive requests maple` showed nothing and the request was transcribed by hand. Cause not found (the mount `groups/concierge` -> `/workspace/agent` is writable). Needs investigation; without it a real owner cannot create agents by talking to the Concierge.
5. `scripts/hive inference-check` / `scripts/hive-inference-probe.mjs`: runs as the tenant, which cannot read a checkout in a private home; and it probes a published port that the router deliberately does not have (false alarm). Fix: run from a world-readable copy; probe through `docker exec` or the gateway.
6. Fixed and merged: sudo password cache false positive; boot-time DNS (+ drop-in directory); digest files and folders world-writable (`docker exec` starts with umask 0; `digest-now` now runs `umask 022`); `agent add` sets the digest settings an older tenant lacks; owner-agent default model is `role/conversational-agent`; the trial citation check reads `[[path#^id]]` links.
7. The test inventory needs an `extra-vars` local-repo override for each private repository (three so far). Consider a single `hive_source_local_dir` or a documented step in `docs/test-server.md`.

## Branches

* hive-infra `main`: all trial branches merged except `trial-convert` (the transcript converter). Merged branches still exist on GitHub; delete when the operator agrees.
* hive-vault-tools `main` = 2748da7 = tag v0.6.9 (typed lines + failure logging: classes timeout/connection/http/no-submission/rejected/error; retries for transient ones; `digest-failures.jsonl`; `digest failures`). Not yet applied anywhere.
* The spare's `~/hive-infra` is on `main`.

## Typed digest lines (merged into vault-tools main, not yet deployed)

Operator decision 2026-12-11 (from the Thunderdome tests: same answer quality, about 40% fewer search calls): a digest has **no section headers**; every item is one line that starts with its type:
`- PREFERENCE: David Markham-Jones views firearms as "toys" ... [[path#^id]] ^009`. Labels: SUMMARY, DECISION, ACTION, OPEN, PREFERENCE, FACT, CORRECTION, EVENT; another variant's titles become their own uppercase label.
Summary items are lines like the rest. An item is one line in the file, however long; never wrap it. Late arrivals append typed lines and continue the `^NNN` ids.

## The logging branch (BUILT and merged 2026-12-11, v0.6.9 = 2748da7; hive-infra branch digest-failures-visible has the pins and the display; was: build on top of `main` in hive-vault-tools, ship together with typed lines as v0.6.9)

Goal: when a digest fails, the cause is recorded and visible without re-running (and paying for) the day.
1. `digestDay` and `runNightly` return and keep a `failures` list: writer, day, error class, attempt count, first few rejection reasons. `digest now` prints it; the manager's log line carries it.
2. Error classes (set where the model call is made): `timeout`, `http` (status and a short body slice), `connection` (DNS, refused: the 502 we met), `no-submission` (the model never called `submit_digest`: probably medium-worker; record that it answered and how many characters, and whether a tool call was present), `bad-json`, `rejected` (validation errors from `validateDigest`, with the reasons).
3. Per-call metadata: role, ms, chunk number, attempt. **Never** the prompt or the transcript text. Any quoted words in messages are truncated.
4. A failure history in the manager's state folder (`digest-failures.jsonl`, one line per failed attempt: time, writer, day, class, attempt, short reason). Survives restarts; rotate at a small size.
5. Show it: `hive-trial digest` and `scripts/hive digest-now` print the recent failures; `playbooks/verify.yml` adds a PENDING (informational) line, "digests: N failure(s) in the last 24 h (class ...)".
6. Retries with backoff for transient classes (`timeout`, 5xx, `connection`) before giving up; none for `rejected` unless the code already retries (check first).
7. Tests with a fake model failing each way. Then: re-run medium-worker on 2026-08-08 and read why it fails.

## Deploy sequence for v0.6.9 (each host step needs the operator's go-ahead)

1. Finish and test the logging branch; merge to vault-tools `main`; tag `v0.6.9`; note the commit hash.
2. hive-infra: bump `hive_vault_tools_version` and `hive_vault_tools_commit` in `inventories/hive/group_vars/all.yml`; update `docs/release-log.md` if a release is logged; merge.
3. On the spare: pull hive-infra `main`; `git -C ~/hive-vault-dev fetch --tags origin` (token helper); `scripts/hive-trial plan`; then `scripts/hive-trial apply` (rebuilds the image, recreates maple's manager) and verify.
4. Delete the three old digest files and clear their ledger entries (`/home/maple/vault-services/manager/git/digest.json`; or delete the file), as maple, in `cd /` (find fails in the operator's home otherwise). Keep the transcripts. Then `scripts/hive-trial digest` (asks first), then check the format (no `##` headers, every line `- TYPE: ...`), the citation check, and file modes (0644/0755).
5. Compare `role/medium-worker` again on 2026-08-08 with the logging in place; record the cause of its failure.
6. Optional: the nightly pass runs after 03:00 local; check the manager log (`"digest":"done"`) the next day.

## Other things still to do (Claude)

* Update `docs/my-todo.md` Z1 to cover the test-server inventory and the extra-vars overrides (done 2026-12-11 in this commit); copy `docs/my-todo.md` to the Syncthing root on the live server when next there (`/home/nanotest/Hive/my-todo.md`; not reachable from the Windows PC).
* Investigate why the Concierge could not write files (finding 4); fix `inference-check` (finding 5).
* Slice 2 and later of `docs/agent-creation.md`: the Concierge asks pronouns, capacity, involvement, manner; a host-side `create_agent` shim; a way to chat with a second agent (a channel or a change to the chat command); channels offering; a cap on agents per tenant (suggest 5); a per-tenant digest hour option.
* Confirm Marshall's persona is stamped (`groups/marshall/CLAUDE.md`) the first time his container runs; note the result here.
* A cleanup stage for `hive-trial` that also removes a NanoClaw group and its folder (the reconciler never deletes): find how NanoClaw deletes a group (`ncl groups delete`?) before writing it; never touch the Concierge.
* Docs: demote the preseed/USB builder to "experimental" in `docs/blank-to-agent.md` (the operator has not answered yet); add to `docs/operator-todo.md` the roadmap note that model routing (for example a role pointing at the operator's desktop) is a job for the Operator Claude Code on the host.
* Merge `trial-convert` when the operator agrees.

## Status 2026-12-11 (after the logging build)
Done: vault-tools v0.6.9 tagged; hive-infra branch `digest-failures-visible` (pins, `scripts/hive digest-failures`, verify PENDING line, `hive-trial digest` prints reasons on failure). Not tested on a host: the verify python snippet (no python on the Windows checkout). Next: merge the branch (operator), deploy steps 3-4 above, then re-run `role/medium-worker` on 2026-08-08 and read why it fails (`scripts/hive digest-failures maple`).

# State at 2026-12-13 and the next work unit (written just before a compaction; read this first)

## What happened since the section above
* **Deployed and verified on the spare (`maple`):** vault-tools **v0.6.12** (`76eabf5`): typed digest lines, failure logging (`digest-failures.jsonl`, `digest failures`, `scripts/hive digest-failures`), model chains (`MANAGER_DIGEST_MODEL`, "a=>b"), a persistent circuit breaker (`digest-breaker.json`, 15 min cool-down; a failed pass waits 30 min), debounced transcript indexing (`QMD_TRANSCRIPTS=1`, files quiet 5 min are mirrored to `/cache/stable-transcripts` as a second qmd collection). hive-infra `main` = `2e5c429`, **no unmerged branches**, `scripts/hive verify` = PASS.
* **Maple's declaration** (`/etc/hive/tenants.d/maple.json`, root-owned, edited with python as root; not in the repo) now has `digest_model: "strata-local=>role/cheap-worker"`, `search_transcripts: true`, `embedding_remote: true`, plus the earlier `digest`, `digest_by_prefix`, `digest_when_paused`. `search_transcripts_visible` is NOT set (searchers do not see transcripts; the briefing validator still rejects citing raw transcripts: policy question, my-todo Y7b).
* **Strata (desktop `angel`, the Windows PC Claude Code runs on; tailnet `100.126.58.46`):** OpenAI-compatible on `127.0.0.1:8080`; `tailscale serve --https=443` fronts it at `https://angel.tail1527b2.ts.net`; model `qwen3.8-flash-next-gyro-gyro-s`; maple's router file `/home/maple/prefixrouter-user/routing.json` maps model `strata-local` to it (target without `/v1`; timeout 600 s; `.bak` beside it). OneCLI has the Strata bearer secret for host `angel.tail1527b2.ts.net` (David added it). Test run on 2026-08-08: 50 items, 354 s (cheap-worker: 56 items, 33 s), correct dates. **Not yet proven:** the chain using `strata-local` while Strata is up (Strata was down at the test; the fallback to cheap-worker worked and was recorded as http 502). Check: run `scripts/hive digest-now maple` against a day while Strata is up, or the small script used before (pipe `chain.mjs` into `docker exec -i -w /app manager node --input-type=module -`).
* **Embeddings now run on `angel`:** Ollama there (`embeddinggemma:300m`, 768 dims, RTX 4080 SUPER), `tailscale serve --https=8443` to `127.0.0.1:11434`. On the spare `~/.config/hive-install/extra-vars.yml` has `hive_embed_remote` (url `https://angel.tail1527b2.ts.net:8443`, model, address `100.126.58.46`; `.bak` beside it). The gateway accepted it (canary passed, breaker closed); warm: 1 text 336 ms, 48 texts 0.7-1.0 s. No CPU baseline was measured. **Tighten:** Ollama listens on `0.0.0.0:11434` (LAN-reachable); set `OLLAMA_HOST=127.0.0.1` and `OLLAMA_KEEP_ALIVE=24h` on `angel`.
* **Search speed:** a warm semantic query through the search service is 13-50 ms (the slow case was only the cold `qmd` CLI).
* **Verify fixes merged:** `MANAGER_DIGEST_MODEL` in the manager config filter; embeddings-through-router expectations (no regex back-reference); search container expected on `router_down` when `embedding_remote`.
* **Docs written:** `docs/tenant-to-agent.md` (the path today and a 7-item cut list), `docs/concierge-shims.md` (design, decisions recorded), my-todo sections Y (Lumen readiness), Y10, Y11.

## Live state of the spare to remember
* The **CLI chat is wired to Marshall** (wiring `3023d1ae-99ba-4e1a-8693-aa6f2f41cae7`); the **Concierge has no CLI wiring** (its old one, `f776cd63-1b65-4d27-8f29-8e1d5bd810c4`, was deleted). Undo: `ncl wirings create --channel-type cli --platform-id local --agent-group concierge`, then `ncl wirings delete 3023d1ae-...`. Chat command and the `ncl` invocation are in the "tenant-to-agent" doc and below.
* **Passwordless sudo is ON** on the spare until reboot (`sudo scripts/hive-testsudo off`).
* Scratch digest files may still be in maple's manager `/tmp` (`d0808.md`, `conv-0808.md`, `strata-0808.md`; root-owned; offered to delete, not answered).
* Branch hygiene: merged branches still exist on GitHub (list in my-todo Z4, plus `digest-model-chain`, `digest-breaker`, `search-stable-transcripts`, `search-transcripts-flag`, `fix-verify-digest-model`, `fix-verify-embed`, `doc-*`, `docs-search-deployed`, `lumen-readiness`, `trial-convert`).
* `ncl` as the tenant: `sudo -u maple env PATH=/opt/hive/node/current/bin:/usr/bin:/bin XDG_RUNTIME_DIR=/run/user/1001 HOME=/home/maple bash -c "cd /home/maple/nanoclaw && corepack pnpm exec tsx src/cli/client.ts <resource> <verb> ..."` (run `cd /` first). Docker as the tenant: `sudo -u maple env XDG_RUNTIME_DIR=/run/user/1001 DOCKER_HOST=unix:///run/user/1001/docker.sock docker ...`. Apply from the spare needs `HIVE_YES=1` to skip the prompt, and only after the operator's go-ahead for that apply.

## The next work unit: Concierge shims, step 1 (`tenant_status`, `agent_list`)

Design and decisions: `docs/concierge-shims.md` (read it fully). Settled by the operator 2026-12-13: typed `request_operator` for tier 3; cap 5 agents per tenant; an owner may pick `role/conversational-agent`, `role/medium-worker`, `role/cheap-worker`; approval cards in the CLI chat for now (revisit); **the Concierge can never delete anything: archive only, no shim removes data.** Principle: no shim means no capability; shims may run sequences, hardcode arguments, validate and refuse.

**Do these first (nothing built yet; no host change without the operator's go-ahead):**
1. Read `.claude/skills/hive-add-shim/SKILL.md` (the procedure and the adherence test) and the fork's `docs/shims.md` (branch `hive` of `dm-j/hive-nanoclaw`; it is NOT in the spare's `~/hive-nanoclaw-dev` working tree as checked out, fetch the `hive` branch with the read-only token helper).
2. Study the one existing example: `roles/hive_nanoclaw/files/system-shims/pool/backup/now_host` and `docs/backups.md` ("A backup on demand"): how it is pooled, how the ceiling (`nanoclaw_shims: {ceiling: [...]}`) and the grant (`shims: [...]` on an agent) are declared and reconciled. Current facts on maple: `ncl shims list` = `backup/now` active on the Concierge; the pool and ceiling are both `backup/now`; Concierge config is `cli_scope: disabled`, no mcp servers, mounts or packages, model `role/medium-worker`.
3. **Answer before building tier 2:** how a shim raises an approval card (`ncl approvals`, the `[approval]` marker on some commands) and where it appears when the CLI is the only channel; how a host-side shim script reaches the tenant's `ncl` (socket, user) and what it may read.
4. Then build **tier 0 only** (`tenant_status`, `agent_list`): the shim scripts, their `--help` schemas, the pool entry, ceiling and grant declared in Ansible, unit tests for the scripts, and the adherence test with the Concierge's real model. Branch off hive-infra `main` (and the fork if the script lives there); never commit to a main line without the operator's go-ahead; deploy to the spare only with a go-ahead for that apply.
5. Open design point to settle before `agent_create` (step 2 of the design): where the truth lives for a shim-made agent (live `ncl` plus a tenant-owned manifest in the vault `agents/`; the reconciler only adds). And check `transcript_all_groups` covers new agents with no apply.

## Other open items (not part of that unit)
Y1 to Y4 decisions for the Lumen tenant (where Lumen lives, import of the curated vault, persona, channels) in `docs/my-todo.md` section Y; the history catch-up for Lumen (count the days, convert all old day files with `scripts/hive-trial-convert.mjs`, run, check; Strata is free but about 6 minutes a day); the medium-worker digest failure (re-run on 2026-08-08, read `scripts/hive digest-failures maple`); Concierge on maple could not write its request file (superseded by `request_operator`); `inference-check` false ECONNREFUSED; `hive-trial reset` untested end to end; Docker DNS pin takes effect at the next Docker start; `docs/blank-to-agent.md` "experimental" wording (awaiting yes/no); maple's backup password (`scripts/hive backup-key maple`).

## Working notes that cost time today (so they are not rediscovered)
* On this Windows checkout: normalise CRLF before patching (`sed -i 's/\r$//'`); put patch scripts in files in the scratchpad (apostrophes break `node -e`). **JS `String.replace` with a string replacement treats `$'` and `$&` specially: always use a function replacement** (`.replace(a, () => b)`); one commit this session mangled a file that way and was repaired with a follow-up commit.
* Never run a long ssh heredoc containing nested quotes; write a script file and pipe it (`cat f | ssh hive 'sudo -u maple ... docker exec -i ... node --input-type=module -'`). The manager container's rootfs is read-only; `/tmp` there is writable.
* The Windows full vault-tools suite has 28 pre-existing failures (path handling); the digest and search-service tests pass. There is no Python on this checkout.
* Tailscale Serve on `angel` runs as the Tailscale service and could not reach `100.126.58.46:8080` while `127.0.0.1:8080` worked: point `serve` at loopback.

## Step 1 of the Concierge shims, built 2026-12-13 (branch `concierge-shims-step1`, not merged, not deployed)
* Shims `tenant/status` (`tenant_status`) and `agent/list` (`agent_list`), node scripts under `roles/hive_nanoclaw/files/system-shims/pool/`. They run as the tenant, talk to the tenant's own `data/ncl.sock` with a closed list of read verbs (`status`, `groups list`, `groups config get`, `wirings list`, `messaging-groups list`) and nothing else. Socket path derives from `NANOCLAW_SHIM_STATE_DIR` (override `HIVE_NCL_SOCKET`). Declared in `hive_system_shims`, the `hive` host_vars ceiling and grant, and `scripts/hive-tenant.mjs`. Concierge instructions got a "Looking at the setup" section. Tests: `tests/concierge-read-shims.test.mjs` (6 pass). Adherence (`tests/shim-adherence/spec.concierge-readonly.json`, real `role/medium-worker`, 3 runs): 20 of 21 cases perfect; the one miss called `tenant_status` on "add a Telegram chat" (read-only, harmless).
* **Finding for tier 2:** a socket caller is the host and is never held for approval; cards (`requestApproval`) are raised in-process and need a session. So `agent_create` needs a small fork change: a shim whose `--help` declares an approval step, so `shim_exec` raises the card (arguments shown in full) and re-runs the shim on approval. Build that before step 2.
* Not deployed. To deploy on maple: add the two ids to `nanoclaw_shims.ceiling` in `/etc/hive/tenants.d/maple.json` and the Concierge's `shims`, apply (needs the operator's go-ahead), then `ncl shims list`.
