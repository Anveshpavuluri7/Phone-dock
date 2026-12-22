'use strict';
// Now-playing info + media/volume control.
//   Windows: persistent PowerShell helper using GlobalSystemMediaTransportControls.
//   Linux:   playerctl (MPRIS) + pactl/amixer for volume.
//   macOS:   osascript (Spotify / Music) + system volume.
const { spawn, execFile } = require('child_process');
const path = require('path');
const readline = require('readline');
const hub = require('../hub');
const { config } = require('../store');

let winHelper = null;

function startWindows() {
  const script = path.join(__dirname, '..', 'scripts', 'media-win.ps1');
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
  winHelper = p;
  readline.createInterface({ input: p.stdout }).on('line', (line) => {
    try {
      const m = JSON.parse(line);
      hub.setData('media', normalize(m));
    } catch (_) {}
  });
  p.stderr.on('data', () => {});
  p.on('exit', () => {
    winHelper = null;
    setTimeout(startWindows, 5000); // restart if it dies
  });
}

function normalize(m) {
  if (!m || !m.active) return { active: false, available: m ? m.available !== false : false, ts: Date.now() };
  let app = m.app || '';
  app = app.replace(/\.exe$/i, '').split('!').pop().split('.').pop();
  return {
    active: true, available: true, app,
    title: m.title || '', artist: m.artist || '', album: m.album || '',
    status: m.status || 'unknown', position: Number(m.position) || 0, duration: Number(m.duration) || 0,
    ts: Date.now()
  };
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 4000, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

async function pollLinux() {
  const out = await run('playerctl', ['metadata', '--format', '{{status}}\t{{artist}}\t{{title}}\t{{album}}\t{{position}}\t{{mpris:length}}\t{{playerName}}']);
  if (out == null) return hub.setData('media', { active: false, available: false, reason: 'Install playerctl for media info', ts: Date.now() });
  const [status, artist, title, album, pos, len, app] = out.trim().split('\t');
  if (!title && !artist) return hub.setData('media', { active: false, available: true, ts: Date.now() });
  hub.setData('media', normalize({ active: true, app, title, artist, album, status: (status || '').toLowerCase(), position: Math.round((+pos || 0) / 1e6), duration: Math.round((+len || 0) / 1e6) }));
}

const MAC_SCRIPT = `
on run
  set out to ""
  repeat with appName in {"Spotify", "Music"}
    if application appName is running then
      tell application appName
        if player state is playing or player state is paused then
          set t to current track
          set d to duration of t
          if appName is "Spotify" then set d to d / 1000
          set out to appName & tab & (player state as text) & tab & (artist of t) & tab & (name of t) & tab & (album of t) & tab & (player position as text) & tab & (d as text)
          exit repeat
        end if
      end tell
    end if
  end repeat
  return out
end run`;

async function pollMac() {
  const out = await run('osascript', ['-e', MAC_SCRIPT]);
  if (!out || !out.trim()) return hub.setData('media', { active: false, available: true, ts: Date.now() });
  const [app, status, artist, title, album, pos, len] = out.trim().split('\t');
  hub.setData('media', normalize({ active: true, app, status, artist, title, album, position: Math.round(parseFloat(pos) || 0), duration: Math.round(parseFloat(len) || 0) }));
}

// cmd: playpause | next | prev | volup | voldown | mute
async function control(cmd) {
  const ok = ['playpause', 'next', 'prev', 'stop', 'volup', 'voldown', 'mute'];
  if (!ok.includes(cmd)) return;
  const plat = process.platform;
  if (plat === 'win32') {
    if (!winHelper) return;
    const isVol = cmd.startsWith('vol') || cmd === 'mute';
    winHelper.stdin.write((isVol ? 'key:' + cmd : cmd) + '\n');
  } else if (plat === 'linux') {
    const map = { playpause: 'play-pause', next: 'next', prev: 'previous', stop: 'stop' };
    if (map[cmd]) await run('playerctl', [map[cmd]]);
    else {
      const pa = { volup: ['set-sink-volume', '@DEFAULT_SINK@', '+5%'], voldown: ['set-sink-volume', '@DEFAULT_SINK@', '-5%'], mute: ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'] }[cmd];
      if ((await run('pactl', pa)) == null) {
        await run('amixer', ['-q', 'set', 'Master', cmd === 'mute' ? 'toggle' : cmd === 'volup' ? '5%+' : '5%-']);
      }
    }
    setTimeout(pollLinux, 300);
  } else if (plat === 'darwin') {
    const vol = {
      volup: 'set volume output volume ((output volume of (get volume settings)) + 6)',
      voldown: 'set volume output volume ((output volume of (get volume settings)) - 6)',
      mute: 'set volume output muted (not (output muted of (get volume settings)))'
    }[cmd];
    if (vol) await run('osascript', ['-e', vol]);
    else {
      const verb = { playpause: 'playpause', next: 'next track', prev: 'previous track', stop: 'pause' }[cmd];
      const app = (hub.data.media && hub.data.media.app) || 'Music';
      await run('osascript', ['-e', `tell application "${app === 'Spotify' ? 'Spotify' : 'Music'}" to ${verb}`]);
    }
    setTimeout(pollMac, 300);
  }
}

function start() {
  if (!config.data.providers.media.enabled) return;
  if (process.platform === 'win32') startWindows();
  else if (process.platform === 'linux') { pollLinux(); setInterval(() => hub.clients.size && pollLinux(), 1500); }
  else if (process.platform === 'darwin') { pollMac(); setInterval(() => hub.clients.size && pollMac(), 1500); }
}

module.exports = { start, control };
