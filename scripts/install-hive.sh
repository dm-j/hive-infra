#!/usr/bin/env bash
# From a fresh Debian 13 machine to a conversing concierge agent, in one guided run.
# STATUS: written 2026-11-25, NOT YET RUN ON A BLANK MACHINE (docs/blank-to-agent.md says so too).
#
# Run it as the machine's normal user (the one with sudo), never as root:
#   bash install-hive.sh            # or: bash scripts/install-hive.sh from a clone
#
# Safe to run again: every step checks first and skips what is done; a failure stops with one plain message.
# Its settings are kept OUT of the repository in ~/.config/hive-install/ so updating never conflicts.
# Secrets: the only secret (your model provider key) is typed in the dashboard and at a hidden prompt, never here.
#
# Shape borrowed from NanoClaw's own setup (nanoclaw.sh): a bash front that installs only what the real tool needs, then hands over,
# with a progress line per step on screen and the full output kept in a log (~/.config/hive-install/install.log).
set -euo pipefail

REPO_URL="${HIVE_REPO_URL:-https://github.com/dm-j/hive-infra.git}"
SRC_BASE="${HIVE_SOURCE_BASE:-https://github.com/dm-j}"
DEST="${HIVE_DEST:-$HOME/hive-infra}"
CFG="$HOME/.config/hive-install"
LOG="$CFG/install.log"
mkdir -p "$CFG"; : >>"$LOG"

say()  { printf '\n== %s\n' "$*"; printf '%s\t%s\n' "$(date '+%F %T')" "$*" >>"$CFG/steps.log" 2>/dev/null || true; }   # steps.log: what `whereami` reports
ok()   { printf '   ok: %s\n' "$*"; }
die()  { printf '%s\tSTOPPED: %s\n' "$(date '+%F %T')" "$*" >>"$CFG/steps.log" 2>/dev/null || true; printf '\nSTOPPED: %s\nThe full output is in %s\nFix that, then run this script again: it carries on where it stopped.\n' "$*" "$LOG" >&2; exit 1; }
warn() { printf '   WARNING: %s
' "$*" >&2; }
# Always run the latest code: when started from the clone, fetch the current branch first and, if it moved, start the new copy of this script.
# (One function, so bash has read all of it before the file on disk changes.) Skipped: HIVE_NO_UPDATE=1; local edits; no network; a script outside the clone.
self_update() {
  [[ ${HIVE_NO_UPDATE:-} == 1 || ${HIVE_UPDATED:-} == 1 || ${1:-} == *whereami ]] && return 0
  local here before after
  here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  [[ -d $here/.git ]] || return 0
  git -C "$here" diff --quiet HEAD 2>/dev/null || { echo "   (not updating: this copy has local changes)"; return 0; }
  before=$(git -C "$here" rev-parse HEAD)
  timeout 60 git -C "$here" pull --ff-only -q 2>/dev/null || { echo "   (could not fetch the latest code; carrying on with this copy)"; return 0; }
  after=$(git -C "$here" rev-parse HEAD)
  [[ $before == "$after" ]] && return 0
  echo "   updated to the latest code ($(git -C "$here" log -1 --format=%h)); starting it"
  HIVE_UPDATED=1 exec bash "$here/scripts/install-hive.sh" "$@"
}
self_update "$@"
# >>> progress (tests/progress.test.sh extracts this block)
# Long steps show a heartbeat every HB_INTERVAL seconds, so a quiet download or build is never mistaken for a hang.
HB_INTERVAL=${HB_INTERVAL:-30}
hb_start() {
  local t0=$SECONDS p=$$
  ( while kill -0 "$p" 2>/dev/null; do
      sleep "$HB_INTERVAL" >/dev/null 2>&1 </dev/null
      kill -0 "$p" 2>/dev/null || break
      e=$((SECONDS - t0)); printf '   ... still working (%dm%02ds so far)\n' $((e / 60)) $((e % 60))
    done ) &
  HB_PID=$!
}
hb_stop() { if [[ -n ${HB_PID:-} ]]; then kill "$HB_PID" 2>/dev/null || true; wait "$HB_PID" 2>/dev/null || true; HB_PID=; fi; return 0; }
# Runs a long command with its full output kept in the log and a live progress view on screen: one line per PLAY/TASK and any error.
# pipefail (set above) keeps the command's own exit status through the pipe.
export ANSIBLE_NOCOLOR=1 PYTHONUNBUFFERED=1
stream() {
  local rc=0 t0=$SECONDS
  hb_start
  "$@" 2>&1 | tee -a "$LOG" | awk '/^(PLAY|TASK) / {sub(/ +[*]+ *$/, ""); print "   ... " $0; fflush()}
    index($0,"[ERROR]:")>0 {print "   ERROR: " substr($0,index($0,"[ERROR]:")+9); fflush()}
    # the failing task result is shown too (Ansible honours no_log, so secrets are not in it)
    /^(fatal|failed): \[/ {print "   FAILED: " substr($0,1,600); fflush()}' || rc=$?
  hb_stop
  printf '   ... finished after %dm%02ds (exit %d)\n' $(((SECONDS - t0) / 60)) $(((SECONDS - t0) % 60)) "$rc"
  return $rc
}
run() { local what=$1; shift; printf '   ... %s\n' "$what"; hb_start; if "$@" >>"$LOG" 2>&1; then hb_stop; ok "$what"; else hb_stop; die "$what failed"; fi; }
# <<< progress
ask()  { local a; read -r -p "$1 " a || a=""; printf '%s' "$a"; }

[[ ${1:-} == --help || ${1:-} == -h ]] && { sed -n 2,13p "$0"; echo "   bash install-hive.sh whereami            # the furthest step reached on this machine, and what to do next (changes nothing)"; echo "   bash install-hive.sh chat [tenant]       # only talk to a tenant's agent (after a finished install)"; echo "   bash install-hive.sh onboard <tenant>    # a tenant's model key and first chat (scripts/hive tenant add offers this)"; exit 0; }
MODE=${1:-install}; TENANT=${2:-}
# The facts, ticked. Used by whereami and by the banner at the start of a run.
where_facts() {
  echo; echo "Facts:"
  yn() { if eval "$2" >/dev/null 2>&1; then printf '   [x] %s\n' "$1"; else printf '   [ ] %s\n' "$1"; fi; }
  yn "the code is in $DEST" "[[ -d $DEST/.git ]]"
  yn "settings written ($CFG/extra-vars.yml)" "[[ -f $CFG/extra-vars.yml ]]"
  yn "Tailscale installed" "command -v tailscale"
  yn "Tailscale joined" "tailscale status --json | grep -q '\"BackendState\": *\"Running\"'"
  yn "machine built (build checkpoint)" "[[ -f $CFG/checkpoints/build ]]"
  yn "a tenant is declared (/etc/hive/tenants.d)" "ls /etc/hive/tenants.d/*.json"
  yn "model key proved with a real request (key checkpoint)" "[[ -f $CFG/checkpoints/key ]]"
}
# Every run starts by saying where it is (the full report is:  bash install-hive.sh whereami).
where_banner() {
  echo "== Hive installer. Where you are:"
  if [[ -s $CFG/steps.log ]]; then printf '   last step reached: %s\n' "$(tail -1 "$CFG/steps.log" | tr '\t' ' ')"; else echo "   first run on this machine"; fi
  where_facts | sed -n '3,$p'
  echo "   (the full report, changing nothing:  bash $DEST/scripts/install-hive.sh whereami)"
}
# whereami: the furthest step this installer has reached on this machine, and what to do next. Changes nothing and needs no sudo.
if [[ $MODE == whereami || $MODE == --whereami || $MODE == -whereami ]]; then
  echo "Where this install is (read-only)"
  if [[ -s $CFG/steps.log ]]; then
    echo; echo "Last steps reached (newest last):"; tail -8 "$CFG/steps.log" | sed 's/^/   /'
    last=$(tail -1 "$CFG/steps.log")
    if [[ $last == *STOPPED:* ]]; then echo; echo "It stopped there. Run it again; it carries on:  bash $DEST/scripts/install-hive.sh"; fi
  else echo "   (nothing yet: the installer has not run on this machine)"; fi
  where_facts
  echo; echo "Next:  bash $DEST/scripts/install-hive.sh    (it skips what is done)"
  exit 0
fi
CRED_SYS=/etc/hive-install-git-credentials
CRED_USER="$HOME/.hive-install-git-credentials"
# >>> gitcred (tests/gitcred.test.sh extracts this block)
# A credential helper that can only ANSWER, never store. git's own "store" helper rewrites its file (taking a .lock) after every successful
# login, which fails for any account that cannot write there; this one answers `get` for github.com and ignores everything else.
gitcred_helper() { printf '!f() { [ "$1" = get ] || exit 0; while IFS= read -r l; do [ "$l" = host=github.com ] && h=1; done; [ -n "$h" ] && cat %s; }; f' "$1"; }
gitcred_body() { printf 'username=x-access-token\npassword=%s\n' "$1"; }
remove_token() {
  [[ -f $CFG/used-token ]] || return 0
  rm -f "$HOME/.git-credentials" "$CRED_USER"; git config --global --unset-all credential.helper 2>/dev/null || true
  sudo rm -f "$CRED_SYS"; sudo git config --system --unset-all credential.helper 2>/dev/null || true
  rm -f "$CFG/used-token"; ok "the GitHub token was removed from this machine"
}
# <<< gitcred

# Tenants are not part of the install: they are made on the running host (scripts/hive tenant add) and declared in /etc/hive/tenants.d.
tenants_declared() { local f; for f in /etc/hive/tenants.d/*.json; do [[ -e $f ]] && basename "$f" .json; done; return 0; }
resolve_tenant() {
  [[ -z $TENANT ]] || return 0
  local t n; t=$(tenants_declared); n=$(wc -w <<<"$t")
  if [[ $n == 0 ]]; then echo "There is no tenant on this machine yet. Create one with:  hive-add-tenant" >&2; exit 1
  elif [[ $n == 1 ]]; then TENANT=$t
  else TENANT=$(ask "Which tenant ($(echo $t))?"); fi
}

start_chat() {
  cd /
  if [[ -x /opt/hive/bin/hive-chat ]]; then
    exec sudo -u "$TENANT" -H /opt/hive/bin/hive-chat
  fi
  exec sudo -u "$TENANT" -H bash -c 'cd ~/nanoclaw && PATH=/opt/hive/node/current/bin:$PATH corepack pnpm run chat "hello"'
}

onboard_tenant() {
# Written only after a real request through the router succeeded (scripts/hive inference-check), never on the operator's word alone.
KEY_FP=$(cp_fingerprint key/3 "tenant=$TENANT")
if cp_check key "$KEY_FP"; then
  say "Provider key"; ok "a real request already succeeded for $TENANT (to check again: rm $CP_DIR/key)"
else
say "The one secret: your model provider key"
IP=$(hostname -I | awk '{print $1}')
# each tenant has its own OneCLI dashboard port
PORT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["stack"]["onecli_dashboard_port"])' "/etc/hive/tenants.d/$TENANT.json" 2>/dev/null || echo 10254)
cat <<MSG
   The agent needs a key from your model provider (Ollama Cloud). It goes into a safe box on this machine through a web page that
   only this machine can open, so you reach it through a tunnel from your Windows PC:

   1. On your Windows PC open PowerShell and run (it keeps running; leave the window open):
          ssh -L $PORT:127.0.0.1:$PORT $USER@$IP
   2. In your browser open:   http://127.0.0.1:$PORT
      Create the local account when it asks. On the Overview page copy the 'personal API key'.
   3. Back in this window you will paste that key at a hidden prompt (nothing shows as you paste), then press Enter.
   4. In the web page, add your Ollama key as a secret: exactly the steps in docs/blank-to-agent.md, Part 3 (in ~/hive-infra).
   Set a spending limit with your provider first.
MSG
ask "   Press Enter when the web page is open and you have copied the personal API key:" >/dev/null
"${H[@]}" prefixrouter-proxy "$TENANT" || die "could not register the inference agent"
ok "inference connected"
# The memory services (search, briefing, vault manager) need PrefixRouter's network, which exists only now: start them.
HIVE_YES=1 stream "${H[@]}" apply --tags vault-services "${EV[@]}" || warn "the memory services were not started (see the log). Later:  scripts/hive apply --tags vault-services"
ask "   Press Enter when the provider key is added in the web page:" >/dev/null
say "Checking the model really answers (one tiny request, a few tokens of your quota)"
skipped=""
until "${H[@]}" inference-check "$TENANT" 2>&1 | tee -a "$LOG"; do
  [[ $(ask "   Fix what it says above, then press Enter to try again (or type 'skip' to carry on without a working model):") == skip ]] && { skipped=1; break; }
done
if [[ -n $skipped ]]; then warn "no working model yet: the agent will not answer. Later run:  scripts/hive inference-check $TENANT"
else ok "the model answered a real request"; cp_write key "$KEY_FP"; fi
fi

say "Checking everything"
stream "${H[@]}" verify "${EV[@]}" && ok "VERIFY: PASS" || die "verify did not pass (see the log for the first failing check)"
# The publication is only the generated owner summary, written into the tenant's concierge workspace (no secrets), so the installer confirms it itself.
echo "   Publishing the setup status for $TENANT into its concierge workspace."
if ! HIVE_YES=1 "${H[@]}" setup-status "$TENANT" --publish 2>&1 | tee -a "$LOG"; then
  warn "publishing the setup status failed (output above and in $LOG). Run it again later:  scripts/hive setup-status $TENANT --publish"
fi
# What verify says is still yours to do (it passes with these pending): shown now so it is not lost in the log.
pending=$(sed 's/\x1b\[[0-9;]*m//g' "$LOG" | awk '/Operator steps still pending:/{f=1;next} f&&/^  - /{print} f&&!/^  /{f=0}' | tail -n 6)
if [[ -n $pending ]]; then
  say "Still to do (yours)"
  printf '%s\n' "$pending"
  cat <<NOTE
   To run these commands later, in a terminal on this machine:
       cd $DEST && export HIVE_INVENTORY=inventories/test-server/hosts.yml
   The backup password: run  scripts/hive backup-key $TENANT  in your own terminal, store the password in your password manager (not in a file on
   this machine), then run  scripts/hive backup-key $TENANT --acknowledge. A backup nobody can open is no backup. (docs/blank-to-agent.md, "Afterwards")
NOTE
fi

remove_token

say "The Concierge is ready to work to finish setting up your tenant. If you'd like to create a new agent, just say so."
echo "   Say hello. Press Ctrl+D to leave; to talk to the concierge again later run:  hive-chat --concierge $TENANT"
start_chat
}

if [[ $MODE == chat ]]; then resolve_tenant; start_chat; fi
if [[ $MODE == onboard ]]; then
  [[ -n $TENANT ]] || die "usage: bash install-hive.sh onboard <tenant>"
  [[ -t 0 && -t 1 ]] || die "this needs an interactive terminal (it asks questions)."
  [[ -d $DEST/.git ]] || die "there is no Hive code at $DEST: run the installer first."
  cd "$DEST"
  . "$DEST/scripts/lib/checkpoint.sh"
  CP_DIR="$CFG/checkpoints"
  export HIVE_INVENTORY=inventories/test-server/hosts.yml
  H=(scripts/hive)
  EV=(-e "@$CFG/extra-vars.yml")
  onboard_tenant
fi
[[ $MODE == install || $MODE == chat || $MODE == onboard ]] || die "unknown mode '$MODE' (use install, chat or onboard)"

where_banner
say "Checking this machine"
[[ -t 0 && -t 1 ]] || die "this needs an interactive terminal (it asks questions). Run it in a normal login or SSH session, not piped or from a script."
export GIT_TERMINAL_PROMPT=0   # git must fail with a message, never wait on a hidden password prompt
[[ $EUID -ne 0 ]] || die "run this as your normal user, not as root (and not with sudo in front)."
. /etc/os-release
[[ ${ID:-} == debian && ${VERSION_ID:-} == 13 ]] || die "this needs Debian 13; this is ${PRETTY_NAME:-unknown}."
# Asked ONCE for the whole run: the password goes to a 0600 file in the runtime directory (memory-backed), shared with every scripts/hive this run
# starts (HIVE_SUDO_PWFILE), and shredded when the installer ends. Passwordless sudo needs none.
sudo_once() {
  sudo -n -k true 2>/dev/null && return 0
  local dir=${XDG_RUNTIME_DIR:-/run/user/$(id -u)} pw tries
  [[ -d $dir && -w $dir ]] || return 1
  SUDO_PWFILE=$(umask 077; mktemp "$dir/hive-sudo.XXXXXX")
  trap 'shred -u "$SUDO_PWFILE" 2>/dev/null || rm -f "$SUDO_PWFILE"' EXIT
  for tries in 1 2 3; do
    read -r -s -p "[sudo] password for $USER (asked once for the whole install): " pw <"${HIVE_TTY:-/dev/tty}" || return 1
    echo
    printf '%s\n' "$pw" >"$SUDO_PWFILE"; unset pw
    sudo -k
    if sudo -S -p '' -v <"$SUDO_PWFILE" 2>/dev/null; then export HIVE_SUDO_PWFILE=$SUDO_PWFILE; return 0; fi
    echo "   That password was not accepted." >&2
  done
  return 1
}
sudo_once || die "your user cannot use sudo (or the password was not accepted). In the Debian installer, leave the root password empty so the first user gets sudo."
getent hosts github.com >/dev/null || die "cannot reach github.com: check the network cable and the internet connection."
ok "Debian 13, sudo works, internet works (user: $USER)"
# Keep sudo's password cached for the whole run, so the later steps (whose output goes to the log) never stop on a hidden prompt.
( while kill -0 $$ 2>/dev/null; do sudo -n true 2>/dev/null; sleep 50; done ) &

say "Installing the two tools the rest needs"
if ! command -v git >/dev/null || ! command -v ansible-playbook >/dev/null; then
  run "apt: git and ansible-core" sudo apt-get install -y git ansible-core
else ok "git and ansible are already installed"; fi


# --- Private test: the repositories may be private. Then a read-only GitHub token (a "fine-grained personal access token", see the guide) is
# needed. It is typed at a hidden prompt, kept in two root-only files, and REMOVED again when the install finishes.
can_read() { GIT_TERMINAL_PROMPT=0 git ls-remote "$SRC_BASE/$1.git" HEAD >/dev/null 2>&1; }
if ! { can_read hive-infra && can_read hive-nanoclaw && can_read hive-vault-tools && can_read PrefixRouter; }; then
  say "These repositories are private: a read-only GitHub token is needed"
  tok=""; read -r -s -p "   Paste the GitHub token you were given (nothing shows), then Enter: " tok; echo
  [[ -n $tok ]] || die "no token given."
  ( umask 077; gitcred_body "$tok" >"$CRED_USER" )
  git config --global credential.helper "$(gitcred_helper "$CRED_USER")"
  gitcred_body "$tok" | sudo install -m 600 -o root -g root /dev/stdin "$CRED_SYS"
  sudo git config --system credential.helper "$(gitcred_helper "$CRED_SYS")"
  unset tok
  for r in hive-infra hive-nanoclaw hive-vault-tools PrefixRouter; do can_read "$r" || die "the token cannot read $r. Ask whoever gave it to you to check it covers that repository (read-only)."; done
  ok "the token can read all four repositories"
  touch "$CFG/used-token"
fi

say "Getting the Hive code"
if [[ -d $DEST/.git ]]; then
  run "updating $DEST" git -C "$DEST" pull --ff-only
else
  run "cloning into $DEST" git clone "$REPO_URL" "$DEST"
fi
cd "$DEST"
. "$DEST/scripts/lib/checkpoint.sh"
CP_DIR="$CFG/checkpoints"
cp_migrate_legacy   # the old empty done-* markers recorded no inputs; the idempotent steps below simply run once more

# Short commands (scripts/hive-do): hive-add-tenant, hive-chat, hive-verify, hive-install, hive-whereami, hive-commands.
for c in add-tenant chat verify update install whereami commands; do sudo ln -sfn "$DEST/scripts/hive-do" "/usr/local/bin/hive-$c"; done
ok "short commands are ready: hive-add-tenant, hive-chat --concierge TENANT, hive-verify, hive-update, hive-whereami (list: hive-commands)"

say "Writing this machine's settings (outside the repository)"
# A second machine of the owner's that serves models (Ollama for embeddings; a big local model for digests) is optional. Kept across runs: asked once.
embed_block=""
if [[ -f $CFG/extra-vars.yml ]] && grep -q '^hive_embed_remote:' "$CFG/extra-vars.yml"; then
  embed_block=$(sed -n '/^hive_embed_remote:/,$p' "$CFG/extra-vars.yml")
elif [[ ! -f $CFG/extra-vars.yml || ! -f $CFG/asked-model-machine ]]; then
  echo "   Optional: do you run a model server on another machine of yours (for example Ollama on your desktop, published over Tailscale with 'tailscale serve')?"
  echo "   It serves search embeddings and, later, heavy digest models. Leave the address empty if you do not."
  emb_url=${HIVE_EMBED_URL:-}; [[ -n $emb_url || ! -t 0 ]] || read -r -p "   Its https address (for example https://desktop.your-tailnet.ts.net), or Enter for none: " emb_url
  if [[ -n $emb_url ]]; then
    [[ $emb_url =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || die "that is not an address like https://name.tailnet.ts.net (no path, no spaces)."
    emb_addr=${HIVE_EMBED_ADDRESS:-}; [[ -n $emb_addr ]] || read -r -p "   Its Tailscale address (the 100.x.y.z number; containers cannot resolve tailnet names): " emb_addr
    [[ $emb_addr =~ ^100\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "that is not a Tailscale address (100.x.y.z)."
    emb_model=${HIVE_EMBED_MODEL:-embeddinggemma:300m}; [[ $emb_model =~ ^[A-Za-z0-9._:-]+$ ]] || die "the model name has odd characters."
    embed_block=$(printf 'hive_embed_remote:\n  url: "%s"\n  model: "%s"\n  address: "%s"' "$emb_url" "$emb_model" "$emb_addr")
  fi
  : >"$CFG/asked-model-machine"
fi
templates_line=""
[[ -d $HOME/hive-private/nanoclaw-templates ]] && templates_line="hive_nanoclaw_templates_src: \"$HOME/hive-private/nanoclaw-templates\""
cat >"$CFG/extra-vars.yml" <<YAML
# Written by install-hive.sh. Your account is the admin; sources come from the public repositories over HTTPS (no keys needed).
hive_operator_users: ["$USER"]
hive_source_base: "$SRC_BASE"
hive_home_timezone: "$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)"
$embed_block
$templates_line
YAML
ok "$CFG/extra-vars.yml"
export HIVE_INVENTORY=inventories/test-server/hosts.yml
H=(scripts/hive)
EV=(-e "@$CFG/extra-vars.yml")
printf 'HIVE_INVENTORY=%s\nHIVE_EXTRA_VARS=%s\n' "$HIVE_INVENTORY" "$CFG/extra-vars.yml" >"$CFG/hive.env"   # so later scripts/hive commands need no export

# Joining the tailnet is a person's step (the Tailscale role holds no auth key). Asked every run until done; can be skipped with Ctrl+C.
tailscale_join() {
  command -v tailscale >/dev/null || return 0
  if tailscale status --json 2>/dev/null | grep -q '"BackendState": *"Running"'; then
    ok "Tailscale is joined ($(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null))"
  else
    say "Join your tailnet"
    echo "   It prints a web address. Open it on your PC or phone, sign in to Tailscale and approve this machine. This window waits."
    echo "   (Press Ctrl+C to leave it for later: sudo tailscale up.) Afterwards this machine is reachable from your own devices without opening any router port."
    trap 'echo; echo "   Skipped."' INT
    # The sign-in address is shown as text and, when qrencode is there, as a QR code to scan with a phone.
    ts_rc=0
    sudo tailscale up 2>&1 | while IFS= read -r line; do
      printf '%s\n' "$line"
      if [[ $line =~ (https://[^[:space:]]+) ]] && command -v qrencode >/dev/null; then
        bash "$DEST/scripts/lib/qr-show.sh" "${BASH_REMATCH[1]}"
      fi
    done || true
    [[ ${PIPESTATUS[0]} == 0 ]] || echo "   Not joined. Later: sudo tailscale up"
    trap - INT
    if tailscale status --json 2>/dev/null | grep -q '"BackendState": *"Running"'; then
      ts_name=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null)
      ok "joined the tailnet; from your PC (also on the tailnet):  ssh $USER@$ts_name"
      # For a phone ssh app: this link opens a connection to the machine.
      command -v qrencode >/dev/null && { echo "   Scan to open an ssh connection from a phone on the tailnet:"; bash "$DEST/scripts/lib/qr-show.sh" "ssh://$USER@$ts_name"; }
    else warn "Tailscale is not joined: the page, remote access and the tailnet address will not work until it is."; fi
  fi
}

# Tailscale first: with it the machine is reachable from your own devices wherever it is put (the local address can change), and a later step that
# needs the tailnet (a model server on another machine) can use it. Only the Tailscale role runs now; the rest of the build follows.
if ! command -v tailscale >/dev/null; then
  say "Tailscale first"
  HIVE_YES=1 stream "${H[@]}" apply --tags tailscale "${EV[@]}" || warn "Tailscale could not be installed now (see the log). The full build below tries again."
fi
tailscale_join

# A checkpoint is done only for the inputs it was done with: this code (commit plus any uncommitted change), these settings, this inventory
# and the declared tenants. Anything else changing makes the step run again, which is safe because the build is idempotent.
BUILD_FP=$(cp_fingerprint build/3 "tenants=$(cat /etc/hive/tenants.d/*.json 2>/dev/null | sha256sum | cut -d' ' -f1)" "inventory=$HIVE_INVENTORY" "commit=$(git rev-parse HEAD)"   "dirty=$(git diff HEAD | sha256sum | cut -d' ' -f1)" "extra-vars=$(cp_file_hash "$CFG/extra-vars.yml")")
cp_check build "$BUILD_FP" && build_state=0 || build_state=$?
if [[ $build_state == 0 ]]; then
  say "Build"; ok "already built for this code and these settings (to build again: rm $CP_DIR/build)"
else
  [[ $build_state == 2 ]] && say "The code or settings changed since the last build: reconciling the machine again"
  say "Dry run: showing what would change (nothing is changed yet)"
  stream "${H[@]}" dryrun "${EV[@]}" || die "the dry run failed"
  tail -1 "$LOG" | grep -q "failures: 0" || die "the dry run reported failures"
  ok "dry run clean"
  say "Building the machine (10 to 30 minutes the first time: it downloads and builds)"
  echo "   This installs system packages, a private Docker for the agent, and the agent software."
  [[ $(ask "   Type 'build' to go ahead:") == build ]] || { echo "Nothing was changed."; exit 0; }
  HIVE_YES=1 stream "${H[@]}" apply "${EV[@]}" || die "the build failed (a download may have stalled: running this script again is safe)"
  cp_write build "$BUILD_FP"; ok "machine built"
fi

say "Checking the host"
stream "${H[@]}" verify "${EV[@]}" && ok "VERIFY: PASS (the host, with no tenant yet)" || die "verify did not pass (see the log for the first failing check)"

tailscale_join   # normally already done at the start of this run; this catches a skipped join

if [[ -n $(tenants_declared) ]]; then
  remove_token
  say "Done. This machine already has tenant(s): $(tenants_declared | tr '\n' ' '). Another:  hive-add-tenant     To talk to a tenant's concierge:  hive-chat --concierge NAME"
  exit 0
fi
say "Your first tenant"
cat <<MSG
   The machine is built and checked. It has no tenant yet. A tenant is one owner's agent space: its own account and private Docker, its own
   model key, the concierge agent, and its Hive folder (the Syncthing folder holding the agent's files, transcripts and memory).
   Tenants are made on the running machine, now or any time later, with:   hive-add-tenant
MSG
if [[ $(ask "   Create the first tenant now? [Y/n]") == [nN]* ]]; then
  remove_token
  say "Done. When you are ready:  hive-add-tenant"
  exit 0
fi
# tenant add asks its own questions, builds the tenant and offers its model key and a first chat (which replaces this process when taken).
"$DEST/scripts/hive" tenant add || warn "tenant add did not finish (its messages are above). Run it again:  hive-add-tenant"
# Your own working setup (router file, digest settings), if the stick or a folder carried one: $CFG/seed (bootstrap copies it there).
if [[ -d $CFG/seed && -n $(tenants_declared) ]]; then
  t1=$(tenants_declared | head -n1)
  if [[ $(ask "   A saved setup is at $CFG/seed. Apply it to $t1 now? [Y/n]") != [nN]* ]]; then
    "$DEST/scripts/hive" tenant seed "$t1" "$CFG/seed" || warn "the seed was not applied (messages above). Later:  scripts/hive tenant seed $t1 $CFG/seed"
    echo "   The router file is in place. The declaration keys are declared only: build them in with   cd $DEST && scripts/hive apply   (it shows a dry run first)."
  fi
fi
remove_token
say "Done. Another tenant later:  hive-add-tenant     To talk to a tenant's concierge:  hive-chat --concierge NAME"
