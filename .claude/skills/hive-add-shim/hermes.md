# Shims for a Hermes tenant

A shim is one script that becomes one strongly typed tool. The agent sees its name, description and arguments all the time, so it does not
have to remember that it exists (`tools.tool_search.enabled: off` keeps Hermes from hiding tools behind a search step).

## How it differs from NanoClaw

|                 | NanoClaw (`nanoclaw.md`, `hive-nanoclaw-dev/docs/shims.md`) | Hermes (this page) |
|---|---|---|
| Where it runs   | on the host, as the tenant              | **inside the Hermes container** |
| Offered by      | NanoClaw's host and container runner    | `shim-mcp` (`roles/hive_hermes/files/`), one MCP server per server folder |
| Granted by      | ceiling + `ncl shims` grant             | `hermes_shims:` in the tenant's declaration |
| Settings        | `_config.json` beside it, or grant `env` | `mcp_servers.<server>.env.*`, set by `roles/hive_hermes/tasks/tenant.yml` |
| Owner approval  | yes                                     | not built: a shim that asks for it is **not offered** |

A Hermes shim can reach only what the container can: the vault at `/vault` (read-only, except the live and thread folders), the Seeker's
socket at `/run/seeker/seeker.sock`, and the vault tools at `/opt/hive/vault-tools`. It gets only the settings named for its server, not the
container's whole environment. A tool that must run on the host cannot be a Hermes shim yet (that needs a host service, not built).

## Layout

```
roles/hive_nanoclaw/files/system-shims/pool/
  vault/                  <- server (an MCP server)
    ask_host              <- tool `ask`
    read_wiki_path_host   <- tool `read_wiki_path`
```

Only `<name>_host` files are tools. **Hermes gets the `_host` file and nothing else**: a shim for Hermes must be self-contained (no helper
files beside it). Shims from the private source (`hive_nanoclaw_shims_src`) are not copied to Hermes yet. This repo may be public: no
personal data, host names or secrets in a shim.

## The contract

1. `--help` prints JSON and exits 0:
   `{"description": "Use when ...", "inputSchema": {"type": "object", "properties": {...}, "required": [...]}, "timeoutMs": 60000}`.
   The description answers one question, "do I need this now?", in under 300 characters. How-to belongs in the parameter descriptions.
2. A call passes the arguments object as one JSON argument, and the same on stdin.
3. The result goes to stdout. A failure exits non-zero with a plain sentence on stderr saying what to do.
4. Check every argument; never build a shell command from one.

Smallest example (`pool/demo/echo_host`):

```js
#!/usr/bin/env node
"use strict";
if (process.argv[2] === "--help") {
  console.log(JSON.stringify({ description: "Use when asked to echo a word back.", inputSchema: { type: "object", properties: { word: { type: "string", description: "The word." } }, required: ["word"] } }));
} else {
  const { word } = JSON.parse(process.argv[2]);
  if (typeof word !== "string" || word.length > 100) { console.error("word is text, at most 100 characters"); process.exit(1); }
  console.log(word);
}
```

## Adding one

1. Write `pool/<server>/<name>_host`; `git update-index --chmod=+x <file>`.
2. `node scripts/hive-shim-check.mjs <file>` must say `ok`. Add a test in `tests/` (good input, bad input, hostile input).
3. Add `<server>/<name>` to `hive_system_shims` and to `hive_hermes_container_shims` (`inventories/hive/group_vars/all.yml`).
4. Only if it needs a new setting: add a `mcp_servers.{{ server }}.env.NAME=value` line in `roles/hive_hermes/tasks/tenant.yml`.
5. Grant it: add the id to `hermes_shims` in the tenant's declaration (`/etc/hive/tenants.d/<tenant>.json`).
6. `scripts/hive dryrun`, then, with the operator's yes, `scripts/hive apply` and `scripts/hive verify`.
7. Check it: `docker exec hermes /opt/hermes/.venv/bin/hermes mcp test <server>` (as the tenant) lists the tool. Then, in a new
   conversation (`/new`), ask for something that should make the agent use it.

To take one away, remove it from `hermes_shims` and apply. Whether the agent reaches for a tool at the right moments is measured by
`tests/shim-adherence/` (written for NanoClaw's prompt; not yet run against Hermes).

## Giving the same tool to a NanoClaw agent

Add the id to the tenant's `nanoclaw_shims.ceiling` and to the agent's `shims`. Settings it needs there go into `_config.json` (see the
vault shims' task in `roles/hive_nanoclaw/tasks/tenant.yml`). The agent sees it as `<server>_<name>`.
