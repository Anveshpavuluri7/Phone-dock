/* Phone Dock designer — runs in the desktop browser at http://localhost:47810/ */
'use strict';
const esc = PD.util.esc;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const S = {
  layout: null, actions: [], rules: [], providers: {}, server: {}, data: {}, state: {}, devices: [], adb: {}, pairing: {}, lanUrls: [],
  rulesLog: [], webhookSecret: '', apk: null, platform: '', home: '',
  pageIdx: 0, selId: null, live: true, dirty: false, previewSize: localStorage.getItem('pd.previewSize') || 'auto', undo: [], redo: []
};

// ---------------------------------------------------------------- api / ws
async function api(method, path, body) {
  const r = await fetch('/api/admin/' + path, {
    method, headers: { 'Content-Type': 'application/json', 'X-PhoneDock': '1' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

function toast(text, ms = 2200) {
  const t = $('#toast');
  t.textContent = text; t.className = 'show';
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = ''), ms);
}

let ws = null;
function connectWs() {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', role: 'designer', name: 'Designer' }));
  ws.onclose = () => { $('#saveState').textContent = '⚠ companion offline'; setTimeout(connectWs, 2000); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'welcome') { S.data = m.data || {}; S.state = m.state || {}; $('#saveState').textContent = ''; updateWidgets(); }
    else if (m.t === 'data') { S.data[m.key] = m.value; updateWidgets(); }
    else if (m.t === 'state') { Object.assign(S.state, m.value); updateWidgets(); }
    else if (m.t === 'devices') { S.devices = m.devices; devicesChanged(); }
    else if (m.t === 'admin') { Object.assign(S, m.value); devicesChanged(); if (curTab === 'rules') renderRulesLog(); }
  };
}

function devicesChanged() {
  const online = S.devices.filter((d) => d.online).length;
  $('#devBadge').textContent = online || '';
  if (curTab === 'devices') renderDevices();
  if (curTab === 'layout' && S.previewSize === 'auto') fitScreen();
}

// ---------------------------------------------------------------- tabs
let curTab = 'layout';
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  curTab = b.dataset.tab;
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  $$('.tab').forEach((x) => x.classList.toggle('on', x.id === 'tab-' + curTab));
  ({ layout: renderLayout, actions: renderActions, rules: renderRules, devices: renderDevices, settings: renderSettings })[curTab]();
});

// ---------------------------------------------------------------- saving
const store = () => ({ data: S.data, state: S.state, actions: S.actions, layout: S.layout });
let saveTimer = null;
function layoutChanged({ rerender = true, undoable = true } = {}) {
  if (rerender) renderLayout();
  S.dirty = true;
  if (S.live) {
    clearTimeout(saveTimer);
    $('#saveState').textContent = 'Saving…';
    saveTimer = setTimeout(pushLayout, 450);
  } else {
    $('#pushBtn').style.display = '';
    $('#saveState').textContent = 'Unsent changes';
  }
}
async function pushLayout() {
  try {
    await api('PUT', 'layout', S.layout);
    S.dirty = false;
    $('#saveState').textContent = S.devices.some((d) => d.online) ? '✓ Synced to phone' : '✓ Saved';
    $('#pushBtn').style.display = 'none';
  } catch (e) { $('#saveState').textContent = '⚠ ' + e.message; }
}
$('#liveSync').addEventListener('change', (e) => { S.live = e.target.checked; if (S.live && S.dirty) pushLayout(); });
$('#pushBtn').addEventListener('click', pushLayout);

function snapshot() {
  S.undo.push(JSON.stringify(S.layout));
  if (S.undo.length > 80) S.undo.shift();
  S.redo = [];
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(JSON.stringify(S.layout));
  S.layout = JSON.parse(S.undo.pop());
  S.pageIdx = Math.min(S.pageIdx, S.layout.pages.length - 1);
  layoutChanged();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(JSON.stringify(S.layout));
  S.layout = JSON.parse(S.redo.pop());
  layoutChanged();
}

let actSaveTimer = null;
function actionsChanged() {
  clearTimeout(actSaveTimer);
  actSaveTimer = setTimeout(() => api('PUT', 'actions', S.actions).then(() => toast('Actions saved')).catch((e) => toast(e.message)), 500);
}
let ruleSaveTimer = null;
function rulesChanged() {
  clearTimeout(ruleSaveTimer);
  ruleSaveTimer = setTimeout(() => api('PUT', 'rules', S.rules).then(() => toast('Rules saved')).catch((e) => toast(e.message)), 500);
}
let provSaveTimer = null;
function providersChanged() {
  clearTimeout(provSaveTimer);
  provSaveTimer = setTimeout(() => api('PUT', 'providers', S.providers).then(() => toast('Settings saved')).catch((e) => toast(e.message)), 600);
}

// ---------------------------------------------------------------- LAYOUT TAB
const page = () => S.layout.pages[S.pageIdx];
const grid = () => S.layout.grid;
const uid = (p) => p + Math.random().toString(36).slice(2, 9);

function renderPalette() {
  const byCat = {};
  for (const [type, def] of Object.entries(PD.widgets)) (byCat[def.cat] = byCat[def.cat] || []).push([type, def]);
  $('#palette').innerHTML = '<div class="muted small" style="padding:4px">Click a widget to add it</div>' + PD.categories.map((c) =>
    `<div class="pal-cat">${c}</div>` + (byCat[c] || []).map(([t, d]) => `<div class="pal-item" data-add="${t}"><span>${d.icon}</span><span>${esc(d.name)}</span></div>`).join('')
  ).join('');
}
$('#palette').addEventListener('click', (e) => {
  const it = e.target.closest('[data-add]');
  if (it) addWidget(it.dataset.add);
});

function addWidget(type) {
  const def = PD.widgets[type];
  let [w, h] = def.size;
  w = Math.min(w, grid().cols); h = Math.min(h, grid().rows);
  const spot = findFree(w, h) || findFree(Math.min(2, w), Math.min(2, h)) || { x: 0, y: 0 };
  if (spot.w) { w = spot.w; h = spot.h; }
  snapshot();
  const wd = { id: uid('w_'), type, x: spot.x, y: spot.y, w: spot.w || w, h: spot.h || h, props: PD.defaultProps(type) };
  if (type === 'buttons') wd.props.actions = S.actions.slice(0, 4).map((a) => a.id);
  if (type === 'shortcut' && S.actions[0]) wd.props.action = S.actions[0].id;
  page().widgets.push(wd);
  S.selId = wd.id;
  layoutChanged();
}

function occupied(exceptId) {
  const g = grid();
  const occ = Array.from({ length: g.rows }, () => Array(g.cols).fill(false));
  for (const w of page().widgets) {
    if (w.id === exceptId) continue;
    for (let y = w.y; y < Math.min(g.rows, w.y + w.h); y++) for (let x = w.x; x < Math.min(g.cols, w.x + w.w); x++) occ[y][x] = true;
  }
  return occ;
}
function findFree(w, h) {
  const g = grid(), occ = occupied();
  for (let y = 0; y + h <= g.rows; y++) for (let x = 0; x + w <= g.cols; x++) {
    let ok = true;
    for (let yy = y; yy < y + h && ok; yy++) for (let xx = x; xx < x + w; xx++) if (occ[yy][xx]) { ok = false; break; }
    if (ok) return { x, y, w, h };
  }
  return null;
}
function overlaps(w) {
  return page().widgets.some((o) => o.id !== w.id && w.x < o.x + o.w && o.x < w.x + w.w && w.y < o.y + o.h && o.y < w.y + w.h);
}

function renderPagebar() {
  $('#pagebar').innerHTML = S.layout.pages.map((p, i) => `<button class="pg ${i === S.pageIdx ? 'on' : ''}" data-pg="${i}">${esc(p.name)}</button>`).join('') +
    '<button class="btn sm" id="addPage">+ Page</button><span class="spacer"></span>' +
    `<span class="muted small">${S.devices.filter((d) => d.online).map((d) => `<span class="dot on"></span>${esc(d.name)} (${d.transport})`).join(' &nbsp; ') || '<span class="dot"></span>No phone connected'}</span>`;
}
$('#pagebar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pg]');
  if (b) { S.pageIdx = +b.dataset.pg; S.selId = null; renderLayout(); api('POST', 'goto', { page: page().id }).catch(() => {}); return; }
  if (e.target.id === 'addPage') {
    snapshot();
    const n = S.layout.pages.length + 1;
    S.layout.pages.push({ id: uid('p_'), name: 'Page ' + n, widgets: [] });
    S.pageIdx = S.layout.pages.length - 1; S.selId = null;
    layoutChanged();
  }
});

// virtual phone screen in CSS px
function screenSize() {
  const land = S.layout.orientation !== 'portrait';
  let w = 800, h = 370;
  const presets = { '19.5:9': [800, 369], '20:9': [800, 360], '18:9': [760, 380], '16:9': [711, 400], '4:3': [640, 480], '16:10': [700, 438] };
  if (S.previewSize === 'auto') {
    const d = S.devices.find((x) => x.online && x.screen) || S.devices.find((x) => x.screen);
    if (d) { w = Math.max(d.screen.w, d.screen.h); h = Math.min(d.screen.w, d.screen.h); }
  } else if (presets[S.previewSize]) [w, h] = presets[S.previewSize];
  return land ? { w, h } : { w: h, h: w };
}

let widgetInst = new Map();
let scale = 1;

function renderScreen() {
  for (const { inst } of widgetInst.values()) inst.destroy();
  widgetInst = new Map();
  const scr = $('#screen');
  const L = S.layout, g = grid(), sz = screenSize();
  const gap = g.gap ?? 8;
  scr.style.width = sz.w + 'px'; scr.style.height = sz.h + 'px';
  applyThemeVars(scr, L.theme || {});
  const cw = (sz.w - gap * (g.cols + 1)) / g.cols, ch = (sz.h - gap * (g.rows + 1)) / g.rows;
  S._cell = { cw, ch, gap };
  let lines = '<div class="gridlines">';
  for (let y = 0; y < g.rows; y++) for (let x = 0; x < g.cols; x++) lines += `<i style="left:${gap + x * (cw + gap)}px;top:${gap + y * (ch + gap)}px;width:${cw}px;height:${ch}px"></i>`;
  scr.innerHTML = lines + '</div>';
  const ctx = { store: store(), send: (m) => previewSend(m), gotoPage: (id) => { const i = S.layout.pages.findIndex((p) => p.id === id); if (i >= 0) { S.pageIdx = i; renderLayout(); } }, currentPage: () => page().id, preview: true };
  for (const w of page().widgets) {
    const el = document.createElement('div');
    el.className = 'dw' + (w.id === S.selId ? ' sel' : '') + (overlaps(w) ? ' overlap' : '');
    el.dataset.id = w.id;
    placeEl(el, w);
    const card = document.createElement('div');
    el.appendChild(card);
    el.insertAdjacentHTML('beforeend', '<div class="dw-hit"></div><div class="dw-rs"></div>');
    scr.appendChild(el);
    const inst = PD.mountWidget(card, w, ctx);
    placeEl(el, w);
    widgetInst.set(w.id, { inst, el });
  }
  fitScreen();
}

function placeEl(el, w) {
  const { cw, ch, gap } = S._cell;
  const px = { l: gap + w.x * (cw + gap), t: gap + w.y * (ch + gap), w: w.w * cw + (w.w - 1) * gap, h: w.h * ch + (w.h - 1) * gap };
  Object.assign(el.style, { left: px.l + 'px', top: px.t + 'px', width: px.w + 'px', height: px.h + 'px' });
  el.style.setProperty('--wh', px.h + 'px'); el.style.setProperty('--ww', px.w + 'px'); el.style.setProperty('--wu', Math.min(px.w, px.h) + 'px');
  PD.sizeClasses(el.querySelector('.widget') || el, px.w, px.h);
}

function applyThemeVars(el, t) {
  const map = { bg: '--bg', card: '--card', text: '--text', muted: '--muted', accent: '--accent' };
  for (const k in map) if (t[k]) el.style.setProperty(map[k], t[k]);
  el.style.setProperty('--radius', (t.radius ?? 14) + 'px');
  el.style.background = t.bg || '';
  el.style.fontFamily = { mono: '"JetBrains Mono", Consolas, monospace', rounded: '"Nunito", "Varela Round", sans-serif' }[t.font] || '';
}

function fitScreen() {
  const stage = $('#stage'), scr = $('#screen');
  if (!stage || !S.layout) return;
  const sz = screenSize();
  if (parseInt(scr.style.width) !== sz.w || parseInt(scr.style.height) !== sz.h) return renderScreen();
  const pad = 30;
  scale = Math.min((stage.clientWidth - pad * 2) / sz.w, (stage.clientHeight - pad * 2) / sz.h, 2);
  const left = (stage.clientWidth - sz.w * scale) / 2, top = (stage.clientHeight - sz.h * scale) / 2;
  scr.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
}
window.addEventListener('resize', () => curTab === 'layout' && fitScreen());

function updateWidgets() {
  const st = store();
  for (const { inst } of widgetInst.values()) inst.update(st);
}

// Widget interactions in the preview act on the real computer state, like the phone.
function previewSend(m) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
}

// drag & resize
$('#screen').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.dw');
  if (!el) { if (S.selId) { S.selId = null; renderLayout(); } return; }
  const w = page().widgets.find((x) => x.id === el.dataset.id);
  if (!w) return;
  const resizing = e.target.classList.contains('dw-rs');
  if (S.selId !== w.id) { S.selId = w.id; $$('.dw').forEach((d) => d.classList.toggle('sel', d === el)); renderInspector(); }
  e.preventDefault();
  const start = { x: e.clientX, y: e.clientY, wx: w.x, wy: w.y, ww: w.w, wh: w.h };
  const before = JSON.stringify(S.layout);
  const { cw, ch, gap } = S._cell;
  const g = grid();
  el.classList.add('dragging');
  el.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = Math.round((ev.clientX - start.x) / scale / (cw + gap));
    const dy = Math.round((ev.clientY - start.y) / scale / (ch + gap));
    if (resizing) {
      w.w = Math.max(1, Math.min(g.cols - w.x, start.ww + dx));
      w.h = Math.max(1, Math.min(g.rows - w.y, start.wh + dy));
    } else {
      w.x = Math.max(0, Math.min(g.cols - w.w, start.wx + dx));
      w.y = Math.max(0, Math.min(g.rows - w.h, start.wy + dy));
    }
    placeEl(el, w);
    el.classList.toggle('overlap', overlaps(w));
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.classList.remove('dragging');
    if (JSON.stringify(S.layout) !== before) {
      S.undo.push(before); S.redo = [];
      layoutChanged(); // re-render so widget fonts re-fit the new size
    }
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
});

document.addEventListener('keydown', (e) => {
  if (curTab !== 'layout' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  const w = page().widgets.find((x) => x.id === S.selId);
  if (!w) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteWidget(w.id); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateWidget(w); }
  else if (e.key.startsWith('Arrow')) {
    e.preventDefault(); snapshot();
    const g = grid();
    if (e.key === 'ArrowLeft') w.x = Math.max(0, w.x - 1);
    if (e.key === 'ArrowRight') w.x = Math.min(g.cols - w.w, w.x + 1);
    if (e.key === 'ArrowUp') w.y = Math.max(0, w.y - 1);
    if (e.key === 'ArrowDown') w.y = Math.min(g.rows - w.h, w.y + 1);
    layoutChanged();
  }
});

function deleteWidget(id) {
  snapshot();
  page().widgets = page().widgets.filter((w) => w.id !== id);
  S.selId = null;
  layoutChanged();
}
function duplicateWidget(w) {
  const spot = findFree(w.w, w.h) || { x: w.x, y: w.y };
  snapshot();
  const copy = JSON.parse(JSON.stringify(w));
  copy.id = uid('w_'); copy.x = spot.x; copy.y = spot.y;
  page().widgets.push(copy);
  S.selId = copy.id;
  layoutChanged();
}

// ---------------------------------------------------------------- inspector
function field(label, html) { return `<div class="fld"><label>${esc(label)}</label>${html}</div>`; }
function input(k, v, type = 'text', extra = '') { return `<input data-k="${k}" type="${type}" value="${esc(v ?? '')}" ${extra}>`; }
function select(k, v, options) { return `<select data-k="${k}">${options.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`; }
function check(k, v, label) { return `<label class="inline"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}> ${esc(label)}</label>`; }

// Folder fields (slideshow): Browse… opens the folder picker on this computer; show photo count.
function wireFolderFields(insp, w) {
  const info = insp.querySelector('[data-folderinfo]');
  const check = () => {
    if (!info) return;
    const p = Object.assign(PD.defaultProps(w.type), w.props);
    if (!p.folder) { info.textContent = 'Pick a folder with your favourite photos.'; return; }
    api('GET', 'photos/info?folder=' + encodeURIComponent(p.folder) + '&sub=' + (p.subfolders ? 1 : 0)).then((r) => {
      info.textContent = r.ok ? (r.count ? r.count + ' photo' + (r.count === 1 ? '' : 's') + ' found' + (r.count >= 5000 ? ' (first 5000 used)' : '') : 'No photos (jpg, png, gif, webp) in this folder' + (p.subfolders ? '' : ' — try "Include subfolders"')) : r.error;
    }).catch(() => {});
  };
  insp.querySelectorAll('[data-browse]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Choose in the window…';
    try {
      const r = await api('POST', 'photos/pick');
      if (r.folder) { const el = insp.querySelector('[data-k="' + b.dataset.browse + '"]'); el.value = r.folder; el.dispatchEvent(new Event('change', { bubbles: true })); }
    } finally { b.disabled = false; b.textContent = 'Browse…'; check(); }
  }));
  if (info) { check(); insp.addEventListener('change', (e) => { if (/^p.(folder|subfolders)$/.test(e.target.dataset.k || '')) setTimeout(check, 50); }); }
}

function renderInspector() {
  const insp = $('#inspector');
  const w = page().widgets.find((x) => x.id === S.selId);
  if (!w) return renderPageInspector(insp);
  const def = PD.widgets[w.type] || { name: w.type, icon: '?', props: [] };
  const props = Object.assign(PD.defaultProps(w.type), w.props);
  let html = `<h3>${def.icon} ${esc(def.name)}</h3><div class="muted small">id: ${esc(w.id)}</div>
    <div class="grid2">${field('Column', input('pos.x', w.x, 'number', 'min=0'))}${field('Row', input('pos.y', w.y, 'number', 'min=0'))}
    ${field('Width', input('pos.w', w.w, 'number', 'min=1'))}${field('Height', input('pos.h', w.h, 'number', 'min=1'))}</div><div class="insp-sec">`;
  for (const p of def.props) {
    const v = props[p.key], k = 'p.' + p.key;
    if (p.type === 'bool') html += check(k, v, p.label);
    else if (p.type === 'number') html += field(p.label, input(k, v, 'number'));
    else if (p.type === 'textarea') html += field(p.label, `<textarea data-k="${k}" rows="4">${esc(v)}</textarea>`);
    else if (p.type === 'select') html += field(p.label, select(k, v, p.options));
    else if (p.type === 'folder') html += field(p.label, `<div class="hstack"><input data-k="${k}" type="text" value="${esc(v || '')}" placeholder="e.g. C:\Users\you\Pictures\Favourites" style="flex:1"><button class="btn sm" data-browse="${k}">Browse…</button></div><div class="small muted" data-folderinfo>${v ? 'Checking…' : 'Pick a folder with your favourite photos.'}</div>`);
    else if (p.type === 'browser') html += field(p.label, select(k, v, browserOpts()));
    else if (p.type === 'profile') html += profileOpts(props.browser).length > 1 ? field(p.label, select(k, v, profileOpts(props.browser))) : '';
    else if (p.type === 'action') html += field(p.label, select(k, v, [['', '— choose —'], ...S.actions.map((a) => [a.id, `${a.icon || ''} ${a.name}`])]));
    else if (p.type === 'actions') {
      const sel = v || [];
      html += field(p.label + ' (click to toggle, order = click order)', `<div class="chips">${S.actions.map((a) => `<span class="chip ${sel.includes(a.id) ? 'on' : ''}" data-chip="${esc(a.id)}">${esc(a.icon || '')} ${esc(a.name)}${sel.includes(a.id) ? ' <b>' + (sel.indexOf(a.id) + 1) + '</b>' : ''}</span>`).join('')}</div>
        <div class="small muted" style="margin-top:6px">Manage actions in the <a href="#" data-goto-tab="actions">Actions</a> tab.</div>`);
    } else html += field(p.label, input(k, v));
  }
  if (!def.props.length) html += '<p class="muted small">No options for this widget.</p>';
  html += `</div><div class="insp-sec">${field('Move to page', select('movePage', page().id, S.layout.pages.map((p) => [p.id, p.name])))}
    <div class="hstack" style="margin-top:14px"><button class="btn" data-do="dup">Duplicate</button><button class="btn danger" data-do="del">Delete</button></div></div>`;
  insp.innerHTML = html;
  wireFolderFields(insp, w);

  insp.oninput = insp.onchange = (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Number(e.target.value) : e.target.value;
    if (e.type === 'input' && (e.target.type === 'checkbox' || e.target.tagName === 'SELECT')) return; // handled on change
    snapshotDebounced();
    if (k.startsWith('pos.')) {
      const g = grid(), key = k.slice(4);
      w[key] = Math.max(key === 'w' || key === 'h' ? 1 : 0, val || 0);
      w.w = Math.min(w.w, g.cols); w.h = Math.min(w.h, g.rows);
      w.x = Math.min(w.x, g.cols - w.w); w.y = Math.min(w.y, g.rows - w.h);
      layoutChanged({ rerender: false }); renderScreen();
    } else if (k === 'movePage') {
      const target = S.layout.pages.find((p) => p.id === val);
      if (!target || target === page()) return;
      page().widgets = page().widgets.filter((x) => x !== w);
      target.widgets.push(w);
      S.selId = null;
      layoutChanged();
    } else {
      w.props = w.props || {};
      w.props[k.slice(2)] = val;
      if (k === 'p.browser') w.props.profile = '';
      layoutChanged({ rerender: false }); renderScreen();
      if (k === 'p.browser' && e.type === 'change') renderInspector();
    }
  };
  insp.onclick = (e) => {
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      snapshot();
      const id = chip.dataset.chip;
      const list = (w.props.actions || []).slice();
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1); else list.push(id);
      w.props.actions = list;
      layoutChanged();
      return;
    }
    const d = e.target.closest('[data-do]');
    if (d && d.dataset.do === 'del') deleteWidget(w.id);
    if (d && d.dataset.do === 'dup') duplicateWidget(w);
    const gt = e.target.closest('[data-goto-tab]');
    if (gt) { e.preventDefault(); $(`#tabs [data-tab="${gt.dataset.gotoTab}"]`).click(); }
  };
}
const snapshotDebounced = (() => { let t = 0; return () => { if (Date.now() - t > 1500) snapshot(); t = Date.now(); }; })();

function renderPageInspector(insp) {
  const p = page(), L = S.layout, g = L.grid, t = L.theme;
  insp.innerHTML = `<h3>📄 Page</h3>
    ${field('Page name', input('page.name', p.name))}
    ${field('Page id (used by rules & webhooks)', input('page.id', p.id))}
    <div class="hstack" style="margin-top:10px">
      <button class="btn sm" data-do="left">◀ Move</button><button class="btn sm" data-do="right">Move ▶</button>
      <button class="btn sm" data-do="duppage">Duplicate</button>
      <button class="btn sm danger" data-do="delpage" ${L.pages.length < 2 ? 'disabled' : ''}>Delete page</button>
    </div>
    <div class="insp-sec"><h3 style="margin-top:12px">▦ Screen & grid</h3>
      ${field('Orientation', select('L.orientation', L.orientation, [['landscape', 'Landscape'], ['portrait', 'Portrait']]))}
      ${field('Preview size', select('previewSize', S.previewSize, [['auto', 'Auto (connected phone)'], '19.5:9', '20:9', '18:9', '16:9', '16:10', '4:3']))}
      <div class="grid3">${field('Columns', input('g.cols', g.cols, 'number', 'min=1 max=24'))}${field('Rows', input('g.rows', g.rows, 'number', 'min=1 max=16'))}${field('Gap px', input('g.gap', g.gap, 'number', 'min=0 max=40'))}</div>
    </div>
    <div class="insp-sec"><h3 style="margin-top:12px">🎨 Theme</h3>
      <div class="grid2">
        ${field('Background', input('t.bg', t.bg, 'color'))}${field('Cards', input('t.card', t.card, 'color'))}
        ${field('Text', input('t.text', t.text, 'color'))}${field('Muted text', input('t.muted', t.muted, 'color'))}
        ${field('Accent', input('t.accent', t.accent, 'color'))}${field('Corner radius', input('t.radius', t.radius, 'number', 'min=0 max=40'))}
      </div>
      ${field('Font', select('t.font', t.font, [['system', 'System'], ['rounded', 'Rounded'], ['mono', 'Monospace']]))}
      <div class="chips" style="margin-top:10px">
        <span class="chip" data-theme="midnight">Midnight</span><span class="chip" data-theme="oled">OLED black</span>
        <span class="chip" data-theme="paper">Paper</span><span class="chip" data-theme="forest">Forest</span><span class="chip" data-theme="sunset">Sunset</span>
      </div>
    </div>
    <p class="muted small" style="margin-top:20px">Tip: select a widget on the screen to edit it. Changes sync to the phone instantly while “Live sync” is on.</p>`;
  insp.oninput = insp.onchange = (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    if (e.type === 'input' && e.target.tagName === 'SELECT') return;
    const raw = e.target.value;
    const num = Number(raw);
    snapshotDebounced();
    if (k === 'page.name') { p.name = raw; layoutChanged({ rerender: false }); renderPagebar(); return; }
    if (k === 'page.id') { if (e.type !== 'change') return; const v = raw.trim().replace(/[^\w-]/g, '').slice(0, 32); if (v && !L.pages.some((x) => x !== p && x.id === v)) p.id = v; layoutChanged(); return; }
    if (k === 'previewSize') { S.previewSize = raw; localStorage.setItem('pd.previewSize', raw); renderScreen(); return; }
    if (k === 'L.orientation') { if (L.orientation !== raw) { L.orientation = raw; const c = g.cols; g.cols = g.rows; g.rows = c; clampAll(); } layoutChanged(); return; }
    if (k.startsWith('g.')) { if (!raw) return; g[k.slice(2)] = Math.max(k === 'g.gap' ? 0 : 1, num); clampAll(); layoutChanged({ rerender: false }); renderScreen(); return; }
    if (k.startsWith('t.')) { t[k.slice(2)] = k === 't.radius' ? num : raw; layoutChanged({ rerender: false }); renderScreen(); }
  };
  insp.onclick = (e) => {
    const th = e.target.closest('[data-theme]');
    if (th) { snapshot(); Object.assign(t, THEMES[th.dataset.theme]); layoutChanged(); return; }
    const d = e.target.closest('[data-do]');
    if (!d) return;
    snapshot();
    const i = S.pageIdx;
    if (d.dataset.do === 'left' && i > 0) { [L.pages[i - 1], L.pages[i]] = [L.pages[i], L.pages[i - 1]]; S.pageIdx--; }
    if (d.dataset.do === 'right' && i < L.pages.length - 1) { [L.pages[i + 1], L.pages[i]] = [L.pages[i], L.pages[i + 1]]; S.pageIdx++; }
    if (d.dataset.do === 'duppage') { const c = JSON.parse(JSON.stringify(p)); c.id = uid('p_'); c.name = p.name + ' copy'; c.widgets.forEach((w) => (w.id = uid('w_'))); L.pages.splice(i + 1, 0, c); S.pageIdx = i + 1; }
    if (d.dataset.do === 'delpage' && L.pages.length > 1 && confirm(`Delete page “${p.name}” and its widgets?`)) { L.pages.splice(i, 1); S.pageIdx = Math.max(0, i - 1); }
    layoutChanged();
  };
}
const THEMES = {
  midnight: { bg: '#0b0d12', card: '#151922', text: '#e8ecf4', muted: '#8b93a7', accent: '#7c9cff' },
  oled: { bg: '#000000', card: '#0d0d0f', text: '#f2f2f2', muted: '#7a7a85', accent: '#22d3ee' },
  paper: { bg: '#e9e5dc', card: '#f8f6f1', text: '#24211c', muted: '#7d766a', accent: '#c2410c' },
  forest: { bg: '#0c1410', card: '#14201a', text: '#e3efe6', muted: '#86a08f', accent: '#4ade80' },
  sunset: { bg: '#170d14', card: '#24141f', text: '#fbe9f0', muted: '#b38a9d', accent: '#fb7185' }
};
function clampAll() {
  const g = grid();
  for (const p of S.layout.pages) for (const w of p.widgets) {
    w.w = Math.min(w.w, g.cols); w.h = Math.min(w.h, g.rows);
    w.x = Math.max(0, Math.min(w.x, g.cols - w.w)); w.y = Math.max(0, Math.min(w.y, g.rows - w.h));
  }
}

function renderLayout() {
  if (!S.layout) return;
  if (!$('#palette').children.length) renderPalette();
  renderPagebar();
  renderScreen();
  renderInspector();
}

// ---------------------------------------------------------------- ACTIONS TAB
function browserOpts() { return [['', 'Default browser'], ...(S.browsers || []).map((b) => [b.id, b.name])]; }
function profileOpts(bid) {
  const b = (S.browsers || []).find((x) => x.id === bid);
  return [['', 'Default profile'], ...((b && b.profiles) || []).map((p) => [p.dir, p.name + (p.email ? ' (' + p.email + ')' : '')])];
}

const ACTION_TYPES = {
  open_url: ['Open website / URL', 'https://example.com'],
  launch: ['Launch app', process_hint()],
  open_path: ['Open file or folder', 'C:\\Users\\me\\Documents'],
  command: ['Run command', 'npm run build'],
  terminal: ['Open terminal', 'Start folder (optional)'],
  system: ['System control', ''],
  http: ['Call local URL (webhook out)', 'http://homeassistant.local:8123/api/webhook/xyz'],
  alert: ['Show alert on phone', 'Message']
};
function process_hint() { return navigator.platform.startsWith('Win') ? 'C:\\Program Files\\App\\app.exe' : navigator.platform.startsWith('Mac') ? '/Applications/Spotify.app' : '/usr/bin/firefox'; }
const SYSTEM_OPTS = [['lock', 'Lock computer'], ['screenoff', 'Turn display off'], ['mute', 'Mute / unmute'], ['volup', 'Volume up'], ['voldown', 'Volume down'], ['playpause', 'Play / pause'], ['next', 'Next track'], ['prev', 'Previous track']];

function renderActions() {
  const v = $('#actionsView');
  v.innerHTML = `<div class="hstack"><div><h2>Actions</h2><p>Buttons on the phone run these on this computer. The phone only sends the action's id, so commands can only be set up here.</p></div><span class="spacer"></span><button class="btn primary" id="addAction">+ New action</button></div>` +
    S.actions.map((a, i) => `<div class="card" data-i="${i}">
      <div class="grid3">
        ${field('Icon (emoji)', input('icon', a.icon, 'text', 'maxlength=4'))}
        ${field('Name', input('name', a.name))}
        ${field('Type', select('type', a.type, Object.entries(ACTION_TYPES).map(([k, x]) => [k, x[0]])))}
      </div>
      ${a.type === 'system' ? field('What', select('value', a.value, SYSTEM_OPTS)) : field(a.type === 'terminal' ? 'Start folder (optional)' : 'Target', input('value', a.value, 'text', `placeholder="${esc((ACTION_TYPES[a.type] || [])[1] || '')}"`))}
      ${a.type === 'open_url' ? `<div class="grid2">${field('Open in', select('browser', a.browser || '', browserOpts()))}${profileOpts(a.browser).length > 1 ? field('Browser profile', select('profile', a.profile || '', profileOpts(a.browser))) : '<div></div>'}</div><div class="small muted">Leave the address empty to just open the browser.</div>` : ''}
      ${a.type === 'launch' ? `<div class="grid2">${field('Arguments', input('args', a.args))}${field('Working folder', input('cwd', a.cwd))}</div>` : ''}
      ${a.type === 'command' ? `<div class="grid2">${field('Working folder', input('cwd', a.cwd))}<div>${check('showWindow', a.showWindow, 'Show console window')}</div></div>` : ''}
      ${a.type === 'http' ? `<div class="grid2">${field('Method', select('method', a.method || 'POST', ['POST', 'GET', 'PUT']))}${field('JSON body', input('body', a.body || '{}'))}</div>` : ''}
      <div class="grid2">${field('Button colour (optional)', input('color', a.color || '', 'text', 'placeholder="#334155"'))}<div></div></div>
      <div class="hstack" style="margin-top:10px"><span class="muted small">id: <code>${esc(a.id)}</code></span><span class="spacer"></span>
        <button class="btn sm" data-do="test">▶ Test</button><button class="btn sm danger" data-do="del">Delete</button></div>
    </div>`).join('');
  v.oninput = v.onchange = (e) => {
    const card = e.target.closest('[data-i]'), k = e.target.dataset.k;
    if (!card || !k) return;
    const a = S.actions[+card.dataset.i];
    a[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'type' && e.type === 'change') { if (a.type === 'system') a.value = 'lock'; renderActions(); }
    if (k === 'browser' && e.type === 'change') { a.profile = ''; renderActions(); }
    actionsChanged();
  };
  v.onclick = async (e) => {
    if (e.target.id === 'addAction') { S.actions.push({ id: uid('a_'), name: 'New action', icon: '⚡', type: 'open_url', value: '' }); renderActions(); actionsChanged(); return; }
    const d = e.target.closest('[data-do]'), card = e.target.closest('[data-i]');
    if (!d || !card) return;
    const a = S.actions[+card.dataset.i];
    if (d.dataset.do === 'del' && confirm(`Delete action “${a.name}”?`)) { S.actions.splice(+card.dataset.i, 1); renderActions(); actionsChanged(); }
    if (d.dataset.do === 'test') {
      await api('PUT', 'actions', S.actions);
      api('POST', 'action/' + encodeURIComponent(a.id)).then(() => toast('Ran ' + a.name)).catch((er) => toast('⚠ ' + er.message));
    }
  };
}

// ---------------------------------------------------------------- RULES TAB
const EVENTS = [
  ['webhook', 'Webhook received'], ['ai.attention', 'AI session needs attention'], ['ai.done', 'AI session finished'], ['timer.done', 'Timer finished'],
  ['stat', 'System stat crosses a threshold'], ['schedule', 'At a time of day'], ['media.track', 'Song changes'],
  ['device.connected', 'Phone connected'], ['device.disconnected', 'Phone disconnected'], ['alert.ack', 'Alert dismissed on phone']
];
const STEP_TYPES = [['alert', 'Show alert'], ['goto', 'Switch page'], ['vibrate', 'Vibrate'], ['action', 'Run PC action'], ['push', 'Set webhook-value widget'], ['clear_alerts', 'Clear alerts']];
const VIB = [['short', 'Short'], ['double', 'Double'], ['long', 'Long'], ['attention', 'Attention']];

function matchToText(m) { return Object.entries(m || {}).filter(([k]) => k !== 'name').map(([k, v]) => `${k} = ${v}`).join('\n'); }
function textToMatch(t, name) {
  const m = {};
  String(t || '').split('\n').forEach((l) => { const i = l.indexOf('='); if (i > 0) m[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  if (name) m.name = name;
  return m;
}

function stepFields(s, j) {
  const k = (n) => `s.${j}.${n}`;
  switch (s.type) {
    case 'alert': return `<div class="grid2">${field('Title', input(k('title'), s.title))}${field('Body', input(k('body'), s.body))}</div>
      <div class="grid3">${field('Level', select(k('level'), s.level || 'info', ['info', 'success', 'warn', 'error']))}${field('Vibrate', select(k('vibrate'), s.vibrate || '', [['', 'None'], ...VIB]))}${field('Auto-hide after (s, 0 = stay)', input(k('ttl'), s.ttl || 0, 'number'))}</div>`;
    case 'goto': return field('Page', select(k('page'), s.page, S.layout.pages.map((p) => [p.id, p.name])));
    case 'vibrate': return field('Pattern', select(k('pattern'), s.pattern || 'short', VIB));
    case 'action': return field('Action', select(k('action'), s.action, [['', '— choose —'], ...S.actions.map((a) => [a.id, a.name])]));
    case 'push': return `<div class="grid3">${field('Key', input(k('key'), s.key))}${field('Value', input(k('value'), s.value))}${field('Title', input(k('title'), s.title))}</div>`;
    default: return '';
  }
}

function renderRules() {
  const v = $('#rulesView');
  const base = `http://localhost:${S.server.port}`;
  const sec = S.webhookSecret;
  const hookCmd = `curl -s -X POST ${base}/hook/claude -H "X-PhoneDock-Secret: ${sec}" -H "Content-Type: application/json" --data-binary @-`;
  const claudeHooks = JSON.stringify({ hooks: Object.fromEntries(['Notification', 'Stop', 'UserPromptSubmit', 'SessionEnd'].map((ev) => [ev, [{ hooks: [{ type: 'command', command: hookCmd }] }]])) }, null, 2);
  v.innerHTML = `<h2>Rules & Webhooks</h2><p>Rules react to events (webhooks, AI sessions, timers, system stats, schedules) by switching pages, showing alerts, buzzing the phone or running PC actions.</p>
    <div class="hstack"><h3 style="margin:0">Rules</h3><span class="spacer"></span><button class="btn primary" id="addRule">+ New rule</button></div>
    <div id="ruleList" style="margin-top:10px">${S.rules.map(ruleCard).join('')}</div>
    <h3>Recent rule activity</h3><div class="card" id="rulesLog"></div>
    <h3>Webhooks & local API</h3>
    <div class="card">
      <p style="margin-top:0">Every request needs the secret in an <code>X-PhoneDock-Secret</code> header (or <code>?secret=</code>). From other devices on your network, replace <code>localhost</code> with this computer's IP address.</p>
      <div class="hstack"><b>Secret:</b> <code id="secret">${esc(sec)}</code><button class="btn sm" data-copy="${esc(sec)}">Copy</button><button class="btn sm" id="newSecret">Regenerate</button></div>
      <h4>Trigger a rule (event <code>webhook</code>, matched by name)</h4>
      <pre class="code">curl -X POST ${base}/hook/deploy -H "X-PhoneDock-Secret: ${sec}" -H "Content-Type: application/json" -d "{\\"title\\":\\"Deploy finished\\"}"</pre>
      <h4>Show an alert directly (optionally switch page)</h4>
      <pre class="code">curl -X POST ${base}/api/v1/notify -H "X-PhoneDock-Secret: ${sec}" -H "Content-Type: application/json" -d "{\\"title\\":\\"Build failed\\",\\"body\\":\\"main @ 3f2a\\",\\"level\\":\\"error\\",\\"vibrate\\":\\"attention\\",\\"page\\":\\"ai\\"}"</pre>
      <h4>Update a “Webhook value” widget</h4>
      <pre class="code">curl -X POST ${base}/hook/push/demo -H "X-PhoneDock-Secret: ${sec}" -H "Content-Type: application/json" -d "{\\"value\\":42,\\"unit\\":\\"%\\",\\"title\\":\\"Coverage\\",\\"progress\\":42}"</pre>
      <h4>Other endpoints</h4>
      <p><code>POST /api/v1/goto/&lt;page-id&gt;</code> · <code>POST /api/v1/vibrate</code> <code>{"pattern":"long"}</code> · <code>POST /api/v1/action/&lt;action-id&gt;</code> · <code>POST /hook/ai</code> <code>{"tool","session","project","status":"attention|working|done","message","quota":{"label","percent","resetsAt"}}</code></p>
    </div>
    <h3>Claude Code hooks (buzz when Claude needs you)</h3>
    <div class="card"><p style="margin-top:0">Phone Dock already reads token usage and sessions from <code>~/.claude/projects</code>. To get instant “needs attention” and “finished” alerts, add these hooks to <code>~/.claude/settings.json</code> (merge with any hooks you already have). Codex CLI usage and rate limits are read automatically from <code>~/.codex/sessions</code>.</p>
      <pre class="code" id="claudeHooks">${esc(claudeHooks)}</pre><button class="btn sm" data-copy-el="claudeHooks">Copy</button></div>`;
  renderRulesLog();

  v.oninput = v.onchange = (e) => {
    const card = e.target.closest('[data-r]'), k = e.target.dataset.k;
    if (!card || !k) return;
    const r = S.rules[+card.dataset.r];
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (e.type === 'input' && (e.target.type === 'checkbox' || e.target.tagName === 'SELECT')) return;
    if (k === 'enabled') r.enabled = val;
    else if (k === 'name') r.name = val;
    else if (k === 'cooldownSec') r.cooldownSec = Number(val);
    else if (k === 'event') { r.when = { event: val }; if (val === 'stat') Object.assign(r.when, { metric: 'cpu', op: '>', value: 90, forSec: 10 }); if (val === 'schedule') r.when.at = '09:00'; refreshRule(card, r); }
    else if (k === 'hookName') r.when.match = textToMatch(matchToText(r.when.match), val.trim());
    else if (k === 'match') r.when.match = textToMatch(val, r.when.match && r.when.match.name);
    else if (k.startsWith('w.')) r.when[k.slice(2)] = ['value', 'forSec'].includes(k.slice(2)) ? Number(val) : val;
    else if (k.startsWith('s.')) {
      const [, j, f] = k.split('.');
      r.then[+j][f] = f === 'ttl' ? Number(val) : val;
      if (f === 'type') refreshRule(card, r);
    }
    rulesChanged();
  };
  v.onclick = async (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { navigator.clipboard.writeText(cp.dataset.copy); toast('Copied'); return; }
    const cpe = e.target.closest('[data-copy-el]');
    if (cpe) { navigator.clipboard.writeText($('#' + cpe.dataset.copyEl).textContent); toast('Copied'); return; }
    if (e.target.id === 'newSecret') {
      if (!confirm('Regenerate the webhook secret? Existing webhook senders and hooks will need the new one.')) return;
      const r = await api('POST', 'secret'); S.webhookSecret = r.webhookSecret; renderRules(); return;
    }
    if (e.target.id === 'addRule') {
      S.rules.push({ id: uid('r_'), name: 'New rule', enabled: true, cooldownSec: 5, when: { event: 'webhook', match: { name: 'my-hook' } }, then: [{ type: 'alert', title: '{{title}}', body: '{{body}}', level: 'info', vibrate: 'short' }] });
      renderRules(); rulesChanged(); return;
    }
    const d = e.target.closest('[data-do]'), card = e.target.closest('[data-r]');
    if (!d || !card) return;
    const r = S.rules[+card.dataset.r];
    if (d.dataset.do === 'del' && confirm(`Delete rule “${r.name}”?`)) { S.rules.splice(+card.dataset.r, 1); renderRules(); rulesChanged(); }
    if (d.dataset.do === 'addstep') { r.then.push({ type: 'alert', title: 'Alert', body: '', level: 'info' }); refreshRule(card, r); rulesChanged(); }
    if (d.dataset.do === 'delstep') { r.then.splice(+d.dataset.j, 1); refreshRule(card, r); rulesChanged(); }
    if (d.dataset.do === 'test') { await api('PUT', 'rules', S.rules); api('POST', 'rules/test/' + encodeURIComponent(r.id)).then(() => toast('Rule fired')).catch((er) => toast('⚠ ' + er.message)); }
  };
}

function refreshRule(card, r) { card.outerHTML = ruleCard(r, S.rules.indexOf(r)); }

function ruleCard(r, i) {
  const w = r.when || {};
  let whenFields = '';
  if (w.event === 'webhook') whenFields = field('Webhook name (POST /hook/<name>)', input('hookName', (w.match && w.match.name) || ''));
  if (w.event === 'stat') whenFields = `<div class="grid3">${field('Metric', select('w.metric', w.metric, [['cpu', 'CPU %'], ['mem', 'Memory %'], ['gpu', 'GPU %'], ['cpuTemp', 'CPU °C'], ['gpuTemp', 'GPU °C'], ['disk', 'Fullest disk %'], ['netRx', 'Download KB/s'], ['netTx', 'Upload KB/s'], ['battery', 'Battery %']]))}
    <div class="grid2">${field('Is', select('w.op', w.op, ['>', '>=', '<', '<=']))}${field('Value', input('w.value', w.value, 'number'))}</div>${field('For at least (s)', input('w.forSec', w.forSec, 'number'))}</div>`;
  if (w.event === 'schedule') whenFields = `<div class="grid2">${field('Time (HH:MM, 24h)', input('w.at', w.at, 'time'))}${field('Days (0=Sun … 6=Sat, comma separated; blank = every day)', input('w.days', (w.days || []).join ? (w.days || []).join(',') : w.days))}</div>`;
  const showMatch = !['stat', 'schedule'].includes(w.event);
  return `<div class="card" data-r="${i}">
    <div class="hstack">${check('enabled', r.enabled, '')}<input data-k="name" value="${esc(r.name)}" style="flex:1;font-weight:600">
      <span class="muted small">cooldown s</span><input data-k="cooldownSec" type="number" value="${r.cooldownSec || 0}" style="width:70px">
      <button class="btn sm" data-do="test">▶ Test</button><button class="btn sm danger" data-do="del">Delete</button></div>
    <div class="grid2"><div>${field('When', select('event', w.event, EVENTS))}${whenFields}</div>
      <div>${showMatch ? field('Extra conditions (optional, one per line: field = value, or field = ~regex)', `<textarea data-k="match" rows="2" placeholder="project = my-app">${esc(matchToText(w.match))}</textarea>`) : ''}
      <div class="small muted" style="margin-top:6px">Use <code>{{field}}</code> in texts, e.g. <code>{{message}}</code>, <code>{{project}}</code>, <code>{{tool}}</code>, <code>{{value}}</code>, <code>{{payload.anything}}</code>.</div></div></div>
    <label>Then</label>
    ${(r.then || []).map((s, j) => `<div class="step"><div class="hstack"><div style="width:220px">${select(`s.${j}.type`, s.type, STEP_TYPES)}</div><span class="spacer"></span><button class="btn sm" data-do="delstep" data-j="${j}">✕</button></div>${stepFields(s, j)}</div>`).join('')}
    <button class="btn sm" data-do="addstep" style="margin-top:8px">+ Add step</button>
  </div>`;
}

function renderRulesLog() {
  const el = $('#rulesLog');
  if (!el) return;
  el.innerHTML = (S.rulesLog || []).length ? S.rulesLog.map((l) => `<div class="log-row">${new Date(l.ts).toLocaleTimeString()} — <b>${esc(l.rule)}</b> (${esc(l.event || '')})</div>`).join('') : '<span class="muted">Nothing yet.</span>';
}

// ---------------------------------------------------------------- DEVICES TAB
function renderDevices() {
  const v = $('#devicesView');
  if (v.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // don't clobber typing
  const a = S.adb || {};
  const exp = S.pairing.expires ? Math.max(0, Math.round((S.pairing.expires - Date.now()) / 60000)) : 0;
  v.innerHTML = `<h2>Devices</h2><p>Connect over USB first (zero setup once USB debugging is on), then the phone remembers this computer and reconnects over Wi-Fi when unplugged. Nothing on the phone is erased or changed apart from installing the Phone Dock app.</p>
    <div class="grid2">
      <div class="card"><h3 style="margin-top:0">🔌 USB</h3>
        ${a.available ? `<p class="small">adb: <code>${esc(a.path)}</code></p>` : `<p class="warn">${esc(a.error || 'Looking for adb…')}</p><p class="small">Get it from developer.android.com/tools/releases/platform-tools, unzip, and either add it to PATH or set the folder in Settings.</p>`}
        ${(a.devices || []).map((d) => `<div class="item-row" style="margin:8px 0"><span class="dot ${d.state === 'device' ? (d.reversed ? 'on' : 'warn') : 'warn'}"></span><div><div class="nm">${esc(d.model || d.serial)}</div>
          <div class="small muted">${d.state === 'device' ? (d.reversed ? 'USB link ready' : esc(d.error || 'linking…')) : d.state === 'unauthorized' ? 'Unlock the phone and tap “Allow” on the USB debugging prompt' : esc(d.state)}</div></div></div>`).join('') || (a.available ? '<p class="muted">No phone detected. Plug it in with USB debugging enabled.</p>' : '')}
        ${field('APK to install', input('apk', S.apk || '', 'text', 'id="apkPath" placeholder="path to app-debug.apk"'))}
        <div class="hstack" style="margin-top:10px"><button class="btn primary" data-do="install">Install / update app</button><button class="btn" data-do="launch">Open app on phone</button><button class="btn" data-do="refresh">Re-link</button></div>
        <p class="small muted">Install uses <code>adb install -r</code>: it adds or updates only this app and keeps all other apps, photos and data untouched.</p>
      </div>
      <div class="card"><h3 style="margin-top:0">📶 Wi-Fi pairing</h3>
        ${S.server.wifi ? `<p>On the phone, choose this computer (or type its IP) and enter:</p><div class="pair-code">${esc(S.pairing.code || '------')}</div>
          <div class="hstack"><span class="muted small">expires in ${exp} min · one-time use</span><button class="btn sm" data-do="newcode">New code</button></div>
          <p class="small" style="margin-top:12px">This computer: ${S.lanUrls.map((u) => `<code>${esc(u.replace('ws://', '').replace('/ws', ''))}</code>`).join(' ') || '<span class="warn">no network found</span>'}</p>
          <p class="small muted">Phones paired over USB get Wi-Fi access automatically. If the phone can't connect, allow Phone Dock (Node.js) through your firewall on private networks.</p>`
          : '<p class="warn">Wi-Fi is turned off. Turn it on in Settings to pair without a cable.</p>'}
      </div>
    </div>
    <h3>Paired phones</h3>
    ${S.devices.length ? S.devices.map((d) => `<div class="card"><div class="item-row"><span class="dot ${d.online ? 'on' : ''}"></span><div style="flex:1"><div class="nm">${esc(d.name)}</div>
      <div class="small muted">${d.online ? `online via ${d.transport}${d.ip && d.transport === 'wifi' ? ' (' + esc(d.ip.replace('::ffff:', '')) + ')' : ''}${d.page ? ' · showing ' + esc(d.page) : ''}` : 'offline' + (d.lastSeen ? ' · last seen ' + new Date(d.lastSeen).toLocaleString() : '')}${d.screen ? ` · ${d.screen.w}×${d.screen.h}` : ''}</div></div>
      <div class="hstack">${d.online ? `<button class="btn sm" data-dev="${esc(d.id)}" data-do="alert">Test alert</button><button class="btn sm" data-dev="${esc(d.id)}" data-do="buzz">Buzz</button>` : ''}<button class="btn sm danger" data-dev="${esc(d.id)}" data-do="remove">Remove</button></div></div></div>`).join('') : '<p class="muted">No phones yet.</p>'}`;
  v.onclick = async (e) => {
    const d = e.target.closest('[data-do]');
    if (!d) return;
    const dev = d.dataset.dev;
    try {
      if (d.dataset.do === 'install') { toast('Installing… this can take a minute', 60000); const r = await api('POST', 'adb/install', { apk: $('#apkPath').value || undefined }); toast('✓ Installed and opened'); }
      if (d.dataset.do === 'launch') { await api('POST', 'adb/launch', {}); toast('Opened on phone'); }
      if (d.dataset.do === 'refresh') { S.adb = await api('POST', 'adb/refresh'); renderDevices(); }
      if (d.dataset.do === 'newcode') { S.pairing = await api('POST', 'pairing'); renderDevices(); }
      if (d.dataset.do === 'alert') await api('POST', 'alert', { target: dev });
      if (d.dataset.do === 'buzz') await api('POST', 'vibrate', { device: dev, pattern: 'double' });
      if (d.dataset.do === 'remove' && confirm('Remove this phone? It will need to pair again.')) await api('DELETE', 'devices/' + encodeURIComponent(dev));
    } catch (er) { toast('⚠ ' + er.message, 5000); }
  };
}
setInterval(() => curTab === 'devices' && renderDevices(), 30000);

// ---------------------------------------------------------------- SETTINGS TAB
function renderSettings() {
  const v = $('#settingsView');
  const P = S.providers, sv = S.server, w = P.weather, ai = P.ai;
  v.innerHTML = `<h2>Settings</h2><p>Everything is stored locally in <code>${esc(S.home)}</code>. Weather is the only feature that uses the internet (Open-Meteo, no account), and it's off until you set a location.</p>
    <h3>Companion</h3><div class="card">
      <div class="grid2">${field('Computer name (shown on the phone)', input('sv.name', sv.name))}${field('Port (restart needed)', input('sv.port', sv.port, 'number'))}</div>
      ${check('sv.wifi', sv.wifi, 'Allow Wi-Fi connections (paired phones only; restart needed)')}
      ${check('sv.discovery', sv.discovery, 'Announce this computer on the local network so phones can find it')}
      ${field('adb folder or file (leave blank to auto-detect)', input('sv.adbPath', sv.adbPath, 'text', 'placeholder="e.g. C:\\platform-tools\\adb.exe"'))}
      <button class="btn" data-do="saveServer" style="margin-top:12px">Save companion settings</button></div>
    <h3>Weather</h3><div class="card">
      ${check('w.enabled', w.enabled, 'Enable weather (Open-Meteo)')}
      <div class="grid2">${field('Find city', `<div class="hstack"><input id="geoQ" placeholder="e.g. Hyderabad"><button class="btn" data-do="geo">Search</button></div><div class="geo-results" id="geoRes"></div>`)}
      <div>${field('Location', `<input value="${esc(w.label || (w.lat != null ? w.lat + ', ' + w.lon : 'not set'))}" disabled>`)}${field('Units', select('w.units', w.units, [['celsius', '°C, km/h'], ['fahrenheit', '°F, mph']]))}</div></div></div>
    <h3>Calendar</h3><div class="card">
      ${field('Calendar sources: one per line. Local .ics file paths, or an ICS link you choose (e.g. your calendar\'s private “secret address”).', `<textarea data-k="cal.sources" rows="3" placeholder="C:\\Users\\me\\calendar.ics">${esc((P.calendar.sources || []).join('\n'))}</textarea>`)}
      ${field('Days ahead', input('cal.days', P.calendar.days, 'number'))}
      ${S.data.calendar && S.data.calendar.errors && S.data.calendar.errors.length ? `<p class="warn small">${S.data.calendar.errors.map(esc).join('<br>')}</p>` : ''}</div>
    <h3>AI coding sessions</h3><div class="card">
      ${check('ai.claude.enabled', ai.claude.enabled, 'Read Claude Code sessions & token usage (~/.claude/projects)')}
      <div class="grid2">${field('Claude config folder (blank = default)', input('ai.claude.dir', ai.claude.dir))}${field('Your 5-hour token budget (optional, shows a % bar)', input('ai.claude.tokenBudget5h', ai.claude.tokenBudget5h, 'number', 'placeholder="0 = just show tokens"'))}</div>
      ${check('ai.codex.enabled', ai.codex.enabled, 'Read Codex CLI sessions & rate limits (~/.codex/sessions)')}
      ${field('Codex folder (blank = default)', input('ai.codex.dir', ai.codex.dir))}
      <p class="small muted">Claude doesn't publish exact plan limits, so its bar uses the budget you set here. Codex reports its own used % and reset times in its session logs. Other tools can report via <code>POST /hook/ai</code>.</p></div>`;
  v.oninput = v.onchange = (e) => {
    const k = e.target.dataset.k;
    if (!k || k.startsWith('sv.')) return;
    if (e.type === 'input' && (e.target.type === 'checkbox' || e.target.tagName === 'SELECT')) return;
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Number(e.target.value) : e.target.value;
    if (k === 'cal.sources') P.calendar.sources = val.split('\n').map((s) => s.trim()).filter(Boolean);
    else if (k === 'cal.days') P.calendar.days = val;
    else if (k.startsWith('w.')) w[k.slice(2)] = val;
    else if (k.startsWith('ai.')) { const [, tool, f] = k.split('.'); ai[tool][f] = val; }
    providersChanged();
  };
  v.onclick = async (e) => {
    const d = e.target.closest('[data-do]');
    if (!d) return;
    if (d.dataset.do === 'saveServer') {
      const body = {};
      $$('[data-k^="sv."]', v).forEach((i) => { body[i.dataset.k.slice(3)] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Number(i.value) : i.value; });
      const r = await api('PUT', 'server', body);
      Object.assign(S.server, body);
      toast(r.restartNeeded ? 'Saved. Restart the companion to apply.' : 'Saved', 4000);
    }
    if (d.dataset.do === 'geo') {
      const q = $('#geoQ').value.trim(); if (!q) return;
      try {
        const res = await api('GET', 'geocode?q=' + encodeURIComponent(q));
        $('#geoRes').innerHTML = res.map((r, i) => `<button class="btn sm" data-do="pickgeo" data-i="${i}" style="text-align:left">${esc(r.label)}</button>`).join('') || '<span class="muted small">No results</span>';
        $('#geoRes').dataset.res = JSON.stringify(res);
      } catch (er) { toast('⚠ ' + er.message); }
    }
    if (d.dataset.do === 'pickgeo') {
      const r = JSON.parse($('#geoRes').dataset.res)[+d.dataset.i];
      Object.assign(w, { label: r.label, lat: r.lat, lon: r.lon, enabled: true });
      providersChanged(); renderSettings();
    }
  };
}

// ---------------------------------------------------------------- boot
(async function boot() {
  try {
    const snap = await api('GET', 'bootstrap');
    Object.assign(S, snap);
    renderLayout();
    devicesChanged();
    connectWs();
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px">Could not load Phone Dock: ${esc(e.message)}</div>`;
  }
})();
