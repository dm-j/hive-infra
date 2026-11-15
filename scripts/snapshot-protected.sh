#!/usr/bin/env bash
# Print a stable, non-secret fingerprint of state that provisioning must
# never delete, recreate or restart. Used by `scripts/hive accept` to prove
# that a provisioning run left it untouched (before/after outputs must match).
#
# Usage (as root):  snapshot-protected.sh <deploy-user> [<deploy-user>...]
#
# Fingerprints use inode/owner/mode/type rather than mtime or content, so
# normal application activity (token refresh, Syncthing config saves, new
# vault notes) does not cause false alarms, while deletion/recreation does.
# No file contents, hashes of secrets, or tokens are printed.
set -u
export LC_ALL=C
[[ $EUID -eq 0 ]] || { echo "must run as root" >&2; exit 1; }
[[ $# -ge 1 ]] || { echo "usage: $0 <deploy-user>..." >&2; exit 2; }

fp() { # path -> "inode type owner:group mode path" or "absent path"
  if [[ -e $1 || -L $1 ]]; then stat -c '%i %F %U:%G %a %n' -- "$1"; else echo "absent $1"; fi
}
# For files their owning application legitimately replaces via atomic rename
# (new inode on every save): Syncthing's config.xml (also when hive-infra sets
# the admin GUI through the REST API) and Claude Code's credential/state files.
fp_rewritten() { # path -> "type owner:group mode path" or "absent path"
  if [[ -e $1 || -L $1 ]]; then stat -c '%F %U:%G %a %n' -- "$1"; else echo "absent $1"; fi
}

for U in "$@"; do
  id -- "$U" >/dev/null 2>&1 || { echo "user=$U absent"; continue; }
  UIDN=$(id -u "$U"); H=$(getent passwd "$U" | cut -d: -f6)
  echo "### deployment $U"
  echo "passwd: $(getent passwd "$U")"
  echo "group:  $(getent group "$U")"
  echo "groups: $(id -nG "$U")"
  echo "subuid: $(grep "^$U:" /etc/subuid)"
  echo "subgid: $(grep "^$U:" /etc/subgid)"
  echo "pwstat: $(passwd -S "$U" | awk '{print $1, $2}')"
  fp "/var/lib/systemd/linger/$U"

  # Home, credentials, vault, Docker and Syncthing state, source checkouts.
  for p in "$H" "$H/vault" "$H/Sync" \
           "$H/.local/share/docker" "$H/.local/share/docker/overlay2" \
           "$H/.local/share/docker/volumes" "$H/.local/share/docker/containers" \
           "$H/.docker" "$H/.docker/config.json" \
           "$H/.local/state/syncthing" \
           "$H/.local/state/syncthing/key.pem" "$H/.local/state/syncthing/cert.pem" \
           "$H/.local/state/syncthing/https-key.pem" \
           "$H/.claude" \
           "$H/.ssh" "$H/.ssh/hive-nanoclaw" "$H/.ssh/config" \
           "$H/.config/systemd/user/docker.service" \
           "$H/hive-nanoclaw" "$H/hive-nanoclaw/.git" "$H/hive-nanoclaw.old"; do
    fp "$p"
  done
  for p in "$H/.local/state/syncthing/config.xml" "$H/.claude/.credentials.json" "$H/.claude.json"; do
    fp_rewritten "$p"
  done
  for g in "$H/hive-nanoclaw"; do
    [[ -d $g/.git ]] && echo "git $g HEAD=$(runuser -u "$U" -- git -C "$g" rev-parse HEAD 2>&1)"
  done

  # Process continuity: a restart of the user manager, rootless dockerd or
  # Syncthing changes these PIDs.
  echo "pid user@$UIDN: $(systemctl show -p MainPID --value "user@$UIDN.service")"
  for s in docker syncthing; do
    echo "pid $s: $(systemctl --user -M "$U@" show -p MainPID --value "$s.service" 2>&1)"
  done

  # Docker objects (IDs and names only).
  D=(runuser -u "$U" -- env "XDG_RUNTIME_DIR=/run/user/$UIDN" "DOCKER_HOST=unix:///run/user/$UIDN/docker.sock" docker)
  echo "images:     $("${D[@]}" image ls -q --no-trunc 2>&1 | sort | tr '\n' ' ')"
  echo "containers: $("${D[@]}" ps -aq --no-trunc 2>&1 | sort | tr '\n' ' ')"
  echo "volumes:    $("${D[@]}" volume ls -q 2>&1 | sort | tr '\n' ' ')"
  echo "networks:   $("${D[@]}" network ls -q --no-trunc 2>&1 | sort | tr '\n' ' ')"
done
