# Split vault: the agent on the host, the vault on the owner's own machine

Status (2026-11-26): **a design, no code.** Agreed in principle with the operator the same day: "we will continue with the current design, but the option to host
the vault independently and separately is attractive." It is tier C in `docs/privacy.md`.

## Why

On a hosted tenant the administrator is root, so everything on the host is readable (`docs/privacy.md`, section 3). The corpus is the largest and most
sensitive part: years of notes. The agent does not need the corpus; it needs, per turn, a few passages. If the corpus lives on the owner's machine and the
agent asks for what it needs, then **what reaches the host is what the agent was shown, not what the owner owns**, and the owner can see every request.

## Shape

```
HOST (the operator's)                                            OWNER'S MACHINE (an old PC or a Mac; Linux or macOS first)
  NanoClaw agent group  ──seeker client──►  tailnet, mutual auth ──►  vault node
  (conversations, workspace, router)         (https, per-tenant token)   ├ Syncthing peer holding the vault (already how it syncs)
        ▲                                                                ├ search (qmd) + the embedding model, local to this machine
        │  briefings, search hits with citations, `ask` answers,        ├ seeker API (brief, search, read, ask), the only door
        │  an occasional note, nothing else                             ├ manager (the single writer), digests, compilers
        └──── conversations written back through an append-only endpoint ┴ audit log, quotas, scope, the revocation switch
```

* **The vault node** is the vault-services half of today's deployment: Syncthing, `search`, `seeker`, `manager`, the digest jobs, with the models they need
  (the embedding model runs there, which also removes the host-mode and router-mode "text leaves the host" caveats for this tenant). It needs no NanoClaw.
* **The host** keeps no copy of the vault. The Syncthing role is simply not declared for this tenant.
* **Everything else stays**: the agent, the router, OneCLI, the concierge, restic backups of the *agent's* state.

## The API the host gets (the seeker, made network-reachable)

Today the seeker is a Unix socket, mode 0600, with `GET /health`, `POST /v1/brief`, `GET /v1/read`, `POST /v1/search`, `POST /v1/ask`. Reusing it keeps the
contract the fork's briefing module already speaks. What the node adds, all **enforced on the owner's machine**, since root on the host can call the API too:

| Control | What it does |
|---|---|
| **Authentication** | A per-tenant token the owner issues, over HTTPS inside the tailnet (a Tailscale certificate, as in `docs/embeddings-via-router.md`) with a tailnet access rule so only the host may connect. The token lives in the tenant's OneCLI, injected on the way out, so it is never in a file the agent or the repo can read. |
| **Scope** | Which folders and roles the agent may reach (the existing `vault_map` roles, plus an allow list). Everything else answers as if it did not exist. |
| **Budgets** | Per hour and per day: calls, bytes returned, distinct notes read. `read` returns one note or one section, with a size cap. There is **no** list, export, archive or raw-path endpoint, so "read everything" cannot be done through the API however it is asked. |
| **Audit log** | Every call: time, route, the question or path, how many bytes came back. Kept on the owner's machine, readable by the owner, append-only, rotated by size. This is the check on a curious administrator: they can read what the agent can read, but not without a record. |
| **Revocation** | One switch (stop the node, or rotate the token) and the host loses access at once. |
| **Conversations back** | The transcript sidecar today writes conversation files into the vault. Over the split it sends them to an **append-only** endpoint that writes into the transcript folder and refuses anything else (no overwrite, no read-back of other paths). |

## What it protects, and what it does not (the honest version)

* The administrator **cannot read the vault as a whole**: not by looking at the host's disk (nothing is there), and not through the API (scope and budgets).
* The administrator **can** read what the agent retrieved (it passes through host memory and the router), the conversations, and anything the owner
  chooses to paste into chat. **Root on the host can call the same API as the agent**, within the node's limits; the node cannot tell the agent from root.
  The defences are the limits, the owner's log, and revocation, not secrecy.
* **The model provider** sees the retrieved passages in prompts, as it does today.
* If the owner's machine is off, the agent runs **without memory** and says so; it does not silently degrade into guessing.

## What changes in the code

| Piece | Change | Size |
|---|---|---|
| Vault tools: seeker | Optional TCP/HTTPS listener with token auth, scope, budgets, audit log, revocation; the Unix socket stays for the local case | medium |
| Vault tools: transcript ingestion | An append-only endpoint (`POST /v1/transcript`), the sidecar's remote sink | small |
| Fork: briefing module and tools | A `HIVE_SEEKER_URL` beside `HIVE_SEEKER_SOCKET` (the router-style egress: https through OneCLI), timeouts, a clear "memory unavailable" result for the agent | small to medium; a fork release |
| Fork: transcript sidecar | Send to the endpoint when configured | small |
| hive-infra: roles | A `hive_vault_node` role set (Syncthing, vault services, no NanoClaw) and an installer for the owner's machine, in the style of `scripts/install-hive.sh`; on the host, `vault: {remote: {url: ...}}` replaces the local vault services and Syncthing for that tenant; verify asserts the host holds no vault copy and the node answers | medium to large |
| Docs | Owner's guide for the node; the privacy page's tier C text | small |

**Rough effort:** one to two weeks including real-model tests (briefing and `ask` over the network, node offline, budget exhaustion, revoked token). The vault node
installer is the longest part; Linux first, macOS next (the services are containers; Windows is not a target).

## Build order

1. Seeker over HTTPS with token, scope, budgets and audit log, tested against the existing real-vault briefing and `ask` runs.
2. The fork's remote seeker client and the append-only transcript sink; "memory unavailable" behaviour; a fork release.
3. The vault node roles and the installer; run it on the operator's Mac or a spare machine first.
4. Host-side declaration and verify: no local vault, the node healthy, the audit log growing.
5. Tier C text in the privacy page, replacing "designed".

## Open questions

* **Where the manager and digests run.** On the node (my assumption): they write the vault, so they belong with it. Their inference still goes through the
  tenant's router on the host (the node reaches the router the way the embedder would), or the node holds its own provider key. Decide when building step 3.
* **Quota defaults.** Needs numbers from real use (how many notes a normal day's briefings touch).
* **A node that is a phone or tablet.** Not a target: the services are containers.
* **Several tenants of one owner.** One node serves all their host-tenants (the vault is the owner's boundary, `docs/portable-agents.md`); the token is per tenant.
