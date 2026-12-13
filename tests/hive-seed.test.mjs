import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSeed, checkRouting } from '../scripts/hive-seed.mjs';

const GOOD = { endpoints: { 'strata-local': { shapes: ['openai'], target: 'https://example.ts.net', timeoutMs: 600000 } }, rules: [{ endpoint: 'strata-local', match: 'strata-local', rewriteModel: 'm' }] };
const seed = (files) => { const d = mkdtempSync(join(tmpdir(), 'seed-')); for (const [n, v] of Object.entries(files)) writeFileSync(join(d, n), JSON.stringify(v)); return d; };

test('a good seed loads', () => {
  const d = seed({ 'routing.json': GOOD, 'declaration.json': { digest_model: 'strata-local=>role/cheap-worker', embedding_remote: true } });
  const s = loadSeed(d); rmSync(d, { recursive: true, force: true });
  assert.deepEqual(s.problems, []); assert.equal(s.keys.embedding_remote, true); assert.ok(s.routing.endpoints['strata-local']);
});
test('only the closed list of declaration keys is allowed', () => {
  const d = seed({ 'declaration.json': { uid: 5, digest: true } });
  const s = loadSeed(d); rmSync(d, { recursive: true, force: true });
  assert.match(s.problems.join(), /uid is not a key a seed may set/);
});
test('secrets are refused, by field name and by look', () => {
  assert.match(checkRouting({ ...GOOD, endpoints: { a: { shapes: ['openai'], target: 'https://x', apiKey: 'y' } }, rules: [] }).join(), /secret-looking/);
  assert.match(checkRouting({ ...GOOD, rules: [{ endpoint: 'strata-local', match: 'sk-abcdefghijklmnopqrstuvwx' }] }).join(), /looks like a secret/);
});
test('rules must point at defined endpoints; targets must be URLs', () => {
  assert.match(checkRouting({ endpoints: { a: { shapes: ['openai'], target: 'https://x' } }, rules: [{ endpoint: 'b', match: 'm' }] }).join(), /not defined/);
  assert.match(checkRouting({ endpoints: { a: { shapes: ['openai'], target: 'ftp://x' } }, rules: [] }).join(), /target URL/);
});
test('an empty seed directory is an error, not a silent no-op', () => {
  const d = seed({}); const s = loadSeed(d); rmSync(d, { recursive: true, force: true });
  assert.match(s.problems.join(), /neither/);
});
