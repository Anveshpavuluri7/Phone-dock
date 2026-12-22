'use strict';
// AI coding session info, read from local files only:
//   Claude Code: ~/.claude/projects/**/*.jsonl  (token usage per message)
//   Codex CLI:   ~/.codex/sessions/**/rollout-*.jsonl  (token_count + rate_limits events)
//   Anything else: POST /hook/ai, and Claude Code hooks via POST /hook/claude.
// Files are read incrementally (only new bytes) and nothing leaves the machine.
const fs = require('fs');
const path = require('path');
const os = require('os');
const hub = require('../hub');
const { config } = require('../store');

const WINDOW_MS = 7 * 86400000;
const BLOCK_MS = 5 * 3600000;
const ACTIVE_MS = 10 * 60000;

const files = new Map(); // path -> { offset, tail }
const claude = { entries: [], seen: new Set(), sessions: new Map() };
const codex = { sessions: new Map(), limits: null, limitsTs: 0 };
const external = new Map(); // key -> session reported by hooks
const hookStatus = new Map(); // sessionId -> { status, message, ts }

function claudeDir() {
  const c = config.data.providers.ai.claude;
  return c.dir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}
function codexDir() {
  const c = config.data.providers.ai.codex;
  return c.dir || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

async function walk(dir, depth, filter, out) {
  let items;
  try { items = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory() && depth > 0) await walk(p, depth - 1, filter, out);
    else if (it.isFile() && filter(it.name)) out.push(p);
  }
  return out;
}

// Read only bytes appended since last time; return complete new lines.
async function newLines(file) {
  let st;
  try { st = await fs.promises.stat(file); } catch (_) { return []; }
  let rec = files.get(file);
  if (!rec) {
    if (Date.now() - st.mtimeMs > WINDOW_MS) { files.set(file, { offset: st.size, tail: '' }); return []; }
    rec = { offset: 0, tail: '' };
    files.set(file, rec);
  }
  if (st.size < rec.offset) { rec.offset = 0; rec.tail = ''; } // truncated / rewritten
  if (st.size === rec.offset) return [];
  const fh = await fs.promises.open(file, 'r');
  try {
    const len = st.size - rec.offset;
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, rec.offset);
    rec.offset = st.size;
    const text = rec.tail + buf.toString('utf8');
    const lines = text.split('\n');
    rec.tail = lines.pop();
    return lines;
  } finally {
    await fh.close();
  }
}

function claudeSession(id) {
  let s = claude.sessions.get(id);
  if (!s) { s = { tool: 'Claude Code', id, title: '', project: '', model: '', tokens: 0, lastActivity: 0, lastType: '' }; claude.sessions.set(id, s); }
  return s;
}

async function scanClaude() {
  const root = path.join(claudeDir(), 'projects');
  const list = await walk(root, 3, (n) => n.endsWith('.jsonl'), []);
  for (const f of list) {
    for (const line of await newLines(f)) {
      if (!line) continue;
      let j;
      try { j = JSON.parse(line); } catch (_) { continue; }
      const sid = j.sessionId;
      if (!sid) continue;
      if (j.type === 'custom-title' && j.customTitle) { claudeSession(sid).title = String(j.customTitle).slice(0, 80); continue; }
      if (j.type !== 'user' && j.type !== 'assistant') continue;
      const ts = Date.parse(j.timestamp) || 0;
      const s = claudeSession(sid);
      if (j.isSidechain) { if (ts > s.lastActivity) s.lastActivity = ts; } // subagent activity counts as activity
      if (j.cwd) s.project = path.basename(j.cwd);
      if (ts >= s.lastActivity) { s.lastActivity = ts; s.lastType = j.type; }
      const m = j.message;
      if (j.type === 'assistant' && m && m.usage) {
        const key = (m.id || '') + ':' + (j.requestId || '');
        if (m.id && claude.seen.has(key)) continue; // one message is logged once per content block
        claude.seen.add(key);
        const u = m.usage;
        const e = {
          ts, sid, model: m.model || '',
          input: u.input_tokens || 0, output: u.output_tokens || 0,
          cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0
        };
        if (m.model && !m.model.startsWith('<')) s.model = m.model;
        s.tokens += e.input + e.output + e.cacheWrite;
        if (ts > Date.now() - WINDOW_MS) claude.entries.push(e);
      }
    }
  }
  const cutoff = Date.now() - WINDOW_MS;
  claude.entries = claude.entries.filter((e) => e.ts >= cutoff);
  if (claude.seen.size > 200000) claude.seen = new Set([...claude.seen].slice(-50000));
}

async function scanCodex() {
  const root = path.join(codexDir(), 'sessions');
  const list = await walk(root, 4, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl'), []);
  for (const f of list) {
    const key = path.basename(f, '.jsonl');
    for (const line of await newLines(f)) {
      if (!line) continue;
      let j;
      try { j = JSON.parse(line); } catch (_) { continue; }
      const ts = Date.parse(j.timestamp) || 0;
      let s = codex.sessions.get(key);
      if (!s) { s = { tool: 'Codex', id: key, title: '', project: '', model: '', tokens: 0, lastActivity: 0 }; codex.sessions.set(key, s); }
      if (ts > s.lastActivity) s.lastActivity = ts;
      const p = j.payload || {};
      if (j.type === 'session_meta' && p.cwd) s.project = path.basename(p.cwd);
      if (j.type === 'turn_context' && p.model) s.model = p.model;
      if (p.type === 'token_count') {
        const tot = p.info && p.info.total_token_usage;
        if (tot) s.tokens = tot.total_tokens || (tot.input_tokens || 0) + (tot.output_tokens || 0);
        if (p.rate_limits && ts >= codex.limitsTs) { codex.limits = p.rate_limits; codex.limitsTs = ts; }
      }
    }
  }
}

// Same idea as ccusage "blocks": a 5h window that starts at the hour of the first message.
function currentClaudeBlock() {
  const es = claude.entries.slice().sort((a, b) => a.ts - b.ts);
  let start = null, last = null, items = [];
  for (const e of es) {
    if (start == null || e.ts - start >= BLOCK_MS || e.ts - last >= BLOCK_MS) {
      const d = new Date(e.ts); d.setMinutes(0, 0, 0);
      start = d.getTime(); items = [];
    }
    items.push(e); last = e.ts;
  }
  const now = Date.now();
  if (start == null || now - start >= BLOCK_MS) return null;
  const tokens = items.reduce((a, e) => a + e.input + e.output + e.cacheWrite, 0);
  const mins = Math.max(1, (now - start) / 60000);
  return { start, end: start + BLOCK_MS, tokens, cacheRead: items.reduce((a, e) => a + e.cacheRead, 0), messages: items.length, burnPerMin: Math.round(tokens / mins) };
}

function codexQuotas() {
  const l = codex.limits;
  if (!l) return [];
  const out = [];
  for (const [k, v] of Object.entries(l)) {
    if (!v || typeof v !== 'object' || v.used_percent == null) continue;
    const win = v.window_minutes;
    const label = win ? (win >= 1440 ? `${Math.round(win / 1440)}d` : `${Math.round(win / 60)}h`) : k;
    let resetsAt = null;
    if (v.resets_at) resetsAt = v.resets_at > 1e12 ? v.resets_at : v.resets_at * 1000;
    else if (v.resets_in_seconds != null) resetsAt = codex.limitsTs + v.resets_in_seconds * 1000;
    out.push({ tool: 'Codex', label: `${label} limit`, percent: Math.round(v.used_percent), resetsAt });
  }
  return out;
}

function compute() {
  const now = Date.now();
  const block = config.data.providers.ai.claude.enabled ? currentClaudeBlock() : null;
  const budget = Number(config.data.providers.ai.claude.tokenBudget5h) || 0;
  const quotas = [];
  if (block) quotas.push({ tool: 'Claude Code', label: '5h block', used: block.tokens, limit: budget || null, percent: budget ? Math.min(100, Math.round((block.tokens / budget) * 100)) : null, resetsAt: block.end, burnPerMin: block.burnPerMin });
  quotas.push(...codexQuotas());
  for (const s of external.values()) if (s.quota) quotas.push(Object.assign({ tool: s.tool }, s.quota));

  const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
  const today = claude.entries.filter((e) => e.ts >= startOfDay.getTime());
  const sum = (arr) => arr.reduce((a, e) => a + e.input + e.output + e.cacheWrite, 0);
  const byModel = {};
  for (const e of today) byModel[e.model] = (byModel[e.model] || 0) + e.input + e.output + e.cacheWrite;

  const sessions = [];
  const addSession = (s) => {
    const hs = hookStatus.get(s.id);
    let status = now - s.lastActivity < ACTIVE_MS ? 'active' : 'idle';
    let message = '';
    if (hs && hs.ts >= s.lastActivity - 2000) { status = hs.status; message = hs.message; }
    else if (status === 'active' && now - s.lastActivity < 45000 && s.lastType === 'user') status = 'working';
    if (status === 'ended') return;
    sessions.push({ tool: s.tool, id: s.id, title: s.title, project: s.project, model: s.model, tokens: s.tokens, lastActivity: s.lastActivity, status, message });
  };
  for (const s of claude.sessions.values()) if (now - s.lastActivity < 24 * 3600000) addSession(s);
  for (const s of codex.sessions.values()) if (now - s.lastActivity < 24 * 3600000) addSession(s);
  for (const s of external.values()) if (now - (s.lastActivity || 0) < 24 * 3600000) sessions.push(s);
  // Hook-only sessions (e.g. transcript dir not readable)
  for (const [sid, hs] of hookStatus) {
    if (!claude.sessions.has(sid) && !codex.sessions.has(sid) && now - hs.ts < 6 * 3600000 && hs.status !== 'ended') {
      sessions.push({ tool: hs.tool || 'Claude Code', id: sid, title: '', project: hs.project || '', model: '', tokens: 0, lastActivity: hs.ts, status: hs.status, message: hs.message });
    }
  }
  const rank = { attention: 0, working: 1, active: 2, done: 3, idle: 4 };
  sessions.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || b.lastActivity - a.lastActivity);

  hub.setData('ai', {
    ts: now,
    quotas,
    block,
    today: { tokens: sum(today), messages: today.length, byModel },
    week: { tokens: sum(claude.entries), messages: claude.entries.length },
    sessions: sessions.slice(0, 30),
    attention: sessions.filter((s) => s.status === 'attention').length
  });
}

async function refresh() {
  const c = config.data.providers.ai;
  try {
    if (c.claude.enabled) await scanClaude();
    if (c.codex.enabled) await scanCodex();
  } catch (e) {
    console.warn('[ai]', e.message);
  }
  compute();
}

// Claude Code hook payloads (hook_event_name, session_id, cwd, message, ...).
function handleClaudeHook(body) {
  const ev = body.hook_event_name || body.event || '';
  const sid = body.session_id || body.sessionId || 'claude';
  const project = body.cwd ? path.basename(body.cwd) : '';
  const prev = hookStatus.get(sid) || {};
  let status = prev.status || 'active';
  let message = '';
  let event = null;
  switch (ev) {
    case 'Notification': status = 'attention'; message = body.message || 'Needs your input'; event = 'ai.attention'; break;
    case 'PermissionRequest': status = 'attention'; message = `Permission: ${body.tool_name || 'tool use'}`; event = 'ai.attention'; break;
    case 'Stop': status = 'done'; message = 'Finished'; event = 'ai.done'; break;
    case 'SubagentStop': return { ok: true };
    case 'SessionEnd': status = 'ended'; break;
    case 'UserPromptSubmit': case 'PreToolUse': case 'PostToolUse': case 'SessionStart': status = 'working'; break;
    default: status = 'active';
  }
  hookStatus.set(sid, { status, message, ts: Date.now(), project, tool: 'Claude Code' });
  if (event) hub.emit('event', event, { tool: 'Claude Code', session: sid, project, message, hook: ev });
  compute();
  return { ok: true };
}

// Generic reporter: { tool, session, project, status, message, title, tokens, quota:{label, percent, resetsAt} }
function handleGeneric(body) {
  const tool = String(body.tool || 'AI').slice(0, 40);
  const sid = String(body.session || body.id || tool).slice(0, 80);
  const status = ['attention', 'working', 'active', 'done', 'idle', 'ended'].includes(body.status) ? body.status : 'active';
  const key = tool + ':' + sid;
  if (status === 'ended') external.delete(key);
  else external.set(key, {
    tool, id: sid, title: String(body.title || '').slice(0, 80), project: String(body.project || '').slice(0, 60),
    model: String(body.model || ''), tokens: Number(body.tokens) || 0, lastActivity: Date.now(), status,
    message: String(body.message || '').slice(0, 200), quota: body.quota && typeof body.quota === 'object' ? body.quota : null
  });
  if (status === 'attention') hub.emit('event', 'ai.attention', { tool, session: sid, project: body.project || '', message: body.message || 'Needs attention' });
  if (status === 'done') hub.emit('event', 'ai.done', { tool, session: sid, project: body.project || '', message: body.message || 'Finished' });
  compute();
  return { ok: true };
}

function start() {
  refresh();
  setInterval(refresh, 10000);
}

module.exports = { start, refresh, handleClaudeHook, handleGeneric };
