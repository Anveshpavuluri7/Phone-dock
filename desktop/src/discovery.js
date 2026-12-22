'use strict';
// Wi-Fi discovery: broadcast a small UDP beacon on the local network so the
// phone app can list this computer without typing an IP address. The beacon
// contains no secrets, only a name and port. Pairing still needs the code.
const dgram = require('dgram');
const { config } = require('./store');
const { lanInterfaces } = require('./util');

const DISCOVERY_PORT = 47811;
let sock = null;

function start(instanceId) {
  if (!config.data.server.wifi || !config.data.server.discovery) return;
  sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', (e) => { console.warn('[discovery]', e.message); try { sock.close(); } catch (_) {} sock = null; });
  sock.bind(() => {
    sock.setBroadcast(true);
    setInterval(() => {
      if (!sock) return;
      const ifs = lanInterfaces();
      for (const i of ifs) {
        const msg = Buffer.from('PHONEDOCK1 ' + JSON.stringify({ id: instanceId, name: config.data.server.name, port: config.data.server.port, ip: i.address }));
        sock.send(msg, DISCOVERY_PORT, i.broadcast, () => {});
      }
    }, 2000);
  });
}

module.exports = { start, DISCOVERY_PORT };
