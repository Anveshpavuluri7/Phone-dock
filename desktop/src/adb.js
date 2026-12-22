'use strict';
// USB link via adb. Every few seconds: list devices, and for each authorized
// one run `adb reverse tcp:PORT tcp:PORT` so the phone app can reach the
// companion at 127.0.0.1:PORT over the USB cable. Nothing on the phone is
// modified apart from installing/launching our app when you ask for it.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { config } = require('./store');

const PKG = 'com.phonedock.panel';
let adbPath = null;
let status = { available: false, path: null, devices: [], error: null };
const reversed = new Set();
const listeners = new Set();

function candidates() {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const list = [];
  if (config.data.server.adbPath) list.push(config.data.server.adbPath);
  for (const v of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) if (process.env[v]) list.push(path.join(process.env[v], 'platform-tools', exe));
  const h = os.homedir();
  if (process.platform === 'win32') {
    list.push(path.join(process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'Android', 'Sdk', 'platform-tools', exe));
    list.push('C:\\platform-tools\\adb.exe');
    list.push(path.join(h, 'platform-tools', exe));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Android', 'sdk', 'platform-tools', exe), '/opt/homebrew/bin/adb', '/usr/local/bin/adb');
  } else {
    list.push(path.join(h, 'Android', 'Sdk', 'platform-tools', exe), '/usr/bin/adb', '/usr/local/bin/adb');
  }
  list.push(path.join(__dirname, '..', 'platform-tools', exe));
  return list;
}

function run(args, timeout = 8000) {
  return new Promise((resolve, reject) => {
    execFile(adbPath || 'adb', args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr: String(stderr) })); else resolve(String(stdout));
    });
  });
}

async function locate() {
  for (const c of candidates()) if (c && fs.existsSync(c)) { adbPath = c; return c; }
  // Fall back to PATH
  adbPath = null;
  try { await run(['version'], 4000); adbPath = 'adb'; return 'adb'; } catch (_) { return null; }
}

async function poll() {
  if (!adbPath) await locate();
  if (!adbPath) {
    setStatus({ available: false, path: null, devices: [], error: 'adb not found. Install Android "platform-tools" (see README) or set its path in Settings.' });
    return;
  }
  try {
    const out = await run(['devices', '-l']);
    const port = config.data.server.port;
    const devices = [];
    for (const line of out.split('\n').slice(1)) {
      const m = line.trim().match(/^(\S+)\s+(\S+)(.*)$/);
      if (!m) continue;
      const [, serial, state, rest] = m;
      const model = (rest.match(/model:(\S+)/) || [])[1] || '';
      const d = { serial, state, model: model.replace(/_/g, ' '), reversed: false };
      if (state === 'device') {
        if (!reversed.has(serial)) {
          try { await run(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]); reversed.add(serial); console.log(`[adb] USB link ready for ${d.model || serial}`); }
          catch (e) { d.error = 'adb reverse failed: ' + (e.stderr || e.message).trim(); }
        }
        d.reversed = reversed.has(serial);
      }
      devices.push(d);
    }
    for (const s of [...reversed]) if (!devices.find((d) => d.serial === s && d.state === 'device')) reversed.delete(s);
    setStatus({ available: true, path: adbPath, devices, error: null });
  } catch (e) {
    setStatus({ available: true, path: adbPath, devices: [], error: (e.stderr || e.message).trim() });
  }
}

function setStatus(s) {
  const changed = JSON.stringify(s) !== JSON.stringify(status);
  status = s;
  if (changed) for (const fn of listeners) fn(status);
}

async function installApk(apkPath, serial) {
  if (!fs.existsSync(apkPath)) throw new Error('APK not found: ' + apkPath);
  // -r keeps existing app data when updating; nothing else on the phone is touched.
  const args = serial ? ['-s', serial, 'install', '-r', apkPath] : ['install', '-r', apkPath];
  const out = await run(args, 120000);
  if (!/Success/.test(out)) throw new Error(out.trim());
  return out.trim();
}

async function launchApp(serial) {
  const args = serial ? ['-s', serial] : [];
  return run([...args, 'shell', 'am', 'start', '-n', `${PKG}/.MainActivity`]);
}

function findApk() {
  const roots = [
    path.join(__dirname, '..', '..', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
    path.join(__dirname, '..', '..', 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'),
    path.join(__dirname, '..', 'phonedock.apk'),
    path.join(__dirname, '..', '..', 'phonedock.apk')
  ];
  return roots.find((p) => fs.existsSync(p)) || null;
}

function start() {
  poll();
  setInterval(poll, 3000);
}

module.exports = { start, poll, installApk, launchApp, findApk, getStatus: () => status, onChange: (fn) => listeners.add(fn), resetReverse: () => reversed.clear() };
