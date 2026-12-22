'use strict';
const os = require('os');
const crypto = require('crypto');

function lanInterfaces() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const a of ifs[name] || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // link-local, not useful
      out.push({ name, address: a.address, netmask: a.netmask, broadcast: broadcastOf(a.address, a.netmask) });
    }
  }
  return out;
}

function broadcastOf(ip, mask) {
  const i = ip.split('.').map(Number);
  const m = mask.split('.').map(Number);
  return i.map((b, k) => (b | (~m[k] & 255)) & 255).join('.');
}

function isLoopback(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.');
}

// Host header check: guards admin routes against DNS-rebinding attacks.
function isLocalHostHeader(host) {
  if (!host) return false;
  const h = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function id(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

function token() {
  return crypto.randomBytes(24).toString('base64url');
}

function safeEqual(a, b) {
  const A = Buffer.from(String(a || ''));
  const B = Buffer.from(String(b || ''));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

function getPath(obj, path) {
  if (!path) return obj;
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

// "{{a.b}}" templating used by rules. Missing values become empty strings.
function render(tpl, ctx) {
  if (typeof tpl !== 'string') return tpl;
  return tpl.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (_, p) => {
    const v = getPath(ctx, p);
    if (v == null) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseJsonLoose(text) {
  if (!text) return {};
  try { return JSON.parse(text); } catch (_) {}
  // Accept form-encoded bodies too (handy for simple webhook senders).
  try { return Object.fromEntries(new URLSearchParams(text)); } catch (_) {}
  return { text };
}

module.exports = { lanInterfaces, isLoopback, isLocalHostHeader, id, token, safeEqual, getPath, render, readBody, parseJsonLoose };
