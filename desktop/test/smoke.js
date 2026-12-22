'use strict';
// End-to-end smoke test against a running companion.
// Usage: node test/smoke.js [port]   (start the companion first)
const WebSocket = require('ws');
const PORT = Number(process.argv[2] || 47810);
const BASE = `http://localhost:${PORT}`;
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };

async function j(method, path, body, headers = {}) {
  const r = await fetch(BASE + path, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch (_) {}
  return { status: r.status, data };
}

function phone(opts = {}) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`, { headers: { Origin: opts.origin || BASE, 'User-Agent': opts.ua || 'test' } });
  const msgs = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    const w = waiters.find((x) => x.pred(m));
    if (w) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); } else msgs.push(m);
  });
  const wait = (pred, ms = 4000) => new Promise((resolve, reject) => {
    const found = msgs.find(pred);
    if (found) { msgs.splice(msgs.indexOf(found), 1); return resolve(found); }
    const w = { pred, resolve };
    waiters.push(w);
    setTimeout(() => { if (waiters.includes(w)) { waiters.splice(waiters.indexOf(w), 1); reject(new Error('timeout')); } }, ms);
  });
  return new Promise((res, rej) => { ws.on('open', () => res({ ws, wait, send: (m) => ws.send(JSON.stringify(m)) })); ws.on('error', rej); });
}

(async () => {
  console.log('Phone Dock smoke test on ' + BASE);
  const h = await j('GET', '/api/health');
  ok(h.status === 200 && h.data.ok, 'health endpoint');

  const boot = await j('GET', '/api/admin/bootstrap');
  ok(boot.status === 200 && boot.data.layout.pages.length >= 1, 'designer bootstrap returns layout');
  const secret = boot.data.webhookSecret;

  const noHdr = await j('PUT', '/api/admin/layout', boot.data.layout);
  ok(noHdr.status === 403, 'admin mutation without X-PhoneDock header is refused');
  const rebinding = await new Promise((res) => require('http').get({ host: 'localhost', port: PORT, path: '/api/admin/bootstrap', headers: { Host: 'evil.example' } }, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0)));
  ok(rebinding === 403, 'admin API refuses foreign Host header (DNS rebinding guard)');

  // phone connects (same-origin = trusted local, like USB)
  const p = await phone();
  p.send({ t: 'hello', role: 'phone', deviceId: 'dev_smoke', name: 'Smoke phone', screen: { w: 800, h: 370, dpr: 2 } });
  const welcome = await p.wait((m) => m.t === 'welcome');
  ok(!!welcome.token && welcome.layout && welcome.actions, 'phone gets welcome with token, layout, actions');

  // untrusted origin must not get auto-trust
  const evil = await phone({ origin: 'https://evil.example' }).catch(() => null);
  ok(evil === null, 'websocket from a foreign web origin is rejected');

  // no-origin, non-app UA on loopback: must pair
  const stranger = await phone({ origin: 'null', ua: 'Mozilla/5.0 desktop' });
  stranger.send({ t: 'hello', role: 'phone', deviceId: 'dev_stranger', name: 'x' });
  ok((await stranger.wait((m) => m.t === 'auth_required' || m.t === 'welcome')).t === 'auth_required', 'unknown client without app UA must pair');
  stranger.send({ t: 'pair', code: '000000', deviceId: 'dev_stranger' });
  const bad = await stranger.wait((m) => m.t === 'pair_result');
  ok(boot.data.pairing.code === '000000' ? true : bad.ok === false, 'wrong pairing code rejected');
  stranger.send({ t: 'pair', code: boot.data.pairing.code, deviceId: 'dev_stranger', name: 'Paired' });
  const good = await stranger.wait((m) => m.t === 'pair_result');
  ok(good.ok === true, 'correct pairing code accepted');
  stranger.ws.close();

  // reconnect with token
  const p2 = await phone({ origin: 'null', ua: 'Mozilla/5.0 desktop' });
  p2.send({ t: 'hello', role: 'phone', deviceId: 'dev_smoke', token: welcome.token, name: 'Smoke phone' });
  ok((await p2.wait((m) => m.t === 'welcome' || m.t === 'auth_required')).t === 'welcome', 'token login works without trust');
  p2.ws.close();

  // shared state
  p.send({ t: 'note', wid: 'w_notes', text: 'hello from smoke' });
  const st = await p.wait((m) => m.t === 'state' && m.value.notes);
  ok(st.value.notes.w_notes === 'hello from smoke', 'notes sync');
  p.send({ t: 'checklist', wid: 'w_check', items: [{ id: 'a', text: 'Buy milk', done: false }] });
  ok((await p.wait((m) => m.t === 'state' && m.value.checklists)).value.checklists.w_check[0].text === 'Buy milk', 'checklist sync');
  p.send({ t: 'timer', wid: 'w_t', op: 'set', opts: { seconds: 1, label: 'Smoke timer' } });
  await p.wait((m) => m.t === 'state' && m.value.timers);
  p.send({ t: 'timer', wid: 'w_t', op: 'start' });
  const timerAlert = await p.wait((m) => m.t === 'alert' && /Smoke timer/.test(m.alert.title), 4000).catch(() => null);
  ok(!!timerAlert, 'timer finishes and fires rule alert');

  // webhooks
  const noSecret = await j('POST', '/api/v1/notify', { title: 'x' });
  ok(noSecret.status === 401, 'webhook without secret is refused');
  await j('POST', '/api/v1/notify', { title: 'Build failed', body: 'main', level: 'error', vibrate: 'attention', page: 'ai' }, { 'X-PhoneDock-Secret': secret });
  const al = await p.wait((m) => m.t === 'alert' && m.alert.title === 'Build failed');
  ok(al.alert.vibrate === 'attention', 'notify API → alert with vibration');
  ok(!!(await p.wait((m) => m.t === 'goto' && m.page === 'ai')), 'notify API → page switch');

  await j('POST', '/hook/claude', { hook_event_name: 'Notification', session_id: 'sess-smoke', cwd: '/home/me/my-app', message: 'Claude needs your permission to use Bash' }, { 'X-PhoneDock-Secret': secret });
  const aiAlert = await p.wait((m) => m.t === 'alert' && /needs you/.test(m.alert.title));
  ok(/permission/.test(aiAlert.alert.body), 'Claude hook → attention alert (default rule)');
  const aiData = await p.wait((m) => m.t === 'data' && m.key === 'ai' && m.value.sessions.some((s) => s.id === 'sess-smoke'));
  ok(aiData.value.attention >= 1, 'AI data shows session needing attention');

  await j('POST', '/hook/push/coverage', { value: 87, unit: '%', title: 'Coverage' }, { 'X-PhoneDock-Secret': secret });
  ok((await p.wait((m) => m.t === 'state' && m.value.push)).value.push.coverage.value === 87, 'push value widget data');

  const r = await j('POST', '/hook/deploy', { title: 'Deployed' }, { 'X-PhoneDock-Secret': secret });
  ok(r.status === 200 && r.data.name === 'deploy', 'generic webhook accepted');

  // layout push from designer reaches phone
  const L = boot.data.layout;
  L.pages[0].name = 'Home (edited)';
  const put = await j('PUT', '/api/admin/layout', L, { 'X-PhoneDock': '1' });
  ok(put.status === 200, 'designer saves layout');
  ok((await p.wait((m) => m.t === 'layout')).layout.pages[0].name === 'Home (edited)', 'layout change synced to phone live');

  const stats = await p.wait((m) => m.t === 'data' && m.key === 'stats', 15000).catch(() => null);
  ok(stats && typeof stats.value.cpu === 'number', 'system stats streaming' + (stats ? ` (cpu ${stats.value.cpu}%, mem ${stats.value.mem.pct}%)` : ''));
  const media = await p.wait((m) => m.t === 'data' && m.key === 'media', 8000).catch(() => null);
  ok(!!media, 'media info streaming' + (media ? ` (${media.value.active ? media.value.app + ': ' + media.value.title : 'nothing playing'})` : ''));

  p.ws.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('Smoke test crashed:', e); process.exit(1); });
