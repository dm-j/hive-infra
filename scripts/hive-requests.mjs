#!/usr/bin/env node
// Validates the concierge's request files (roles/hive_nanoclaw/files/system-templates/concierge/.../request-format.md, version 1) and
// prints them for the operator. Reads files given on the command line; never writes. Anything secret-looking is reported by FIELD NAME only,
// never echoed. Exit 0 when every file is valid, 1 when any is not.
//   hive-requests.mjs <file.json>...        (the `scripts/hive requests <deployment>` command passes the tenant's requests)
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const NAME = /^\d{8}-[a-z0-9][a-z0-9-]{0,60}\.json$/;
const ZONE = /^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS = ['agent', 'channel', 'timezone', 'capability', 'other'];
const SHIM_ID = /^[a-z0-9][a-z0-9_-]{0,31}\/[a-z0-9][a-z0-9_-]{0,31}$/;
// Shapes that look like credentials: long unbroken tokens, well-known prefixes, bot tokens, key blocks.
export const SECRETISH = [/[A-Za-z0-9_-]{32,}/, /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\b\d{8,10}:[A-Za-z0-9_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/];
const LIMIT = { summary: 300, about: 2000, notes: 500, text: 2000, name: 80, goal: 1000, limits: 1000, example: 300 };

function texts(value, path, out) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) texts(v, path ? `${path}.${k}` : k, out);
}

export function validateRequest(fileName, raw) {
  const errors = [];
  if (!NAME.test(fileName)) errors.push('file name must be YYYYMMDD-slug.json');
  let r;
  try { r = JSON.parse(raw); } catch { return { errors: [...errors, 'not valid JSON'], request: null }; }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { errors: [...errors, 'must be a JSON object'], request: null };
  const known = ['version', 'kind', 'summary', 'created', 'details'];
  for (const k of Object.keys(r)) if (!known.includes(k)) errors.push(`unknown field ${k}`);
  if (r.version !== 1) errors.push('version must be 1');
  if (!KINDS.includes(r.kind)) errors.push(`kind must be one of ${KINDS.join(', ')}`);
  if (typeof r.summary !== 'string' || !r.summary.trim() || r.summary.length > LIMIT.summary) errors.push('summary: one sentence, up to 300 characters');
  if (r.created !== undefined && (typeof r.created !== 'string' || Number.isNaN(Date.parse(r.created)))) errors.push('created, when present, must be an ISO date-time');
  const d = r.details;
  if (!d || typeof d !== 'object' || Array.isArray(d)) { errors.push('details must be an object'); return { errors, request: r }; }
  const only = (allowed) => { for (const k of Object.keys(d)) if (!allowed.includes(k)) errors.push(`details: unknown field ${k}`); };
  const str = (k, max, required = true) => {
    if (d[k] === undefined) { if (required) errors.push(`details.${k} is required`); return; }
    if (typeof d[k] !== 'string' || !d[k].trim() || d[k].length > max) errors.push(`details.${k}: text up to ${max} characters`);
  };
  const names = (k, required = false) => {
    if (d[k] === undefined) { if (required) errors.push(`details.${k} is required`); return; }
    if (!Array.isArray(d[k]) || d[k].length > 20 || d[k].some((n) => typeof n !== 'string' || !n.trim() || n.length > 40)) errors.push(`details.${k}: up to 20 short names`);
  };
  const zone = (k, required = true) => {
    if (d[k] === undefined) { if (required) errors.push(`details.${k} is required`); return; }
    if (typeof d[k] !== 'string' || !ZONE.test(d[k])) errors.push(`details.${k} must be an IANA zone such as America/Chicago`);
  };
  if (r.kind === 'agent') {
    only(['folder', 'name', 'timezone', 'quiet_hours', 'about', 'others_may_use']);
    if (typeof d.folder !== 'string' || !SLUG.test(d.folder)) errors.push('details.folder must be a lowercase slug');
    str('name', LIMIT.name); zone('timezone'); str('about', LIMIT.about); names('others_may_use');
    if (d.quiet_hours !== undefined) {
      const q = d.quiet_hours;
      if (!q || typeof q !== 'object' || !HHMM.test(q.from || '') || !HHMM.test(q.to || '') || Object.keys(q).length !== 2) errors.push('details.quiet_hours must be {"from": "HH:MM", "to": "HH:MM"}');
    }
  } else if (r.kind === 'channel') {
    only(['channel', 'who_may_talk', 'notes']);
    if (typeof d.channel !== 'string' || !SLUG.test(d.channel)) errors.push('details.channel must be a lowercase name');
    names('who_may_talk', true); str('notes', LIMIT.notes, false);
  } else if (r.kind === 'capability') {
    only(['agent', 'goal', 'limits', 'example', 'existing']);
    if (typeof d.agent !== 'string' || !SLUG.test(d.agent)) errors.push('details.agent must be a lowercase slug');
    str('goal', LIMIT.goal); str('limits', LIMIT.limits, false); str('example', LIMIT.example, false);
    if (d.existing !== undefined && (typeof d.existing !== 'string' || !SHIM_ID.test(d.existing))) errors.push('details.existing must be a shim id such as journal/append');
  } else if (r.kind === 'timezone') {
    only(['timezone']); zone('timezone');
  } else if (r.kind === 'other') {
    only(['text']); str('text', LIMIT.text);
  }
  const all = [];
  texts(r, '', all);
  for (const [path, v] of all) if (SECRETISH.some((re) => re.test(v))) errors.push(`${path}: looks like a secret (value not shown); requests must never contain one`);
  return { errors, request: r };
}

export function render(fileName, { errors, request }) {
  const lines = [`${errors.length ? 'INVALID' : 'ok     '} ${fileName}`];
  for (const e of errors) lines.push(`        problem: ${e}`);
  if (!errors.length) {
    lines.push(`        ${request.kind}: ${request.summary}`);
    for (const [k, v] of Object.entries(request.details)) lines.push(`        ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
  }
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  let bad = 0;
  for (const f of files) {
    const res = validateRequest(basename(f), readFileSync(f, 'utf8'));
    if (res.errors.length) bad++;
    console.log(render(basename(f), res));
  }
  console.log(`requests: ${files.length} file(s), ${bad} invalid`);
  process.exit(bad ? 1 : 0);
}
