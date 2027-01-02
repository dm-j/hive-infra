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

## Now (written 2026-12-24)

**Digest backfill:** finished 2026-12-24 (30 weekly, 8 monthly, 3 quarterly, 1 yearly file; no unrecovered failures).

### Things only you can do
**E3. Restore `inference` when you are next at that site** (written 2027-01-01; Tailscale showed it offline, last seen 8 days earlier).
1. Power it on, check Tailscale is connected, and check its detector service is running.
2. Tell Claude. Claude checks it saves nothing when asked (`keep=0`), then makes it the first detector with `angel` as the fallback, and asks before applying.
* Done when: Claude has reached `http://inference:8765` over the tailnet and you have said yes or no to the change.

**E4. Google Calendar for Lumen: make the Google sign-in client** (written 2027-01-01; about 10 minutes). Do not paste the client secret into chat.
1. In <https://console.cloud.google.com>, create a project, then enable **Google Calendar API** (APIs & Services, Library).
2. Google Auth Platform: set the app name and your email, audience **External**, then **Publish app** (left in "Testing", Google ends the login after 7 days).
3. On your PC: `ssh -L 10264:127.0.0.1:10264 david@hive`, leave it open, and browse to <http://127.0.0.1:10264>. This is Hermes' own OneCLI.
4. Open the Google Calendar app there. It shows the redirect address to use (expected: `http://127.0.0.1:10264/v1/apps/google-calendar/callback`).
5. Back in Google: Clients, Create client, **Web application**, add that redirect address. Enter the client ID and secret in OneCLI, then Connect.
   Google warns the app is unverified: that is expected for your own app.
* Done when: OneCLI shows Google Calendar as connected. Tell Claude whether Lumen may add and change events, or only read them.

**E5. Send Lumen a voice note** (speech-to-text went live 2027-01-01; so far tested only with a computer voice).
1. In Telegram, record a short message to Lumen with a name or two and a date in it.
* Done when: Lumen echoes the words back, near enough. If not, tell Claude what came back.

**E2. Try the inboxes from a chat** (deployed 2027-01-01). Send Hermes a photo of something with a few objects in it, and a short document. Wait 15 minutes. **Everything you send Hermes is now kept in the vault.**
* Done when: you find them under `90-System/Originals/2027/01/` with an `objects.md` beside the photo, or you have told Claude they are not there.

**E1. Decide on entity lines in the daily digests** (the entity-page code is released; the digests do not list entities yet). If you know of a second person who shares a name with someone, tell Claude first. Then tell Claude "run the entity trial": the first week, on a copy.
* Done when: you have read the trial pages and said to switch it on, to change something, or to drop it.

**D1. Create a GitHub repository for `hive-detector`** (no README or licence, so the first push goes in cleanly). Then tell Claude its address. It is AGPL; public or private is your choice. Until then the copy on `hive` is installed by hand and would not survive a rebuild.
* Done when: you have told Claude, Claude has pushed it, and the `hive` container is declared in Ansible.

**N0. After `angel` is wired (new year): tell Claude to time the detector again.** Lumen uses `hive`'s detector first only because `angel`'s Wi-Fi is slow.
*Done when:* the timings are retaken and the order is chosen again.

**N1. Send Lumen a new photo on Telegram**, chat about something else for a message or two, then ask for a closer look at one object. First live test of the vision shims and the detector.
* Done when: Lumen names objects and describes the zoomed part, or you have told Claude what went wrong.

**N5. Try `ask_vault`:** ask Lumen on Telegram something from your past that you have not mentioned lately.
* Done when: Lumen answers with what the vault holds, or you have told Claude what went wrong.

**N2. Read some weekly digests** (your mirror, `vault/21-Weekly`), and check two doubts from the trial: whether Wednesday 24 June reads right, and whether you taught or attended the Pound class on Saturday 27 June.
* Done when: you have said "good", or what to change (changing the prompt means deleting weeks and regenerating them).

**N3. Turn passwordless sudo off on `hive`** when Claude has no more releases to apply (the backfill does not need it; a reboot also turns it off): `ssh -t hive 'sudo ~/hive-infra/scripts/hive-testsudo off'`
* Done when: the last lines say `STATE: passwordless sudo is OFF`.

**V1. Try the entity lines and records before release** (written 2026-12-29; the code is merged into `main` of `hive-vault-tools`, built and tested with a stand-in model only, **not released**: Hive's pin has not moved). Start Strata, then tell Claude to run the trial: a few of Lumen's days, printed for you to read, nothing written to the vault.
* Done when: you have said the entity lines look right (or what to change), and whether to release.

**H. Get Hermes running** (one box at a time, in order)

- [x] **1. Model key** (you, at the PC, not the phone). In PowerShell: `ssh -t david@hive "bash ~/hive-infra/scripts/install-hive.sh onboard hermes"` and follow what it says. It ends in a chat: Ctrl+D leaves it.
- [x] **2. Backup password** (you). On `hive`: `cd ~/hive-infra && scripts/hive backup-key hermes`, save it in your password manager, then `scripts/hive backup-key hermes --acknowledge`.
- [x] **3. Telegram bot** (you). In Telegram: `@BotFather`, `/newbot`. Save the token in your password manager. Nothing else yet.
- [x] **4. Make Hermes run** (Claude writes it on a branch).
- [x] **5. Newer vault tools for `lumen` and `hermes`** (Claude, with your yes).
- [x] **6. Switch `hermes` from NanoClaw to Hermes** (Claude, with your yes).
  * [x] **Your part (at the PC): paste the OneCLI API key.** PowerShell window 1: `ssh -L 10264:127.0.0.1:10264 david@hive` and leave it open.
    Browser: http://127.0.0.1:10264 (log in, or create the account if it asks), Overview page, copy the API key.
    PowerShell window 2: `ssh -t david@hive "cd ~/hive-infra && scripts/hive hermes-proxy hermes"`, paste the key (nothing shows), Enter.
    Done when: it says `Registered.` Then tell Claude (do not run the apply yourself).
- [x] **7. Give Hermes the bot token and say hello** (you, Claude tells you the command).
  * At the PC: `ssh -t david@hive "cd ~/hive-infra && scripts/hive channel-secret hermes telegram"`, paste the bot token from your password manager. Then tell Claude.
* Done when: the new bot answers, and remembers something Lumen knows.

**N4. Fix the Mac's network link (when you are home), then decide on remote embeddings.** The Mac computes a query in about 27 ms, but its connection adds up to 2 s (measured 2026-12-24, on the LAN too): use a cable or turn off Wi-Fi power saving. Then `tailscale serve` (`docs/embeddings-via-router.md`, Part 1, steps 5 and 6).
* Done when: you have told Claude, and Claude has re-timed it. `hive` itself is also on Wi-Fi; a cable would help there too.

### Decisions waiting for you
* **B1a. Let the briefer read undigested transcripts** (your direction, 2026-12-24: agents share one memory, so **any agent's** digests and **any agent's** undigested transcripts). Claude's proposal:
  allow a transcript for any writer-day that has no daily digest yet (today, and yesterday until 03:00); tell the briefer today's date, give it a way to search those files, and let it cite them. Waiting for your word to build it.
* **R2. Convert the 30 existing weekly files to cite the daily digests?** No model needed. Done when: their links point into `20-Daily/Digests`.
* **G1. `hive-infra` and `hive-vault-tools` are public on GitHub.** Meant to be?

### Claude's queue (nothing needed from you)
* **Hermes, after step 7:** its first memory briefing took 54 s (see how it feels in chat); it assumes the model has a 256,000-token context (check, and set the real one).
* **`find_picture` for Lumen** (operator: later): search the pictures sent to her by objects, person (also ones named since) and date; maybe keep the caption with each picture.
* **Detector service**: installed on `angel` and `hive` 2026-12-24. Declare it in Ansible after D1.
* Vision shims: the `hive-add-shim` adherence test has not been run.
* **Hermes as a tenant's runtime** (`docs/joined-vault.md`, "Hermes as the runtime"): check the Hermes facts listed there, then the `hive_hermes` role, the `hermes-memory` plugin (seeker briefing, search, `ask`, inbox), a transcript reader for Hermes sessions, and manifest and verify pins. Each needs your go-ahead before it touches the host.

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

## H. Reachy Mini as Lumen's body (design written 2026-12-23: `docs/reachy.md`; nothing is built; nothing here changes the server)

**H11. DONE 2026-12-25: the Razer no longer sleeps on mains.** (To undo angel's login to it later: delete `C:\ProgramData\ssh\administrators_authorized_keys` and stop the `sshd` service.)

**H14. DONE 2026-12-25: body test at 20, 40 and 60 deg/s.** 60 was fine; an 80 deg/s try is optional (`steptest body --speed 80 --profile fast`).

**H15. DONE 2026-12-25: head pitch, roll and yaw step tests.** The two antenna tests are still unrun (`steptest antenna_left`, `antenna_right`), any time.

**H16. DONE 2026-12-25: camera measured** (delay 140 ms, focal length corrected).

**H17. First run of the whole robot** (built 2026-12-25), beside the robot: `ssh pollen@lumen-reachy`, then
`cd ~/lumen-reachy && PYTHONPATH=src /venvs/apps_venv/bin/python -m reachy_robot.console --detector http://100.72.140.11:8765`.
Type yes, then `find cup` (or another thing in the room). `stop` holds, `quit` puts it to sleep. The Razer must be on.
* Done when: you have told Claude what it did.

**H18. Antenna step tests and first expressions** (after Claude has copied the 2026-12-26 build to the robot; it was offline). Beside the robot, first stop the running robot program (the `pkill` line in H1):
`cd ~/lumen-reachy && PYTHONPATH=src /venvs/apps_venv/bin/python -m reachy_robot.steptest antenna_left --profile fast`, then `antenna_right`. The antennas now go to about 160 degrees either way.
Then in the console (`reachy_robot.console`): `express yes`, `express curious`, `express surprised`.
* Done when: you have told Claude how both went.

**H13. Keep the Razer's saved faces in step with the vault** (the two people were copied over once on 2026-12-25). Without this, a face named on one side is unknown on the other.
In Syncthing, share the vault folder `30-Images/people` with the Razer, both ways, to `C:\Users\sming\hive-detector\data\people`. Only that folder: the rest of `30-Images` is every picture Lumen has seen.
* Done when: the folder shows as up to date on the Razer.

**H12. Did you change the robot's default password?** It was not tested. If not: `ssh pollen@lumen-reachy`, then `passwd`.
* Done when: the default password no longer works.

**H1. Let Lumen reach the robot** (2026-12-26: all wired on `hive`, her Telegram and the robot share one conversation, "someone in the room" is admitted, verify passes, and the robot program is running). One command is left, and it needs the robot's password:
`ssh pollen@lumen-reachy`, then `sudo tailscale serve --bg --tcp=8770 tcp://127.0.0.1:8770`
Then ask Lumen on Telegram: "Look around with the robot and tell me on Telegram what you see", or "find a cup with the robot". The Razer must be on.
The head stays awake while the program runs. To put it to sleep: `pkill -TERM -f "python -u -m reachy_robot "` on the robot (it does not start again by itself, also not after a reboot; ask Claude).
*Done when:* Lumen has found something and the answer reached Telegram.

Each check settles a question the design depends on. Tell Claude the result of each; none needs a secret.

**H1b. DONE 2026-12-25: the daemon was checked.** It answers anyone on the tailnet, with no login; stage 4 of the robot document closes it (needs your yes then).

**H19. Try the finding features with Lumen** (released 2026-12-26, hive-v0.1.27). On Telegram: "find everything with the robot", then "add 'bookshelf' to the robot's words and find it". The Razer must be on.
* Done when: you have told Claude what she found.

**H21. Try looking through the robot** (released 2026-12-26, hive-v0.1.29). First pause Steam's download on the Razer (it slowed its Wi-Fi to a crawl on 2026-12-26). Then, on Telegram: "find everything with the robot", "what do you see through the robot?", then "look at the lamp through the robot and zoom in".
* Done when: you have told Claude what she described.

**H22. Get the robot back online** (offline on the tailnet on the evening of 2026-12-26). Check that it is switched on and on Wi-Fi. Claude is waiting to update it (rest, the wake-up move). Then, on Telegram: "put the robot to sleep", and "look through the robot" to wake it.
* Done when: you have seen it bow its head and wake again.

**H2. Does Gemma 4 E2B hear audio on the Mac Mini?** (15 minutes). Update Ollama, `ollama pull gemma4:e2b`, record a 5-second WAV of yourself, then
`ollama run gemma4:e2b --think=false ./test.wav "Transcribe the audio exactly as spoken."`.
* Done when: you can tell Claude "it transcribed correctly in N seconds", or what error you got (and the `ollama --version`).

**H3. DONE 2026-12-23: Lumen received and read a Telegram photo (a dog)** after release hive-v0.1.19. So PrefixRouter forwards images and Gemma 4 31B accepts them.

**H4. Is there a smaller Clef 2?** Open https://ollama.com/library/clef-2 and note every tag and its size.
* Done when: you can tell Claude the tags and sizes.

**H5. DECIDED 2026-12-23: the vision and judge models run on the Mac Mini M4 (24 GB), tailnet name `inference`, on Ollama.** Still to check: `ollama --version` there (it may be too old for Gemma 4), and update `docs/model-machine.md` / `docs/embeddings-via-router.md` so they agree.

**H6. Before the camera is first switched on:** put up a notice where visitors will see it (a camera and microphone, the robot may look at you). Check what the rules where you live say about biometric data if you will enrol faces.
* Done when: the notice is up.

**H7. Answers Claude is waiting for** (open questions, `docs/reachy.md` section 9): STT and TTS location and voice, acquisition timeout, a persistent Lumen anchor later or not, whether a person arriving should reach Lumen, hold-face-steady while someone speaks to it.

**H8. DONE (provisional) 2026-12-23: you accepted the proposed limits; the robot step test settles them.** The step test now starts with a loud noise that arms it.

**H9. DONE: fork image support released as hive-v0.1.19 and live-tested over Telegram.** Next: the 640 px guardrail is on fork branch `vision-guardrail` (not merged or released); design in `docs/lumen-vision.md`.

**H10. Built without the robot (lumen-reachy `dev`, 127 tests):** governor, limits, noise stop, attention, trigger and wake engine, a simulator run (passed), and `docs/bridge-protocol.md` (a spec; nothing implements it).
Nothing here touches the robot, the Pi or the server. The next robot-free step is the bridge itself, on the simulator; the first step that touches the robot needs your go-ahead (`docs/step-test.md`).

(The Syncthing copy, `/home/nanotest/Hive/my-todo.md`, has not been updated for this section: that is a change on the server, and I need your go-ahead and a route to it.)

---

## Z. Where the maple trial stands (rewritten 2026-12-13, end of day)

> **Plan (operator, 2026-12-13): `maple` is a throwaway test and will be removed.** The spare will be wiped, Debian installed fresh, a USB drive with the setup scripts plugged in (dependencies, the host owner's details recorded, GitHub tokens used to pull), and **Lumen created afresh**. That is the acceptance test of the whole setup. So: everything in Z1 and Z5 that only concerns maple is **moot** (apply, shims on maple, backup now, password, Concierge rewiring, branch and scratch cleanups, sudo-off on the spare until the wipe); the Claude queue below is re-ordered around the blank-machine path (item 5, the rehearsal, comes first). Things that carry over to the new install: the Ollama tightening on `angel`, the backup-key step, the decisions Y1 to Y4, Y7b, Y10.

Claude's own state notes are in `docs/trial-handoff.md` (read that first when resuming). This section is what **you** do or decide. Finished things are not listed.

**Z0. Waiting for you on the new install (tenant `lumen` on the spare, `david@hive.tail1527b2.ts.net` or its tailnet address `100.75.32.69` (check with `tailscale status`: the name and address change when the machine is wiped and joined again); verify PASS, the model answers)**
1. **Save the backup password** (own terminal on the server; never in chat): `cd ~/hive-infra && scripts/hive backup-key lumen`, store the password in your password manager, then `scripts/hive backup-key lumen --acknowledge`. *Done when:* `scripts/hive verify` no longer lists "PENDING: copy the restic password off this machine".
2. **Say hello to the concierge:** `bash ~/hive-infra/scripts/install-hive.sh chat`. *Done when:* it answers.
3. **Passwordless sudo is ON (test only):** `bash ~/test-sudo.sh status`; `bash ~/test-sudo.sh off` removes it. It goes away with the next wipe.
4. **Telegram on `lumen` (in progress 2026-12-21; the bot is `@lumen_on_hive_bot`, made by the operator; the token stays with the operator):**
   1. [ ] Declare it, on the server: `cd ~/hive-infra && scripts/hive tenant set lumen deployment.channels '["telegram"]'` (needs sudo; the previous declaration is kept).
   2. [ ] `hive-update`, type `apply` after reading the dry run (adds the placeholder `.env` key and the api.telegram.org egress; says if anything restarts). Done when `VERIFY: PASS`.
   3. [ ] `hive-channel-secret lumen telegram`, paste the token at the hidden prompt. Done when it says both secrets are stored.
   4. [ ] Tell Claude "restart NanoClaw for lumen" (needs your go-ahead; the restart is the only outage, seconds).
   5. [ ] Message the bot; Claude walks the pairing and wires the Lumen agent to that chat. Done when Lumen answers in Telegram.
   6. [ ] `hive-owner lumen add telegram:<your id>` so you can approve things from your phone (the paired account is not an owner automatically, because the terminal user already is). (Planned: the pairing step shows a QR of `https://t.me/<bot>?start=<code>`.)
5. **Make the agent Lumen from the concierge's write-up (2026-12-20; the concierge could not file it itself):** the request file is on the server as `~/20261220-create-lumen.json`. Run `cd ~/hive-infra && scripts/hive agent add lumen --request ~/20261220-create-lumen.json` (it shows the persona, asks you the details, writes the declaration, builds nothing). *Done when:* it says the declaration is written; then tell Claude, who does the dry run and asks before any apply.
5b. **Then let the concierge file requests itself (branch `shim-request-operator`, after it is merged):** Claude adds `operator/request` to `lumen`'s ceiling and the concierge's shims (`scripts/hive tenant set`), dry run, and asks for your go-ahead to apply (NanoClaw restarts). *Done when:* the concierge, asked for a test request, says it filed it and `scripts/hive requests lumen` shows it.
6. **Next decisions for `lumen`:** Y1 to Y4 below (Lumen's persona, importing the vault, the channel on day one).

**Z1. (old, maple) Waiting for you (Claude is ready; each is a host change)**
00. **Answer the pending approval card on maple** (the live proof of shim approval; I may not answer it myself). In a terminal on the spare: `sudo -u maple bash -lc 'cd ~/nanoclaw && export PATH=/opt/hive/node/current/bin:$PATH && corepack pnpm run chat "approve 6nho98"'` (or `reject 6nho98`). Approving runs the concierge's backup once and the concierge is told the result; rejecting runs nothing. *Done when:* the reply says the backup ran (or was refused). (2026-12-14: you decided `backup/now` should NOT need approval, so I removed it from `nanoclaw_shims.approval` on maple and applied; verify PASS. The card is now a leftover test: answering it is optional and harmless, and it goes stale after 24 hours either way. The approval feature stays available for any shim you list under `nanoclaw_shims.approval`.)
0. **Try Telegram on maple** (hive-v0.1.15 is applied; maple declares `channels: [telegram]`; the token is yours alone, Claude never sees it):
   1. In Telegram, message @BotFather, send `/newbot`, follow the prompts, copy the token.
   2. On the spare, in your own terminal: `cd ~/hive-infra && HIVE_INVENTORY=inventories/test-server/hosts.yml scripts/hive channel-secret maple telegram` and paste the token when asked (nothing is echoed). It stores two OneCLI secrets (granted to the NanoClaw host identity only) and adds a placeholder key to maple's `.env`.
   3. maple's `.env` ALREADY holds the placeholder line from my first apply (`TELEGRAM_BOT_TOKEN=1000000000:hive-placeholder...`); that is fine, step 2 leaves it. (Fresh tenants get it from step 2 only.)
   4. Say "restart maple's NanoClaw" (Claude restarts the unit; it starts the Telegram adapter through the gateway).
   5. Pairing: Claude walks you through it (a code sent to your bot). maple has NO owner today (checked 2026-12-13: `scripts/hive owner maple list` shows no roles), so the first account paired becomes the owner automatically, which is what you want for approving from your phone. To add or remove an owner yourself at any time: `scripts/hive owner maple add telegram:<your id>` (`scripts/hive owner maple users` lists the ids once they have talked to the agent). Decide whether the terminal user `cli:local` should be an owner too (`scripts/hive owner maple add cli:local`): it makes approval cards appear in the terminal and the page as well.
   *Done when:* `scripts/hive verify` is PASS with no "token not stored" note for maple, and your bot answers you.
*Done 2026-12-13: the apply on maple (page code fixed, manifest written, verify PASS from the branch `fix-verify-manifest`, now merged).*
1. **Set the page password and open it** (if you have not yet): `cd ~/hive-infra && scripts/hive web-password maple` (own terminal; it prints the password once and then the addresses: `https://hive.tail1527b2.ts.net:8480` on the tailnet). `--urls` prints only the addresses. Done when you sign in, see the agents and a chat box.
2. **Put the two new read-only shims on maple's Concierge** (`tenant_status`, `agent_list`): Claude adds them to the ceiling and the Concierge's grants with `scripts/hive tenant set` and applies. Say "deploy the shims". Done when the Concierge answers "is everything working?" from the tool.
3. **Apply the page's tenant name** (merged to `main`; the dry run shows 4 changes, all expected; `verify` says FAIL on the manifest check until this apply, because the page code changed): the page then says "Hive · maple (for <owner>)". Say "apply".
4. Optional: a backup right now, so the page can show a last-backup time before tonight's 04:20 run (the new publish step only runs after a backup). Say "backup maple now".

**Z2. Decisions only you can make**
* **Y1** where Lumen lives (new tenant on `hive`, or elsewhere); **Y2** importing the curated vault (Option A/B, `docs/decisions.md`); **Y3** Lumen's persona and identity; **Y4** which channel(s) on day one (Telegram is not started).
* **Y7b** may searchers see transcripts (`search_transcripts_visible`) and may a briefing cite them? Today: indexed, not visible, citing rejected.
* **Y10** which cuts to do first from `docs/tenant-to-agent.md` (Claude suggests 1, 2, 4).
* **Y12** when to start the fresh-machine rehearsal (it changes nothing until then; see the Claude queue).
* **The secret box on the page** (part 3): may the page's service reach OneCLI's local API? That API is open on loopback with no login and lists agent tokens; the box would be a thin fixed-shape call, but it is a bigger power than the read-only page (`docs/web-page.md`, "Finding for part 3"). Decide before Claude builds it.
* Approval cards live in the same chat or page the model writes into for now; revisit when a second device or a real channel exists.
* **Older C-table decisions (C1 to C9, above)** are unchanged and still open; C6 is answered (embeddings run on `angel`; see the handoff).

**Z3. Claude's queue, in order (nothing here needs you until it says so)**
1. **Step 3 is built and merged** (NanoClaw and vault tooling pins resolve per tenant from `deployment.recipe`; one checkout and one image per pin in use; verify checks each; no change for maple). **Unproven with two recipes:** the first time a second recipe is declared, dry-run it on the spare and read the build plan before applying. Then update `docs/recipes.md` (status) when that is done.
2. **The shim approval step in the fork** (a shim declares an approval; NanoClaw raises the card and re-runs the shim on approval), then Concierge shims step 2 (`agent_create`, the `agent_*` and `request_operator` shims; `docs/concierge-shims.md`).
3. **Web page part 3:** approval cards as buttons and the secret box (after the decision above). Also (operator, 2026-12-13): **"how to fix this" steps under every item in "Needs attention"** (for example no backup recorded: what it means, whether it is expected yet, the command to run or who to ask; host not readable; a chat not connected; digest failures with the class and the command `scripts/hive digest-failures`). Each problem gets a stable code, a plain-words cause and one to three steps, written for a non-technical owner and kept in one table in the page's code.
   *Page additions (operator, 2026-12-13), built together with the "how to fix this" table:* (a) a **Sync** block from the tenant's own Syncthing API (the page reads the API key from the tenant's own Syncthing config; **approved 2026-12-13**, with a rule: the key is never in the status data or the page text; a **"Copy API key" button** makes one signed-in, same-origin request to its own endpoint, writes the answer straight to the clipboard and never puts it in the page; what happens to it after that is the user's responsibility); (b) richer **backup** details (last attempt and result, snapshot count, repository size, whether the off-machine key copy is acknowledged; `hive-restic-run` publishes more to the tenant, failures included); (c) an **"Admin pages" card**: OneCLI (port from the stack) and Syncthing (port from the declaration), each with the exact `ssh -L <port>:127.0.0.1:<port> <your login>@<this machine>` line and the `http://127.0.0.1:<port>` link that works once your tunnel is open. The page itself never exposes OneCLI or Syncthing (no proxy, no tailnet publishing); the tunnel stays your own door.
4. **Image garbage collection** (`scripts/hive images gc`; about 20 tarballs, drop the 5 least recently used; loaded copies pruned per tenant; plan in `docs/recipes.md`).
5. **The fresh-machine rehearsal (Y12):** move every hand-made change on the spare (extra-vars, tenant JSON edits, router file, OneCLI secrets, the Strata and Ollama setup on `angel`) into the repo or the guide, then rehearse from blank following only the guide.
6. **The Lumen tenant** (after Y1 to Y4): history catch-up (convert all old day files with `scripts/hive-trial-convert.mjs`, Strata about 6 minutes a day), a proper memory test of Marshall, the channel.
7. Refresh `docs/status.md` (it predates the page, shims step 1, recipes and the manifest).
8. Proofs still owed: the digest chain using `strata-local` while Strata is up; re-run `role/medium-worker` on 2026-08-08 and read `scripts/hive digest-failures maple`.

**Z4. Known faults (Claude will fix; nothing for you to do)**
* **Y17.** `hive_account` sets `~/.config/systemd/user` to 0775 and `hive_nanoclaw` sets it to 0755, so every apply flips it back and forth (harmless noise). Pick one.
* `inference-check` reports a false ECONNREFUSED; `hive-trial reset` is untested end to end and cannot remove a NanoClaw group; the Docker DNS pin only takes effect at the next Docker restart.
* The page's chat shows replies only from the time it connects; and the CLI channel allows one client, so an ssh chat and the page push each other out.
* The Concierge on maple could not write its request file; superseded by the typed `request_operator` shim (queue item 2).

**Z5. Chores for you (small)**
* Passwordless sudo on the spare is ON until reboot: `sudo scripts/hive-testsudo off` when you stop testing.
* **The CLI chat (and so the page's chat) is wired to Marshall**, not the Concierge. Restore when the Marshall tests are done: `ncl wirings create --channel-type cli --platform-id local --agent-group concierge`, then delete Marshall's wiring `3023d1ae-99ba-4e1a-8693-aa6f2f41cae7` (Claude can do it: say "restore the Concierge wiring").
* Delete merged GitHub branches (they are all merged; say "delete the merged branches" and Claude lists them first) and, on the spare, `rm -rf ~/hive-infra.old-20261210` and the scratch digests in maple's manager `/tmp` (`d0808.md`, `conv-0808.md`, `strata-0808.md`).
* Tighten Ollama on `angel` (it listens on all interfaces): set `OLLAMA_HOST=127.0.0.1` and `OLLAMA_KEEP_ALIVE=24h`, restart it.
* Save maple's backup password off the machine: `scripts/hive backup-key maple`, then `--acknowledge`.
* `docs/blank-to-agent.md`: say yes or no to demoting the USB/preseed builder to "experimental".
* Copy this file to the Syncthing root on the live server (`/home/nanotest/Hive/my-todo.md`) the next time you are on that machine; Claude cannot reach it from here.
