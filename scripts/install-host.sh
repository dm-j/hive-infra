#!/usr/bin/env bash
# Set up the HOST alone on a fresh Debian 13 machine: base packages (tmux, ...), Tailscale, Node.js, Claude Code, the Syncthing package and
# weekly package upgrades. No tenant, no provider key. STATUS: NOT YET RUN ON A REAL MACHINE.
#
# Run it from a clone, as your normal user (the one with sudo):   bash scripts/install-host.sh
# Safe to run again. What it installs is declared in playbooks/host.yml; versions are the repository's pins.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export HIVE_INVENTORY="${HIVE_INVENTORY:-inventories/test-server/hosts.yml}"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\nFix that, then run this script again.\n' "$*" >&2; exit 1; }

[[ -t 0 && -t 1 ]] || die "this needs an interactive terminal (it asks questions)."
[[ $EUID -ne 0 ]] || die "run this as your normal user, not as root (and not with sudo in front)."
. /etc/os-release
[[ ${ID:-} == debian && ${VERSION_ID:-} == 13 ]] || die "this needs Debian 13; this is ${PRETTY_NAME:-unknown}."
{ sudo -n true 2>/dev/null || sudo -v; } || die "your user cannot use sudo."
# keep sudo's password cached for the whole run
( while kill -0 $$ 2>/dev/null; do sudo -n true 2>/dev/null; sleep 50; done ) &

if ! command -v git >/dev/null || ! command -v ansible-playbook >/dev/null; then
  say "Installing git and ansible"
  { sudo apt-get update && sudo apt-get install -y git ansible-core; } || die "could not install git and ansible."
fi

echo "== Hive host setup. Where the install has got to:  bash $(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/install-hive.sh whereami"
say "Rehearsal: what would change (nothing is changed yet)"
scripts/hive host-dryrun || die "the rehearsal failed (see above)."
read -r -p "Type 'build' to go ahead: " answer
[[ $answer == build ]] || { echo "Nothing was changed."; exit 0; }
HIVE_YES=1 scripts/hive host-apply || die "the build failed (a download may have stalled: running again is safe)."

if command -v tailscale >/dev/null && ! sudo tailscale status >/dev/null 2>&1; then
  say "Joining your tailnet: open the address below in a browser and approve this machine (Ctrl+C to leave it for later)"
  trap 'echo; echo "   Skipped."' INT
  sudo tailscale up || echo "   Not joined. Later: sudo tailscale up"
  trap - INT
fi

say "Checking"
scripts/hive host-verify || die "verification failed (see above)."

say "Done. Next: bash scripts/add-tenant.sh for a tenant; run 'claude' and sign in. Updates run weekly; by hand: sudo hive-os-update"
