#!/usr/bin/env node
// Turns facts about one deployment (declared inventory values plus a few read-only probes, passed as JSON on stdin) into the setup
// checklist. Pure and deterministic: no model, no network. `scripts/hive setup-status <deployment>` gathers the facts and prints it.
// With --owner it prints the owner-facing summary (plain language, nothing about the host's internals) that the concierge reads.
//   input: {"dep": <declared deployment object>, "group": {"recipients": bool}, "probe": {"socket": bool, "agents_rc": n, "agents_out": str,
//           "requests_valid": n, "requests_invalid": n, "tailscale_ssh": true|false|null}}
import { readFileSync } from 'node:fs';

export function buildStatus({ dep, group = {}, probe = {} }) {
  const agents = dep.agents || [];
  const named = (a) => `${a.name} (${a.folder})`;
  const keys = dep.ssh_keys || [];
  const wired = agents.flatMap((a) => (a.wirings || []).filter((w) => w.channel_type !== 'cli').map((w) => `${a.name} on ${w.channel_type}`));
  const items = [
    { id: 'running', who: 'claude', done: !!dep.nanoclaw && !!probe.socket,
      text: 'The assistant software is installed and running',
      next: dep.nanoclaw ? 'The service is not running: check `scripts/hive verify` and the .env file.' : 'Declare `nanoclaw: true` for this deployment.' },
    { id: 'agents', who: 'claude', done: agents.length > 0 && probe.agents_rc === 0,
      text: agents.length ? `Declared agents exist: ${agents.map(named).join(', ')}` : 'At least one agent is declared',
      next: agents.length ? 'Declared agents differ from what is running: see `scripts/hive verify`.' : 'Declare the concierge (template hive/concierge) under `agents:` in host_vars.' },
    { id: 'concierge', who: 'claude', done: agents.some((a) => a.template === 'hive/concierge'),
      text: 'A concierge agent is declared to help the owner set up', next: 'Declare an agent with `template: hive/concierge` and a CLI wiring.' },
    { id: 'assistant', who: 'owner', done: agents.some((a) => a.template !== 'hive/concierge'),
      text: 'The owner has their own assistant (not only the concierge)', next: 'Talk to the concierge, then review its request with `scripts/hive requests`.' },
    { id: 'login', who: 'claude', done: keys.length > 0 || probe.tailscale_ssh === true,
      text: probe.tailscale_ssh === true ? 'A login route exists (Tailscale SSH)' : keys.length ? `A login route exists (${keys.length} SSH key(s))` : 'A login route exists',
      next: 'Choose a login route (docs/owner-guide.md, section 3).' },
    { id: 'channel', who: 'owner', done: wired.length > 0,
      text: wired.length ? `A chat app is connected: ${wired.join(', ')}` : 'A chat app is connected', next: 'No chat channel yet (docs/channels.md); the terminal is the only way in.' },
    { id: 'memory', who: 'claude', done: dep.manager === true && dep.manager_paused === false,
      text: 'The memory manager is running (notes are organised, and digests can be made)', next: 'The manager is paused or off: un-pausing is the operator\'s decision.' },
    { id: 'digests', who: 'claude', done: dep.digest === true, text: 'Daily digests of conversations are switched on', next: 'Digests are off (`digest: true` switches them on).' },
    { id: 'backups', who: 'owner', done: !!group.recipients, text: 'Encrypted backups are switched on', next: 'Needs the backup public key (docs/owner-guide.md, section 6).' },
    { id: 'requests', who: 'claude', done: (probe.requests_invalid || 0) === 0 && (probe.requests_valid || 0) === 0,
      text: `No requests waiting from the concierge (${probe.requests_valid || 0} to review, ${probe.requests_invalid || 0} invalid)`,
      next: (probe.requests_invalid ? 'Some requests are invalid and must be sent back. ' : '') + 'Review with `scripts/hive requests ' + dep.name + '`.' },
    { id: 'escalation', who: 'owner', done: !!dep.escalation_channel,
      text: 'Reports reach the owner on a chat channel (otherwise they are a file)', next: 'Not configured: reports go to a file (this is the default).' },
  ];
  return items;
}

export function renderOperator(dep, items) {
  const mark = (i) => (i.done ? '[x]' : '[ ]');
  const lines = [`Setup status for ${dep.name}`, ''];
  for (const i of items) lines.push(`${mark(i)} ${i.text}${i.done ? '' : `\n      next (${i.who}): ${i.next}`}`);
  const open = items.filter((i) => !i.done);
  lines.push('', `${items.length - open.length} of ${items.length} done.`);
  return lines.join('\n');
}

// What the concierge may know: plain statements about what the owner can and cannot do now. No host internals.
export function renderOwner(dep, items, today) {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const say = (id, yes, no) => `* ${byId[id].done ? yes : no}`;
  return [
    '# Where setup stands',
    '',
    `Prepared by the system on ${today}. If this date is more than a week old, say you cannot see the current state.`,
    '',
    say('assistant', 'The owner already has their own assistant.', 'The owner does not have their own assistant yet. That is what this conversation is for.'),
    say('channel', 'A chat app is connected, so the owner can message their assistant from a phone.',
      'No chat app is set up yet. The only way in today is a terminal login. A chat app can be requested; the operator sets it up.'),
    say('memory', 'The assistant can build up memory of conversations over time.', 'Long-term memory is not switched on yet; the operator decides when.'),
    say('backups', 'Encrypted backups are on.', 'Backups are not on yet; the operator will explain what is needed.'),
    byId.requests.done ? '* No earlier requests are waiting.' : '* An earlier request is waiting for the operator to review.',
    '',
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const items = buildStatus(input);
  console.log(process.argv.includes('--owner') ? renderOwner(input.dep, items, new Date().toISOString().slice(0, 10)) : renderOperator(input.dep, items));
}
