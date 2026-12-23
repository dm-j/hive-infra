// Tests for scripts/hive-agent.mjs. Run: node --test tests/hive-agent.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const m = await import(pathToFileURL(join(here, '../scripts/hive-agent.mjs')).href);
const { buildTenant } = await import(pathToFileURL(join(here, '../scripts/hive-tenant.mjs')).href);

const tenant = () => buildTenant({ name: 'maple', owner: 'Margaret Jones', timezone: 'Europe/London', alloc: { uid: 1001, subid_start: 165536, n: 0 } });
const request = { version: 1, kind: 'agent', summary: 'A helper for Margaret.', details: { folder: 'juniper', name: 'Juniper', timezone: 'Europe/London', about: 'Reminders for my pills and keeping the family organised.', quiet_hours: { from: '22:00', to: '08:00' }, others_may_use: ['Alex'] } };
const file = (o) => { const f = join(mkdtempSync(join(tmpdir(), 'ag-')), 'x.json'); writeFileSync(f, JSON.stringify(o)); return f; };

test('a request becomes answers (defaults for what it does not carry), and the agent is added with memory and without powers', () => {
  const r = m.plan({ tenantFile: file(tenant()), requestFile: file(request), opts: {} });
  assert.deepEqual(r.errors, []);
  assert.equal(r.answers.owner, 'Margaret', 'the owner defaults to the first name on the tenant');
  assert.equal(r.answers.pronouns, 'they'); assert.equal(r.answers.manner, 'warm'); assert.equal(r.answers.involvement, 'when-asked');
  assert.equal(r.answers.focus_other, request.details.about);
  const a = r.tenant.deployment.agents.find((x) => x.folder === 'juniper');
  assert.equal(a.template, 'owner/juniper'); assert.deepEqual(a.projected, { briefDeadlineMs: 120_000 });
  assert.deepEqual(a.config, { cli_scope: 'disabled', provider: 'pi', model: 'role/conversational-agent' });
  assert.equal(a.shims, undefined); assert.equal(a.wirings, undefined, 'no shims, no wiring');
  assert.equal(a.answers_file, '/home/maple/hive-agents/juniper.json');
  assert.deepEqual(r.tenant.deployment.transcript_groups.find((g) => g.folder === 'juniper'), { folder: 'juniper', writer: 'hive-maple-juniper', agent_name: 'Juniper' });
  assert.equal(r.writer, 'hive-maple-juniper');
  assert.equal(r.tenant.deployment.agents[0].folder, 'concierge', 'the concierge is untouched');
});
test('options override the request and the defaults', () => {
  const r = m.plan({ tenantFile: file(tenant()), requestFile: file(request), opts: { pronouns: 'she', manner: 'brisk', owner: 'Maggie', rules: 'No nagging.', focus: ['reminders'], involvement: 'suggests' } });
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.answers.pronouns, r.answers.manner, r.answers.owner, r.answers.rules, r.answers.involvement], ['she', 'brisk', 'Maggie', 'No nagging.', 'suggests']);
});
test('refusals: wrong kind, nothing to help with, duplicate folder, invalid answers, too-long about', () => {
  assert.ok(m.plan({ tenantFile: file(tenant()), requestFile: file({ ...request, kind: 'channel' }), opts: {} }).errors[0].includes('not an agent request'));
  assert.ok(m.plan({ tenantFile: file(tenant()), requestFile: null, opts: { name: 'Zed', timezone: 'UTC' } }).errors[0].includes('what the agent is for'));
  const t = tenant();
  const once = m.plan({ tenantFile: file(t), requestFile: file(request), opts: {} });
  assert.ok(m.plan({ tenantFile: file(once.tenant), requestFile: file(request), opts: {} }).errors.some((e) => e.includes('already declared')));
  assert.ok(m.plan({ tenantFile: file(t), requestFile: file(request), opts: { pronouns: 'zir' } }).errors.some((e) => e.startsWith('pronouns')));
  assert.ok(m.plan({ tenantFile: file(t), requestFile: file({ ...request, details: { ...request.details, about: 'x '.repeat(400) } }), opts: {} }).errors.some((e) => e.startsWith('focus_other')));
});
test('a tenant without a vault is refused: the agent would remember nothing', () => {
  const t = buildTenant({ name: 'maple', vault: 'none', timezone: 'Europe/London', alloc: { uid: 1001, subid_start: 165536, n: 0 } });
  const r = m.plan({ tenantFile: file(t), requestFile: file(request), opts: { owner: 'Margaret' } });
  assert.ok(r.errors.some((e) => e.includes('remember nothing')));
});
test("an older tenant gets the digest settings it lacks; a choice it already made is kept", () => {
  const old = tenant(); for (const k of ["digest", "digest_by_prefix", "digest_when_paused"]) delete old.deployment[k];
  const r = m.plan({ tenantFile: file(old), requestFile: file(request), opts: {} });
  assert.deepEqual([r.tenant.deployment.digest, r.tenant.deployment.digest_by_prefix, r.tenant.deployment.digest_when_paused], [true, true, true]);
  old.deployment.digest_when_paused = false;
  assert.equal(m.plan({ tenantFile: file(old), requestFile: file(request), opts: {} }).tenant.deployment.digest_when_paused, false);
});
