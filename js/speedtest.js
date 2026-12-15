// Speedtest zweier Boote: Abschnitte, in denen beide nebeneinander auf demselben Kurs und Bug segeln,
// und wie viel Boot B dabei gegenüber Boot A gewinnt (Meter pro Minute) – in VMG, nach vorne und in Höhe.
// Ohne DOM – testbar in Node.
import { lowerBound } from './analysis.js';

const RAD = Math.PI / 180;
// Kreismittel von Winkeln (°)
function circMean(list) {
  let s = 0, c = 0; for (const a of list) if (Number.isFinite(a)) { s += Math.sin(a * RAD); c += Math.cos(a * RAD); }
  return (Math.atan2(s, c) / RAD + 360) % 360;
}
// lineare Steigung y über x (Kleinste Quadrate)
function slope(xs, ys) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) { const x = xs[i], y = ys[i]; if (!Number.isFinite(y)) continue; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const d = n * sxx - sx * sx; return n > 5 && d ? (n * sxy - sx * sy) / d : NaN;
}
const mean = (a) => { let s = 0, n = 0; for (const v of a) if (Number.isFinite(v)) { s += v; n++; } return n ? s / n : NaN; };

// Werte eines Boots zum Zeitpunkt T (ms): nächster Index, Position linear interpoliert
function sampleAt(it, T, lat0, lon0, kx) {
  const t = it.track.t, n = t.length;
  const j = lowerBound(t, T);
  if (j <= 0 || j >= n) return null;
  const a = j - 1, w = (T - t[a]) / ((t[j] - t[a]) || 1);
  if (t[j] - t[a] > 5000) return null;
  const lat = it.track.lat[a] + (it.track.lat[j] - it.track.lat[a]) * w, lon = it.track.lon[a] + (it.track.lon[j] - it.track.lon[a]) * w;
  const i = w < 0.5 ? a : j, P = it.A.P;
  return { x: (lon - lon0) * kx, y: (lat - lat0) * 111320, i, sog: P.sog[i], cog: P.cog[i], twa: it.A.twa[i], twd: it.A.twd[i], heel: P.heel[i], moving: !!P.moving[i] };
}

// a, b: { track, A } (wie loadSession liefert). Ergebnis: Abschnitte, Zeitreihen und Zusammenfassung.
export function speedTest(a, b, { maxDist = 400, minDur = 60, manWin = [-12, 25], maxGap = 5 } = {}) {
  const t0 = Math.max(a.track.t[0], b.track.t[0]), t1 = Math.min(a.track.t[a.track.t.length - 1], b.track.t[b.track.t.length - 1]);
  if (!(t1 - t0 > minDur * 1000)) return null;
  const lat0 = a.A.P.lat0, lon0 = a.A.P.lon0, kx = Math.cos(lat0 * RAD) * 111320;
  const upMax = a.A.settings.upwindMax ?? 70, downMin = a.A.settings.downwindMin ?? 110;
  // Manöverzeiten beider Boote (dort kein Speedtest)
  const blocked = [...a.A.maneuvers, ...b.A.maneuvers].map((m) => [m.t + manWin[0] * 1000, m.t + manWin[1] * 1000]);
  const inMan = (T) => blocked.some(([x, y]) => T >= x && T <= y);
  const S = [];
  for (let T = Math.ceil(t0 / 1000) * 1000; T <= t1; T += 1000) {
    const A = sampleAt(a, T, lat0, lon0, kx), B = sampleAt(b, T, lat0, lon0, kx);
    let ok = false, course = null, side = 0, dist = NaN;
    if (A && B) {
      dist = Math.hypot(B.x - A.x, B.y - A.y);
      const ca = Math.abs(A.twa) < upMax ? 'up' : Math.abs(A.twa) > downMin ? 'down' : null;
      const cb = Math.abs(B.twa) < upMax ? 'up' : Math.abs(B.twa) > downMin ? 'down' : null;
      side = Math.sign(A.twa);
      ok = A.moving && B.moving && ca && ca === cb && side === Math.sign(B.twa) && dist < maxDist && !inMan(T);
      course = ca;
    }
    S.push({ T, A, B, ok, course, side, dist });
  }
  // zusammenhängende Abschnitte (kleine Lücken erlaubt)
  const segs = []; let cur = null, gap = 0;
  for (let k = 0; k < S.length; k++) {
    const s = S[k];
    if (s.ok && (!cur || (s.course === cur.course && s.side === cur.side))) { if (!cur) cur = { k0: k, course: s.course, side: s.side }; cur.k1 = k; gap = 0; }
    else if (cur && gap < maxGap && !(s.ok && (s.course !== cur.course || s.side !== cur.side))) gap++;
    else { if (cur) segs.push(cur); cur = s.ok ? { k0: k, k1: k, course: s.course, side: s.side } : null; gap = 0; }
  }
  if (cur) segs.push(cur);
  const xs = S.map((s) => s.T / 1000), fwd = S.map(() => null), hgt = S.map(() => null), vmg = S.map(() => null);
  const out = [];
  for (const g of segs) {
    const dur = (S[g.k1].T - S[g.k0].T) / 1000; if (dur < minDur) continue;
    const ks = []; for (let k = g.k0; k <= g.k1; k++) if (S[k].A && S[k].B) ks.push(k);
    const part = ks.map((k) => S[k]);
    const W = circMean(part.flatMap((s) => [s.A.twd, s.B.twd])) * RAD;
    const C = circMean(part.flatMap((s) => [s.A.cog, s.B.cog])) * RAD;
    const up = [Math.sin(W), Math.cos(W)], fw = [Math.sin(C), Math.cos(C)];
    let n = [fw[1], -fw[0]]; if (n[0] * up[0] + n[1] * up[1] < 0) n = [-n[0], -n[1]]; // senkrecht zum Kurs, zur Luvseite
    const sgn = g.course === 'down' ? -1 : 1; // vor dem Wind zählt Raum nach Lee
    const tt = [], F = [], H = [], U = [];
    for (const k of ks) {
      const s = S[k];
      const rx = s.B.x - s.A.x, ry = s.B.y - s.A.y;
      const f = rx * fw[0] + ry * fw[1], h = rx * n[0] + ry * n[1], u = sgn * (rx * up[0] + ry * up[1]);
      tt.push((s.T - part[0].T) / 1000); F.push(f); H.push(h); U.push(u);
      fwd[k] = f; hgt[k] = h; vmg[k] = u;
    }
    const per = (ys) => slope(tt, ys) * 60;
    out.push({
      t0: S[g.k0].T, t1: S[g.k1].T, dur, course: g.course, side: g.side,
      iA: [part[0].A.i, part[part.length - 1].A.i], iB: [part[0].B.i, part[part.length - 1].B.i],
      dist: mean(part.map((s) => s.dist)), twd: W / RAD,
      sogA: mean(part.map((s) => s.A.sog)), sogB: mean(part.map((s) => s.B.sog)),
      twaA: mean(part.map((s) => Math.abs(s.A.twa))), twaB: mean(part.map((s) => Math.abs(s.B.twa))),
      heelA: mean(part.map((s) => Math.abs(s.A.heel))), heelB: mean(part.map((s) => Math.abs(s.B.heel))),
      gainVmg: per(U), gainFwd: per(F), gainHeight: per(H),
      relStart: { f: F[0], h: H[0] }, relEnd: { f: F[F.length - 1], h: H[H.length - 1] },
    });
  }
  const summ = (course) => {
    const L = out.filter((s) => s.course === course); const T = L.reduce((x, s) => x + s.dur, 0);
    const w = (k) => (T ? L.reduce((x, s) => x + (Number.isFinite(s[k]) ? s[k] * s.dur : 0), 0) / T : NaN);
    return { n: L.length, dur: T, gainVmg: w('gainVmg'), gainFwd: w('gainFwd'), gainHeight: w('gainHeight') };
  };
  return { segments: out, xs, fwd, hgt, vmg, up: summ('up'), down: summ('down'), t0, t1 };
}
