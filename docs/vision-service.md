# A detector on `angel`: design notes (not built)

**Decided (operator, 2026-12-24): build it.** Primary on `angel`; `hive` runs the same service on its CPU as a local fallback. The source goes in a repo (the
Mac's service has none). This replaces "one URL, no automatic fallback" below: the two vision shims need an ordered pair of addresses (`angel`, then `hive`
itself), with a short connect timeout so a sleeping desktop costs little.

Written 2026-12-24. The Mac Mini (`inference`), which runs the detector today, may be unavailable for some days. These notes say what a replacement on the
operator's desktop (`angel`) has to do. Related: `docs/lumen-vision.md` (pictures and zooming), `docs/model-machine.md` (what else `angel` serves).

## How vision works today
1. A picture arrives in chat. The agent container saves the original in the image store with an id and scales a copy to fit 640 px for the model.
2. For the object list, the container calls the host shim `vision/detect`. The **host** reads the stored picture and calls `POST <url>/detect` (the container
   cannot reach model machines).
3. `vision/look_at` crops from the stored original **on the host**, saves the crop as a new image, and calls `/detect` on it.
4. No detector, or a slow or broken one, is not an error: the picture goes in without an object list, and zooming by fractions still works.

So Gemma 4 does the seeing (through `role/vision`/the conversational model); the detector only adds labelled boxes to zoom into.

## What the service must do
Only one call is used by Hive. The Mac's `/frames` calls (server-side images and zooming) are not.

| Call | Contract |
|---|---|
| `POST /detect` | Body: the raw image bytes (JPEG, PNG, WebP), up to 25 MiB; ignore `Content-Type`. Answer: `{"detections":[{"label":"dog","conf":0.94,"box":[x0,y0,x1,y1]}]}` in pixels of the image sent. |
| `GET /` | A short plain description of the above (handy, not used by code). |

The client drops anything under 0.2 confidence, keeps 40 at most, refuses answers over 256 KiB, reduces labels to plain words, and waits 60 s
(`container/agent-runner/src/vision/detect.ts` in the fork; the host copy is `system-shims/pool/vision/_lib.cjs`).

## Proposed build
* **Model:** `yoloe-26s-seg-pf`, the one the Mac reports, so behaviour stays the same (open vocabulary, small). Licence is AGPL/GPL family: fine at home, a
  problem if Hive is ever distributed. Weights pinned by SHA-256.
* **Runs on CPU.** `angel` has an i9-13900F, 32 GB RAM and an RTX 4080 SUPER (16 GB), but Strata holds most of the GPU memory (14.6 GB in use when this was
  written). A CPU detector leaves Strata and the digests alone. **Speed on this CPU is not measured.** Move to the GPU only if it is too slow and Strata has room.
* **How it runs:** a small Python HTTP server in its own virtual environment (Python 3.11 is installed), one request at a time, started by a Windows scheduled
  task at logon. Source in the repo with pinned dependencies (proposed: `tools/detector/`).
* **Network:** listen on `127.0.0.1:8765` only, published to the tailnet with plain TCP forwarding:
  `tailscale serve --bg --tcp=8765 tcp://127.0.0.1:8765` (check the syntax on the installed version). The host then uses `http://100.126.58.46:8765`
  (`hive` did not resolve `inference` by name, so use the address).
* **Privacy:** pictures are processed in memory, never written to disk or logged (sizes and timings only). No authentication, as on the Mac: any device on the
  tailnet can call it.

## Switching Hive over
In `/etc/hive/tenants.d/lumen.json`, both `shim_env` entries (`vision/detect` and `vision/look_at`) carry `HIVE_VISION_DETECTOR_URL`. Point both at the new
address, apply, verify, restart Lumen's group, then send a photo. Switching back is the same edit. There is one URL and **no automatic fallback** between
machines; add that only if both are meant to run long term.

## Check before trusting it
* `curl --data-binary @photo.jpg http://127.0.0.1:8765/detect` on `angel`, then the same from `hive` against the tailnet address; record both times.
* A photo through Telegram: the arrival note lists objects, and a closer look at one of them shows the right thing.
* A **rotated phone photo** (EXIF orientation). The Mac's service rotates before detecting and reports boxes on the upright picture, while Hive measures and
  crops the stored file as it is, so boxes may be wrong for such files. For this service either do not rotate, or fix rotation in Hive for both (preferred).

## Limits of using the desktop
It has to be awake and logged in. It is also where Strata runs, so a long digest backfill and a detection compete for the CPU a little. The Razer laptop is the
other candidate: nothing here is specific to `angel` except the address.
