# The maple trial and the Hive work: where everything stands (rewritten 2026-12-13, end of day; read this first)

Claude's notes, so work survives a loss of context. The operator's own list is `docs/my-todo.md` (section Z). Design docs: `docs/concierge-shims.md`, `docs/web-page.md`, `docs/recipes.md`, `docs/tenant-to-agent.md`, `docs/artifact-composition.md`.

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
  `scripts/hive-trial-convert.mjs` (merged) turned the operator's old day files into that layout through the vault tools' own parser and producer.
* Windows PC quirks: CRLF working copies (normalise before patching), no Ansible, no Python; use a patch script file in the scratchpad rather than long `node -e` strings.

## What is live on maple (the spare's only tenant)
* NanoClaw `hive-v0.1.12` (`2d92376`), agent image `hive-nanoclaw-agent:2d92376947c8`; vault-tools **v0.6.12** (`76eabf5eb604`): typed digests, failure log, model chains (`digest_model: strata-local=>role/cheap-worker`), persistent breaker, debounced transcript indexing (`search_transcripts: true`, not visible to searchers), embeddings through `angel`'s Ollama (`embedding_remote: true`). Strata on `angel` is fronted by `tailscale serve` and reached through OneCLI + PrefixRouter (`strata-local`).
* The **browser page** (`hive-web`) is installed and running on 127.0.0.1:8480, published at `https://hive.tail1527b2.ts.net:8480`, with the fixed command names (applied 2026-12-13). Set/cycle the password with `scripts/hive web-password maple`. The restic local-backup unit now publishes `last-success` for the tenant (takes effect at the next backup run, 04:20).
* maple's Concierge has only the `backup/now` shim. The CLI chat is wired to **Marshall** (wiring `3023d1ae-99ba-4e1a-8693-aa6f2f41cae7`); the Concierge has no CLI wiring (old one `f776cd63-...` deleted).
* Passwordless sudo is ON on the spare until reboot.

## What is merged to `main` but NOT yet on maple
`main` = `0329255` plus this notes branch (`handoff-2026-12-13b`). The spare's `~/hive-infra` is at `0329255`. No other unmerged branches.
* **fix-ncl-names:** the page and the shims send the real wire names (`groups-list`, `wirings-list`, `messaging-groups-list`, `groups-config-get`, `shims-list`; resource-verb, hyphenated, NOT spaced). The stand-in hosts in the tests now refuse spaced names.
* **Concierge shims step 1:** `tenant/status`, `agent/list` (read-only; `roles/hive_nanoclaw/files/system-shims/pool/`), declared in `hive_system_shims`, `hive-tenant.mjs` defaults and the `hive` host_vars, instructions section added; adherence 20 of 21 with the real `role/medium-worker` (`tests/shim-adherence/spec.concierge-readonly.json`). Not on maple: its declaration's ceiling is still `backup/now` only.
* **Recipes and the manifest:** pins live in `hive_recipes.hive-base` (rev 1) in `group_vars`; `hive_nanoclaw_*`/`hive_vault_tools_*` derive from the default recipe. `roles/hive_manifest` writes `/var/lib/hive-manifest/<tenant>.json` each apply; verify checks it; `scripts/hive manifest <t> [--live]`; `scripts/hive tenant show|history|set|unset|rollback` (`scripts/hive-decl.mjs`, archive in `/etc/hive/tenants.d/.archive/<t>/`, frozen identities, recipe must exist, applies nothing).
* **web-password** prints the addresses (loopback, ssh tunnel, tailnet, LAN "not offered"); `--urls` prints only those. The "installed?" check runs as root.
* **Dry run** now previews each tenant's NanoClaw tasks (getent for every account).
* **verify** knows the page (probe in bash; accepts tailscale's own listener on the tailnet address, refuses a wildcard listener).
* **The apply of all this on maple was done 2026-12-13** (7 changed, 0 failed; page code fixed, manifest at `/var/lib/hive-manifest/maple.json`); verify first failed only because `hive_manifest_dir` was undefined in the verify play (fixed: it is now in `group_vars`), then `VERIFY: PASS`, page line "code matches, login required".

## Decisions made (operator)
Concierge shims: typed `request_operator`; cap 5 agents per tenant; owners may pick `role/conversational-agent`, `role/medium-worker`, `role/cheap-worker`; approval cards in the CLI/page for now (revisit); **the Concierge never deletes: archive only**. Web page: **Node**, one static page, loopback only, tailnet is the way in, no LAN. Declaration is the manifest (set/archive/rollback); several agent images on the host are fine; image GC about 20 tarballs, drop the 5 least recently used, loaded copies pruned per tenant (`docs/recipes.md`). The final install is to be a clean wipe-and-reinstall (Y12).

## The next work, in order (nothing is built unless stated)
1. **Operator go-aheads pending:** `scripts/hive web-password maple` (if not done); deploy the two shims (`scripts/hive tenant set maple deployment.nanoclaw_shims '{"ceiling":["agent/list","backup/now","tenant/status"]}'` and the Concierge's `shims` by setting the whole `deployment.agents` list (the path tool does not index into lists), then apply); optionally a backup now.
2. **Step 3, per-tenant recipe pins.** About 40 places in 6 roles use the global pins: `hive_nanoclaw/tasks/{src,image,tenant}.yml` and `templates/nanoclaw.service.j2`, `hive_vault_host/tasks/{main,src}.yml`, `hive_vault_services/tasks/tenant.yml`, `hive_embed_worker/tasks/active.yml` (the shared worker stays on the default recipe), `playbooks/verify.yml`. Plan: a fact per tenant from `hive_recipes[dep.recipe | default(hive_recipe_default)]`; host-level source and image builds loop over the distinct recipes in use; two commits, each followed by a dry run that must show no change for maple while there is only one recipe.
3. **The shim approval step (fork, branch off `hive`)**, then Concierge shims steps 2 to 5; finding: a socket caller is the host and is never held for approval; cards are raised in-process (`requestApproval` needs a session), so `shim_exec` must raise the card (arguments shown in full) and re-run the shim on approval.
4. Web page part 3 (cards, secret box, and a "how to fix this" steps list under every Needs-attention item, the operator's request 2026-12-13; OneCLI's local API is open on loopback and returns agent tokens: do not print `/api/agents`).
5. Image GC; the fresh-machine rehearsal (Y12); the Lumen tenant (Y1 to Y4); refresh `docs/status.md`.
6. Proofs owed: digest chain using `strata-local` while Strata is up; `role/medium-worker` failure cause.

## Findings worth remembering
* The `ncl` wire format: `{id, command: "groups-list", args}` over `data/ncl.sock` (0600, the tenant's); the caller is the host (no approvals, full power), so any process that can use it must send only a closed list of read verbs (the page and the shims do).
* `ansible_facts.getent_passwd` is replaced by every `getent` call; ask for the whole database before using it.
* The restic local status file is root-only (`/var/lib/hive-restic/<t>/status.env`); the tenant-readable copy is `/var/lib/hive-restic-request/<t>/last-success` (published by `hive-restic-run`, rename-in-place).
* Sizes: agent image 1.0 GB tarball, 3.7 GB loaded per tenant; vault image 0.2 GB tarball, 1.0 GB loaded per tenant.
* `/home/<tenant>` is mode 700: any check run as the operator on files inside it must go through root.

## Working notes that cost time today (so they are not rediscovered)
* On this Windows checkout: normalise CRLF before patching (`sed -i 's/\r$//'`); put patch scripts in files in the scratchpad (apostrophes break `node -e`). **JS `String.replace` with a string replacement treats `$'` and `$&` specially: always use a function replacement** (`.replace(a, () => b)`); one commit this session mangled a file that way and was repaired with a follow-up commit.
* Never run a long ssh heredoc containing nested quotes; write a script file and pipe it (`cat f | ssh hive 'sudo -u maple ... docker exec -i ... node --input-type=module -'`). The manager container's rootfs is read-only; `/tmp` there is writable.
* The Windows full vault-tools suite has 28 pre-existing failures (path handling); the digest and search-service tests pass. There is no Python on this checkout.
* Tailscale Serve on `angel` runs as the Tailscale service and could not reach `100.126.58.46:8080` while `127.0.0.1:8080` worked: point `serve` at loopback.
