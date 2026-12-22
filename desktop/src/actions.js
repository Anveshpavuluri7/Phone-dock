'use strict';
// PC actions triggered from phone buttons or rules. The phone only sends an
// action ID; what each ID does is defined on the computer, in the designer.
const { spawn } = require('child_process');
const hub = require('./hub');
const { config } = require('./store');
const media = require('./providers/media');
const browsers = require('./browsers');

const plat = process.platform;

function detached(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    let p;
    try {
      p = spawn(cmd, args, Object.assign({ detached: true, stdio: 'ignore', windowsHide: false }, opts));
    } catch (e) { return reject(e); }
    p.once('error', reject);
    p.once('spawn', () => { p.unref(); resolve(); });
  });
}

function openTarget(target) {
  if (plat === 'win32') return detached('rundll32.exe', ['url.dll,FileProtocolHandler', target]);
  if (plat === 'darwin') return detached('open', [target]);
  return detached('xdg-open', [target]);
}

function splitArgs(s) {
  if (Array.isArray(s)) return s.map(String);
  if (!s) return [];
  const out = [];
  String(s).replace(/"([^"]*)"|'([^']*)'|(\S+)/g, (_, a, b, c) => { out.push(a ?? b ?? c); return ''; });
  return out;
}

async function openTerminal(cwd) {
  const opts = cwd ? { cwd } : {};
  if (plat === 'win32') {
    try { return await detached('wt.exe', cwd ? ['-d', cwd] : [], opts); } catch (_) {}
    return detached('cmd.exe', ['/c', 'start', 'cmd.exe'], opts);
  }
  if (plat === 'darwin') return detached('open', ['-a', 'Terminal', cwd || process.env.HOME]);
  for (const t of ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'alacritty', 'kitty', 'xterm']) {
    try { return await detached(t, [], opts); } catch (_) {}
  }
  throw new Error('No terminal emulator found');
}

async function system(what) {
  if (['mute', 'volup', 'voldown', 'playpause', 'next', 'prev'].includes(what)) return media.control(what);
  if (what === 'lock') {
    if (plat === 'win32') return detached('rundll32.exe', ['user32.dll,LockWorkStation']);
    if (plat === 'darwin') return detached('pmset', ['displaysleepnow']);
    try { return await detached('loginctl', ['lock-session']); } catch (_) { return detached('xdg-screensaver', ['lock']); }
  }
  if (what === 'screenoff') {
    if (plat === 'win32') return detached('powershell.exe', ['-NoProfile', '-Command', '(Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern int SendMessage(int h,int m,int w,int l);\' -Name W -PassThru)::SendMessage(0xffff,0x0112,0xF170,2)'], { windowsHide: true });
    if (plat === 'darwin') return detached('pmset', ['displaysleepnow']);
    return detached('xset', ['dpms', 'force', 'off']);
  }
  throw new Error('Unknown system action: ' + what);
}

async function httpRequest(a) {
  const r = await fetch(a.value, {
    method: a.method || 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: (a.method || 'POST') === 'GET' ? undefined : (a.body || '{}'),
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
}

// Open a website, optionally in a chosen browser + profile. With a browser
// chosen and no URL, it just opens that browser.
async function openLink({ url, browser, profile }) {
  url = String(url || '').trim();
  if (url && !/^[a-z][\w+.-]*:/i.test(url)) url = 'https://' + url; // "youtube.com" -> https://youtube.com
  if (url && !/^(https?|mailto|spotify|steam|vscode|obsidian|slack|discord|zoommtg|ms-[\w-]+):/i.test(url)) throw new Error('URL scheme not allowed');
  if (browser) return browsers.open(browser, url, profile);
  if (!url) throw new Error('No URL set');
  return openTarget(url);
}

async function run(actionId, source = 'phone') {
  const a = config.data.actions.find((x) => x.id === actionId);
  if (!a) throw new Error('Unknown action ' + actionId);
  console.log(`[action] ${a.name} (${a.type}) from ${source}`);
  switch (a.type) {
    case 'open_url': return openLink({ url: a.value, browser: a.browser, profile: a.profile });
    case 'open_path': return openTarget(a.value);
    case 'launch': {
      if (plat === 'darwin' && /\.app\/?$/.test(a.value)) return detached('open', ['-a', a.value, ...(splitArgs(a.args).length ? ['--args', ...splitArgs(a.args)] : [])]);
      return detached(a.value, splitArgs(a.args), a.cwd ? { cwd: a.cwd } : {});
    }
    case 'command': return detached(a.value, [], { shell: true, cwd: a.cwd || undefined, windowsHide: !a.showWindow });
    case 'terminal': return openTerminal(a.value || a.cwd);
    case 'system': return system(a.value);
    case 'http': return httpRequest(a);
    case 'alert': return hub.alert({ title: a.name, body: a.value || '', source: 'action' });
    default: throw new Error('Unknown action type ' + a.type);
  }
}

module.exports = { run, openLink };
