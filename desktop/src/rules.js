'use strict';
// Rules engine: "when <event> (and conditions) then <actions>".
//
// Events: webhook, ai.attention, ai.done, timer.done, stat, schedule,
//         media.track, device.connected, device.disconnected, alert.ack
// Actions: goto, alert, vibrate, action (PC action id), push (value widget),
//          clear_alerts
const hub = require('./hub');
const { config } = require('./store');
const { getPath, render } = require('./util');

const lastFired = new Map();     // rule id -> ms
const statSince = new Map();     // rule id -> ms condition first became true
const log = [];                  // recent firings, shown in the designer
let actions = null;              // late-bound to avoid require cycle

function matches(cond, ctx) {
  if (!cond || typeof cond !== 'object') return true;
  for (const [p, expected] of Object.entries(cond)) {
    const actual = getPath(ctx, p);
    if (typeof expected === 'string' && expected.startsWith('~')) {
      try { if (!new RegExp(expected.slice(1), 'i').test(String(actual ?? ''))) return false; } catch (_) { return false; }
    } else if (String(actual ?? '') !== String(expected)) return false;
  }
  return true;
}

function compare(v, op, x) {
  if (v == null || isNaN(v)) return false;
  switch (op) {
    case '>': return v > x; case '>=': return v >= x;
    case '<': return v < x; case '<=': return v <= x;
    case '==': return v == x; case '!=': return v != x; // eslint-disable-line eqeqeq
    default: return false;
  }
}

function metric(stats, name) {
  if (!stats) return null;
  switch (name) {
    case 'cpu': return stats.cpu;
    case 'mem': return stats.mem && stats.mem.pct;
    case 'cpuTemp': return stats.cpuTemp;
    case 'gpu': return stats.gpu && stats.gpu.util;
    case 'gpuTemp': return stats.gpu && stats.gpu.temp;
    case 'disk': return stats.disks && stats.disks.length ? Math.max(...stats.disks.map((d) => d.pct)) : null;
    case 'netRx': return stats.net && Math.round(stats.net.rx / 1024);
    case 'netTx': return stats.net && Math.round(stats.net.tx / 1024);
    case 'battery': return stats.battery && stats.battery.pct;
    default: return null;
  }
}

async function execute(rule, ctx) {
  const now = Date.now();
  const cd = (Number(rule.cooldownSec) || 0) * 1000;
  if (cd && now - (lastFired.get(rule.id) || 0) < cd) return false;
  lastFired.set(rule.id, now);
  log.unshift({ ts: now, rule: rule.name, event: ctx.event });
  log.length = Math.min(log.length, 30);
  for (const step of rule.then || []) {
    try {
      const target = step.device || null;
      switch (step.type) {
        case 'goto': hub.goto(render(step.page, ctx), target); break;
        case 'alert': hub.alert({ title: render(step.title, ctx), body: render(step.body, ctx), level: step.level || 'info', vibrate: step.vibrate || null, ttl: step.ttl || 0, source: 'rule:' + rule.name, target }); break;
        case 'vibrate': hub.vibrate(step.pattern || 'short', target); break;
        case 'action': await actions.run(step.action, 'rule:' + rule.name); break;
        case 'push': hub.setPush(render(step.key, ctx), { value: render(step.value, ctx), title: render(step.title || '', ctx), sub: render(step.sub || '', ctx), color: step.color || '' }); break;
        case 'clear_alerts': hub.clearAlerts(); break;
      }
    } catch (e) {
      console.warn(`[rules] ${rule.name}: ${step.type} failed: ${e.message}`);
    }
  }
  return true;
}

function onEvent(event, payload = {}) {
  const ctx = Object.assign({ event, payload }, payload);
  for (const rule of config.data.rules) {
    if (!rule.enabled || !rule.when || rule.when.event !== event) continue;
    if (!matches(rule.when.match, ctx)) continue;
    execute(rule, ctx);
  }
}

function onStats(stats) {
  const now = Date.now();
  for (const rule of config.data.rules) {
    const w = rule.when || {};
    if (!rule.enabled || w.event !== 'stat') continue;
    const v = metric(stats, w.metric);
    if (compare(v, w.op || '>', Number(w.value))) {
      if (!statSince.has(rule.id)) statSince.set(rule.id, now);
      if (now - statSince.get(rule.id) >= (Number(w.forSec) || 0) * 1000) {
        execute(rule, { event: 'stat', metric: w.metric, value: v });
      }
    } else {
      statSince.delete(rule.id);
    }
  }
}

let lastMinute = '';
function onClock() {
  const d = new Date();
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (hm === lastMinute) return;
  lastMinute = hm;
  for (const rule of config.data.rules) {
    const w = rule.when || {};
    if (!rule.enabled || w.event !== 'schedule' || w.at !== hm) continue;
    if (Array.isArray(w.days) && w.days.length && !w.days.map(Number).includes(d.getDay())) continue;
    execute(rule, { event: 'schedule', time: hm });
  }
}

let lastTrack = '';
function start(actionsModule) {
  actions = actionsModule;
  hub.on('event', onEvent);
  hub.on('data', (key, value) => {
    if (key === 'stats') onStats(value);
    if (key === 'media' && value && value.active) {
      const t = `${value.artist} — ${value.title}`;
      if (t !== lastTrack) { lastTrack = t; onEvent('media.track', { title: value.title, artist: value.artist, app: value.app }); }
    }
  });
  setInterval(onClock, 5000);
}

// Fire a rule manually from the designer ("Test" button).
function test(ruleId) {
  const rule = config.data.rules.find((r) => r.id === ruleId);
  if (!rule) throw new Error('No such rule');
  lastFired.delete(rule.id);
  const ctx = { event: rule.when && rule.when.event, tool: 'Test', project: 'phone-dock', message: 'This is a test', label: 'Test timer', value: 42, name: 'test' };
  return execute(rule, ctx);
}

module.exports = { start, test, log, onEvent };
