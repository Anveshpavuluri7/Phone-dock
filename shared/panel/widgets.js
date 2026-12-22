/* Phone Dock widgets — shared by the phone panel and the desktop designer.
 * Written in plain ES2015 so it runs on old Android WebViews (Android 5+).
 *
 * Each widget: { name, cat, icon, size:[w,h], props:[...], mount(el, props, ctx) -> { update(store), destroy() } }
 * ctx: { wid, store:{data,state,actions,layout}, send(msg), gotoPage(id), preview:boolean }
 */
(function () {
  'use strict';
  var PD = window.PD = window.PD || {};

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtBytes(b, perSec) {
    if (b == null || isNaN(b)) return '–';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)) + ' ' + u[i] + (perSec ? '/s' : '');
  }
  function fmtNum(n) {
    if (n == null || isNaN(n)) return '–';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }
  function fmtAgo(ts) {
    if (!ts) return '';
    var s = Math.round((PD.now() - ts) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }
  function fmtIn(ts) {
    var s = Math.round((ts - PD.now()) / 1000);
    if (s <= 0) return 'now';
    var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return h ? h + 'h ' + m + 'm' : m + 'm';
  }
  // The phone shows the COMPUTER's time and time zone (sent by the companion),
  // so it is right even if the phone's own clock or time zone is wrong.
  PD.skew = PD.skew || 0;        // computer clock minus phone clock, in ms
  PD.hostTz = PD.hostTz || '';   // computer's IANA time zone, e.g. America/New_York
  PD.now = function () { return Date.now() + PD.skew; };
  PD.setHostClock = function (c) {
    if (!c || !c.now) return;
    PD.skew = c.now - Date.now();
    if (c.tz) PD.hostTz = c.tz;
  };
  function tzOf(tz) { return tz || PD.hostTz || ''; }
  function timeParts(tz) {
    tz = tzOf(tz);
    var d = new Date(PD.now());
    var local = { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds(), y: d.getFullYear(), mo: d.getMonth(), day: d.getDate(), date: d };
    local.wall = new Date(local.y, local.mo, local.day, local.h, local.m, local.s);
    if (!tz) return local;
    try {
      var f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false });
      var p = {};
      f.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
      var r = { h: Number(p.hour) % 24, m: Number(p.minute), s: Number(p.second), y: Number(p.year), mo: Number(p.month) - 1, day: Number(p.day), date: d };
      r.wall = new Date(r.y, r.mo, r.day, r.h, r.m, r.s); // "wall clock" date in that zone, for month grids
      return r;
    } catch (e) { return local; }
  }
  function dayKey(ts) { var t = new Date(ts); try { return t.toLocaleDateString('en-US', { timeZone: tzOf(), year: 'numeric', month: 'numeric', day: 'numeric' }); } catch (e) { return t.toDateString(); } }
  function fmtClock(tp, h24, secs) {
    var h = tp.h, ampm = '';
    if (!h24) { ampm = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; }
    return { time: (h24 ? pad(h) : h) + ':' + pad(tp.m) + (secs ? ':' + pad(tp.s) : ''), ampm: ampm };
  }
  function fmtDate(d, tz, opts) {
    try { return d.toLocaleDateString(undefined, Object.assign({ timeZone: tzOf(tz) || undefined }, opts || { weekday: 'long', month: 'long', day: 'numeric' })); }
    catch (e) { return d.toDateString(); }
  }
  function fmtHM(ts) {
    var d = new Date(ts);
    try { return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tzOf() || undefined }); } catch (e) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  }
  function spark(values, max, cls) {
    values = values || [];
    if (values.length < 2) return '<svg class="spark ' + (cls || '') + '" viewBox="0 0 100 30" preserveAspectRatio="none"></svg>';
    max = max || Math.max.apply(null, values.concat([1]));
    var n = values.length;
    var pts = values.map(function (v, i) { return (i / (n - 1) * 100).toFixed(1) + ',' + (30 - Math.min(1, v / max) * 28 - 1).toFixed(1); }).join(' ');
    return '<svg class="spark ' + (cls || '') + '" viewBox="0 0 100 30" preserveAspectRatio="none">' +
      '<polygon points="0,30 ' + pts + ' 100,30" class="spark-fill"/><polyline points="' + pts + '" class="spark-line" vector-effect="non-scaling-stroke"/></svg>';
  }
  function ring(pct, label, sub, color) {
    var p = Math.max(0, Math.min(100, pct || 0));
    var C = 2 * Math.PI * 42;
    var col = color || (p >= 90 ? 'var(--bad)' : p >= 70 ? 'var(--warn)' : 'var(--accent)');
    return '<div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" class="ring-bg"/>' +
      '<circle cx="50" cy="50" r="42" class="ring-fg" style="stroke:' + col + ';stroke-dasharray:' + (C * p / 100).toFixed(1) + ' ' + C.toFixed(1) + '"/></svg>' +
      '<div class="ring-txt"><b>' + esc(label) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div></div>';
  }
  function bar(pct, color) {
    var p = Math.max(0, Math.min(100, pct || 0));
    var col = color || (p >= 90 ? 'var(--bad)' : p >= 70 ? 'var(--warn)' : 'var(--accent)');
    return '<div class="bar"><i style="width:' + p + '%;background:' + col + '"></i></div>';
  }
  function title(t, extra) { return t ? '<div class="w-title">' + esc(t) + (extra || '') + '</div>' : ''; }
  function empty(msg) { return '<div class="w-empty">' + esc(msg) + '</div>'; }
  function on(el, sel, ev, fn) {
    el.addEventListener(ev, function (e) {
      var t = e.target.closest ? e.target.closest(sel) : null;
      if (t && el.contains(t)) fn(t, e);
    });
  }
  function lines(s) { return String(s || '').split(/\n|,/).map(function (x) { return x.trim(); }).filter(Boolean); }

  var WMO = {
    0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Overcast'],
    45: ['🌫️', 'Fog'], 48: ['🌫️', 'Rime fog'], 51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Heavy drizzle'],
    56: ['🌧️', 'Freezing drizzle'], 57: ['🌧️', 'Freezing drizzle'], 61: ['🌦️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'],
    66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Freezing rain'], 71: ['🌨️', 'Light snow'], 73: ['🌨️', 'Snow'], 75: ['❄️', 'Heavy snow'],
    77: ['🌨️', 'Snow grains'], 80: ['🌦️', 'Showers'], 81: ['🌧️', 'Showers'], 82: ['⛈️', 'Violent showers'], 85: ['🌨️', 'Snow showers'],
    86: ['❄️', 'Snow showers'], 95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Thunderstorm, hail'], 99: ['⛈️', 'Thunderstorm, hail']
  };
  function wmo(code, isDay) {
    var w = WMO[code] || ['🌡️', 'Unknown'];
    if (isDay === false && (code === 0 || code === 1)) return ['🌙', w[1]];
    return w;
  }

  PD.util = { esc: esc, pad: pad, fmtBytes: fmtBytes, fmtNum: fmtNum, fmtDur: fmtDur, fmtAgo: fmtAgo, spark: spark, ring: ring, bar: bar };

  // A widget that re-renders its HTML on every data update (fine for small cards).
  function simple(renderFn, opts) {
    return function (el, props, ctx) {
      var last = '';
      function draw(store) {
        var html = renderFn(store, props, ctx);
        if (html !== last) { el.innerHTML = html; last = html; }
      }
      if (opts && opts.click) on(el, opts.sel || '[data-act]', 'click', function (t) { opts.click(t, props, ctx); });
      var iv = opts && opts.tick ? setInterval(function () { draw(ctx.store); }, opts.tick) : null;
      return { update: draw, destroy: function () { if (iv) clearInterval(iv); } };
    };
  }

  var W = PD.widgets = {};

  // ================= TIME =================
  W.clock = {
    name: 'Clock', cat: 'Time', icon: '🕒', size: [4, 2],
    props: [
      { key: 'h24', label: '24-hour', type: 'bool', def: false },
      { key: 'seconds', label: 'Show seconds', type: 'bool', def: false },
      { key: 'showDate', label: 'Show date', type: 'bool', def: true },
      { key: 'tz', label: 'Time zone (e.g. Europe/London, blank = local)', type: 'text', def: '' },
      { key: 'label', label: 'Label', type: 'text', def: '' }
    ],
    mount: simple(function (s, p) {
      var tp = timeParts(p.tz);
      var c = fmtClock(tp, p.h24, p.seconds);
      return '<div class="clock">' + (p.label ? '<div class="w-title">' + esc(p.label) + '</div>' : '') +
        '<div class="clock-time">' + c.time + (c.ampm ? '<span class="ampm">' + c.ampm + '</span>' : '') + '</div>' +
        (p.showDate ? '<div class="clock-date">' + esc(fmtDate(tp.date, p.tz)) + '</div>' : '') + '</div>';
    }, { tick: 1000 })
  };

  W.analogclock = {
    name: 'Analog clock', cat: 'Time', icon: '🕰️', size: [2, 2],
    props: [{ key: 'tz', label: 'Time zone', type: 'text', def: '' }, { key: 'label', label: 'Label', type: 'text', def: '' }, { key: 'seconds', label: 'Second hand', type: 'bool', def: true }],
    mount: simple(function (s, p) {
      var t = timeParts(p.tz);
      var hA = (t.h % 12 + t.m / 60) * 30, mA = (t.m + t.s / 60) * 6, sA = t.s * 6;
      var ticks = '';
      for (var i = 0; i < 12; i++) ticks += '<line x1="50" y1="6" x2="50" y2="' + (i % 3 ? 10 : 13) + '" transform="rotate(' + i * 30 + ' 50 50)" class="tick"/>';
      return '<div class="analog"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" class="face"/>' + ticks +
        '<line x1="50" y1="50" x2="50" y2="27" class="hand-h" transform="rotate(' + hA + ' 50 50)"/>' +
        '<line x1="50" y1="50" x2="50" y2="16" class="hand-m" transform="rotate(' + mA + ' 50 50)"/>' +
        (p.seconds ? '<line x1="50" y1="56" x2="50" y2="12" class="hand-s" transform="rotate(' + sA + ' 50 50)"/>' : '') +
        '<circle cx="50" cy="50" r="2.5" class="hub"/></svg>' + (p.label ? '<div class="analog-label">' + esc(p.label) + '</div>' : '') + '</div>';
    }, { tick: 1000 })
  };

  W.worldclock = {
    name: 'World clocks', cat: 'Time', icon: '🌍', size: [4, 2],
    props: [{ key: 'zones', label: 'One per line: Label|Time/Zone', type: 'textarea', def: 'London|Europe/London\nNew York|America/New_York\nTokyo|Asia/Tokyo' }, { key: 'h24', label: '24-hour', type: 'bool', def: true }],
    mount: simple(function (s, p) {
      var rows = String(p.zones || '').split('\n').filter(Boolean).slice(0, 8).map(function (line) {
        var parts = line.split('|'), label = parts[0].trim(), tz = (parts[1] || parts[0]).trim();
        var c = fmtClock(timeParts(tz), p.h24, false);
        return '<div class="wc-row"><span>' + esc(label) + '</span><b>' + c.time + ' <small>' + c.ampm + '</small></b></div>';
      }).join('');
      return '<div class="list">' + (rows || empty('Add time zones')) + '</div>';
    }, { tick: 5000 })
  };

  W.calendar = {
    name: 'Month', cat: 'Time', icon: '📅', size: [3, 3], props: [{ key: 'mondayFirst', label: 'Week starts Monday', type: 'bool', def: true }],
    mount: simple(function (s, p) {
      var now = timeParts().wall, y = now.getFullYear(), m = now.getMonth();
      var first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
      var off = p.mondayFirst ? (first + 6) % 7 : first;
      var names = p.mondayFirst ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
      var evDays = {};
      ((s.data.calendar && s.data.calendar.events) || []).forEach(function (e) { var k = dayKey(e.start).split('/'); if (Number(k[0]) - 1 === m) evDays[Number(k[1])] = 1; });
      var html = '<div class="w-title">' + esc(now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })) + '</div><div class="month">';
      names.forEach(function (n) { html += '<i class="dow">' + n + '</i>'; });
      for (var i = 0; i < off; i++) html += '<i></i>';
      for (var d = 1; d <= days; d++) html += '<i class="' + (d === now.getDate() ? 'today' : '') + (evDays[d] ? ' ev' : '') + '">' + d + '</i>';
      return html + '</div>';
    }, { tick: 60000 })
  };

  W.countdown = {
    name: 'Countdown', cat: 'Time', icon: '⏳', size: [3, 2],
    props: [{ key: 'label', label: 'Label', type: 'text', def: 'Launch' }, { key: 'date', label: 'Date & time (YYYY-MM-DDTHH:MM)', type: 'text', def: '' }],
    mount: simple(function (s, p) {
      var t = Date.parse(p.date);
      if (!t) return title(p.label) + empty('Set a date');
      var sec = Math.max(0, Math.round((t - PD.now()) / 1000));
      var d = Math.floor(sec / 86400);
      return title(p.label) + '<div class="big">' + (d ? d + '<small>d</small> ' : '') + fmtDur(sec % 86400) + '</div>';
    }, { tick: 1000 })
  };

  W.agenda = {
    name: 'Agenda', cat: 'Time', icon: '🗓️', size: [4, 3], props: [{ key: 'max', label: 'Max events', type: 'number', def: 6 }, { key: 'title', label: 'Title', type: 'text', def: 'Upcoming' }],
    mount: simple(function (s, p) {
      var c = s.data.calendar;
      if (!c || !c.configured) return title(p.title) + empty('Add a calendar (.ics) in Settings');
      var now = PD.now();
      var evs = c.events.filter(function (e) { return e.end > now; }).slice(0, p.max || 6);
      if (!evs.length) return title(p.title) + empty('Nothing scheduled');
      var today = dayKey(now);
      return title(p.title) + '<div class="list">' + evs.map(function (e) {
        var d = new Date(e.start), isToday = dayKey(e.start) === today, live = e.start <= now;
        var when = e.allDay ? (isToday ? 'Today' : fmtDate(d, null, { weekday: 'short', day: 'numeric' })) : (isToday ? fmtHM(e.start) : fmtDate(d, null, { weekday: 'short' }) + ' ' + fmtHM(e.start));
        return '<div class="ag-row' + (live ? ' live' : '') + '"><span class="ag-when">' + esc(when) + '</span><span class="ag-title">' + esc(e.title) + '</span></div>';
      }).join('') + '</div>';
    }, { tick: 30000 })
  };

  // ================= TIMERS =================
  function timerState(s, wid) { return (s.state.timers || {})[wid]; }
  function remaining(t) {
    if (!t) return 0;
    return t.running ? Math.max(0, (t.endsAt - PD.now()) / 1000) : (t.remaining != null ? t.remaining : t.duration || 0);
  }

  W.timer = {
    name: 'Timer', cat: 'Timers', icon: '⏲️', size: [3, 3],
    props: [{ key: 'label', label: 'Label', type: 'text', def: 'Timer' }, { key: 'presets', label: 'Preset minutes (comma separated)', type: 'text', def: '1,5,10,25' }],
    mount: simple(function (s, p, ctx) {
      var t = timerState(s, ctx.wid);
      var rem = remaining(t), dur = (t && t.duration) || 0;
      var pct = dur ? (1 - rem / dur) * 100 : 0;
      var presets = lines(p.presets).map(Number).filter(Boolean).slice(0, 5);
      return title(p.label) + '<div class="timer">' + ring(pct, fmtDur(rem), t && t.running ? 'running' : (t && rem === 0 && dur ? 'done' : ''), 'var(--accent)') +
        '<div class="btn-row">' + presets.map(function (m) { return '<button data-act="set" data-sec="' + m * 60 + '">' + m + 'm</button>'; }).join('') + '</div>' +
        '<div class="btn-row"><button class="primary" data-act="' + (t && t.running ? 'pause' : 'start') + '">' + (t && t.running ? '❚❚' : '▶') + '</button><button data-act="add" data-sec="60">+1m</button><button data-act="reset">↺</button></div></div>';
    }, {
      tick: 500,
      click: function (b, p, ctx) { ctx.send({ t: 'timer', wid: ctx.wid, op: b.getAttribute('data-act'), opts: { seconds: Number(b.getAttribute('data-sec')) || 0, label: p.label, kind: 'timer' } }); }
    })
  };

  W.pomodoro = {
    name: 'Pomodoro', cat: 'Timers', icon: '🍅', size: [3, 3],
    props: [{ key: 'work', label: 'Focus minutes', type: 'number', def: 25 }, { key: 'brk', label: 'Break minutes', type: 'number', def: 5 }],
    mount: simple(function (s, p, ctx) {
      var t = timerState(s, ctx.wid);
      var phase = t ? t.phase : 'work';
      var dur = t ? t.duration : (p.work || 25) * 60;
      var rem = t ? remaining(t) : dur;
      var pct = dur ? (1 - rem / dur) * 100 : 0;
      return '<div class="w-title">' + (phase === 'break' ? '☕ Break' : '🍅 Focus') + '<span class="w-sub">' + ((t && t.rounds) || 0) + ' done</span></div><div class="timer">' +
        ring(pct, fmtDur(rem), t && t.running ? (phase === 'break' ? 'resting' : 'focusing') : 'paused', phase === 'break' ? 'var(--good)' : 'var(--bad)') +
        '<div class="btn-row"><button class="primary" data-act="' + (t && t.running ? 'pause' : 'start') + '">' + (t && t.running ? '❚❚' : '▶') + '</button><button data-act="skip">⏭</button><button data-act="reset">↺</button></div></div>';
    }, {
      tick: 500,
      click: function (b, p, ctx) { ctx.send({ t: 'timer', wid: ctx.wid, op: b.getAttribute('data-act'), opts: { kind: 'pomodoro', work: p.work || 25, brk: p.brk || 5 } }); }
    })
  };

  W.stopwatch = {
    name: 'Stopwatch', cat: 'Timers', icon: '⏱️', size: [3, 2], props: [],
    mount: simple(function (s, p, ctx) {
      var t = timerState(s, ctx.wid) || {};
      var ms = (t.elapsed || 0) + (t.running ? PD.now() - t.startedAt : 0);
      var laps = (t.laps || []).slice(-3).reverse().map(function (l, i) { return '<small>Lap: ' + fmtDur(l / 1000) + '</small>'; }).join(' · ');
      return '<div class="big mono">' + fmtDur(ms / 1000) + '<small>.' + Math.floor((ms % 1000) / 100) + '</small></div>' +
        '<div class="btn-row"><button class="primary" data-act="' + (t.running ? 'pause' : 'start') + '">' + (t.running ? '❚❚' : '▶') + '</button><button data-act="lap">Lap</button><button data-act="reset">↺</button></div>' +
        (laps ? '<div class="muted center">' + laps + '</div>' : '');
    }, {
      tick: 100,
      click: function (b, p, ctx) { ctx.send({ t: 'timer', wid: ctx.wid, op: b.getAttribute('data-act'), opts: { kind: 'stopwatch' } }); }
    })
  };

  // ================= SYSTEM =================
  function needStats(s) { return s.data.stats ? null : empty('Waiting for stats…'); }

  W.cpu = {
    name: 'CPU', cat: 'System', icon: '🧠', size: [2, 2], props: [{ key: 'style', label: 'Style', type: 'select', options: ['ring', 'graph'], def: 'ring' }],
    mount: simple(function (s, p) {
      var st = s.data.stats; if (!st) return needStats(s);
      var sub = st.cpuTemp ? st.cpuTemp + '°C' : 'CPU';
      if (p.style === 'graph') return title('CPU', '<span class="w-sub">' + st.cpu + '%' + (st.cpuTemp ? ' · ' + st.cpuTemp + '°C' : '') + '</span>') + spark(st.history && st.history.cpu, 100);
      return ring(st.cpu, st.cpu + '%', sub);
    })
  };

  W.memory = {
    name: 'Memory', cat: 'System', icon: '💾', size: [2, 2], props: [{ key: 'style', label: 'Style', type: 'select', options: ['ring', 'graph'], def: 'ring' }],
    mount: simple(function (s, p) {
      var st = s.data.stats; if (!st) return needStats(s);
      if (p.style === 'graph') return title('Memory', '<span class="w-sub">' + fmtBytes(st.mem.used) + ' / ' + fmtBytes(st.mem.total) + '</span>') + spark(st.history && st.history.mem, 100);
      return ring(st.mem.pct, st.mem.pct + '%', fmtBytes(st.mem.used));
    })
  };

  W.gpu = {
    name: 'GPU', cat: 'System', icon: '🎮', size: [2, 2], props: [],
    mount: simple(function (s) {
      var st = s.data.stats; if (!st) return needStats(s);
      var g = st.gpu;
      if (!g) return empty('No GPU info');
      if (g.util == null) return title('GPU') + '<div class="muted small">' + esc(g.name) + '</div>' + (g.temp != null ? '<div class="big">' + g.temp + '°C</div>' : empty('Usage not reported by this driver'));
      return ring(g.util, g.util + '%', g.temp != null ? g.temp + '°C' : 'GPU');
    })
  };

  W.disk = {
    name: 'Disks', cat: 'System', icon: '🗄️', size: [3, 2], props: [],
    mount: simple(function (s) {
      var st = s.data.stats; if (!st) return needStats(s);
      if (!st.disks || !st.disks.length) return title('Disks') + empty('Loading…');
      return title('Disks') + '<div class="list">' + st.disks.map(function (d) {
        return '<div class="disk"><div class="row"><span>' + esc(d.mount) + '</span><span class="muted">' + fmtBytes(d.size - d.used) + ' free</span></div>' + bar(d.pct) + '</div>';
      }).join('') + '</div>';
    })
  };

  W.network = {
    name: 'Network', cat: 'System', icon: '📶', size: [4, 2], props: [],
    mount: simple(function (s) {
      var st = s.data.stats; if (!st) return needStats(s);
      var h = st.history || {};
      var max = Math.max.apply(null, (h.rx || []).concat(h.tx || [], [1024]));
      return title('Network', '<span class="w-sub">↓ ' + fmtBytes(st.net.rx, true) + ' &nbsp; ↑ ' + fmtBytes(st.net.tx, true) + '</span>') +
        '<div class="spark-stack">' + spark(h.rx, max, 'rx') + spark(h.tx, max, 'tx') + '</div>';
    })
  };

  W.system = {
    name: 'System summary', cat: 'System', icon: '🖥️', size: [4, 3], props: [],
    mount: simple(function (s) {
      var st = s.data.stats; if (!st) return needStats(s);
      var host = s.data.host || {};
      var up = st.uptime, d = Math.floor(up / 86400), hh = Math.floor((up % 86400) / 3600);
      var rows = [
        ['CPU', st.cpu + '%' + (st.cpuTemp ? ' · ' + st.cpuTemp + '°C' : ''), st.cpu],
        ['Memory', st.mem.pct + '% · ' + fmtBytes(st.mem.used), st.mem.pct]
      ];
      if (st.gpu && st.gpu.util != null) rows.push(['GPU', st.gpu.util + '%' + (st.gpu.temp != null ? ' · ' + st.gpu.temp + '°C' : ''), st.gpu.util]);
      if (st.battery) rows.push(['Battery', Math.round(st.battery.pct) + '%' + (st.battery.charging ? ' ⚡' : ''), st.battery.pct]);
      return title(host.hostname || 'System', '<span class="w-sub">up ' + (d ? d + 'd ' : '') + hh + 'h</span>') + '<div class="list">' + rows.map(function (r) {
        return '<div class="disk"><div class="row"><span>' + r[0] + '</span><span class="muted">' + esc(r[1]) + '</span></div>' + bar(r[2]) + '</div>';
      }).join('') + '</div>';
    })
  };

  W.cores = {
    name: 'CPU cores', cat: 'System', icon: '🔢', size: [4, 2], props: [],
    mount: simple(function (s) {
      var st = s.data.stats; if (!st) return needStats(s);
      return title('Cores', '<span class="w-sub">' + st.cpu + '%</span>') + '<div class="cores">' + (st.cores || []).map(function (c) {
        return '<i style="height:' + Math.max(3, c) + '%;background:' + (c > 85 ? 'var(--bad)' : c > 60 ? 'var(--warn)' : 'var(--accent)') + '"></i>';
      }).join('') + '</div>';
    })
  };

  // ================= MEDIA =================
  W.nowplaying = {
    name: 'Now playing', cat: 'Media', icon: '🎵', size: [4, 3], props: [{ key: 'controls', label: 'Show controls', type: 'bool', def: true }],
    mount: function (el, p, ctx) {
      var last = '';
      function draw(s) {
        var m = s.data.media;
        var html;
        if (!m) html = empty('Waiting for media…');
        else if (!m.active) html = '<div class="np-idle">🎵<div class="muted">' + esc(m.reason || 'Nothing playing') + '</div></div>' + (p.controls !== false ? controls(false) : '');
        else {
          var elapsed = m.position + (m.status === 'playing' ? (PD.now() - m.ts) / 1000 : 0);
          if (m.duration) elapsed = Math.min(elapsed, m.duration);
          html = '<div class="np"><div class="np-app">' + esc(m.app || '') + '</div><div class="np-title">' + esc(m.title || 'Unknown') + '</div>' +
            '<div class="np-artist">' + esc(m.artist || '') + (m.album ? ' · ' + esc(m.album) : '') + '</div>' +
            (m.duration ? '<div class="np-prog">' + bar(elapsed / m.duration * 100, 'var(--accent)') + '<div class="row small muted"><span>' + fmtDur(elapsed) + '</span><span>' + fmtDur(m.duration) + '</span></div></div>' : '') +
            '</div>' + (p.controls !== false ? controls(m.status === 'playing') : '');
        }
        if (html !== last) { el.innerHTML = html; last = html; }
      }
      function controls(playing) {
        return '<div class="btn-row np-ctl"><button data-act="prev">⏮</button><button class="primary" data-act="playpause">' + (playing ? '❚❚' : '▶') + '</button><button data-act="next">⏭</button></div>';
      }
      on(el, '[data-act]', 'click', function (b) { ctx.send({ t: 'media', cmd: b.getAttribute('data-act') }); });
      var iv = setInterval(function () { draw(ctx.store); }, 1000);
      return { update: draw, destroy: function () { clearInterval(iv); } };
    }
  };

  W.volume = {
    name: 'Volume', cat: 'Media', icon: '🔊', size: [4, 1], props: [],
    mount: simple(function () {
      return '<div class="btn-row fill"><button data-act="voldown">🔉</button><button data-act="mute">🔇</button><button data-act="volup">🔊</button></div>';
    }, { click: function (b, p, ctx) { ctx.send({ t: 'media', cmd: b.getAttribute('data-act') }); } })
  };

  // ================= WEATHER =================
  W.weather = {
    name: 'Weather', cat: 'Weather', icon: '⛅', size: [4, 2], props: [{ key: 'details', label: 'Show details', type: 'bool', def: true }],
    mount: simple(function (s, p) {
      var w = s.data.weather;
      if (!w || !w.configured) return '<div class="w-title">Weather</div>' + empty('Set your location in Settings');
      if (!w.current) return '<div class="w-title">' + esc(w.label || 'Weather') + '</div>' + empty(w.error || 'Loading…');
      var c = w.current, ic = wmo(c.code, c.isDay), today = (w.daily || [])[0];
      return '<div class="wx"><div class="wx-icon">' + ic[0] + '</div><div class="wx-main"><div class="wx-temp">' + Math.round(c.temp) + '<small>' + w.units + '</small></div>' +
        '<div class="wx-desc">' + esc(ic[1]) + (w.label ? ' · ' + esc(w.label.split(',')[0]) : '') + (w.stale ? ' ⚠' : '') + '</div>' +
        (p.details !== false ? '<div class="wx-det muted">' + (today ? '↑' + Math.round(today.max) + '° ↓' + Math.round(today.min) + '° · ' : '') + 'Feels ' + Math.round(c.feels) + '° · 💧' + c.humidity + '% · 💨' + Math.round(c.wind) + ' ' + w.windUnit + '</div>' : '') +
        '</div></div>';
    })
  };

  W.forecast = {
    name: 'Forecast', cat: 'Weather', icon: '📆', size: [4, 2], props: [{ key: 'mode', label: 'Mode', type: 'select', options: ['daily', 'hourly'], def: 'daily' }, { key: 'count', label: 'Items', type: 'number', def: 5 }],
    mount: simple(function (s, p) {
      var w = s.data.weather;
      if (!w || !w.configured || !w.daily) return empty('Set your location in Settings');
      var items = p.mode === 'hourly'
        ? (w.hourly || []).slice(0, p.count || 6).map(function (h) { return [new Date(h.time).getHours() + ':00', wmo(h.code)[0], Math.round(h.temp) + '°']; })
        : w.daily.slice(0, p.count || 5).map(function (d, i) { return [i === 0 ? 'Today' : new Date(d.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' }), wmo(d.code)[0], Math.round(d.max) + '° <small>' + Math.round(d.min) + '°</small>']; });
      return '<div class="fc">' + items.map(function (it) { return '<div><span class="muted">' + it[0] + '</span><b class="fc-ic">' + it[1] + '</b><span>' + it[2] + '</span></div>'; }).join('') + '</div>';
    })
  };

  // ================= PRODUCTIVITY =================
  W.notes = {
    name: 'Notes', cat: 'Productivity', icon: '📝', size: [4, 3], props: [{ key: 'title', label: 'Title', type: 'text', def: 'Notes' }],
    mount: function (el, p, ctx) {
      el.innerHTML = title(p.title) + '<textarea class="notes" placeholder="Tap to write…"></textarea>';
      var ta = el.querySelector('textarea');
      var timer = null;
      ta.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { ctx.send({ t: 'note', wid: ctx.wid, text: ta.value }); }, 400);
      });
      function draw(s) {
        var v = (s.state.notes || {})[ctx.wid] || '';
        if (document.activeElement !== ta && ta.value !== v) ta.value = v;
      }
      return { update: draw, destroy: function () { clearTimeout(timer); } };
    }
  };

  W.checklist = {
    name: 'Checklist', cat: 'Productivity', icon: '✅', size: [4, 4], props: [{ key: 'title', label: 'Title', type: 'text', def: 'To do' }, { key: 'hideDone', label: 'Hide completed', type: 'bool', def: false }],
    mount: function (el, p, ctx) {
      el.innerHTML = '<div class="w-title">' + esc(p.title) + '<span class="w-sub cl-count"></span></div><div class="cl-list"></div>' +
        '<form class="cl-add"><input placeholder="Add item…" maxlength="200"><button>+</button></form>';
      var list = el.querySelector('.cl-list'), input = el.querySelector('input'), count = el.querySelector('.cl-count');
      var items = [];
      function save() { ctx.send({ t: 'checklist', wid: ctx.wid, items: items }); }
      el.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = input.value.trim(); if (!v) return;
        items = items.concat([{ id: 'c' + Date.now().toString(36), text: v, done: false }]);
        input.value = ''; input.blur(); render(); save();
      });
      on(list, '[data-id]', 'click', function (row, e) {
        var id = row.getAttribute('data-id');
        if (e.target.classList.contains('cl-del')) items = items.filter(function (i) { return i.id !== id; });
        else items = items.map(function (i) { return i.id === id ? Object.assign({}, i, { done: !i.done }) : i; });
        render(); save();
      });
      function render() {
        var shown = p.hideDone ? items.filter(function (i) { return !i.done; }) : items;
        list.innerHTML = shown.map(function (i) {
          return '<div class="cl-item' + (i.done ? ' done' : '') + '" data-id="' + esc(i.id) + '"><span class="cl-box">' + (i.done ? '✓' : '') + '</span><span class="cl-text">' + esc(i.text) + '</span><span class="cl-del">×</span></div>';
        }).join('') || empty('All clear');
        count.textContent = items.filter(function (i) { return i.done; }).length + '/' + items.length;
      }
      return {
        update: function (s) {
          var next = (s.state.checklists || {})[ctx.wid] || [];
          if (JSON.stringify(next) !== JSON.stringify(items)) { items = next; render(); }
        },
        destroy: function () {}
      };
    }
  };

  // ================= CONTROLS =================
  function findAction(s, id) { return (s.actions || []).filter(function (a) { return a.id === id; })[0]; }
  function actionBtn(a, extraCls) {
    return '<button class="act ' + (extraCls || '') + '" data-act="' + esc(a.id) + '"' + (a.color ? ' style="background:' + esc(a.color) + '"' : '') + '><span class="act-ic">' + esc(a.icon || '⚡') + '</span><span class="act-name">' + esc(a.name) + '</span></button>';
  }
  function runAction(b, p, ctx) {
    var id = b.getAttribute('data-act');
    if (id.indexOf('page:') === 0) return ctx.gotoPage(id.slice(5));
    b.classList.add('pressed');
    setTimeout(function () { b.classList.remove('pressed'); }, 250);
    if (window.PhoneDockNative && window.PhoneDockNative.vibrate) { try { window.PhoneDockNative.vibrate('[15]'); } catch (e) {} }
    ctx.send({ t: 'action', id: id });
  }

  W.shortcut = {
    name: 'Shortcut button', cat: 'Controls', icon: '⚡', size: [2, 2], props: [{ key: 'action', label: 'Action', type: 'action', def: '' }],
    mount: simple(function (s, p) {
      var a = findAction(s, p.action);
      return a ? '<div class="btn-grid" style="grid-template-columns:1fr">' + actionBtn(a, 'big-act') + '</div>' : empty('Pick an action');
    }, { click: runAction })
  };

  W.buttons = {
    name: 'Button grid', cat: 'Controls', icon: '🎛️', size: [6, 2],
    props: [{ key: 'actions', label: 'Actions', type: 'actions', def: [] }, { key: 'columns', label: 'Columns (0 = auto)', type: 'number', def: 0 }],
    mount: simple(function (s, p) {
      var acts = (p.actions || []).map(function (id) { return findAction(s, id); }).filter(Boolean);
      if (!acts.length) return empty('Add actions in the designer');
      var cols = p.columns || Math.min(acts.length, 6);
      return '<div class="btn-grid" style="grid-template-columns:repeat(' + cols + ',1fr)">' + acts.map(function (a) { return actionBtn(a); }).join('') + '</div>';
    }, { click: runAction })
  };

  W.pagenav = {
    name: 'Page switcher', cat: 'Controls', icon: '📑', size: [4, 1], props: [],
    mount: simple(function (s, p, ctx) {
      var pages = (s.layout && s.layout.pages) || [];
      var cur = ctx.currentPage ? ctx.currentPage() : '';
      return '<div class="btn-grid" style="grid-template-columns:repeat(' + Math.max(1, pages.length) + ',1fr)">' + pages.map(function (pg) {
        return '<button class="act' + (pg.id === cur ? ' on' : '') + '" data-act="page:' + esc(pg.id) + '"><span class="act-name">' + esc(pg.name) + '</span></button>';
      }).join('') + '</div>';
    }, { click: runAction })
  };

  // ---- website links (URL, browser & profile are edited in the designer) ----
  function linkIcon(url, icon) {
    if (icon) return icon;
    var u = String(url || '').toLowerCase();
    var known = [['youtube', '▶️'], ['mail.google', '✉️'], ['gmail', '✉️'], ['calendar.google', '📅'], ['drive.google', '📁'], ['github', '🐙'],
      ['chatgpt', '💬'], ['claude.ai', '✳️'], ['linkedin', '💼'], ['netflix', '🎬'], ['spotify', '🎧'], ['reddit', '👽'], ['x.com', '𝕏'], ['twitter', '𝕏'],
      ['whatsapp', '🟢'], ['instagram', '📷'], ['amazon', '📦'], ['maps', '🗺️'], ['outlook', '📨'], ['docs.google', '📄'], ['meet.google', '🎥']];
    for (var i = 0; i < known.length; i++) if (u.indexOf(known[i][0]) >= 0) return known[i][1];
    return '🔗';
  }
  function parseLinks(text) {
    return String(text || '').split('\n').map(function (l) { return l.split('|').map(function (x) { return x.trim(); }); })
      .filter(function (p) { return p[1]; }).map(function (p) { return { label: p[0], url: p[1], icon: p[2] || '' }; });
  }
  function openLink(b, p, ctx) {
    b.classList.add('pressed');
    setTimeout(function () { b.classList.remove('pressed'); }, 250);
    if (window.PhoneDockNative && window.PhoneDockNative.vibrate) { try { window.PhoneDockNative.vibrate('[15]'); } catch (e) {} }
    ctx.send({ t: 'link', wid: ctx.wid, i: Number(b.getAttribute('data-i')) || 0 });
  }

  W.link = {
    name: 'Website button', cat: 'Controls', icon: '🔗', size: [2, 2],
    props: [
      { key: 'label', label: 'Label', type: 'text', def: 'YouTube' },
      { key: 'url', label: 'Website address', type: 'text', def: 'https://www.youtube.com' },
      { key: 'icon', label: 'Icon (emoji, blank = automatic)', type: 'text', def: '' },
      { key: 'browser', label: 'Open in', type: 'browser', def: '' },
      { key: 'profile', label: 'Browser profile', type: 'profile', def: '' },
      { key: 'color', label: 'Button colour (optional)', type: 'text', def: '' }
    ],
    mount: simple(function (s, p) {
      return '<div class="btn-grid" style="grid-template-columns:1fr"><button class="act big-act" data-i="0"' + (p.color ? ' style="background:' + esc(p.color) + '"' : '') + '><span class="act-ic">' + esc(linkIcon(p.url, p.icon)) + '</span><span class="act-name">' + esc(p.label || p.url) + '</span></button></div>';
    }, { click: openLink, sel: '[data-i]' })
  };

  W.links = {
    name: 'Website links', cat: 'Controls', icon: '🌐', size: [6, 2],
    props: [
      { key: 'items', label: 'One per line: Label | address | icon (icon optional). Gmail accounts: /mail/u/0/, /mail/u/1/ …', type: 'textarea', def: 'YouTube | https://www.youtube.com\nGmail 1 | https://mail.google.com/mail/u/0/\nGmail 2 | https://mail.google.com/mail/u/1/\nCalendar | https://calendar.google.com' },
      { key: 'browser', label: 'Open in', type: 'browser', def: '' },
      { key: 'profile', label: 'Browser profile', type: 'profile', def: '' },
      { key: 'columns', label: 'Columns (0 = auto)', type: 'number', def: 0 }
    ],
    mount: simple(function (s, p) {
      var items = parseLinks(p.items);
      if (!items.length) return empty('Add links in the designer');
      var cols = p.columns || Math.min(items.length, 6);
      return '<div class="btn-grid" style="grid-template-columns:repeat(' + cols + ',1fr)">' + items.map(function (it, i) {
        return '<button class="act" data-i="' + i + '"><span class="act-ic">' + esc(linkIcon(it.url, it.icon)) + '</span><span class="act-name">' + esc(it.label || it.url) + '</span></button>';
      }).join('') + '</div>';
    }, { click: openLink, sel: '[data-i]' })
  };

  // ================= AI =================
  W.aiusage = {
    name: 'AI usage & quotas', cat: 'AI', icon: '🤖', size: [4, 3], props: [],
    mount: simple(function (s) {
      var a = s.data.ai;
      if (!a) return title('AI usage') + empty('Scanning sessions…');
      var q = (a.quotas || []).slice(0, 4);
      var rows = q.map(function (x) {
        var pct = x.percent;
        var right = pct != null ? pct + '%' : fmtNum(x.used) + ' tok';
        var sub = (x.resetsAt ? 'resets in ' + fmtIn(x.resetsAt) : '') + (x.burnPerMin ? ' · ' + fmtNum(x.burnPerMin) + '/min' : '');
        return '<div class="disk"><div class="row"><span>' + esc(x.tool) + ' <small class="muted">' + esc(x.label || '') + '</small></span><b>' + right + '</b></div>' +
          (pct != null ? bar(pct) : '') + (sub ? '<div class="small muted">' + esc(sub) + '</div>' : '') + '</div>';
      }).join('');
      return title('AI usage', '<span class="w-sub">today ' + fmtNum(a.today && a.today.tokens) + ' tok</span>') +
        '<div class="list">' + (rows || empty('No recent AI activity')) + '</div>';
    }, { tick: 30000 })
  };

  W.aisessions = {
    name: 'AI sessions', cat: 'AI', icon: '💬', size: [6, 4], props: [{ key: 'max', label: 'Max sessions', type: 'number', def: 6 }],
    mount: simple(function (s, p) {
      var a = s.data.ai;
      if (!a) return title('AI sessions') + empty('Scanning sessions…');
      var ss = (a.sessions || []).slice(0, p.max || 6);
      var badge = { attention: '🔔 needs you', working: '⚙️ working', active: '● active', done: '✓ done', idle: 'idle' };
      return title('AI sessions', a.attention ? '<span class="w-sub warn">' + a.attention + ' need attention</span>' : '') + '<div class="list">' + (ss.map(function (x) {
        return '<div class="ai-row st-' + x.status + '"><div class="row"><span class="ai-name">' + esc(x.title || x.project || x.id.slice(0, 8)) + '</span><span class="ai-badge">' + (badge[x.status] || x.status) + '</span></div>' +
          '<div class="row small muted"><span>' + esc(x.tool) + (x.project && x.title ? ' · ' + esc(x.project) : '') + (x.model ? ' · ' + esc(String(x.model).replace(/^claude-/, '')) : '') + '</span><span>' + (x.tokens ? fmtNum(x.tokens) + ' tok · ' : '') + fmtAgo(x.lastActivity) + '</span></div>' +
          (x.message && x.status === 'attention' ? '<div class="small warn">' + esc(x.message) + '</div>' : '') + '</div>';
      }).join('') || empty('No sessions in the last 24h')) + '</div>';
    }, { tick: 15000 })
  };

  // ================= INFO =================
  W.alerts = {
    name: 'Alert feed', cat: 'Info', icon: '🔔', size: [4, 3], props: [{ key: 'max', label: 'Max items', type: 'number', def: 6 }],
    mount: simple(function (s, p) {
      var al = (s.state.alerts || []).slice(0, p.max || 6);
      return title('Alerts', al.length ? '<button class="w-mini" data-act="clear">Clear</button>' : '') + '<div class="list">' + (al.map(function (a) {
        return '<div class="al-row lv-' + esc(a.level) + '"><div class="row"><b>' + esc(a.title) + '</b><span class="small muted">' + fmtAgo(a.ts) + '</span></div>' + (a.body ? '<div class="small muted">' + esc(a.body) + '</div>' : '') + '</div>';
      }).join('') || empty('No alerts')) + '</div>';
    }, { tick: 30000, click: function (b, p, ctx) { ctx.send({ t: 'alerts_clear' }); } })
  };

  W.value = {
    name: 'Webhook value', cat: 'Info', icon: '📟', size: [3, 2],
    props: [{ key: 'key', label: 'Push key (POST /hook/push/<key>)', type: 'text', def: 'demo' }, { key: 'label', label: 'Label', type: 'text', def: '' }, { key: 'unit', label: 'Unit', type: 'text', def: '' }],
    mount: simple(function (s, p) {
      var v = (s.state.push || {})[p.key];
      if (!v) return title(p.label || p.key) + empty('No data yet');
      var pr = v.progress != null ? bar(Number(v.progress), v.color || null) : '';
      return title(v.title || p.label || p.key, '<span class="w-sub">' + fmtAgo(v.ts) + '</span>') + '<div class="big"' + (v.color ? ' style="color:' + esc(v.color) + '"' : '') + '>' + esc(v.value != null ? v.value : '–') + '<small>' + esc(v.unit || p.unit || '') + '</small></div>' +
        (v.sub ? '<div class="muted center small">' + esc(v.sub) + '</div>' : '') + pr;
    }, { tick: 30000 })
  };

  W.text = {
    name: 'Text', cat: 'Info', icon: '🔤', size: [4, 1],
    props: [{ key: 'text', label: 'Text', type: 'textarea', def: 'Hello 👋' }, { key: 'size', label: 'Size', type: 'select', options: ['small', 'medium', 'large', 'huge'], def: 'medium' }, { key: 'align', label: 'Align', type: 'select', options: ['left', 'center', 'right'], def: 'center' }],
    mount: simple(function (s, p) {
      return '<div class="txt txt-' + esc(p.size) + '" style="text-align:' + esc(p.align) + '">' + esc(p.text).replace(/\n/g, '<br>') + '</div>';
    })
  };

  W.image = {
    name: 'Image', cat: 'Info', icon: '🖼️', size: [3, 3],
    props: [{ key: 'url', label: 'Image URL (http/https or data:)', type: 'text', def: '' }, { key: 'fit', label: 'Fit', type: 'select', options: ['cover', 'contain'], def: 'cover' }, { key: 'refresh', label: 'Refresh every N seconds (0 = never)', type: 'number', def: 0 }],
    mount: function (el, p) {
      function src() { return p.url ? p.url + (p.refresh ? (p.url.indexOf('?') < 0 ? '?' : '&') + '_t=' + Date.now() : '') : ''; }
      el.innerHTML = p.url && /^(https?:|data:image\/)/.test(p.url) ? '<img class="img" style="object-fit:' + esc(p.fit) + '" src="' + esc(src()) + '">' : empty('Set an image URL');
      var iv = p.refresh ? setInterval(function () { var i = el.querySelector('img'); if (i) i.src = src(); }, p.refresh * 1000) : null;
      return { update: function () {}, destroy: function () { if (iv) clearInterval(iv); } };
    }
  };

  // ---- photo slideshow from a folder on the computer ----
  W.slideshow = {
    name: 'Photo slideshow', cat: 'Info', icon: '🖼️', size: [6, 4],
    props: [
      { key: 'folder', label: 'Photo folder on this computer', type: 'folder', def: '' },
      { key: 'subfolders', label: 'Include subfolders', type: 'bool', def: false },
      { key: 'seconds', label: 'Seconds per photo', type: 'number', def: 8 },
      { key: 'order', label: 'Order', type: 'select', options: ['shuffle', 'name'], def: 'shuffle' },
      { key: 'transition', label: 'Transition', type: 'select', options: ['fade', 'slide', 'zoom (Ken Burns)', 'none'], def: 'fade' },
      { key: 'fit', label: 'Fit', type: 'select', options: ['cover', 'contain'], def: 'cover' },
      { key: 'caption', label: 'Show file name', type: 'bool', def: false }
    ],
    mount: function (el, p, ctx) {
      var list = null, order = [], pos = -1, layer = 0, timer = null, retry = null, dead = false;
      var tr = String(p.transition || 'fade').split(' ')[0];
      el.innerHTML = '<div class="ss ss-' + esc(tr) + '"><img class="ss-img" alt=""><img class="ss-img" alt=""><div class="ss-cap"></div><div class="ss-msg"></div></div>';
      var box = el.firstChild, imgs = box.querySelectorAll('img'), cap = box.querySelector('.ss-cap'), msg = box.querySelector('.ss-msg');
      for (var i = 0; i < 2; i++) imgs[i].style.objectFit = p.fit === 'contain' ? 'contain' : 'cover';
      function say(t) { msg.textContent = t || ''; msg.style.display = t ? '' : 'none'; }
      function url(n) { return PD.httpBase() + '/photos/' + encodeURIComponent(ctx.wid) + '/' + n + '?k=' + PD.photosKey; }
      function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
      function reorder() { order = []; for (var i = 0; i < list.count; i++) order.push(i); if (p.order !== 'name') shuffle(order); }
      function show(step) {
        if (dead || !list || !list.count) return;
        clearTimeout(timer);
        pos += step || 1;
        if (pos >= order.length) { reorder(); pos = 0; }
        if (pos < 0) pos = order.length - 1;
        var n = order[pos], next = imgs[1 - layer], cur = imgs[layer];
        var loaded = function () {
          if (dead) return;
          next.onload = next.onerror = null;
          next.className = 'ss-img'; void next.offsetWidth; // restart animations
          next.className = 'ss-img on' + (tr === 'zoom' ? ' kb' + (pos % 2) : '');
          cur.className = 'ss-img off';
          layer = 1 - layer;
          cap.textContent = p.caption ? (list.names[n] || '') : '';
          if (order.length > 1) new Image().src = url(order[(pos + 1) % order.length]); // preload the next one
          timer = setTimeout(function () { show(1); }, Math.max(2, Number(p.seconds) || 8) * 1000);
        };
        next.onload = loaded;
        next.onerror = function () { next.onload = next.onerror = null; timer = setTimeout(function () { show(1); }, 1000); };
        next.src = url(n);
      }
      function load() {
        clearTimeout(retry);
        if (!p.folder) return say('Choose a photo folder in the designer');
        if (!PD.photosKey || !PD.httpBase()) { say('Waiting for computer…'); retry = setTimeout(load, 3000); return; }
        fetch(PD.httpBase() + '/photos/' + encodeURIComponent(ctx.wid) + '/list?k=' + PD.photosKey, { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (dead) return;
            if (!d.count) { say(d.error ? 'Waiting for computer…' : 'No photos in that folder'); retry = setTimeout(load, d.error ? 3000 : 60000); return; }
            list = d; say(''); reorder(); pos = -1; show(1);
          })
          .catch(function () { if (!dead) { say('Waiting for computer…'); retry = setTimeout(load, 3000); } });
      }
      // Tap: right side = next photo, left side = previous photo.
      box.addEventListener('click', function (e) {
        var r = box.getBoundingClientRect();
        show(e.clientX - r.left < r.width / 3 ? -1 : 1);
      });
      load();
      return { update: function () {}, destroy: function () { dead = true; clearTimeout(timer); clearTimeout(retry); } };
    }
  };

  // Size hints so widgets can switch to compact layouts in small cards.
  PD.sizeClasses = function (el, w, h) {
    el.classList.toggle('short', h < 230);
    el.classList.toggle('tiny', h < 120 || w < 120);
    el.classList.toggle('wide', w > h * 1.4);
  };

  PD.categories = ['Time', 'Timers', 'System', 'Media', 'Weather', 'Productivity', 'Controls', 'AI', 'Info'];

  PD.defaultProps = function (type) {
    var def = W[type], out = {};
    if (!def) return out;
    def.props.forEach(function (pr) { out[pr.key] = Array.isArray(pr.def) ? pr.def.slice() : pr.def; });
    return out;
  };

  // Mount a widget into a container; returns the instance.
  PD.mountWidget = function (container, w, ctx) {
    var def = W[w.type];
    container.className = 'widget w-' + w.type;
    container.innerHTML = '';
    if (!def) { container.innerHTML = empty('Unknown widget: ' + w.type); return { update: function () {}, destroy: function () {} }; }
    var props = Object.assign(PD.defaultProps(w.type), w.props || {});
    var inner = document.createElement('div');
    inner.className = 'w-inner';
    container.appendChild(inner);
    var inst;
    try { inst = def.mount(inner, props, Object.assign({ wid: w.id }, ctx)); }
    catch (e) { inner.innerHTML = empty('Widget error: ' + e.message); inst = { update: function () {}, destroy: function () {} }; }
    var safe = {
      update: function (s) { try { inst.update(s); } catch (e) { if (window.console) console.warn(w.type, e); } },
      destroy: function () { try { inst.destroy && inst.destroy(); } catch (e) {} }
    };
    safe.update(ctx.store);
    return safe;
  };
})();
