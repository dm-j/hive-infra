#!/usr/bin/env bash
# Versioned, verifiable installer checkpoints (sourced by install-hive.sh; tested by tests/checkpoint.test.sh).
#
# A checkpoint is a small file $CP_DIR/<name> holding the fingerprint of the INPUTS it was completed with. It counts as done only while
# the inputs are unchanged, so a changed declaration, updated code or a different tenant makes the step run again (reconciliation is
# idempotent) instead of being skipped by a blind marker. Files are written atomically and only AFTER the step succeeded: a step that
# fails or is interrupted leaves no checkpoint, and a re-run resumes there. Operator data is never touched here.
#
#   cp_fingerprint <schema> <input>...   print a sha256 over the schema label and the inputs (each input is a string)
#   cp_file_hash <path>                  sha256 of a file's content ("absent" if missing), for use as an input
#   cp_check <name> <fingerprint>        0 = done and current; 1 = never done; 2 = done for different inputs (stale)
#   cp_write <name> <fingerprint>        record the step as done for these inputs
#   cp_clear <name>                      forget a checkpoint (the operator's "do it again")
#   cp_migrate_legacy                    drop the old empty done-* markers (they carried no inputs, so they prove nothing)
#
# CP_DIR must be set by the caller (default: ~/.config/hive-install/checkpoints).

CP_DIR=${CP_DIR:-$HOME/.config/hive-install/checkpoints}

cp_file_hash() { if [[ -f $1 ]]; then sha256sum -- "$1" | cut -d' ' -f1; else echo absent; fi; }

cp_fingerprint() {
  local schema=$1; shift
  { printf 'schema=%s\n' "$schema"; local i; for i in "$@"; do printf '%s\n' "$i"; done; } | sha256sum | cut -d' ' -f1
}

cp_check() {
  local f=$CP_DIR/$1 want=$2 have
  [[ -f $f ]] || return 1
  have=$(sed -n 's/^fingerprint=//p' "$f" | head -n1)
  [[ -n $have && $have == "$want" ]] && return 0
  return 2
}

cp_write() {
  local f=$CP_DIR/$1 tmp
  mkdir -p "$CP_DIR"
  tmp=$(umask 077; mktemp "$CP_DIR/.$1.XXXXXX")
  printf 'fingerprint=%s\ncompleted=%s\n' "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$tmp"
  mv -f -- "$tmp" "$f"
}

cp_clear() { rm -f -- "$CP_DIR/$1"; }

cp_migrate_legacy() {
  local d=${CFG:-$HOME/.config/hive-install} f n=0
  for f in "$d"/done-*; do [[ -e $f ]] || continue; rm -f -- "$f"; n=$((n + 1)); done
  return 0
}
