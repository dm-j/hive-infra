#!/usr/bin/env bash
# Tests for scripts/make-preseed.sh. Run: bash tests/make-preseed.test.sh
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); M=$here/../scripts/make-preseed.sh
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
check() { if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1 (want '$2', got '$3')"; fails=$((fails + 1)); fi; }
HASH='$6$saltsalt$'$(printf 'A%.0s' $(seq 86))
export HIVE_PRESEED_HASH=$HASH
KEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl dave@pc'
printf '%s\n# comment\n\n' "$KEY" >"$T/a.pub"
F=$T/out/hive.preseed.cfg

bash "$M" --user dave --ssh-key-file "$T/a.pub" --out "$T/out" >"$T/stdout" 2>&1; check "renders with defaults" 0 $?
grep -qE '@[A-Z]+@' "$F"; check "no placeholder left" 1 $?
grep -qx 'd-i passwd/username string dave' "$F"; check "username set" 0 $?
grep -qx 'd-i netcfg/get_hostname string hive' "$F"; check "hostname set" 0 $?
grep -qx 'd-i passwd/root-login boolean false' "$F"; check "no root login (gives the user sudo)" 0 $?
grep -qxF "d-i passwd/user-password-crypted password $HASH" "$F"; check "password stored as the hash" 0 $?
grep -qx 'd-i debian-installer/locale string en_GB.UTF-8' "$F" && grep -qx 'd-i debian-installer/country string GB' "$F"; check "locale and country derived" 0 $?
grep -qx 'tasksel tasksel/first multiselect ssh-server, standard' "$F"; check "ssh server + standard utilities, no desktop" 0 $?
grep -qE '^[^#]*(partman/confirm|confirm_write_new_label|partman-auto/disk|partman/choose_partition)' "$F"; check "disk choice and erase confirmation are NOT preseeded" 1 $?
grep -qE '^[^#]*priority' "$F"; check "no priority override in the file" 1 $?
grep -q 'priority=critical' "$T/stdout" && ! grep -q 'Do NOT add priority=critical' "$T/stdout"; check "boot instructions warn against priority=critical" 1 $?
grep -q 'auto=true url=http://THIS-COMPUTERS-IP:8000/hive.preseed.cfg hostname=hive domain=' "$T/stdout"; check "boot line printed" 0 $?
grep -qE 'PRIVATE|BEGIN' "$F"; check "no private key material in output" 1 $?

late=$(sed -n 's/^d-i preseed\/late_command string //p' "$F")
bash -n <(printf '%s\n' "$late"); check "late_command is valid shell" 0 $?
grep -qF "echo '$KEY' >> /target/home/dave/.ssh/authorized_keys" <<<"$late"; check "public key installed for the admin" 0 $?
grep -q 'chmod 600 /home/dave/.ssh/authorized_keys' <<<"$late"; check "authorized_keys locked down" 0 $?
[[ $(grep -c 'authorized_keys' <<<"$late") -ge 1 ]]; check "key step present" 0 $?

bash "$M" --user dave --out "$T/out2" >/dev/null 2>&1; check "no keys is allowed (password login)" 0 $?
! grep -q authorized_keys "$T/out2/hive.preseed.cfg"; check "...and then no key step" 0 $?
case $(uname -s) in MINGW*|MSYS*|CYGWIN*) echo "skip output file is private (0600): this filesystem has no Unix modes";;
  *) [[ $(stat -c %a "$T/out2/hive.preseed.cfg") == 600 ]]; check "output file is private (0600)" 0 $?;; esac

bad() { bash "$M" --out "$T/bad" "$@" >/dev/null 2>"$T/err"; echo $?; }
check "refuses root as admin" 2 "$(bad --user root)"
check "refuses a missing user" 2 "$(bad)"
check "refuses a bad hostname" 2 "$(bad --user dave --hostname 'Bad_Host')"
check "refuses a hostile username" 2 "$(bad --user 'dave;reboot')"
check "refuses a bad timezone" 2 "$(bad --user dave --timezone '../etc')"
check "refuses a bad locale" 2 "$(bad --user dave --locale 'en_GB')"
check "refuses a missing key file" 2 "$(bad --user dave --ssh-key-file "$T/none.pub")"
printf -- '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n' >"$T/priv"
check "refuses a PRIVATE key" 2 "$(bad --user dave --ssh-key-file "$T/priv")"
grep -q 'PRIVATE key' "$T/err"; check "...and says why" 0 $?
printf "ssh-ed25519 AAAA' ; reboot ; echo '\n" >"$T/inj.pub"
check "refuses a key line that would break out of the quoting" 2 "$(bad --user dave --ssh-key-file "$T/inj.pub")"
printf 'ssh-ed25519 AAAAC3Nza dave@pc $(reboot)\n' >"$T/inj2.pub"
check "refuses command substitution in the key comment" 2 "$(bad --user dave --ssh-key-file "$T/inj2.pub")"
HIVE_PRESEED_HASH='plaintext' bash "$M" --user dave --out "$T/bad" >/dev/null 2>&1; check "refuses a non-hash password value" 2 $?
printf '%s\r\n' "$KEY" >"$T/crlf.pub"; bash "$M" --user dave --ssh-key-file "$T/crlf.pub" --out "$T/out3" >/dev/null 2>&1; check "Windows (CRLF) key files work" 0 $?
exit $((fails > 0))
