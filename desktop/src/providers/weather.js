'use strict';
// Weather from Open-Meteo (free, no account, no API key). Optional: disabled
// until a location is set. The only data sent is the latitude/longitude.
const hub = require('../hub');
const { config } = require('../store');

let timer = null;

async function fetchJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'PhoneDock/1.0' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function refresh() {
  const c = config.data.providers.weather;
  if (!c.enabled || c.lat == null || c.lon == null) {
    hub.setData('weather', { configured: false });
    return;
  }
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  u.searchParams.set('latitude', c.lat);
  u.searchParams.set('longitude', c.lon);
  u.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day');
  u.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset');
  u.searchParams.set('hourly', 'temperature_2m,weather_code');
  u.searchParams.set('forecast_hours', '12');
  u.searchParams.set('forecast_days', '6');
  u.searchParams.set('timezone', 'auto');
  if (c.units === 'fahrenheit') { u.searchParams.set('temperature_unit', 'fahrenheit'); u.searchParams.set('wind_speed_unit', 'mph'); }
  try {
    const j = await fetchJson(u.toString());
    const d = j.daily || {};
    const h = j.hourly || {};
    hub.setData('weather', {
      configured: true, label: c.label, units: c.units === 'fahrenheit' ? '°F' : '°C', windUnit: c.units === 'fahrenheit' ? 'mph' : 'km/h',
      current: {
        temp: j.current.temperature_2m, feels: j.current.apparent_temperature, humidity: j.current.relative_humidity_2m,
        wind: j.current.wind_speed_10m, code: j.current.weather_code, isDay: !!j.current.is_day
      },
      daily: (d.time || []).map((t, i) => ({ date: t, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], rain: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null, sunrise: d.sunrise && d.sunrise[i], sunset: d.sunset && d.sunset[i] })),
      hourly: (h.time || []).map((t, i) => ({ time: t, temp: h.temperature_2m[i], code: h.weather_code[i] })),
      ts: Date.now()
    });
  } catch (e) {
    console.warn('[weather]', e.message);
    const prev = hub.data.weather;
    if (prev && prev.configured) hub.setData('weather', Object.assign({}, prev, { stale: true }));
    else hub.setData('weather', { configured: true, error: 'Weather unavailable (offline?)', label: c.label });
  }
}

async function geocode(q) {
  const u = new URL('https://geocoding-api.open-meteo.com/v1/search');
  u.searchParams.set('name', q);
  u.searchParams.set('count', '6');
  u.searchParams.set('format', 'json');
  const j = await fetchJson(u.toString());
  return (j.results || []).map((r) => ({ label: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude }));
}

function start() {
  refresh();
  clearInterval(timer);
  timer = setInterval(refresh, 15 * 60 * 1000);
}

module.exports = { start, refresh, geocode };
