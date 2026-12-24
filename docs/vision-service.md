# The detector service (`hive-detector`): built, not installed

**State, 2026-12-24.** The service is written and tested, in its own repository (local `C:\Users\Sming\hive-detector`, not yet on GitHub). Nothing is installed
and Lumen still points at the Mac (`inference`). Decided by the operator: primary on `angel`, `hive`'s CPU as fallback; every picture is kept, in the vault;
people are to be recognised; retention and privacy rules are deferred until the robot proof of concept runs. Its API and settings are in its own README.

## What it does
* Speaks the Mac service's wire format: `POST /detect` (what Hive calls) and `/frames` (keeps the original, serves a copy that fits 640x640, zooms from the
  original by frame and object id). Boxes from `/detect` are in the pixels of the file sent, also for rotated phone photos, so Hive's cropping stays correct.
* Recognises named faces (OpenCV YuNet and SFace). On `/detect` a recognised person's label is their name, so Lumen sees it with no change to Hive.
* Keeps each picture with its sidecar under `<data>/<machine>/YYYY/MM/DD/<frame>/`; known people under `<data>/people/`.
* Object model `yoloe-26s-seg-pf` (as the Mac), run by ONNX Runtime on CPU. Models pinned by SHA-256. AGPL.

## Measured (whole request, upload to sidecar)
| | 12 MP photo | 1080p | 640x480 | zoom |
|---|---|---|---|---|
| `angel` (i9-13900F, while Strata was busy) | 207 ms | 135 ms | 166 ms | 38-100 ms |
| `hive` (Ryzen 5 PRO 4650GE, container) | 275 ms | 160 ms | 175 ms | 30 ms |

The Mac's link adds up to 2 s (measured for embeddings), so either is far quicker. `hive` used about 520 MB of memory.

## Hive's side (branch `vision-fallback`, not released)
`HIVE_VISION_DETECTOR_URL` may list several addresses, best first. All but the last get a 1.5 s connection check and a 20 s wait, so a sleeping `angel`
costs about 1.5 s. Tested from `hive` against a trial container.

## Installing (each step needs the operator's go-ahead)
1. `angel`: `powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1 -Data C:\Unpack\Lumen-Vault\vault\30-Images`, then
   `tailscale serve --bg --tcp=8765 tcp://127.0.0.1:8765`. The vault folder is two-way in Syncthing, so frames reach `hive`; restic there will back them up.
2. `hive`: a container in `lumen`'s rootless Docker, published on `127.0.0.1:8765`, data `/home/lumen/Hive/vault/30-Images`, `DETECTOR_MACHINE=hive`.
   **Not yet declared in Ansible**: that wants the repository on GitHub first, so it can be pinned by tag and hash like the rest.
3. Release the branch, and set both `shim_env` entries in `/etc/hive/tenants.d/lumen.json` to `http://<angel's tailnet address>:8765 http://127.0.0.1:8765`.
   Apply, verify, restart Lumen's group, send a photo.

## Not done
* **Naming a person from chat.** It is an HTTP call today (`POST /frames/{image}/name`); Lumen needs a shim for "that is Alex". The frame ids Lumen sees are
  Hive's (`img_` + 6 hex), not the service's (12 hex), so that shim has to send the picture again (cheap: the same bytes give the same frame).
* Hive keeps its own copy of each picture and does its own cropping; using the service's `/frames` instead would remove the duplicate.
* GPU use on `angel` (Strata holds most of the memory), body re-identification (only visible faces are recognised), retention.
