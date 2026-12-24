#!/usr/bin/env node
// Operator side of "an owner's agent" (docs/agent-creation.md): turns the concierge's `agent` request, plus the choices the request does not carry,
// into (1) the owner's answers file and (2) the tenant declaration with the new agent in it. Plans only: scripts/hive agent add shows the persona,
// asks, and writes. Nothing here touches a host.
//   hive-agent.mjs plan --tenant-file F [--request R] [--owner Name] [--folder f] [--name N] [--pronouns she|he|they|it|none] [--capacity ..]
//                       [--involvement ..] [--manner ..] [--focus a,b] [--focus-other "text"] [--rules "text"] [--timezone Z]
//                       [--quiet-from HH:MM --quiet-to HH:MM] [--others A,B]
// Prints JSON { tenant, answers, answersFile, writer, folder }. Exit 1 with the problems on stderr.
import { readFileSync } from 'node:fs';
import { validateAnswers, slugOf, FOCUS } from './hive-assistant.mjs';

const MODEL = 'role/conversational-agent';
// A briefing over a full vault takes longer than NanoClaw's 25 s default, and a late one is thrown away: the turn waits for it (120 s is the fork's maximum).
const BRIEF_DEADLINE_MS = 120_000;

export function answersFrom({ request = null, tenant, opts = {} }) {
  const d = request?.details ?? {};
  const dep = tenant.deployment;
  const ownerDefault = String(dep.owner?.display_name ?? '').trim().split(/\s+/)[0] || undefined;
  const a = {
    name: opts.name ?? d.name,
    owner: opts.owner ?? ownerDefault,
    pronouns: opts.pronouns ?? 'they',
    focus: opts.focus ?? [],
    capacity: opts.capacity ?? 'personal-helper',
    involvement: opts.involvement ?? 'when-asked',
    manner: opts.manner ?? 'warm',
    timezone: opts.timezone ?? d.timezone ?? dep.home_timezone,
  };
  const other = opts.focusOther ?? d.about;
  if (other) a.focus_other = other;
  if (opts.rules) a.rules = opts.rules;
  const q = opts.quiet ?? d.quiet_hours;
  if (q) a.quiet_hours = q;
  const others = opts.others ?? d.others_may_use;
  if (others?.length) a.others_may_use = others;
  const folder = opts.folder ?? d.folder ?? (a.name ? slugOf(a.name) : undefined);
  if (folder) a.folder = folder;
  return a;
}

export function addAgent(tenant, answers) {
  const errors = validateAnswers(answers);
  const dep = tenant.deployment;
  const folder = answers.folder ?? slugOf(answers.name);
  if ((dep.agents ?? []).some((x) => x.folder === folder)) errors.push(`an agent with the folder "${folder}" is already declared`);
  // The vault is the agent's memory: its transcripts and digests are what a projected-context agent remembers by.
  if (!dep.transcript) errors.push('this tenant has no vault (transcripts and digests), so an agent made for it would remember nothing');
  if (errors.length) return { errors };
  const home = dep.home ?? `/home/${dep.name}`;
  const writer = `hive-${dep.name}-${folder}`;
  if (writer.length > 64) return { errors: [`the writer id ${writer} would be longer than 64 characters: choose a shorter folder`] };
  const answersFile = `${home}/hive-agents/${folder}.json`;
  const next = structuredClone(tenant);
  const nd = next.deployment;
  // No wiring: the terminal chat reaches only the agent wired to cli/local (the concierge). This agent is reached through a channel, once one is added.
  // A tenant made before owner-made agents has none of the memory settings: without them the manager digests nothing (no writers, no prefix) and
  // `scripts/hive digest-now` has nothing to run. Set what is missing; never turn off what the tenant already chose.
  for (const k of ["digest", "digest_by_prefix", "digest_when_paused"]) if (nd[k] === undefined) nd[k] = true;
  nd.agents = [...(nd.agents ?? []), {
    folder, name: answers.name, template: `owner/${folder}`, answers_file: answersFile,
    config: { cli_scope: 'disabled', provider: 'pi', model: MODEL }, projected: { briefDeadlineMs: BRIEF_DEADLINE_MS }, timezone: answers.timezone,
  }];
  // Declared as well as found: a vault-tools build without writers-by-prefix needs the list; with it, the declared entry just agrees.
  nd.transcript_groups = [...(nd.transcript_groups ?? []), { folder, writer, agent_name: answers.name }];
  return { errors: [], tenant: next, answersFile, writer, folder };
}

export function plan({ tenantFile, requestFile, opts }) {
  const tenant = JSON.parse(readFileSync(tenantFile, 'utf8'));
  const request = requestFile ? JSON.parse(readFileSync(requestFile, 'utf8')) : null;
  if (request && request.kind !== 'agent') return { errors: [`the request is a "${request.kind}" request, not an agent request`] };
  if (!tenant.deployment?.agents) return { errors: ['this tenant declares no agents (is it a tenant file?)'] };
  const answers = answersFrom({ request, tenant, opts });
  if (answers.focus.length === 0 && !answers.focus_other) return { errors: ['say what the agent is for: a request with `about`, or --focus / --focus-other'] };
  const res = addAgent(tenant, answers);
  return res.errors.length ? res : { ...res, answers };
}

if (process.argv[1]?.endsWith('hive-agent.mjs') && process.argv[2] === 'plan') {
  const argv = process.argv.slice(3), val = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
  const csv = (k) => (val(k) !== undefined ? val(k).split(',').map((x) => x.trim()).filter(Boolean) : undefined);
  const opts = {
    owner: val('owner'), folder: val('folder'), name: val('name'), pronouns: val('pronouns'), capacity: val('capacity'), involvement: val('involvement'),
    manner: val('manner'), focus: csv('focus'), focusOther: val('focus-other'), rules: val('rules'), timezone: val('timezone'), others: csv('others'),
    quiet: val('quiet-from') && val('quiet-to') ? { from: val('quiet-from'), to: val('quiet-to') } : undefined,
  };
  for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
  if (opts.focus?.some((f) => !Object.hasOwn(FOCUS, f))) { console.error(`focus must be from: ${Object.keys(FOCUS).join(', ')}`); process.exit(1); }
  try {
    if (!val('tenant-file')) throw new Error('usage: hive-agent.mjs plan --tenant-file F [--request R] [options]');
    const r = plan({ tenantFile: val('tenant-file'), requestFile: val('request'), opts });
    if (r.errors.length) { for (const e of r.errors) console.error(`problem: ${e}`); process.exit(1); }
    console.log(JSON.stringify(r));
  } catch (e) { console.error(`hive-agent: ${e.message}`); process.exit(1); }
}
