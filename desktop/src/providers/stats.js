'use strict';
// System stats via the cross-platform `systeminformation` package.
// Fast metrics every few seconds, slow ones (GPU, disks, battery) every 30s.
const si = require('systeminformation');
const os = require('os');
const hub = require('../hub');
const { config } = require('../store');

const HISTORY = 60;
const hist = { cpu: [], mem: [], rx: [], tx: [] };
let slow = { gpu: null, disks: [], battery: null };
let cpuTemp = null; // slow to read on Windows, so refreshed with the slow poll
let running = false;

function push(arr, v) {
  arr.push(v);
  if (arr.length > HISTORY) arr.shift();
}

async function fast() {
  if (running) return;
  running = true;
  try {
    const [load, mem, net] = await Promise.all([
      si.currentLoad(),
      si.mem(),
      si.networkStats().catch(() => [])
    ]);
    const cpu = Math.round(load.currentLoad || 0);
    const memPct = Math.round(((mem.total - mem.available) / mem.total) * 100);
    let rx = 0, tx = 0;
    for (const n of net || []) { rx += Math.max(0, n.rx_sec || 0); tx += Math.max(0, n.tx_sec || 0); }
    push(hist.cpu, cpu); push(hist.mem, memPct); push(hist.rx, Math.round(rx)); push(hist.tx, Math.round(tx));
    hub.setData('stats', {
      ts: Date.now(),
      cpu, cores: (load.cpus || []).map((c) => Math.round(c.load)),
      cpuTemp: cpuTemp,
      mem: { pct: memPct, used: mem.total - mem.available, total: mem.total },
      net: { rx, tx },
      uptime: os.uptime(),
      history: hist,
      ...slow
    });
  } catch (e) {
    console.warn('[stats]', e.message);
  } finally {
    running = false;
  }
}

async function slowPoll() {
  try {
    const [gfx, fsz, bat, temp] = await Promise.all([
      si.graphics().catch(() => ({ controllers: [] })),
      si.fsSize().catch(() => []),
      si.battery().catch(() => null),
      si.cpuTemperature().catch(() => ({}))
    ]);
    cpuTemp = temp && temp.main ? Math.round(temp.main) : null;
    const c = (gfx.controllers || []).find((g) => g.utilizationGpu != null || g.temperatureGpu != null) || (gfx.controllers || [])[0];
    slow = {
      gpu: c ? {
        name: c.model || c.name || 'GPU',
        util: c.utilizationGpu != null ? Math.round(c.utilizationGpu) : null,
        temp: c.temperatureGpu != null ? Math.round(c.temperatureGpu) : null,
        memUsed: c.memoryUsed != null ? c.memoryUsed : null,
        memTotal: c.memoryTotal != null ? c.memoryTotal : (c.vram || null)
      } : null,
      disks: (fsz || []).filter((d) => d.size > 1e9).slice(0, 6).map((d) => ({ mount: d.mount, used: d.used, size: d.size, pct: Math.round(d.use || 0) })),
      battery: bat && bat.hasBattery ? { pct: bat.percent, charging: bat.isCharging, timeRemaining: bat.timeRemaining } : null
    };
  } catch (e) {
    console.warn('[stats/slow]', e.message);
  }
}

async function hostInfo() {
  try {
    const [o, cpu] = await Promise.all([si.osInfo(), si.cpu()]);
    hub.setData('host', { hostname: os.hostname(), os: `${o.distro} ${o.release}`.trim(), platform: o.platform, cpu: `${cpu.manufacturer} ${cpu.brand}`.trim(), cores: cpu.cores });
  } catch (_) {
    hub.setData('host', { hostname: os.hostname(), os: os.platform(), platform: os.platform() });
  }
}

function start() {
  const cfg = config.data.providers.stats;
  if (!cfg.enabled) return;
  hostInfo();
  slowPoll().then(fast);
  setInterval(() => { if (hub.clients.size) fast(); }, Math.max(1, cfg.intervalSec || 2) * 1000);
  setInterval(() => { if (hub.clients.size) slowPoll(); }, 30000);
}

module.exports = { start };
