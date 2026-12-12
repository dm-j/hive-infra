# Your to-do list (the one place; kept current)

Updated 2026-11-26. This replaces the scattered lists in `operator-todo.md` and `owner-guide.md` for **things only you can do or decide**. Each item says
what, why, the exact steps, and **how you know it is done**. If an item is not here, it is not waiting on you.

**Rules that make every step safe**
* **Never paste a key, token or password into a chat with Claude** (or anywhere except the prompt a step names). If you do, revoke it and make a new one.
* **Server commands** are run after `ssh david@hive` (PowerShell on your PC, Tailscale on). Then `cd ~/hive-infra` first.
* **"Tell Claude"** means start a session in `~/hive-infra` and say what you did or what went wrong. Claude does the repo and server work; you do the
  accounts, devices and secrets.
* Nothing here changes the server by itself. Claude changes it only when you say "apply" to a specific change.

---

## A. Your first test install on the spare computer (do these in order)

The guide is `Hive/blank-to-agent.md` in your Syncthing folder (also `docs/blank-to-agent.md`). Open it on your phone or a second screen.

**A1. Make the code readable by the new machine** (15 minutes). The three repositories (`hive-infra`, `hive-nanoclaw`, `PrefixRouter`) are private right now.
Pick ONE:
* **Easiest and safest for a first test: a read-only token.**
  1. On github.com signed in as `dm-j`: your picture, **Settings**, **Developer settings**, **Personal access tokens**, **Fine-grained tokens**, **Generate new token**.
  2. Name `hive-install-test`. Expiration **7 days**. Resource owner `dm-j`. **Repository access: Only select repositories**: choose exactly `hive-infra`, `hive-nanoclaw`, `PrefixRouter`.
  3. **Repository permissions**: **Contents: Read-only**. Everything else stays "No access".
  4. **Generate token**, copy it (GitHub shows it once), put it in your password manager.
  5. During the install you paste it **only** when git asks for a password and at the installer's hidden prompt.
  * Done when: the token is in your password manager and you can see it listed under Fine-grained tokens with the 3 repositories.
* **Or make the three repositories public.** Before you do, search each one's full history for anything personal (hostnames, addresses, private paths); making a
  repository public exposes its whole history, not just today's files. Tell Claude to do the scan with you.

**A2. Your model key** (5 minutes). At ollama.com create an **API key** and, if your plan offers one, set a **small spending limit**. Keep the key in your
password manager. You paste it later at a hidden prompt, nowhere else.

**A3. Follow the guide** (about 2 hours, mostly waiting). Part 1 makes the USB and installs Debian; Part 2 runs the installer; Part 3 gives the agent its model
(a web page through a tunnel); Part 4 is the chat. Write down **every place the guide was wrong, unclear or surprising**, as you go.
* Done when: the installer ended "VERIFY: PASS" and the concierge answered you.

**A4. Afterwards, on the new machine** (10 minutes).
  1. In a terminal on it: `cd ~/hive-infra && export HIVE_INVENTORY=inventories/test-server/hosts.yml`, then `scripts/hive backup-key testowner`. Copy the password
     into your password manager, then `scripts/hive backup-key testowner --acknowledge`.
  2. `scripts/hive backup-restore-test testowner`. Done when the last line says `database(s) restored and intact, 0 bad`.
  3. **Revoke the GitHub token** (Settings, Fine-grained tokens, the token, Delete) once you are finished with the install.
  4. Tell Claude: the last 60 lines of `~/.config/hive-install/install.log` and your notes from A3. Claude fixes the guide or the installer in the repo.

---

## B. Make the live server safe (once; about an hour in total)

**B1. Check the router is not exposing the server** (5 minutes, from your Windows PC).
Go to https://www.grc.com (Services, ShieldsUP!) or https://canyouseeme.org and test ports **22** and **9090** against your home's public address.
* Done when both say "closed", "stealth" or "timed out". If either says **open**, tell Claude (usually a router setting called UPnP; turning it off fixes it).

**B2. Copy the backup passwords off the server** (5 minutes; a secret is shown, so only in your own terminal).
  1. `ssh david@hive`, then `cd ~/hive-infra && scripts/hive backup-key nanotest`. Copy the password into your password manager. Label it "hive backup nanotest".
  2. `scripts/hive backup-key nanotest --acknowledge`.
  3. Repeat both for `nanostage`.
* Done when `scripts/hive verify` ends `VERIFY: PASS` and no longer lists "the restic password exists only on this machine".
* Why: the nightly backups are encrypted; the password exists only on the server until you do this, and a backup nobody can open is no backup.

**B3. Confirm the OneCLI backup key is off the server** (5 minutes). These (older, daily) backups hold your provider keys and are encrypted to a key you made
(`hive-backup-key.txt`, a file starting `AGE-SECRET-KEY`).
* Done when you have it in your password manager and a printed copy somewhere safe, and **no copy** is on the server (`ls ~ | grep -i backup-key` shows nothing).

**B4. Tailscale account settings** (10 minutes, https://login.tailscale.com/admin).
  1. Turn on **two-factor sign-in** for the account you use for Tailscale (if it is a Google account: Google's 2-Step Verification).
  2. **Machines**: find `hive`, **...**, **Disable key expiry** (otherwise the server falls off your tailnet every few months and you cannot reach it).
     Leave expiry on for phones and tablets.
  3. Remove any device you do not recognise or no longer own.
* Done when two-factor is on and `hive` shows "Key expiry disabled".

**B5. Test the file-sync login** (10 minutes, from your Windows PC). Your desktop's key is allowed to use file transfer only, on the account `nanotest`.
  1. In PowerShell, with the private key whose public half starts `ssh-ed25519 AAAAC3...Kqw` (the `files-desktop` key; it should be in `C:\Users\you\.ssh\`):
     `sftp -i C:\Users\you\.ssh\YOURKEYFILE nanotest@hive`. You should get an `sftp>` prompt; type `ls Hive`, then `exit`.
  2. Then `ssh -i C:\Users\you\.ssh\YOURKEYFILE nanotest@hive` should be **refused** (no shell). That is correct.
* Done when step 1 works and step 2 refuses. If you cannot find the key, tell Claude; do not generate a new one yourself.

**B6. Choose how you log in, so the doors can be closed.** Decision for you: **Route A, Tailscale SSH** (nothing to generate or lose; your Tailscale
identity is the key) or **Route B, an ordinary SSH key** (works anywhere; see `docs/owner-guide.md` section 3 for the PowerShell steps). Recommendation: **A**.
Then say "do the lock-down" and Claude proposes (and you approve, change by change): Tailscale SSH on, password login off for the whole server, the temporary
sudo file removed, the admin page on port 9090 (Cockpit) switched off or restricted to Tailscale.
* Today (checked 2026-11-26): password login is **on**, `/etc/sudoers.d/90-david-temp` is **present**, Cockpit listens on **all** network interfaces,
  Tailscale SSH is **off**. None of this is urgent while the router check (B1) is clean, but it is the biggest hardening left.

**B7. Where does a copy of the backups go off this machine?** Everything is on the server's own disk today, which protects against mistakes, not against losing
the server. Decide: a second drive (`restic: {repo_dir: ...}`), your own restic server or storage (`scripts/hive backup-remote nanotest`, prompts for details), or
"later". Recommendation: a cheap external USB drive for the local repository now, a remote later.

**B8. A small UPS** (an hour of shopping). A power cut mid-write is the commonest way to damage a home server. Cheap and worth it.

---

## C. Decisions waiting for you (none blocks anything; each says what happens next)

| # | Decision | My recommendation | If you say yes |
|---|---|---|---|
| C1 | **Turn on a real chat channel (Telegram first).** The biggest gap in usefulness: today you talk to the agent only in a terminal. | Yes, after the test install | Claude builds it with the `hive-add-channel` skill. You create the bot with Telegram's BotFather and type its token at a hidden prompt. |
| C2 | **Memory loop**: un-pause the vault manager, switch on daily digests (`digest: true`), later the fact model. Needs your decision on how the existing curated vault relates to the compiled one (Option A or B, `docs/decisions.md`). | Decide after C1; start with digests only | Claude shows the exact setting, you approve, it applies and watches the first nights. |
| C3 | **Your calendar source** for the time-zone work (Google read-only, or a private iCal link). | When you want travel handled | Claude finishes the time-zone design (`docs/time-zones.md`). |
| C4 | **Disk-health monitoring** (`smartmontools`, not installed). | Yes | Claude adds it to the host, with a verify check. |
| C5 | **Clock sync fix** (declared, not applied). The clock reports synchronised today, so this is low priority. | When convenient | Claude applies tag `base`. |
| C6 | **Embeddings on the Mac Mini** (`docs/embeddings-via-router.md`): set up Ollama there first (the doc has the steps), then give Claude its name and `100.x` address. | When the Mac is free | Claude enables it per tenant; search falls back to the CPU whenever the Mac is away. |
| C7 | **Make the repositories public** (with the history scan), plus the anonymising pass on `hive-vault-tools`. | Before a friend installs it without a token | Claude does the scan and the pass. |
| C8 | **A hosted friend** (not yourself). Read `docs/privacy.md` section 9 first; it lists what must be true before they join. | Offer them "run it yourself" first | Claude works the checklist with you. |
| C9 | **Un-pause nothing, switch nothing on, until you say.** The manager stays paused, digests stay off, channels stay off. | (standing) | |

Standing decisions, for the record: `debug_inference` stays **on** (your decision 2026-11-23; Claude re-checks it at the end of each task);
approvals are per change, never standing.

---

## D. Habits

* **Monthly (10 minutes):** `ssh david@hive`, `cd ~/hive-infra && scripts/hive verify` (the last line must be `VERIFY: PASS`; if not, tell Claude and do nothing else),
  `sudo reboot`, and glance at the Tailscale Machines page for devices you do not recognise.
* **Every three months:** `scripts/hive backup-restore-test nanotest` (and any tenant that matters). Done when it says `0 bad`.
* **The day a phone or laptop is lost or sold:** Tailscale Machines page, **Remove** it. Tell Claude if it had its own SSH key so the line is removed.
* **After any session with Claude:** it should have pushed the repos; if you are unsure, ask "is everything committed and pushed?".

## E. Tidy up, whenever (no urgency)

* The agent group `trial-computation` on `nanotest` is un-wired; delete it or keep it as a scratch agent.
* Old build folders and image files pile up in `/opt/hive/nanoclaw/` and `/opt/hive/images/`; ask Claude to prune (it keeps the pinned and the previous).
* Lumen's old folders in `nanotest`'s home (`~/hive-nanoclaw`, `~/hive-nanoclaw.old`) can go once you are sure you do not need them.

## F. Where Claude is waiting for your word

Claude will not do these until you say so, for that specific change: the lock-down in B6, safe-keeping items in B3/B7 that touch the host, C1 to C6 as you decide,
a fork release for anything new, merging to `main`.

## G. If you get stuck

Start Claude in `~/hive-infra` and describe what you did and what you saw (error text is fine, **secrets are not**). For the install test, send
`~/.config/hive-install/install.log` (it holds no secrets). Everything else Claude can look up in `docs/status.md` (where we are) and `docs/decisions.md` (why).

---

## Z. Before the maple agent trial (added 2026-12-10)

**Z1. The spare needs source checkouts and a current copy of hive-infra.** Done 2026-12-10 for the source: `~/hive-vault-dev` (has v0.6.8 at bbf47ae) and `~/hive-nanoclaw-dev` (has hive-v0.1.12) were cloned with the read-only token. `~/hive-console-dev` was NOT (no repository `dm-j/hive-console` is readable with that token); the dry run will say whether maple needs it.
* Still to do: `~/hive-infra` on the spare is a copy, not a git checkout, and predates the merges. Replace it with a clone of `main` (or copy it across again), keeping `dev-readonly-token` and `logs/`.
* Done when: `grep hive_vault_tools_version ~/hive-infra/inventories/hive/group_vars/all.yml` prints `v0.6.8`. Then tell Claude, who runs the dry run for maple (`docs/digest-trial.md`). Nothing is applied until you say so.

**Z2. Do not forget: the vault-tools failure-logging branch (agreed 2026-12-11, NOT started).** A failed digest today keeps no reason (`runNightly` drops the error; the manager's log has only counts; nothing persists). The plan: return and log a failures list with an error class (timeout, router HTTP status, DNS or connection, bad JSON, validation rejection), per-call metadata without prompt or transcript text, a failure history file in the manager's state folder, a PENDING line in `verify`, and retries with backoff for transient classes. It becomes `hive-vault-tools` v0.6.9 and a pin bump here.
* What you do: tell Claude "start the vault-tools logging branch". Claude builds and tests it on a branch and tells you when it is ready to merge.
* Done when: `digest now` after a forced failure prints the cause, and the manager's log line carries it.

**Z3. Later, not urgent (2026-12-11):** ask the Operator Claude Code on the host to point a model role at your desktop's big model (a router role pointing at a `100.x` address), so the digest catch-up does not use your Ollama allowance. Model routing is the Operator's kind of job: small configuration changes you approve one at a time.
