#!/usr/bin/env node
// Turns day-long transcript files in the older layout (one file per day, many conversations mixed, free-form front matter) into the fixture layout
// scripts/hive-trial seed reads:  <out>/YYYY-MM-DD/<conversation>.md  in the form hive-vault-tools itself writes.
// It does not format anything by hand: it parses the old file with the vault tools' own parser and appends each message with the vault tools' own producer,
// so the front matter, block ids and times are exactly what a real recorder would have made. The old block ids are replaced by the producer's.
//   node scripts/hive-trial-convert.mjs --vt <hive-vault-tools checkout> --out <dir> [--instance hive-maple-marshall] [--conversation old-day] FILE...
// Reads only the files named; writes only under --out (and a scratch directory it removes).
import { mkdtempSync, readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const files = argv.filter((a, i) => !a.startsWith('--') && !String(argv[i - 1] ?? '').startsWith('--'));
const vt = val('vt'), out = val('out'), instance = val('instance', 'hive-maple-marshall'), conversation = val('conversation', 'old-day');
if (!vt || !out || !files.length) { console.error('usage: hive-trial-convert.mjs --vt <vault-tools checkout> --out <dir> [--instance ID] [--conversation NAME] FILE...'); process.exit(64); }

const T = await import(pathToFileURL(resolve(vt, 'src/transcript.mjs')).href);
const scratch = mkdtempSync(join(tmpdir(), 'trial-convert-'));
let n = 0, skipped = 0;
try {
  for (const f of files) {
    const text = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    const blocks = T.parseTranscript(text).blocks ?? T.parseTranscript(text);
    for (const b of blocks) {
      if (!b.body?.trim()) { skipped++; continue; }
      const r = T.appendMessage(scratch, { instance, conversation, from: b.from, fromId: b.fromId, to: b.to, toId: b.toId, ts: b.ts, subject: b.subject, body: b.body });
      if (r.status === 'error') { console.error(`${f}: ${r.error}`); process.exit(1); }
      n++;
    }
  }
  const walk = (d) => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const made = [];
  for (const p of walk(scratch)) {
    const m = /(\d{4})\/(\d{2})\/(\d{2})\/[^/]+\/([a-z0-9-]+)\.md$/.exec(p.replace(/\\/g, '/'));
    if (!m) continue;
    const dir = join(out, `${m[1]}-${m[2]}-${m[3]}`); mkdirSync(dir, { recursive: true });
    copyFileSync(p, join(dir, `${m[4]}.md`)); made.push(`${m[1]}-${m[2]}-${m[3]}/${m[4]}.md`);
  }
  console.log(`${n} message(s) converted (${skipped} empty skipped) into ${made.length} file(s) under ${out}:`);
  for (const x of made.sort()) console.log(`  ${x}`);
} finally { rmSync(scratch, { recursive: true, force: true }); }
