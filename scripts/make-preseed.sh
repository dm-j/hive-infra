#!/usr/bin/env bash
# Render a Debian 13 preseed for a Hive host from options, validated; print how to serve and boot it. Nothing personal is committed:
# the output goes to ./preseed-out/ (gitignored) and holds a password HASH and public keys only.
#
#   scripts/make-preseed.sh --user NAME [--hostname hive] [--ssh-key-file FILE]... [--timezone Europe/London] [--locale en_GB.UTF-8]
#                           [--keymap gb] [--out DIR]
#   The admin password is asked for at a hidden prompt (twice) and stored only as a SHA-512 crypt hash.
#   HIVE_PRESEED_HASH may supply an existing hash instead (for tests and scripted use).
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmpl=$here/../installer/preseed/hive.preseed.tmpl
host=hive; user=""; tz=Europe/London; locale=en_GB.UTF-8; keymap=gb; out=./preseed-out; keyfiles=()
die() { echo "make-preseed: $*" >&2; exit 2; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --user) user=${2:?}; shift 2;; --hostname) host=${2:?}; shift 2;; --ssh-key-file) keyfiles+=("${2:?}"); shift 2;;
    --timezone) tz=${2:?}; shift 2;; --locale) locale=${2:?}; shift 2;; --keymap) keymap=${2:?}; shift 2;; --out) out=${2:?}; shift 2;;
    -h|--help) sed -n 2,9p "$0"; exit 0;; *) die "unknown option: $1";;
  esac
done
[[ -n $user ]] || die "--user is required (the admin account; it gets sudo)"
[[ $host =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || die "hostname must be lowercase letters, digits and hyphens"
[[ $user =~ ^[a-z_][a-z0-9_-]{0,31}$ && $user != root ]] || die "user must be a normal lowercase account name (not root)"
[[ $tz =~ ^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+)+)$ ]] || die "timezone must be an IANA id such as Europe/London"
[[ $locale =~ ^([a-z]{2})_([A-Z]{2})\.UTF-8$ ]] || die "locale must look like en_GB.UTF-8"
lang=${BASH_REMATCH[1]}; country=${BASH_REMATCH[2]}
[[ $keymap =~ ^[a-z]{2}(-[a-z0-9]+)?$ ]] || die "keymap must look like gb or us"

hash=${HIVE_PRESEED_HASH:-}
if [[ -z $hash ]]; then
  [[ -t 0 ]] || die "no terminal for the password prompt (set HIVE_PRESEED_HASH for scripted use)"
  read -r -s -p "Admin password for $user (typed twice, stored only as a hash): " p1; echo
  read -r -s -p "Again: " p2; echo
  [[ -n $p1 && $p1 == "$p2" ]] || die "passwords empty or different"
  [[ ${#p1} -ge 8 ]] || die "use at least 8 characters"
  hash=$(printf '%s' "$p1" | openssl passwd -6 -stdin); unset p1 p2
fi
[[ $hash =~ ^\$6\$[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{86}$ ]] || die "the password hash must be SHA-512 crypt (\$6\$...)"

# Public keys only; one line each; characters limited so a key can never break out of the quoted late_command.
keys=()
for f in "${keyfiles[@]}"; do
  [[ -f $f ]] || die "no such key file: $f"
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ -z $line || $line == \#* ]] && continue
    [[ $line == *"PRIVATE KEY"* ]] && die "$f contains a PRIVATE key. Give the .pub file."
    [[ $line =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\ [A-Za-z0-9+/]+=*(\ [A-Za-z0-9@._:+=-]+)*$ ]] \
      || die "$f: not a plain public key line: ${line:0:40}..."
    keys+=("$line")
  done <"$f"
done

# late_command: runs in the installer with the new system at /target. Every value in it is validated above.
late="in-target install -d -m 755 -o $user -g $user /home/$user"
if [[ ${#keys[@]} -gt 0 ]]; then
  late+="; in-target install -d -m 700 -o $user -g $user /home/$user/.ssh"
  for k in "${keys[@]}"; do late+="; echo '$k' >> /target/home/$user/.ssh/authorized_keys"; done
  late+="; in-target chown $user:$user /home/$user/.ssh/authorized_keys; in-target chmod 600 /home/$user/.ssh/authorized_keys"
fi
note="Hive host. Next: git clone https://github.com/dm-j/hive-infra.git && bash hive-infra/scripts/install-hive.sh  (see docs/blank-to-agent.md Part 2)"
late+="; echo '$note' > /target/home/$user/START-HERE.txt; in-target chown $user:$user /home/$user/START-HERE.txt"

mkdir -p "$out"; umask 077
f=$out/hive.preseed.cfg
# The hash and late_command are substituted by awk from variables (no sed escaping of user-influenced text).
awk -v locale="$locale" -v lang="$lang" -v country="$country" -v keymap="$keymap" -v tz="$tz" -v host="$host" -v user="$user" \
    -v hash="$hash" -v late="$late" '
  { gsub(/@LOCALE@/, locale); gsub(/@LANG@/, lang); gsub(/@COUNTRY@/, country); gsub(/@KEYMAP@/, keymap); gsub(/@TIMEZONE@/, tz)
    gsub(/@HOSTNAME@/, host); gsub(/@USERNAME@/, user)
    i = index($0, "@PASSHASH@"); if (i) $0 = substr($0, 1, i - 1) hash substr($0, i + 10)
    i = index($0, "@LATE@");     if (i) $0 = substr($0, 1, i - 1) late substr($0, i + 6)
    print }' "$tmpl" >"$f"
if grep -qE '@[A-Z]+@' "$f"; then die "an unfilled placeholder remains in $f"; fi
echo "wrote $f  (admin: $user, host: $host, ${#keys[@]} SSH key(s); holds a password hash: do not publish it)"
cat <<MSG

Serve it from this computer (any machine on the same network as the server-to-be), in the folder holding the file:
    cd "$out" && python -m http.server 8000
Boot the Debian 13 netinst USB on the server. At the boot menu press Esc (UEFI menu: 'e'), and add this to the boot line:
    auto=true url=http://THIS-COMPUTERS-IP:8000/hive.preseed.cfg hostname=$host domain=
Do NOT add priority=critical. Everything is answered except which disk to erase and the final "write the changes" confirmation: you do those.
When it reboots, ssh in as $user and follow docs/blank-to-agent.md Part 2 (the file ~/START-HERE.txt says what to type).
MSG
