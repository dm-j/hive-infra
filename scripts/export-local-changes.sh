#!/usr/bin/env bash
# Collect every local change in a deployed checkout so it can be reviewed and moved upstream from a writable development checkout.
# Read-only on the checkout (no fetch, no index change). The deployment host's token is read-only by design; fixes made there must travel
# as a patch, not as a push.
#
#   scripts/export-local-changes.sh [checkout-dir] [out-dir]     default: current directory, ./local-changes-export
#
# Writes into out-dir (mode 0700; files 0600):
#   uncommitted.patch   tracked edits (git diff HEAD) plus every untracked, not-ignored file as a new-file patch
#   commits/*.patch     local commits not on the upstream branch (git format-patch), when an upstream is set
#   STATUS.txt          branch, HEAD, upstream, ahead/behind, git status
# Apply on the development checkout:  git am commits/*.patch ; git apply --index uncommitted.patch
# Warns (by file and line, never printing the match) when the patch looks like it contains a secret: read it before it leaves the host.
set -euo pipefail
repo=${1:-.}; out=${2:-./local-changes-export}
git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || { echo "not a git checkout: $repo" >&2; exit 2; }
repo=$(cd "$repo" && pwd)
mkdir -p "$out"; chmod 700 "$out"; out=$(cd "$out" && pwd)
rm -rf "$out/commits" "$out/uncommitted.patch" "$out/STATUS.txt"
umask 077
g() { git -C "$repo" "$@"; }

up=$(g rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)
{
  echo "checkout: $repo"; echo "branch:   $(g rev-parse --abbrev-ref HEAD)"; echo "HEAD:     $(g rev-parse HEAD)"
  if [[ -n $up ]]; then echo "upstream: $up ($(g rev-parse "$up")) [as of the last fetch]"; echo "ahead/behind: $(g rev-list --left-right --count "HEAD...$up" | awk '{print $1 " ahead, " $2 " behind"}')"
  else echo "upstream: none set (local commits cannot be separated; format-patch skipped)"; fi
  echo; g status --short
} >"$out/STATUS.txt"

{ g diff HEAD --binary
  while IFS= read -r -d '' f; do
    # --no-index exits 1 when the files differ, which is the point here.
    (cd "$repo" && git diff --no-index --binary -- /dev/null "$f") || true
  done < <(g ls-files --others --exclude-standard -z)
} >"$out/uncommitted.patch"
[[ -s $out/uncommitted.patch ]] || rm -f "$out/uncommitted.patch"

ncommits=0
if [[ -n $up ]] && [[ $(g rev-list --count "$up..HEAD") -gt 0 ]]; then
  g format-patch --quiet -o "$out/commits" "$up..HEAD"; ncommits=$(ls "$out/commits" | wc -l)
fi

echo "exported to $out:"
[[ -f $out/uncommitted.patch ]] && echo "  uncommitted.patch ($(grep -c '^diff --git' "$out/uncommitted.patch") file(s))" || echo "  no uncommitted changes"
echo "  commits: $ncommits"; echo "  STATUS.txt"

pat='-----BEGIN [A-Z ]*PRIVATE KEY-----|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(password|passwd|secret|token|api[_-]?key)[[:space:]]*[:=][[:space:]]*.?[^[:space:]$"{]{8,}'
hits=$(grep -rnEi --binary-files=without-match -l -e "$pat" "$out" 2>/dev/null || true)
if [[ -n $hits ]]; then
  echo; echo "WARNING: these exported files contain text that looks like a secret. Read them (and remove it) before moving them off this machine:" >&2
  while IFS= read -r f; do echo "  ${f#$out/}: line(s) $(grep -nEi -e "$pat" "$f" | cut -d: -f1 | paste -sd, -)" >&2; done <<<"$hits"
  exit 3
fi
