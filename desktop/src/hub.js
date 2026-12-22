'use strict';
// Central hub: live data cache, connected clients, shared state (notes,
// checklists, timers, alerts) and an event bus the rules engine listens to.
const EventEmitter = require('events');
const { config, state } = require('./store');
const { id } = require('./util');

class Hub extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50);
    this.data = { stats: null, media: null, weather: null, calendar: null, ai: null, host: null };
    this.clients = new Set(); // { ws, role: 'phone'|'designer', deviceId, name, transport, screen, page, ip }
    setInterval(() => this._tickTimers(), 500);
  }

  // ---- clients -------------------------------------------------------------
  send(client, msg) {
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify(msg));
  }
  broadcast(msg, filter) {
    const raw = JSON.stringify(msg);
    for (const c of this.clients) {
      if (!c.authed) continue;
      if (filter && !filter(c)) continue;
      if (c.ws.readyState === 1) c.ws.send(raw);
    }
  }
  phones() {
    return [...this.clients].filter((c) => c.authed && c.role === 'phone');
  }
  deviceSummary() {
    const online = new Map(this.phones().map((c) => [c.deviceId, c]));
    const known = config.data.devices;
    const ids = new Set([...Object.keys(known), ...online.keys()]);
    return [...ids].map((did) => {
      const k = known[did] || {};
      const c = online.get(did);
      return {
        id: did, name: (c && c.name) || k.name || 'Phone', online: !!c,
        transport: c ? c.transport : null, ip: c ? c.ip : null,
        screen: (c && c.screen) || k.screen || null, page: c ? c.page : null,
        lastSeen: k.lastSeen || null, paired: !!k.token
      };
    });
  }
  devicesChanged() {
    this.broadcast({ t: 'devices', devices: this.deviceSummary() }, (c) => c.role === 'designer');
  }

  // ---- data ----------------------------------------------------------------
  setData(key, value) {
    this.data[key] = value;
    this.broadcast({ t: 'data', key, value });
    this.emit('data', key, value);
  }

  // ---- shared state ----------------------------------------------------------
  pushState(part) {
    const s = state.data;
    const value = part ? { [part]: s[part] } : s;
    this.broadcast({ t: 'state', value });
    state.save();
  }

  setNote(wid, text) {
    state.data.notes[wid] = String(text).slice(0, 20000);
    this.pushState('notes');
  }

  setChecklist(wid, items) {
    if (!Array.isArray(items)) return;
    state.data.checklists[wid] = items.slice(0, 200).map((it) => ({
      id: String(it.id || id('c')), text: String(it.text || '').slice(0, 500), done: !!it.done
    }));
    this.pushState('checklists');
  }

  timerOp(wid, op, opts = {}) {
    const t = state.data.timers[wid] || { kind: opts.kind || 'timer', duration: 300, remaining: 300, running: false, endsAt: 0, label: opts.label || 'Timer' };
    const now = Date.now();
    if (opts.label) t.label = String(opts.label).slice(0, 60);
    if (t.kind === 'stopwatch') {
      t.elapsed = t.elapsed || 0;
      if (op === 'start' && !t.running) { t.running = true; t.startedAt = now; }
      else if (op === 'pause' && t.running) { t.elapsed += now - t.startedAt; t.running = false; }
      else if (op === 'reset') { t.running = false; t.elapsed = 0; t.startedAt = 0; }
      else if (op === 'lap') { t.laps = (t.laps || []).concat(t.elapsed + (t.running ? now - t.startedAt : 0)).slice(-10); }
    } else {
      if (t.kind === 'pomodoro') {
        t.work = Number(opts.work || t.work || 25);
        t.brk = Number(opts.brk || t.brk || 5);
        t.phase = t.phase || 'work';
        t.rounds = t.rounds || 0;
      }
      if (op === 'set') {
        const sec = Math.max(1, Math.min(24 * 3600, Number(opts.seconds) || 60));
        t.duration = sec; t.remaining = sec; t.running = false; t.endsAt = 0;
      } else if (op === 'start' && !t.running) {
        if (!t.remaining || t.remaining <= 0) t.remaining = t.duration;
        t.endsAt = now + t.remaining * 1000; t.running = true;
      } else if (op === 'pause' && t.running) {
        t.remaining = Math.max(0, Math.round((t.endsAt - now) / 1000)); t.running = false; t.endsAt = 0;
      } else if (op === 'reset') {
        if (t.kind === 'pomodoro') { t.phase = 'work'; t.duration = t.work * 60; }
        t.remaining = t.duration; t.running = false; t.endsAt = 0;
      } else if (op === 'add') {
        const add = Number(opts.seconds) || 60;
        if (t.running) t.endsAt += add * 1000; else t.remaining = Math.max(0, (t.remaining || 0) + add);
      } else if (op === 'skip' && t.kind === 'pomodoro') {
        this._pomodoroNext(t);
      }
      if (t.kind === 'pomodoro' && !t.duration) { t.duration = t.work * 60; t.remaining = t.duration; }
    }
    state.data.timers[wid] = t;
    this.pushState('timers');
  }

  _pomodoroNext(t) {
    if (t.phase === 'work') t.rounds = (t.rounds || 0) + 1;
    t.phase = t.phase === 'work' ? 'break' : 'work';
    t.duration = (t.phase === 'work' ? t.work : t.brk) * 60;
    t.remaining = t.duration; t.running = false; t.endsAt = 0;
  }

  _tickTimers() {
    const now = Date.now();
    let changed = false;
    for (const [wid, t] of Object.entries(state.data.timers)) {
      if (t.kind === 'stopwatch' || !t.running || now < t.endsAt) continue;
      t.running = false; t.remaining = 0; t.endsAt = 0;
      const label = t.kind === 'pomodoro' ? (t.phase === 'work' ? 'Focus session' : 'Break') : (t.label || 'Timer');
      if (t.kind === 'pomodoro') this._pomodoroNext(t);
      changed = true;
      this.emit('event', 'timer.done', { widget: wid, label, kind: t.kind });
    }
    if (changed) this.pushState('timers');
  }

  // ---- alerts / phone commands ----------------------------------------------
  alert({ title = 'Phone Dock', body = '', level = 'info', vibrate = null, ttl = 0, source = 'system', target = null }) {
    const a = { id: id('al_'), title: String(title).slice(0, 120), body: String(body).slice(0, 1000), level, ts: Date.now(), source, ttl: Number(ttl) || 0, vibrate };
    state.data.alerts.unshift(a);
    state.data.alerts = state.data.alerts.slice(0, 50);
    this.broadcast({ t: 'alert', alert: a }, target ? (c) => c.deviceId === target || c.role === 'designer' : null);
    this.pushState('alerts');
    return a;
  }
  clearAlerts() {
    state.data.alerts = [];
    this.pushState('alerts');
  }
  goto(page, target = null) {
    this.broadcast({ t: 'goto', page }, (c) => c.role === 'phone' && (!target || c.deviceId === target));
  }
  vibrate(pattern = 'short', target = null) {
    this.broadcast({ t: 'vibrate', pattern }, (c) => c.role === 'phone' && (!target || c.deviceId === target));
  }
  setPush(key, value) {
    key = String(key).slice(0, 64);
    state.data.push[key] = Object.assign({ ts: Date.now() }, value);
    this.pushState('push');
  }
}

module.exports = new Hub();
