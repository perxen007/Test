// Start-Auswertung: Startschüsse aus der Atlas-Startuhr (oder von Hand gesetzt) und was in den Sekunden davor/danach passiert.
// Ohne Startlinie (wird nicht angepingt): Speed, VMG, Beschleunigung, gutgemachte Höhe und – bei mehreren Booten – Positionen zueinander.
import { lowerBound } from './analysis.js';

const D2R = Math.PI / 180;
const idxAt = (A, T) => Math.max(0, Math.min(A.P.n - 1, lowerBound(A.track.t, T)));
const inTrack = (A, T) => T >= A.track.t[0] && T <= A.track.t[A.P.n - 1];
const mean = (a) => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };

// Atlas-Startuhr (VKX): event 3 = Startschuss (Uhr bei 0); 1 = Countdown gestartet, 4 = Uhr neu gestellt / gestoppt
export function findStarts(track, manual = []) {
  const ev = (track.events || []).filter((e) => e.type === 'timer').sort((a, b) => a.t - b.t);
  const t0 = track.t[0], t1 = track.t[track.t.length - 1];
  const out = [];
  for (const e of ev) if (e.event === 3 && e.t >= t0 && e.t <= t1 && !out.some((s) => Math.abs(s.t - e.t) < 60000)) out.push({ t: e.t, src: 'atlas' });
  for (const t of manual) if (t >= t0 && t <= t1 && !out.some((s) => Math.abs(s.t - t) < 30000)) out.push({ t, src: 'manuell' });
  out.sort((a, b) => a.t - b.t);
  // Rennende: nächste Bedienung der Uhr (neuer Countdown / neu gestellt) frühestens 3 min nach dem Schuss, sonst nächster Start bzw. Ende
  out.forEach((s, k) => {
    const next = out[k + 1]?.t ?? t1;
    const e = ev.find((x) => x.t > s.t + 180000 && x.t < next && (x.event === 1 || x.event === 4 || x.event === 0));
    s.end = e ? e.t : next; s.endSrc = e ? 'uhr' : out[k + 1] ? 'start' : 'ende';
  });
  return out;
}

// Position relativ zur Windachse (W = Wind aus, °): up = Meter nach Luv, cross = Meter quer (rechts, mit Blick in den Wind)
const axes = (A, i, W) => { const x = A.P.x[i], y = A.P.y[i], w = W * D2R; return { up: x * Math.sin(w) + y * Math.cos(w), cross: x * Math.cos(w) - y * Math.sin(w) }; };

export function startStats(A, T) {
  if (!inTrack(A, T)) return null;
  const P = A.P, i = idxAt(A, T), W = A.twd[i];
  const at = (dt) => (inTrack(A, T + dt * 1000) ? idxAt(A, T + dt * 1000) : null);
  const target = A.polar?.targetUp?.speed || A.stats?.up_all?.speed;
  const sogAt = (dt) => { const j = at(dt); return j == null ? NaN : P.sog[j]; };
  const pre10 = mean([...Array(11)].map((_, k) => sogAt(-10 + k)));
  // Höhe (Meter nach Luv) ab Schuss
  const gain = (dt) => { const j = at(dt); if (j == null) return NaN; return axes(A, j, W).up - axes(A, i, W).up; };
  let t90 = NaN;
  if (Number.isFinite(target)) for (let dt = 0; dt <= 120; dt += 0.5) { const v = sogAt(dt); if (v >= 0.9 * target) { t90 = dt; break; } }
  const mans = A.maneuvers.filter((m) => m.t >= T - 120000 && m.t <= T + 180000);
  let minPre = Infinity; for (let dt = -30; dt <= 0; dt++) { const v = sogAt(dt); if (v < minPre) minPre = v; }
  const firstTack = A.maneuvers.find((m) => m.t > T + 5000 && !m.rounding);
  // Kurven −60 … +180 s (1 s)
  const xs = [], sog = [], vmg = [], heel = [];
  for (let dt = -60; dt <= 180; dt++) { const j = at(dt); xs.push(dt); sog.push(j == null ? null : P.sog[j]); vmg.push(j == null ? null : A.vmg[j]); heel.push(j == null ? null : Math.abs(P.heel[j])); }
  return {
    T, i, W, sog: P.sog[i], vmg: A.vmg[i], twa: A.twa[i], heel: Math.abs(P.heel[i]), side: A.twa[i] < 0 ? 'Stb' : 'Bb',
    pre10, accel: P.sog[i] - sogAt(-10), minPre, target, pctTarget: Number.isFinite(target) ? P.sog[i] / target * 100 : NaN, t90,
    gain30: gain(30), gain60: gain(60), gain180: gain(180),
    vmg60: mean([...Array(61)].map((_, k) => { const j = at(k); return j == null ? NaN : A.vmg[j]; })),
    mansPre: mans.filter((m) => m.t < T).length, mansPost: mans.filter((m) => m.t >= T).length,
    firstTack: firstTack ? (firstTack.t - T) / 1000 : NaN,
    curves: { xs, sog, vmg, heel },
  };
}

// Boote zueinander beim Start: Bezug = eigenes Boot (Windachse vom eigenen Boot)
export function startFleet(ref, others, T) {
  const RA = ref.A; if (!inTrack(RA, T)) return [];
  const W = RA.twd[idxAt(RA, T)], kx = RA.P.kx;
  const pos = (A, dt) => {
    const t = T + dt * 1000; if (!inTrack(A, t)) return null;
    const j = idxAt(A, t), x = (A.track.lon[j] - RA.P.lon0) * kx, y = (A.track.lat[j] - RA.P.lat0) * 111320, w = W * D2R;
    return { up: x * Math.sin(w) + y * Math.cos(w), cross: x * Math.cos(w) - y * Math.sin(w), sog: A.P.sog[j] };
  };
  const rows = [ref, ...others].map((b) => ({ b, p0: pos(b.A, 0), p60: pos(b.A, 60), p180: pos(b.A, 180) })).filter((r) => r.p0);
  const r0 = rows[0];
  return rows.map((r) => ({
    ...r,
    up0: r.p0.up - r0.p0.up, cross0: r.p0.cross - r0.p0.cross,
    up60: r.p60 && r0.p60 ? r.p60.up - r0.p60.up : NaN, up180: r.p180 && r0.p180 ? r.p180.up - r0.p180.up : NaN,
  }));
}

// „12:15:11“, „121511“, „12.15.11“, „12:15“ → ms am Tag der Session (Ortszeit); null = ungültig
export function parseClock(v, ref) {
  const s = String(v || '').trim(); let h, m, sec = 0;
  const m1 = s.match(/^(\d{1,2})[:.\s](\d{1,2})(?:[:.\s](\d{1,2}))?$/), m2 = s.match(/^(\d{2})(\d{2})(\d{2})?$/);
  const g = m1 || m2; if (!g) return null;
  h = +g[1]; m = +g[2]; sec = g[3] != null ? +g[3] : 0;
  if (h > 23 || m > 59 || sec > 59) return null;
  const d = new Date(ref); d.setHours(h, m, sec, 0); return d.getTime();
}
