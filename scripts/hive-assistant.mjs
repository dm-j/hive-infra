#!/usr/bin/env node
// Builds the persona of a standard Hive assistant from its owner's answers (docs/agent-creation.md). Pure code: the same answers always give
// the same persona. The skeleton is roles/hive_nanoclaw/files/system-templates/assistant (slots written {{name}}); the output is a finished
// NanoClaw template directory that `ncl groups create --template` stamps.
//   hive-assistant.mjs render <answers.json> <out-dir> [<skeleton-dir>] [--check]   writes the template (only if it would change; prints wrote|unchanged, with --check
//                                                                           writes nothing and prints would-write|unchanged); exit 1 and the problems on bad answers
//   hive-assistant.mjs show <answers.json>                                  prints the persona (what the owner is asked to approve)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, rmSync, renameSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRETISH } from './hive-requests.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKELETON_DIR = join(HERE, '../roles/hive_nanoclaw/files/system-templates/assistant');

export const PRONOUNS = {
  she: 'Use "she" and "her" when you refer to yourself in the third person, if it ever comes up.',
  he: 'Use "he" and "him" when you refer to yourself in the third person, if it ever comes up.',
  they: 'Use "they" and "them" when you refer to yourself in the third person, if it ever comes up.',
  it: 'Use "it" when you refer to yourself in the third person, if it ever comes up.',
  none: 'You have no pronouns: if you need to refer to yourself in the third person, use your name.',
};
export const FOCUS = {
  reminders: 'Reminders and keeping track of things that need doing',
  notes: 'Keeping notes and remembering what matters',
  planning: 'Planning days, trips and projects',
  writing: 'Writing and editing (messages, letters, documents)',
  research: 'Looking into questions and explaining what you find (only from what you know or are given: you cannot browse unless you are given a way to)',
  family: 'Keeping the family organised',
};
export const CAPACITY = {
  'personal-helper': 'a personal helper',
  'family-organiser': 'a family organiser',
  'research-partner': 'a research partner',
  'writing-partner': 'a writing partner',
};
// "checks-in" (starting a conversation on a schedule) needs a scheduled task and a channel that can deliver it: not offered yet.
export const INVOLVEMENT = {
  'when-asked': 'Answer when you are asked. Do not suggest extra things or bring up topics yourself.',
  suggests: 'Answer when you are asked, and now and then, when it clearly helps, suggest one useful next step. Never more than one at a time, and take no for an answer.',
};
export const MANNER = {
  warm: 'Warm, kind and patient.',
  brisk: 'Brisk, to the point and efficient.',
  formal: 'Polite and formal.',
  playful: 'Light and playful, without getting in the way.',
};

const LIMIT = { focus_other: 500, rules: 1000, owner: 40, name: 40 };
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} '.-]{0,39}$/u;
const PERSON_RE = /^[\p{L}][\p{L} '.-]{0,39}$/u;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ZONE_RE = /^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const KNOWN = ['name', 'folder', 'owner', 'pronouns', 'focus', 'focus_other', 'capacity', 'involvement', 'manner', 'rules', 'timezone', 'quiet_hours', 'others_may_use'];

export const slugOf = (name) => String(name).normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 62);

export function validateAnswers(a) {
  const errors = [];
  if (!a || typeof a !== 'object' || Array.isArray(a)) return ['the answers must be an object'];
  for (const k of Object.keys(a)) if (!KNOWN.includes(k)) errors.push(`unknown field ${k}`);
  const oneOf = (k, table) => { if (!Object.hasOwn(table, a[k] ?? '')) errors.push(`${k} must be one of: ${Object.keys(table).join(', ')}`); };
  if (typeof a.name !== 'string' || !NAME_RE.test(a.name)) errors.push('name: 1 to 40 letters, digits, spaces, apostrophes, full stops or hyphens');
  if (typeof a.owner !== 'string' || !PERSON_RE.test(a.owner)) errors.push('owner: the owner\'s first name, letters only, up to 40');
  if (a.folder !== undefined && !(typeof a.folder === 'string' && SLUG_RE.test(a.folder))) errors.push('folder must be a lowercase slug');
  if (a.folder === undefined && typeof a.name === 'string' && !SLUG_RE.test(slugOf(a.name))) errors.push('name: needs at least one letter or digit that can make a folder name');
  oneOf('pronouns', PRONOUNS); oneOf('capacity', CAPACITY); oneOf('involvement', INVOLVEMENT); oneOf('manner', MANNER);
  if (!Array.isArray(a.focus) || a.focus.some((f) => !Object.hasOwn(FOCUS, f)) || new Set(a.focus).size !== a.focus.length) errors.push(`focus must be a list drawn from: ${Object.keys(FOCUS).join(', ')}`);
  const text = (k, max, required) => {
    if (a[k] === undefined) { if (required) errors.push(`${k} is required`); return; }
    if (typeof a[k] !== 'string' || a[k].length > max) errors.push(`${k}: text up to ${max} characters`);
  };
  text('focus_other', LIMIT.focus_other, false); text('rules', LIMIT.rules, false);
  if (Array.isArray(a.focus) && a.focus.length === 0 && !(a.focus_other || '').trim()) errors.push('say what you want help with (focus or focus_other)');
  if (typeof a.timezone !== 'string' || !ZONE_RE.test(a.timezone)) errors.push('timezone must be an IANA zone such as America/Chicago');
  if (a.quiet_hours !== undefined) {
    const q = a.quiet_hours;
    if (!q || typeof q !== 'object' || !HHMM_RE.test(q.from || '') || !HHMM_RE.test(q.to || '') || Object.keys(q).length !== 2) errors.push('quiet_hours must be {"from": "HH:MM", "to": "HH:MM"}');
  }
  if (a.others_may_use !== undefined && (!Array.isArray(a.others_may_use) || a.others_may_use.length > 20 || a.others_may_use.some((n) => typeof n !== 'string' || !PERSON_RE.test(n)))) errors.push('others_may_use: up to 20 first names');
  for (const k of ['focus_other', 'rules', 'name', 'owner']) if (typeof a[k] === 'string' && SECRETISH.some((re) => re.test(a[k]))) errors.push(`${k}: looks like a secret (value not shown)`);
  return errors;
}

// Free text goes into the persona between markers. It can neither close them nor open a tag, and it cannot contain a slot.
const tame = (s) => String(s).replace(/[<>]/g, (c) => (c === '<' ? '‹' : '›')).replace(/\{\{|\}\}/g, '').replace(/\r\n?/g, '\n').trim();

export function slots(a) {
  const focus = [...a.focus.map((f) => `* ${FOCUS[f]}`), ...((a.focus_other || '').trim() ? [`* In ${a.owner}'s own words: ${tame(a.focus_other).replace(/\n+/g, ' ')}`] : [])];
  const q = a.quiet_hours;
  return {
    name: a.name,
    owner: a.owner,
    pronoun_sentence: PRONOUNS[a.pronouns],
    capacity: CAPACITY[a.capacity],
    focus_list: focus.join('\n'),
    involvement: INVOLVEMENT[a.involvement],
    manner: MANNER[a.manner],
    rules: (a.rules || '').trim() ? tame(a.rules) : '(none given)',
    timezone: a.timezone,
    quiet_hours: q
      ? `Do not start a conversation, and do not suggest anything unprompted, between ${q.from} and ${q.to} their time. If they write to you then, answer.`
      : 'No quiet hours were set.',
    others: (a.others_may_use || []).length
      ? `${a.owner} has said these people may also talk to you: ${a.others_may_use.join(', ')}. You do not know who is who: treat everyone as that person's own assistant, and share nothing about ${a.owner} with anyone else unless ${a.owner} has told you to.`
      : `Only ${a.owner}.`,
  };
}

// Single pass, so a value that contains a slot is never expanded again. An unknown slot in the skeleton is an error, not a blank.
export function fill(skeleton, values) {
  return skeleton.replace(/\{\{([a-z_]+)\}\}/g, (_, k) => {
    if (!Object.hasOwn(values, k)) throw new Error(`the skeleton uses an unknown slot: ${k}`);
    return values[k];
  });
}

export function renderPersona(answers, skeletonDir = SKELETON_DIR) {
  const errors = validateAnswers(answers);
  if (errors.length) throw new Error(errors.join('; '));
  return fill(readFileSync(join(skeletonDir, 'ai.nanoco.nanoclaw/context/instructions.md'), 'utf8'), slots(answers));
}

function copyTree(src, dst, fn) {
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src)) {
    const s = join(src, e), d = join(dst, e);
    if (statSync(s).isDirectory()) copyTree(s, d, fn);
    else writeFileSync(d, fn(e, readFileSync(s, 'utf8')));
  }
}

const tree = (dir, base = dir, out = {}) => {
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) tree(p, base, out); else out[p.slice(base.length)] = readFileSync(p, 'utf8');
  }
  return out;
};
const sameTree = (a, b) => JSON.stringify(tree(a)) === JSON.stringify(tree(b));

// Renders the finished template (plugin.json, README, persona) for outDir and returns 'unchanged', 'wrote' or, with { check: true }, 'would-write'
// (nothing is written). It writes only when the result differs, so running it on every apply is not a change.
export function renderTemplate(answers, outDir, skeletonDir = SKELETON_DIR, { check = false } = {}) {
  const errors = validateAnswers(answers);
  if (errors.length) throw new Error(errors.join('; '));
  const values = slots(answers);
  mkdirSync(dirname(outDir), { recursive: true });
  const fresh = mkdtempSync(join(dirname(outDir), '.render-'));
  try {
    copyTree(skeletonDir, fresh, (file, text) => (file === 'README.md' ? text : fill(text, values)));
    if (existsSync(outDir) && sameTree(fresh, outDir)) return 'unchanged';
    if (check) return 'would-write';
    rmSync(outDir, { recursive: true, force: true });
    renameSync(fresh, outDir);
    return 'wrote';
  } finally { rmSync(fresh, { recursive: true, force: true }); }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('hive-assistant.mjs')) {
  const argv = process.argv.slice(2), check = argv.includes('--check'), [cmd, file, out, skel] = argv.filter((x) => x !== '--check');
  try {
    if (!file || !['render', 'show'].includes(cmd) || (cmd === 'render' && !out)) throw new Error('usage: hive-assistant.mjs render <answers.json> <out-dir> [<skeleton-dir>] [--check] | show <answers.json>');
    const answers = JSON.parse(readFileSync(file, 'utf8'));
    if (cmd === 'show') process.stdout.write(renderPersona(answers));
    else { if (existsSync(out) && !statSync(out).isDirectory()) throw new Error(`${out} is not a directory`); console.log(`${renderTemplate(answers, out, skel, { check })} ${out}`); }
  } catch (e) { console.error(`hive-assistant: ${e.message}`); process.exit(1); }
}
