# Embeddings through PrefixRouter, from Ollama on the Mac Mini

Status (2026-11-26): **built and dormant, not applied; never run against a live Ollama** (the Mac was not serving when this was written). What was
checked on this host is listed under "What was and was not tested".

Semantic search (qmd) needs an embedding model. By default it runs on the host's CPU (slow and shared). This document sets up the alternative: an
**Ollama server on the operator's Mac Mini (`inference`)**, reached over **Tailscale**, **through each tenant's own PrefixRouter and OneCLI**, with the
CPU model as an automatic fallback whenever the Mac is away.

```
search container (qmd + embedding gateway)          tenant's rootless Docker                  your tailnet
  │  POST /v1/embeddings  model=role/embedding        │                                         │
  └──► PrefixRouter (router_down) ──► OneCLI gateway ──┴──► https://inference.<tailnet>.ts.net ──► tailscale serve ──► Ollama (127.0.0.1:11434)
        alias role/embedding → embeddinggemma:300m       (hosts entry pins the name)               (Mac Mini, HTTPS, tailnet only)
  └─ if the Mac is unreachable, or answers with a different model: the gateway embeds on the CPU instead
```

Why it goes this way: the search container has no network of its own, PrefixRouter's only way out is the OneCLI proxy, and that proxy speaks HTTPS
only and cannot resolve tailnet names from inside containers. So the Mac serves **HTTPS** (a Tailscale certificate, no secret needed) and Hive pins the
one hostname to the Mac's tailnet address in the OneCLI gateway. Securing the Mac beyond the tailnet is outside this document (see "Access").

## Part 1. The Mac Mini (once)

1. **Install Ollama** (https://ollama.com/download, or `brew install ollama` and `brew services start ollama`). Leave it listening on `127.0.0.1:11434`,
   its default. **Do not** set `OLLAMA_HOST=0.0.0.0`: Tailscale will front it, so Ollama itself should never be reachable from the network.
2. **Pull the model**: `ollama pull embeddinggemma:300m`. It must be the **same model** as the one the host uses on the CPU (embeddinggemma 300M). Check it
   answers: `curl -s http://127.0.0.1:11434/v1/embeddings -H 'content-type: application/json' -d '{"model":"embeddinggemma:300m","input":"hello"}' | head -c 200`
   should print JSON starting `{"object":"list","data":[{"object":"embedding"`.
3. **Keep the model warm** so the first search after a quiet hour is not slow: set `OLLAMA_KEEP_ALIVE=24h` for the Ollama process (for the macOS app:
   `launchctl setenv OLLAMA_KEEP_ALIVE 24h`, then quit and reopen Ollama; for brew: add it to the service's environment).
4. **Do not let the Mac sleep**: System Settings, Energy (or Battery), enable "Prevent automatic sleeping when the display is off" and "Wake for network
   access". When it sleeps Hive keeps working (CPU fallback) but loses the speed-up.
5. **HTTPS names in Tailscale (one time)**: admin console https://login.tailscale.com/admin/dns, enable **HTTPS Certificates**. (Tailscale certificates are
   listed in public Certificate Transparency logs: this reveals the machine and tailnet names, never traffic.)
6. **Serve Ollama on the tailnet only**:
   `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=443 http://127.0.0.1:11434`
   Use **`serve`, never `funnel`** (funnel is public). Check with `... Tailscale serve status`: it should show `https://inference.<tailnet>.ts.net` proxying to
   `127.0.0.1:11434`. The machine's name in the tailnet must be `inference` (admin console, Machines, rename), because the Hive configuration names it.
7. **Find the two facts Hive needs**: the full name (`inference.<tailnet>.ts.net`: the Machines page, or `tailscale status`) and the Mac's tailnet
   address (`tailscale ip -4`, a `100.x.y.z` number).

## Access (the MVP)

Out of scope for now, as agreed: the service is reachable by devices on your tailnet. The cheap tightening, when you want it, is a tailnet access rule so
only the Hive host may connect, for example in the policy file (tag the host `tag:hive-host` first):
```
{"acls": [ {"action": "accept", "src": ["tag:hive-host"], "dst": ["inference:443"]} ]}
```
Ollama has no login of its own; the tailnet and the HTTPS front are the only gate. Treat any device in your tailnet as able to ask this server for
embeddings. Nothing in Hive depends on a secret here: no key is stored anywhere.

## Part 2. Hive (the operator, in `hive-infra`)

1. In `inventories/hive/group_vars/all.yml` set (the commented example is already there):
   ```
   hive_embed_remote:
     url: https://inference.<tailnet>.ts.net
     model: embeddinggemma:300m
     address: 100.x.y.z
   ```
   This alone adds the `embed-remote` endpoint and the `role/embedding` alias to every PrefixRouter's host routing file and pins the name in every
   OneCLI gateway's hosts. It changes no agent and no search container.
2. For each deployment whose search should use it, in `host_vars`: `embedding_remote: true` (needs `search: true` and an inference stack). Its search
   container then joins the router network and tries the Mac first. Both `embedding_mode: user` and `host` work: the CPU backend you already have is the fallback.
3. `scripts/hive lint`, `scripts/hive dryrun`, then (with your go-ahead) `scripts/hive apply --tags prefixrouter,onecli,vault-services`.
   The OneCLI and search containers restart. Then `scripts/hive verify`: it checks the routing file, the gateway hosts and the search containers.
4. **Same model or a full reindex.** The gateway proves the Mac serves the same embedding model by embedding fixed test strings both ways and
   requiring cosine similarity of at least 0.95. If it does not, the Mac is **refused** (search keeps working on the CPU). If you deliberately move to a
   different, bigger model, set `EMBED_FALLBACK=none` and re-index everything: vectors from two models cannot share an index.

## When the Mac is away

The gateway tries the Mac first for each request, with an 8 second timeout. After 3 failures in a row a circuit breaker opens: requests go straight to the
CPU for 30 seconds, then one probe is let through; if it fails the pause doubles, up to 10 minutes. When the Mac is back, the gateway repeats the
model check before using it again. Searches keep working throughout; the cost is only speed. A Mac that is switched off, asleep, off the tailnet or
not yet set up behaves the same way, so you can enable this before the Mac is ready.

## Privacy

Every note chunk that is indexed or searched is sent to the Mac. That is the operator's own machine, the same trust boundary as the host, but it
**leaves the host**, and Hive cannot see what the Mac does with it. Opt in per deployment (`embedding_remote: true`), never by default, and not for a
tenant whose notes you should not be able to read.

## What was and was not tested (2026-11-26)

Tested on this host: containers cannot resolve tailnet names (so the hosts entry is needed) but can reach tailnet addresses (a connection to the Mac's
port was refused, which proves the path: nothing was listening); PrefixRouter forwards `/v1/embeddings` by the model alias with no code change;
PrefixRouter cannot reach a plain-HTTP tailnet address (its network has no route out except OneCLI, and only HTTPS goes there: hence `serve --https`); OneCLI
passes HTTPS requests to hosts that have no stored secret (checked against a public API); the templates render as designed in both states
(dormant and enabled); lint passes and the dry run changes exactly the routing file and the gateway hosts.

**Not tested:** a real embedding call to the Mac (it was not serving), the canary against the Mac's Ollama build, and the search container's behaviour
with the router in the path. The first enabled apply and the first search are the proof.

## If something does not work

| Symptom | Likely cause | What to do |
|---|---|---|
| Search works but is slow | The Mac is being skipped (asleep, off, breaker open) | On the Mac: `tailscale serve status`, `curl` the local Ollama (Part 1, step 2). From the host: `curl -sS https://inference.<tailnet>.ts.net/v1/embeddings -H 'content-type: application/json' -d '{"model":"embeddinggemma:300m","input":"x"}' \| head -c 150` |
| The gateway says the box is refused | The Mac serves a different embedding model or quantisation (cosine below 0.95) | Pull the exact model Hive uses on the CPU (embeddinggemma 300M, 8-bit) or accept a full reindex with `EMBED_FALLBACK=none` |
| `curl` from the host says it cannot resolve the name | The tailnet name differs from `hive_embed_remote.url` | Compare with `tailscale status`; the machine must be named `inference` |
| `verify` says `gateway-<tenant>=no` | The OneCLI stack was not re-applied | `scripts/hive apply --tags onecli` |
| `verify` says `search-<tenant>=no` | The search container was not recreated | `scripts/hive apply --tags vault-services` |
| Certificate errors | HTTPS certificates are not enabled, or `serve` was not run on the Mac | Part 1, steps 5 and 6 |
