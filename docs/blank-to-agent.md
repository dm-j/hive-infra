# From a blank computer to an agent that answers you

**Draft, 2026-11-25. Nothing in this guide has been run on a blank machine yet.** The first real run is a supervised one: you and Claude
together, with Claude reading the log. Whatever goes wrong, send Claude the log file named in this guide and nothing else.

You need: a Windows PC, a USB drive (any size, 4 GB or more), an internet connection, and a spare computer to turn into the server.
**Everything on the spare computer's disk will be erased.**

## Two roles

| Role | Who | What they do |
|---|---|---|
| **Admin** | The person who looks after the machine | Parts 1 to 3: install the system, run the installer, add the provider key. Keeps the machine updated and backed up. |
| **Tenant owner** | The person the agent works for | Part 4: talk to the agent and tell it what they want. Needs no technical knowledge. |

For the first tries you are both. They can be different people later: the admin does Parts 1 to 3 once, and the owner never needs to see them.

## What is automated and what is yours

One script, `install-hive.sh`, does everything after the operating system is installed: tools, code, build, checks, and it ends by
starting a chat with the agent. The things only a human can do are: install the operating system (Part 1), and type the one secret, your model
provider key (Part 3). The script tells you each time it needs you.

---

## Part 1. Admin: put the operating system on the spare computer (about 40 minutes)

1. **On your Windows PC**, download two things:
   * The Debian 13 installer: go to https://www.debian.org/distrib/netinst and choose the **64-bit PC netinst iso**.
   * **Rufus** (https://rufus.ie), the program that writes the installer to the USB drive.
2. Plug in the USB drive. **It will be erased.** Open Rufus, choose the USB drive, click **SELECT** and pick the Debian file you downloaded, then **START**. If it asks, choose "Write in ISO Image mode". Wait until it says READY.
3. Plug the USB drive and a **network cable** into the spare computer (a cable, not wifi, makes this much easier), switch it on, and press its boot-menu key straight away, repeatedly: usually **F12**, sometimes **F2, Esc or Del**. Pick the USB drive.
4. In the Debian menu choose **Install** (the plain one, not "Graphical install" unless you prefer the mouse). Answer the questions:

   | Question | Answer |
   |---|---|
   | Language, location, keyboard | Yours |
   | Hostname | `hive` |
   | Domain name | leave empty |
   | **Root password** | **leave empty** (this is what gives your own user permission to administer the machine) |
   | Your full name, username, password | Your choice. Write the username and password down. The username is your admin account. |
   | Time zone | Yours |
   | Partitioning | **Guided, use entire disk**, then "All files in one partition", then Finish, then **Yes** to write. This erases the disk. |
   | Package manager mirror | Pick your country and the first mirror; leave the proxy empty |
   | Participate in the package survey | No |
   | **Software to install** | **Untick** every desktop environment. **Tick** "SSH server" and "standard system utilities". Nothing else. |
   | Install GRUB | Yes, on the disk it suggests |

5. When it says the installation is complete, remove the USB drive and let it restart. You should see a plain login prompt. Log in with your username and password. The spare computer is now the server.

## Part 2. Admin: run the installer (about 30 minutes, mostly waiting)

You can type on the server's own keyboard, or sit at your Windows PC and connect to it. The second is nicer because you can copy and paste:

* **On the server**, run `hostname -I`. It prints its network address, for example `192.168.1.50`.
* **On your Windows PC**, open **PowerShell** and run `ssh yourusername@192.168.1.50`, then type your password.

Then, in that login, run these two lines (one at a time; the first downloads the installer, the second runs it):

```
curl -fsSLO https://raw.githubusercontent.com/dm-j/hive-infra/main/scripts/install-hive.sh
bash install-hive.sh
```

What it does, and what you will see: it checks the machine, installs `git` and `ansible`, downloads the Hive code, shows a **dry run** (a rehearsal that changes nothing), and then asks you to type `build`. The build installs the agent software and takes 10 to 30 minutes. If a download stalls it stops and tells you; **run the same two lines again and it carries on**. The full detail is always in `~/.config/hive-install/install.log`.

## Part 3. Admin: give the agent a model (about 10 minutes)

The agent thinks by calling a model provider. This guide uses **Ollama Cloud**.

1. **Before anything else, get a key and set a spending limit.** At ollama.com, create an API key. If your plan has a spending cap, set a small one.
2. The installer pauses and prints exact instructions. In short, on your Windows PC, in a *second* PowerShell window, run the tunnel line it shows (`ssh -L 10254:127.0.0.1:10254 ...`) and leave it open. Then open **http://127.0.0.1:10254** in your browser.
3. Create the local account the page asks for. On the **Overview** page, copy the **personal API key**.
4. Return to the installer window, press Enter, and **paste that key at the hidden prompt** (nothing shows as you paste), then Enter. This connects the agent's inference router to the safe box.
5. In the web page: **Secrets, Add secret.** Name `ollama-cloud`; host pattern `ollama.com`; header `Authorization`; value `Bearer ` followed by your Ollama key. Save. Then open **Agents, `prefixrouter`** and **grant it that secret**. (If a screen differs from this, tell Claude what the fields are called, never the key.)
6. Press Enter in the installer window. It runs a full check. The last line should read **VERIFY: PASS**.

Your key now lives only in the safe box on the server. It is not in any file you can see, and not in the code.

## Part 4. Tenant owner: talk to your agent

The installer ends by starting the chat. Say hello. The agent is the **concierge**: it helps you set things up (a name, what you want help with, how you want to reach it, such as Telegram or your time zone) by conversation. **It cannot change the machine itself**; it writes down what you ask for, and the admin sees those requests and decides.

* To leave: press Ctrl+C. To come back: run `bash install-hive.sh` again, which skips everything already done and starts the chat.
* To see what the owner has asked for (admin): `cd ~/hive-infra && HIVE_INVENTORY=inventories/test-server/hosts.yml scripts/hive requests testowner`
* If the owner is a different person on a different computer, they connect by SSH with a key. That step is not automated yet (the admin adds the owner's public key to the machine's settings). For now, use the server's keyboard or the admin's login.

## If something goes wrong

* **The installer stopped with "STOPPED:"**: read the one line, fix it if it is obvious (network cable, typed the wrong password), and run `bash install-hive.sh` again. Otherwise send Claude `~/.config/hive-install/install.log` (it contains no secrets).
* **"cannot reach github.com"**: the machine has no internet. Check the cable and that the router gives it an address.
* **Locked out**: you can always log in at the server's own keyboard and screen.
* **Start over**: reinstall from the USB drive (Part 1). Nothing else holds anything you need.

## Afterwards (the admin's habits)

Read `docs/owner-guide.md`: reach the machine through Tailscale and never open ports on the router, turn on backups and keep the backup key off the machine, set spending limits, and run `scripts/hive verify` monthly.

## What is not built yet

Answering the Debian installer automatically from the USB drive (so Part 1 shrinks to "boot from it"); a chat channel such as Telegram at install time; the owner's own key for reaching the concierge from another computer; automatic nightly updates; and a way for the installer to create a second machine's worth of tenants. Each is on the roadmap in `docs/operator-todo.md`.
