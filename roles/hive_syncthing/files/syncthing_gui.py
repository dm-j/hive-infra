"""Converge or probe a Syncthing instance's admin GUI/API settings.

Reads one JSON object on stdin and prints one JSON object on stdout. Never
prints the API key or password hash, including in error messages.

Input:
  {"mode": "converge", "home": "/home/x", "check": false,
   "address": "127.0.0.1:8384" | "/run/user/1001/syncthing-gui.sock",
   "user": "x", "password_hash": "$2a$10$...",
   "unix_socket_permissions": "0600",          # optional, socket only
   "sync_port": 23400}                         # optional: fixed sync listen port

An address that starts with "/" is a Unix socket path (Syncthing's own
format; it rejects "unix://" URLs).
  {"mode": "probe", "home": "/home/x"}
  {"mode": "peer", "home": "/home/x", "action": "add"|"remove",
   "device": {"id": "AAAAAAA-...(8 groups)", "name": "windows-dev", "addresses": ["dynamic"]},
   "folder_id": "vault"}
  {"mode": "folder_remove", "home": "/home/x", "folder_id": "old-id", "path": "/home/x/vault"}
  {"mode": "folder", "home": "/home/x", "check": false,
   "folder": {"id": "vault", "label": "Vault", "path": "/home/x/vault", "type": "sendreceive"}}

converge: compares the live GUI configuration (GET /rest/config/gui, using
the API key from config.xml) with the desired settings, and PATCHes only the
keys that differ unless check is true. Syncthing stores a bcrypt hash
verbatim, so the plaintext password never passes through provisioning and the
comparison is exact. GUI changes are applied by Syncthing without a process
restart.

folder: makes sure ONE Syncthing folder exists as declared. It creates the
folder if missing (shared with this device only: peers are never managed here),
corrects its label, type and ignorePerms if they differ, refuses (error) if the
same id points at a different path, and never touches or removes any other
folder. Reports the folder's live state (idle, scanning, error ...).

folder_remove: removes ONE folder from Syncthing's configuration (used when a folder ID is
renamed). Files are never deleted. Refuses unless the folder is configured at exactly the
given path, so a wrong ID cannot drop an unrelated folder.

peer: pairs ONE other device with ONE folder, on request of the operator (never run by a
normal apply). "add" creates the device if missing (never an introducer, never auto-accepting
folders from it) and shares the folder with it; "remove" unshares the folder and deletes the
device. Idempotent. Refuses if the folder does not exist; never touches other folders or
devices, and never changes the device ID of this instance.

probe: acts as an anonymous local client. It fetches the GUI page for a CSRF
token and then calls an authenticated REST endpoint without credentials.
Status 200 means anyone on the host can administer the instance; 401/403
means authentication is enforced.
"""
import http.client
import json
import os
import re
import socket
import ssl
import sys
import time
import urllib.parse
import xml.etree.ElementTree as ET

ENFORCED = {"insecureAdminAccess": False, "insecureSkipHostcheck": False, "authMode": "static"}


def is_socket(address):
    return address.startswith("/")


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, path, timeout):
        super().__init__("localhost", timeout=timeout)
        self._path = path

    def connect(self):
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(self.timeout)
        s.connect(self._path)
        self.sock = s


def connection(address, tls, timeout=10):
    if is_socket(address):
        return UnixHTTPConnection(address, timeout)
    host, _, port = address.rpartition(":")
    host = host.strip("[]")
    if tls:  # loopback only; Syncthing's GUI certificate is self-signed
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return http.client.HTTPSConnection(host, int(port), timeout=timeout, context=ctx)
    return http.client.HTTPConnection(host, int(port), timeout=timeout)


def request(address, tls, method, path, body=None, headers=None):
    c = connection(address, tls)
    try:
        h = {"Host": "localhost" if is_socket(address) else address}
        h.update(headers or {})
        data = json.dumps(body).encode() if body is not None else None
        if data is not None:
            h["Content-Type"] = "application/json"
        c.request(method, path, body=data, headers=h)
        r = c.getresponse()
        return r.status, r.getheaders(), r.read()
    finally:
        c.close()


def read_config(home):
    for p in (os.path.join(home, ".local/state/syncthing/config.xml"),
              os.path.join(home, ".config/syncthing/config.xml")):
        if os.path.isfile(p):
            gui = ET.parse(p).getroot().find("gui")
            return {"apikey": gui.findtext("apikey") or "",
                    "address": gui.findtext("address") or "",
                    "tls": (gui.get("tls") or "false").lower() == "true"}
    raise RuntimeError("no Syncthing config.xml under %s" % home)


def wait_healthy(address, tls, seconds=30):
    deadline = time.time() + seconds
    last = None
    while time.time() < deadline:
        try:
            status, _, _ = request(address, tls, "GET", "/rest/noauth/health")
            if status == 200:
                return
            last = "HTTP %d" % status
        except OSError as e:
            last = type(e).__name__
        time.sleep(0.5)
    raise RuntimeError("Syncthing GUI/API not reachable at %s (%s)" % (address, last))


def listen_addresses(port):
    """Sync listeners for a fixed port: TCP and QUIC on that port, plus the
    default relay pool (so reachability behind NAT is unchanged)."""
    return ["tcp://0.0.0.0:%d" % port, "quic://0.0.0.0:%d" % port,
            "dynamic+https://relays.syncthing.net/endpoint"]


def get_options(address, tls, key):
    status, _, body = request(address, tls, "GET", "/rest/config/options", headers={"X-API-Key": key})
    if status != 200:
        raise RuntimeError("GET /rest/config/options returned HTTP %d" % status)
    return json.loads(body)


def get_gui(address, tls, key):
    status, _, body = request(address, tls, "GET", "/rest/config/gui", headers={"X-API-Key": key})
    if status != 200:
        raise RuntimeError("GET /rest/config/gui returned HTTP %d" % status)
    return json.loads(body)


def check_unix_path(address):
    if is_socket(address) and len(address.encode()) > 107:
        raise RuntimeError("unix socket path must be at most 107 bytes")


def converge(a):
    check_unix_path(a["address"])
    cfg = read_config(a["home"])
    cur_addr, tls, key = cfg["address"], cfg["tls"], cfg["apikey"]
    if not key:
        raise RuntimeError("config.xml has no API key")
    wait_healthy(cur_addr, tls)
    live = get_gui(cur_addr, tls, key)

    desired = dict(ENFORCED, address=a["address"], user=a["user"], password=a["password_hash"])
    if is_socket(a["address"]) and a.get("unix_socket_permissions"):
        desired["unixSocketPermissions"] = a["unix_socket_permissions"]
    keys = sorted(k for k, v in desired.items() if live.get(k) != v)
    port = a.get("sync_port")
    want_listen = listen_addresses(int(port)) if port else None
    listen_changed = bool(want_listen) and get_options(cur_addr, tls, key).get("listenAddresses") != want_listen
    out = {"changed": bool(keys) or listen_changed,
           "keys": keys + (["listenAddress"] if listen_changed else []),
           "address": a["address"], "previous_address": cur_addr, "check": bool(a.get("check"))}
    if not out["changed"] or a.get("check"):
        return out

    # Sync listeners first (over the current admin address), then the admin
    # address itself, which may move the GUI listener.
    if listen_changed:
        status, _, body = request(cur_addr, tls, "PATCH", "/rest/config/options",
                                  body={"listenAddresses": want_listen}, headers={"X-API-Key": key})
        if status != 200:
            raise RuntimeError("PATCH /rest/config/options returned HTTP %d: %s"
                               % (status, body.decode(errors="replace").strip()[:200]))
    if keys:
        status, _, body = request(cur_addr, tls, "PATCH", "/rest/config/gui",
                                  body={k: desired[k] for k in keys}, headers={"X-API-Key": key})
        if status != 200:
            # Syncthing's error text describes the rejected setting; it does not echo values.
            raise RuntimeError("PATCH /rest/config/gui (keys %s) returned HTTP %d: %s"
                               % (keys, status, body.decode(errors="replace").strip()[:200]))
    wait_healthy(a["address"], tls)  # the listener moves if the address changed
    after = get_gui(a["address"], tls, key)
    residual = sorted(k for k, v in desired.items() if after.get(k) != v)
    if want_listen and get_options(a["address"], tls, key).get("listenAddresses") != want_listen:
        residual.append("listenAddress")
    if residual:
        raise RuntimeError("settings not applied by Syncthing: %s" % residual)
    return out


FOLDER_KEYS = ("label", "type", "ignorePerms")


def folder_status(addr, tls, key, fid):
    """Live state of a folder, polled briefly: a new folder starts as 'scan-waiting'/''."""
    state = {}
    for _ in range(40):
        status, _, body = request(addr, tls, "GET", "/rest/db/status?folder=" + urllib.parse.quote(fid, safe=""),
                                  headers={"X-API-Key": key})
        if status == 200:
            d = json.loads(body)
            state = {"state": d.get("state", ""), "errors": d.get("errors", 0),
                     "pull_errors": d.get("pullErrors", 0), "invalid": d.get("invalid", "")}
            if state["state"]:
                break
        time.sleep(0.5)
    return state


def folder(a):
    cfg = read_config(a["home"])
    addr, tls, key = cfg["address"], cfg["tls"], cfg["apikey"]
    if not key:
        raise RuntimeError("config.xml has no API key")
    wait_healthy(addr, tls)
    f = a["folder"]
    fid = f["id"]
    desired = {"label": f["label"], "type": f["type"], "ignorePerms": True}
    H = {"X-API-Key": key}
    url = "/rest/config/folders/" + urllib.parse.quote(fid, safe="")
    status, _, body = request(addr, tls, "GET", url, headers=H)
    out = {"folder": fid, "path": f["path"], "check": bool(a.get("check"))}
    if status == 404:
        out.update(changed=True, created=True, keys=["created"])
        if a.get("check"):
            return out
        st, _, b = request(addr, tls, "GET", "/rest/system/status", headers=H)
        if st != 200:
            raise RuntimeError("GET /rest/system/status returned HTTP %d" % st)
        my_id = json.loads(b)["myID"]
        st, _, b = request(addr, tls, "GET", "/rest/config/defaults/folder", headers=H)
        if st != 200:
            raise RuntimeError("GET /rest/config/defaults/folder returned HTTP %d" % st)
        new = json.loads(b)
        new.update(id=fid, path=f["path"], devices=[{"deviceID": my_id}], **desired)
        st, _, b = request(addr, tls, "POST", "/rest/config/folders", body=new, headers=H)
        if st not in (200, 201):
            raise RuntimeError("POST /rest/config/folders returned HTTP %d: %s"
                               % (st, b.decode(errors="replace").strip()[:200]))
    elif status == 200:
        live = json.loads(body)
        if os.path.normpath(live.get("path", "")) != os.path.normpath(f["path"]):
            raise RuntimeError("folder %r already exists with a different path (%s, wanted %s); "
                               "not repointing it" % (fid, live.get("path"), f["path"]))
        keys = sorted(k for k, v in desired.items() if live.get(k) != v)
        out.update(changed=bool(keys), created=False, keys=keys)
        if keys and not a.get("check"):
            st, _, b = request(addr, tls, "PATCH", url, body={k: desired[k] for k in keys}, headers=H)
            if st != 200:
                raise RuntimeError("PATCH %s returned HTTP %d: %s" % (url, st, b.decode(errors="replace").strip()[:200]))
    else:
        raise RuntimeError("GET %s returned HTTP %d" % (url, status))
    if not out["check"] or not out["changed"]:
        out.update(folder_status(addr, tls, key, fid))
    return out


DEVICE_ID = re.compile(r"^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$")


def peer(a):
    cfg = read_config(a["home"])
    addr, tls, key = cfg["address"], cfg["tls"], cfg["apikey"]
    if not key:
        raise RuntimeError("config.xml has no API key")
    wait_healthy(addr, tls)
    H = {"X-API-Key": key}
    action = a.get("action", "add")
    if action not in ("add", "remove"):
        raise RuntimeError("action must be add or remove")
    d = a["device"]
    did = d["id"].strip().upper()
    if not DEVICE_ID.match(did):
        raise RuntimeError("not a Syncthing device ID (expected 8 groups of 7 characters)")
    name = d.get("name") or "peer"
    addresses = d.get("addresses") or ["dynamic"]
    fid = a["folder_id"]
    st, _, b = request(addr, tls, "GET", "/rest/system/status", headers=H)
    if st != 200:
        raise RuntimeError("GET /rest/system/status returned HTTP %d" % st)
    if json.loads(b)["myID"] == did:
        raise RuntimeError("that is this host's own device ID")
    furl = "/rest/config/folders/" + urllib.parse.quote(fid, safe="")
    st, _, b = request(addr, tls, "GET", furl, headers=H)
    if st == 404:
        raise RuntimeError("folder %r does not exist; run the provisioning apply first" % fid)
    if st != 200:
        raise RuntimeError("GET %s returned HTTP %d" % (furl, st))
    shared = [x["deviceID"] for x in json.loads(b).get("devices", [])]
    durl = "/rest/config/devices/" + did
    st, _, b = request(addr, tls, "GET", durl, headers=H)
    known = st == 200
    if st == 400:
        raise RuntimeError("Syncthing rejected the device ID (its check characters do not match; "
                           "recopy it from the other device's Actions > Show ID)")
    if st not in (200, 404):
        raise RuntimeError("GET %s returned HTTP %d" % (durl, st))
    out = {"device": did, "folder": fid, "action": action, "check": bool(a.get("check")), "changes": []}
    if action == "add":
        if not known:
            out["changes"].append("device added")
        if did not in shared:
            out["changes"].append("folder shared")
        if out["changes"] and not a.get("check"):
            if not known:
                new = {"deviceID": did, "name": name, "addresses": addresses,
                       "introducer": False, "autoAcceptFolders": False, "paused": False}
                st, _, b = request(addr, tls, "PUT", durl, body=new, headers=H)
                if st not in (200, 201, 204):
                    raise RuntimeError("PUT %s returned HTTP %d: %s" % (durl, st, b.decode(errors="replace").strip()[:200]))
            if did not in shared:
                devs = [{"deviceID": x} for x in shared] + [{"deviceID": did}]
                st, _, b = request(addr, tls, "PATCH", furl, body={"devices": devs}, headers=H)
                if st != 200:
                    raise RuntimeError("PATCH %s returned HTTP %d: %s" % (furl, st, b.decode(errors="replace").strip()[:200]))
    else:
        if did in shared:
            out["changes"].append("folder unshared")
        if known:
            out["changes"].append("device removed")
        if out["changes"] and not a.get("check"):
            if did in shared:
                devs = [{"deviceID": x} for x in shared if x != did]
                st, _, b = request(addr, tls, "PATCH", furl, body={"devices": devs}, headers=H)
                if st != 200:
                    raise RuntimeError("PATCH %s returned HTTP %d" % (furl, st))
            if known:
                st, _, b = request(addr, tls, "DELETE", durl, headers=H)
                if st not in (200, 204):
                    raise RuntimeError("DELETE %s returned HTTP %d" % (durl, st))
    out["changed"] = bool(out["changes"])
    return out


def folder_remove(a):
    cfg = read_config(a["home"])
    addr, tls, key = cfg["address"], cfg["tls"], cfg["apikey"]
    wait_healthy(addr, tls)
    H = {"X-API-Key": key}
    url = "/rest/config/folders/" + urllib.parse.quote(a["folder_id"], safe="")
    st, _, b = request(addr, tls, "GET", url, headers=H)
    if st == 404:
        return {"folder": a["folder_id"], "changed": False}
    if st != 200:
        raise RuntimeError("GET %s returned HTTP %d" % (url, st))
    if os.path.normpath(json.loads(b).get("path", "")) != os.path.normpath(a["path"]):
        raise RuntimeError("folder %r is not at %s; not removing it" % (a["folder_id"], a["path"]))
    st, _, b = request(addr, tls, "DELETE", url, headers=H)
    if st not in (200, 204):
        raise RuntimeError("DELETE %s returned HTTP %d" % (url, st))
    return {"folder": a["folder_id"], "changed": True}


def probe(a):
    cfg = read_config(a["home"])
    addr, tls = cfg["address"], cfg["tls"]
    wait_healthy(addr, tls)
    status, headers, _ = request(addr, tls, "GET", "/")
    cookie_name = cookie_val = None
    for k, v in headers:
        if k.lower() == "set-cookie" and v.startswith("CSRF-Token-"):
            cookie_name, _, rest = v.partition("=")
            cookie_val = rest.split(";", 1)[0]
    hdrs = {}
    if cookie_name:
        hdrs = {"Cookie": "%s=%s" % (cookie_name, cookie_val), "X-" + cookie_name: cookie_val}
    rest_status, _, _ = request(addr, tls, "GET", "/rest/system/status", headers=hdrs)
    return {"address": addr, "gui_page_status": status, "csrf_token_issued": bool(cookie_name),
            "anonymous_rest_status": rest_status,
            "anonymous_admin_possible": rest_status == 200}


def main():
    try:
        a = json.load(sys.stdin)
        out = {"converge": converge, "folder": folder, "peer": peer, "folder_remove": folder_remove}.get(a.get("mode"), probe)(a)
        out["ok"] = True
    except Exception as e:  # message never contains the API key or hash
        out = {"ok": False, "error": "%s: %s" % (type(e).__name__, e)}
    print(json.dumps(out))
    sys.exit(0 if out["ok"] else 1)


main()
