#!/usr/bin/env node
// Copies an OLD transcript tree (one file per UTC day: YYYY/MM/DD.md, many conversations mixed, free-form front matter) into the CURRENT
// transcript layout, deterministically, without a model:
//     <out>/<dir>/YYYY/MM/DD/<writer>/<conversation>.md      (the LOCAL day of each message; one writer per file; append only)
// It never formats anything by hand: it parses with hive-vault-tools' own parser and writes each message with its own producer (appendMessage), so the front
// matter, block ids and header form are exactly what a live recorder makes. The source is only read; nothing outside --out is written.
//
//   node scripts/hive-transcripts-import.mjs --vt <hive-vault-tools checkout> --in <old Transcripts dir> --out <target vault root> --instance <writer id>
//        [--agent-name Lumen] [--agent-id <full agent id>] [--owner-name "David Markham-Jones"] [--owner-alias David --owner-alias DMJ]
//        [--dir 20-Daily/Transcripts] [--conversation lumen-legacy] [--synthetic-conversation reconstructed]
//        [--no-decode-entities] [--attachments-to DIR] [--report FILE] [--dry-run] [--allow-problems]
//
// What it does to the text (each is counted in the report; nothing else is touched):
//  * Whole file set is read, every message is sorted by its true time (the old files are cut at UTC midnight, the new ones at the local day of the
//    timestamp, so a message moves to the day it was written).
//  * The old exporter turned the `\r` of LaTeX `\rightarrow` into a line break; those lines are joined back (`$` + `ightarrow$` -> `$\rightarrow$`).
//  * HTML entities the old exporter added (&quot; &lt; &gt; &amp; &#39;) are decoded once (turn off with --no-decode-entities).
//  * Speaker names: the agent (--agent-name) gets its full id (--agent-id, default = --instance); the owner's names (--owner-name and aliases) become one name,
//    with no recipient (a human's message has none); "X (Agent)" becomes "X"; anything else is kept as written. The recipient of an agent message is kept
//    only when the old header had one (`Lumen → DMJ`); none is invented.
//  * Files tagged `synthetic` (reconstructed from another memory, not live conversation) go to their own conversation (--synthetic-conversation).
// Output: a report (printed; --report FILE writes JSON). Exit 2 when something could not be read (listed with file and line) unless --allow-problems.
// Attachments (`![[attachments/x.jpg]]`) are listed, and copied only when --attachments-to is given (where they belong in the new vault is the operator's call).
import { readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, relative, sep, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseArgs(argv) {
  const o = { alias: [], decode: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    switch (a) {
      case '--vt': o.vt = next(); break;
      case '--in': o.in = next(); break;
      case '--out': o.out = next(); break;
      case '--instance': o.instance = next(); break;
      case '--agent-name': o.agentName = next(); break;
      case '--agent-id': o.agentId = next(); break;
      case '--owner-name': o.ownerName = next(); break;
      case '--owner-alias': o.alias.push(next()); break;
      case '--dir': o.dir = next(); break;
      case '--conversation': o.conversation = next(); break;
      case '--synthetic-conversation': o.synthetic = next(); break;
      case '--no-decode-entities': o.decode = false; break;
      case '--attachments-to': o.attachmentsTo = next(); break;
      case '--report': o.report = next(); break;
      case '--dry-run': o.dry = true; break;
      case '--allow-problems': o.allowProblems = true; break;
      default: throw new Error(`unknown option ${a}`);
    }
  }
  return o;
}

// ---- pure text repairs (exported for tests) ----
const ENTITIES = [[/&quot;/g, '"'], [/&#0?39;|&#x27;|&apos;/g, "'"], [/&lt;/g, '<'], [/&gt;/g, '>'], [/&amp;/g, '&']];
export function decodeEntities(s) {
  let n = 0;
  for (const [re, to] of ENTITIES) s = s.replace(re, () => { n++; return to; });   // &amp; last, so "&amp;quot;" becomes "&quot;", not a quote
  return { text: s, count: n };
}

// A quoted line, then an UNQUOTED line starting "ightarrow" (the tail of `\rightarrow`), then the quote resumes: join them.
export function repairBrokenLatex(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = []; let fixed = 0;
  for (const l of lines) {
    if (/^ightarrow\b/.test(l) && out.length && out[out.length - 1].startsWith('>')) { out[out.length - 1] += '\\r' + l; fixed++; }
    else out.push(l);
  }
  return { text: out.join('\n'), fixed };
}

// ---- a tolerant reader for the old files (the vault tools' own parser stops at the first oddity; the old files have a few) ----
// A message is: a header line `> **Name - TS**` (or `Name → To`), quoted body lines, then an id line `^id`. The old files also have:
//   * a message whose id line is missing (the id is only a label: the producer makes a new one);
//   * a body split by an UNQUOTED blank line (a paragraph break that lost its ">");
//   * a quote block whose header is missing: the id line still says who and when (`^lumen--dmj-20260817t094529-0500`), so the header is rebuilt from it.
// Anything else is reported with its line number, never guessed.
const HEADER_RE = /^> \*\*(.+?) [-\u2010-\u2015\u2212] (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2}))\*\*(?: (.+))?$/;
const ID_RE = /^\^([A-Za-z0-9-]+)$/;
const ID_TS_RE = /^(.*?)-?(\d{4})(\d{2})(\d{2})t(\d{2})(\d{2})(\d{2})([-pz])(\d{4})?$/;
export const slugOf = (x) => x.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function splitWho(raw) {
  const [fromRaw, toRaw] = raw.split(/ [\u2192\u2794] /);
  const one = (r) => { const m = r === undefined ? null : /^(.*\S) \(([a-z0-9][a-z0-9-]{0,63})\)$/.exec(r); return m ? [m[1], m[2]] : [r, undefined]; };
  const [from, fromId] = one(fromRaw), [to, toId] = one(toRaw);
  return { from, fromId, to, toId };
}
export function idToTs(id) {
  const m = ID_TS_RE.exec(id);
  if (!m) return null;
  const [, who, y, mo, d, h, mi, sec, sign, off] = m;
  const zone = sign === 'z' ? 'Z' : `${sign === 'p' ? '+' : '-'}${(off ?? '').slice(0, 2)}:${(off ?? '').slice(2)}`;
  if (sign !== 'z' && !off) return null;
  return { who, ts: `${y}-${mo}-${d}T${h}:${mi}:${sec}${zone}` };
}
export function segment(text, names = new Map()) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [], problems = [], stats = { headerless: 0, noId: 0, paragraphBreaks: 0, orphanIds: 0 };
  let cur = null, pendingBlank = false, started = false;
  const close = (id) => {
    if (!cur) return;
    if (cur.headerless) {
      const t = id ? idToTs(id) : null;
      if (!t) problems.push(`line ${cur.line}: quote block without a header or a usable id`);
      else {
        const [fa, ta] = t.who.split('--');
        const nm = (x) => (x === undefined ? undefined : names.get(x));
        const from = nm(fa), to = ta === undefined ? undefined : nm(ta);
        if (!from || (ta !== undefined && !to)) problems.push(`line ${cur.line}: header could not be rebuilt from the id ^${id} (unknown name)`);
        else { out.push({ from, fromId: undefined, to, toId: undefined, ts: t.ts, subject: undefined, body: cur.body.join('\n'), line: cur.line, rebuilt: true }); stats.headerless++; }
      }
    } else {
      if (!id) stats.noId++;
      out.push({ from: cur.from, fromId: cur.fromId, to: cur.to, toId: cur.toId, ts: cur.ts, subject: cur.subject, body: cur.body.join('\n'), line: cur.line });
    }
    cur = null; pendingBlank = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = HEADER_RE.exec(l);
    if (h) {
      close(null);
      const w = splitWho(h[1]);
      cur = { ...w, ts: h[2], subject: h[3], body: [], line: i + 1 }; started = true; continue;
    }
    const idm = ID_RE.exec(l);
    if (idm) { if (cur) close(idm[1]); else stats.orphanIds++; continue; }
    if (l.startsWith('>')) {
      started = true;
      if (!cur) cur = { headerless: true, body: [], line: i + 1 };
      if (pendingBlank && cur.body.length) { cur.body.push(''); stats.paragraphBreaks++; }
      pendingBlank = false;
      cur.body.push(l.replace(/^> ?/, ''));
      continue;
    }
    if (!l.trim()) { if (cur) pendingBlank = true; continue; }
    if (started) problems.push(`line ${i + 1}: text outside a message: ${l.slice(0, 40)}`);   // before the first quote it is front matter and title
  }
  close(null);
  return { blocks: out, problems, stats };
}

const SYNTH_RE = /^tags:\s*\[[^\]]*\bsynthetic\b/m;
export const isSynthetic = (text) => SYNTH_RE.test(text.split(/\n---\n/)[0] ?? '');

export function mapSpeaker(name, id, cfg) {
  const base = String(name).replace(/\s+\(Agent\)$/, '');
  if (base === cfg.agentName || base.toLowerCase() === `${cfg.agentName}`.toLowerCase()) return { from: cfg.agentName, fromId: cfg.agentId, agent: true };
  if (cfg.ownerNames.has(base)) return { from: cfg.ownerName, fromId: undefined, agent: false };
  return { from: base, fromId: id, agent: false };
}
export function mapRecipient(to, toId, cfg) {
  if (to == null) return { to: undefined, toId: undefined };
  const base = String(to).replace(/\s+\(Agent\)$/, '');
  if (cfg.ownerNames.has(base)) return { to: base, toId: undefined };   // `DMJ` stays `DMJ`: it is what the old header said
  return { to: base, toId };
}

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

export async function run(o) {
  for (const k of ['vt', 'in', 'out', 'instance']) if (!o[k]) throw new Error(`--${k} is required`);
  const T = await import(pathToFileURL(resolve(o.vt, 'src/transcript.mjs')).href);
  const cfg = {
    agentName: o.agentName ?? 'Lumen', agentId: o.agentId ?? o.instance,
    ownerName: o.ownerName ?? 'David Markham-Jones',
  };
  // Names that mean "the owner" when they SEND (a recipient keeps what the old header said). Default aliases: the first word of the owner's name.
  cfg.ownerNames = new Set([cfg.ownerName, cfg.ownerName.split(' ')[0], ...o.alias]);
  const root = resolve(o.in);
  const files = walk(root).filter((f) => f.endsWith('.md') && basename(f) !== '_index.md').sort();
  const rep = { files: files.length, messages: 0, written: 0, duplicates: 0, emptySkipped: 0, latexJoined: 0, entitiesDecoded: 0, movedDay: 0,
    byConversation: {}, speakers: {}, problems: [], attachments: [], days: new Set() };
  const msgs = [];
  const prepared = files.map((f) => {
    const raw = readFileSync(f, 'utf8');
    const rel = relative(root, f).split(sep).join('/');
    const fixed = repairBrokenLatex(raw); rep.latexJoined += fixed.fixed;
    return { rel, synthetic: isSynthetic(raw.replace(/\r\n/g, '\n')), text: fixed.text };
  });
  // Pass 1: every name that has a header, by the slug the ids use, so a header lost in one file can be rebuilt from another's names.
  const names = new Map();
  for (const p of prepared) for (const b of segment(p.text).blocks) for (const n of [b.from, b.to]) if (n) names.set(slugOf(n), n.replace(/\s+\(Agent\)$/, (m) => m));
  rep.rebuilt = 0; rep.noId = 0; rep.paragraphBreaks = 0; rep.orphanIds = 0;
  for (const { rel, synthetic, text } of prepared) {
    const parsed = segment(text, names);
    rep.rebuilt += parsed.stats.headerless; rep.noId += parsed.stats.noId; rep.paragraphBreaks += parsed.stats.paragraphBreaks; rep.orphanIds += parsed.stats.orphanIds;
    for (const p of parsed.problems) rep.problems.push(`${rel}: ${p}`);
    const m = /^(\d{4})\/(\d{2})\/(\d{2})\.md$/.exec(rel);
    for (const b of parsed.blocks) {
      let body = b.body;
      for (const a of body.matchAll(/!\[\[([^\]]+\.(?:jpe?g|png|gif|webp|pdf))\]\]/gi)) rep.attachments.push({ file: rel, ref: a[1] });
      if (o.decode) { const d = decodeEntities(body); body = d.text; rep.entitiesDecoded += d.count; }
      if (!body.trim()) { rep.emptySkipped++; continue; }
      msgs.push({ b, body, synthetic, srcDay: m ? `${m[1]}-${m[2]}-${m[3]}` : null, rel });
    }
  }
  msgs.forEach((x, i) => { x.i = i; x.t = new Date(x.b.ts).getTime(); });
  msgs.sort((a, b) => a.t - b.t || a.i - b.i);
  for (const x of msgs) {
    const { b } = x;
    const s = mapSpeaker(b.from, b.fromId, cfg), r = mapRecipient(b.to, b.toId, cfg);
    const conv = x.synthetic ? (o.synthetic ?? 'reconstructed') : (o.conversation ?? 'lumen-legacy');
    const localDay = b.ts.slice(0, 10);
    if (x.srcDay && x.srcDay !== localDay) rep.movedDay++;
    rep.speakers[`${b.from}${b.to ? ` -> ${b.to}` : ''}  =>  ${s.from}${r.to ? ` -> ${r.to}` : ''}`] = (rep.speakers[`${b.from}${b.to ? ` -> ${b.to}` : ''}  =>  ${s.from}${r.to ? ` -> ${r.to}` : ''}`] ?? 0) + 1;
    rep.messages++;
    if (o.dry) { rep.days.add(`${localDay}/${conv}`); rep.byConversation[conv] = (rep.byConversation[conv] ?? 0) + 1; continue; }
    const res = T.appendMessage(resolve(o.out), { instance: o.instance, conversation: conv, from: s.from, fromId: s.fromId, to: r.to, toId: r.toId, ts: b.ts, subject: b.subject, body: x.body },
      o.dir ? { dir: o.dir } : {});
    if (res.status === 'duplicate') rep.duplicates++; else rep.written++;
    rep.days.add(`${localDay}/${conv}`); rep.byConversation[conv] = (rep.byConversation[conv] ?? 0) + 1;
  }
  if (o.attachmentsTo && !o.dry) {
    mkdirSync(resolve(o.attachmentsTo), { recursive: true });
    for (const f of walk(root).filter((p) => /[\\/]attachments[\\/]/.test(p))) copyFileSync(f, join(resolve(o.attachmentsTo), basename(f)));
  }
  if (!o.dry) {
    // Read back what was written with the vault tools' own parser: every file must parse cleanly and hold exactly what was written.
    const base = join(resolve(o.out), o.dir ?? T.DEFAULT_TRANSCRIPTS_DIR);
    let blocks = 0; const bad = [];
    for (const f of existsSync(base) ? walk(base).filter((p) => p.endsWith('.md')) : []) {
      const r = T.parseTranscript(readFileSync(f, 'utf8'));
      blocks += r.blocks.length; for (const p of r.problems) bad.push(`${relative(base, f)}: ${p}`);
    }
    rep.verify = { blocksOnDisk: blocks, expected: rep.written, ok: blocks === rep.written && !bad.length, problems: bad.slice(0, 20) };
  }
  rep.days = rep.days.size;
  return rep;
}

export function printReport(rep, o) {
  const L = [];
  L.push(`${rep.messages} message(s) from ${rep.files} file(s) into ${rep.days} day/conversation file(s)${o.dry ? ' (DRY RUN: nothing written)' : ''}.`);
  if (!o.dry) L.push(`  written ${rep.written}, already there ${rep.duplicates}`);
  L.push(`  moved to a different day than their old file: ${rep.movedDay}; empty skipped: ${rep.emptySkipped}`);
  L.push(`  repairs: ${rep.latexJoined} broken \\rightarrow joined, ${rep.entitiesDecoded} HTML entities decoded, ${rep.rebuilt} lost header(s) rebuilt from the id, ${rep.noId} message(s) without an id (new id made), ${rep.paragraphBreaks} paragraph break(s) restored; ${rep.orphanIds} stray id line(s) with no message ignored`);
  L.push(`  conversations: ${Object.entries(rep.byConversation).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  L.push('  speakers (old => new):');
  for (const [k, v] of Object.entries(rep.speakers).sort((a, b) => b[1] - a[1])) L.push(`    ${String(v).padStart(6)}  ${k}`);
  if (rep.verify) L.push(`  read back with the vault tools' parser: ${rep.verify.blocksOnDisk} block(s) on disk, ${rep.verify.expected} expected: ${rep.verify.ok ? 'OK' : 'MISMATCH'}${rep.verify.problems.length ? ' ' + rep.verify.problems.join('; ') : ''}`);
  if (rep.attachments.length) L.push(`  attachments referenced: ${rep.attachments.length} (${o.attachmentsTo ? `copied to ${o.attachmentsTo}` : 'not copied: give --attachments-to DIR'})`);
  if (rep.problems.length) { L.push(`  NOT READ (${rep.problems.length}):`); for (const p of rep.problems.slice(0, 40)) L.push(`    ${p}`); }
  return L.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(64); }
  try {
    const rep = await run(o);
    console.log(printReport(rep, o));
    if (o.report) writeFileSync(o.report, JSON.stringify(rep, null, 2) + '\n');
    if ((rep.problems.length && !o.allowProblems) || (rep.verify && !rep.verify.ok)) process.exit(2);
  } catch (e) { console.error(e.message); process.exit(1); }
}
