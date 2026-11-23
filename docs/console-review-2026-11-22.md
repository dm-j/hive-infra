# hive-console review, 2026-11-22 (self-review, NOT independent)

Reviewer: Claude, in the same project as the code's author side; the operator has no budget for an independent review. This is a
checklist-driven read of v0.1.3 (`e2ef9f5`) plus two live checks. It does not replace an independent review and says so wherever it matters.
No host change was made (one throwaway probe container, removed on exit). Tests: 23 pass.

## The question that mattered: can an agent container reach the console?
No. Checked three ways.
* Config: tenant Docker runs `rootlesskit --net=slirp4netns --disable-host-loopback`, so a container cannot reach the host's `127.0.0.1`. The
  console binds `127.0.0.1:8480` only (and `validateConfig` refuses a non-loopback bind without an explicit flag). `agents_net` is `internal`.
* Probe: a throwaway container on `agents_net` tried `127.0.0.1`, `10.0.2.2`, the network gateway `172.22.0.1`, the host LAN address, the
  tailscale address and `host.docker.internal`, all on port 8480: `ECONNREFUSED` or `ENETUNREACH` every time.
* Files: `~/console` is `0700`, its files `0600`; no group has `additionalMounts`, and no `~/.config/nanoclaw/mount-allowlist.json` exists,
  so NanoClaw refuses extra mounts altogether today.
Caveat (unchanged, by design of unix): everything runs as one uid, so only mounts and the network separate an agent from the console. A
container escape defeats all of it.

## What the code does right (read, not just trusted)
scrypt passwords (N=2^15) with constant-time compare and a dummy hash for malformed records; both factors always evaluated; TOTP with a +-1
window, every step tested, replay refused (`lastTotpStep` persisted, edit needs a step newer than login); one global login throttle
(doubling delay after 5 failures, up to 1 h); server-side sessions with hashed ids, 15 min idle and 8 h absolute limits, cap of 20; random
CSRF token (constant-time check), `Origin` must equal `Host` on every non-GET, `application/json` only, `SameSite=Strict`, `__Host-` cookie;
`Host` allowlist (DNS rebinding); strict CSP (`default-src 'none'`), no inline script, DOM built with `textContent` only; request bodies
capped at 16 KB; NanoClaw reached only through an allowlist of commands whose arguments are validated and never include `env`; every
change endpoint sits behind the edit-mode gate, enforced on the server for all non-GET paths; audit log is append-only and hash-chained.

## Findings
| # | Finding | Severity | Action |
|---|---|---|---|
| 1 | The login throttle is global, so anything that can reach loopback (any local process or user) can keep the owner locked out for up to an hour by failing logins. | low | accept; note in the page's help |
| 2 | The audit chain is not anchored anywhere else; anything running as the tenant's uid can rewrite the whole file consistently. Containers cannot (not mounted). | low | later: copy the head hash to a second place (for example the host journal) at each event |
| 3 | The `Host` allowlist is `127.0.0.1:8480` and `localhost:8480`; reaching the page through a tunnel or proxy on another port needs the same host:port or a config change. | info | document in procedures if a tunnel is used |
| 4 | `sessions.stepUp` and `stepUpFresh` are unused since edit mode replaced step-up. | info | FIXED in hive-console-dev 5637837 (unreleased; ships with the next console tag) |
| 5 | No mount-allowlist file is provisioned. Safe today (no extra mounts). When feeds or workspace mounts arrive, the allowlist must be provisioned by hive-infra, must not cover `~/console` or `~/nanoclaw/data`, and `verify` must assert its mode and roots. The fork's blocked-pattern list names `.config/nanoclaw` but not `console`. | medium (future) | build requirement below **DECLARED 2026-11-23, not applied:** role `hive_nanoclaw` writes it (empty `allowedRoots`; blocks `console`, `nanoclaw`, templates, shims, gateway, vault services, `.local`, `.config`, `.hive`), `verify` asserts directory, file mode and content hash. |

No high-severity finding in what exists.

## Requirements for the features not yet built (so they are reviewed against something)
Approvals, includes, persona editor, promote and the exchange handler will read agent-written files. They must:
1. Use one shared containment helper: resolve with `realpath`, require the result to be inside the allowed root, refuse otherwise (the symlink
   rule in `docs/portable-agents.md`).
2. Open with `O_NOFOLLOW` where possible, accept regular files only (no devices, FIFOs, directories), cap the size before reading (8 KB for the
   self-direction file), and read once (compose from the approved copy, never from the live file).
3. Write approved copies and history by temp file plus rename into `~/console/approvals/`, mode `0600`.
4. Treat every string from an agent file as untrusted when rendering: `textContent` only, and diffs rendered as text.
5. Put approval, scope change, auto-accept and promote behind edit mode (the gate already does this for any POST) and audit each one with hashes,
   never content.
6. The systemd sandbox gives the console read-only access to the home; reading `agents/` and writing approvals will need explicit, narrow
   `ReadOnlyPaths`/`ReadWritePaths` entries, reviewed when added.
7. The mount allowlist (finding 5) is provisioned and verified before any agent-visible mount is added.

## Not done
No fuzzing, no dependency audit (there are no dependencies), no test of the real browser flow, no review of the NanoClaw side of `ncl`.
An independent review remains advisable before friends or family are given a tenant; until then the tenant is the operator's own.
