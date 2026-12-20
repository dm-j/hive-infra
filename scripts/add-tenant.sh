#!/usr/bin/env bash
# Guided: create a tenant on a Hive host and end in a chat with its concierge. STATUS: NOT YET RUN ON A REAL MACHINE.
#
# Run it from a clone, as your normal user (the one with sudo), after scripts/install-host.sh:
#   bash scripts/add-tenant.sh          # a new tenant: asks its questions
#   bash scripts/add-tenant.sh NAME     # carry on with a tenant whose build or model key did not finish
# It asks for a read-only GitHub token only if the repositories cannot be read, and removes it again after the build.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
REPO=$PWD
export HIVE_INVENTORY=inventories/test-server/hosts.yml
SRC_BASE="${HIVE_SOURCE_BASE:-https://github.com/dm-j}"
CFG="$HOME/.config/hive-install"
TDIR=${HIVE_TENANTS_DIR:-/etc/hive/tenants.d}
TENANT=${1:-}   # not NAME: /etc/os-release sets that

say() { printf '\n== %s\n' "$*"; }
ok()  { printf '   ok: %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

echo "== Hive: add a tenant. Where the install has got to:  bash $REPO/scripts/install-hive.sh whereami"
[[ -t 0 && -t 1 ]] || die "this needs an interactive terminal (it asks questions)."
[[ $EUID -ne 0 ]] || die "run this as your normal user, not as root (and not with sudo in front)."
. /etc/os-release
[[ ${ID:-} == debian && ${VERSION_ID:-} == 13 ]] || die "this needs Debian 13; this is ${PRETTY_NAME:-unknown}."
command -v ansible-playbook >/dev/null && [[ -x /opt/hive/node/current/bin/node ]] || die "the host is not set up yet: run  bash scripts/install-host.sh  first."
{ sudo -n true 2>/dev/null || sudo -v; } || die "your user cannot use sudo."
mkdir -p "$CFG"

# This machine's settings, kept outside the repository (the same two files scripts/install-hive.sh writes).
if [[ ! -f $CFG/extra-vars.yml ]]; then
  cat >"$CFG/extra-vars.yml" <<YAML
# Written by add-tenant.sh. Your account is the admin; sources are fetched over HTTPS.
hive_operator_users: ["$USER"]
hive_source_base: "$SRC_BASE"
hive_home_timezone: "$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)"
YAML
  ok "$CFG/extra-vars.yml"
fi
printf 'HIVE_INVENTORY=%s\nHIVE_EXTRA_VARS=%s\n' "$HIVE_INVENTORY" "$CFG/extra-vars.yml" >"$CFG/hive.env"

# The git credential helper and its removal are the installer's own (one copy, tested by tests/gitcred.test.sh).
export GIT_TERMINAL_PROMPT=0
CRED_SYS=/etc/hive-install-git-credentials
CRED_USER="$HOME/.hive-install-git-credentials"
eval "$(sed -n '/^# >>> gitcred/,/^# <<< gitcred/p' scripts/install-hive.sh)"
trap remove_token EXIT

can_read() { git ls-remote "$SRC_BASE/$1.git" HEAD >/dev/null 2>&1; }
REPOS=(hive-nanoclaw PrefixRouter hive-vault-tools)
readable() { local r; for r in "${REPOS[@]}"; do can_read "$r" || return 1; done; }
if ! readable; then
  say "The code repositories are private: a read-only GitHub token is needed (removed again after the build)"
  read -r -s -p "   Paste the token (nothing shows), then Enter: " tok; echo
  [[ -n $tok ]] || die "no token given."
  touch "$CFG/used-token"   # before writing it, so a failure from here on still removes it
  ( umask 077; gitcred_body "$tok" >"$CRED_USER" )
  git config --global credential.helper "$(gitcred_helper "$CRED_USER")"
  gitcred_body "$tok" | sudo install -m 600 -o root -g root /dev/stdin "$CRED_SYS"
  sudo git config --system credential.helper "$(gitcred_helper "$CRED_SYS")"
  unset tok
  readable || die "the token cannot read all of: ${REPOS[*]}"
  ok "the token can read the repositories"
fi

tenants() { local f; for f in "$TDIR"/*.json; do [[ -e $f ]] && basename "$f" .json; done; return 0; }
if [[ -n $TENANT && -f $TDIR/$TENANT.json ]]; then
  say "Carrying on with $TENANT: building what is not built yet"
  scripts/hive apply || die "the build failed (a download may have stalled): run  bash scripts/add-tenant.sh $TENANT  again."
else
  before=$(tenants)
  HIVE_NO_ONBOARD=1 scripts/hive tenant add ${TENANT:+"$TENANT"} || die "the tenant was not finished (see above). If its name now shows in  scripts/hive tenant list , run  bash scripts/add-tenant.sh NAME  to carry on."
  TENANT=$(comm -13 <(printf '%s\n' "$before") <(tenants) | head -n 1)
  [[ -n $TENANT ]] || exit 0   # nothing was created
fi
if ! id -u "$TENANT" >/dev/null 2>&1; then
  echo "$TENANT is declared but not built. Build it with:  bash scripts/add-tenant.sh $TENANT"
  exit 0
fi

remove_token
say "The model key, a check, then a chat with $TENANT's concierge"
HIVE_DEST="$REPO" exec bash scripts/install-hive.sh onboard "$TENANT"
