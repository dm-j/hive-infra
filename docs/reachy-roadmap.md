# Reachy Mini and Lumen vision: roadmap and what is left

Written 2026-12-23 (evening), the day the design, the robot-free code and the first live image release all landed. Designs: `docs/reachy.md` (the body), `docs/lumen-vision.md` (pictures).
Code: `dm-j/lumen-reachy` (branch `dev`, 153 tests) and the fork `hive-nanoclaw` (live: hive-v0.1.21 on the spare, tenant lumen). Evidence labels as in `docs/status.md`.

## 1. Where things stand

| Area | State |
|---|---|
| Lumen sees pictures | **Live**, tested over Telegram (a dog, 2026-12-23). hive-v0.1.19 (images), v0.1.20 (scaled to fit 640 px), v0.1.21 (store, sidecars, `look_at`). |
| Pictures kept and zoomable | **Live, stopgap location**: `/workspace/agent/images` (her group folder on the host; not Syncthing, restic unknown). **No detector**: pictures say `objects: not available`; zooming by fractions works. Not yet tried with a real photo. |
| Governor, limits, noise stop, attention, wake engine, bridge protocol core | **Built and tested against the simulator** (no robot). Limits accepted provisionally by the operator. |
| Bridge transport, robot adapter, detector, STT/TTS, host channel adapter, shim tools | **Not started** (each needs a fact only the robot or the model machine can give). |
| The robot | Arrives 2026-12-24. Nothing has touched it. Plan: `lumen-reachy/docs/first-contact.md`. |

## 2. The robot day (2026-12-24): in order, operator present

1. Read-only look: daemon version and status, camera specs, present pose, doa (first-contact section 1). Record in `notes/first-contact-<date>.md`.
2. On the Pi (ssh, read-only): package versions, how the daemon starts, whether `tailscale serve` exists, whether the mic and camera can be read while the daemon runs (section 2).
3. Governor against the real daemon, `first_run` profile, loopback only: sign check, one axis at a time, then the streaming run. **Needs the arming gate first** (below).
4. Noise stop calibrated and tested; the step test begins with the loud noise (operator's rule); then the stepped approach to the limits (`step-test.md`).
5. Write the measured results into the limits file's evidence; the operator accepts, tightens or loosens `padded`.

**Build before the robot day (robot-free, lumen-reachy):** the arming gate in `NoiseStop` and the step-test runner (a test that moves without the gate must fail); a real-robot adapter stub with the same interface as the simulator one; a notes template.

## 3. After the robot day: the next robot steps (each one an operator go-ahead)

1. Bridge transport (WebSocket over `tailscale serve`, tailnet identity) on the Pi, daemon loopback-only (design rules S1, S2: `ws/raw/write` must be unreachable).
2. Camera frames and the attention controller on real detections; replay corpus recording starts.
3. Microphone: VAD, wake word, STT. Speaker: TTS. Decide where STT and TTS run (open question).
4. Host side in the fork: the `reachy` channel adapter (native; registry row in `docs/channels.md`, via `hive-add-channel`) and the shim tools (`look`, `expression`, `stop`, triggers, `keep_image`; via `hive-add-shim`).
5. Wake engine fed by real signals and a judge model; tune the threshold offline from the decision log.

## 4. Lumen vision: what is left

1. **A detector** on the Mac Mini (`inference`): pick by testing 3 candidates on the operator's own photos (stills: Grounding DINO or SAM 3-class; robot video: YOLOE-26 or YOLO-World; licences differ). Wire format is fixed in `detect.ts`.
2. **Reach it from the agent container**: the egress lockdown allows only the forwarder; add a forwarder alias or a router route, then declare `vision_detector_url`. (A CPU detector on the spare is the operator's accepted slow fallback; it needs the same route.)
3. **Move the store into the vault on Syncthing** (operator wants Telegram pictures kept there): declare the subfolder as synced, add a mount allow-list root, set the group's `additionalMounts`, point `vision_dir` at `/workspace/extra/...`; decide retention; add the privacy row; check restic coverage.
4. `keep_image` for robot frames (frames stay transient and outside Syncthing/restic until Lumen keeps one).
5. EXIF rotation before detection; a `docs/privacy.md` row for kept pictures; the shim-adherence test for `look_at`.

## 5. Decisions and checks waiting for the operator

* H1, H2, H4, H6, H7 in `docs/my-todo.md` (daemon check from the server, E2B audio on the Mac Mini, Clef 2 tags, visitor notice, open answers).
* The Syncthing copy of `my-todo.md` (`/home/nanotest/Hive/my-todo.md`) has not been updated: a server change that needs a go-ahead and a route.
* STT and TTS location and voice; whether a person arriving is an event to Lumen; hold-face-steady while someone speaks.
* Merging `lumen-reachy` `dev` into `main` (the operator's call; `dev` is the working target).
* Check `debug_inference` is off wherever it was turned on (`docs/status.md`): pictures would be captured in clear.

## 6. Risks to keep in view

* **The robot's physical safety** rests on the governor, the noise stop, the power button and a watching human. Simulator passes prove logic, not motors; antenna limits and all accelerations and jerks are chosen, not vendor figures.
* **Privacy**: the camera and microphone are in a home office only; any public placement needs its own review. Frames and pictures are untrusted input.
* **The Windows PC is not the server**: fork releases are gated on tests run here (Windows failures are noise: 49 container tests already fail at baseline); the server has no fork checkout with git. A proper gate run on the server would be better.
* **Prompt-cache stability**: adding `look_at` changed the tool list for image-enabled agents once; keep tool text fixed from now on.
