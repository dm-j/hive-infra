#!/usr/bin/env bash
# The one file on the setup USB stick. It gets the LATEST Hive code from GitHub (never a stale copy) and hands over to the installer.
#   On the freshly installed Debian 13 machine, as your normal user (not root), with the network up:
#       sudo mount /dev/sdb1 /mnt          (the stick; the name may differ: `lsblk` shows it)
#       bash /mnt/hive-bootstrap.sh
# What it does: checks the machine, installs git, asks for the read-only GitHub token (hidden; kept in root/user-only files and removed again when the
# install finishes), clones or updates ~/hive-infra from GitHub, copies a saved setup from the stick (a folder named `seed` beside this file) to
# ~/.config/hive-install/seed, and runs scripts/install-hive.sh, which asks the rest (your details) and builds the host and the first tenant.
# Safe to run again. The stick can carry, beside this file: `seed/` (your own router file and settings, no secrets), `transcripts/` (converted old
# history to copy into the new tenant's vault: docs/transcripts-import.md). Nothing secret belongs on the stick.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SRC_BASE="${HIVE_SOURCE_BASE:-https://github.com/dm-j}"
DEST="${HIVE_DEST:-$HOME/hive-infra}"
CFG="$HOME/.config/hive-install"
CRED_SYS=/etc/hive-install-git-credentials
CRED_USER="$HOME/.hive-install-git-credentials"
say() { printf '\n== %s\n' "$*"; }
ok()  { printf '   ok: %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
# The same credential helper install-hive.sh uses (it can only answer for github.com, never store).
gitcred_helper() { printf '!f() { [ "$1" = get ] || exit 0; while IFS= read -r l; do [ "$l" = host=github.com ] && h=1; done; [ -n "$h" ] && cat %s; }; f' "$1"; }
gitcred_body() { printf 'username=x-access-token\npassword=%s\n' "$1"; }

echo "== Hive bootstrap: stage 1 of 2 (get sudo, git and the code). Stage 2, the installer, starts by itself at the end."
echo "   Where the install has got to, at any time:  bash ~/hive-infra/scripts/install-hive.sh whereami   (once the code is here)"
say "Checking this machine"
[[ -t 0 && -t 1 ]] || die "run this in a normal terminal (it asks questions)."
[[ $EUID -ne 0 ]] || die "run this as your normal user, not as root and not with sudo in front."
. /etc/os-release
[[ ${ID:-} == debian && ${VERSION_ID:-} == 13 ]] || die "this needs Debian 13; this is ${PRETTY_NAME:-unknown}."
if ! command -v sudo >/dev/null || ! { sudo -n true 2>/dev/null || sudo -v; }; then
  cat >&2 <<MSG

STOPPED: your user cannot use sudo (it may not be installed: a Debian installed with a root password does not have it).
Fix it once, as root (you need the root password), then log out and back in as $USER and run this script again:

    su -
    apt-get update && apt-get install -y sudo git curl && usermod -aG sudo $USER
    exit
    exit

MSG
  exit 1
fi
getent hosts github.com >/dev/null || die "cannot reach github.com: check the network."
ok "Debian 13, sudo works, the network works (user: $USER)"
mkdir -p "$CFG"; chmod 700 "$CFG"

say "git"
command -v git >/dev/null || sudo apt-get install -y git >/dev/null
ok "git is installed"

say "Remote login (ssh), so you can carry on from your own PC"
if ! dpkg -s openssh-server >/dev/null 2>&1; then sudo apt-get install -y openssh-server >/dev/null; fi
sudo systemctl enable --now ssh >/dev/null 2>&1 || true
# Public keys only. A private key must never be on the stick or typed here.
KEYRE='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9]+|sk-ssh-ed25519@openssh.com) '
add_keys() {   # reads lines on stdin; adds each public-key line not already allowed; prints how many were added
  mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"; touch "$HOME/.ssh/authorized_keys"; chmod 600 "$HOME/.ssh/authorized_keys"
  local k n=0
  while IFS= read -r k; do
    k=${k%$'\r'}
    [[ $k =~ $KEYRE ]] || continue
    grep -qxF "$k" "$HOME/.ssh/authorized_keys" || { printf '%s\n' "$k" >>"$HOME/.ssh/authorized_keys"; n=$((n+1)); }
  done
  echo "$n"
}
if [[ -f $HERE/authorized_keys ]]; then
  if grep -q 'PRIVATE KEY' "$HERE/authorized_keys"; then die "authorized_keys on the stick holds a PRIVATE key. Remove it from the stick and use a copy of the .pub file instead."; fi
  ok "your public key(s) from the stick are allowed to log in ($(add_keys <"$HERE/authorized_keys") added)"
fi
# No key yet (no stick, or a different PC): offer to take one now, so a remote helper or your own PC can log in without the keyboard.
if [[ -t 0 ]] && ! grep -qE "$KEYRE" "$HOME/.ssh/authorized_keys" 2>/dev/null; then
  echo "   Optional: let your own PC log in with a key (no password). Paste ONE public key line (it starts with ssh-ed25519), or your GitHub"
  echo "   user name (its published keys are used), or just press Enter to skip. Never a private key."
  read -r -p "   public key or GitHub name: " answer || answer=""
  answer=${answer%$'\r'}
  if [[ -z $answer ]]; then echo "   skipped."
  elif [[ $answer == *"PRIVATE KEY"* ]]; then echo "   That is a private key. Not used. Keep it secret and never paste it anywhere; revoke it if it was shown."
  elif [[ $answer =~ $KEYRE ]]; then ok "key added ($(printf '%s\n' "$answer" | add_keys) new)"
  elif [[ $answer =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,37}[A-Za-z0-9])?$ ]]; then
    keys=$(curl -fsS --max-time 15 "https://github.com/$answer.keys" 2>/dev/null || true)
    if [[ -n $keys ]]; then ok "$answer's published GitHub keys added ($(printf '%s\n' "$keys" | add_keys) new)"; else echo "   No keys found for '$answer' on GitHub (or no network). Skipped."; fi
  else echo "   Not recognised as a public key or a GitHub name. Skipped."; fi
fi
if systemctl is-active --quiet ssh; then
  ok "the ssh server is running"
  ips=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' | grep -v '^100\.' | paste -sd' ' -)
  for ip in $ips; do echo "      from your PC, on the same network:  ssh $USER@$ip"; done
  [[ -n $ips ]] || echo "      (no address yet: is the network up? 'ip addr' shows it)"
else
  echo "   WARNING: the ssh server did not start; carry on at this keyboard." >&2
fi

export GIT_TERMINAL_PROMPT=0
can_read() { git ls-remote "$SRC_BASE/$1.git" HEAD >/dev/null 2>&1; }
# A token is asked for only when at least one of the four repositories cannot be read without it (they may be public or private, and may change).
private_repos=""; for r in hive-infra hive-nanoclaw hive-vault-tools PrefixRouter; do can_read "$r" || private_repos="$private_repos $r"; done
if [[ -n $private_repos ]]; then
  say "Not readable without a token:$private_repos"
  echo "   A read-only GitHub token is needed for those. (If you thought they were public, check their visibility on GitHub and run this again.)"
  tok=""; read -r -s -p "   Paste the GitHub token (nothing shows), then Enter: " tok; echo
  [[ -n $tok ]] || die "no token given."
  ( umask 077; gitcred_body "$tok" >"$CRED_USER" )
  git config --global credential.helper "$(gitcred_helper "$CRED_USER")"
  gitcred_body "$tok" | sudo install -m 600 -o root -g root /dev/stdin "$CRED_SYS"
  sudo git config --system credential.helper "$(gitcred_helper "$CRED_SYS")"
  unset tok
  for r in $private_repos; do can_read "$r" || die "the token cannot read $r (it must allow read access to the Hive repositories)."; done
  touch "$CFG/used-token"       # install-hive.sh removes the token when it finishes
  ok "the token works"
else
  ok "all four repositories are readable without a token"
fi

say "Getting the latest Hive code"
if [[ -d $DEST/.git ]]; then git -C "$DEST" pull --ff-only; else git clone "$SRC_BASE/hive-infra.git" "$DEST"; fi
ok "$DEST is at $(git -C "$DEST" log -1 --format='%h %s')"

if [[ -d $HERE/seed ]]; then
  rm -rf "$CFG/seed"; cp -r "$HERE/seed" "$CFG/seed"; chmod -R go-rwx "$CFG/seed"
  ok "your saved setup was copied to $CFG/seed (the installer offers to apply it to the first tenant)"
fi
if [[ -d $HERE/templates ]]; then
  # Private agent templates (an owner's own persona), kept on the machine outside every repository; the installer points hive_nanoclaw_templates_src at them.
  mkdir -p "$HOME/hive-private"; rm -rf "$HOME/hive-private/nanoclaw-templates"; cp -r "$HERE/templates" "$HOME/hive-private/nanoclaw-templates"; chmod -R go-rwx "$HOME/hive-private"
  ok "private agent templates copied to ~/hive-private/nanoclaw-templates"
fi
if [[ -d $HERE/transcripts ]]; then
  mkdir -p "$HOME/hive-import"; cp -r "$HERE/transcripts/." "$HOME/hive-import/"
  ok "converted history copied to ~/hive-import (copy it into the tenant's vault after the tenant exists: docs/transcripts-import.md)"
fi

say "Handing over to the installer"
exec bash "$DEST/scripts/install-hive.sh"
