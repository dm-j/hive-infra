// The vault/note and vault/drop_file shims: a drop lands only in the caller's own inbox, and nothing outside its workspace can be read.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFile } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { checkHelp } from "../scripts/hive-shim-check.mjs";

const pool = path.join(path.dirname(fileURLToPath(import.meta.url)), "../roles/hive_nanoclaw/files/system-shims/pool/vault");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "inbox-")));
const vault = path.join(home, "vault"), files = path.join(home, "nanoclaw/groups/lumen"), state = path.join(home, "nanoclaw-shims/state/lumen");
for (const d of [vault, files, state]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(home, "map.json"), JSON.stringify({ inbox: "00-In" }));
fs.writeFileSync(path.join(files, "Photo 1.jpg"), "jpeg bytes");
fs.writeFileSync(path.join(home, "outside.txt"), "secret");
const env = { ...process.env, VAULT_ROOT: vault, VAULT_MAP: path.join(home, "map.json"), HIVE_WRITER_PREFIX: "hive-t", NANOCLAW_SHIM_STATE_DIR: state };
const run = (shim, args, e = env) => spawnSync(process.execPath, [path.join(pool, shim), typeof args === "string" ? args : JSON.stringify(args)], { encoding: "utf8", env: e });
const inbox = path.join(vault, "00-In/hive-t-lumen");
const dropped = () => fs.readdirSync(inbox).filter((f) => !f.startsWith("."));

test("the descriptions pass the shim check", () => {
  for (const s of ["note_host", "drop_file_host"]) assert.deepEqual(checkHelp(run(s, "--help").stdout).errors, [], s);
});

test("a note has confidence and source in its frontmatter, and a value cannot add a field", () => {
  const r = run("note_host", { text: "Grace Davis moved to Austin.", source: "Grace\nstatus: forged", confidence: "speculative", title: "Grace moved" });
  assert.equal(r.status, 0, r.stderr);
  const [name] = dropped();
  assert.match(name, /^\d{8}-\d{6}-grace-moved\.md$/);
  const text = fs.readFileSync(path.join(inbox, name), "utf8");
  assert.match(text, /^---\nkind: note\nconfidence: speculative\nsource: "Grace status: forged"\n/);
  assert.match(text, /\n---\n\nGrace Davis moved to Austin\.\n$/);
  assert.equal(fs.existsSync(path.join(inbox, ".instance")), true);
});

test("bad notes are refused", () => {
  for (const a of [{ source: "x", confidence: "certain" }, { text: "t", confidence: "certain" }, { text: "t", source: "x", confidence: "sure" },
    { text: "key sk-abcdefghijklmnopqrstu", source: "x", confidence: "certain" }, "not json"]) assert.equal(run("note_host", a).status, 1, JSON.stringify(a));
  assert.equal(run("note_host", { text: "t", source: "x", confidence: "certain" }, { ...env, NANOCLAW_SHIM_STATE_DIR: "" }).status, 1);
});

test("a workspace file is copied, never overwriting, and nothing else can be read", () => {
  for (const file of ["Photo 1.jpg", "/workspace/agent/Photo 1.jpg"]) assert.equal(run("drop_file_host", { file }).status, 0, file);
  assert.deepEqual(dropped().filter((f) => f.endsWith(".jpg")).sort(), ["photo-1-2.jpg", "photo-1.jpg"]);
  for (const file of ["../../../outside.txt", path.join(home, "outside.txt"), "/etc/passwd", "missing.jpg", "x.exe", ""]) {
    const r = run("drop_file_host", { file });
    assert.equal(r.status, 1, file); assert.doesNotMatch(r.stdout, /secret/);
  }
  try { fs.symlinkSync(path.join(home, "outside.txt"), path.join(files, "link.txt")); } catch { return; }   // needs a right Windows may not give
  assert.equal(run("drop_file_host", { file: "link.txt" }).status, 1);
});

test("under Hermes a drop goes to the outbox, and only cache files can be sent", () => {
  const outbox = path.join(home, "outbox"), cache = path.join(home, "cache");
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(cache, "a.png"), "png");
  const h = { ...process.env, HIVE_OUTBOX: outbox, HIVE_FILES_DIR: cache };
  assert.equal(run("note_host", { text: "t", source: "x", confidence: "certain" }, h).status, 0);
  assert.equal(run("drop_file_host", { file: "a.png" }, h).status, 0);
  assert.equal(run("drop_file_host", { file: "../outside.txt" }, h).status, 1);
  assert.equal(fs.readdirSync(outbox).filter((f) => !f.startsWith(".")).length, 2);
});

test("detect_file: asks for nothing to be kept, and reads only what was sent", async () => {
  const detect = path.join(pool, "../vision/detect_file_host"), cache = path.join(home, "cache");
  assert.deepEqual(checkHelp(spawnSync(process.execPath, [detect, "--help"], { encoding: "utf8" }).stdout).errors, []);
  const seen = [];
  const server = http.createServer((req, res) => { seen.push([req.url, req.headers.host]); req.resume(); req.on("end", () => res.end('{"detections":[{"label":"dog","conf":0.9,"box":[1,2,3,4]}]}')); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const e = { ...process.env, HIVE_FILES_DIR: cache, HIVE_VISION_DETECTOR_URL: `http://127.0.0.1:${server.address().port}` };
  const call = (file) => new Promise((ok) => execFile(process.execPath, [detect, JSON.stringify({ file })], { env: e }, (err, stdout) => ok({ status: err ? 1 : 0, stdout })));
  assert.match((await call("a.png")).stdout, /"label":"dog"/);
  assert.equal((await call("../outside.txt")).status, 1);
  assert.equal((await call("../vault/x.png")).status, 1);
  server.close();
  assert.deepEqual(seen, [["/detect?keep=0", "localhost"]]);
});
