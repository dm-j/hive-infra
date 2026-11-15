# Syncthing administration: authenticated and local-only

Each deployment runs its own Syncthing as a systemd user service. Its admin
GUI/REST API controls which folders and devices that deployment replicates.
Anyone who can administer it can, for example, share the deployment's vault
with a device of their choosing. The `hive_syncthing` role therefore enforces
two properties.

1. **Local-only listener.** The address must be `127.0.0.1:<port>`,
   `[::1]:<port>`, or a Unix socket path in `/run/user/<uid>/` or under the
   deployment home. Anything else fails before any change is made.
2. **Authentication.** The GUI user and a bcrypt password hash are always
   set. `insecureAdminAccess` and `insecureSkipHostcheck` are forced off and
   `authMode` is `static`.

## How it is applied

* **Inventory (non-secret).** `syncthing_gui.address` and
  `syncthing_gui.user` per deployment, plus `unix_socket_permissions` for
  sockets (default `0600`, and group/other bits must be zero).
* **Private vars (secret, outside the repo).**
  `hive_private.<deployment>.syncthing_gui_password_hash`, written by
  `scripts/hive syncthing-password <deployment>`.
* **Converge.** `roles/hive_syncthing/files/syncthing_gui.py` runs as root.
  1. It reads the instance's API key from `config.xml` and never prints it.
  2. It GETs `/rest/config/gui` and compares the live values with the
     desired ones.
  3. It PATCHes only the keys that differ, then re-reads them to confirm.

  Syncthing stores a supplied bcrypt hash verbatim, so the comparison is
  exact and the run is idempotent. Syncthing applies GUI changes without
  restarting the process, which keeps the "no service restarts" guarantee.
  A dry run reports which keys *would* change, never their values.
* **Probe.** The same helper acts as an anonymous local client: it fetches
  the GUI page for a CSRF token, then calls `/rest/system/status`. HTTP 200
  means anyone on the host could administer the instance. `site.yml` and
  `verify.yml` both require a 401/403.

Tested on 2026-11-13 against Syncthing 1.29.5 scratch instances:

* Without auth, the anonymous probe got 200; with auth, it got 403.
* Login returned 204 for the right password and 403 for a wrong one.
* Repeated runs reported `changed=0`.
* Moving the listener to a 0600 socket and back preserved authentication
  throughout.
* The Syncthing PID stayed the same.
* The hash never appeared in Ansible output, even at `-vvv`.

## Using the GUI

The listener is on hive's loopback, so reach it through SSH from your desktop:

```bash
ssh -L 8384:127.0.0.1:8384 hive      # then open http://127.0.0.1:8384
```

Log in as `nanotest` (the inventory `syncthing_gui.user`) with the password
you gave `syncthing-password`. To rotate the password, run that command
again, then `scripts/hive apply --tags syncthing`.

## Later: per-user Unix socket

Loopback TCP is shared by every account on hive, so other local users can
still *attempt* a login, even though the password stops them. A socket in
`/run/user/<uid>/` is a better fit for per-user isolation. That directory is
mode 0700 and owned by the deployment, so no other unprivileged account can
reach the socket at all, independent of the password, which stays as defence
in depth.

The role already supports it. To switch, change one inventory line:

```yaml
    syncthing_gui:
      address: /run/user/1001/syncthing-gui.sock
      user: nanotest
      unix_socket_permissions: "0600"
```

Then run `scripts/hive dryrun --tags syncthing` (it should report
`would change address`) followed by `scripts/hive apply --tags syncthing`.
The listener moves live, without a Syncthing restart.

Before switching, plan how you will reach it, because a browser can't open
a Unix socket directly:

* **SSH socket forwarding** (`ssh -L 8384:/run/user/1001/syncthing-gui.sock nanotest@hive`)
  needs an SSH login *as the deployment user*. `david` can't open
  `nanotest`'s runtime directory, and `nanotest` currently has no
  `authorized_keys`.
* **On hive**, run `manage nanotest` and then
  `curl --unix-socket /run/user/1001/syncthing-gui.sock ...` for API use.
  A small forwarder can bridge a browser if needed.
* Syncthing requires the address to be a bare absolute path. It rejects
  `unix://` URLs, and the role validates this. The path must be at most
  107 bytes.

## Out of scope here

The Syncthing **sync protocol** listener (TCP/QUIC 22000 on all interfaces),
discovery and relays are a separate surface, authenticated by device
certificates. They're unchanged by this role and are part of the vault
replication work.
