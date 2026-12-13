#!/usr/bin/env node
// Make or change the web page's password. Run as the tenant (scripts/hive web-password <tenant> does that).
//   passwd.mjs            new random password, printed once; every session ends immediately
//   passwd.mjs --sessions-only   keep the password, end every session
import { authFile, writeAuth } from './auth.mjs';
const file = authFile();
const args = process.argv.slice(2);
if (args.some((a) => !['--sessions-only'].includes(a))) { process.stderr.write('usage: passwd.mjs [--sessions-only]\n'); process.exit(2); }
try {
  const pw = writeAuth(file, { password: args.includes('--sessions-only') ? null : 'new' });
  if (pw) process.stdout.write(`New password (shown once; it is not stored in readable form):\n\n    ${pw}\n\nEvery signed-in browser has been signed out.\n`);
  else process.stdout.write('Every signed-in browser has been signed out. The password is unchanged.\n');
} catch (e) { process.stderr.write(`${e.message}\n`); process.exit(1); }
