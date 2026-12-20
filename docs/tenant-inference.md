# A tenant with its own inference endpoint

Status (2026-12-20): written from the code and the earlier decisions; **not yet run on a real tenant** with an endpoint other than Ollama Cloud. Section 1
describes what is true today on every tenant; sections 2 and 3 are the steps for a different endpoint. Say what you saw and this page gets corrected.

## 1. What is already separate for every tenant

A tenant never shares model credentials with the host owner or with another tenant. Each tenant has:

| Thing | Where | Whose |
|---|---|---|
| Its own **OneCLI** (the credential vault and proxy) | its own dashboard port (`10254 + 10 n`, shown by the installer) | the tenant's account; the **provider key lives only here** |
| Its own **PrefixRouter** (the model router) | port `8787 + n`, reachable only inside the tenant's own Docker network | the tenant's account |
| Its own **routing layers** | see below | host layer: Hive's; user layer: the tenant's |

The router reads two layers (`docs/host-services.md`, "Routing configuration layers"):
1. **Host layer** (`/opt/hive/prefixrouter-host/host.json`, root-owned, rewritten on every apply): the provider endpoints Hive knows (Ollama Cloud, Anthropic,
   OpenAI, Fireworks, Z.ai) and the starter `role/*` names (`role/medium-worker`, `role/conversational-agent`, `role/cheap-worker`, ...) that agents ask for.
2. **User layer** (`~/prefixrouter-user/routing.json` in the tenant's home): the tenant's own endpoints and rules. **Its rules are checked first**, and endpoints
   merge by name, so anything declared here overrides the host's. It is created once and never overwritten.

So "the tenant's own inference" has two halves, the **key** (always the tenant's own, in its own OneCLI) and the **route** (which provider URL and model a
role name goes to). By default the route is the host layer's; this page is about changing it for one tenant only.

## 2. Case A: the same provider, the tenant's own key
Nothing to configure beyond what the installer already did. Each tenant types its own Ollama Cloud (or other) key into its own OneCLI as the secret
`ollama-cloud` (host pattern `ollama.com`; `docs/blank-to-agent.md`, Part 3). Two tenants on one host can therefore use two different accounts, quotas and bills.
Check with `hive-inference-check TENANT`.

## 3. Case B: a different provider or server, for one tenant

### 3.1 Write the tenant's routing file
A file with `endpoints` (name, `target` URL, `shapes`) and `rules` (a `match` pattern, the `endpoint`, optionally `rewriteModel`). No keys in it, ever.
Example (replace the target and model name):

```json
{
  "endpoints": {
    "my-provider": { "target": "https://llm.example.com", "shapes": ["openai"], "timeoutMs": 180000 }
  },
  "rules": [
    { "match": "role/medium-worker",        "endpoint": "my-provider", "rewriteModel": "their-model-name" },
    { "match": "role/conversational-agent", "endpoint": "my-provider", "rewriteModel": "their-model-name" }
  ]
}
```
* `shapes` says what the server speaks: `openai` (OpenAI-style chat/completions) or `anthropic`.
* A `role/*` rule in this file beats the host's rule of the same name, for this tenant only. Roles you do not list keep the host's route.
* `target` must be **HTTPS**: the router's only way out is the tenant's OneCLI proxy, which speaks HTTPS only.

Check it before installing: put it in a folder (outside every repository) and run `node scripts/hive-seed.mjs check FOLDER`; it validates the shape and refuses
anything that looks like a secret. The example above passes.

### 3.2 Install it for the tenant
```
scripts/hive tenant seed TENANT FOLDER
```
(the tenant must be built first). It copies the file to `/home/TENANT/prefixrouter-user/routing.json`, keeping the old one as `routing.json.before-seed`. The router
should pick up the new file on its next request without a restart (seen on the spare, not proven on a fresh tenant); if a request still goes the old way,
restart that tenant's router container (ask Claude: it is a host change that needs your go-ahead).

### 3.3 Give the tenant the key for it
Either in the tenant's **web page** (sign in, "Keys for model providers": name, the host, how the key is sent, the key; the owner can do this without the administrator, once the secret box is deployed: `docs/web-page.md`), or in the tenant's own OneCLI dashboard (the tunnel line the installer shows; **Secrets**, **Add secret**, Generic Secret):

| Field | Value |
|---|---|
| Name | something recognisable, e.g. `my-provider` |
| Value | the key for the new provider (typed in the dashboard only) |
| Host pattern | exactly the host of the `target`, e.g. `llm.example.com` (no `*`) |
| Inject as | Header injection |
| Header name / Value format | what that provider wants (usually `Authorization` and `Bearer {value}`; some use `x-api-key` and `{value}`) |

Then open **Agents**, the agent **PrefixRouter**, and make sure it can use the secret. A secret the agent cannot see is not used.

### 3.4 Prove it
```
hive-inference-check TENANT role/medium-worker
```
sends one tiny real request through the tenant's router and says which layer failed: `dns`, `credential` (the host pattern or the grant), `provider` (the model name
or the provider's answer) or `delivery` (the router itself). Then `hive-verify`.

## 4. A server on the tailnet (the owner's own PC or Mac)
A server on your own machine, reached over Tailscale (the way the embeddings and Strata work, `docs/model-machine.md`, `docs/embeddings-via-router.md`), also needs
the name **pinned to its `100.x` address inside the tenant's OneCLI gateway**, because containers cannot resolve tailnet names, and it must be served as HTTPS
(`tailscale serve`, never `funnel`).

**Gap:** today that pin is a **host-wide** setting (`hive_embed_remote.address`), applied to every tenant's gateway, not something one tenant can have alone.
A per-tenant pin (a tenant declaration key that adds one hosts entry to that tenant's gateway) is **not built**. Until it is, a tailnet-only endpoint for one tenant
means the host-wide pin; a public HTTPS endpoint (section 3) needs none.

## 5. Undo
Put the old file back (`/home/TENANT/prefixrouter-user/routing.json.before-seed` over `routing.json`, or an empty `{"endpoints":{},"rules":[]}`), and the tenant is
back on the host's routes at its next request. Delete the extra secret in its OneCLI if it should not be used any more.

## What the host owner can and cannot see
The host owner (root) can read the tenant's routing file and the router's ledger. The key sits in the tenant's own OneCLI database, owned by the tenant's account;
as on any machine, root could in principle reach it, which is why the tiers in `docs/privacy.md` matter. Nothing in Hive shows the key to anyone.
