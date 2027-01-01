// The vault/ask shim against a stand-in Seeker on a Unix socket.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const shim = path.join(path.dirname(fileURLToPath(import.meta.url)), "../roles/hive_nanoclaw/files/system-shims/pool/vault/ask_host");
const run = (args, env) => new Promise((done) => execFile(process.execPath, [shim, JSON.stringify(args)], { env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })));

test("asks the Seeker and prints its answer; failures say what to do", { skip: process.platform === "win32" && "needs Unix sockets" }, async () => {
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "va-")), "s.sock"), seen = [];
  let status = 200;
  const server = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { seen.push([req.url, JSON.parse(b)]); res.writeHead(status); res.end(JSON.stringify(status === 200 ? { ok: true, markdown: "It was Tuesday. [[N#^a]]" } : { ok: false })); }); });
  await new Promise((r) => server.listen(sock, r));
  try {
    assert.equal((await run({ question: "When?" }, { SEEKER_SOCKET: sock })).stdout, "It was Tuesday. [[N#^a]]\n");
    assert.deepEqual(seen[0], ["/v1/ask", { question: "When?", detail: "medium" }]);
    for (const [s, words] of [[429, /busy/], [422, /another way/]]) { status = s; const r = await run({ question: "When?" }, { SEEKER_SOCKET: sock }); assert.equal(r.code, 1); assert.match(r.stderr, words); }
    assert.match((await run({ question: " " }, { SEEKER_SOCKET: sock })).stderr, /required/);
    assert.match((await run({ question: "x" }, { SEEKER_SOCKET: sock + ".none" })).stderr, /not answering/);
  } finally { server.close(); }
});
