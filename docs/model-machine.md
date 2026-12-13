# The model machine (the operator's own PC, `angel`): what it must serve

Optional for a Hive host. The operator's Windows PC serves two things to the host over Tailscale; the host reaches them through each tenant's own PrefixRouter and OneCLI. Nothing here is automated: it is the operator's own machine. Captured 2026-12-13 from the working setup.

| What | Where it listens (on the PC) | Published on the tailnet by | Host side |
|---|---|---|---|
| **Strata** (the big local digest model, `strata-local`) | `127.0.0.1:8080` | `tailscale serve` on 443: `https://angel.tail1527b2.ts.net` -> `http://127.0.0.1:8080` | the tenant's router file (seed `routing.json`): endpoint `strata-local`, rule `strata-local` -> the model name Strata serves; tenant `digest_model: strata-local=>role/cheap-worker` (seed `declaration.json`) |
| **Ollama** (embeddings, model `embeddinggemma:300m`) | `127.0.0.1:11434` | `tailscale serve` on 8443: `https://angel.tail1527b2.ts.net:8443` -> `http://127.0.0.1:11434` | host setting `hive_embed_remote` (url, model, the PC's `100.x` address): asked once by `install-hive.sh`; tenant `embedding_remote: true` |

## Rules that cost time before
* **Point `tailscale serve` at loopback (`127.0.0.1`), never at the PC's own tailnet address**: Tailscale's service could not reach `100.x:8080` while `127.0.0.1:8080` worked.
* **Use the same embedding model on both sides** (`embeddinggemma:300m`): the host's CPU fallback uses it, and a canary refuses a server with a different one.
* Containers cannot resolve tailnet names: the host pins the PC's `100.x` address in each OneCLI gateway's hosts (that is what `hive_embed_remote.address` is for, and it covers the Strata name too).
* Ollama must listen on loopback only (`OLLAMA_HOST=127.0.0.1` is its default; check `netstat` shows no `0.0.0.0:11434`), because Tailscale Serve is the only door. Set `OLLAMA_KEEP_ALIVE=24h` so the embedding model stays loaded (the first request after unloading takes seconds).
* A digest backfill keeps Strata busy: about 6 minutes per day of transcript, so 200 days is on the order of 20 hours. Keep the PC awake and the serve entries up (`tailscale serve status`).

## Check from the PC
`tailscale serve status` shows the two entries above. `ollama list` shows `embeddinggemma:300m`. On the host: `scripts/hive inference-check <tenant>`.
