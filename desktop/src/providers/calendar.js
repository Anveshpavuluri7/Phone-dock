'use strict';
// Calendar agenda from local .ics files (or ICS URLs you choose to add, e.g. a
// private calendar export link). Includes a small ICS parser with common
// recurrence rules (DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, COUNT, UNTIL, BYDAY, EXDATE).
const fs = require('fs');
const hub = require('../hub');
const { config } = require('../store');

const DAY = 86400000;
const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}

function parseDate(value, params) {
  if (!value) return null;
  const allDay = /VALUE=DATE(?!-)/.test(params || '') || /^\d{8}$/.test(value);
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', z] = m;
  // TZID-qualified times are treated as local time (good enough for a desk clock).
  const date = z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)) : new Date(+y, +mo - 1, +d, +h, +mi, +s);
  return { date, allDay };
}

function parseIcs(text) {
  const events = [];
  let cur = null;
  for (const line of unfold(text).split('\n')) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur && cur.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const left = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const [name, ...rest] = left.split(';');
    const params = rest.join(';');
    switch (name) {
      case 'SUMMARY': cur.title = value.replace(/\\,/g, ',').replace(/\\n/g, ' ').replace(/\\;/g, ';'); break;
      case 'LOCATION': cur.location = value.replace(/\\,/g, ','); break;
      case 'DTSTART': { const p = parseDate(value, params); if (p) { cur.start = p.date; cur.allDay = p.allDay; } break; }
      case 'DTEND': { const p = parseDate(value, params); if (p) cur.end = p.date; break; }
      case 'RRULE': cur.rrule = Object.fromEntries(value.split(';').map((kv) => kv.split('='))); break;
      case 'EXDATE': for (const v of value.split(',')) { const p = parseDate(v, params); if (p) cur.exdates.push(p.date.getTime()); } break;
      case 'STATUS': cur.status = value; break;
    }
  }
  return events;
}

function expand(ev, from, to) {
  const dur = ev.end ? ev.end - ev.start : (ev.allDay ? DAY : 3600000);
  const out = [];
  const add = (s) => {
    if (ev.exdates.includes(s.getTime())) return;
    const e = new Date(s.getTime() + dur);
    if (e >= from && s <= to) out.push({ title: ev.title || '(no title)', location: ev.location || '', start: s.getTime(), end: e.getTime(), allDay: !!ev.allDay });
  };
  if (!ev.rrule) { add(ev.start); return out; }
  const r = ev.rrule;
  const interval = Math.max(1, parseInt(r.INTERVAL || '1', 10));
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? (parseDate(r.UNTIL) || {}).date : null;
  const limit = until && until < to ? until : to;
  const byday = r.BYDAY ? r.BYDAY.split(',').map((d) => BYDAY[d.slice(-2)]).filter((d) => d != null) : null;
  let n = 0;
  let cursor = new Date(ev.start);
  for (let guard = 0; guard < 5000 && cursor <= limit && n < count; guard++) {
    if (r.FREQ === 'WEEKLY' && byday) {
      // walk each day of this week
      const weekStart = new Date(cursor); weekStart.setDate(cursor.getDate() - cursor.getDay());
      for (let i = 0; i < 7 && n < count; i++) {
        const d = new Date(weekStart); d.setDate(weekStart.getDate() + i);
        d.setHours(ev.start.getHours(), ev.start.getMinutes(), ev.start.getSeconds());
        if (d < ev.start || d > limit || !byday.includes(d.getDay())) continue;
        n++; add(d);
      }
      cursor = new Date(weekStart); cursor.setDate(weekStart.getDate() + 7 * interval);
      cursor.setHours(ev.start.getHours(), ev.start.getMinutes(), ev.start.getSeconds());
      continue;
    }
    n++; add(new Date(cursor));
    if (r.FREQ === 'DAILY') cursor.setDate(cursor.getDate() + interval);
    else if (r.FREQ === 'WEEKLY') cursor.setDate(cursor.getDate() + 7 * interval);
    else if (r.FREQ === 'MONTHLY') cursor.setMonth(cursor.getMonth() + interval);
    else if (r.FREQ === 'YEARLY') cursor.setFullYear(cursor.getFullYear() + interval);
    else break;
  }
  return out;
}

async function loadSource(src) {
  if (/^https?:\/\//i.test(src)) {
    const r = await fetch(src, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }
  return fs.promises.readFile(src.replace(/^file:\/\//, ''), 'utf8');
}

async function refresh() {
  const c = config.data.providers.calendar;
  const sources = (c.sources || []).filter(Boolean);
  if (!sources.length) { hub.setData('calendar', { configured: false, events: [] }); return; }
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + (c.days || 14) * DAY);
  const events = [];
  const errors = [];
  for (const src of sources) {
    try {
      for (const ev of parseIcs(await loadSource(src))) {
        if (ev.status === 'CANCELLED') continue;
        events.push(...expand(ev, from, to));
      }
    } catch (e) {
      errors.push(`${String(src).slice(0, 60)}: ${e.message}`);
    }
  }
  events.sort((a, b) => a.start - b.start);
  hub.setData('calendar', { configured: true, events: events.slice(0, 200), errors, ts: Date.now() });
}

function start() {
  refresh();
  setInterval(refresh, 10 * 60 * 1000);
}

module.exports = { start, refresh, parseIcs, expand };
