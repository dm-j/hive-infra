#!/usr/bin/env bash
# Tests for the read-only git credential helper block of scripts/install-hive.sh (extracted from the real script). Run: bash tests/gitcred.test.sh
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
eval "$(sed -n '/^# >>> gitcred/,/^# <<< gitcred/p' "$here/../scripts/install-hive.sh")"
export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
F=$T/creds; gitcred_body 'tok en$1"x' >"$F"; before=$(sha256sum <"$F")
H=$(gitcred_helper "$F")
fails=0
check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1 (want '$2', got '$3')"; fails=$((fails + 1)); fi; }
fill() { printf 'protocol=https\nhost=%s\n\n' "$1" | git -c credential.helper= -c "credential.helper=$H" credential fill 2>/dev/null; }

out=$(fill github.com); rc=$?
check "answers for github.com" 0 "$rc"
grep -qx 'username=x-access-token' <<<"$out"; check "gives the username" 0 $?
grep -qxF 'password=tok en$1"x' <<<"$out"; check "gives the token verbatim (spaces, \$, quotes survive)" 0 $?
fill gitlab.com >/dev/null; [[ $? -ne 0 ]]; check "stays silent for any other host (no prompt: fails)" 0 $?
printf 'protocol=https\nhost=github.com\nusername=x-access-token\npassword=NEW\n\n' | git -c credential.helper= -c "credential.helper=$H" credential approve
check "approve (the 'store' step) succeeds quietly" 0 $?
printf 'protocol=https\nhost=github.com\n\n' | git -c credential.helper= -c "credential.helper=$H" credential reject
[[ $(sha256sum <"$F") == "$before" ]]; check "approve/reject never write: file unchanged" 0 $?
[[ ! -e $F.lock ]]; check "no .lock file is ever taken" 0 $?
chmod a-w "$T" 2>/dev/null; fill github.com >/dev/null; check "works from a read-only directory (no write needed)" 0 $?
chmod u+w "$T" 2>/dev/null
exit $((fails > 0))
