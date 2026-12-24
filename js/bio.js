// Belastungs-Analyse: Puls (Garmin-Uhr / Brustgurt) synchron zum Segel-Track.
// Ohne DOM – testbar in Node.
import { lowerBound, helpers } from './analysis.js';

const { mean, median } = helpers;
export const ZONES = [
  { name: 'Z1', label: 'Erholung', lo: 0, hi: 0.6, color: '#64748b', w: 1 },
  { name: 'Z2', label: 'Grundlage', lo: 0.6, hi: 0.7, color: '#3b82f6', w: 2 },
  { name: 'Z3', label: 'Aerob', lo: 0.7, hi: 0.8, color: '#22c55e', w: 3 },
  { name: 'Z4', label: 'Schwelle', lo: 0.8, hi: 0.9, color: '#f59e0b', w: 4 },
  { name: 'Z5', label: 'Maximal', lo: 0.9, hi: 9, color: '#ef4444', w: 5 },
];
export const PERSON_COLORS = ['#f43f5e', '#06b6d4', '#84cc16', '#f97316'];

// Puls auf die Zeitpunkte des Segel-Tracks legen (lineare Interpolation, Lücken > 10 s bleiben leer)
// Energie-Gewicht je Messpunkt aus dem Puls (Verlauf wie Keytel et al. 2005: Verbrauch steigt linear mit dem Puls).
// Damit wird der Gesamtwert der Uhr (Kalorien, Schweiß) auf Session und Wettfahrten aufgeteilt – nicht neu geschätzt.
const eWeight = (hr) => (hr > 0 ? Math.max(0.1, 0.6309 * hr - 32) : 0);
export function energyShare(f, offsetSec, a, b) { // Anteil der Uhr-Aktivität im Bootszeitraum [a, b] (ms)
  const off = (offsetSec || 0) * 1000; let all = 0, part = 0;
  for (let i = 1; i < f.t.length; i++) {
    const dt = Math.min(10, (f.t[i] - f.t[i - 1]) / 1000), w = eWeight(f.hr[i]) * dt; all += w;
    const T = f.t[i] + off; if (T >= a && T <= b) part += w;
  }
  return all > 0 ? part / all : 0;
}
function alignKey(P, f, offsetSec, key) { // beliebige Kurve der Uhr (z. B. Body Battery) auf die Bootszeit
  const V = new Float64Array(P.n).fill(NaN), off = (offsetSec || 0) * 1000, ft = f.t, src = f[key]; if (!src) return null;
  let j = 0;
  for (let i = 0; i < P.n; i++) { const T = P.t0 + P.s[i] * 1000 - off; while (j < ft.length - 1 && ft[j + 1] <= T) j++; if (Math.abs(ft[j] - T) < 30000) V[i] = src[j]; }
  return V.some(Number.isFinite) ? V : null;
}
function align(P, f, offsetSec) {
  const H = new Float64Array(P.n).fill(NaN), off = (offsetSec || 0) * 1000;
  const ft = f.t; let j = 0;
  for (let i = 0; i < P.n; i++) {
    const T = P.t0 + P.s[i] * 1000 - off;
    while (j < ft.length - 2 && ft[j + 1] < T) j++;
    const a = ft[j], b = ft[j + 1];
    if (b === undefined || T < a - 3000 || T > b + 3000) continue;
    const ha = f.hr[j], hb = f.hr[j + 1];
    if (b - a > 10000) { if (Math.abs(T - a) < 3000 && ha > 0) H[i] = ha; else if (Math.abs(T - b) < 3000 && hb > 0) H[i] = hb; continue; }
    if (ha > 0 && hb > 0) H[i] = ha + (hb - ha) * Math.max(0, Math.min(1, (T - a) / (b - a || 1)));
    else if (ha > 0) H[i] = ha; else if (hb > 0) H[i] = hb;
  }
  return H;
}

function rmssd(rr) {
  if (!rr || rr.length < 30) return null;
  const v = rr.filter((x) => x > 250 && x < 2000); let s = 0, n = 0;
  for (let i = 1; i < v.length; i++) { const d = v[i] - v[i - 1]; if (Math.abs(d) < 250) { s += d * d; n++; } }
  return n ? Math.sqrt(s / n) : null;
}

export function analyzeBio(A, sources) {
  const P = A.P, out = [];
  sources.forEach((src, k) => {
    const H = align(P, src.f, src.offsetSec);
    let nValid = 0, maxH = 0, minH = Infinity; const vals = [];
    for (let i = 0; i < P.n; i++) if (Number.isFinite(H[i])) { nValid++; vals.push(H[i]); if (H[i] > maxH) maxH = H[i]; if (H[i] < minH) minH = H[i]; }
    const base = { id: src.id, label: src.label, device: src.f.device, color: PERSON_COLORS[k % PERSON_COLORS.length], hr: H, coverage: nValid / P.n };
    if (nValid < 30) { out.push({ ...base, empty: true }); return; }
    const hfmax = src.hfmax || Math.round(maxH), hfmaxEstimated = !src.hfmax;
    // Zonen & TRIMP (Edwards)
    const zones = ZONES.map(() => 0);
    for (let i = 0; i < P.n; i++) {
      if (!Number.isFinite(H[i])) continue;
      const r = H[i] / hfmax, z = ZONES.findIndex((Z) => r >= Z.lo && r < Z.hi);
      zones[z < 0 ? 4 : z] += P.dt;
    }
    const trimp = zones.reduce((s, sec, z) => s + sec / 60 * ZONES[z].w, 0);
    const durH = nValid * P.dt / 3600;
    // je Kurs und Bug
    const groups = {};
    for (let i = 0; i < P.n; i++) {
      if (!Number.isFinite(H[i]) || !P.moving[i]) continue;
      const at = Math.abs(A.twa[i]), c = at < A.settings.upwindMax ? 'up' : at > A.settings.downwindMin ? 'down' : 'reach', sd = A.twa[i] < 0 ? 'stb' : 'bb';
      for (const key of [`${c}_${sd}`, `${c}_all`]) (groups[key] ||= []).push(H[i]);
    }
    const course = {}; for (const [key, v] of Object.entries(groups)) course[key] = { hr: mean(v), max: v.reduce((a, x) => (x > a ? x : a), -Infinity), n: v.length }; // ohne Spread: Safari begrenzt die Argumentanzahl
    // Manöver: Puls vorher, Spitze danach, Anstieg + Kurve
    const mans = A.maneuvers.map((m) => {
      const win = (a, b) => { const i0 = lowerBound(P.s, m.s + a), i1 = lowerBound(P.s, m.s + b); const v = []; for (let i = i0; i < i1; i++) if (Number.isFinite(H[i])) v.push(H[i]); return v; };
      const pre = win(-15, -3), post = win(0, 30);
      const curve = []; for (let t = -15; t <= 30; t += 0.5) { const i = Math.min(P.n - 1, lowerBound(P.s, m.s + t)); curve.push(Number.isFinite(H[i]) && Math.abs(P.s[i] - m.s - t) < 1.5 ? H[i] : null); }
      const hrPre = pre.length ? mean(pre) : NaN, hrPeak = post.length ? post.reduce((a, x) => (x > a ? x : a), -Infinity) : NaN;
      return { hrPre, hrPeak, dHr: hrPeak - hrPre, curve };
    });
    // Schläge
    const legs = A.legs.map((l) => { const v = []; for (let i = l.i0; i < l.i1; i++) if (Number.isFinite(H[i])) v.push(H[i]); return v.length ? mean(v) : NaN; });
    // Streupunkte (1 Hz): Krängung, Puls, Speed, TWA
    const pts = []; const step = Math.max(1, Math.round(1 / P.dt));
    for (let i = 0; i < P.n; i += step) if (Number.isFinite(H[i]) && P.moving[i]) pts.push([P.heel[i], H[i], P.sog[i], A.twa[i]]);
    // Ermüdung: Puls am Wind erstes vs. letztes Drittel
    const upIdx = []; for (let i = 0; i < P.n; i++) if (Number.isFinite(H[i]) && P.moving[i] && Math.abs(A.twa[i]) < A.settings.upwindMax) upIdx.push(i);
    const third = Math.floor(upIdx.length / 3);
    const drift = third > 30 ? mean(upIdx.slice(-third).map((i) => H[i])) - mean(upIdx.slice(0, third).map((i) => H[i])) : NaN;
    out.push({
      ...base, avg: mean(vals), max: maxH, min: minH, hfmax, hfmaxEstimated, zones, trimp, trimpPerHour: durH ? trimp / durH : NaN,
      highShare: (zones[3] + zones[4]) / (zones.reduce((a, b) => a + b, 0) || 1),
      course, mans, legs, pts, drift, rmssd: rmssd(src.f.rr), hasStrap: !!src.f.hasStrap,
      ...energy(A, src),
      tackDhr: median(mans.filter((_, j) => A.maneuvers[j].type === 'tack' && !A.maneuvers[j].rounding).map((x) => x.dHr)),
      gybeDhr: median(mans.filter((_, j) => A.maneuvers[j].type === 'gybe' && !A.maneuvers[j].rounding).map((x) => x.dHr)),
    });
  });
  return out;
}

// Kalorien / Schweiß der Uhr für diese Session, Body Battery
function energy(A, src) {
  const f = src.f, S = f.summary, P = A.P, a = P.t0, b = P.t0 + P.s[P.n - 1] * 1000;
  const bb = alignKey(P, f, src.offsetSec, 'bb');
  const out = { watch: S || null, bb };
  if (bb) { let first = NaN, last = NaN, lo = Infinity; for (let i = 0; i < P.n; i++) if (Number.isFinite(bb[i])) { if (!Number.isFinite(first)) first = bb[i]; last = bb[i]; if (bb[i] < lo) lo = bb[i]; } out.bbStart = first; out.bbEnd = last; out.bbMin = lo; }
  if (S?.kcal) {
    const share = energyShare(f, src.offsetSec, a, b);
    out.share = share; out.kcal = S.kcal * share; out.sweatMl = S.sweatMl ? S.sweatMl * share : null;
    out.kcalPerH = out.kcal / ((b - a) / 3600000 || 1);
    out.kcalIn = (t0, t1) => S.kcal * energyShare(f, src.offsetSec, t0, t1);
    out.sweatIn = (t0, t1) => (S.sweatMl ? S.sweatMl * energyShare(f, src.offsetSec, t0, t1) : null);
  }
  return out;
}

// Zeitliche Überlappung (ms) zweier Intervalle
export const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// ---------- Zeitversatz Uhr ↔ Vakaros über GPS-Positionen schätzen ----------
// Beide Geräte sind auf demselben Boot: beim richtigen Versatz liegen die Positionen (fast) übereinander.
// Ergebnis offsetSec im Sinne von align(): Uhrzeit = Bootszeit − offsetSec. null = kein GPS / keine Aussage.
const RAD = Math.PI / 180, R_EARTH = 6371000;
function perSecond(t, lat, lon, maxGap) {
  const s0 = Math.ceil(t[0] / 1000), n = Math.max(0, Math.floor(t[t.length - 1] / 1000) - s0 + 1);
  const LA = new Float64Array(n).fill(NaN), LO = new Float64Array(n).fill(NaN);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const T = (s0 + i) * 1000;
    while (j < t.length - 2 && t[j + 1] < T) j++;
    const a = t[j], b = t[j + 1];
    if (b === undefined || T < a || T > b || b - a > maxGap || !Number.isFinite(lat[j]) || !Number.isFinite(lat[j + 1])) continue;
    const w = (T - a) / ((b - a) || 1);
    LA[i] = lat[j] + (lat[j + 1] - lat[j]) * w; LO[i] = lon[j] + (lon[j + 1] - lon[j]) * w;
  }
  return { s0, LA, LO };
}
// 1 = in Fahrt (≥ 0,75 m/s über 10 s), 0 = liegt (Hafen, Steg, Treiben) – je Sekunde
function underway(T, kx, ky) {
  const n = T.LA.length, m = new Uint8Array(n); let count = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 5), b = Math.min(n - 1, i + 5);
    if (b > a && Math.hypot((T.LA[b] - T.LA[a]) * ky, (T.LO[b] - T.LO[a]) * kx) / (b - a) >= 0.75) { m[i] = 1; count++; }
  }
  return { m, count };
}
// Abstandsfunktion Boot ↔ Uhr: dist(Versatz s, Schrittweite) = Median-Abstand in m (Infinity = keine Aussage).
// Gezählt wird nur, wenn mindestens eines von beiden fährt: im gemeinsamen Hafen liegen auch fremde Boote dicht beieinander.
// Bei verschobener Uhrzeit müssen die Fahrten außerdem weitgehend übereinstimmen – ein kurzes Stück passt zufällig fast immer irgendwo.
const MIN_COMMON = 120, MIN_SHARE = 0.6;
function distFn(track, f) {
  if (!f.lat || !f.t?.length || !Array.from(f.lat).some(Number.isFinite)) return null;
  const B = perSecond(track.t, track.lat, track.lon, 5000), W = perSecond(f.t, f.lat, f.lon, 30000);
  const lat0 = B.LA.find(Number.isFinite); if (lat0 === undefined) return null;
  const ky = R_EARTH * RAD, kx = Math.cos(lat0 * RAD) * ky;
  const mB = underway(B, kx, ky), mW = underway(W, kx, ky), shorter = Math.min(mB.count, mW.count);
  return (off, step) => {
    const d = [], need = Math.abs(off) <= NEAR ? MIN_COMMON : Math.max(MIN_COMMON, shorter * MIN_SHARE);
    for (let i = 0; i < B.LA.length; i += step) {
      const j = i + B.s0 - off - W.s0;
      if (j < 0 || j >= W.LA.length || !(mB.m[i] || mW.m[j]) || Number.isNaN(B.LA[i]) || Number.isNaN(W.LA[j])) continue;
      d.push(Math.hypot((B.LA[i] - W.LA[j]) * ky, (B.LO[i] - W.LO[j]) * kx));
    }
    return d.length >= need / step ? median(d) : Infinity;
  };
}
// Mittlerer Abstand (m) einer Uhr zu einem Boot – bei gleicher Uhrzeit oder ganzer/halber Stunde Versatz (Zeitzone).
// Unterscheidet zeitgleich segelnde Boote: die Uhr gehört zum Boot mit dem kleinsten Abstand.
// null = Uhr ohne GPS, Infinity = zu wenig gemeinsame Fahrt für eine Aussage.
export function boatDistance(track, f) {
  const dist = distFn(track, f); if (!dist) return null;
  let best = dist(0, 3);
  for (let h = -28; h <= 28; h++) if (h) best = Math.min(best, dist(h * 1800, 5));
  return best;
}
const NEAR = 300; // s – so weit darf eine Uhr „normal“ falsch gehen
export function estimateOffset(track, f) {
  const dist = distFn(track, f); if (!dist) return null;
  // bester Versatz um c herum: erst grob in 5-s-Schritten, dann sekundengenau
  const refine = (c) => {
    let best = c, bd = Infinity;
    for (let o = c - NEAR; o <= c + NEAR; o += 5) { const v = dist(o, 10); if (v < bd) { bd = v; best = o; } }
    const g = best; bd = Infinity;
    for (let o = g - 6; o <= g + 6; o++) { const v = dist(o, 3); if (v < bd) { bd = v; best = o; } }
    return { best, bd };
  };
  const d0 = dist(0, 3);
  // Uhrzeit stimmt (ungefähr): hat immer Vorrang vor Stunden-Versätzen
  let { best, bd } = Number.isFinite(d0) ? refine(0) : { best: 0, bd: Infinity };
  if (!(bd < 30)) {
    let c = 0, cd = Infinity;
    for (let h = -28; h <= 28; h++) { const v = dist(h * 1800, 10); if (v < cd) { cd = v; c = h * 1800; } } // ganze/halbe Stunden (Zeitzone)
    if (c) ({ best, bd } = refine(c));
  }
  if (bd < 30 && best !== 0 && bd < 0.5 * d0) return { offsetSec: Math.abs(best) <= 1 ? 0 : best, dist: bd, dist0: d0, sure: true };
  return { offsetSec: 0, dist: d0, dist0: d0, sure: d0 < 30 };
}
