// Wettervorhersage von Open-Meteo (kostenlos, ohne Schlüssel). Gesendet werden nur der Ortsname bei der Suche und gerundete Koordinaten.
const get = async (url) => { let r; try { r = await fetch(url); } catch { throw new Error('Der Wetterdienst ist nicht erreichbar'); } if (!r.ok) throw new Error(`Der Wetterdienst meldet Fehler ${r.status}`); return r.json(); };
export const keyOf = (p) => `${p.lat},${p.lon}`;
export async function findPlace(name) {
  const j = await get(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=de&format=json&name=${encodeURIComponent(name)}`);
  return (j.results || []).map((x) => ({ name: x.name, region: [x.admin1, x.country].filter(Boolean).join(', '), lat: +x.latitude.toFixed(2), lon: +x.longitude.toFixed(2) }));
}
// → { at, days: { Tag: [[Stunde, °C, Wettercode, Regen %, Wind kn, Böen kn, Richtung °]] } }
export async function forecast(p) {
  const j = await get(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m,wind_gusts_10m,wind_direction_10m&wind_speed_unit=kn&timezone=auto&forecast_days=16`);
  return { at: Date.now(), days: parse(j) };
}
export function parse(j) {
  const h = j.hourly || {}, days = {};
  (h.time || []).forEach((t, i) => { const row = [+t.slice(11, 13), ...['temperature_2m', 'weather_code', 'precipitation_probability', 'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m'].map((k) => (h[k]?.[i] == null ? null : Math.round(h[k][i])))]; if (row[1] != null) (days[t.slice(0, 10)] ??= []).push(row); });
  return days;
}
const CODE = [[95, '⛈️', 'Gewitter'], [85, '🌨️', 'Schneeschauer'], [80, '🌦️', 'Regenschauer'], [71, '🌨️', 'Schnee'], [61, '🌧️', 'Regen'], [51, '🌦️', 'Nieselregen'], [45, '🌫️', 'Nebel'], [3, '☁️', 'bedeckt'], [1, '⛅', 'leicht bewölkt'], [0, '☀️', 'klar']];
export const sky = (c) => CODE.find(([n]) => c >= n) || CODE.at(-1);
export const compass = (d) => ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
// Zusammenfassung der Stunden von „from“ bis „to“ (Tagsüber: 9–18 Uhr)
export function sum(rows, from = 9, to = 18) {
  const l = (rows || []).filter(([h]) => h >= Math.floor(from) && h <= Math.max(Math.floor(from), Math.ceil(to) - 1)); if (!l.length) return null;
  const col = (k) => l.map((r) => r[k]).filter((v) => v != null), max = (a) => (a.length ? Math.max(...a) : null), wind = col(4), rad = Math.PI / 180;
  const vx = l.reduce((s, r) => s + (r[4] || 0) * Math.sin((r[6] || 0) * rad), 0), vy = l.reduce((s, r) => s + (r[4] || 0) * Math.cos((r[6] || 0) * rad), 0);
  return { tmin: Math.min(...col(1)), tmax: max(col(1)), code: max(col(2)) ?? 0, rain: max(col(3)), wmin: wind.length ? Math.min(...wind) : null, wmax: max(wind), gust: max(col(5)), dir: compass((Math.atan2(vx, vy) / rad + 360) % 360) };
}
// Hinweise für eine Einheit draußen. Nur Hinweise, ob gesegelt wird, entscheiden Trainer und Lage vor Ort.
export function hints(s, sport) {
  if (!s) return []; const out = [], sail = sport === 'sail';
  if (s.code >= 95) out.push('Gewitter möglich'); if (s.gust >= 28 && ['sail', 'row', 'bike'].includes(sport)) out.push(`starke Böen bis ${s.gust} kn`);
  if (sail && s.wmax != null && s.wmax < 4) out.push('kaum Wind'); if (sail && (s.code === 45 || s.code === 48)) out.push('Nebel');
  if (s.tmax >= 30) out.push('Hitze, mehr trinken'); if (sail && s.tmin <= 8) out.push('kalt, warm anziehen'); if (!sail && s.tmin <= -5) out.push('sehr kalt'); return out;
}
