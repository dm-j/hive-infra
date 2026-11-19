// Managed by hive-infra (hive_nanoclaw). A dumb TCP forwarder: FORWARDS="listenPort=host:port,..." and nothing else.
// It is the only thing on the agents' network besides the agents: it forwards the gateway's proxy port and the router's
// port, so the gateway's admin API, the Seeker and the manager are not reachable from an agent at all.
'use strict';
const net = require('net');
const maps = (process.env.FORWARDS || '').split(',').filter(Boolean).map((s) => {
  const [l, t] = s.split('=');
  const [host, port] = t.split(':');
  return { listen: Number(l), host, port: Number(port) };
});
if (maps.length === 0) { console.error('no FORWARDS configured'); process.exit(2); }
for (const m of maps) {
  net.createServer((c) => {
    const u = net.connect(m.port, m.host);
    const end = () => { c.destroy(); u.destroy(); };
    c.on('error', end); u.on('error', end); c.on('close', end); u.on('close', end);
    c.pipe(u); u.pipe(c);
  }).listen(m.listen, '0.0.0.0', () => console.error(`forwarding :${m.listen} -> ${m.host}:${m.port}`));
}
