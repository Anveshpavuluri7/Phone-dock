'use strict';
// Persistent JSON storage in ~/.phonedock (override with PHONEDOCK_HOME).
// Writes are debounced and atomic (write temp file, then rename).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { defaultConfig, defaultState } = require('./defaults');

const HOME = process.env.PHONEDOCK_HOME || path.join(os.homedir(), '.phonedock');
fs.mkdirSync(HOME, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      // Keep a copy of a corrupt file instead of silently losing it.
      try { fs.copyFileSync(file, file + '.corrupt-' + Date.now()); } catch (_) {}
      console.warn('[store] could not read', file, '-', e.message);
    }
    return fallback;
  }
}

function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

class JsonFile {
  constructor(name, defaults) {
    this.file = path.join(HOME, name);
    const loaded = readJson(this.file, null);
    this.data = loaded ? mergeDefaults(loaded, defaults()) : defaults();
    this._timer = null;
    if (!loaded) this.saveNow();
  }
  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.saveNow(), 300);
  }
  saveNow() {
    clearTimeout(this._timer);
    try { writeJsonAtomic(this.file, this.data); } catch (e) { console.error('[store] save failed', this.file, e.message); }
  }
}

// Fill in keys that were added in newer versions, without overwriting user data.
function mergeDefaults(obj, defs) {
  if (Array.isArray(defs) || typeof defs !== 'object' || defs === null) return obj;
  for (const k of Object.keys(defs)) {
    if (!(k in obj)) obj[k] = defs[k];
    else if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) mergeDefaults(obj[k], defs[k]);
  }
  return obj;
}

const config = new JsonFile('config.json', defaultConfig);
const state = new JsonFile('state.json', defaultState);

if (!config.data.secrets.webhook) {
  config.data.secrets.webhook = crypto.randomBytes(18).toString('base64url');
  config.saveNow();
}

module.exports = { HOME, config, state };
