import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { checkHelp, checkShim } = await import(join(dirname(fileURLToPath(import.meta.url)), '../scripts/hive-shim-check.mjs'));
const good = { description: 'Use when the owner asks you to note, log or journal something for the day. Not for questions.',
  inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: 'The text, in the owner\'s words.' } } } };

test('a trigger-only description passes with no warnings', () => assert.deepEqual(checkHelp(JSON.stringify(good)), { errors: [], warnings: [] }));
test('the description must start "Use when", be one short line', () => {
  assert.ok(checkHelp(JSON.stringify({ ...good, description: 'Journal writer.' })).errors.some((e) => e.includes('Use when')));
  assert.ok(checkHelp(JSON.stringify({ ...good, description: 'Use when x.\nMore.' })).errors.some((e) => e.includes('one line')));
  assert.ok(checkHelp(JSON.stringify({ ...good, description: 'Use when ' + 'x'.repeat(300) })).errors.some((e) => e.includes('max 300')));
});
test('mechanism words are warned about, not forbidden', () => {
  const r = checkHelp(JSON.stringify({ ...good, description: 'Use when the owner wants a note kept. Appends the text to the vault via the CLI.' }));
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /Appends|via|CLI/.test(w)));
});
test('every property needs a description; required must exist', () => {
  assert.ok(checkHelp(JSON.stringify({ ...good, inputSchema: { type: 'object', properties: { text: { type: 'string' } } } })).errors.some((e) => e.includes('needs a description')));
  assert.ok(checkHelp(JSON.stringify({ ...good, inputSchema: { ...good.inputSchema, required: ['nope'] } })).errors.some((e) => e.includes('not a property')));
  assert.ok(checkHelp('not json').errors.length);
});
test('file checks: _host name, executable, runs --help', () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'shimcheck-'));
  const srv = join(dir, 'journal'); fs.mkdirSync(srv);
  const body = `#!/bin/sh\ncase "$1" in --help) echo '${JSON.stringify(good).replace(/'/g, '')}';; esac\n`;
  const ok = join(srv, 'append_host.sh'); fs.writeFileSync(ok, body, { mode: 0o755 });
  assert.deepEqual(checkShim(ok).errors, []);
  const unmarked = join(srv, 'append.sh'); fs.writeFileSync(unmarked, body, { mode: 0o755 });
  assert.ok(checkShim(unmarked).errors.some((e) => e.includes('_host')));
  const notexec = join(srv, 'x_host.sh'); fs.writeFileSync(notexec, body, { mode: 0o644 });
  assert.ok(checkShim(notexec).errors.some((e) => e.includes('not executable')));
  fs.rmSync(dir, { recursive: true });
});
