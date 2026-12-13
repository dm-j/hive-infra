# NanoClaw on Hive: how changes get from the fork to a running agent

**Read this before changing the fork, adding a channel, merging upstream, or touching how NanoClaw is deployed.** Everything
here was learned by doing it once; the three skills in `.claude/skills/` (`hive-release`, `hive-add-channel`,
`hive-sync-upstream`) carry the same rules as numbered steps with gates. If you are about to reinvent any of it, stop and use them.

## The shape

```
upstream nanocoai/nanoclaw ──merge (tag)──▶  hive-nanoclaw-dev  (branch `hive`, remote dm-j/hive-nanoclaw)
                                               │  tests, typecheck, tag hive-vX.Y.Z   ← hive-release
                                               ▼
hive-infra  inventories/hive/group_vars/all.yml:  hive_recipes.<recipe>.nanoclaw.version + .commit  (tag AND hash; see docs/recipes.md)
                                               │  scripts/hive dryrun → apply → verify
                                               ▼
root-owned source /opt/hive/nanoclaw/<c12>/repo ─▶ tenant checkout ~/nanoclaw (detached at the pin, build in place)
prefab agent image, built once by hive-host ─▶ /opt/hive/images/hive-nanoclaw-agent-<c12>.tar ─▶ loaded by each tenant
```

* **One pinned build for every tenant.** Pin by release tag AND commit hash; the apply fails if the tag moves.
* **Nothing is applied inside a tenant by hand.** The tenant's `~/nanoclaw` checkout is detached at the pin; a checkout with
  modified tracked files is refused, never reset. Data (`data/`, `groups/`, `.env`) is git-ignored and survives.
* **Tenants do not build agent images.** `hive-host` builds one image per commit, saves a root-owned tarball with a checksum;
  tenants load it. `verify` asserts the tenant's image id equals the prefab one.
* **Dormant until declared.** Anything optional (a channel, templates, debug capture) is declared per deployment in host_vars
  and asserted by `scripts/hive verify`. Undeclared-but-present is a verify failure.
* **Secrets never enter the repos.** Channel and provider secrets are OneCLI secrets, not `.env` entries (the `.env` holds connection
  settings and dummy placeholders; see `docs/channels.md`); personal
  content (personas) is in `~/hive-private/` and only its path is declared.
* **No host change without the operator's go-ahead**: apply, anything that restarts a service, anything outward-facing.

## Repos and where things live

| What | Where |
|---|---|
| Fork (NanoClaw + Hive modules), branch `hive` | `~/hive-nanoclaw-dev` (remote `dm-j/hive-nanoclaw`), upstream remote `upstream` |
| What the fork changes upstream | `hive-nanoclaw-dev/docs/hive-footprint.md` (15 modified files; **keep current**) |
| Infra: pins, roles, verify | `~/hive-infra` (`roles/hive_nanoclaw`, `playbooks/verify.yml`, `scripts/hive`) |
| Vault tooling (Seeker, manager, briefer) | `~/hive-vault-dev`, pinned by the recipe's `vault_tools.version/commit` |
| Personal agent content (personas) | `~/hive-private/nanoclaw-templates/<name>/` (private; not in git) |
| Channel registry (SHA, package, hosts, token keys) | `docs/channels.md` in this repo |
| Design notes | `docs/container-broker.md` (future: the tenant no longer holds a Docker socket) |

## The three procedures

1. **Any change to the fork reaches a tenant through `hive-release`.** Tests (host, container, both typechecks), commit, annotated
   tag `hive-vX.Y.Z`, push, bump the two pin variables, lint, dry run, **ask**, apply, `verify` = PASS, restart the affected
   groups, smoke-test through a live agent, commit the pin. Rollback is re-pinning the previous tag and commit.
2. **A channel is added to the fork once, deliberately, from a recorded upstream SHA (`hive-add-channel`).** Never from the tip of
   the `channels` branch at install time. The adapter's diff is reviewed as third-party code that has network access and the
   bot token. It is dormant without credentials, declared per deployment, asserted by verify.
3. **Upstream is merged on a scratch branch (`hive-sync-upstream`)**, preferably a release tag, conflicts resolved by the
   footprint file, channels re-copied at a matching SHA, everything tested, then released through procedure 1.

## Known traps (each cost time once)

* **Ansible**: an apostrophe in a comment inside a `shell: |` block breaks argument splitting ("failed at splitting arguments");
  `args:` is not valid on a `block:`; the `copy` module cannot write into an unprivileged account's home with pipelining (use
  `shell`, or a root task with `owner:`); a role's `defaults/` are NOT visible to `playbooks/verify.yml` (shared names go in
  `group_vars/all.yml`); `ansible-lint` line limit is 160; `docker image inspect` of a missing image prints nothing, test for a
  real `sha256:` id.
* **git**: a tenant reading the root-owned pinned source hits "dubious ownership"; the role adds `safe.directory` entries to the
  tenant's global git config (environment variables are not honoured by `ls-remote`).
* **Rootless Docker**: the container user must be the namespace root (`NANOCLAW_CONTAINER_USER=0:0`, set in the unit); the
  tenant's other uids land in its subuid range and cannot reach its own mounts.
* **Agent networking**: agents get `HTTP_PROXY` to the gateway for everything, so the router host must be in `NO_PROXY` (the
  Pi host provider sets it). The forwarder's alias for the router must differ from the name the forwarder itself resolves
  (`inference` vs `prefixrouter`), or it forwards to itself.
* **Upgrade tripwire**: NanoClaw refuses to start unless an upgrade marker matches the code; the role stamps it after a build
  (`scripts/upgrade-state.ts set`). Do not clear it by hand.
* **After any code change, restart the agent groups** (`ncl groups restart --id <id>`): running containers keep the old
  environment and source.
* **Pi has no shell**: it gets the composed `CLAUDE.md` (persona first) from the provider, and `ncl` as a tool. Anything an
  instruction tells an agent to do with a shell does not exist for Pi.
* **Test tooling** (not on PATH): node at `/opt/hive/node/current/bin`, pnpm installed from npm at the fork's `packageManager` version (see the next trap), bun
  for container tests installed from npm at the `BUN_VERSION` in `container/Dockerfile`. A host-shim test needs `node` on PATH.
* **Do not run the host tests with the corepack pnpm shim.** Some tests make a temporary project whose `node_modules` is a symlink to the fork's real
  `node_modules` and run `pnpm exec` there. That project has no `packageManager` field, so corepack picks the newest pnpm (12.x, not the fork's 10.x),
  and pnpm 12 prunes the shared `node_modules`: `.bin` is emptied about 12 s into the run and every later test that needs `tsx` or `tsc` fails
  (about 20 spurious failures, found 2026-11-22). Install the pinned version instead (`npm install pnpm@10.34.9` in a scratch directory, put its
  `node_modules/.bin` first on PATH). If a run did empty it: `CI=true pnpm install --frozen-lockfile --offline`.
* **The host suite is green here with three settings** (found 2026-11-22: 5364 pass, 0 fail): the pinned pnpm above; `umask 022` (this host's default is 0002, and
  `src/group-skills.test.ts` expects a skill file to be mode 644); and `--testTimeout=60000` (`scripts/update/transaction.e2e.test.ts`, `scripts/update/service.test.ts`
  and `setup/gateways/selection.test.ts` take more than vitest's 5 s default on this host and pass alone). Run it as
  `(umask 022; nice -n 10 node node_modules/vitest/vitest.mjs run --testTimeout=60000)`. Any failure under these settings is a real failure.
* **Do not run other heavy test suites while the fork suite runs** (found 2026-11-26): `setup/lib/restart-readiness.test.ts` failed once when the vault, console and
  router suites ran alongside it, and passed three times alone and in the next full run. A single failure in a timing-sensitive file under load is rerun alone
  first, then the whole suite on an idle machine; a failure that survives that is real.
* **Old versions accumulate** in `/opt/hive/nanoclaw/<c12>` and `/opt/hive/images/`; they are also the rollback. Prune
  deliberately, never the pinned one or the previous.

## Handy commands (nanotest)

```sh
# as the operator, in ~/hive-infra
scripts/hive lint | dryrun --tags nanoclaw | apply --tags nanoclaw | verify        # apply asks: `yes apply | scripts/hive apply ...`
# as the tenant (sudo -u nanotest bash -c '...'), in ~/nanoclaw, with node on PATH
export PATH=/opt/hive/node/current/bin:$PATH
N="corepack pnpm exec tsx src/cli/client.ts"                                      # the ncl client
$N groups list ; $N groups restart --id <group-id> ; $N projected show --group <id>
NANOCLAW_CHAT_TIMEOUT_MS=240000 corepack pnpm run chat "message"                  # talk to whichever agent the CLI wiring points at
# logs
sudo -u nanotest env XDG_RUNTIME_DIR=/run/user/1001 journalctl --user -u nanoclaw.service -n 50 --no-pager
# the tenant's Docker (read-only checks only)
sudo -u nanotest env XDG_RUNTIME_DIR=/run/user/1001 DOCKER_HOST=unix:///run/user/1001/docker.sock docker ps
```

The CLI channel is one fixed endpoint (`cli/local`): it reaches whichever single agent group is wired to it.

## Evidence

Each release appends a line to `docs/release-log.md` (date, fork tag and hash, what changed, verify result, smoke-test result).
It is the audit trail; do not rewrite old lines.
