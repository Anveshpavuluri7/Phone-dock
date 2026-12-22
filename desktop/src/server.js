'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const { config, state, HOME } = require('./store');
const hub = require('./hub');
const util = require('./util');
const adb = require('./adb');
const actions = require('./actions');
const rules = require('./rules');
const discovery = require('./discovery');
const stats = require('./providers/stats');
const media = require('./providers/media');
const weather = require('./providers/weather');
const calendar = require('./providers/calendar');
const ai = require('./providers/ai');
const browsers = require('./browsers');
const photos = require('./photos');

const VERSION = require('../package.json').version;
const INSTANCE_ID = crypto.randomBytes(4).toString('hex');
const PANEL_DIR = path.join(__dirname, '..', '..', 'shared', 'panel');
const DESIGNER_DIR = path.join(__dirname, '..', 'designer');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

// ---- pairing ---------------------------------------------------------------
let LOCAL_ONLY = false;
const wifiOn = () => config.data.server.wifi && !LOCAL_ONLY;
let pairing = newPairing();
function newPairing() {
  return { code: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), expires: Date.now() + 10 * 60000 };
}
setInterval(() => { if (Date.now() > pairing.expires) { pairing = newPairing(); broadcastAdmin(); } }, 15000);
const failed = new Map(); // ip -> [timestamps]
function pairAllowed(ip) {
  const now = Date.now();
  const list = (failed.get(ip) || []).filter((t) => now - t < 5 * 60000);
  failed.set(ip, list);
  return list.length < 5;
}

function lanUrls() {
  if (!wifiOn()) return [];
  return util.lanInterfaces().map((i) => `ws://${i.address}:${config.data.server.port}/ws`);
}

function publicActions() {
  return config.data.actions.map((a) => ({ id: a.id, name: a.name, icon: a.icon || '', color: a.color || '' }));
}

function adminSnapshot() {
  const c = config.data;
  return {
    version: VERSION, platform: process.platform, home: HOME,
    server: c.server, layout: c.layout, actions: c.actions, rules: c.rules, providers: c.providers,
    webhookSecret: c.secrets.webhook, pairing, lanUrls: lanUrls(),
    devices: hub.deviceSummary(), adb: adb.getStatus(), apk: adb.findApk(), browsers: browsers.list(),
    data: hub.data, state: state.data, rulesLog: rules.log
  };
}
function broadcastAdmin() {
  hub.broadcast({ t: 'admin', value: { pairing, devices: hub.deviceSummary(), adb: adb.getStatus(), rulesLog: rules.log, lanUrls: lanUrls() } }, (c) => c.role === 'designer');
}

// ---- HTTP helpers ------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, Object.assign({ 'Content-Type': isObj ? 'application/json' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers));
  res.end(isObj ? JSON.stringify(body) : body);
}

// Hash of the panel code; the phone app fetches newer code when this changes.
let panelHashCache = { key: '', hash: '' };
function panelHash() {
  const files = ['panel.css', 'widgets.js', 'panel.js'].map((f) => path.join(PANEL_DIR, f));
  const key = files.map((f) => { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch (_) { return '0'; } }).join('|');
  if (key !== panelHashCache.key) {
    const h = crypto.createHash('sha1');
    for (const f of files) { try { h.update(fs.readFileSync(f)); } catch (_) {} }
    panelHashCache = { key, hash: h.digest('hex').slice(0, 16) };
  }
  return panelHashCache.hash;
}

function serveStatic(res, root, rel, extraHeaders) {
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root)) return send(res, 403, 'forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'not found');
    res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }, extraHeaders || {}));
    res.end(buf);
  });
}

function isAdmin(req) {
  if (!util.isLoopback(req.socket.remoteAddress) || !util.isLocalHostHeader(req.headers.host)) return false;
  // Mutations need a custom header, which a cross-site page cannot send without CORS approval.
  if (req.method !== 'GET' && req.headers['x-phonedock'] !== '1') return false;
  return true;
}

function hasSecret(req, url) {
  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const given = req.headers['x-phonedock-secret'] || url.searchParams.get('secret') || auth;
  return util.safeEqual(given, config.data.secrets.webhook);
}

async function jsonBody(req) {
  return util.parseJsonLoose(await util.readBody(req));
}

// ---- routes ----------------------------------------------------------------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/api/health') return send(res, 200, { ok: true, name: config.data.server.name, version: VERSION, id: INSTANCE_ID });

  // Cable-free install: open http://<computer-ip>:47810/get in the phone's browser.
  if (p === '/download/phonedock.apk') {
    const apk = adb.findApk();
    if (!apk) return send(res, 404, 'APK not built yet');
    res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': 'attachment; filename="phonedock.apk"', 'Content-Length': fs.statSync(apk).size });
    return fs.createReadStream(apk).pipe(res);
  }
  if (p === '/get') {
    const has = !!adb.findApk();
    return send(res, 200, `<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Get Phone Dock</title>
<body style="font-family:sans-serif;background:#0b0d12;color:#e8ecf4;padding:24px;line-height:1.5;max-width:520px;margin:auto">
<h1>📱 Phone Dock</h1>${has ? `<p><a href="/download/phonedock.apk" style="display:block;background:#7c9cff;color:#0b0d12;padding:16px;border-radius:12px;text-align:center;font-weight:700;text-decoration:none;font-size:18px">Download the app</a></p>
<ol><li>Tap <b>Download</b>, then open the downloaded file.</li><li>If Android asks, allow your browser to <i>install unknown apps</i> (just for this install; you can turn it off again afterwards).</li>
<li>Open <b>Phone Dock</b>, pick <b>${util.lanInterfaces().map((i) => i.address).join(' / ')}</b> (or type it), and enter the 6-digit code shown in the designer on your computer.</li></ol>
<p style="color:#8b93a7">Installing only adds this one app. Nothing else on the phone is changed.</p>` : '<p>The app hasn\'t been built yet on this computer.</p>'}</body>`, { 'Content-Type': 'text/html; charset=utf-8' });
  }

  // Panel (renderer shared with the Android app) — open to all; auth happens on the socket.
  // Slideshow photos (key is only given to paired screens in the welcome message)
  if (p.startsWith('/photos/') && req.method === 'GET') return photos.handle(req, res, url, config.data.layout, send);

  if (p === '/panel' || p === '/panel/') return serveStatic(res, PANEL_DIR, 'index.html');
  // Panel files are public (no secrets) and readable cross-origin so the app can self-update its UI.
  if (p.startsWith('/panel/')) return serveStatic(res, PANEL_DIR, p.slice(7), { 'Access-Control-Allow-Origin': '*' });

  // Designer — only on this computer.
  if (p === '/' || p.startsWith('/designer/')) {
    if (!isAdmin(req)) return send(res, 302, '', { Location: '/panel/' });
    return serveStatic(res, DESIGNER_DIR, p === '/' ? 'index.html' : p.slice(10));
  }

  // ---- webhooks & local API (need the webhook secret) ----
  if (p.startsWith('/hook/') || p.startsWith('/api/v1/')) {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    if (!hasSecret(req, url)) return send(res, 401, { error: 'missing or wrong secret' });
    const body = await jsonBody(req);
    if (p === '/hook/claude') return send(res, 200, ai.handleClaudeHook(body));
    if (p === '/hook/ai') return send(res, 200, ai.handleGeneric(body));
    if (p.startsWith('/hook/push/')) { hub.setPush(decodeURIComponent(p.slice(11)), body); return send(res, 200, { ok: true }); }
    if (p === '/api/v1/notify') { const a = hub.alert(Object.assign({ source: 'api' }, body)); if (body.page) hub.goto(body.page); return send(res, 200, { ok: true, id: a.id }); }
    if (p.startsWith('/api/v1/goto/')) { hub.goto(decodeURIComponent(p.slice(13))); return send(res, 200, { ok: true }); }
    if (p === '/api/v1/vibrate') { hub.vibrate(body.pattern || 'short'); return send(res, 200, { ok: true }); }
    if (p.startsWith('/api/v1/action/')) { await actions.run(decodeURIComponent(p.slice(15)), 'api'); return send(res, 200, { ok: true }); }
    if (p.startsWith('/hook/')) {
      const name = decodeURIComponent(p.slice(6)).slice(0, 64);
      hub.emit('event', 'webhook', Object.assign({}, body, { name, payload: body }));
      return send(res, 200, { ok: true, event: 'webhook', name });
    }
    return send(res, 404, { error: 'unknown endpoint' });
  }

  // ---- designer admin API ----
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 403, { error: 'admin API is only available on this computer' });
    const route = req.method + ' ' + p.slice(11);
    const body = req.method === 'GET' ? {} : await jsonBody(req);
    switch (true) {
      case route === 'GET bootstrap': return send(res, 200, adminSnapshot());
      case route === 'GET browsers': return send(res, 200, browsers.list());
      case route === 'GET photos/info': return send(res, 200, photos.info(url.searchParams.get('folder'), url.searchParams.get('sub') === '1'));
      case route === 'POST photos/pick': return send(res, 200, { folder: await photos.pickFolder() });
      case route === 'PUT layout':
        if (!body || !Array.isArray(body.pages) || !body.pages.length) return send(res, 400, { error: 'layout needs pages' });
        config.data.layout = body; config.save();
        hub.broadcast({ t: 'layout', layout: body });
        return send(res, 200, { ok: true });
      case route === 'PUT actions':
        if (!Array.isArray(body)) return send(res, 400, { error: 'expected array' });
        config.data.actions = body; config.save();
        hub.broadcast({ t: 'actions', actions: publicActions() });
        return send(res, 200, { ok: true });
      case route === 'PUT rules':
        if (!Array.isArray(body)) return send(res, 400, { error: 'expected array' });
        config.data.rules = body; config.save();
        return send(res, 200, { ok: true });
      case route === 'PUT providers':
        config.data.providers = Object.assign(config.data.providers, body); config.save();
        weather.refresh(); calendar.refresh(); ai.refresh();
        return send(res, 200, { ok: true });
      case route === 'PUT server': {
        const s = config.data.server;
        const restart = (body.port && body.port !== s.port) || (body.wifi != null && body.wifi !== s.wifi);
        Object.assign(s, { name: body.name ?? s.name, wifi: body.wifi ?? s.wifi, discovery: body.discovery ?? s.discovery, adbPath: body.adbPath ?? s.adbPath, port: Number(body.port) || s.port });
        config.save();
        return send(res, 200, { ok: true, restartNeeded: !!restart });
      }
      case route === 'POST pairing': pairing = newPairing(); broadcastAdmin(); return send(res, 200, pairing);
      case route === 'POST secret':
        config.data.secrets.webhook = crypto.randomBytes(18).toString('base64url'); config.save();
        return send(res, 200, { webhookSecret: config.data.secrets.webhook });
      case route === 'POST adb/refresh': adb.resetReverse(); await adb.poll(); return send(res, 200, adb.getStatus());
      case route === 'POST adb/install': {
        const apk = body.apk || adb.findApk();
        if (!apk) return send(res, 400, { error: 'No APK found. Build the Android app first (see README), or enter the APK path.' });
        try { const out = await adb.installApk(apk, body.serial); await adb.launchApp(body.serial).catch(() => {}); return send(res, 200, { ok: true, out }); }
        catch (e) { return send(res, 500, { error: (e.stderr || e.message).trim() }); }
      }
      case route === 'POST adb/launch':
        try { await adb.launchApp(body.serial); return send(res, 200, { ok: true }); } catch (e) { return send(res, 500, { error: (e.stderr || e.message).trim() }); }
      case route.startsWith('DELETE devices/'): {
        const did = decodeURIComponent(p.slice(19));
        delete config.data.devices[did]; config.save();
        for (const c of hub.clients) if (c.deviceId === did && c.role === 'phone') c.ws.close(4001, 'unpaired');
        hub.devicesChanged();
        return send(res, 200, { ok: true });
      }
      case route === 'POST alert': hub.alert(Object.assign({ title: 'Test alert', body: 'Hello from your computer', vibrate: 'short', source: 'designer' }, body)); return send(res, 200, { ok: true });
      case route === 'POST alerts/clear': hub.clearAlerts(); return send(res, 200, { ok: true });
      case route === 'POST goto': hub.goto(body.page, body.device || null); return send(res, 200, { ok: true });
      case route === 'POST vibrate': hub.vibrate(body.pattern || 'short', body.device || null); return send(res, 200, { ok: true });
      case route.startsWith('POST action/'):
        try { await actions.run(decodeURIComponent(p.slice(18)), 'designer'); return send(res, 200, { ok: true }); } catch (e) { return send(res, 500, { error: e.message }); }
      case route.startsWith('POST rules/test/'):
        try { await rules.test(decodeURIComponent(p.slice(22))); return send(res, 200, { ok: true }); } catch (e) { return send(res, 500, { error: e.message }); }
      case route === 'GET geocode':
        try { return send(res, 200, await weather.geocode(url.searchParams.get('q') || '')); } catch (e) { return send(res, 502, { error: e.message }); }
      default: return send(res, 404, { error: 'unknown admin route' });
    }
  }

  send(res, 404, 'not found');
}

// ---- WebSocket ---------------------------------------------------------------
function welcome(client) {
  hub.send(client, {
    t: 'welcome', role: client.role, deviceId: client.deviceId, token: client.token || undefined,
    server: { name: config.data.server.name, version: VERSION, id: INSTANCE_ID, panel: panelHash(), photos: photos.KEY },
    layout: config.data.layout, actions: publicActions(), state: state.data, data: Object.assign({}, hub.data, { clock: hostClock() }),
    wifi: client.transport === 'usb' && wifiOn() ? { urls: lanUrls(), token: client.token } : undefined
  });
}

// The phone shows the computer's time & time zone, so its own settings don't matter.
function hostClock() {
  return { now: Date.now(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '' };
}
setInterval(() => hub.setData('clock', hostClock()), 60000);

function originOk(req) {
  const o = req.headers.origin;
  if (!o || o === 'null' || o.startsWith('file://')) return true;
  try {
    const u = new URL(o);
    return u.port === String(config.data.server.port) && (util.isLocalHostHeader(u.host) || util.lanInterfaces().some((i) => i.address === u.hostname));
  } catch (_) { return false; }
}

function registerDevice(client, name, screen) {
  const tok = util.token();
  config.data.devices[client.deviceId] = { name: name || 'Phone', token: tok, created: Date.now(), lastSeen: Date.now(), screen: screen || null };
  config.save();
  client.token = tok;
}

function onMessage(client, msg) {
  if (!client.authed) {
    if (msg.t === 'hello') return onHello(client, msg);
    if (msg.t === 'pair') return onPair(client, msg);
    return;
  }
  switch (msg.t) {
    case 'ping': return hub.send(client, { t: 'pong', ts: Date.now() });
    case 'action':
      actions.run(String(msg.id), client.name).catch((e) => hub.send(client, { t: 'toast', text: e.message, level: 'error' }));
      return;
    case 'link': {
      // Link widgets: the URL comes from the layout saved on this computer, never from the phone.
      const link = findLink(String(msg.wid), Number(msg.i) || 0);
      if (!link) return hub.send(client, { t: 'toast', text: 'Link not found', level: 'error' });
      actions.openLink(link).catch((e) => hub.send(client, { t: 'toast', text: e.message, level: 'error' }));
      return;
    }
    case 'media': return media.control(String(msg.cmd));
    case 'note': return hub.setNote(String(msg.wid), msg.text || '');
    case 'checklist': return hub.setChecklist(String(msg.wid), msg.items);
    case 'timer': return hub.timerOp(String(msg.wid), String(msg.op), msg.opts || {});
    case 'alerts_clear': return hub.clearAlerts();
    case 'ack': return hub.emit('event', 'alert.ack', { alertId: msg.alertId, device: client.name });
    case 'page': client.page = String(msg.page); return hub.devicesChanged();
    case 'screen': client.screen = msg.screen; return hub.devicesChanged();
  }
}

// "Label | URL | icon" lines used by the Links widget.
function parseLinks(text) {
  return String(text || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[1]).map((p) => ({ label: p[0], url: p[1], icon: p[2] || '' }));
}
function findLink(wid, i) {
  for (const pg of config.data.layout.pages) {
    const w = pg.widgets.find((x) => x.id === wid);
    if (!w) continue;
    const p = w.props || {};
    if (w.type === 'link') return { url: p.url, browser: p.browser, profile: p.profile };
    if (w.type === 'links') { const it = parseLinks(p.items)[i]; return it ? { url: it.url, browser: p.browser, profile: p.profile } : null; }
  }
  return null;
}

function onHello(client, msg) {
  client.role = msg.role === 'designer' ? 'designer' : 'phone';
  client.deviceId = String(msg.deviceId || '').slice(0, 64) || util.id('dev_');
  client.name = String(msg.name || (client.role === 'designer' ? 'Designer' : 'Phone')).slice(0, 60);
  client.screen = msg.screen || null;
  client.transport = client.loopback ? 'usb' : 'wifi';

  if (client.role === 'designer') {
    if (!client.loopback || !util.isLocalHostHeader(client.host)) return client.ws.close(4003, 'designer is local only');
    client.authed = true;
    return welcome(client);
  }

  const known = config.data.devices[client.deviceId];
  if (known && msg.token && util.safeEqual(msg.token, known.token)) {
    client.authed = true; client.token = known.token;
    known.lastSeen = Date.now(); known.name = client.name; if (client.screen) known.screen = client.screen; config.save();
  } else if (client.loopback && client.trustedLocal) {
    // Arrived through the USB cable (adb reverse) from our app, or from this computer's own browser.
    registerDevice(client, client.name, client.screen);
    client.authed = true;
  } else {
    return hub.send(client, { t: 'auth_required', name: config.data.server.name });
  }
  welcome(client);
  hub.devicesChanged();
  hub.emit('event', 'device.connected', { device: client.name, transport: client.transport });
}

function onPair(client, msg) {
  if (!pairAllowed(client.ip)) return hub.send(client, { t: 'pair_result', ok: false, error: 'Too many attempts. Wait 5 minutes.' });
  if (Date.now() > pairing.expires || !util.safeEqual(String(msg.code || '').trim(), pairing.code)) {
    failed.get(client.ip).push(Date.now());
    return hub.send(client, { t: 'pair_result', ok: false, error: 'Wrong or expired code' });
  }
  client.role = 'phone';
  client.deviceId = String(msg.deviceId || '').slice(0, 64) || util.id('dev_');
  client.name = String(msg.name || 'Phone').slice(0, 60);
  client.screen = msg.screen || null;
  client.transport = 'wifi';
  registerDevice(client, client.name, client.screen);
  client.authed = true;
  pairing = newPairing(); // one-time use
  hub.send(client, { t: 'pair_result', ok: true });
  welcome(client);
  hub.devicesChanged();
  broadcastAdmin();
  hub.emit('event', 'device.connected', { device: client.name, transport: 'wifi' });
}

// ---- start -------------------------------------------------------------------
function start({ port, localOnly } = {}) {
  if (port) config.data.server.port = port;
  LOCAL_ONLY = !!localOnly;
  const PORT = config.data.server.port;
  const HOST = wifiOn() ? '0.0.0.0' : '127.0.0.1';

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('[http]', e);
      if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws' || !originOk(req)) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    const ip = req.socket.remoteAddress;
    const loopback = util.isLoopback(ip);
    const ua = req.headers['user-agent'] || '';
    const origin = req.headers.origin || '';
    const sameOrigin = origin && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
    const client = {
      ws, ip, loopback, host: req.headers.host, authed: false, alive: true,
      // USB auto-trust: our Android app (identified by its WebView user agent) over the
      // adb-reversed loopback port, or a panel tab served by this companion itself.
      trustedLocal: loopback && (/PhoneDockApp\//.test(ua) || sameOrigin)
    };
    hub.clients.add(client);
    ws.on('pong', () => { client.alive = true; });
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      try { onMessage(client, msg); } catch (e) { console.warn('[ws]', e.message); }
    });
    ws.on('close', () => {
      hub.clients.delete(client);
      if (client.authed && client.role === 'phone') {
        hub.devicesChanged();
        hub.emit('event', 'device.disconnected', { device: client.name });
      }
    });
    // Unauthenticated sockets get 60s to say hello / pair.
    setTimeout(() => { if (!client.authed && ws.readyState === 1) ws.close(4000, 'auth timeout'); }, 60000);
  });

  setInterval(() => {
    for (const c of hub.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch (_) {}
    }
  }, 20000);

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\nPort ${PORT} is already in use. Is Phone Dock already running? Try: phonedock --port ${PORT + 2}\n`);
      process.exit(1);
    }
    throw e;
  });

  return new Promise((resolve) => {
    server.listen(PORT, HOST, () => {
      stats.start(); media.start(); weather.start(); calendar.start(); ai.start();
      rules.start(actions);
      adb.onChange(() => broadcastAdmin());
      adb.start();
      if (wifiOn()) discovery.start(INSTANCE_ID);
      resolve({ server, port: PORT, host: HOST, pairing: () => pairing, lanUrls });
    });
  });
}

module.exports = { start, VERSION };
