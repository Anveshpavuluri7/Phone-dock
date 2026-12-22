'use strict';
// Photo slideshow support: lists and serves pictures from a folder on this
// computer. Folders come only from the saved layout (set in the designer), and
// files are served only to paired screens that know the per-run access key.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const EXT = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif' };
const MAX_FILES = 5000;
const KEY = crypto.randomBytes(16).toString('hex'); // changes every time the companion starts

const cache = new Map(); // folder|sub -> { at, files }

function scan(folder, sub) {
  folder = String(folder || '').trim();
  if (!folder) return [];
  const ck = folder + '|' + !!sub;
  const c = cache.get(ck);
  if (c && Date.now() - c.at < 60000) return c.files;
  const files = [];
  const walk = (dir, depth) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (files.length >= MAX_FILES) return;
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (sub && depth < 6) walk(full, depth + 1); }
      else if (EXT[path.extname(e.name).toLowerCase()]) files.push(full);
    }
  };
  walk(path.resolve(folder), 0);
  files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  cache.set(ck, { at: Date.now(), files });
  return files;
}

function widgetFolder(layout, wid) {
  for (const pg of layout.pages) {
    const w = pg.widgets.find((x) => x.id === wid);
    if (w && w.type === 'slideshow') return { folder: (w.props || {}).folder, sub: !!(w.props || {}).subfolders };
  }
  return null;
}

// GET /photos/<wid>/list   and   GET /photos/<wid>/<n>   (with ?k=KEY)
function handle(req, res, url, layout, send) {
  if (url.searchParams.get('k') !== KEY) return send(res, 403, { error: 'not allowed' });
  const parts = url.pathname.split('/').filter(Boolean); // ['photos', wid, what]
  const wf = widgetFolder(layout, decodeURIComponent(parts[1] || ''));
  if (!wf) return send(res, 404, { error: 'no slideshow' });
  const files = scan(wf.folder, wf.sub);
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (parts[2] === 'list') {
    return send(res, 200, { count: files.length, names: files.map((f) => path.basename(f, path.extname(f))) }, cors);
  }
  const f = files[Number(parts[2])];
  if (!f) return send(res, 404, { error: 'no photo' });
  fs.stat(f, (err, st) => {
    if (err) return send(res, 404, { error: 'no photo' });
    res.writeHead(200, Object.assign({ 'Content-Type': EXT[path.extname(f).toLowerCase()], 'Content-Length': st.size, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' }, cors));
    fs.createReadStream(f).pipe(res);
  });
}

// Designer helper: how many photos a folder has.
function info(folder, sub) {
  const f = String(folder || '').trim();
  if (!f) return { ok: false, count: 0, error: 'No folder set' };
  try { if (!fs.statSync(f).isDirectory()) return { ok: false, count: 0, error: 'Not a folder' }; } catch (_) { return { ok: false, count: 0, error: 'Folder not found' }; }
  cache.delete(f + '|' + !!sub);
  const files = scan(f, sub);
  return { ok: true, count: files.length, sample: files.slice(0, 3).map((x) => path.basename(x)) };
}

// Opens the system folder picker on this computer (Windows / macOS / Linux with zenity).
function pickFolder() {
  return new Promise((resolve) => {
    const done = (err, out) => resolve(err ? '' : String(out || '').trim());
    if (process.platform === 'win32') {
      const ps = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Choose a folder of photos for Phone Dock'; $f.ShowNewFolderButton = $false; " +
        "$o = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if ($f.ShowDialog($o) -eq 'OK') { [Console]::Out.Write($f.SelectedPath) }";
      execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true, timeout: 300000 }, done);
    } else if (process.platform === 'darwin') {
      execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose a folder of photos for Phone Dock")'], { timeout: 300000 }, done);
    } else {
      execFile('zenity', ['--file-selection', '--directory', '--title=Choose a folder of photos for Phone Dock'], { timeout: 300000 }, done);
    }
  });
}

module.exports = { KEY, handle, info, pickFolder };
