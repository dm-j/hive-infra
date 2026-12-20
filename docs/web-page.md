# The tenant's browser page (hive-web)

Status: status, chat and (2026-12-20) the secret box are built and tested; **not yet deployed to the new install.** Operator idea 2026-12-13 (my-todo Y13). A tenant owner opens a web page instead of using ssh.

## What it is
One small Node server per tenant (no dependencies; `roles/hive_nanoclaw/files/hive-web/`), run as the tenant, listening on `127.0.0.1:<port>` only. Publish it on the tailnet with
`sudo tailscale serve --bg --https=<port> http://127.0.0.1:<port>` (the operator does this; it is not automated). Two locks: the tailnet, and a password.

* **Status** (part 1, built): agents (model, chats, tools granted), host and chat connection, last local backup, digest failures in the last day, a "needs attention" list. Facts only, never message text (`docs/privacy.md`). It asks the tenant's own `ncl` socket a closed list of read verbs (`status`, `groups list`, `groups config get`, `wirings list`, `messaging-groups list`, `shims list`); the code cannot send anything else.
* **Chat** (part 2, built): talks to whichever agent is wired to the CLI channel (`cli/local`; the page shows its name). It sends only `{text}` to `data/cli.sock`, never a route. Replies are held in memory (last 200), never written to disk or logs. The CLI channel allows one client at a time, so an ssh chat and the page push each other out.
* **The secret box** (part 3a, built 2026-12-20, tested against a stand-in OneCLI, **not deployed**): the owner adds or replaces a model-provider key on the page. The form is fixed: a name, the provider's host name (no scheme, path or wildcard), how the key is sent (two presets: `Authorization: Bearer KEY` or `x-api-key: KEY`) and the key. The page's server posts it to the tenant's own OneCLI on loopback (`POST /api/secrets`, `PATCH /api/secrets/:id`; shapes read from OneCLI v1.45.0's source at that tag, not guessed), as a generic inline secret. The key is never in a response, a log, a file or any model's context; the list shows names, hosts and how each is sent. Needs sign-in, same origin, one change a second; a name that exists must be replaced, not duplicated; nothing can be deleted from the page. Code: `secrets.mjs`; tests: `tests/hive-web-secrets.test.mjs`; `verify` checks the file and that `/api/secrets` shows nothing without a session. **Power:** the page's service now reaches the tenant's OneCLI API (the loopback guard admits only that account to that port), which is open without a login (see the finding below): the box limits what the *page* will ask of it, not what the account could. The owner may add a key for any host; the key then goes only where OneCLI injects it (that host's requests). After adding a key for a new provider the route must also exist: see `docs/tenant-inference.md`.
* **Approval cards** (part 3b, NOT built): wait for the shim approval step (see `docs/concierge-shims.md`).

## Password and sessions
* `scripts/hive web-password <tenant>`: makes a new random password (20 characters from an unambiguous alphabet, about 99 bits, shown once on your terminal, stored only as an scrypt hash in `~/.config/hive-web/auth.json`, 0600) **and signs every browser out immediately**. The server re-reads the file when it changes; no restart.
* `scripts/hive web-password <tenant> --sessions-only`: keeps the password, signs everyone out.
* Typing is forgiving: case, spaces and dashes do not matter.
* Sessions are signed cookies (12 h, HttpOnly, SameSite=Strict, Secure behind `tailscale serve`); the signing secret is rotated by either command above.
* Five wrong tries lock logins for 1, 2, 4 ... up to 15 minutes (one counter for the page, on purpose: one owner, tailnet only; the cost is that someone on the tailnet can lock the owner out for a few minutes, and the operator can end it by `web-password`).
* The page's code is root-owned; the tenant cannot change what runs. The service is sandboxed like NanoClaw's (no new privileges, read-only system, no ssh or private directories).

## On by default, and the Tailscale boot order
* A new tenant made by `scripts/hive-tenant.mjs` gets `web: {port: 8480+n}` automatically (the same index n as its other ports, collision-checked). Apply installs the page, starts it, and publishes it with `tailscale serve --bg --https=<port>` when Tailscale is running (skipped, not failed, when it is absent or not logged in). No password exists until you run `scripts/hive web-password <tenant>`; until then the login page says so and nobody can sign in.
* **No chicken and egg.** `tailscaled` is enabled at boot (`verify-host` asserts it) and keeps its serve settings in its own state, so after a reboot the page is published again by itself. The page listens on loopback and needs nothing from the tailnet to start; Tailscale needs nothing from Hive. Rootless services start through lingering, so the page is up with no one logged in. Verify checks the listener, and that the serve entry exists when Tailscale is on.
* Tenants declared before this existed (maple) get it by adding `web: {port: N}` to their declaration.

## Turn it on for an existing tenant (operator steps)
1. Merge `web-status-page` to `main` and pull it on the machine that applies. Add `"web": {"port": 8480}` to the declaration (maple: `/etc/hive/tenants.d/maple.json`, deployment section). Dry run (`scripts/hive-trial plan`), then apply (host change: needs your go-ahead). `scripts/hive verify` then checks the code is byte-identical, the page listens on loopback only, the serve entry exists, and an anonymous visitor gets the login page and a 401 for data.
2. `scripts/hive web-password <tenant>`; read the password off your own terminal and give it to the owner in person or by a private channel (never in a chat with an agent).
3. Open `https://<machine>.<tailnet>.ts.net:<port>` (for maple: `https://hive.tail1527b2.ts.net:8480`).
4. Done when: the owner signs in, sees the agents and chats with the one wired to the CLI channel; `web-password` makes the old browser sign in again.

## Known limits (decide later)
* Chat shows the replies from now on; the agent's own history is not loaded into the page.
* One shared failed-login counter; no per-user accounts (one tenant, one owner).
* Approval cards in this page stay in the same place the model writes (decision 4 of the shims design); revisit when a second device exists.

## Finding for part 3 (2026-12-13): OneCLI's local API is open on loopback
On the spare, `http://127.0.0.1:10254/api/secrets` and `/api/agents` answer without any login, and `/api/agents` returns each agent's access token. So any process running as the tenant can already create and list secrets (names, host patterns; values are not returned by the list). The secret box would therefore be a thin, fixed-shape POST (a "model server token": a host name checked against a pattern, header `Authorization`, `Bearer {value}`, then granted to the PrefixRouter agent), with the value never logged and never sent through the model. Before building it: read OneCLI 1.45's secret-create and agent-assignment calls from its own docs or source (do not guess), and decide whether the page's service should be allowed to reach that API at all (it is a bigger power than the read-only status page; the page's service unit would need the loopback port). Do not print `/api/agents` output into chat or logs.

## Which tenant the page is for (operator, 2026-12-13)
The page names its tenant: the browser tab reads "Hive · maple", the login page and the header say so, and after sign-in the header adds "(for <owner name>)". Ansible writes `~/hive-web/identity.json` (root-owned, from the declaration's `deployment.name` and `deployment.owner.display_name`); the page reads it on each request. `/api/who` is public and returns the account name only; the owner's name comes only with `/api/status` (signed in).
The owner's name is now **required and always recorded** when a tenant is planned (`scripts/hive-tenant.mjs plan`, also with `--vault none`); an existing declaration without one shows just the tenant name. Add a name to an old tenant with `scripts/hive tenant set <t> deployment.owner.display_name "Name"` (owner.id stays frozen; a tenant with no `owner.id` needs the whole `owner` object set).

## What the page is for (operator, 2026-12-13)
One place that gives the owner everything needed to **set up and manage** the tenant, written so a non-technical owner (or the operator on a bad day) cannot go wrong: **status** (what is running, what needs attention, and how to fix it), **a chat with the Concierge**, **configuration** (agents, models, chats, later the secret box and approvals) and **the details for hooking up external services** (Telegram, Syncthing, backup keys, the admin pages and their tunnel lines). Design rules that follow: say which tenant it is; every problem carries a fix; every value a user must copy comes with a button, never a hunt through files; nothing secret is shown on screen (copy buttons only); anything that needs a decision from the operator says so in plain words.
