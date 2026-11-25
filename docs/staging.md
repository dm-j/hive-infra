# Staging tenant (`nanostage`)

Status: **declared and dry-run clean (2026-11-24); not applied.** Decisions: `docs/decisions.md` (staging tenant and blue-green; concierge).

## What it is

A second tenant on the same host, `nanostage` (`staging_of: nanotest`), where candidate releases, agent declarations and the **concierge**
are tried before they touch the live tenant. It exists so the concierge can be exercised for real without disturbing Lumen, and so
nightly updates have somewhere to be tested first.

| | nanotest (live) | nanostage (staging) |
|---|---|---|
| Linux account, rootless Docker | yes | yes (uid 1002, own subordinate ids) |
| Inference stack (OneCLI + PrefixRouter) | ports 10254/10255/8787 | its own: 10256/10257/8788, **its own provider key and spend limit** |
| NanoClaw (same pinned build) | yes | yes |
| Agents | Lumen | the concierge (`hive/concierge`, `cli_scope: disabled`), CLI channel |
| Syncthing, vault, memory services | yes | **none**: it cannot see or change real memory |
| Real chat channels | none yet | never: CLI only |

Promotion means applying the same declaration to the live tenant, with approval. **State is never copied** in either direction.

## First apply (done 2026-11-25: applied, provider key added by the operator, verify PASS, concierge conversation tried)

Kept for re-running and as the pattern for any new tenant.


1. **Claude:** `scripts/hive dryrun` (must show failures 0), then on your yes `yes apply | scripts/hive apply`. It creates the account, its
   rootless Docker, the inference stack (the first start pulls images; a stalled pull can exceed the unit's timeout, in which case re-run the
   apply), the loopback rules for its ports, and NanoClaw. A full apply also includes the pending items in the dry run; read them first.
2. **You** (secrets; the phone cannot easily tunnel, use a computer):
   1. `ssh -L 10256:127.0.0.1:10256 <host>` and open http://127.0.0.1:10256 (the staging OneCLI dashboard, not the live one on 10254).
   2. Overview page: copy the **personal API key**.
   3. In the same SSH session: `cd ~/hive-infra && scripts/hive prefixrouter-proxy nanostage`, paste the key at the hidden prompt.
   4. In the dashboard, add the provider key for the cheap and conversational roles, **with a spend limit at the provider** (this tenant is for
      testing: a small cap).
3. **Claude:** `scripts/hive verify` (`VERIFY: PASS`), then `scripts/hive setup-status nanostage`. The reconcile creates the concierge group on
   the first apply once NanoClaw's CLI socket is up; verify asserts it exists with `cli_scope: disabled` and the declared wiring.
4. **Try it:** as the account, `cd ~/nanoclaw && PATH=/opt/hive/node/current/bin:$PATH corepack pnpm run chat "hello"`. Or declare a `chat`
   SSH key for `nanostage` in `host_vars` and `ssh nanostage@<host>` (the restricted terminal chat).
5. **Publish status** so the concierge knows the state: `scripts/hive setup-status nanostage --publish`. Read what it writes with
   `scripts/hive requests nanostage`.

## Checks to make after the first apply (not yet seen on a real run)

* The group the reconcile creates from the template: its folder is derived from the name (`concierge`); its provider and model default to the
  install's; confirm `ncl groups config get` shows what you expect.
* The concierge reads `additional_context/status.md` (the `--publish` step) and `instructions.md` (the template).
* Verify's per-deployment assertions all pass for a tenant with no Syncthing and no vault. If one assumes them, the fix goes in the role,
  not in the tenant.

## Removing it

The playbooks never delete users. By hand, as the proof run `nanotest2` was removed (`docs/setup-walkthrough.md`, 8b): stop its user
services, `loginctl disable-linger`, `loginctl terminate-user`, `userdel -r`, then delete its inventory entries (deployment and stack) and its
hash in `~/hive-private/hive.yml`. Do not reuse its subordinate id range.
