# Infrastructure vs. private data and secrets

hive-infra holds **infrastructure configuration only**: which accounts,
ID ranges, services, directories and role markers exist on which host. It is
safe to push to a private Git remote.

| Lives in this repo | Never lives in this repo |
|---|---|
| Account names, UIDs/GIDs, subid ranges | Passwords, password hashes |
| Directory paths, owners, modes | Vault contents (notes, transcripts, Inbox) |
| systemd unit files, apt sources, public apt keys | Syncthing `config.xml`, keys, certificates, API key, device IDs |
| Sentinel *location and format* | Claude/Anthropic credentials, `.claude*` state |
| Verification rules | SSH private keys, GitHub tokens, Docker registry auths |
| Docs of observed state (non-secret) | NanoClaw `.env`, databases, session state, images |
| | Inspection output and run logs (`logs/`, git-ignored) |

Rules the roles follow:

* **Secrets come from the private vars file.** That file is
  `~/hive-private/hive.yml` (override with `HIVE_PRIVATE_VARS`), mode 0600
  in a 0700 directory, outside the repo, and optionally ansible-vault
  encrypted. `scripts/hive` loads it as `-e @file`. Its only entry today is
  `hive_private.<deployment>.syncthing_gui_password_hash`, a bcrypt hash
  written by `scripts/hive syncthing-password <deployment>`. Tasks that
  handle it are `no_log: true`. `.gitignore` blocks the common secret file
  names in case one is copied into the repo by mistake.
* **Read deployment data without exposing it.** The roles never print
  `config.xml` or credential files. Syncthing settings are read by
  `roles/hive_syncthing/files/syncthing_facts.py`, which outputs only the
  GUI address, whether a password is set, and folder IDs/paths.
* **Never write deployment data.** Syncthing folders, devices and keys,
  Docker objects, credentials, vault contents and source checkouts are
  deployment-owned. Provisioning only verifies that they exist and are owned
  correctly, and ownership is never applied recursively.

  The single exception is the Syncthing **admin GUI/API settings**: listener
  address, user, password hash, socket permissions and the insecure-override
  flags. These are host security policy. They are changed only through
  Syncthing's own REST API (authenticated with the instance's API key, read
  as root, never printed), never by editing `config.xml`.
* **The sentinel is infrastructure, not data.** It is a host-owned role
  designation under `/etc/hive`, so it belongs to provisioning and is
  deliberately kept out of the deployment's (synced) data.
