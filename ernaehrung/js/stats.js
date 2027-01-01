// Statistik einer einzelnen Aktivität: Messkurven verdichten, Kennzahlen, Diagramme und Strecke. Ohne Zugriff auf Datenbank oder Netz.
const N = 400, num = (x) => typeof x === 'number' && Number.isFinite(x);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const de = (x, d = 0) => x.toLocaleString('de-DE', { maximumFractionDigits: d });
export const clock = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = (x) => String(x).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };

// Tempo so, wie es in der Sportart üblich ist: Laufen min/km, Schwimmen min/100 m, Rudern min/500 m, Segeln Knoten, sonst km/h (v in m/s)
const PACE = { run: [1000, 'min/km'], swim: [100, 'min/100 m'], row: [500, 'min/500 m'] };
export const speedTxt = (v, sport) => { const p = PACE[sport]; return p ? (v > 0.2 ? `${clock(p[0] / v)} ${p[1]}` : 'steht') : sport === 'sail' ? `${de(v * 1.943844, 1)} kn` : `${de(v * 3.6, 1)} km/h`; };
export const distTxt = (m, sport) => (sport === 'sail' ? `${de(m / 1852, 1)} sm` : sport === 'swim' ? `${de(m)} m` : `${de(m / 1000, 2)} km`);

const rad = Math.PI / 180;
function metres(a, b) { const x = (b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), y = (b[0] - a[0]) * rad; return Math.hypot(x, y) * 6371000; }
// Strecke aus GPS, wenn die Quelle keine mitliefert. Kleine Sprünge im Stand zählen nicht.
function track(t, lat, lon) {
  let d = 0, last = null; return t.map((_, i) => { if (!num(lat[i]) || !num(lon[i])) return null; const p = [lat[i], lon[i]]; if (!last) last = p; else { const m = metres(last, p); if (m >= 3) { d += m; last = p; } } return d; });
}
// Zeiten je Kilometer. Pausen der Uhr (Lücke ohne Bewegung) zählen nicht mit.
export function splits(t, dist, hr, step = 1000) {
  const out = []; let T = 0, from = 0, next = step, h = 0, hs = 0, pt = null, pd = null, d0 = null;
  for (let i = 0; i < t.length; i++) {
    if (!num(dist?.[i])) continue; if (pt == null) { pt = t[i]; pd = d0 = dist[i]; continue; }
    const dt = t[i] - pt, dd = dist[i] - pd; if (dt <= 0 || dd < 0) continue;
    const run = dt <= 30 || dd / dt > 0.5 ? dt : 0, d = dist[i] - d0; if (num(hr?.[i])) { h += hr[i] * run; hs += run; }
    while (d >= next && dd > 0) { const at = T + run * (1 - (d - next) / dd); out.push({ m: step, sec: at - from, hr: hs ? Math.round(h / hs) : null }); from = at; next += step; h = hs = 0; }
    T += run; pt = t[i]; pd = dist[i];
  }
  const rest = pd == null ? 0 : pd - d0 - (next - step); if (rest >= 100 && T > from) out.push({ m: rest, sec: T - from, hr: hs ? Math.round(h / hs) : null });
  return out.length > 300 ? [] : out;
}
const KEYS = { hr: 0, v: 2, alt: 1, cad: 0, pow: 0, temp: 1, bb: 0 };
// raw: { t: Sekunden ab Start, hr, v (m/s), dist (m), alt, cad, pow, temp, bb, lat, lon } → höchstens N Punkte je Kurve
export function pack(raw, sport) {
  const t = Array.from(raw.t || []), n = t.length; if (n < 2 || !(t[n - 1] > t[0])) return null;
  const arr = (k) => (raw[k] ? Array.from(raw[k], (x) => (num(x) ? x : null)) : null), lat = arr('lat'), lon = arr('lon'), gps = lat && lon;
  let dist = arr('dist'); if (!dist?.some((x) => x > 0)) dist = gps ? track(t, lat, lon) : null;
  const t0 = t[0], span = t[n - 1] - t0, c = Math.min(N, n), at = t.map((x) => Math.min(c - 1, Math.floor((x - t0) / span * c))), s = {};
  for (const k of Object.keys(KEYS)) {
    const a = arr(k); if (!a) continue; const f = 10 ** KEYS[k], ok = (x) => x != null && (!['hr', 'pow'].includes(k) || x >= 0) && (k !== 'hr' || x > 0), sum = new Array(c).fill(0), cnt = new Array(c).fill(0); let real = 0;
    a.forEach((x, i) => { if (ok(x)) { sum[at[i]] += x; cnt[at[i]]++; if (x) real++; } });
    // Kurve nur, wenn wirklich gemessen wurde
    if (real >= 2) s[k] = sum.map((x, i) => (cnt[i] ? Math.round(x / cnt[i] * f) / f : null));
  }
  if (sport === 'run' && s.cad) { const w = s.cad.filter((x) => x > 0), m = w.reduce((a, x) => a + x, 0) / w.length; if (m < 120) s.cad = s.cad.map((x) => (x == null ? null : x * 2)); } // Uhren zählen nur ein Bein
  let geo; if (gps) { geo = new Array(c).fill(null); lat.forEach((x, i) => { if (x != null && lon[i] != null && (x || lon[i])) geo[at[i]] ??= [+x.toFixed(5), +lon[i].toFixed(5)]; }); const g = geo.filter(Boolean), far = g.some((p) => metres(g[0], p) > 50); if (!far) geo = undefined; }
  const max = (k) => { const a = arr(k)?.filter((x) => x != null); return a?.length ? a.reduce((m, x) => Math.max(m, x), -Infinity) : null; }, mean = (k) => { const a = arr(k)?.filter((x) => x > 0); return a?.length ? a.reduce((m, x) => m + x, 0) / a.length : null; };
  const last = dist?.filter((x) => x != null).at(-1), step = sport === 'run' ? 1000 : sport === 'bike' ? 5000 : 0;
  return { t: Array.from({ length: c }, (_, i) => Math.round(span * (i + 0.5) / c)), s, ...(geo ? { geo } : {}), km: step && dist ? splits(t, dist, arr('hr'), step) : [], sum: { sec: Math.round(span), dist: last > 0 ? Math.round(last) : null, hr: mean('hr') && Math.round(mean('hr')), hrMax: max('hr'), vMax: max('v') } };
}

// Antworten von Intervals.icu → Datensatz für die Anzeige. fit = Werte, die nur in der Originaldatei der Uhr stehen.
export function fromIcu(act, streams, fit, sport) {
  const by = Object.fromEntries((Array.isArray(streams) ? streams : []).map((x) => [x.type, x])), d = (k) => (Array.isArray(by[k]?.data) ? by[k].data : null), t = d('time');
  const p = t ? pack({ t, hr: d('heartrate'), v: d('velocity_smooth'), dist: d('distance'), alt: d('altitude') || d('fixed_altitude'), cad: d('cadence'), pow: d('watts'), temp: d('temp'), lat: d('latlng'), lon: Array.isArray(by.latlng?.data2) ? by.latlng.data2 : null }, sport) : null;
  const a = act || {}, g = (k, lo = 0, hi = 1e9) => (num(a[k]) && a[k] > lo && a[k] < hi ? a[k] : undefined), own = p?.sum || {};
  const sum = { ...own, sec: g('moving_time') || own.sec, all: g('elapsed_time'), dist: g('distance') || g('icu_distance') || own.dist, v: g('average_speed'), vMax: g('max_speed') || own.vMax, hr: g('average_heartrate') || own.hr, hrMax: g('max_heartrate') || own.hrMax, kcal: g('calories'), up: g('total_elevation_gain'), down: g('total_elevation_loss'), cad: g('average_cadence'), pow: g('icu_average_watts'), np: g('icu_weighted_avg_watts'), load: g('icu_training_load'), trimp: g('trimp'), stride: g('average_stride', 0.2, 4), gct: g('average_stance_time', 100, 600), temp: num(a.average_temp) ? a.average_temp : undefined, kg: g('kg_lifted'), dev: a.device_name || undefined };
  if (sport === 'run' && sum.cad < 120) sum.cad *= 2;
  const laps = (Array.isArray(a.icu_intervals) ? a.icu_intervals : []).filter((x) => (x.moving_time || x.elapsed_time) > 0).slice(0, 100).map((x) => ({ rest: x.type === 'RECOVERY', sec: x.moving_time || x.elapsed_time, m: x.distance || null, v: x.average_speed || null, hr: x.average_heartrate || null, pow: x.average_watts || null }));
  return full({ ...(p || { t: [], s: {}, km: [] }), sum: { ...sum, ...fitSum(fit) }, laps: laps.length > 1 ? laps : [], ...(fit?.bb && p ? { bb: fit.bb } : {}) });
}
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && !Number.isNaN(v)));
const full = (d) => ({ ...d, sum: clean(d.sum) });
const fitSum = (f) => clean({ teAer: f?.teAer, teAna: f?.teAna, sweat: f?.sweatMl || null, rec: f?.recoveryMin });
// Werte der Uhr aus einer gelesenen Datei: Trainingseffekt, Erholungszeit, Schweiß, Body Battery
export const fitExtra = (f) => { const b = f.bb ? Array.from(f.bb).filter(num) : []; return { ...(f.summary || {}), ...(b.length ? { bb: [b[0], b.at(-1)] } : {}) }; };
export function fromFile(f, sport) {
  const p = pack({ t: Array.from(f.t, (x) => (x - f.start) / 1000), hr: f.hr, v: Array.from(f.speed, (x) => x / 1.943844), cad: f.cad, temp: f.temp, bb: f.bb, lat: f.lat, lon: f.lon }, sport); if (!p) return null;
  const x = fitExtra(f), cad = p.s.cad?.filter((c) => c > 0); return full({ ...p, laps: [], sum: { ...p.sum, kcal: x.kcal, load: x.load ? Math.round(x.load) : null, cad: cad?.length ? cad.reduce((a, c) => a + c, 0) / cad.length : null, ...fitSum(x) }, ...(x.bb ? { bb: x.bb } : {}) });
}
export const hasData = (d) => !!d && (Object.keys(d.s).length > 0 || d.sum.dist > 0 || d.sum.hr > 0 || d.sum.kcal > 0);

// ---- Anzeige ----
const CH = { hr: ['Puls', '--s4', (v) => `${de(v)}`, 'Schläge/min'], v: ['Tempo', '--s1'], alt: ['Höhe', '--z3', (v) => `${de(v)} m`, 'm'], cad: ['Trittfrequenz', '--s2', (v) => de(v), 'U/min'], pow: ['Leistung', '--s3', (v) => `${de(v)} W`, 'Watt'], temp: ['Temperatur', '--z1', (v) => `${de(v, 1)} °C`, '°C'], bb: ['Body Battery', '--z2', (v) => de(v), 'von 100'] };
const info = (k, sport) => { const [name, color, f, unit] = CH[k]; return { color, name: k === 'cad' && sport === 'run' ? 'Schritte' : k === 'cad' && sport === 'swim' ? 'Züge' : k === 'cad' && sport === 'row' ? 'Schlagzahl' : name, unit: k === 'v' ? PACE[sport]?.[1] || (sport === 'sail' ? 'Knoten' : 'km/h') : k === 'cad' && sport !== 'bike' ? 'pro min' : unit, f: k === 'v' ? (v) => speedTxt(v, sport) : f }; };
export function tiles(d, sport) {
  const s = d.sum, v = s.v || (s.dist && s.sec ? s.dist / s.sec : null), best = sport === 'run' ? d.km.filter((x) => x.m === 1000).sort((a, b) => a.sec - b.sec)[0] : null, cad = info('cad', sport), te = (x) => `${de(x, 1)} von 5`;
  const l = [['Strecke', s.dist && distTxt(s.dist, sport)], [s.all ? 'Zeit in Bewegung' : 'Dauer', s.sec && clock(s.sec)], ['Zeit gesamt', s.all && Math.abs(s.all - s.sec) >= 30 && clock(s.all)], [PACE[sport] ? 'Ø Tempo' : 'Ø Geschwindigkeit', s.dist && v && speedTxt(v, sport)], ['Höchstes Tempo', !PACE[sport] && s.dist && s.vMax && speedTxt(s.vMax, sport)], ['Schnellster Kilometer', best && d.km.length > 1 && `${clock(best.sec)} min`], ['Ø Puls', s.hr && de(s.hr)], ['Höchster Puls', s.hrMax && de(s.hrMax)], ['Kalorien', s.kcal && `${de(s.kcal)} kcal`], ['Bergauf', s.up >= 1 && `${de(s.up)} m`], ['Bergab', s.down >= 1 && `${de(s.down)} m`], [`Ø ${cad.name}`, s.cad && `${de(s.cad)} ${cad.unit}`], ['Schrittlänge', sport === 'run' && s.stride && `${de(s.stride, 2)} m`], ['Bodenkontakt', sport === 'run' && s.gct && `${de(s.gct)} ms`], ['Ø Leistung', s.pow && `${de(s.pow)} W`], ['Gewichtete Leistung', s.np && `${de(s.np)} W`], ['Gewicht bewegt', s.kg && `${de(s.kg)} kg`], ['Belastung', s.load && de(s.load)], ['Trimp', s.trimp && de(s.trimp)], ['Trainingseffekt aerob', s.teAer >= 0 && te(s.teAer)], ['Trainingseffekt anaerob', s.teAna >= 0 && te(s.teAna)], ['Erholungszeit laut Uhr', s.rec && `${de(s.rec / 60)} h`], ['Schweißverlust', s.sweat && `${de(s.sweat / 1000, 1)} l`], ['Body Battery', d.bb && `${d.bb[0]} → ${d.bb[1]}`], ['Temperatur', s.temp != null && `${de(s.temp)} °C`]].filter(([, x]) => x);
  return l.length ? `<dl class="stt">${l.map(([k, x]) => `<div><dt>${k}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl>` : '';
}
const step = (x, l) => l.find((y) => y >= x) || l.at(-1);
const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x || 1)), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const L = 42, R = 6, TOP = 8, BOT = 20, H = 140;
function curve(d, k, sport, W) {
  const v = d.s[k], i = info(k, sport), T = d.t.at(-1) + d.t[0], x = (s) => L + s / T * (W - L - R), val = v.filter((y) => y != null), sorted = [...val].sort((a, b) => a - b), p = k === 'v' && PACE[sport];
  let lo = sorted[0], hi = sorted.at(-1), ticks = [], lab;
  if (p) { // Achse in Minuten; schneller ist oben. Gehpausen laufen unten aus dem Bild.
    const go = sorted.filter((y) => y > 0.3); if (!go.length) return ''; lo = go[Math.floor(go.length * 0.05)] * 0.9; hi = go.at(-1) * 1.03; const a = p[0] / hi, b = p[0] / lo, st = step((b - a) / 3, [5, 10, 15, 30, 60, 120, 300, 600]); for (let y = Math.ceil(a / st) * st; y <= b; y += st) ticks.push(p[0] / y); lab = (y) => clock(p[0] / y);
  } else {
    const f = k === 'v' ? (sport === 'sail' ? 1.943844 : 3.6) : 1; if (['v', 'cad', 'pow'].includes(k)) lo = 0; if (k === 'bb') { lo = 0; hi = 100; } if (hi - lo < (k === 'alt' ? 10 : 1)) hi = lo + (k === 'alt' ? 10 : 1);
    const st = nice((hi - lo) * f / 3); lo = Math.floor(lo * f / st) * st; hi = Math.ceil(hi * f / st) * st; for (let y = lo; y <= hi + st / 9; y += st) ticks.push(y / f); lo /= f; hi /= f; lab = (y) => de(y * f, 1);
  }
  const y = (q) => TOP + (hi - Math.max(lo, Math.min(hi, q))) / (hi - lo) * (H - TOP - BOT); let g = '', path = '', pen = false, area = '', a0 = null;
  for (const q of ticks) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(q).toFixed(1)}" y2="${y(q).toFixed(1)}"/><text x="${L - 6}" y="${(y(q) + 4).toFixed(1)}" text-anchor="end">${lab(q)}</text>`;
  const ts = step(T / 60 / 5, [1, 2, 5, 10, 15, 30, 60, 120, 240, 720]) * 60; for (let s = 0; s <= T; s += ts) if (x(s) < W - 22) g += `<text x="${x(s).toFixed(1)}" y="${H - 4}" text-anchor="middle">${T >= 7200 ? `${Math.floor(s / 3600)}:${String(s / 60 % 60).padStart(2, '0')}` : s / 60}</text>`;
  v.forEach((q, j) => { if (q == null) return; const c = `${x(d.t[j]).toFixed(1)} ${y(q).toFixed(1)}`; if (pen && j - pen > Math.max(3, v.length / 40)) { area += `L${x(d.t[pen - 1]).toFixed(1)} ${H - BOT}L${a0} ${H - BOT}z`; pen = false; } if (!pen) { a0 = x(d.t[j]).toFixed(1); area += `M${c}`; } else area += `L${c}`; path += `${pen ? 'L' : 'M'}${c}`; pen = j + 1; });
  const e = v.findLastIndex ? v.findLastIndex((q) => q != null) : v.length - 1; area += `L${x(d.t[e]).toFixed(1)} ${H - BOT}L${a0} ${H - BOT}z`;
  if (k === 'alt') g += `<path d="${area}" fill="var(${i.color})" opacity=".25"/>`; g += `<path d="${path}" fill="none" stroke="var(${i.color})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<section class="cv"><div class="row nowrap"><h3 class="grow">${i.name} <span class="muted small">${i.unit}</span></h3><output data-cv="${k}"></output></div><div class="chart" data-cx="${k}" tabindex="0" role="img" aria-label="${i.name} im Verlauf. Mit den Pfeiltasten ablesen."><svg viewBox="0 0 ${W} ${H}">${g}<line class="cur" y1="${TOP}" y2="${H - BOT}" stroke="var(--fg)" visibility="hidden"/></svg></div></section>`;
}
export function routeXY(geo, W, H2, pad = 14) { // gleicher Maßstab in beide Richtungen, Norden oben
  const g = geo.filter(Boolean), la = g.map((p) => p[0]), lo = g.map((p) => p[1]), a0 = Math.min(...la), a1 = Math.max(...la), o0 = Math.min(...lo), o1 = Math.max(...lo), k = Math.cos((a0 + a1) / 2 * rad), f = Math.min((W - 2 * pad) / ((o1 - o0) * k || 1e-9), (H2 - 2 * pad) / (a1 - a0 || 1e-9)), dx = (W - (o1 - o0) * k * f) / 2, dy = (H2 - (a1 - a0) * f) / 2;
  return geo.map((p) => p && [+(dx + (p[1] - o0) * k * f).toFixed(1), +(dy + (a1 - p[0]) * f).toFixed(1)]);
}
function route(d, W) {
  if (!d.geo) return ''; const H2 = 260, xy = routeXY(d.geo, W, H2), g = xy.filter(Boolean), dot = (p, c) => `<circle cx="${p[0]}" cy="${p[1]}" r="6" fill="var(${c})" stroke="var(--card)" stroke-width="2"/>`;
  return `<section class="cv"><h3>Strecke</h3><div class="chart map"><svg viewBox="0 0 ${W} ${H2}" role="img" aria-label="Form der Strecke, Norden ist oben"><path d="M${g.map((p) => p.join(' ')).join('L')}" fill="none" stroke="var(--s1)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dot(g.at(-1), '--z5')}${dot(g[0], '--z4')}<circle class="pos" r="6" fill="var(--fg)" stroke="var(--card)" stroke-width="2" visibility="hidden"/></svg></div><div class="legend"><span class="box" style="--c:var(--z4)">Start</span><span class="box" style="--c:var(--z5)">Ende</span><span class="muted">Norden ist oben, ohne Karte</span></div></section>`;
}
function tables(d, sport) {
  const bar = d.km.length ? Math.max(...d.km.map((x) => x.m / x.sec)) : 0, pace = (m, s) => speedTxt(m / s, sport); let at = 0;
  const km = d.km.length > 1 ? `<details open><summary><b>${sport === 'bike' ? 'Alle 5 Kilometer' : 'Kilometer für Kilometer'}</b></summary><table class="kms"><thead><tr><th>km</th><th colspan="2">${sport === 'run' ? 'min/km' : 'Tempo'}</th><th class="right">Puls</th></tr></thead><tbody>${d.km.map((x) => { at += x.m; return `<tr><td>${de(at / 1000, 1)}</td><td>${sport === 'run' ? clock(1000 * x.sec / x.m) : pace(x.m, x.sec)}</td><td class="kb"><i style="width:${Math.round(x.m / x.sec / bar * 100)}%"></i></td><td class="right">${x.hr || '–'}</td></tr>`; }).join('')}</tbody></table></details>` : '';
  const pw = d.laps.some((x) => x.pow), laps = d.laps.length ? `<details><summary><b>Abschnitte (${d.laps.length})</b></summary><div class="scroll"><table><thead><tr><th>Nr.</th><th>Zeit</th><th>Strecke</th><th>Tempo</th><th>Puls</th>${pw ? '<th>Watt</th>' : ''}</tr></thead><tbody>${d.laps.map((x, i) => `<tr><td>${i + 1}${x.rest ? ' <span class="muted small">Pause</span>' : ''}</td><td>${clock(x.sec)}</td><td>${x.m ? distTxt(x.m, sport) : '–'}</td><td>${x.v && x.m ? speedTxt(x.v, sport) : '–'}</td><td>${x.hr ? de(x.hr) : '–'}</td>${pw ? `<td>${x.pow ? de(x.pow) : '–'}</td>` : ''}</tr>`).join('')}</tbody></table></div></details>` : '';
  const ks = Object.keys(CH).filter((k) => d.s[k]), c = d.t.length, rows = ks.length ? Array.from({ length: Math.min(20, c) }, (_, i) => Math.floor((i + 0.5) * c / Math.min(20, c))) : [];
  return `${km}${laps}${rows.length ? `<details><summary class="small muted">Zahlen anzeigen</summary><div class="scroll"><table><thead><tr><th>Zeit</th>${ks.map((k) => `<th>${info(k, sport).name}</th>`).join('')}</tr></thead><tbody>${rows.map((i) => `<tr><td>${clock(d.t[i])}</td>${ks.map((k) => `<td>${d.s[k][i] == null ? '–' : info(k, sport).f(d.s[k][i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>` : ''}`;
}
export const view = (d, sport, narrow) => { const W = narrow ? 360 : 600, ks = Object.keys(CH).filter((k) => d.s[k]); return `${tiles(d, sport)}${ks.length ? `<p class="muted small">Tippe oder wische über ein Diagramm, um einen Moment abzulesen. Unten steht die Zeit in ${d.t.at(-1) >= 7200 ? 'Stunden' : 'Minuten'}.</p>` : ''}${ks.slice(0, 2).map((k) => curve(d, k, sport, W)).join('')}${route(d, W)}${ks.slice(2).map((k) => curve(d, k, sport, W)).join('')}${tables(d, sport)}`; };
// Eine Ableselinie für alle Diagramme, dazu der Ort auf der Strecke
export function wire(box, d, sport) {
  const ks = Object.keys(d.s), xy = d.geo && routeXY(d.geo, +box.querySelector('.map svg')?.getAttribute('viewBox').split(' ')[2] || 360, 260), pos = box.querySelector('.pos'), T = d.t.at(-1) + d.t[0]; let cur = null;
  const rest = (k) => { const l = d.s[k].filter((x) => x != null), i = info(k, sport), m = l.filter((x) => x > 0), avg = k === 'hr' ? d.sum.hr : k === 'v' ? d.sum.v || (d.sum.dist && d.sum.sec ? d.sum.dist / d.sum.sec : null) : k === 'cad' ? d.sum.cad : null; return k === 'alt' || k === 'temp' ? `${i.f(Math.min(...l))} bis ${i.f(Math.max(...l))}` : k === 'bb' ? '' : `Ø ${i.f(avg || m.reduce((a, x) => a + x, 0) / (m.length || 1))}`; };
  const show = (i) => {
    cur = i == null ? null : Math.max(0, Math.min(d.t.length - 1, i));
    for (const k of ks) { const o = box.querySelector(`[data-cv="${k}"]`); if (!o) continue; o.textContent = cur == null ? rest(k) : `${clock(d.t[cur])} · ${d.s[k][cur] == null ? '–' : info(k, sport).f(d.s[k][cur])}`; }
    box.querySelectorAll('.cur').forEach((l) => { const W = +l.closest('svg').getAttribute('viewBox').split(' ')[2]; if (cur != null) { const x = L + d.t[cur] / T * (W - L - R); l.setAttribute('x1', x); l.setAttribute('x2', x); } l.setAttribute('visibility', cur == null ? 'hidden' : 'visible'); });
    if (pos) { const p = cur == null ? null : xy[cur]; if (p) { pos.setAttribute('cx', p[0]); pos.setAttribute('cy', p[1]); } pos.setAttribute('visibility', p ? 'visible' : 'hidden'); }
  };
  const at = (e) => { const el = e.target.closest?.('[data-cx]'); if (!el) return e.type === 'pointerdown' ? show(null) : undefined; const b = el.getBoundingClientRect(), W = +el.querySelector('svg').getAttribute('viewBox').split(' ')[2]; show(Math.round(((e.clientX - b.left) / b.width * W - L) / (W - L - R) * d.t.length - 0.5)); };
  box.onpointermove = at; box.onpointerdown = at; box.onpointerleave = (e) => { if (e.pointerType === 'mouse') show(null); };
  box.onkeydown = (e) => { if (e.target.closest?.('[data-cx]') && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); show((cur ?? Math.floor(d.t.length / 2)) + (e.key === 'ArrowLeft' ? -1 : 1) * Math.max(1, Math.round(d.t.length / 100))); } };
  show(null);
}
