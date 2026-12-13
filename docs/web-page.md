# The tenant's browser page (hive-web)

Status: **built on branch `web-status-page`, tested, not deployed.** Operator idea 2026-12-13 (my-todo Y13). A tenant owner opens a web page instead of using ssh.

## What it is
One small Node server per tenant (no dependencies; `roles/hive_nanoclaw/files/hive-web/`), run as the tenant, listening on `127.0.0.1:<port>` only. Publish it on the tailnet with
`sudo tailscale serve --bg --https=<port> http://127.0.0.1:<port>` (the operator does this; it is not automated). Two locks: the tailnet, and a password.

* **Status** (part 1, built): agents (model, chats, tools granted), host and chat connection, last local backup, digest failures in the last day, a "needs attention" list. Facts only, never message text (`docs/privacy.md`). It asks the tenant's own `ncl` socket a closed list of read verbs (`status`, `groups list`, `groups config get`, `wirings list`, `messaging-groups list`, `shims list`); the code cannot send anything else.
* **Chat** (part 2, built): talks to whichever agent is wired to the CLI channel (`cli/local`; the page shows its name). It sends only `{text}` to `data/cli.sock`, never a route. Replies are held in memory (last 200), never written to disk or logs. The CLI channel allows one client at a time, so an ssh chat and the page push each other out.
* **Approval cards and the secret box** (part 3, NOT built): wait for the shim approval step (see `docs/concierge-shims.md`); the secret box goes straight to OneCLI, never through the model.

## Password and sessions
* `scripts/hive web-password <tenant>`: makes a new random password (20 characters from an unambiguous alphabet, about 99 bits, shown once on your terminal, stored only as an scrypt hash in `~/.config/hive-web/auth.json`, 0600) **and signs every browser out immediately**. The server re-reads the file when it changes; no restart.
* `scripts/hive web-password <tenant> --sessions-only`: keeps the password, signs everyone out.
* Typing is forgiving: case, spaces and dashes do not matter.
* Sessions are signed cookies (12 h, HttpOnly, SameSite=Strict, Secure behind `tailscale serve`); the signing secret is rotated by either command above.
* Five wrong tries lock logins for 1, 2, 4 ... up to 15 minutes (one counter for the page, on purpose: one owner, tailnet only; the cost is that someone on the tailnet can lock the owner out for a few minutes, and the operator can end it by `web-password`).
* The page's code is root-owned; the tenant cannot change what runs. The service is sandboxed like NanoClaw's (no new privileges, read-only system, no ssh or private directories).

## Turn it on for a tenant (operator steps)
1. In the tenant's declaration add `web: {port: 8480}` (pick a free port per tenant) and apply (host change: needs your go-ahead). `scripts/hive verify` then checks the code is byte-identical, the page listens on loopback only, and an anonymous visitor gets the login page and a 401 for data.
2. `scripts/hive web-password <tenant>`; read the password off your own terminal and give it to the owner in person or by a private channel (never in a chat with an agent).
3. `sudo tailscale serve --bg --https=<port> http://127.0.0.1:<port>`; open `https://<machine>.<tailnet>.ts.net:<port>`.
4. Done when: the owner signs in, sees the agents and chats with the one wired to the CLI channel; `web-password` makes the old browser sign in again.

## Known limits (decide later)
* Chat shows the replies from now on; the agent's own history is not loaded into the page.
* One shared failed-login counter; no per-user accounts (one tenant, one owner).
* Approval cards in this page stay in the same place the model writes (decision 4 of the shims design); revisit when a second device exists.
