'use strict';
// Finds installed browsers (and Chromium profiles) so buttons and links can
// open in a specific browser/profile, e.g. Brave "Person 2" for a second Gmail.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const plat = process.platform;
const H = os.homedir();
const LAD = process.env.LOCALAPPDATA || path.join(H, 'AppData', 'Local');
const PF = process.env.ProgramFiles || 'C:\\Program Files';
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

// id -> { name, exe candidates, user-data dir (Chromium profiles), mac app name }
const KNOWN = {
  brave: {
    name: 'Brave',
    win: [path.join(PF, 'BraveSoftware/Brave-Browser/Application/brave.exe'), path.join(PF86, 'BraveSoftware/Brave-Browser/Application/brave.exe'), path.join(LAD, 'BraveSoftware/Brave-Browser/Application/brave.exe')],
    linux: ['/usr/bin/brave-browser', '/usr/bin/brave', '/snap/bin/brave', '/opt/brave.com/brave/brave'],
    mac: 'Brave Browser',
    data: { win32: path.join(LAD, 'BraveSoftware/Brave-Browser/User Data'), darwin: path.join(H, 'Library/Application Support/BraveSoftware/Brave-Browser'), linux: path.join(H, '.config/BraveSoftware/Brave-Browser') }
  },
  chrome: {
    name: 'Google Chrome',
    win: [path.join(PF, 'Google/Chrome/Application/chrome.exe'), path.join(PF86, 'Google/Chrome/Application/chrome.exe'), path.join(LAD, 'Google/Chrome/Application/chrome.exe')],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
    mac: 'Google Chrome',
    data: { win32: path.join(LAD, 'Google/Chrome/User Data'), darwin: path.join(H, 'Library/Application Support/Google/Chrome'), linux: path.join(H, '.config/google-chrome') }
  },
  edge: {
    name: 'Microsoft Edge',
    win: [path.join(PF86, 'Microsoft/Edge/Application/msedge.exe'), path.join(PF, 'Microsoft/Edge/Application/msedge.exe')],
    linux: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    mac: 'Microsoft Edge',
    data: { win32: path.join(LAD, 'Microsoft/Edge/User Data'), darwin: path.join(H, 'Library/Application Support/Microsoft Edge'), linux: path.join(H, '.config/microsoft-edge') }
  },
  firefox: {
    name: 'Firefox',
    win: [path.join(PF, 'Mozilla Firefox/firefox.exe'), path.join(PF86, 'Mozilla Firefox/firefox.exe')],
    linux: ['/usr/bin/firefox', '/snap/bin/firefox'],
    mac: 'Firefox',
    data: null
  }
};

function exePath(b) {
  if (plat === 'darwin') {
    const app = `/Applications/${b.mac}.app`;
    return fs.existsSync(app) ? app : null;
  }
  return (plat === 'win32' ? b.win : b.linux).find((p) => fs.existsSync(p)) || null;
}

function profiles(b) {
  const dir = b.data && b.data[plat];
  if (!dir) return [];
  try {
    const ls = JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8'));
    const cache = (ls.profile && ls.profile.info_cache) || {};
    return Object.entries(cache).map(([d, v]) => ({ dir: d, name: v.name || d, email: v.user_name || '' }));
  } catch (_) { return []; }
}

// List for the designer: [{ id, name, profiles: [{dir, name, email}] }]
function list() {
  const out = [];
  for (const [id, b] of Object.entries(KNOWN)) {
    if (exePath(b)) out.push({ id, name: b.name, profiles: profiles(b) });
  }
  return out;
}

// Open url (may be empty = just start the browser) in a browser/profile.
function open(browserId, url, profile) {
  const b = KNOWN[browserId];
  if (!b) throw new Error('Unknown browser ' + browserId);
  const exe = exePath(b);
  if (!exe) throw new Error(b.name + ' is not installed');
  const args = [];
  if (profile && b.data) args.push('--profile-directory=' + profile);
  if (url) args.push(url);
  return new Promise((resolve, reject) => {
    const p = plat === 'darwin'
      ? spawn('open', ['-na', exe, ...(args.length ? ['--args', ...args] : [])], { detached: true, stdio: 'ignore' })
      : spawn(exe, args, { detached: true, stdio: 'ignore' });
    p.once('error', reject);
    p.once('spawn', () => { p.unref(); resolve(); });
  });
}

module.exports = { list, open };
