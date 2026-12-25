// Schneiden: Ausschnitt eines Tracks (beliebige Herkunft) und Vorschläge für Abschnitte (Rennen, Pausen).
// Die Originaldatei bleibt unverändert; eine geschnittene Session speichert nur ihren Zeitbereich (rec.range = [ms, ms]).
import { lowerBound } from './analysis.js';

const isSeries = (v, n) => (ArrayBuffer.isView(v) || Array.isArray(v)) && v.length === n;

// Track auf [a, b] (ms) beschneiden: alle Zeitreihen, Wind-/Logge-Reihen und Ereignisse
export function cropTrack(tr, a, b) {
  const n = tr.t.length, i0 = lowerBound(tr.t, a), i1 = lowerBound(tr.t, b + 1);
  if (i1 - i0 < 10) throw new Error('Der Ausschnitt enthält (fast) keine Messpunkte');
  const out = {};
  for (const [k, v] of Object.entries(tr)) out[k] = isSeries(v, n) ? v.slice(i0, i1) : v;
  const sub = (o) => {
    if (!o?.t) return o;
    const m = o.t.length, j0 = lowerBound(o.t, a), j1 = lowerBound(o.t, b + 1), r = {};
    for (const [k, v] of Object.entries(o)) r[k] = isSeries(v, m) ? v.slice(j0, j1) : v;
    return r;
  };
  out.wind = sub(tr.wind); out.stw = sub(tr.stw);
  out.events = (tr.events || []).filter((e) => e.t == null || (e.t >= a && e.t <= b));
  out.meta = { ...tr.meta, points: i1 - i0, cut: [a, b] };
  return out;
}

// Je Startschuss ein Abschnitt: 5 min vor dem Schuss bis 1 min nach Rennende (ohne Überschneidung)
export function segmentsFromStarts(starts, t0, t1) {
  const out = [];
  starts.forEach((s, k) => {
    const prevEnd = out.length ? out[out.length - 1].b : t0;
    // Ende: Rennende der Startuhr (+1 min); ohne Rennende (nächster Start) bis 5 min vor dem nächsten Schuss, damit dessen Vorstart dazugehört
    const b = s.endSrc === 'start' ? Math.max(s.t + 120000, s.end - 300000) : Math.min(t1, (s.end ?? t1) + 60000);
    out.push({ name: `Rennen ${k + 1}`, a: Math.max(t0, Math.min(Math.max(prevEnd, s.t - 300000), s.t - 10000)), b }); // Rennende hat Vorrang vor der Vorstartphase des nächsten Rennens; der Schuss liegt immer im Abschnitt
  });
  return out.filter((s) => s.b - s.a > 60000);
}

// An Pausen trennen: Abschnitte, in denen das Boot fährt (> minSpeed kn), getrennt durch Pausen ≥ minPause s
export function segmentsFromPauses(A, { minSpeed = 1.5, minPause = 180, minLen = 300, pad = 30 } = {}) {
  const P = A.P, t = A.track.t, out = [];
  let a = null, slowFrom = null;
  const close = (end) => { if (a != null && (end - a) / 1000 >= minLen) out.push({ a: Math.max(t[0], a - pad * 1000), b: Math.min(t[P.n - 1], end + pad * 1000) }); a = null; };
  for (let i = 0; i < P.n; i++) {
    const moving = P.sog[i] > minSpeed;
    if (moving) { if (a == null) a = t[i]; slowFrom = null; }
    else if (a != null) { if (slowFrom == null) slowFrom = t[i]; if ((t[i] - slowFrom) / 1000 >= minPause) close(slowFrom); }
  }
  if (a != null) close(slowFrom ?? t[P.n - 1]);
  return out.map((s, k) => ({ ...s, name: `Teil ${k + 1}` }));
}
