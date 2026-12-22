/* Phone Dock panel runtime — connection, pages, alerts, setup screen.
 * Runs inside the Android app (file:///android_asset/panel/) or any browser
 * (http://<computer>:47810/panel/). Plain ES2015 for old WebViews.
 */
(function () {
  'use strict';
  var PD = window.PD;
  var esc = PD.util.esc;
  var NATIVE = window.PhoneDockNative || null;
  var PORT = 47810;
  var USB_URL = 'ws://127.0.0.1:' + PORT + '/ws';
  var VIBES = { short: [80], long: [400, 150, 400], attention: [200, 100, 200, 100, 600], double: [60, 80, 60] };

  // ---------- persisted config & cache ----------
  function load(key, def) { try { var v = localStorage.getItem('pd.' + key); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function save(key, v) { try { localStorage.setItem('pd.' + key, JSON.stringify(v)); } catch (e) {} }

  var cfg = load('cfg', null) || {};
  if (!cfg.deviceId) { cfg.deviceId = 'dev_' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  if (!cfg.name) cfg.name = (NATIVE && NATIVE.deviceName && NATIVE.deviceName()) || 'Phone';
  cfg.wifiUrls = cfg.wifiUrls || [];
  cfg.manualUrls = cfg.manualUrls || [];
  save('cfg', cfg);
  if (cfg.hostTz) PD.hostTz = cfg.hostTz; // use the computer's time zone even before connecting

  var store = {
    layout: load('layout', null),
    actions: load('actions', []),
    state: load('state', { notes: {}, checklists: {}, timers: {}, alerts: [], push: {} }),
    data: load('data', {})
  };
  var pageIdx = 0;
  var instances = [];
  var ws = null, wsUrl = null, connected = false, authed = false;
  var serverName = '';
  var isHttp = /^https?:/.test(location.protocol);

  var $ = function (id) { return document.getElementById(id); };

  // ---------- connection ----------
  function candidates() {
    if (isHttp) return [(location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'];
    var list = [USB_URL].concat(cfg.manualUrls, cfg.wifiUrls);
    discovered().forEach(function (d) { list.push('ws://' + d.ip + ':' + d.port + '/ws'); });
    return list.filter(function (u, i) { return u && list.indexOf(u) === i; });
  }

  function discovered() {
    if (!NATIVE || !NATIVE.getDiscovered) return [];
    try { return JSON.parse(NATIVE.getDiscovered()) || []; } catch (e) { return []; }
  }

  var attempt = 0, retryTimer = null;
  function connectLoop() {
    clearTimeout(retryTimer);
    if (ws) return;
    var list = candidates();
    var url = list[attempt % list.length];
    attempt++;
    tryConnect(url, function (ok) {
      if (!ok) retryTimer = setTimeout(connectLoop, attempt % list.length === 0 ? 2500 : 150);
    });
  }

  function tryConnect(url, cb) {
    var sock, done = false;
    try { sock = new WebSocket(url); } catch (e) { return cb(false); }
    var to = setTimeout(function () { if (!done) { done = true; try { sock.close(); } catch (e) {} cb(false); } }, url === USB_URL ? 1500 : 3000);
    sock.onopen = function () {
      if (done) return;
      done = true; clearTimeout(to);
      ws = sock; wsUrl = url; connected = true; attempt = 0;
      sock.send(JSON.stringify({ t: 'hello', role: 'phone', deviceId: cfg.deviceId, token: cfg.token, name: cfg.name, screen: screenInfo() }));
      setStatus();
      cb(true);
    };
    sock.onerror = function () { if (!done) { done = true; clearTimeout(to); cb(false); } };
    sock.onclose = function (ev) {
      if (!done) { done = true; clearTimeout(to); cb(false); return; }
      if (ws === sock) {
        ws = null; connected = false; authed = false; setStatus();
        if (ev.code === 4001) { cfg.token = null; save('cfg', cfg); toast('This phone was removed from the computer'); }
        retryTimer = setTimeout(connectLoop, 1500);
      }
    };
    sock.onmessage = function (ev) {
      var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      onMessage(msg);
    };
  }

  function send(msg) {
    if (ws && ws.readyState === 1 && authed) { ws.send(JSON.stringify(msg)); return true; }
    toast('Not connected');
    return false;
  }

  var hb = setInterval(function () { if (ws && ws.readyState === 1) ws.send('{"t":"ping"}'); }, 15000);

  function onMessage(m) {
    switch (m.t) {
      case 'welcome':
        authed = true;
        serverName = m.server && m.server.name;
        PD.photosKey = (m.server && m.server.photos) || '';
        if (m.token) cfg.token = m.token;
        if (m.wifi && m.wifi.urls) { cfg.wifiUrls = m.wifi.urls; if (m.wifi.token) cfg.token = m.wifi.token; }
        if (wsUrl !== USB_URL && cfg.manualUrls.indexOf(wsUrl) < 0 && cfg.wifiUrls.indexOf(wsUrl) < 0 && !isHttp) cfg.wifiUrls.unshift(wsUrl);
        save('cfg', cfg);
        store.actions = m.actions || []; save('actions', store.actions);
        store.state = m.state || store.state; save('state', store.state);
        store.data = m.data || {};
        PD.setHostClock(store.data.clock);
        if (PD.hostTz && cfg.hostTz !== PD.hostTz) { cfg.hostTz = PD.hostTz; save('cfg', cfg); }
        hideSetup();
        maybeUpdateCode(m.server && m.server.panel);
        applyLayout(m.layout);
        setStatus();
        break;
      case 'auth_required':
        serverName = m.name || 'computer';
        showSetup('pair');
        break;
      case 'pair_result':
        if (!m.ok) { var e = $('pairErr'); if (e) e.textContent = m.error || 'Pairing failed'; }
        break;
      case 'layout': applyLayout(m.layout); break;
      case 'actions': store.actions = m.actions; save('actions', store.actions); updateAll(); break;
      case 'data':
        store.data[m.key] = m.value;
        if (m.key === 'clock') PD.setHostClock(m.value);
        updateAll();
        break;
      case 'state':
        for (var k in m.value) store.state[k] = m.value[k];
        save('state', store.state);
        updateAll();
        break;
      case 'goto': gotoPage(m.page); break;
      case 'alert': showAlert(m.alert); break;
      case 'vibrate': vibrate(m.pattern); break;
      case 'toast': toast(m.text); break;
    }
  }

  // cache live data occasionally so a cold start shows something sensible
  setInterval(function () { save('data', { weather: store.data.weather, calendar: store.data.calendar, host: store.data.host }); }, 60000);

  // Web address of the connected computer (for photos etc.)
  PD.httpBase = function () { return wsUrl && authed ? wsUrl.replace(/^ws/, 'http').replace(/\/ws$/, '') : ''; };

  // ---------- UI self-update (Android app) ----------
  // The computer sends a hash of its panel code. If ours differs, download the
  // newer code, keep it in localStorage, and reload. index.html runs it next time.
  var updating = false;
  function maybeUpdateCode(hash) {
    if (isHttp || !hash || hash === window.PD_CODE_HASH || updating || !wsUrl) return;
    if (load('codeFail', '') === hash) return; // this version failed before; keep what we have
    updating = true;
    var base = wsUrl.replace(/^ws/, 'http').replace(/\/ws$/, '') + '/panel/';
    var get = function (f) { return fetch(base + f + '?h=' + hash, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(f); return r.text(); }); };
    Promise.all([get('panel.css'), get('widgets.js'), get('panel.js')]).then(function (t) {
      new Function(t[1]); new Function(t[2]); // syntax check before switching
      save('code', { hash: hash, css: t[0], widgets: t[1], panel: t[2] });
      toast('Updating panel…');
      setTimeout(function () { location.reload(); }, 600);
    }).catch(function () { save('codeFail', hash); updating = false; });
  }

  // ---------- layout & pages ----------
  function applyLayout(layout) {
    if (!layout || !layout.pages || !layout.pages.length) return;
    var curId = store.layout && store.layout.pages[pageIdx] ? store.layout.pages[pageIdx].id : null;
    store.layout = layout;
    save('layout', layout);
    applyTheme(layout.theme || {});
    if (NATIVE && NATIVE.setOrientation) { try { NATIVE.setOrientation(layout.orientation || 'landscape'); } catch (e) {} }
    var idx = curId ? indexOfPage(curId) : 0;
    pageIdx = idx >= 0 ? idx : 0;
    renderPage();
  }

  function applyTheme(t) {
    var r = document.documentElement.style;
    var map = { bg: '--bg', card: '--card', text: '--text', muted: '--muted', accent: '--accent' };
    for (var k in map) if (t[k]) r.setProperty(map[k], t[k]);
    r.setProperty('--radius', (t.radius != null ? t.radius : 14) + 'px');
    document.body.className = 'font-' + (t.font || 'system');
  }

  function indexOfPage(id) {
    var pages = store.layout.pages;
    for (var i = 0; i < pages.length; i++) if (pages[i].id === id || pages[i].name.toLowerCase() === String(id).toLowerCase()) return i;
    return -1;
  }

  function gotoPage(id) {
    if (!store.layout) return;
    var i = typeof id === 'number' ? id : indexOfPage(id);
    if (i < 0 || i >= store.layout.pages.length || i === pageIdx) return;
    pageIdx = i;
    renderPage();
  }
  function currentPage() { return store.layout && store.layout.pages[pageIdx] ? store.layout.pages[pageIdx].id : ''; }

  function renderPage() {
    instances.forEach(function (i) { i.destroy(); });
    instances = [];
    var root = $('pages');
    root.innerHTML = '';
    var L = store.layout;
    if (!L) return;
    var page = L.pages[pageIdx];
    var g = L.grid || { cols: 12, rows: 6, gap: 8 };
    root.style.gridTemplateColumns = 'repeat(' + g.cols + ', 1fr)';
    root.style.gridTemplateRows = 'repeat(' + g.rows + ', 1fr)';
    root.style.gap = (g.gap != null ? g.gap : 8) + 'px';
    root.style.padding = (g.gap != null ? g.gap : 8) + 'px';
    var ctx = { store: store, send: send, gotoPage: gotoPage, currentPage: currentPage, preview: false };
    page.widgets.forEach(function (w) {
      var el = document.createElement('div');
      el.style.gridColumn = (w.x + 1) + ' / span ' + w.w;
      el.style.gridRow = (w.y + 1) + ' / span ' + w.h;
      root.appendChild(el);
      instances.push(PD.mountWidget(el, w, ctx));
    });
    sizeVars();
    renderDots();
    if (authed) send({ t: 'page', page: page.id });
  }

  function sizeVars() {
    var els = $('pages').children;
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      els[i].style.setProperty('--wh', r.height + 'px');
      els[i].style.setProperty('--ww', r.width + 'px');
      els[i].style.setProperty('--wu', Math.min(r.width, r.height) + 'px');
      PD.sizeClasses(els[i], r.width, r.height);
    }
  }

  function renderDots() {
    var pages = store.layout.pages;
    $('dots').innerHTML = pages.length > 1 ? pages.map(function (p, i) { return '<i class="' + (i === pageIdx ? 'on' : '') + '"></i>'; }).join('') : '';
  }

  function updateAll() { instances.forEach(function (i) { i.update(store); }); }

  // swipe between pages
  (function () {
    var sx = 0, sy = 0, st = 0, ok = false;
    document.addEventListener('touchstart', function (e) {
      var t = e.target;
      ok = !(t.closest && t.closest('textarea, input, .no-swipe'));
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now();
    }, { passive: true });
    document.addEventListener('touchend', function (e) {
      if (!ok || !store.layout) return;
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - st < 700) {
        var n = store.layout.pages.length;
        gotoPage((pageIdx + (dx < 0 ? 1 : -1) + n) % n);
      }
    }, { passive: true });
  })();

  // ---------- alerts ----------
  function vibrate(p) {
    var pattern = Array.isArray(p) ? p : (VIBES[p] || VIBES.short);
    if (NATIVE && NATIVE.vibrate) { try { NATIVE.vibrate(JSON.stringify(pattern)); return; } catch (e) {} }
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  function showAlert(a) {
    if (a.vibrate) vibrate(a.vibrate);
    if (NATIVE && NATIVE.wake) { try { NATIVE.wake(); } catch (e) {} }
    var box = $('alerts');
    var el = document.createElement('div');
    el.className = 'alert lv-' + (a.level || 'info');
    el.innerHTML = '<div class="alert-title">' + esc(a.title) + '</div>' + (a.body ? '<div class="alert-body">' + esc(a.body) + '</div>' : '') + '<div class="alert-hint">tap to dismiss</div>';
    el.addEventListener('click', function () { dismiss(); send({ t: 'ack', alertId: a.id }); });
    function dismiss() { el.classList.add('out'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 250); }
    box.insertBefore(el, box.firstChild);
    while (box.children.length > 3) box.removeChild(box.lastChild);
    if (a.ttl) setTimeout(dismiss, a.ttl * 1000);
  }

  var toastTimer = null;
  function toast(text) {
    var t = $('toast');
    t.textContent = text; t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, 2500);
  }

  // ---------- status & menu ----------
  function setStatus() {
    var s = $('status');
    s.className = connected && authed ? (wsUrl === USB_URL ? 'usb' : 'wifi') : 'off';
    s.title = connected && authed ? 'Connected to ' + serverName + (wsUrl === USB_URL ? ' (USB)' : ' (Wi-Fi)') : 'Disconnected';
  }

  $('status').addEventListener('click', openMenu);
  function openMenu() {
    var m = $('menu');
    var link = connected && authed ? (wsUrl === USB_URL ? 'USB' : 'Wi-Fi') : 'not connected';
    m.innerHTML = '<div class="menu-card"><div class="menu-head"><b>Phone Dock</b><span class="muted">' + esc(serverName || '') + ' · ' + link + '</span></div>' +
      '<button data-m="reconnect">↻ Reconnect</button>' +
      '<button data-m="setup">📡 Connect / pair a computer</button>' +
      (NATIVE && NATIVE.setOrientation ? '<button data-m="rotate">⟳ Rotate screen</button>' : '') +
      (NATIVE && NATIVE.pin ? '<button data-m="pin">📌 Pin app (screen pinning)</button>' : '') +
      (NATIVE && NATIVE.setBrightness ? '<div class="menu-row">🔆 <input type="range" min="1" max="100" value="' + (load('bright', 60)) + '" id="bright"></div>' : '') +
      (!isHttp ? '<button data-m="resetui">↺ Use the app’s built-in panel</button>' : '') +
      '<button data-m="forget" class="danger">Forget saved computers</button>' +
      '<button data-m="close">Close</button></div>';
    m.className = 'show';
    var br = $('bright');
    if (br) br.addEventListener('input', function () { save('bright', +br.value); NATIVE.setBrightness(br.value / 100); });
  }
  $('menu').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-m]');
    if (e.target.id === 'menu') { $('menu').className = ''; return; }
    if (!b) return;
    var k = b.getAttribute('data-m');
    $('menu').className = '';
    if (k === 'reconnect') { if (ws) ws.close(); else connectLoop(); }
    if (k === 'setup') showSetup('choose');
    if (k === 'rotate') { var o = load('orient', null) === 'portrait' ? 'landscape' : 'portrait'; save('orient', o); NATIVE.setOrientation(o); setTimeout(function () { sizeVars(); }, 600); }
    if (k === 'pin') NATIVE.pin();
    if (k === 'resetui') { try { localStorage.removeItem('pd.code'); localStorage.removeItem('pd.codeFail'); } catch (e) {} location.reload(); }
    if (k === 'forget') { cfg.wifiUrls = []; cfg.manualUrls = []; cfg.token = null; save('cfg', cfg); if (ws) ws.close(); toast('Forgotten'); }
  });

  // ---------- setup / pairing screen ----------
  var setupTimer = null;
  function showSetup(mode) {
    var s = $('setup');
    s.className = 'show';
    var pairing = mode === 'pair';
    var found = discovered();
    s.innerHTML = '<div class="setup-card">' +
      '<h1>📱 Phone Dock</h1>' +
      (pairing
        ? '<p>Enter the 6-digit code shown in the Phone Dock designer on <b>' + esc(serverName) + '</b>.</p>' +
          '<form id="pairForm"><input id="pairCode" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="off"><button>Pair</button></form><div id="pairErr" class="err"></div>'
        : '<p class="muted">Waiting for your computer…</p>') +
      '<div class="setup-sec"><b>USB (easiest)</b><ol><li>Install & start the Phone Dock companion on your computer.</li><li>Turn on <i>USB debugging</i> on this phone and plug it in.</li><li>Allow the debugging prompt. It connects automatically.</li></ol></div>' +
      '<div class="setup-sec"><b>Wi-Fi</b><div id="foundBox">' + foundHtml(found) + '</div>' +
      '<form id="manualForm"><input id="manualIp" placeholder="Computer IP, e.g. 192.168.1.20" autocomplete="off"><button>Connect</button></form></div>' +
      (store.layout ? '<button id="setupClose" class="link">Back to panel</button>' : '') +
      '</div>';
    var pf = $('pairForm');
    if (pf) {
      pf.addEventListener('submit', function (e) {
        e.preventDefault();
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'pair', code: $('pairCode').value, deviceId: cfg.deviceId, name: cfg.name, screen: screenInfo() }));
      });
      setTimeout(function () { var i = $('pairCode'); if (i) i.focus(); }, 300);
    }
    $('manualForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('manualIp').value.trim();
      if (!v) return;
      var url = /^wss?:\/\//.test(v) ? v : 'ws://' + v + (v.indexOf(':') < 0 ? ':' + PORT : '') + '/ws';
      cfg.manualUrls = [url].concat(cfg.manualUrls.filter(function (u) { return u !== url; })).slice(0, 5);
      save('cfg', cfg);
      switchTo(url);
    });
    on($('setup'), 'click', function (e) {
      var b = e.target.closest && e.target.closest('[data-url]');
      if (b) switchTo(b.getAttribute('data-url'));
      if (e.target.id === 'setupClose') hideSetup();
    });
    clearTimeout(setupTimer);
    (function refresh() {
      setupTimer = setTimeout(function () {
        var box = $('foundBox');
        if (!box || $('setup').className !== 'show') return;
        box.innerHTML = foundHtml(discovered());
        refresh();
      }, 3000);
    })();
  }
  function foundHtml(found) {
    return found.length
      ? '<div class="found">' + found.map(function (d) { return '<button data-url="ws://' + esc(d.ip) + ':' + d.port + '/ws">🖥️ ' + esc(d.name) + ' <small>' + esc(d.ip) + '</small></button>'; }).join('') + '</div>'
      : '<p class="muted small">' + (NATIVE ? 'Looking for computers on this Wi-Fi…' : 'Enter your computer’s IP address below.') + '</p>';
  }
  function on(el, ev, fn) { el['on' + ev] = fn; }
  function switchTo(url) {
    if (ws) { var old = ws; ws = null; try { old.close(); } catch (e) {} }
    connected = authed = false;
    clearTimeout(retryTimer);
    tryConnect(url, function (ok) { if (!ok) { toast('Could not reach ' + url.replace(/^ws:\/\/|\/ws$/g, '')); retryTimer = setTimeout(connectLoop, 1500); } });
  }
  function hideSetup() { $('setup').className = ''; clearTimeout(setupTimer); }

  function screenInfo() {
    return { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 };
  }

  // ---------- misc ----------
  window.addEventListener('resize', function () {
    clearTimeout(window.__rs);
    window.__rs = setTimeout(function () { sizeVars(); if (authed) send({ t: 'screen', screen: screenInfo() }); }, 250);
  });

  // Gentle pixel shift against burn-in on old OLED screens.
  var shift = 0;
  setInterval(function () {
    shift = (shift + 1) % 4;
    var o = [[0, 0], [1, 0], [1, 1], [0, 1]][shift];
    $('pages').style.transform = 'translate(' + o[0] + 'px,' + o[1] + 'px)';
  }, 120000);

  // Keep screen awake when running in a plain browser.
  if (!NATIVE && navigator.wakeLock) {
    var lock = function () { navigator.wakeLock.request('screen').catch(function () {}); };
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') lock(); });
    lock();
  }

  // Native layer can call this (e.g. network changed).
  window.PhoneDock = { menu: function () { openMenu(); }, reconnect: function () { if (ws) ws.close(); else connectLoop(); }, store: store };

  // ---------- boot ----------
  if (store.layout) applyLayout(store.layout);
  else showSetup('choose');
  setStatus();
  connectLoop();
})();
