#!/usr/bin/env bash
# Run: bash tests/export-local-changes.test.sh
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); X=$here/../scripts/export-local-changes.sh
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
fails=0; check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1 (want '$2', got '$3')"; fails=$((fails + 1)); fi; }
git init -q --bare -b main "$T/up.git"; git clone -q "$T/up.git" "$T/dev" 2>/dev/null
( cd "$T/dev" && echo one >a.txt && echo base >b.txt && git add . && git commit -qm base && git branch -M main && git push -q -u origin main 2>/dev/null )
git clone -q "$T/up.git" "$T/host" 2>/dev/null

bash "$X" "$T/host" "$T/o0" >/dev/null; check "clean checkout: exits 0" 0 $?
[[ ! -e $T/o0/uncommitted.patch ]]; check "clean checkout: no patch written" 0 $?

( cd "$T/host" && echo local >>a.txt && echo new >c.txt && echo more >>b.txt && git add b.txt && git commit -qm "local fix" && echo again >>a.txt )
bash "$X" "$T/host" "$T/o1" >"$T/o1.out"; check "changes: exits 0" 0 $?
ls "$T/o1/commits" | grep -q '^0001-local-fix'; check "local commit exported as a format-patch" 0 $?
grep -q '^+local' "$T/o1/uncommitted.patch" && grep -q 'new file mode' "$T/o1/uncommitted.patch" && grep -q '^+new' "$T/o1/uncommitted.patch"; check "tracked edit and untracked file are both in uncommitted.patch" 0 $?
grep -q '1 ahead, 0 behind' "$T/o1/STATUS.txt"; check "STATUS reports ahead/behind" 0 $?
[[ -z $(cd "$T/host" && git diff --cached --name-only) ]]; check "the checkout's index was not touched" 0 $?

# the export must reproduce the changes on a fresh checkout
git clone -q "$T/up.git" "$T/fresh" 2>/dev/null
( cd "$T/fresh" && git am -q "$T"/o1/commits/*.patch && git apply "$T/o1/uncommitted.patch" )
[[ $? -eq 0 && $(cat "$T/fresh/c.txt") == new && $(grep -c . "$T/fresh/a.txt") -eq 3 && $(grep -c . "$T/fresh/b.txt") -eq 2 ]]; check "commits then patch apply cleanly on a fresh clone" 0 $?

( cd "$T/host" && printf 'db_password = "hunter2hunter2"\n' >s.conf )
bash "$X" "$T/host" "$T/o2" >/dev/null 2>"$T/o2.err"; check "secret-looking content: exit 3" 3 $?
grep -q 'uncommitted.patch: line' "$T/o2.err"; check "names the file and lines" 0 $?
! grep -q hunter2 "$T/o2.err"; check "never prints the match" 0 $?
bash "$X" "$T/nope" "$T/o3" >/dev/null 2>&1; check "not a repo: exit 2" 2 $?
exit $((fails > 0))
