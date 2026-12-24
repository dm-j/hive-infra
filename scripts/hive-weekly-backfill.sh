#!/usr/bin/env bash
# Write every missing weekly (or monthly, quarterly, yearly) digest of one tenant, one at a time, oldest first, until none is left. Safe to stop and start again.
#   sudo systemd-run --unit=hive-weekly-backfill --collect bash /home/<you>/hive-infra/scripts/hive-weekly-backfill.sh <tenant> [monthly|quarterly|yearly]
# Each level is made from the one below: run them in order, each after the one before has finished.
#   journalctl -u hive-weekly-backfill -f          watch it
#   sudo systemctl stop hive-weekly-backfill       stop it
# It runs as root, so it needs no passwordless sudo however long it takes. It does not survive a reboot: start it again.
set -u
t=${1:?usage: sudo bash hive-weekly-backfill.sh <tenant> [weekly|monthly|quarterly|yearly]}
kind=${2:-weekly}
[[ $kind =~ ^(weekly|monthly|quarterly|yearly)$ ]] || { echo "the second argument is weekly, monthly, quarterly or yearly" >&2; exit 64; }
[[ $EUID == 0 ]] || { echo "run it with sudo" >&2; exit 1; }
uid=$(id -u "$t") || exit 1
cd /

# The command runs in the manager's own container, with the same writers, zone and model as the nightly job.
weekly() {
  runuser -u "$t" -- env XDG_RUNTIME_DIR=/run/user/$uid DOCKER_HOST=unix:///run/user/$uid/docker.sock docker exec manager sh -c \
    'umask 022; DIGEST_WRITERS=$MANAGER_DIGEST_WRITERS DIGEST_PREFIX=$MANAGER_DIGEST_PREFIX DIGEST_ZONE=$MANAGER_DIGEST_ZONE DIGEST_MODEL=$MANAGER_DIGEST_MODEL DIGEST_STATE=/state/git/digest.json exec node /app/src/cli.mjs "$@"' _ "$kind" "$@" </dev/null
}
pending() { local j; j=$(weekly due) || return 1; grep -oE '"date": *"[0-9-]+"' <<<"$j" | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}' | sort -u; }

pending >/dev/null || { echo "cannot list what is due: is the manager running, and does its release have $kind digests?" >&2; exit 1; }
while :; do
  if ! days=$(pending); then echo "cannot reach the manager; trying again in 10 minutes"; sleep 600; continue; fi
  [[ -n $days ]] || { echo "DONE: nothing left"; exit 0; }
  total=$(wc -l <<<"$days"); n=0; ok=0
  for d in $days; do
    n=$((n + 1)); start=$SECONDS
    if out=$(weekly now --date "$d" 2>&1); then ok=$((ok + 1)); echo "$d OK ($n of $total, $((SECONDS - start)) s)"
    else echo "$d FAILED ($n of $total), will retry: $(tr -s ' \n' ' ' <<<"$out" | tail -c 400)"; sleep 60; fi
  done
  (( ok > 0 )) || { echo "nothing succeeded in that pass; trying again in 10 minutes"; sleep 600; }
done
