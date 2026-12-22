'use strict';
const os = require('os');

const w = (id, type, x, y, wd, h, props = {}) => ({ id, type, x, y, w: wd, h, props });

function defaultLayout() {
  return {
    orientation: 'landscape',
    grid: { cols: 12, rows: 6, gap: 8 },
    theme: { bg: '#0b0d12', card: '#151922', text: '#e8ecf4', muted: '#8b93a7', accent: '#7c9cff', radius: 14, font: 'system' },
    pages: [
      {
        id: 'home', name: 'Home',
        widgets: [
          w('w_clock', 'clock', 0, 0, 4, 2, { seconds: false, h24: false, showDate: true }),
          w('w_weather', 'weather', 4, 0, 4, 2, {}),
          w('w_media', 'nowplaying', 8, 0, 4, 3, {}),
          w('w_cpu', 'cpu', 0, 2, 2, 2, {}),
          w('w_mem', 'memory', 2, 2, 2, 2, {}),
          w('w_net', 'network', 4, 2, 4, 2, {}),
          w('w_vol', 'volume', 8, 3, 4, 1, {}),
          w('w_btns', 'buttons', 0, 4, 8, 2, { actions: ['a_browser', 'a_terminal', 'a_lock', 'a_mute'] }),
          w('w_nav', 'pagenav', 8, 4, 4, 2, {})
        ]
      },
      {
        id: 'ai', name: 'AI',
        widgets: [
          w('w_aiu', 'aiusage', 0, 0, 4, 3, {}),
          w('w_ais', 'aisessions', 4, 0, 8, 4, {}),
          w('w_feed', 'alerts', 0, 3, 4, 3, {}),
          w('w_clock2', 'clock', 4, 4, 4, 2, { seconds: true, showDate: false }),
          w('w_nav2', 'pagenav', 8, 4, 4, 2, {})
        ]
      },
      {
        id: 'focus', name: 'Focus',
        widgets: [
          w('w_pomo', 'pomodoro', 0, 0, 4, 3, {}),
          w('w_timer', 'timer', 0, 3, 4, 3, { presets: [5, 10, 25] }),
          w('w_check', 'checklist', 4, 0, 4, 4, { title: 'Today' }),
          w('w_notes', 'notes', 8, 0, 4, 4, { title: 'Notes' }),
          w('w_agenda', 'agenda', 4, 4, 4, 2, {}),
          w('w_nav3', 'pagenav', 8, 4, 4, 2, {})
        ]
      }
    ]
  };
}

function defaultConfig() {
  return {
    version: 1,
    server: { name: os.hostname(), port: 47810, wifi: true, discovery: true, adbPath: '' },
    secrets: { webhook: '' },
    devices: {},
    layout: defaultLayout(),
    actions: [
      { id: 'a_browser', name: 'Browser', icon: '🌐', type: 'open_url', value: 'https://duckduckgo.com' },
      { id: 'a_terminal', name: 'Terminal', icon: '⌨️', type: 'terminal', value: '' },
      { id: 'a_lock', name: 'Lock PC', icon: '🔒', type: 'system', value: 'lock' },
      { id: 'a_mute', name: 'Mute', icon: '🔇', type: 'system', value: 'mute' }
    ],
    rules: [
      {
        id: 'r_ai_attention', name: 'AI needs attention → buzz + AI page', enabled: true, cooldownSec: 5,
        when: { event: 'ai.attention' },
        then: [
          { type: 'goto', page: 'ai' },
          { type: 'alert', title: '{{tool}} needs you', body: '{{message}}', level: 'warn', vibrate: 'attention' }
        ]
      },
      {
        id: 'r_ai_done', name: 'AI finished → short buzz', enabled: true, cooldownSec: 5,
        when: { event: 'ai.done' },
        then: [{ type: 'alert', title: '{{tool}} finished', body: '{{project}}', level: 'info', vibrate: 'short', ttl: 8 }]
      },
      {
        id: 'r_cpu_hot', name: 'CPU above 90% for 30s', enabled: false, cooldownSec: 300,
        when: { event: 'stat', metric: 'cpu', op: '>', value: 90, forSec: 30 },
        then: [{ type: 'alert', title: 'CPU is busy', body: 'CPU at {{value}}%', level: 'warn', vibrate: 'short' }]
      },
      {
        id: 'r_timer', name: 'Timer done → buzz', enabled: true, cooldownSec: 1,
        when: { event: 'timer.done' },
        then: [{ type: 'alert', title: '{{label}} done', body: '', level: 'info', vibrate: 'long' }]
      }
    ],
    providers: {
      stats: { enabled: true, intervalSec: 2 },
      media: { enabled: true },
      weather: { enabled: false, label: '', lat: null, lon: null, units: 'celsius' },
      calendar: { sources: [], days: 14 },
      ai: {
        claude: { enabled: true, dir: '', tokenBudget5h: 0 },
        codex: { enabled: true, dir: '' }
      }
    }
  };
}

function defaultState() {
  return { notes: {}, checklists: {}, timers: {}, alerts: [], push: {} };
}

module.exports = { defaultConfig, defaultState, defaultLayout };
