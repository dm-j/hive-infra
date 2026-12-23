# Lumen vision: pictures, detected objects, and zooming in (built: guardrail, store, sidecars, look_at; not built: a real detector, the vault location)

Written 2026-12-23 from the operator's design, after the first live test: **a photo of a dog sent over Telegram was received and read by Lumen** (release hive-v0.1.19), which shows
that PrefixRouter forwards image blocks and that Gemma 4 31B accepts them. Evidence labels as in `docs/status.md`. Related: `docs/reachy.md` section 5 (the robot's camera uses the
same pieces), `docs/privacy.md`.

## 1. What goes to the model

* A picture is scaled uniformly to fit a square (**640 px by default**, `NANOCLAW_PI_IMAGE_MAX_PX`, 64 to 4096) before the model sees it; the aspect ratio is kept. The original is never changed.
  Built on fork branch `vision-guardrail` (not released). Before it, Pi's own default (2000 px, JPEG 80) applied.
* Images are shown on the turn they arrive and are not repeated on later turns (projected sessions rebuild the prompt from text). Anything Lumen needs later must come back through the tool in section 3.
* Pictures and everything read out of them (text in the image, object labels) are untrusted input.

## 2. On arrival: original, id, sidecar

1. The original is saved as received and given an **image id** (`img_` plus a short random id). It is the only copy that is ever cropped from.
2. A detector returns labelled boxes. Each box gets an id from its label (`person1`, `mug1`, `dog1`). The result is a JSON **sidecar** next to the original:
   `{"image":"img_7f3a","w":4032,"h":3024,"parent":null,"detections":[{"id":"dog1","label":"dog","conf":0.93,"box":[x0,y0,x1,y1]}, ...],"detector":"<role>","made":"<time>"}`
   Boxes are in the pixel coordinates **of that image**, so a sidecar is meaningful on its own.
3. Lumen's prompt gets the 640 px picture and the sidecar as text (ids, labels, confidences, boxes as fractions of the picture), never anything the detector did not produce.
4. A detector that is down or too slow is not an error: the picture goes in with `detections: unavailable` and a note.

## 3. The tool: `look_at(image, box)`

* `image` is an id Lumen has seen; `box` is a detection id from that image's sidecar (or four numbers as fractions, for something the detector missed).
* The tool **crops from the original** (never from a downscale or an earlier crop) with a small margin (default 8 percent), saves the crop as a **new image** with its own id (`img_7f3a.mug1`), runs the
  detector on the crop, writes its sidecar (`parent: "img_7f3a"`, `crop_box` in the ORIGINAL's pixels (every crop is cut 1:1 from the original, so offsets simply add)), and returns the crop at the same size cap plus that sidecar. Lumen can call it again on the crop's
  boxes: the same pipeline, so she can zoom in repeatedly.
* Limits: depth at most 4 from the original, at most about 8 crops per turn and 40 per image, a crop smaller than 32 px on a side is refused with a reason. Every refusal says why.
* The tool only reads images in Lumen's own image store, by id. It takes no path.

## 4. Where pictures live

* **Telegram and other chat pictures: kept**, original plus sidecars (and any crops Lumen made), in the vault on Syncthing (operator, 2026-12-23: it is Lumen's memory, on his own server). Layout and retention: to
  decide before building, with the vault map in `docs/split-vault.md` and `docs/backups.md` in mind (these files are in restic backups once in the vault). Sidecars are what lets a later session find "the crop
  Lumen was interested in".
* **Robot camera frames: not kept by default** (reachy.md section 5): a ring buffer outside Syncthing, restic and inference capture. A tool **`keep_image(image)`** moves a frame, with its sidecar, into the
  vault. Lumen decides; nothing is kept for her.
* Face templates stay out of all of this (reachy.md section 5).

## 5. The detector

Where: a service on the model machine (the Mac Mini, tailnet name `inference`, Ollama alone does not run these), reached through a router role like every other model, so nothing names a model (phase 1 rule).
The agent container cannot reach it directly: the host (or the vault-tools sidecar) calls it. **Unchecked: what runs well on that machine.** Candidates from a search on 2026-12-23 (verify before choosing):

| Use | Candidate | Note |
|---|---|---|
| Stills (a photo, a zoom): accuracy first, free-form words | Grounding DINO (Apache 2.0) or SAM 3-class | heavier; seconds per image is fine here |
| Robot video: real time | YOLOE-26 or YOLO-World (open vocabulary) | AGPL / GPL: fine for a home setup, a problem if Hive is ever distributed |
| Fixed classes, fine-tuned | RF-DETR (Apache 2.0) | needs training data |

Plan: pick by testing 3 candidates on `inference` against a few of the operator's own photos (speed, boxes that make sense). A stub detector returns canned boxes so the rest can be built and tested first.

## 6. Build order

1. 640 px guardrail (done on a branch, to release).
2. Sidecar format, image store and `look_at` crop logic with a **stub detector**, tested without any model (a fork module; the tool is a shim: `hive-add-shim`).
3. The real detector service on `inference`, behind a role; the privacy rows for images kept in the vault.
4. Telegram pictures saved with sidecars into the vault; `keep_image` for the robot.
5. Release through `hive-release`, each step with its own go-ahead.

## 7. Open

* Which detector (section 5) and where its service runs and is started.
* Vault layout, retention, and whether crops are kept or only their sidecars.
* Crop margin and depth limits are guesses until we see Lumen use it.

## 9. Vision as shims (built 2026-12-23, pinned as hive-v0.1.22, not applied)

The picture tools are **granted shims** (`vision/look_at`, `vision/detect`; `roles/hive_nanoclaw/files/system-shims/pool/vision/`), so grants, the ceiling and owner approval apply, and any agent provider can use them.
A shim may return pictures from the store (`docs/shims.md` in the fork). Both run on the host, which solves two things at once: the host can reach the detector on `inference` (no forwarder alias),
and the store can sit anywhere the account can write (the default is the agent's own `groups/<folder>/images`; a grant may name another folder under `groups/` with `HIVE_VISION_DIR`).
The container still saves each arriving picture and its sidecar, and asks `vision/detect` for the objects when `vision_detector: shim` is declared. `_lib.cjs` and the container's `vision/*` are two
copies of the same logic and must be changed together (a note to merge them if it ever hurts). Crops on the host use Photon, now a pinned host dependency of the fork.

## 8. Status, 2026-12-23 (fork hive-v0.1.21, live on the spare for tenant lumen)

* **Built and live:** 640 px guardrail (v0.1.20); image store with sidecars, arrival description in the prompt, `look_at` (v0.1.21). Declared per deployment by `vision_dir` (a path inside the container).
  For lumen it is `/workspace/agent/images` = her group folder on the host (`groups/lumen/images`): **kept, but not in Syncthing and not necessarily in restic: a stopgap**.
* **Not built:** (a) a real detector: the container cannot reach `inference` (egress lockdown allows only the forwarder: gateway proxy port and router port), so it needs a forwarder alias or a
  router route; the wire format is in `detect.ts` (`POST <url>/detect`, answer `{"detections":[{"label","conf","box":[x0,y0,x1,y1]}]}` in pixels). Until then every picture says `objects: not available`
  and `look_at` works with fractions only. (b) Moving the store into the vault on Syncthing: needs the vault subfolder declared as synced, a mount allow-list root for it, the group's `additionalMounts`
  (it appears in the container under `/workspace/extra/...`), and `vision_dir` pointing there; plus a decision on retention. (c) `keep_image` for robot frames. (d) EXIF rotation.

