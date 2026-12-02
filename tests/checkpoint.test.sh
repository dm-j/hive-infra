#!/usr/bin/env bash
# Tests for scripts/lib/checkpoint.sh. Run: bash tests/checkpoint.test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export CFG=$T/cfg CP_DIR=$T/cfg/checkpoints; mkdir -p "$CFG"
. "$here/../scripts/lib/checkpoint.sh"
fails=0
expect() { # description expected_rc actual_rc
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1 (want rc $2, got $3)"; fails=$((fails + 1)); fi
}
rc() { "$@"; echo $?; }

fp1=$(cp_fingerprint build/1 tenant=a commit=111)
fp2=$(cp_fingerprint build/1 tenant=a commit=222)
fp3=$(cp_fingerprint build/2 tenant=a commit=111)
[[ $fp1 != "$fp2" && $fp1 != "$fp3" && $fp1 == "$(cp_fingerprint build/1 tenant=a commit=111)" ]]; expect "fingerprint: stable, sensitive to inputs and schema" 0 $?

cp_check build "$fp1"; expect "never done: rc 1" 1 $?
cp_write build "$fp1"; cp_check build "$fp1"; expect "done for same inputs: rc 0" 0 $?
cp_check build "$fp2"; expect "changed inputs (commit): stale rc 2" 2 $?
cp_check build "$fp3"; expect "changed schema: stale rc 2" 2 $?

printf 'x' >"$T/f"; h1=$(cp_file_hash "$T/f"); printf 'y' >"$T/f"; h2=$(cp_file_hash "$T/f")
[[ $h1 != "$h2" && $(cp_file_hash "$T/none") == absent ]]; expect "file hash: content-sensitive, absent handled" 0 $?

: >"$CP_DIR/empty"; cp_check empty "$fp1"; expect "empty/legacy-style file never counts as done" 2 $?
cp_write k "$fp1"; [[ -z $(ls -A "$CP_DIR" | grep '^\.k\.') ]]; expect "no temp file left behind (atomic write)" 0 $?

cp_clear build; cp_check build "$fp1"; expect "clear forgets the step" 1 $?
touch "$CFG/done-build" "$CFG/done-key"; cp_migrate_legacy; [[ ! -e $CFG/done-build && ! -e $CFG/done-key ]]; expect "legacy done-* markers removed" 0 $?
[[ -f $CP_DIR/k ]]; expect "migration leaves real checkpoints alone" 0 $?
exit $((fails > 0))
