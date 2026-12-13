// The old-transcript importer: its text repairs and its tolerant reader (no vault tools needed), plus an end-to-end run when a vault-tools checkout is given (HIVE_VT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeEntities, repairBrokenLatex, segment, idToTs, mapSpeaker, isSynthetic, run, parseArgs } from '../scripts/hive-transcripts-import.mjs';

test('entities decode once, with &amp; last', () => {
  assert.equal(decodeEntities('say &quot;hi&quot; &lt;b&gt; a &amp; b').text, 'say "hi" <b> a & b');
  assert.equal(decodeEntities('&amp;quot;').text, '&quot;');
});

test('a LaTeX \\rightarrow the old exporter broke across lines is joined', () => {
  const r = repairBrokenLatex('> a `x` $\nightarrow$ `y`\n> next\n');
  assert.equal(r.fixed, 1);
  assert.match(r.text, /\$\\rightarrow\$ `y`/);
  assert.equal(repairBrokenLatex('plain\nightarrow\n').fixed, 0, 'only after a quoted line');
});

test('block ids carry who and when', () => {
  assert.deepEqual(idToTs('lumen--dmj-20260817t094529-0500'), { who: 'lumen--dmj', ts: '2026-08-17T09:45:29-05:00' });
  assert.equal(idToTs('x-20260101t000000z').ts, '2026-01-01T00:00:00Z');
  assert.equal(idToTs('nonsense'), null);
});

const OLD = `---
type: transcript
date: "2026-06-22"
tags: [transcript]
---

# Transcript — 2026-06-22

> **David — 2026-06-21T20:51:54-05:00**
> Hello.

^david-20260621t205154-0500

> **Lumen — 2026-06-21T20:51:56-05:00**
> Hi there.
>
> Second paragraph.

^lumen-20260621t205156-0500

> **Lumen → DMJ - 2026-06-21T20:52:00-05:00**
> No id on this one.

> **David — 2026-06-21T20:53:00-05:00**
> First line.

> After an unquoted blank.

^david-20260621t205300-0500

> lost its header

^lumen--dmj-20260621t205400-0500

^unknown-20260621t205500-0500
`;

test('the tolerant reader: normal, missing id, split body, lost header, stray id', () => {
  const names = new Map([['lumen', 'Lumen'], ['dmj', 'DMJ'], ['david', 'David']]);
  const r = segment(OLD, names);
  assert.deepEqual(r.problems, []);
  assert.equal(r.blocks.length, 5);
  assert.equal(r.blocks[1].body, 'Hi there.\n\nSecond paragraph.');
  assert.equal(r.blocks[2].to, 'DMJ'); assert.equal(r.stats.noId, 1);
  assert.equal(r.blocks[3].body, 'First line.\n\nAfter an unquoted blank.'); assert.equal(r.stats.paragraphBreaks, 1);
  assert.equal(r.blocks[4].from, 'Lumen'); assert.equal(r.blocks[4].to, 'DMJ'); assert.equal(r.blocks[4].ts, '2026-06-21T20:54:00-05:00'); assert.equal(r.stats.headerless, 1);
  assert.equal(r.stats.orphanIds, 1);
});

test('a lost header with a name nobody has seen is reported, not guessed', () => {
  const r = segment('> orphan\n\n^zed-20260101t000000-0500\n', new Map());
  assert.equal(r.blocks.length, 0); assert.match(r.problems[0], /unknown name/);
});

test('speakers: agent gets its id, the owner one name, (Agent) dropped, unknown kept', () => {
  const cfg = { agentName: 'Lumen', agentId: 'hive-x-lumen', ownerName: 'David Markham-Jones', ownerNames: new Set(['David Markham-Jones', 'David']) };
  assert.deepEqual(mapSpeaker('Lumen', undefined, cfg), { from: 'Lumen', fromId: 'hive-x-lumen', agent: true });
  assert.equal(mapSpeaker('David', undefined, cfg).from, 'David Markham-Jones');
  assert.equal(mapSpeaker('Routine (Agent)', undefined, cfg).from, 'Routine');
  assert.equal(mapSpeaker('Unknown', undefined, cfg).from, 'Unknown');
});

test('synthetic files are told apart by their tags', () => {
  assert.equal(isSynthetic('---\ntype: transcript\ntags: [transcript, synthetic]\n---\n\nbody'), true);
  assert.equal(isSynthetic('---\ntags: [transcript]\n---\n\nbody'), false);
});

const VT = process.env.HIVE_VT;
test('end to end with the real vault tools: lands in the local day, reads back clean, source untouched', { skip: !VT || !existsSync(join(VT, 'src/transcript.mjs')) }, async () => {
  const d = mkdtempSync(join(tmpdir(), 'ti-'));
  try {
    const src = join(d, 'in', '2026', '06'); mkdirSync(src, { recursive: true });
    writeFileSync(join(src, '22.md'), OLD);
    writeFileSync(join(d, 'in', '_index.md'), '# index');
    const before = readFileSync(join(src, '22.md'), 'utf8');
    const rep = await run(parseArgs(['--vt', VT, '--in', join(d, 'in'), '--out', join(d, 'out'), '--instance', 'hive-t-lumen', '--dir', '20-Daily/Transcripts']));
    assert.equal(rep.verify.ok, true);
    assert.equal(rep.written, 5);
    const f = join(d, 'out', '20-Daily/Transcripts/2026/06/21/hive-t-lumen/lumen-legacy.md');   // written on the 21st (local), though the old file is the 22nd
    assert.ok(existsSync(f));
    assert.match(readFileSync(f, 'utf8'), /Lumen \(hive-t-lumen\) - 2026-06-21T20:51:56-05:00/);
    assert.equal(readFileSync(join(src, '22.md'), 'utf8'), before);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
