// The vault/read_wiki_path shim and the Hermes MCP adapter that offers it (needs a hive-vault-tools checkout beside this repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const shim = path.join(here, "../roles/hive_nanoclaw/files/system-shims/pool/vault/read_wiki_path_host");
const adapter = path.join(here, "../roles/hive_hermes/files/shim-mcp");
const tools = process.env.HIVE_VAULT_TOOLS || path.join(here, "../../hive-vault-tools");
const skip = !fs.existsSync(path.join(tools, "src/vault.mjs")) && "no hive-vault-tools checkout";

const vault = fs.mkdtempSync(path.join(os.tmpdir(), "vr-"));
fs.mkdirSync(path.join(vault, "Notes"));
fs.writeFileSync(path.join(vault, "Notes/A.md"), "## Plans\n\n- first\n- second ^b2\n\n> line one\n> line two ^q1\n");
fs.writeFileSync(path.join(path.dirname(vault), "outside.md"), "secret\n");
const env = { ...process.env, VAULT_ROOT: vault, HIVE_VAULT_TOOLS: tools };
const call = (link) => spawnSync(process.execPath, [shim, JSON.stringify({ link })], { encoding: "utf8", env });

test("reads one bullet, a quote block and a heading section", { skip }, () => {
  assert.match(call("Notes/A#^b2").stdout, /\(block, [^)]*\)[\s\S]*- second\n$/);
  assert.match(call("[[Notes/A#Plans#^q1]]").stdout, /> line one\n> line two\n$/);
  assert.match(call("Notes/A#Plans").stdout, /\(section, /);
});

test("refuses to leave the vault, and says so for what is not there", { skip }, () => {
  for (const link of ["../outside", "[[../outside]]", "Notes/Nope", ""]) {
    const r = call(link);
    assert.equal(r.status, 1, link); assert.doesNotMatch(r.stdout, /secret/);
  }
});

// The adapter runs scripts by their shebang, which Windows does not do.
test("the adapter lists and calls the shim over MCP", { skip: skip || (process.platform === "win32" && "needs shebang execution") }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sh-"));
  fs.copyFileSync(shim, path.join(dir, "read_wiki_path_host")); fs.chmodSync(path.join(dir, "read_wiki_path_host"), 0o755);
  const input = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" }, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_wiki_path", arguments: { link: "Notes/A#^b2" } } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n";
  const r = spawnSync(process.execPath, [adapter], { input, encoding: "utf8", timeout: 20000, env: { ...env, SHIM_DIR: dir } });
  const out = r.stdout.trim().split("\n").map((x) => JSON.parse(x)), by = (id) => out.find((x) => x.id === id).result;
  assert.deepEqual(by(2).tools.map((t) => t.name), ["read_wiki_path"]);
  assert.equal(by(3).isError, false); assert.match(by(3).content[0].text, /- second/);
});
