#!/usr/bin/env node
// Managed by hive-infra (hive_nanoclaw). Reconciles the DECLARED agent groups and wirings of one deployment with what NanoClaw
// holds, through the tenant's own `ncl` socket. Run as the tenant. Additive only: it creates what is declared and missing, reports
// everything else, and never updates or deletes. Agents are keyed by folder; NanoClaw's ids are host-local and never stored.
//
//   hive-agents-reconcile.mjs --mode check|apply --decl <file.json> --dir <nanoclaw checkout>
//
// check : read-only; exit 0 when every declared thing exists as declared, 1 when something is missing or differs.
// apply : creates the missing groups, messaging groups and wirings; then re-checks; exit as for check.
// Differences on something that already exists ("drift") are reported, never changed here (that is a deliberate `ncl ... update`).
// Undeclared groups are listed as "undeclared" (informational; they never fail the run).
//
// Test hook: HIVE_NCL names an executable that takes the ncl arguments (the tests use a fake). Default: the checkout's own client.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const WIRING_FIELDS = ['engage_mode', 'engage_pattern', 'sender_scope', 'ignored_message_policy', 'session_mode', 'threads', 'priority'];
const MG_FIELDS = ['unknown_sender_policy'];
const CONFIG_FIELDS = { cli_scope: ['disabled', 'group', 'global'], model: /^[A-Za-z0-9._/-]{1,80}$/, provider: /^[a-z0-9][a-z0-9_-]{0,31}$/ };
// A projected-context agent (the Pi provider rebuilds its context each turn from a briefing, a literal tail and the new message): `projected: true` or
// `projected: {n, cueTurns, ...}` (the keys of `ncl projected enable`; the rest default). Needs provider pi.
const PROJECTED_INTS = { n: [2, 100], cueTurns: [1, 50], keep: [0, 12], ttlMs: [10000, 3600000], briefDeadlineMs: [1000, 120000] };
const FOLDER_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SHIM_RE = /^[a-z0-9][a-z0-9_-]{0,31}\/[a-z0-9][a-z0-9_-]{0,31}$/;

export function validateDecl(decl) {
  const errors = [];
  if (!Array.isArray(decl)) return ['the declaration must be a list of agents'];
  const seen = new Set();
  for (const [i, a] of decl.entries()) {
    const at = `agents[${i}]`;
    if (!a || typeof a !== 'object') { errors.push(`${at}: not an object`); continue; }
    if (!FOLDER_RE.test(a.folder || '')) errors.push(`${at}: folder must be a lowercase slug`);
    if (seen.has(a.folder)) errors.push(`${at}: folder ${a.folder} declared twice`);
    seen.add(a.folder);
    if (typeof a.name !== 'string' || !a.name.trim()) errors.push(`${at}: name is required`);
    if (a.timezone !== undefined && !/^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/.test(a.timezone)) errors.push(`${at}: timezone is not an IANA id`);
    if (a.config !== undefined) {
      if (!a.config || typeof a.config !== 'object') errors.push(`${at}: config must be an object`);
      else for (const [k, v] of Object.entries(a.config)) {
        const rule = CONFIG_FIELDS[k];
        if (!rule) errors.push(`${at}.config: unknown key ${k}`);
        else if (Array.isArray(rule) ? !rule.includes(v) : !(typeof v === 'string' && rule.test(v))) errors.push(`${at}.config.${k}: not an allowed value`);
      }
    }
    if (a.projected !== undefined && a.projected !== true) {
      const p = a.projected;
      if (!p || typeof p !== 'object' || Array.isArray(p)) errors.push(`${at}: projected must be true or an object of settings`);
      else for (const [k, v] of Object.entries(p)) {
        if (k === 'retention') { if (!['count', 'window'].includes(v)) errors.push(`${at}.projected.retention: count or window`); }
        else if (!PROJECTED_INTS[k]) errors.push(`${at}.projected: unknown setting ${k}`);
        else if (!Number.isInteger(v) || v < PROJECTED_INTS[k][0] || v > PROJECTED_INTS[k][1]) errors.push(`${at}.projected.${k}: an integer from ${PROJECTED_INTS[k][0]} to ${PROJECTED_INTS[k][1]}`);
      }
    }
    if (a.projected !== undefined && (a.config || {}).provider !== undefined && a.config.provider !== 'pi') errors.push(`${at}: projected needs config.provider pi`);
    if (a.shims !== undefined && !(Array.isArray(a.shims) && a.shims.every((x) => typeof x === 'string' && SHIM_RE.test(x)))) errors.push(`${at}: shims must be a list of ids written server/name`);
    // Settings for a granted shim, e.g. {"vision/detect": {"HIVE_VISION_DETECTOR_URL": "http://..."}}. Never secrets: the declaration is world-readable.
    if (a.shim_env !== undefined) {
      if (!a.shim_env || typeof a.shim_env !== 'object' || Array.isArray(a.shim_env)) errors.push(`${at}: shim_env must be an object keyed by shim id`);
      else for (const [id, env] of Object.entries(a.shim_env)) {
        if (!(Array.isArray(a.shims) && a.shims.includes(id))) errors.push(`${at}.shim_env: ${id} is not in this agent's shims`);
        if (!env || typeof env !== 'object' || Array.isArray(env)) { errors.push(`${at}.shim_env.${id}: must be an object of settings`); continue; }
        for (const [k, v] of Object.entries(env)) {
          if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(k) || typeof v !== 'string' || v.length > 500) errors.push(`${at}.shim_env.${id}.${k}: an UPPER_CASE name with a text value`);
          else if (/KEY|TOKEN|SECRET|PASSW/.test(k)) errors.push(`${at}.shim_env.${id}.${k}: looks like a secret; secrets are never declared`);
        }
      }
    }
    // A template ref is a path relative to the templates directory (hive/concierge, sales/sdr): plain segments, no `.`/`..`, no absolute path.
    if (a.template !== undefined && !(typeof a.template === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(a.template))) errors.push(`${at}: template must be a relative reference such as hive/concierge`);
    for (const [j, w] of (a.wirings || []).entries()) {
      const wt = `${at}.wirings[${j}]`;
      if (!w.channel_type || !w.platform_id) errors.push(`${wt}: channel_type and platform_id are required`);
      for (const k of Object.keys(w)) {
        if (!['channel_type', 'platform_id', 'instance', 'name', 'is_group', ...MG_FIELDS, ...WIRING_FIELDS].includes(k)) errors.push(`${wt}: unknown key ${k}`);
      }
    }
  }
  return errors;
}

function makeNcl(dir) {
  const hook = process.env.HIVE_NCL;
  return (args) => {
    // A hook ending .cjs is run by this node (tests on a machine where a script cannot be executed directly).
    const r = hook
      ? (hook.endsWith('.cjs') ? spawnSync(process.execPath, [hook, ...args, '--json'], { encoding: 'utf8' }) : spawnSync(hook, [...args, '--json'], { encoding: 'utf8' }))
      : spawnSync('corepack', ['pnpm', 'exec', 'tsx', 'src/cli/client.ts', ...args, '--json'], { cwd: dir, encoding: 'utf8' });
    let out;
    try { out = JSON.parse(r.stdout); } catch { throw new Error(`ncl ${args.slice(0, 2).join(' ')}: no JSON reply (exit ${r.status}) ${String(r.stderr).slice(0, 200)}`); }
    if (!out.ok) throw new Error(`ncl ${args.slice(0, 2).join(' ')}: ${out.error?.code || 'error'} ${out.error?.message || ''}`.trim());
    return out.data;
  };
}

const same = (have, want) => String(have ?? '') === String(want);

// Computes the findings from declared and actual state. Pure: no ncl calls.
export function diff(decl, state) {
  const findings = [];
  const groupBy = new Map(state.groups.map((g) => [g.folder, g]));
  for (const a of decl) {
    const g = groupBy.get(a.folder);
    if (!g) findings.push({ kind: 'missing-group', folder: a.folder });
    else if (g.name !== a.name) findings.push({ kind: 'drift', folder: a.folder, what: `name is "${g.name}", declared "${a.name}"` });
    const cfg = g && state.configs?.[g.id];
    if (cfg && a.timezone !== undefined && !same(cfg.timezone, a.timezone)) findings.push({ kind: 'drift', folder: a.folder, what: `timezone is ${cfg.timezone ?? 'unset'}, declared ${a.timezone}` });
    // A declared value over an UNSET one is filled in by apply (additive); a different value that is already set is only reported.
    if (cfg) for (const [k, v] of Object.entries(a.config || {})) {
      if (same(cfg[k], v)) continue;
      if (cfg[k] === null || cfg[k] === undefined) findings.push({ kind: 'config-unset', folder: a.folder, what: `config ${k} is unset, declared ${v}`, config: k });
      else findings.push({ kind: 'drift', folder: a.folder, what: `config ${k} is ${cfg[k]}, declared ${v}`, config: k });
    }
    // Projected is additive like grants: declared and not enabled is switched on (the group is created first); settings that differ are only reported.
    if (a.projected !== undefined) {
      const row = g && state.projected?.[a.folder];
      if (!row || !row.enabled) findings.push({ kind: 'projected-off', folder: a.folder });
      else if (typeof a.projected === 'object') {
        for (const [k, v] of Object.entries(a.projected)) if (!same(row.settings?.[k], v)) findings.push({ kind: 'drift', folder: a.folder, what: `projected ${k} is ${row.settings?.[k]}, declared ${v}` });
      }
    }
    const plan = state.plans?.[a.folder];
    if (plan) {
      const behind = (plan.changes || []).filter((c) => c.action !== 'unchanged');
      if (behind.length && (plan.report || []).length) findings.push({ kind: 'drift', folder: a.folder, what: `template ${a.template} has changes but applying them would overwrite local customisations (${plan.report.length} noted): not applied` });
      else if (behind.length) findings.push({ kind: 'template-stale', folder: a.folder, what: `is behind its template ${a.template} (${behind.map((c) => c.name).join(', ')})`, template: a.template });
    }
    // A group that does not exist yet still owes its declared grants: report them missing so the first apply (create, then grant) converges.
    if (Array.isArray(a.shims)) {
      const rows = g ? (state.shims || []).filter((r) => r.agent_group_id === g.id) : [];
      for (const id of a.shims) {
        const row = rows.find((r) => r.shim_id === id);
        if (!row) findings.push({ kind: 'missing-grant', folder: a.folder, shim: id });
        else if (String(row.state).startsWith('inactive')) findings.push({ kind: 'drift', folder: a.folder, what: `shim ${id} is granted but ${row.state}` });
        // ncl shows only the NAMES of a grant's settings, so a missing name is filled in by granting again; a changed value cannot be seen (revoke, then apply).
        const want = Object.keys(a.shim_env?.[id] || {}), have = row?.env_keys || [];
        if (row && want.some((k) => !have.includes(k))) {
          if (have.every((k) => want.includes(k))) findings.push({ kind: 'grant-env', folder: a.folder, shim: id });
          else findings.push({ kind: 'drift', folder: a.folder, what: `shim ${id} lacks declared settings and has others set by hand: not changed` });
        }
      }
      for (const r of rows) if (!a.shims.includes(r.shim_id)) findings.push({ kind: 'drift', folder: a.folder, what: `shim ${r.shim_id} is granted but not declared` });
    }
    for (const w of a.wirings || []) {
      const mg = state.messagingGroups.find((m) => m.channel_type === w.channel_type && m.platform_id === w.platform_id
        && (w.instance === undefined || m.instance === w.instance));
      if (!mg) { findings.push({ kind: 'missing-messaging-group', folder: a.folder, channel_type: w.channel_type, platform_id: w.platform_id }); continue; }
      for (const k of MG_FIELDS) {
        if (w[k] !== undefined && !same(mg[k], w[k])) findings.push({ kind: 'drift', folder: a.folder, what: `messaging group ${w.channel_type}/${w.platform_id} ${k} is ${mg[k]}, declared ${w[k]}` });
      }
      const wiring = g && state.wirings.find((x) => x.messaging_group_id === mg.id && x.agent_group_id === g.id);
      if (!wiring) { findings.push({ kind: 'missing-wiring', folder: a.folder, channel_type: w.channel_type, platform_id: w.platform_id }); continue; }
      for (const k of WIRING_FIELDS) {
        if (w[k] !== undefined && !same(wiring[k], w[k])) findings.push({ kind: 'drift', folder: a.folder, what: `wiring ${w.channel_type}/${w.platform_id} ${k} is ${wiring[k]}, declared ${w[k]}` });
      }
    }
  }
  const declared = new Set(decl.map((a) => a.folder));
  for (const g of state.groups) if (!declared.has(g.folder)) findings.push({ kind: 'undeclared', folder: g.folder, name: g.name });
  return findings;
}

function readState(ncl, decl) {
  const groups = ncl(['groups', 'list']);
  const configs = {};
  const declaredFolders = new Set(decl.map((a) => a.folder));
  for (const g of groups) {
    if (!declaredFolders.has(g.folder)) continue;
    configs[g.id] = ncl(['groups', 'config', 'get', '--id', g.id]);
  }
  // NanoClaw's own dry run is the oracle for "is this agent behind its template?" (it changes nothing without --yes).
  const plans = {};
  for (const a of decl) {
    const g = groups.find((x) => x.folder === a.folder);
    if (a.template && g) plans[a.folder] = ncl(['groups', 'create', '--template', a.template, '--id', g.id]);
  }
  const shims = decl.some((a) => Array.isArray(a.shims)) ? ncl(['shims', 'list']) : [];
  const projected = {};
  for (const a of decl) if (a.projected !== undefined && groups.some((g) => g.folder === a.folder)) projected[a.folder] = ncl(['projected', 'show', '--group', a.folder]);
  return { groups, configs, shims, plans, projected, messagingGroups: ncl(['messaging-groups', 'list']), wirings: ncl(['wirings', 'list']) };
}

const flag = (k) => `--${k.replaceAll('_', '-')}`;

function applyOne(ncl, decl, findings, log) {
  const by = (kind) => findings.filter((f) => f.kind === kind);
  for (const f of by('missing-group')) {
    const a = decl.find((x) => x.folder === f.folder);
    const args = a.template
      ? ['groups', 'create', '--template', a.template, '--name', a.name]
      : ['groups', 'create', '--folder', a.folder, '--name', a.name];
    if (a.timezone) args.push('--timezone', a.timezone);
    ncl(args);
    log(`created group ${a.folder}`);
    // Declared config goes on at creation (a security setting such as cli_scope must not wait for a later run). An existing group that
    // differs is only reported.
    const made = ncl(['groups', 'list', '--folder', a.folder])[0];
    for (const [k, v] of Object.entries(a.config || {})) {
      ncl(['groups', 'config', 'update', '--id', made.id, flag(k), v]);
      log(`configured ${a.folder}: ${k}=${v}`);
    }
  }
  for (const f of by('config-unset')) {
    const a = decl.find((x) => x.folder === f.folder);
    const g = ncl(['groups', 'list', '--folder', f.folder])[0];
    ncl(['groups', 'config', 'update', '--id', g.id, flag(f.config), a.config[f.config]]);
    log(`configured ${f.folder}: ${f.config}=${a.config[f.config]} (was unset; takes effect when the group restarts)`);
  }
  for (const f of by('projected-off')) {
    const a = decl.find((x) => x.folder === f.folder);
    const args = ['projected', 'enable', '--group', f.folder];
    if (typeof a.projected === 'object') for (const [k, v] of Object.entries(a.projected)) args.push(flag(k), String(v));
    ncl(args);
    log(`projected ${f.folder} (takes effect when the group restarts)`);
  }
  // A group behind its (system) template is restamped from it; nothing the template does not own is touched (memory, sessions, wiring).
  for (const f of by('template-stale')) {
    const g = ncl(['groups', 'list', '--folder', f.folder])[0];
    ncl(['groups', 'create', '--template', f.template, '--id', g.id, '--yes']);
    log(`restamped ${f.folder} from ${f.template} (takes effect when the group restarts)`);
  }
  // Grants are additive: declared and missing are granted; a grant that is not declared is only reported, never revoked.
  for (const f of [...by('missing-grant'), ...by('grant-env')]) {
    const env = decl.find((x) => x.folder === f.folder).shim_env?.[f.shim];
    ncl(['shims', 'grant', '--group', f.folder, '--shim', f.shim, ...(env ? ['--env', JSON.stringify(env)] : [])]);
    log(`granted ${f.shim} to ${f.folder}`);
  }
  for (const f of by('missing-messaging-group')) {
    const w = decl.find((x) => x.folder === f.folder).wirings.find((x) => x.channel_type === f.channel_type && x.platform_id === f.platform_id);
    const args = ['messaging-groups', 'create', '--channel-type', w.channel_type, '--platform-id', w.platform_id];
    for (const k of ['instance', 'name', 'is_group', ...MG_FIELDS]) if (w[k] !== undefined) args.push(flag(k), String(w[k]));
    ncl(args);
    log(`created messaging group ${w.channel_type}/${w.platform_id}`);
  }
  // Wirings last. With a template, NanoClaw derives the folder from the name: declare that folder, or check mode keeps reporting it missing.
  for (const f of [...by('missing-wiring'), ...by('missing-messaging-group')]) {
    const w = decl.find((x) => x.folder === f.folder).wirings.find((x) => x.channel_type === f.channel_type && x.platform_id === f.platform_id);
    const args = ['wirings', 'create', '--channel-type', w.channel_type, '--platform-id', w.platform_id, '--agent-group', f.folder];
    if (w.instance !== undefined) args.push('--instance', w.instance);
    for (const k of WIRING_FIELDS) if (w[k] !== undefined) args.push(flag(k), String(w[k]));
    ncl(args);
    log(`wired ${w.channel_type}/${w.platform_id} to ${f.folder}`);
  }
}

export function run({ mode, decl, dir }, log = console.log) {
  const errors = validateDecl(decl);
  if (errors.length) { for (const e of errors) log(`invalid: ${e}`); return 2; }
  const ncl = makeNcl(dir);
  let findings = diff(decl, readState(ncl, decl));
  if (mode === 'apply') {
    applyOne(ncl, decl, findings, log);
    findings = diff(decl, readState(ncl, decl));
  }
  for (const f of findings) log(`${f.kind}: ${f.folder}${f.what ? ' ' + f.what : ''}${f.shim ? ' ' + f.shim : ''}${f.channel_type ? ` ${f.channel_type}/${f.platform_id}` : ''}`);
  const bad = findings.filter((f) => f.kind !== 'undeclared');
  log(`agents: declared=${decl.length} problems=${bad.length} undeclared=${findings.length - bad.length}`);
  return bad.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
  const mode = arg('mode');
  if (!['check', 'apply'].includes(mode) || !arg('decl') || !arg('dir')) {
    console.error('usage: hive-agents-reconcile.mjs --mode check|apply --decl <file.json> --dir <checkout>');
    process.exit(2);
  }
  try {
    process.exit(run({ mode, decl: JSON.parse(readFileSync(arg('decl'), 'utf8')), dir: arg('dir') }));
  } catch (e) {
    console.error(`reconcile failed: ${e.message}`);
    process.exit(3);
  }
}
