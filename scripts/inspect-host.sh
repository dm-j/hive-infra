#!/usr/bin/env bash
# Read-only inspection of a Hive deployment user's host configuration.
#
# Usage (as root):  sudo bash scripts/inspect-host.sh <deploy-user> > inspect.txt
#
# Guarantees:
#   * Makes NO changes (no writes, no service restarts, no package operations).
#   * Never prints secret material: credential files are reported by
#     path/mode/size only; config files that may hold tokens are parsed and
#     only non-secret fields are printed; all output passes a redaction filter.
set -u
export LC_ALL=C

U="${1:?usage: inspect-host.sh <deploy-user>}"
id -- "$U" >/dev/null 2>&1 || { echo "unknown user $U" >&2; exit 1; }
[[ $EUID -eq 0 ]] || { echo "must run as root (read-only)" >&2; exit 1; }

UID_N=$(id -u "$U"); GID_N=$(id -g "$U"); H=$(getent passwd "$U" | cut -d: -f6)
RUNDIR="/run/user/$UID_N"
asuser() { runuser -u "$U" -- env HOME="$H" XDG_RUNTIME_DIR="$RUNDIR" \
             DBUS_SESSION_BUS_ADDRESS="unix:path=$RUNDIR/bus" "$@"; }
sec() { printf '\n===== %s =====\n' "$*"; }
redact() {
  sed -E \
    -e 's/(gh[pousr]_|github_pat_|sk-ant-|sk-|xox[abp]-|AKIA)[A-Za-z0-9_\-]{8,}/\1<REDACTED>/g' \
    -e 's/((token|secret|passw(or)?d|api[_-]?key|apikey|auth)[A-Za-z_]*["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?)[^"'"'"'[:space:],}]+/\1<REDACTED>/Ig' \
    -e 's#(https?://)[^/@[:space:]]+@#\1<REDACTED>@#g'
}

{
sec "host"
hostname; date -Is; grep PRETTY_NAME /etc/os-release; uname -r

sec "account"
getent passwd "$U"; getent group "$U"; id "$U"
grep -H "^$U:" /etc/subuid /etc/subgid
echo "--- all subuid/subgid"; cat /etc/subuid; cat /etc/subgid
echo "--- linger"; ls -la /var/lib/systemd/linger/
loginctl show-user "$U" -p Linger -p State 2>&1
echo "--- shadow status (no hash)"; passwd -S "$U" 2>&1
echo "--- crontab"; crontab -l -u "$U" 2>&1 | redact

sec "home tree (depth 3, docker/cache/node_modules pruned)"
find "$H" -maxdepth 3 \
  \( -path "$H/.local/share/docker" -o -name node_modules -o -path "$H/.cache" \
     -o -path "$H/.npm" -o -name .git \) -prune -printf '%M %u:%g %10s %p (pruned)\n' \
  -o -printf '%M %u:%g %10s %p\n' 2>&1 | head -600
echo "--- files under home NOT owned by $U (first 50)"
find "$H" \( -path "$H/.local/share/docker" \) -prune -o ! -user "$U" -printf '%u:%g %p\n' 2>/dev/null | head -50

sec "git checkouts (depth 4)"
find "$H" -maxdepth 4 -path "$H/.local/share/docker" -prune -o -name .git -print 2>/dev/null |
while read -r g; do
  d=$(dirname "$g"); echo "## $d"
  asuser git -C "$d" remote -v 2>&1 | redact
  asuser git -C "$d" rev-parse --abbrev-ref HEAD 2>&1
  asuser git -C "$d" status --porcelain 2>&1 | wc -l | sed 's/^/dirty-files: /'
done

sec "names matching vault/secret/credential/.env (depth 5, metadata only)"
find "$H" -maxdepth 5 -path "$H/.local/share/docker" -prune -o -name node_modules -prune -o \
  \( -iname '*vault*' -o -iname '*secret*' -o -iname '*credential*' -o -name '.env' -o -name '*.env' \
     -o -iname '*sentinel*' -o -iname '*.managed' -o -iname '.hive*' \) \
  -printf '%M %u:%g %10s %p\n' 2>/dev/null | head -100

sec "ssh (metadata + key fingerprints only)"
ls -la "$H/.ssh" 2>&1
[[ -f $H/.ssh/authorized_keys ]] && ssh-keygen -lf "$H/.ssh/authorized_keys" 2>&1

sec "shell environment hooks"
for f in .bashrc .profile .bash_profile .bash_login; do
  [[ -f $H/$f ]] && { echo "## $f"; grep -nE 'DOCKER|XDG|PATH=|export|NANOCLAW|HIVE' "$H/$f" | redact; }
done
ls -la "$H/.config/environment.d" 2>&1 && cat "$H"/.config/environment.d/*.conf 2>/dev/null | redact

sec "systemd user unit files"
ls -laR "$H/.config/systemd" 2>&1
for f in "$H"/.config/systemd/user/*.service "$H"/.config/systemd/user/*.timer \
         "$H"/.config/systemd/user/*.d/*.conf; do
  [[ -f $f ]] && { echo "## $f"; redact < "$f"; }
done

sec "systemd user manager state"
asuser systemctl --user list-unit-files --state=enabled --no-pager 2>&1
asuser systemctl --user list-units --type=service --no-pager 2>&1
for s in docker syncthing; do
  echo "## $s"
  asuser systemctl --user show "$s.service" -p FragmentPath -p DropInPaths -p UnitFileState \
     -p ActiveState -p ExecStart -p Environment 2>&1 | redact
done

sec "rootless docker"
ls -la "$H/.config/docker" "$H/.docker" 2>&1
[[ -f $H/.config/docker/daemon.json ]] && { echo "## daemon.json"; redact < "$H/.config/docker/daemon.json"; }
if [[ -f $H/.docker/config.json ]]; then
  echo "## ~/.docker/config.json top-level keys (values withheld)"
  python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));print({k:(sorted(v) if isinstance(v,dict) else type(v).__name__) for k,v in d.items()})' "$H/.docker/config.json" 2>&1
fi
D="env DOCKER_HOST=unix://$RUNDIR/docker.sock docker"
asuser $D context ls 2>&1
asuser $D info --format 'root={{.DockerRootDir}} driver={{.Driver}} cgroup={{.CgroupDriver}}/{{.CgroupVersion}} sec={{.SecurityOptions}} ver={{.ServerVersion}}' 2>&1
echo "--- containers"; asuser $D ps -a --format '{{.Names}}\t{{.Image}}\t{{.Status}}' 2>&1
echo "--- volumes";    asuser $D volume ls --format '{{.Name}}' 2>&1
echo "--- networks";   asuser $D network ls --format '{{.Name}}\t{{.Driver}}' 2>&1
echo "--- images";     asuser $D image ls --format '{{.Repository}}:{{.Tag}}\t{{.Size}}' 2>&1 | head -40
stat -c '%A %U:%G %n' "$H/.local/share/docker" 2>&1

sec "syncthing (non-secret fields only)"
for c in "$H/.local/state/syncthing/config.xml" "$H/.config/syncthing/config.xml"; do
  [[ -f $c ]] || continue
  echo "## $c"; ls -la "$(dirname "$c")"
  python3 - "$c" <<'PY'
import sys, xml.etree.ElementTree as ET
r = ET.parse(sys.argv[1]).getroot()
print("config version:", r.get("version"))
g = r.find("gui"); print("gui enabled:", g.get("enabled") if g is not None else None,
      "address:", g.findtext("address") if g is not None else None,
      "tls:", g.get("tls") if g is not None else None,
      "user set:", bool(g is not None and g.findtext("user")),
      "password set:", bool(g is not None and g.findtext("password")))
for f in r.findall("folder"):
    print("folder id=%s label=%r path=%s type=%s devices=%d" % (f.get("id"), f.get("label"),
          f.get("path"), f.get("type"), len(f.findall("device"))))
for d in r.findall("device"):
    print("device name=%r id=%s..." % (d.get("name"), (d.get("id") or "")[:7]))
o = r.find("options")
if o is not None:
    for k in ("listenAddress","globalAnnounceEnabled","localAnnounceEnabled","relaysEnabled","natEnabled","urAccepted","startBrowser"):
        print("option", k, [e.text for e in o.findall(k)])
PY
done

sec "sentinel / management references"
for f in "$H"/*.md; do [[ -f $f ]] && echo "doc: $f"; done
grep -rIn -i -C4 'sentinel' "$H"/*.md "$H"/*/ --include='*.md' --include='*.txt' --include='*.json' \
  --include='*.yml' --include='*.yaml' --include='*.toml' \
  --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=docker 2>/dev/null | redact | head -200
echo "--- /etc and /usr/local"
grep -rIl -i 'sentinel' /etc /usr/local 2>/dev/null | head
echo "--- headings of architecture docs"
for f in "$H"/Hive_Architecture*.md; do [[ -f $f ]] && { echo "## $f"; grep -n '^#' "$f"; }; done

sec "system-level related config"
ls -la /etc/sudoers.d; for f in /etc/sudoers.d/*; do [[ $f == */README ]] || { echo "## $f"; cat "$f"; }; done
ls -la /etc/polkit-1/rules.d 2>&1
ls -la /etc/apt/apt.conf.d | grep -vE ' (00|01|20auto|50unattended|70debconf)'
systemctl is-enabled docker.service docker.socket containerd.service syncthing@"$U".service 2>&1
} 2>&1 | redact
