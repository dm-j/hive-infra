# Speech to text for a Hermes deployment

Status: **live on `hive` for `hermes` since 2027-01-01** (`small`, CPU only). A real Telegram voice note was transcribed by it (about 4 s).

A voice note sent to Hermes is turned into text on the operator's own machines. Off unless the deployment declares it.

## Declaring it

```yaml
hermes_stt:
  model: Systran/faster-whisper-small          # runs on this machine's CPU
  # remote: "100.x.y.z:8000"                   # optional: a faster machine, tried first
  # remote_model: deepdml/faster-whisper-large-v3-turbo-ct2
```

Models and their revisions are pinned in `hive_stt_models`; the server image in `hive_stt_image` (both in `group_vars/all.yml`).

## How it works

* `stt` (container `hermes-stt`): Speaches, on the internal agents network only, offline. An apply task fetches the pinned model into the
  volume `hermes-stt-models` first; the server itself downloads nothing.
* `/opt/hive-run/stt-transcribe` (read-only in the Hermes container) is Hermes' command provider. It tries the remote server, then the local
  one; a server that does not answer `/health` within 3 seconds is skipped.
* The remote server is reached through `agent-gateway` (port 8001), like the detector.
* Hermes assumes English unless `stt.language` says otherwise, and echoes the transcript back in the chat.

## Not done

* The remote machine's server is set up by hand; it is not declared here. `remote` takes an address that only your tailnet can reach: the
  server has no password.
* `angel` (Windows) has no server yet.
