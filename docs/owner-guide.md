# Owner's guide: running this server safely (written 2026-11-24)

For the person who owns the server and has mostly used Windows. Plain steps, in order. Each step says **YOU** (only you can do it) or **CLAUDE** (the repo does it, after your go-ahead). Things I checked on the machine are marked *checked*; things I know from how the tools work but have not tried here are marked *not tried*.

## 1. The picture

* The server is reachable two ways: on your home network, and over **Tailscale**. *Checked:* `hive`, your Windows PC (`angel`), your phone (`davids-z-fold8`), your tablet and the Mac (`inference`) are in one tailnet.
* **No port forwarding on the router, ever.** If nothing on the internet can reach the server directly, then almost every internet attack is impossible, whatever the passwords are. Tailscale is what makes that workable.
* Everything else in this guide is a second line of defence for the day something slips.

## 2. Make sure the router is not forwarding anything (YOU, once, 5 minutes)

You never need to configure the router. You only need to confirm it is quiet.

1. On your Windows PC, open https://www.grc.com (Services, "ShieldsUP!") or https://canyouseeme.org and test ports **22** and **9090** against your home's public address (the site shows it).
2. You want "closed", "stealth" or "timed out". If either shows **open**, tell me the answer and we deal with it (usually a router feature called UPnP opened it; turning UPnP off fixes it).

## 3. How you log in from Windows and Android: pick ONE route

### Route A: Tailscale SSH (recommended for you, no keys to manage) (*not tried here*)

Tailscale can do the SSH login itself: your identity (the account you signed in to Tailscale with) is the key. There is nothing to generate, copy or lose. If your phone is lost, you remove it in the Tailscale admin page and it is locked out at once.

* **The trade:** Tailscale (and the account behind it) becomes the thing that must be protected. So: turn on two-factor sign-in on that account (section 5), and keep the tailnet's access rules tight.
* **CLAUDE** (after your go-ahead): enable it on the server (`tailscale up --ssh`), check the tailnet's access policy has an SSH rule that allows only you, and record the setting in this repo with a verify check. At the moment it is **off** (*checked*).
* **YOU:** on Windows, `ssh david@hive` in PowerShell (or Windows Terminal). On Android, the Tailscale app plus any SSH app (Termius is friendly); nothing to import.

### Route B: an ordinary SSH key (works anywhere, a little more to do)

1. **YOU**, in PowerShell on Windows, once: `ssh-keygen -t ed25519` and give it a passphrase when asked. It writes two files in `C:\Users\<you>\.ssh\`.
2. The file ending in **`.pub`** is the public half. It is safe to paste into chat. **Never share the other file.**
3. **CLAUDE** adds the public key to the server's declared keys. After that, `ssh david@hive` works from that PC.
4. Phone: Termius (or Termux) can generate its own key and show you the public half. One key per device, so a lost phone is one line to remove.

Either route needs the Tailscale app switched on, on the device you are using.

## 4. Once a login route works: close the other doors (CLAUDE, after your go-ahead)

* Turn off **password** login for the whole server. Today it is on (*checked*). This is the single biggest hardening step, and it is safe only after step 3 works.
* Remove the temporary sudo file `/etc/sudoers.d/90-david-temp` (*checked*: still present).
* **Cockpit** (a web admin page) listens on port 9090 on every network interface (*checked*). Tell me whether you use it. If not, I switch it off. If you do, I restrict it to Tailscale only.
* All of these are declared in this repo and `scripts/hive verify` fails if they drift.

## 5. Tailscale itself (YOU, at https://login.tailscale.com/admin)

1. **Two-factor sign-in** on the account you use for Tailscale (if it is a Google account, turn on 2-step verification there).
2. **Machines page:** find `hive` and choose "Disable key expiry". Otherwise the server drops out of your tailnet every few months and you cannot reach it (*not tried*; this is how Tailscale works by default). Leave expiry on for phones and tablets.
3. **Lost or sold a device?** Remove it from the Machines page the same day. That cuts it off.
4. Switch on device approval (Settings) if you ever share the tailnet with family, so a new device cannot join without you.

## 6. Backups (YOU)

* *Checked (2026-11-25):* two kinds of backup are running. (1) The inference stack's OneCLI state (your provider keys) is backed up daily, encrypted to an
  `age` public key; a restore was proved on 2026-11-16. (2) Each tenant's own state (conversations, agent workspaces, settings, the vault where there is
  one, databases copied safely first) is backed up daily at about 04:15 with **restic** into a protected repository on this machine that the tenant
  cannot alter. A restore test passed for both tenants (`scripts/hive backup-restore-test <tenant>`). Details: `docs/backups.md`.
* The vault is copied by Syncthing, but **Syncthing is not a backup**: a deleted or damaged file is deleted or damaged everywhere. The restic backup is what
  lets you get a deleted file back.
* **YOU:** the OneCLI backups are encrypted to a public key; only the matching **private** key can open them. I cannot see where yours is. Confirm it is
  **off this server** (password manager, plus a printed copy in a drawer).
* **YOU:** each tenant's restic repository has its own random password, kept only on this machine until you copy it out: in your own terminal
  `scripts/hive backup-key nanotest` (and `nanostage`), store each in your password manager, then `scripts/hive backup-key <tenant> --acknowledge`.
  `scripts/hive verify` lists it as pending until you do.
* **YOU:** decide where a copy goes **off this machine**. All backups so far are on this server's own disk, so they protect against mistakes and a
  damaged agent, not against losing the machine. Options: a tenant's own restic server or storage (`scripts/hive backup-remote <tenant>`), or a second
  drive for the local repository (`restic: {repo_dir: ...}`). Encrypted files may go to a cloud drive.
* **CLAUDE:** proves a restore each quarter and reports it.

## 7. Money and accounts (YOU)

* A **password manager** (Bitwarden is free) and two-factor sign-in on GitHub, your email and your model-provider accounts.
* A **spending limit** at each model provider. The server holds those keys; a limit caps the damage if one ever leaks.

## 8. Monthly habit, ten minutes (YOU)

1. Log in and run `cd ~/hive-infra && scripts/hive verify`. The last line should read `VERIFY: PASS`. Anything else: tell me, and do nothing else.
2. Reboot the server (`sudo reboot`). Updates install themselves, but security fixes to the core only start working after a reboot. Ask me if you would rather have a timed automatic reboot.
3. Glance at the Tailscale Machines page: only devices you recognise.

## 9. If things go wrong

* **Cannot SSH in:** check the Tailscale app is on, on your device. On your home network you can also use the server's home-network address.
* **Locked out completely:** plug a keyboard and screen into the server and log in as `david`. Nothing in this repo can take that route away.
* **Lost a phone:** Tailscale Machines page, "Remove". If it had its own SSH key, tell me which label and I remove that line and apply.
* **Server will not boot:** the repo plus your backup key rebuild it (`docs/setup-walkthrough.md`). Your conversations and notes are on your other Syncthing devices.

## 10. What is still open

(The current, complete list of what is waiting for you, with exact steps, is `docs/my-todo.md`.)

| Item | Who | Notes |
|---|---|---|
| Router check (section 2) | YOU | 5 minutes |
| Choose login route A or B (section 3) | YOU | A is easier |
| Password login off, temp sudo removed, Cockpit decision (section 4) | CLAUDE | needs your go-ahead and a working login route |
| Tailscale settings (section 5) | YOU | |
| Confirm the backup private key is off the server, and choose an off-machine copy (section 6) | YOU | then CLAUDE |
| Disk-health monitoring (`smartmontools`), clock (NTP) fix, push repos to GitHub | CLAUDE | needs your go-ahead |
| A small UPS (power cut protection) | YOU | cheap, prevents most home-server data loss |
