#!/usr/bin/env node
'use strict';
const { spawn } = require('child_process');
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Phone Dock companion

Usage: phonedock [--port 47810] [--no-open] [--local-only]

  --port N       HTTP/WebSocket port (default 47810)
  --no-open      don't open the designer in your browser
  --local-only   disable Wi-Fi (USB/adb only) for this run
Data is stored in ~/.phonedock (override with PHONEDOCK_HOME).`);
  process.exit(0);
}

const portIdx = args.indexOf('--port');
const port = portIdx >= 0 ? Number(args[portIdx + 1]) : undefined;

require('../src/server').start({ port, localOnly: args.includes('--local-only') }).then(({ port, host, pairing, lanUrls }) => {
  const url = `http://localhost:${port}/`;
  console.log(`\n  Phone Dock companion running`);
  console.log(`  Designer:  ${url}`);
  console.log(`  USB:       plug in the phone (USB debugging on) — linked automatically via adb`);
  if (host === '0.0.0.0') {
    for (const u of lanUrls()) console.log(`  Wi-Fi:     ${u.replace('/ws', '')}`);
    console.log(`  Pair code: ${pairing().code}  (also shown in the designer)`);
  } else {
    console.log('  Wi-Fi:     off (local only)');
  }
  console.log('');
  if (!args.includes('--no-open')) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (_) {}
  }
});
