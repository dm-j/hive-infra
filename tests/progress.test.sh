#!/usr/bin/env bash
# Tests for the heartbeat/stream block of scripts/install-hive.sh (extracted from the real script). Run: bash tests/progress.test.sh
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
LOG=$T/log; : >"$LOG"
ok()  { :; }
die() { echo "DIE: $*"; return 1; }
eval "$(sed -n '/^# >>> progress/,/^# <<< progress/p' "$here/../scripts/install-hive.sh")"
HB_INTERVAL=1
fails=0
check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1 (want '$2', got '$3')"; fails=$((fails + 1)); fi; }

out=$(stream bash -c 'echo "PLAY [all] ****"; echo "TASK [a thing] *****"; sleep 3; echo "fatal: x [ERROR]: boom happened"; echo plain; exit 3'); rc=$?
check "stream keeps the command's exit status through the pipe" 3 "$rc"
grep -q '^   \.\.\. PLAY \[all\]$' <<<"$out"; check "PLAY heading shown, trailing stars trimmed" 0 $?
grep -q '^   \.\.\. TASK \[a thing\]$' <<<"$out"; check "TASK heading shown" 0 $?
grep -q '^   ERROR: boom happened' <<<"$out"; check "[ERROR]: matched anywhere in the line" 0 $?
grep -q 'still working' <<<"$out"; check "heartbeat appears during a quiet stretch" 0 $?
grep -q 'finished after 0m03s (exit 3)' <<<"$out"; check "elapsed time and exit status reported" 0 $?
! grep -q '^plain' <<<"$out"; check "ordinary lines stay off the screen" 0 $?
grep -q '^plain' "$LOG"; check "...but the unfiltered output is in the log" 0 $?

t0=$SECONDS; out=$(stream true); rc=$?
check "a quick success returns 0" 0 "$rc"
[[ $((SECONDS - t0)) -lt 3 ]]; check "no waiting on the heartbeat after the command ends" 0 $?
[[ -z ${HB_PID:-} ]]; check "heartbeat process cleaned up" 0 $?

( run "quiet step" bash -c 'sleep 2; echo to-log' ) >"$T/run.out" 2>&1; rc=$?
check "run: success" 0 "$rc"; grep -q 'still working' "$T/run.out"; check "run: heartbeat too" 0 $?
( run "bad step" false ) >"$T/run2.out" 2>&1; rc=$?
check "run: failure dies" 1 "$rc"
# The installer runs under set -e: a killed heartbeat makes wait return 143, which must not end the script.
( set -e; run "under set -e" bash -c 'sleep 2'; stream bash -c 'sleep 2; echo PLAY x'; echo reached-end ) >"$T/sete.out" 2>&1; rc=$?
check "run and stream survive set -e" 0 "$rc"
grep -q reached-end "$T/sete.out"; check "the script goes on after run and stream under set -e" 0 $?
exit $((fails > 0))
