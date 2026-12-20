# From a blank computer to an agent that answers you

**Status (2026-11-26): written, not yet run end to end on a blank machine.** The pieces were tested separately: the installer's flow with stand-ins,
and the build, the concierge conversation, daily backups, a restore and the concierge's on-demand backup on a staging tenant of the live host. The test
inventory this guide uses (`inventories/test-server/`) has never been applied to a blank machine. Where this guide turns out to be wrong, the fix is a
change to this guide or to `scripts/install-hive.sh`; the "If something goes wrong" section says how to report it.

This guide is meant to be followed alone. Nothing here needs anyone else's help if you do the steps in order.

## What you need

| | |
|---|---|
| A Windows PC | Windows 10 or 11 (it already has the `ssh` command) |
| A USB drive | 4 GB or more. **It will be erased.** |
| A spare computer to be the server | An ordinary Intel or AMD PC, 64-bit. At least 4 GB of memory (8 GB is better) and 40 GB of disk. **Its disk will be erased.** A wired network connection is the most reliable. Wi-Fi works if the standard installer finds your card: it asks for the network name and passphrase on the server's screen, or the preseed on the USB stick can carry them (see "Wi-Fi" below). To reach the server afterwards, this PC must be on the same network with no client isolation (guest networks usually isolate). |
| Internet | Both machines on the same home network |
| A model provider account | This guide uses **Ollama Cloud** (ollama.com). Create an **API key**, and set a **spending limit** if your plan offers one. Have the key ready; do not save it in a file. |
| A pen and paper | Write down the server's username and password |

Time: about 40 minutes for Part 1, then 30 to 60 minutes of mostly waiting for Part 2 and 3.

## Two roles

| Role | Who | What they do |
|---|---|---|
| **Admin** | The person who looks after the machine | Parts 1 to 3. Keeps it updated and backed up. |
| **Tenant owner** | The person the agent works for | Part 4: talks to the agent. Needs nothing technical. |

For the first tries one person does both. The admin does Parts 1 to 3 once; the owner never has to see them.

## What is automated

One script, `install-hive.sh`, does everything after the operating system is installed: it installs the tools it needs, downloads the Hive
code, rehearses, builds, checks, and ends by starting your chat with the agent. A human has to do three things: install the operating system
(Part 1), paste the one secret, the provider key (Part 3), and copy the backup password somewhere safe (Part 3, last step). The script stops and says
so when it needs you. The machine also makes a **daily local backup** of the agent's state by itself, and the concierge can take one on request.

---

## Part 1. Admin: put the operating system on the spare computer

1. **On your Windows PC**, download:
   * The Debian 13 installer: https://www.debian.org/distrib/netinst , the **64-bit PC netinst iso** (a file of about 700 MB ending `.iso`).
   * **Rufus**: https://rufus.ie (the "Portable" download needs no installing).
2. Plug in the USB drive. Open Rufus. Under **Device** choose the USB drive. Click **SELECT** and pick the `.iso` file. Click **START**. If Rufus asks
   how to write it, choose **ISO Image mode**; if it asks to download extra files (Syslinux), say **Yes**. Click OK on the "everything will be erased"
   warning. Wait for the bar to say **READY**, then close Rufus and eject the drive.
3. Plug the USB drive and the network cable into the spare computer and switch it on. Press the boot-menu key **repeatedly** as it starts: usually
   **F12**, otherwise **F2, F10, Esc or Del** (the start-up screen often names it). Choose the USB drive from the list.
4. In the Debian menu choose **Install**. Answer as follows. The installer shows each question on its own screen; Enter or "Continue" accepts the
   highlighted answer.

   | Question | Answer |
   |---|---|
   | Language, location, keyboard | Yours |
   | Hostname | `hive` |
   | Domain name | leave empty |
   | **Root password** | **leave empty** and continue. This is what gives your own user the right to administer the machine. If you set one, the install will not work. |
   | Full name, username, password | Your choice. **Write the username and password down.** The username is the admin account. |
   | Clock / time zone | Yours |
   | Partitioning method | **Guided - use entire disk**, then the disk it lists, then **All files in one partition**, then **Finish partitioning and write changes**, then **Yes**. (This erases that disk.) |
   | Scan another CD | No |
   | Package mirror | Your country, then the first mirror; leave the proxy empty |
   | Package usage survey | No |
   | **Software selection** | Use the arrow keys and the **space bar** to **untick every desktop environment**. **Tick "SSH server" and "standard system utilities"**. Leave everything else unticked. Then Continue. |
   | Install GRUB on the disk | Yes, and choose the disk it suggests |

5. When it says the installation is complete, **remove the USB drive** and press Continue. The computer restarts into a plain text login prompt.
   Log in with your username and password.
6. Run `hostname -I` and write down the address it prints (for example `192.168.1.50`). This is the server's address on your home network.

### Optional: skip the questions in Part 1 (preseed)

Instead of answering the installer by hand, you can have it answer for you. It needs only **Node.js 20 or newer** on your PC (the same on Windows, Linux and macOS; no bash).
In PowerShell, in your clone of this repository:

```
node scripts\make-preseed.mjs
```

It asks one question at a time and shows the default in `[brackets]`; **Enter accepts it**, and a wrong answer is explained and asked again:

| Question | Notes |
|---|---|
| Admin account name | No default unless your PC login is a valid name. Not `root`. This account gets sudo. |
| Machine hostname | Default `hive-` plus 4 random hex digits (for example `hive-3fa9`), so two machines on one network never share a name. Any valid name works; the Ansible inventory name stays `hive` regardless. |
| Time zone, locale, keyboard layout | Defaults: your PC's time zone, `en_GB.UTF-8`, `gb`. |
| SSH public key (optional) | Lists the `.pub` files in `~\.ssh`; give a number or a path, repeat for more, Enter to skip or finish. Private keys are refused. With a key you can log in without the password. |
| Password (**required**) | Hidden, typed twice, at least 8 characters. Stored only as a hash. |
| USB stick | If a Debian 13 installer stick is plugged in (made with Rufus in **ISO Image mode**, step 2 above), it is offered: Enter puts the answers on the stick (see below). Say `no` to serve them over the network instead. |
| Serve it now? | Only asked when no stick was chosen. Default yes. |

Then it shows a summary and asks **Write it? [Y]es / [n]o, start over**. Ctrl+C at any point cancels and writes nothing.
Anything you give as a flag (`--user`, `--hostname`, `--timezone`, `--locale`, `--keymap`, `--ssh-key-file`, `--usb`, `--no-serve`; see `--help`) is not asked.

**Putting the answers on the USB stick (no network, no second computer needed while installing).** A stick written by Rufus in ISO Image mode is an ordinary
writable drive. With the stick plugged in (and only then; **balenaEtcher or Rufus's DD mode will not do**, they leave the stick read-only to Windows), choose it at the
USB question or run `node scripts\make-preseed.mjs --usb E:\`. The generator checks it is a Debian 13 64-bit installer and then:

**Wi-Fi.** When the answers go on a stick, the tool then offers Wi-Fi: **skip** (the default), **pick** a network this computer can see (Windows, or Linux with
NetworkManager), or **type** a network name; then the password (hidden, typed twice). Home-style networks only (WPA/WPA2 password, or open): not company logins or WEP.
Unplug the server's network cable for the install, otherwise the installer uses the cable and sets up no Wi-Fi. The installer still shows its list of wireless
networks with "Enter ESSID manually" selected: press Enter. The Wi-Fi password is **plain text** in `hive.preseed.cfg`, both on the stick and in `preseed-out`:
delete both after the install. There is no Wi-Fi flag, and the network (served) route cannot do this.

**Or let the tool make the stick too (Windows, UEFI machines only; replaces step 2 above).** Download the netinst `.iso`, plug in the USB drive, open PowerShell **as Administrator**, and run
`node scripts\make-preseed.mjs --iso C:\Users\you\Downloads\debian-13.7.0-amd64-netinst.iso --usb E:\`. Before asking anything it checks the ISO against debian.org's SHA512SUMS
(fetched over HTTPS, signature not checked; `--iso-sha512 HEX` gives the hash yourself) and checks that `E:` is a USB drive of at most 256 GB that Windows does not boot from. After your
answers it **erases the whole drive** (you must type the drive letter; `--confirm-erase E` does it in a script), makes one FAT32 partition, copies the ISO's files onto it, and then does the
steps below. The stick boots by UEFI only: it will not boot a legacy-BIOS-only machine (use Rufus for that). A brand-new stick with no drive letter must be formatted once in Windows first.
**Status: the ISO check, drive checks and copy order are tested with a fake disk; the PowerShell that erases and formats has not been run on a real stick yet.**

* writes `hive.preseed.cfg` at the stick's top level (the installer sees the stick as `/cdrom`);
* adds `auto=true preseed/file=/cdrom/hive.preseed.cfg cdrom-detect/try-usb=true hostname=... domain=` to the **Install** and **Graphical install** entries of the UEFI
  and BIOS boot menus only (rescue, expert and the automated entries are left alone), after copying each changed file once to `<name>.hive-orig`.

It refuses, and changes nothing, if the stick is not a Debian 13 installer or its menus look different. Boot the stick and choose **Install** or **Graphical install**
(not "Advanced options"). If the installer cannot find the file it simply asks the questions as usual: nothing is lost, and you can use the network route instead.
The stick now holds your password hash: **delete `hive.preseed.cfg` from the stick when the install is done**, or reformat it. The stick's `md5sum.txt` no longer matches
the two menu files, which only matters if you run the installer's "verify media" check.

It writes `preseed-out\hive.preseed.cfg`, prints the line to add to the boot line of the Debian 13 netinst USB
(`auto=true url=http://YOUR-PC-IP:8000/hive.preseed.cfg hostname=hive-3fa9 domain=`, with your machine's name), and then **serves the file to the installer** and stops by itself
(only to home-network addresses; allow Node.js through the Windows firewall on *private* networks if asked). Leave that window open until it says the installer fetched it.
After the first fetch it serves **only that machine** for 5 more minutes (`--serve-grace`), because the Debian installer may ask for the file more than once, and then stops.
The address in the boot line is your PC's home-network address (a `192.168.x.x`, `10.x.x.x` or `172.16-31.x.x` one on a real adapter). Addresses from Tailscale, WSL, Hyper-V
and Docker are listed afterwards as "probably not the server's network", because the server cannot reach them; if the line it printed is not the one the server's network uses, replace it.
In the questions, arrow keys do nothing (use Backspace to correct); the password prompt shows nothing as you type.

Everything in the table above is then answered **except the final "write the changes to disk?" confirmation**, which stays with you on purpose
(do not add `priority=critical`). The disk is picked automatically when the machine has exactly one besides the installer stick; with more (another USB drive
counts), you choose it. **Read the disk named on the confirmation screen before saying Yes.** Saying No only shows the screen again: to back out, switch the
machine off. A disk that already holds LVM or RAID volumes may also ask before removing them. With Wi-Fi preseeded, you also press Enter once at the network list. After the reboot you get a plain Debian 13 with SSH, sudo, git and ansible, and a `~/START-HERE.txt`; continue at Part 2.
The preseed does not install Hive. Its output holds a password hash: keep it off GitHub (the folder is gitignored).
**Status: the generator, its guided flow and the stick preparation are tested (the stick patching also against the real 13.7 menu files); the preseed has not yet been run through a real Debian 13 installer, so whether the installer finds the file on an extracted stick is unconfirmed.**

## Debian is already installed: two steps, no stick needed (bootstrap)

For a plain Debian 13 with a network (wired or Wi-Fi), with or without `sudo`. **Status: written, not yet run on a real machine.**

**Step 1, as root, once** (the root password from the installer; skip it if `sudo` already works for your user):
```
su -
apt-get update && apt-get install -y sudo git curl && usermod -aG sudo YOURNAME
exit
exit
```
The two `exit`s leave root and then log you out. Log back in as YOURNAME: the group applies from the next login.

**Step 2, as yourself:**
```
curl -fsSL https://raw.githubusercontent.com/dm-j/hive-infra/main/scripts/usb/hive-bootstrap.sh -o hive-bootstrap.sh
bash hive-bootstrap.sh
```
Do not pipe it into `bash`: the installer asks questions and needs the keyboard. The script installs and starts ssh, then hands over to the installer (Tailscale, build, tenant). The repositories are public, so there is no token prompt. Anything you cannot download (your public key as `authorized_keys`, `seed/`, `templates/`, `transcripts/`) goes on a stick beside the script, as below; or copy it later with `scp`.

## The setup stick (bootstrap with your own files)

For a machine that already has Debian 13, a sudo user and a network (wired or Wi-Fi), with no ssh from your PC yet. **Status: written, not yet run on a real machine.**

1. On your PC, copy `scripts\usb\hive-bootstrap.sh` to the stick (a plain, non-boot USB drive; the one file is enough). Optional beside it: `authorized_keys` (a copy of your PC's public key, `~\.ssh\id_ed25519.pub`; never the private file), `seed/`, `templates/`, `transcripts/` (no secrets).
2. On the server, as your normal user: `sudo mount /dev/sdb1 /mnt` (`lsblk` shows the stick's name), then `bash /mnt/hive-bootstrap.sh`.
3. It installs and starts the ssh server and prints `ssh USER@ADDRESS` for your PC (same network). From then on you can carry on from your PC: it asks for the GitHub token
   (hive-nanoclaw and hive-vault-tools are private; hive-infra and PrefixRouter are public), clones the latest code, and runs `install-hive.sh`.
4. Right after the settings step (before the build) it installs Tailscale and shows a web address and a QR code of it (on the machine's own screen a picture: scan it with your phone, then press q; over ssh a text code): open it, sign in and approve the machine. It then prints the tailnet name to ssh to, so you can use that name from then on (the local `192.168...` address can change).
   From here on there are short commands (the installer links them): `hive-add-tenant`, `hive-chat --concierge TENANT`, `hive-verify`, `hive-whereami`; `hive-commands` lists them.
5. Then `tenant add`, the model key and the chat, as in Parts 3 and 4.
6. **Before moving the machine to its permanent place, test a reboot at the table.** Run `sudo reboot`, do not log in at its keyboard, wait two to three minutes, and
   `ssh` to it by its Tailscale name from your PC. It must rejoin wifi and Tailscale by itself. Then `scripts/hive verify` must end `VERIFY: PASS`. Afterwards reach it by the
   Tailscale name (its local `192.168...` address can change after a move). A hard power cut can damage files: give it a steady power supply.

## Host only (no agent yet)

To set up just the machine (Claude Code, Tailscale, tmux, the Syncthing package, weekly updates), with no tenant and no model key, run these on the server:

```
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/dm-j/hive-infra.git
cd hive-infra
bash scripts/install-host.sh
```

It shows a rehearsal, asks you to type `build`, then gives you a web address to join the machine to your tailnet. Afterwards run `claude` and sign in.
Safe to run again; `git pull` first and it also moves the pinned tools (Node.js, Claude Code) to the repository's versions.

**Updates.** `hive-update.timer` upgrades all apt packages (Debian, Tailscale, Syncthing, Docker) every Sunday about 03:30 and never restarts the machine.
Run it by hand with `sudo hive-os-update` (the timer keeps the name `hive-update.timer`; the short command `hive-update` is something else: it updates Hive itself); read the last run with `journalctl -u hive-update` (look for `RESTART NEEDED`). The schedule is
`hive_update_schedule` in `inventories/test-server/host_vars/hive.yml`; emptying it does not remove a timer already installed
(`sudo systemctl disable --now hive-update.timer` does). Pinned tools are **not** upgraded by the timer. **Status: not yet run on a real machine.**

**Adding a tenant to a host-only machine.** In the same clone run `bash scripts/add-tenant.sh`. It asks for the read-only GitHub token if the
repositories are private (removed again before the model-key step), the tenant's name and whether it has a vault, builds the tenant, walks you through
the model key (Part 3) and opens the concierge chat. If a build stops, run `bash scripts/add-tenant.sh NAME` to carry on. A tenant **without a
vault** has no Syncthing and no memory services; joining an existing vault is not built yet.

## Part 2. Admin: run the installer

You can type on the server's own keyboard, or (nicer, because you can copy and paste) sit at your Windows PC: open **PowerShell** and run
`ssh YOURUSERNAME@192.168.1.50` (use your username and the address from step 6). Say `yes` to the fingerprint question and give your password.

Then run these three lines, one at a time:

```
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/dm-j/hive-infra.git
bash hive-infra/scripts/install-hive.sh
```

**If you were given a GitHub token** (the Hive repositories are private during testing): at the `git clone` line, git asks for a username and a
password. Type any username (for example `friend`), and as the password paste the token (nothing shows as you paste). Then run the third line as
normal; the installer asks for the same token once more at a hidden prompt, stores it in files only the machine's administrator can read, and
**deletes it again when the install finishes**. When you are done, tell whoever gave you the token so they can revoke it.

What it does, in order: checks this is Debian 13 with working sudo and internet; installs `ansible`; shows a **rehearsal** (a dry run that
changes nothing); then asks you to type `build` and builds the **host**: the system settings, Node and the platform services (a few minutes).
It creates **no tenant**: that is a separate step on the running machine (Part 3), which the installer offers at the end ("Create the first tenant now? [Y/n]").
Every step prints `ok:` when it works. If it prints `STOPPED:` read that one line; it tells you what to fix.

**If it stops, or you close the window, or the machine restarts: run the last command again.** It resumes where it stopped and never redoes
finished work. The full detail is always in `~/.config/hive-install/install.log`.

Finished steps are remembered in `~/.config/hive-install/checkpoints/`, together with what they were done with (the code version, your settings, the declared tenants). 
If you update the code or change a setting, the build step runs again on the next run (it is safe to repeat); otherwise it is skipped. To force a step, delete its file there. 
The key step records only that *you* confirmed it, not that the provider works; the real check is the chat at the end.

## Part 3. Admin: create the first tenant, and give it a model

The install builds the **host**. It creates no tenant. A **tenant** is one owner's agent space, and you create it on the running machine, now or any
time later, with `scripts/hive tenant add` (the installer offers to run it for you). It asks for the tenant's **name** (a Linux account: lower-case letters
and digits, for example `maple`) and **who it is for**, shows what it will create, and writes nothing until you type `create`. A tenant is:

| Part | What it is |
|---|---|
| Account | Its own Linux account and private Docker. Isolation between tenants is at operating-system level. |
| **Hive folder** | `~/Hive` in the tenant's home: **one Syncthing folder** (id `hive-NAME`) and the heart of the tenant. `vault/` is the memory (transcripts of every conversation, entity records, notes), `agents/` holds the agents' own files, `.hive/` records who owns the folder and which machines use it. |
| Syncthing | Runs as the tenant. Its admin page is reachable only on this machine (through an SSH tunnel) and is protected by a password you choose. **`tenant add` asks for it before the build, because the build refuses an unprotected admin page.** |
| Memory services | Search, the briefing service and transcript recording are on. The vault **manager**, the only part allowed to write knowledge into the vault, is created **paused** and writes nothing until you decide. |
| Model access | Its own OneCLI (holds the provider key) and PrefixRouter, on ports chosen so tenants never collide. |
| Agent | The concierge, answering in a terminal. |

After you type `create` it asks for the Syncthing password (hidden, twice, 12 or more characters; only a hash is kept), shows a rehearsal, and builds when you type
`apply` (10 to 30 minutes). Then it offers to carry on with the model key below. Everything about the tenant is declared in one small file in
`/etc/hive/tenants.d/` (readable, no secrets; not in the repository), and `scripts/hive tenant list` shows them.

**While the repositories are private a tenant needs read access to four of them**: `hive-infra`, `hive-nanoclaw`, `hive-vault-tools` (the vault services come
from it) and `PrefixRouter`. The installer takes the token once and removes it when it finishes. To add a tenant **later** on a machine whose repositories are
still private, run `bash ~/hive-infra/scripts/install-hive.sh` again first: it asks for the token, skips finished work and offers `tenant add`.

### The model key

After the tenant is built, the installer (or `bash ~/hive-infra/scripts/install-hive.sh onboard YOURTENANT`) pauses here and prints the same instructions in short form.
The agent thinks by calling your model provider, and your key must reach it without ever being written in a file.

1. **On your Windows PC**, open a *second* PowerShell window and run the tunnel line the installer shows, which looks like
   `ssh -L 10254:127.0.0.1:10254 YOURUSERNAME@192.168.1.50`. Log in and **leave this window open**. It makes a private door from your PC to a web page that is
   only reachable from the server.
2. In your browser (on the Windows PC) open **http://127.0.0.1:10254**. Create the account it asks for (any name and password you like; keep them).
3. On the **Overview** page find the **personal API key** and copy it.
4. In the installer window press Enter, then **paste the key at the hidden prompt** (nothing appears as you paste), then Enter.
   You should see `inference connected`.
5. Back in the browser: go to **Secrets** and click **Add secret**. In "Choose the type of credential", pick **Generic Secret**. Fill in:

   | Field | Value |
   |---|---|
   | Name | `ollama-cloud` |
   | Value | your Ollama API key (just the key) |
   | Host pattern | `ollama.com` |
   | Inject as | **Header injection** |
   | Header name | `Authorization` |
   | Value format | `Bearer {value}` (type it exactly, with the braces) |

   Save. Then open **Agents**, open the agent named **PrefixRouter**, and make sure it has access to this secret (grant it if the page offers a
   choice; leave "all secrets" if that is what it shows). A secret the agent cannot see is not used.
6. Back in the installer window, press Enter. It first sends **one tiny real request** to the model (a few tokens of your quota) and tells you which layer
   failed if it does not answer: `dns`, `credential`, `provider` or `delivery` (see the table below). Fix it and press Enter to try again. Then it runs the final
   check. You want `ok: the model answered a real request`, then `ok: VERIFY: PASS`.

Your key is now stored only inside the server's safe box. It is in no file you can read and not in the Hive code.

7. **Save the backup password (admin, 2 minutes).** The machine backs up the agent's state every night, encrypted with a password it generated. Only you can
   open those backups, and only if you keep that password **off this machine**. After the final check the installer prints a "Still to do" box. In a
   terminal on the server (not pasted anywhere else):
   ```
   cd ~/hive-infra
   scripts/hive backup-key YOURTENANT
   ```
   Copy the password it prints into your password manager (and, if you like, a printed copy in a drawer). Then run
   `scripts/hive backup-key YOURTENANT --acknowledge` so the reminder goes away. Skipping this does not stop anything working, but a backup you
   cannot open is no backup.
8. **Pair the Hive folder with your own device (admin, optional, any time).** The folder holds the agent's memory. Syncthing copies it only between devices you
   approve; until you pair one, nothing leaves the machine.
   * On your device install Syncthing and copy its **Device ID** (Actions, Show ID).
   * On the server: `scripts/hive vault-peer YOURTENANT add DEVICE-ID "my laptop"`. It shows what it will change and asks first.
   * On your device accept the folder `hive-YOURTENANT`: **Send & Receive** if you will add notes, **Receive Only** if you only want to watch.
   * The tenant's own Syncthing admin page (user = the tenant name, the password you chose): `ssh -L 8384:127.0.0.1:8384 YOURUSERNAME@SERVER-ADDRESS`, then open
     http://127.0.0.1:8384. Use the port `tenant add` printed if this is not the machine's first tenant (8384 plus one for each earlier tenant).

## Part 4. Tenant owner: talk to your agent

The installer ends by opening the chat. Type a message and press Enter. Say hello: this agent is the **concierge**. It helps you set up by
conversation (what you want to be called, what you want help with, how you want to reach it later, your time zone). **It cannot change the
machine**: it writes down what you ask for, and the admin decides.

* **Leave:** press **Ctrl+D**. **Come back later:** on the server run `bash ~/hive-infra/scripts/install-hive.sh chat`. A reply can take up to a minute the
  first time.
* **A backup on request:** say "make a backup now" (or "before I change anything, back things up"). The concierge takes one and tells you the result in
  plain words. It says honestly when the backup is only on this machine, which is the case until you set up an off-site one (see "Afterwards").
* **See what the owner asked for (admin):** `cd ~/hive-infra && scripts/hive requests YOURTENANT`
* **A different person on a different computer** cannot reach the concierge yet (that needs their SSH key added by the admin; not automated). Until
  then the admin lets them use the server's keyboard, or logs in for them.

## If something goes wrong

| What you see | What to do |
|---|---|
| `STOPPED: this needs Debian 13` | You installed another version. Reinstall from the USB (Part 1) and pick the Debian 13 netinst file. |
| `STOPPED: your user cannot use sudo` | A root password was set in the Debian installer. Log in as `root`, run `usermod -aG sudo YOURUSERNAME`, log out, log in again, run the installer again. |
| `STOPPED: cannot reach github.com` | No internet on the server. Check the network cable and your router, then run it again. |
| `STOPPED: the build failed` | Usually a download stalled. Run the installer again. If it fails the same way twice, read the last 30 lines: `tail -30 ~/.config/hive-install/install.log`. |
| The tunnel window says `Permission denied` or `Connection refused` | Check the username, the address (`hostname -I` on the server), and that the server is on. Check that you opened `http://127.0.0.1:10254`, not the server's address. |
| The web page does not load | The tunnel window must still be open and logged in. |
| `VERIFY: FAIL` | Read `tail -60 ~/hive-infra/logs/*-verify.log` for the first line saying `FAILED` or `PENDING`. A `PENDING` line says what is yours to do. Then run the installer again. |
| `inference: FAILED category=dns` | The agent's private Docker kept an old DNS setting (this happens after Tailscale changes the machine's DNS). Restart it: `sudo -u TENANT XDG_RUNTIME_DIR=/run/user/$(id -u TENANT) systemctl --user restart docker`, then `scripts/hive apply --tags onecli,prefixrouter`, then try again. |
| `inference: FAILED category=credential` | In the web page, the secret's host pattern must be exactly `ollama.com` (not `*.ollama.com`) and the agent **PrefixRouter** must be granted that secret. Check the key itself too. |
| `inference: FAILED category=provider` | Ollama refused: the key, a spending limit, or an outage. Check your account, then try again. |
| `inference: FAILED category=delivery` | The router is not answering. Run `scripts/hive verify` and read the first failing line. |
| The chat answers with an error about a model or `401` or `403` | The provider key is wrong or the secret is not granted to PrefixRouter (Part 3, step 5). Fix it in the web page; no rebuild needed. |
| The concierge says a backup FAILED, or "could not be copied" | Run `scripts/hive backup-status` and `tail -40 ~/hive-infra/logs/*-verify.log`, then `scripts/hive verify`. A restore test (`backup-restore-test YOURTENANT`) tells you whether earlier backups are intact. |
| `VERIFY` passes but lists "the restic password exists only on this machine" | That is step 7 of Part 3: run `scripts/hive backup-key YOURTENANT`, store the password, then `--acknowledge`. |
| The agent does not answer within two minutes | Run `bash ~/hive-infra/scripts/install-hive.sh chat` again and send a short message. If it still fails, see "Reporting a problem". |

**Reporting a problem.** `~/.config/hive-install/install.log` and `~/hive-infra/logs/` contain no secrets (your key is never in them). Open an
issue at https://github.com/dm-j/hive-infra/issues and attach the last 60 lines of the install log and the name of the step that failed. Or paste them
into any AI assistant and ask what the first error means. **Start over** any time by reinstalling from the USB drive: nothing else on the machine matters.

## Afterwards (the admin's habits)

Read `docs/owner-guide.md`: reach the machine through Tailscale and never open ports on the router; set spending limits; and once a month run
`cd ~/hive-infra && scripts/hive verify` (the last line should say `VERIFY: PASS`) and restart the machine.

**Backups** (`docs/backups.md` has the whole story). Every night at about 04:15 the machine saves the agent's state (its conversations, workspace and
settings) into a protected repository on its own disk, keeping 14 daily, 8 weekly and 12 monthly copies and checking them weekly. The agent cannot
change or delete it. Useful commands, in the terminal described in step 7:
* `scripts/hive backup-status` shows the newest copies.
* `scripts/hive backup-restore-test YOURTENANT` proves a restore works (do it once now, and then every few months).

A backup on the same disk does not survive losing the machine. For that, the owner can set up an **off-site** copy to their own restic server or storage
account: `scripts/hive backup-remote YOURTENANT` asks for the details at hidden prompts. Until then, say so honestly: the backups are on this machine only.

## What is not built yet

Answering the Debian installer questions automatically from the USB drive (so Part 1 shrinks to "boot from it"); setting the model provider key
without the web page; a chat channel such as Telegram at install time; the owner's own key for reaching the concierge from another computer;
automatic nightly updates; an off-site backup chosen at install time (it is optional and set up afterwards); semantic search of notes through a separate
embedding machine (dormant, `docs/embeddings-via-router.md`); turning the vault manager on (it is created paused) and the compiled-memory features, each a deliberate step by the admin.
