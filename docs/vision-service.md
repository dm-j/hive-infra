# The detector service (`hive-detector`)

**State, 2026-12-24.** Installed on `angel` (scheduled task, published on the tailnet) and on `hive` (container), and Lumen's vision grants point at both,
`angel` first. Not yet tried with a picture through chat. The source is a local git repository (`C:\Users\Sming\hive-detector`, tag `v0.1.1`), not yet on GitHub.
Decided by the operator: every picture is kept, in the vault; people are to be recognised; retention and privacy rules are deferred until the robot proof of
concept runs. The API and settings are in the service's own README.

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

## Hive's side
`HIVE_VISION_DETECTOR_URL` may list several addresses, best first. All but the last get a 1.5 s connection check and a 20 s wait, so a sleeping `angel`
costs about 1.5 s. Tested from `hive` against a trial container.

## How it is installed
* `angel`: `deploy\install-windows.ps1 -Data C:\Unpack\Lumen-Vault\vault\30-Images` and `tailscale serve --bg --tcp=8765 tcp://127.0.0.1:8765`. Stop with
  `Stop-ScheduledTask hive-detector`; unpublish with `tailscale serve --tcp=8765 off`. Log: `detector.log` in the repository.
* `hive`: by hand, **not declared in Ansible** (it needs the repository on GitHub to be pinned). Built with `docker build` in `lumen`'s Docker from the tag;
  run with `--restart unless-stopped --memory 2g -e DETECTOR_MACHINE=hive -p 127.0.0.1:8765:8765 -v /home/lumen/Hive/vault/30-Images:/data`.
* Lumen: `shim_env` in `/etc/hive/tenants.d/lumen.json`. A changed value there does **not** reach an existing grant by `apply`: grant again with
  `ncl shims grant --group lumen --shim vision/detect --env '{...}'` (and `vision/look_at`).

## Not done
* **Naming a person from chat.** It is an HTTP call today (`POST /frames/{image}/name`); Lumen needs a shim for "that is Alex". The frame ids Lumen sees are
  Hive's (`img_` + 6 hex), not the service's (12 hex), so that shim has to send the picture again (cheap: the same bytes give the same frame).
* Hive keeps its own copy of each picture and does its own cropping; using the service's `/frames` instead would remove the duplicate.
* GPU use on `angel` (Strata holds most of the memory), body re-identification (only visible faces are recognised), retention.
