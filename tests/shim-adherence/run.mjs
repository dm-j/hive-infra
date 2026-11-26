// Shim adherence test: does the agent USE a shim when the task clearly calls for it, and leave it alone when it does not?
// Runs inside a throwaway container on the router network (see README). Real model, first assistant turn only.
//   node run.mjs spec.json [repeats]        spec: {model, system, tools:[{name,description,input_schema}], cases:[{prompt, expect:"use"|"avoid", tool?, history?:[{role,content}...]}]}  (history: earlier turns, to test a conversation that has already gone the wrong way)
// A case passes when: expect "use": the first reply calls `tool` (and no other of the spec's tools); expect "avoid": the first reply calls none of the
// spec's tools. A call to a tool that is NOT in the spec (a made-up name such as google_search) is not a shim failure, but it is counted and reported
// as a WARNING per case: in production such a call is rejected, and a model that does it often wastes turns.
// Exit 0 only when every run of every case passes. Output: one line per case with k/n, then the failures' replies (no secrets: prompts are test text).
import fs from "node:fs";
const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const repeats = Number(process.argv[3] ?? 3);
const URL_ = (process.env.ROUTER_URL ?? "http://prefixrouter:8787") + "/v1/messages";
async function ask(prompt, history = []) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": "unused" },
      body: JSON.stringify({ model: spec.model ?? "role/conversational-agent", max_tokens: 600, system: spec.system, tools: spec.tools, messages: [...history, { role: "user", content: prompt }] }) });
    if (r.ok) return r.json();
    if (i === 2) throw new Error(`router ${r.status}`);
  }
}
let bad = 0; const failures = []; const ghosts = [];
for (const c of spec.cases) {
  let ok = 0;
  for (let n = 0; n < repeats; n++) {
    const res = await ask(c.prompt, c.history ?? []);
    const calls = res.content.filter((b) => b.type === "tool_use").map((b) => b.name);
    const known = new Set(spec.tools.map((t) => t.name));
    const used = calls.filter((u) => known.has(u));
    ghosts.push(...calls.filter((u) => !known.has(u)).map((g) => [c.prompt.slice(0, 50), g]));
    const pass = c.expect === "use" ? used.length > 0 && used.every((u) => u === c.tool) : used.length === 0;
    if (pass) ok++;
    else failures.push({ prompt: c.prompt, expect: c.expect, tool: c.tool, used: calls, text: res.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").slice(0, 200) });
  }
  if (ok !== repeats) bad++;
  console.log(`${ok === repeats ? "PASS" : "FAIL"} ${ok}/${repeats}  [${c.expect}${c.tool ? " " + c.tool : ""}] ${c.prompt.slice(0, 90)}`);
}
if (failures.length) { console.log("\nFAILED RUNS"); for (const f of failures) console.log(JSON.stringify(f)); }
if (ghosts.length) { console.log("\nWARNING: calls to tools that are not in the list"); for (const [p, g] of ghosts) console.log(`  ${g}   (${p}...)`); }
console.log(`\ncases: ${spec.cases.length}, failing: ${bad}, made-up tool calls: ${ghosts.length}`);
process.exit(bad ? 1 : 0);
