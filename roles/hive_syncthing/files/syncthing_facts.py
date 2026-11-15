# Print non-secret Syncthing settings for a deployment home as JSON.
# Never prints API keys, password hashes, certificates or full device IDs.
import json, os, sys
import xml.etree.ElementTree as ET

home = sys.argv[1]
out = {"config_found": False, "config_path": None, "gui_address": None,
       "gui_user": None, "gui_password_set": None, "gui_insecure_admin_access": None,
       "gui_insecure_skip_hostcheck": None, "gui_unix_socket_permissions": None,
       "folders": []}
for cand in (os.path.join(home, ".local/state/syncthing/config.xml"),
             os.path.join(home, ".config/syncthing/config.xml")):
    if os.path.isfile(cand):
        root = ET.parse(cand).getroot()
        gui = root.find("gui")
        if gui is None:
            gui = ET.Element("gui")
        flag = lambda name: (gui.findtext(name) or "false").strip().lower() == "true"
        out.update(config_found=True, config_path=cand,
                   gui_address=gui.findtext("address"),
                   gui_user=gui.findtext("user") or "",
                   gui_password_set=bool(gui.findtext("password")),
                   gui_insecure_admin_access=flag("insecureAdminAccess"),
                   gui_insecure_skip_hostcheck=flag("insecureSkipHostcheck"),
                   gui_unix_socket_permissions=gui.findtext("unixSocketPermissions") or "")
        out["folders"] = [{"id": f.get("id"), "path": f.get("path"), "type": f.get("type")}
                          for f in root.findall("folder")]
        break
print(json.dumps(out))
