# From "I have no tenant" to "I have an agent running": the path today

Written 2026-12-13 from what we actually did on the spare machine (`maple`, Marshall). This is the **as-is** path, deliberately honest about the clumsy parts, so it can be
shortened later. The detailed install guide for a blank machine is `docs/blank-to-agent.md`; this page starts from a machine that already runs Hive.

**What "done" means:** you can talk to your own agent; it has a name and a persona; it knows what you told it before (memory is being recorded and digested); the model key
and any extra model servers are in place; backups run and you hold the password; nothing secret sits in a file or in chat.

Legend: **[you]** only you can do it (accounts, keys, your devices); **[cmd]** one command you run; **[claude]** Claude Code can do it when you say so; **[auto]** happens by itself.

## The steps

| # | Step | Who | Time | Where it is clumsy today |
|---|---|---|---|---|
| 1 | **Create the tenant** (`scripts/hive tenant add NAME`): name, vault yes/no, your name, embeddings in-tenant or shared, Syncthing admin password, type `apply`. | [cmd] | 10 to 30 min | Four questions plus a password, then a long build. Fine, but it only works on hosts that keep tenants in `/etc/hive/tenants.d`; the spare and the live server use host_vars, so the command refuses there. |
| 2 | **Give the tenant its model key.** SSH tunnel to the OneCLI page, make an account, copy the personal API key, run `scripts/hive prefixrouter-proxy NAME` and paste it, then add the secret `ollama-cloud` (host `ollama.com`, header `Authorization: Bearer {value}`) and grant it to the agent PrefixRouter. | [you] | 10 min | The most fiddly part: a tunnel, a web page, two copy-pastes, six form fields, and a grant. Easy to get a field wrong (a wildcard host, a missing grant); the failure shows only as `credential_not_found` later. |
| 3 | **Check the model answers** (`scripts/hive inference-check NAME`). | [cmd] | 1 min | The check itself has had false failures (it probes the wrong port from outside the container). |
| 4 | **Save the backup password** (`scripts/hive backup-key NAME`, then `--acknowledge`). | [you] | 2 min | Easy to forget; nothing stops working if you do. |
| 5 | **Pair your device with the vault** (`scripts/hive vault-peer NAME add DEVICE-ID "name"`, accept the folder on your device). Optional. | [you] | 5 min | Needs Syncthing on your device first. |
| 6 | **Talk to the Concierge** (`pnpm run chat "..."` as the tenant, a long `sudo -u NAME env ... bash -c` line) and ask for an agent: name, timezone, quiet hours, what it is for. The Concierge writes a request file. | [you] | 5 min | The chat command is long and easy to get wrong. The Concierge on `maple` could not write its request file, so a hand-written request was used. Pronouns, capacity and manner are not asked yet. |
| 7 | **Turn the request into an agent**: `scripts/hive agent add NAME --latest --owner "..." --pronouns ...`, then `scripts/hive dryrun`, then `scripts/hive apply`, then `scripts/hive verify`. | [cmd] + [claude] | 5 to 15 min | Three commands and a review for what is really one decision ("yes, make it"). `agent add` also needs the **agent's** pronouns, not yours (an easy mix-up). The agent's group is created late in the apply, so the first verify can miss it. |
| 8 | **Make it the agent you talk to.** The terminal chat reaches only the one agent wired to the CLI. To reach the new agent: `ncl wirings create --channel-type cli --platform-id local --agent-group FOLDER`, and delete the Concierge's wiring (or both answer). | [cmd] | 3 min | A hand-made swap with ids copied from a list; there is no "talk to agent X". The most obviously missing piece. |
| 9 | **Memory** switches on by itself: transcripts are recorded per conversation; a nightly pass digests yesterday into one-line typed items (`- FACT: ...`); search indexes digests (and transcripts once quiet for 5 minutes). | [auto] | 0 | Needed three declaration fields to be set by hand on older tenants; `agent add` now sets them. The first 03:00 is the first digest. |
| 10 | **Extra model servers** (optional): your desktop for the big digest model (`strata-local`) or for embeddings. Each needs HTTPS on the desktop (`tailscale serve`), a router endpoint, a OneCLI secret if it has a token, and a declaration switch. | [you] + [claude] | 30+ min each | Today the router file, the OneCLI hosts pin and the declaration are three separate hand edits across two machines. |
| 11 | **Channels** (Telegram and so on) so you can reach the agent from your phone. | not built | - | The biggest gap: until a channel exists the agent is a terminal toy. |

## What you should be asked, and nothing more

The whole path needs these decisions and secrets from a person, and nothing else:
1. **Who and what:** tenant name, your name, the agent's name, what it is for, how it should talk (the Concierge conversation).
2. **One secret:** the model API key. Pasted once, into one hidden prompt.
3. **Your devices:** the Syncthing device id, if you want your notes on your own machine.
4. **One confirmation:** "yes, build it".
5. **One thing to write down:** the backup password.

## Where to cut it (the streamlining list, in order of payoff)

1. **One command from key to answer.** `scripts/hive tenant add` should take the model key at a hidden prompt, create the OneCLI secret and grant itself (the API exists; the manual form is the biggest time sink), and finish with `inference-check`. No browser, no tunnel, no host patterns to type.
2. **A way to talk to a named agent** (`scripts/hive chat NAME AGENT "..."`), so there is no wiring swap and no long `sudo -u ... bash -c` line.
3. **The Concierge makes the agent itself** (the planned `create_agent` tool), with the owner's "yes" in chat, so steps 6 and 7 become one conversation. The slices not built are listed in `docs/agent-creation.md`.
4. **Declare extra model servers in one place** (a name, an HTTPS address, an optional token), which writes the router endpoint, the OneCLI pin and the declaration switch together, instead of three hand edits.
5. **`apply` stops being a separate review step** for the declared, low-risk changes (a new agent in a tenant), while keeping the go-ahead for anything that restarts the gateway or touches the host.
6. **Make the backup password and Syncthing pairing a checklist the system nags about**, not a thing to remember (the "Still to do" box exists; make it appear in the agent's own chat).
7. **Hosts that declare tenants in host_vars** should get the same `tenant add`, so the spare, the live server and a new machine behave alike.

## Order of work, if we do it

Items 1, 2 and 4 remove the most pain for the least risk (they are scripts and declaration plumbing). Item 3 is the real product. Channels (step 11) decide whether anyone
uses it daily.
