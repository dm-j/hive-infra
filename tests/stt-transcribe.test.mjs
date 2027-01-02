// The speech-to-text client: tries each server in turn. A stub `curl` on PATH stands in for the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../roles/hive_hermes/files/stt-transcribe", import.meta.url));
const skip = process.platform === "win32" && "needs a POSIX shell";

function run(args, { up = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "stt-"));
  writeFileSync(join(dir, "curl"), `#!/bin/sh
for a in "$@"; do printf '%s\\n' "$a" >> "${dir}/calls"; case $p in -o) out=$a ;; esac; p=$a; url=$a; done
case $url in ${up || "none"}*) echo "heard by $url" > "$out" ;; *) exit 7 ;; esac
`);
  chmodSync(join(dir, "curl"), 0o755);
  const out = join(dir, "out.txt");
  const r = spawnSync("sh", [script, args[0], out, ...args.slice(1)], { env: { ...process.env, PATH: dir + delimiter + process.env.PATH }, encoding: "utf8" });
  const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
  return { status: r.status, out: read(out), calls: read(join(dir, "calls")) };
}

test("the first server that answers wins", { skip }, () => {
  const r = run(["/a/v.ogg", "en", "http://far:1", "big", "http://near:2", "small"], { up: "http://far:1" });
  assert.equal(r.status, 0);
  assert.match(r.out, /far:1/);
  assert.doesNotMatch(r.calls, /near:2/);
});

test("falls back to the next server with that server's model", { skip }, () => {
  const r = run(["/a/v.ogg", "en", "http://far:1", "big", "http://near:2", "small"], { up: "http://near:2" });
  assert.equal(r.status, 0);
  assert.match(r.out, /near:2/);
  assert.match(r.calls, /model=small/);
});

test("fails, leaving no transcript, when none answers", { skip }, () => {
  const r = run(["/a/v.ogg", "en", "http://near:2", "small"]);
  assert.equal(r.status, 1);
  assert.equal(r.out, "");
});

test("refuses a file name curl would read as options", { skip }, () => {
  const r = run(["/a/v.ogg;type=x", "en", "http://near:2", "small"], { up: "http://near:2" });
  assert.equal(r.status, 2);
  assert.equal(r.calls, "");
});
