// Analyse-Engine: Wind, Kurse, Manöver, verlorene Meter, Schläge, Polar.
// Reines JS ohne DOM – läuft im Browser und in Node (Tests).

const D2R = Math.PI / 180, R2D = 180 / Math.PI, KN = 0.514444; // kn -> m/s
export const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const norm360 = (a) => ((a % 360) + 360) % 360;

export const DEFAULTS = {
  twdMode: 'auto',        // 'auto' (aus Kursen + Manövern kalibriert), 'manual', 'sensor' (Calypso)
  twd: null,              // manuelle Windrichtung (°)
  hdgMode: 'auto',        // Bootsrichtung: 'auto' (Kompass, bei unplausiblem Kompass GPS-Kurs), 'compass', 'gps'
  twdFollow: true,        // manuell: Winddreher aus den Manövern nachführen (false = Richtung fest für die ganze Session)
  twdBase: null,          // gewählte Windachse für die Auto-Kalibrierung (z. B. Uhr-Daten ohne Krängung)
  tws: null,              // manuelle Windstärke (kn), nur Information/Vergleich
  heelOffset: 0,          // Krängungs-Nullpunkt (°), wird abgezogen
  minSpeed: 1.5,          // kn – darunter gilt das Boot als "steht"
  minManeuverAngle: 25,   // ° Kursänderung, darunter kein Manöver
  lossPre: 10,            // s vor Bug-durch-den-Wind
  lossPost: 20,           // s danach – Fenster für verlorene Meter
  upwindMax: 70,          // |TWA| < 70° = Am Wind
  downwindMin: 115,       // |TWA| > 115° = Vorwind
};

// Fenster für verlorene Meter in den sinnvollen Grenzen halten; leer/0 = Standardwert
const LOSS_LIMITS = { lossPre: [3, 30], lossPost: [5, 60] };
export const lossWindow = (key, v) => (v > 0 ? Math.max(LOSS_LIMITS[key][0], Math.min(LOSS_LIMITS[key][1], +v)) : DEFAULTS[key]);

// ---------- Hilfsfunktionen ----------
function circMean(arr, w) {
  if (!arr.length) return NaN; // sonst käme „0° = Nord“ heraus
  let sx = 0, sy = 0;
  for (let i = 0; i < arr.length; i++) { const k = w ? w[i] : 1; sx += Math.sin(arr[i] * D2R) * k; sy += Math.cos(arr[i] * D2R) * k; }
  return norm360(Math.atan2(sx, sy) * R2D);
}
function median(a) { const v = a.filter(Number.isFinite).sort((x, y) => x - y); if (!v.length) return NaN; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; }
function mean(a) { let s = 0, n = 0; for (const x of a) if (Number.isFinite(x)) { s += x; n++; } return n ? s / n : NaN; }
function quantile(a, q) { const v = a.filter(Number.isFinite).sort((x, y) => x - y); if (!v.length) return NaN; const p = (v.length - 1) * q, lo = Math.floor(p); return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (p - lo); }
function std(a) { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); }

// erster Index mit s[i] >= v (binäre Suche)
export function lowerBound(s, v) { let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < v) lo = m + 1; else hi = m; } return lo; }
function range(s, a, b) { return [lowerBound(s, a), lowerBound(s, b)]; }

// zirkulär geglätteter Kurs (Fenster in Samples)
function smoothAngles(a, half) {
  const n = a.length, sx = new Float64Array(n + 1), sy = new Float64Array(n + 1), out = new Float64Array(n);
  for (let i = 0; i < n; i++) { sx[i + 1] = sx[i] + Math.sin(a[i] * D2R); sy[i + 1] = sy[i] + Math.cos(a[i] * D2R); }
  for (let i = 0; i < n; i++) { const lo = Math.max(0, i - half), hi = Math.min(n, i + half + 1); out[i] = norm360(Math.atan2(sx[hi] - sx[lo], sy[hi] - sy[lo]) * R2D); }
  return out;
}

// ---------- Basisaufbereitung ----------
function prepare(tr, st) {
  const n = tr.t.length, t0 = tr.t[0];
  const s = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n), heel = new Float64Array(n);
  let lat0 = 0, lon0 = 0; for (let i = 0; i < n; i++) { lat0 += tr.lat[i]; lon0 += tr.lon[i]; } lat0 /= n; lon0 /= n;
  const kx = 111320 * Math.cos(lat0 * D2R);
  for (let i = 0; i < n; i++) {
    s[i] = (tr.t[i] - t0) / 1000;
    x[i] = (tr.lon[i] - lon0) * kx; y[i] = (tr.lat[i] - lat0) * 111320;
    heel[i] = tr.heel[i] - (st.heelOffset || 0);
  }
  const dt = median(Array.from({ length: Math.min(n - 1, 500) }, (_, i) => s[i + 1] - s[i])) || 0.5;
  const half = Math.max(1, Math.round(1 / dt)); // ~2 s Fenster
  let hdg = smoothAngles(tr.hdg, half);
  const cog = smoothAngles(tr.cog, half);
  const moving = new Uint8Array(n); for (let i = 0; i < n; i++) moving[i] = tr.sog[i] >= st.minSpeed ? 1 : 0;
  // Kompass prüfen: bei Fahrt muss die Bootsrichtung dem GPS-Kurs folgen (Abdrift/Strom nur wenige Grad).
  // Gestörter/unkalibrierter Kompass (Richtung „klebt“) → GPS-Kurs; schräg eingebauter Logger → fester Versatz wird abgezogen.
  const chk = compassCheck(hdg, cog, tr.sog);
  let hdgSource = 'Kompass', hdgOffset = 0;
  const useGps = st.hdgMode === 'gps' || (st.hdgMode !== 'compass' && chk && !chk.ok);
  if (useGps) { hdg = Float64Array.from(cog); hdgSource = st.hdgMode === 'gps' ? 'GPS-Kurs (von dir gewählt)' : 'GPS-Kurs (Kompass unplausibel)'; }
  else if (st.hdgMode !== 'compass' && chk && Math.abs(chk.offset) > 20) {
    hdgOffset = chk.offset; for (let i = 0; i < n; i++) hdg[i] = norm360(hdg[i] - hdgOffset);
    hdgSource = `Kompass, um ${Math.round(hdgOffset)}° korrigiert`;
  }
  return { n, t0, s, x, y, heel, hdg, cog, sog: tr.sog, moving, dt, lat0, lon0, kx, hdgSource, hdgCheck: chk, hdgOffset };
}
// Übereinstimmung Kompass ↔ GPS-Kurs bei Fahrt (≥ 3 kn): R = 1 heißt „läuft perfekt mit“, Versatz = mittlere Abweichung
function compassCheck(hdg, cog, sog) {
  let sx = 0, sy = 0, c = 0; const ab = [];
  for (let i = 0; i < hdg.length; i += 2) {
    if (!(sog[i] >= 3) || !Number.isFinite(hdg[i]) || !Number.isFinite(cog[i])) continue;
    const d = wrap(hdg[i] - cog[i]); sx += Math.sin(d * D2R); sy += Math.cos(d * D2R); c++; ab.push(Math.abs(d));
  }
  if (c < 120) return null;
  const R = Math.hypot(sx, sy) / c, offset = Math.atan2(sx, sy) * R2D, medAbs = median(ab);
  return { R, offset, medAbs, ok: R >= 0.8 && (medAbs < 35 || Math.abs(wrap(medAbs - Math.abs(offset))) < 15) };
}

// ---------- Wind ----------
// Basis-Windrichtung aus Kursverteilung: Spiegelsymmetrie der Kurs-Cluster beider Bugs.
export function estimateTWDFromHeadings(P) {
  const H = new Float64Array(360);
  for (let i = 0; i < P.n; i++) if (P.moving[i]) H[Math.round(P.hdg[i]) % 360]++;
  const Hs = new Float64Array(360); // 7°-Glättung
  for (let a = 0; a < 360; a++) { let v = 0; for (let k = -3; k <= 3; k++) v += H[(a + k + 360) % 360]; Hs[a] = v; }
  const h = (a) => Hs[((Math.round(a) % 360) + 360) % 360];
  // Krängungs-Konsistenz: das Boot krängt nach Lee -> Vorzeichen TWA = Vorzeichen Krängung
  // (Steuerbordbug: TWA < 0, Krängung < 0). Ab ~5° Krängung, ohne Vorwind.
  const sel = [];
  for (let i = 0; i < P.n; i += 2) if (P.moving[i] && Math.abs(P.heel[i]) > 5) sel.push(i);
  const cons = (W) => { if (sel.length < 50) return 0.5; let ok = 0, n = 0; for (const i of sel) { const t = wrap(P.hdg[i] - W); if (Math.abs(t) > 150) continue; n++; if ((t < 0) === (P.heel[i] < 0)) ok++; } return n ? ok / n : 0.5; };
  const symm = new Float64Array(360), con = new Float64Array(360);
  let maxSym = 1e-9;
  for (let W = 0; W < 360; W++) {
    let sc = 0;
    for (let a = 25; a <= 65; a++) sc += Math.min(h(W + a), h(W - a));          // Am-Wind-Kurse
    for (let a = 10; a <= 50; a++) sc += Math.min(h(W + 180 + a), h(W + 180 - a)); // Vorwind-Kurse
    symm[W] = sc; if (sc > maxSym) maxSym = sc;
  }
  for (let W = 0; W < 360; W += 5) { const c = cons(W); for (let k = 0; k < 5; k++) con[W + k] = c; }
  let best = 0, bestScore = -1;
  for (let W = 0; W < 360; W++) { const sc = (symm[W] / maxSym) * con[W] ** 4; if (sc > bestScore) { bestScore = sc; best = W; } }
  // Bei unklarer Krängung: Zweideutigkeit W / W+180 über Speed auflösen (am Wind langsamer)
  if (Math.abs(con[best] - con[(best + 180) % 360]) < 0.3) {
    const sp = (W) => { const v = []; for (let i = 0; i < P.n; i++) if (P.moving[i] && Math.abs(wrap(P.hdg[i] - W)) < 60) v.push(P.sog[i]); return v.length > 20 ? mean(v) : NaN; };
    const up = sp(best), dn = sp(best + 180);
    if (Number.isFinite(up) && Number.isFinite(dn) && up > dn) best = norm360(best + 180);
  }
  return best;
}

// Wahrer Wind aus Calypso (scheinbar, relativ zum Bug) + Bootsbewegung über Grund
function windFromSensor(tr, P) {
  const W = tr.wind; if (!W || W.t.length < 10) return null;
  const n = P.n, twd = new Float64Array(n), tws = new Float64Array(n), awa = new Float64Array(n), aws = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = tr.t[i];
    while (j < W.t.length - 2 && W.t[j + 1] < t) j++;
    const f = W.t[j + 1] > W.t[j] ? Math.min(1, Math.max(0, (t - W.t[j]) / (W.t[j + 1] - W.t[j]))) : 0;
    awa[i] = W.awa[j] + wrap(W.awa[j + 1] - W.awa[j]) * f;
    aws[i] = W.aws[j] + (W.aws[j + 1] - W.aws[j]) * f;
    const from = (P.hdg[i] + awa[i]) * D2R; // scheinbarer Wind kommt aus dieser Richtung
    // Luftbewegung relativ zum Boot + Bootsbewegung = Luftbewegung über Grund
    const ax = -Math.sin(from) * aws[i] + Math.sin(P.cog[i] * D2R) * P.sog[i];
    const ay = -Math.cos(from) * aws[i] + Math.cos(P.cog[i] * D2R) * P.sog[i];
    tws[i] = Math.hypot(ax, ay);
    twd[i] = norm360(Math.atan2(-ax, -ay) * R2D);
  }
  const half = Math.round(15 / P.dt); // 30 s glätten
  const twdS = smoothAngles(twd, half);
  const twsS = new Float64Array(n); { const c = new Float64Array(n + 1); for (let i = 0; i < n; i++) c[i + 1] = c[i] + tws[i]; for (let i = 0; i < n; i++) { const lo = Math.max(0, i - half), hi = Math.min(n, i + half + 1); twsS[i] = (c[hi] - c[lo]) / (hi - lo); } }
  return { twd: twdS, tws: twsS, awa, aws };
}

// Windrichtung über die Zeit aus den Manövern: Winkelhalbierende der stabilen Kurse
// vor/nach jeder Wende (bzw. +180° bei Halsen), zeitlich geglättet.
// hold = true (manueller Startwert): fern von Manövern den Wind der nächstgelegenen Manöver halten statt auf die Basis zurückzufallen
function windFromManeuvers(P, mans, base, hold = false) {
  const pts = mans.filter((m) => Number.isFinite(m.bisector) && !m.rounding &&
    (m.type === 'tack' ? m.angle > 50 && m.angle < 130 : m.angle >= 20 && m.angle < 100));
  const twd = new Float64Array(P.n).fill(base);
  if (pts.length < 2) return { twd, points: pts.map((m) => ({ s: m.s, twd: m.bisector })) };
  const sigma = 240; // s – Glättung über ~4 min, folgt Winddrehern
  const step = Math.max(1, Math.round(5 / P.dt));
  let prev = null;
  for (let i = 0; i < P.n; i += step) {
    const bw = hold ? 0.02 : 0.15;
    let sx = Math.sin(base * D2R) * bw, sy = Math.cos(base * D2R) * bw; // schwache Bindung an Basis
    let hx = 0, hy = 0, ht = 0;
    for (const m of pts) {
      const w = Math.exp(-0.5 * ((P.s[i] - m.s) / sigma) ** 2); sx += Math.sin(m.bisector * D2R) * w; sy += Math.cos(m.bisector * D2R) * w;
      if (hold) { const w2 = Math.exp(-0.5 * ((P.s[i] - m.s) / 1200) ** 2) + 1e-9; hx += Math.sin(m.bisector * D2R) * w2; hy += Math.cos(m.bisector * D2R) * w2; ht += w2; }
    }
    if (hold && ht > 0) { sx += hx / ht * 0.15; sy += hy / ht * 0.15; }
    const v = norm360(Math.atan2(sx, sy) * R2D);
    if (prev === null) prev = v;
    for (let k = i; k < Math.min(P.n, i + step); k++) twd[k] = prev + wrap(v - prev) * ((k - i + 1) / step);
    prev = v;
  }
  return { twd, points: pts.map((m) => ({ s: m.s, twd: m.bisector })) };
}

// ---------- Manöver ----------
function detectManeuvers(P, twdArr, st) {
  const { n, s, moving } = P;
  const twa = new Float64Array(n);
  for (let i = 0; i < n; i++) twa[i] = wrap(P.hdg[i] - twdArr[i]);
  // Bug-Wechsel suchen (Vorzeichenwechsel der TWA)
  const cross = [];
  let lastSide = 0, lastIdx = -1;
  for (let i = 0; i < n; i++) {
    if (!moving[i] && P.sog[i] < st.minSpeed * 0.6) continue;
    const side = twa[i] < 0 ? -1 : 1;
    if (lastSide && side !== lastSide) cross.push({ i, at: Math.abs(twa[i]) < 90 ? 'tack' : 'gybe' });
    lastSide = side; lastIdx = i;
  }
  // Kandidaten zusammenfassen (Pendeln um den Wind), Stabilität prüfen
  const out = [];
  for (let k = 0; k < cross.length; k++) {
    const c = cross[k];
    // Folgekreuzungen innerhalb 6 s gehören zum selben Manöver -> letzte nehmen
    let e = k; while (e + 1 < cross.length && s[cross[e + 1].i] - s[cross[e].i] < 6) e++;
    const nCross = e - k + 1; const iC = cross[e].i; k = e;
    if (nCross % 2 === 0) continue; // zurückgependelt, kein Bugwechsel
    const s0 = s[iC];
    const sideAt = (a, b) => { const [i0, i1] = range(s, s0 + a, s0 + b); let neg = 0, pos = 0; for (let i = i0; i < i1; i++) twa[i] < 0 ? neg++ : pos++; return { neg, pos, n: i1 - i0 }; };
    const pre = sideAt(-12, -2), post = sideAt(3, 13);
    if (pre.n < 5 || post.n < 5) continue;
    const preSide = pre.neg > pre.pos ? -1 : 1, postSide = post.neg > post.pos ? -1 : 1;
    if (preSide === postSide) continue;
    if (Math.max(pre.neg, pre.pos) / pre.n < 0.8 || Math.max(post.neg, post.pos) / post.n < 0.8) continue;
    // Fahrt im Manöver?
    const [a0, a1] = range(s, s0 - 15, s0 - 3); let v = 0; for (let i = a0; i < a1; i++) v += P.sog[i]; v /= Math.max(1, a1 - a0);
    if (v < st.minSpeed) continue;
    if (out.length && s0 - out[out.length - 1].s < 10) continue;
    out.push({ i: iC, s: s0, at: c.at });
  }
  return { twa, raw: out };
}

function sliceVals(arr, s, a, b) { const [i0, i1] = range(s, a, b); return Array.prototype.slice.call(arr, i0, i1); }

function maneuverMetrics(P, twdArr, twa, raw, st) {
  const { s } = P, list = [];
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k], s0 = r.s;
    // Fenster nicht in Nachbarmanöver laufen lassen
    const lim0 = k > 0 ? (raw[k - 1].s + s0) / 2 : -Infinity, lim1 = k < raw.length - 1 ? (raw[k + 1].s + s0) / 2 : Infinity;
    const A = (a) => Math.max(s0 + a, lim0), B = (b) => Math.min(s0 + b, lim1);
    const W = twdArr[r.i];
    // stabiler Kurs davor/danach; folgt das nächste Manöver rasch (Doppelwende), das Stück bis kurz vor dessen Drehung nehmen
    const pa0 = Math.min(A(-15), s0 - 7), pa1 = Math.min(s0 - 4, pa0 + 10);
    const short = B(18) < s0 + 11, qb0 = short ? Math.min(s0 + 18, raw[k + 1].s - 4) : B(18), qa0 = short ? Math.min(s0 + 8, qb0 - 3) : s0 + 8;
    const preH = circMean(sliceVals(P.hdg, s, pa0, pa1));
    const postH = circMean(sliceVals(P.hdg, s, qa0, qb0));
    const angle = Math.abs(wrap(postH - preH));
    if (!(angle >= st.minManeuverAngle)) continue;
    let bis = norm360(preH + wrap(postH - preH) / 2);
    const preTwa = median(sliceVals(twa, s, pa0, s0 - 4)), postTwa = median(sliceVals(twa, s, qa0, qb0));
    const cls = (a) => Math.abs(a) < st.upwindMax ? 'up' : Math.abs(a) > st.downwindMin ? 'down' : 'reach';
    const type = r.at === 'tack' ? 'tack' : 'gybe';
    if (type === 'gybe') bis = norm360(bis + 180);
    // Bisektor muss in der Nähe des aktuellen Winds liegen, sonst keine Wind-Info
    const bisector = Math.abs(wrap(bis - W)) < 35 ? bis : NaN;
    const rounding = type === 'tack' ? (cls(preTwa) !== 'up' || cls(postTwa) !== 'up') : (cls(preTwa) !== 'down' || cls(postTwa) !== 'down');

    // Speed
    const vIn = mean(sliceVals(P.sog, s, pa0, s0 - 4));
    const [m0, m1] = range(s, s0 - 5, B(15)); let iMin = m0; for (let i = m0; i < m1; i++) if (P.sog[i] < P.sog[iMin]) iMin = i;
    const vMin = P.sog[iMin];
    let t90 = NaN; { const [j1] = range(s, B(45), B(45)); for (let i = iMin; i < Math.max(j1, iMin); i++) if (P.sog[i] >= 0.9 * vIn) { t90 = s[i] - s0; break; } }
    const vOut = mean(sliceVals(P.sog, s, s0 + 15, B(25)));

    // verlorene Meter: Soll-VMG (Mittel aus stabil vorher/nachher) × Dauer − tatsächlicher Gewinn in Windrichtung
    const dir = type === 'tack' ? 1 : -1;
    const proj = (i) => (P.x[i] * Math.sin(W * D2R) + P.y[i] * Math.cos(W * D2R)) * dir;
    // VMG aus Positionen (konsistent mit dem gemessenen Raumgewinn), in kn
    const vmgAt = (a, b) => { const [i0, i1] = range(s, a, b); if (i1 - i0 < 3) return NaN; const j = i1 - 1; return (proj(j) - proj(i0)) / (s[j] - s[i0]) / KN; };
    // Referenz: stabile Phasen bis 60 s vor/nach dem Manöver, ohne Nachbarmanöver
    const pa = Math.max(s0 - 60, k > 0 ? raw[k - 1].s + st.lossPost : -Infinity), pb = s0 - st.lossPre;
    const qa = s0 + st.lossPost, qb = Math.min(s0 + 60, k < raw.length - 1 ? raw[k + 1].s - st.lossPre : Infinity);
    const vmgPre = pb - pa >= 5 ? vmgAt(pa, pb) : NaN;
    const vmgPost = qb - qa >= 5 ? vmgAt(qa, qb) : NaN;
    const vmgBase = Number.isFinite(vmgPre) && Number.isFinite(vmgPost) ? (vmgPre + vmgPost) / 2 : Number.isFinite(vmgPre) ? vmgPre : vmgPost;
    const wa = lowerBound(s, Math.max(s0 - st.lossPre, lim0)), wb = Math.min(P.n - 1, lowerBound(s, Math.min(s0 + st.lossPost, lim1)));
    const dur = s[wb] - s[wa];
    const made = proj(wb) - proj(wa);
    const metersLostLocal = vmgBase * KN * dur - made;

    // Krängung: neue Seite positiv normiert
    const heelPre = median(sliceVals(P.heel, s, pa0, s0 - 4));
    const heelPost = median(sliceVals(P.heel, s, s0 + 10, B(20)));
    const sgn = Math.sign(heelPost) || (postTwa < 0 ? -1 : 1);
    const hw = sliceVals(P.heel, s, s0 - 3, B(12)).map((h) => h * sgn);
    const heelPeak = hw.length ? Math.max(...hw) : NaN;
    const overshoot = heelPeak - Math.abs(heelPost);
    // Drehdauer: Kursrate > 4°/s
    const [d0, d1] = range(s, s0 - 10, B(10)); let tStart = NaN, tEnd = NaN;
    for (let i = d0 + 1; i < d1; i++) { const rate = Math.abs(wrap(P.hdg[i] - P.hdg[i - 1])) / (s[i] - s[i - 1] || P.dt); if (rate > 4) { if (!Number.isFinite(tStart)) tStart = s[i]; tEnd = s[i]; } }

    // Kurven für den Manöver-Steckbrief (−15 … +30 s, 0,5-s-Raster)
    const curve = { speed: [], vmg: [], heel: [], turn: [] };
    for (let tt = -15; tt <= 30; tt += 0.5) {
      const tq = s0 + tt; const ok = tq >= lim0 - 5 && tq <= lim1 + 5;
      const i = Math.min(P.n - 1, lowerBound(s, tq));
      if (!ok || Math.abs(s[i] - tq) > 1.5) { curve.speed.push(null); curve.vmg.push(null); curve.heel.push(null); curve.turn.push(null); continue; }
      curve.speed.push(P.sog[i]);
      curve.vmg.push(P.sog[i] * Math.cos(wrap(P.cog[i] - W) * D2R) * dir);
      curve.heel.push(P.heel[i] * sgn);
      curve.turn.push(Math.abs(wrap(P.hdg[i] - preH)));
    }

    list.push({
      idx: r.i, s: s0, t: P.t0 + s0 * 1000, type, rounding, side: postTwa < 0 ? 'stb' : 'bb',
      angle, bisector, preH, postH, preTwa, postTwa,
      vIn, vMin, vOut, dropPct: vIn > 0 ? (1 - vMin / vIn) * 100 : NaN, t90,
      vmgPre, vmgPost, vmgBase, metersLostLocal, made, lossWindow: dur,
      heelPre, heelPost, heelPeak, overshoot, turnTime: Number.isFinite(tStart) ? tEnd - tStart : NaN,
      curve,
    });
  }
  return list;
}

// ---------- Schläge ----------
function buildLegs(P, twa, twdArr, mans, st) {
  const cuts = [0, ...mans.map((m) => m.idx), P.n - 1];
  const legs = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const sA = P.s[cuts[k]] + (k > 0 ? 8 : 0), sB = P.s[cuts[k + 1]] - (k < cuts.length - 2 ? 5 : 0);
    if (sB - sA < 8) continue;
    const [i0, i1] = range(P.s, sA, sB);
    const sp = [], vm = [], ta = [], he = []; let mv = 0;
    for (let i = i0; i < i1; i++) {
      if (!P.moving[i]) continue; mv++;
      sp.push(P.sog[i]); ta.push(twa[i]); he.push(P.heel[i]);
      vm.push(P.sog[i] * Math.cos(wrap(P.cog[i] - twdArr[i]) * D2R));
    }
    if (mv < 10) continue;
    const mt = median(ta), at = Math.abs(mt);
    const course = at < st.upwindMax ? 'up' : at > st.downwindMin ? 'down' : 'reach';
    const dx = P.x[i1 - 1] - P.x[i0], dy = P.y[i1 - 1] - P.y[i0];
    legs.push({ i0, i1, s0: sA, s1: sB, dur: sB - sA, course, side: mt < 0 ? 'stb' : 'bb', twa: at, speed: mean(sp), speedMax: sp.reduce((a, v) => (v > a ? v : a), 0), vmg: course === 'down' ? -mean(vm) : mean(vm), heel: mean(he), heelStd: std(he), dist: Math.hypot(dx, dy) });
  }
  return legs;
}

// ---------- Statistik & Polar ----------
// VMG aus Positionsänderung über ±5 s (robust gegen COG-Rauschen), kn
function vmgFromPositions(P, twdArr) {
  const out = new Float64Array(P.n), h = Math.max(1, Math.round(5 / P.dt));
  for (let i = 0; i < P.n; i++) {
    const a = Math.max(0, i - h), b = Math.min(P.n - 1, i + h), W = twdArr[i] * D2R;
    const d = (P.x[b] - P.x[a]) * Math.sin(W) + (P.y[b] - P.y[a]) * Math.cos(W);
    out[i] = (P.s[b] - P.s[a]) > 0 ? d / (P.s[b] - P.s[a]) / KN : 0;
  }
  return out;
}

function courseStats(P, twa, twdArr, mans, st, mask = null) {
  const nearMan = new Uint8Array(P.n);
  for (const m of mans) { const [a, b] = range(P.s, m.s - 10, m.s + 20); for (let i = a; i < b; i++) nearMan[i] = 1; }
  const groups = {};
  const key = (c, sd) => `${c}_${sd}`;
  const vmgArr = vmgFromPositions(P, twdArr);
  for (let i = 0; i < P.n; i++) {
    if (!P.moving[i] || nearMan[i] || (mask && !mask[i])) continue;
    const at = Math.abs(twa[i]); const c = at < st.upwindMax ? 'up' : at > st.downwindMin ? 'down' : 'reach';
    const sd = twa[i] < 0 ? 'stb' : 'bb';
    for (const kk of [key(c, sd), key(c, 'all')]) { (groups[kk] ||= { sog: [], vmg: [], twa: [], heel: [] }); const g = groups[kk]; g.sog.push(P.sog[i]); g.vmg.push(c === 'down' ? -vmgArr[i] : vmgArr[i]); g.twa.push(at); g.heel.push(P.heel[i]); }
  }
  const stats = {};
  for (const [k, g] of Object.entries(groups)) { const q80 = quantile(g.vmg, 0.8); stats[k] = { n: g.sog.length, time: g.sog.length * P.dt, speed: mean(g.sog), speedP90: quantile(g.sog, 0.9), vmg: mean(g.vmg), vmgP90: quantile(g.vmg, 0.9),
    twaBest: median(g.twa.filter((_, j) => g.vmg[j] >= q80)), speedBest: median(g.sog.filter((_, j) => g.vmg[j] >= q80)), twa: median(g.twa), heel: mean(g.heel), heelAbs: mean(g.heel.map(Math.abs)), heelStd: std(g.heel), speedStd: std(g.sog) }; }
  return { stats, nearMan, vmgArr };
}

// Zielwerte des "aktuellen Polars": Ø-Niveau und Bestwerte (oberste 20 % VMG) der stabilen Phasen
const mkTarget = (g) => g && g.n > 30 ? { vmgAvg: g.vmg, vmg: g.vmgP90, twa: g.twaBest, speed: g.speedBest } : null;

// Abschnitte der Session: aufeinanderfolgende Schläge gleicher Kursart = eine Kreuz, ein Vorwind- oder Raumschenkel
export function sections(A) {
  const out = [], cnt = { up: 0, down: 0, reach: 0 }, names = { up: 'Kreuz', down: 'Vorwind', reach: 'Raum' };
  for (const l of A.legs) {
    const last = out[out.length - 1];
    if (last && last.course === l.course) { last.i1 = l.i1; last.s1 = l.s1; last.legs++; continue; }
    out.push({ course: l.course, i0: l.i0, i1: l.i1, s0: l.s0, s1: l.s1, legs: 1 });
  }
  // sehr kurze Raumstücke (z. B. an der Tonne) nicht als eigenen Abschnitt zeigen
  const list = out.filter((s) => s.s1 - s.s0 >= (s.course === 'reach' ? 90 : 45));
  for (const s of list) { s.no = ++cnt[s.course]; s.name = `${names[s.course]} ${s.no}`; s.dur = s.s1 - s.s0; }
  return list;
}

// Polar & Kursstatistik nur für ausgewählte Indizes (mask[i] = 1)
export function subsetStats(A, mask) {
  const { stats, nearMan } = courseStats(A.P, A.twa, A.twd, A.maneuvers, A.settings, mask);
  const polar = buildPolar(A.P, A.twa, nearMan, A.sensor && A.sensor.tws, mask);
  polar.targetUp = mkTarget(stats.up_all); polar.targetDown = mkTarget(stats.down_all);
  return { stats, polar };
}

function buildPolar(P, twa, nearMan, tws, mask = null) {
  const bins = [];
  for (let a = 0; a < 180; a += 5) bins.push({ twa: a + 2.5, v: [] });
  const pts = [];
  const step = Math.max(1, Math.round(1 / P.dt));
  for (let i = 0; i < P.n; i++) {
    if (!P.moving[i] || nearMan[i] || (mask && !mask[i])) continue;
    const at = Math.abs(twa[i]); const b = Math.min(35, Math.floor(at / 5)); bins[b].v.push(P.sog[i]);
    if (i % step === 0) pts.push([twa[i], P.sog[i], P.heel[i], tws ? tws[i] : null]);
  }
  // nur Winkelbereiche mit genügend Daten (≥ 2 % der Fahrt bzw. ≥ 40 Messpunkte)
  const total = bins.reduce((a, b) => a + b.v.length, 0), minN = Math.max(40, total * 0.02);
  const curve = bins.map((b) => ({ twa: b.twa, n: b.v.length, p90: b.v.length >= minN ? quantile(b.v, 0.9) : null, mean: b.v.length >= minN ? mean(b.v) : null }));
  return { curve, pts };
}

// Ohne Krängungssensor (z. B. nur Uhr-GPS) ist die Windachse mehrdeutig (W, W±90°, W+180°).
// Entscheidung über das Segelverhalten: Wenden kosten mehr Speed als Halsen, am Wind ist man
// langsamer als vor dem Wind, und die richtige Achse erklärt die meisten Kurswechsel als Manöver.
const AXIS_GAP = 15; // Punkte-Vorsprung, ab dem die Windachse ohne Krängung als eindeutig gilt
function chooseAxisWithoutHeel(P, base, st) {
  // alle Richtungen im 10°-Raster testen (Basis eingeschlossen); die Feinjustierung übernimmt danach die Manöver-Kalibrierung
  const cand = [base]; for (let W = 0; W < 360; W += 10) if (Math.abs(wrap(W - base)) >= 5) cand.push(W);
  const res = cand.map((W) => {
    const twd = new Float64Array(P.n).fill(W);
    const d = detectManeuvers(P, twd, st), m = maneuverMetrics(P, twd, d.twa, d.raw, st);
    const t = m.filter((x) => x.type === 'tack' && !x.rounding), g = m.filter((x) => x.type === 'gybe' && !x.rounding);
    const dT = median(t.map((x) => x.dropPct)), dG = median(g.map((x) => x.dropPct));
    const up = [], dn = [];
    for (let i = 0; i < P.n; i++) if (P.moving[i]) { const a = Math.abs(d.twa[i]); if (a < st.upwindMax) up.push(P.sog[i]); else if (a > st.downwindMin) dn.push(P.sog[i]); }
    const vU = mean(up), vD = mean(dn), vAvg = (vU + vD) / 2 || 1;
    const score = (Number.isFinite(dT) && Number.isFinite(dG) ? dT - dG : 0) + 40 * ((vD - vU) / vAvg || 0);
    return { W, score, n: t.length + g.length };
  });
  // Wichtigstes Merkmal: Die richtige Achse erklärt fast alle Kurswechsel als Wenden/Halsen, eine quer liegende nur einzelne
  const nMax = Math.max(...res.map((x) => x.n)), wN = 100 * Math.min(1, nMax / 6);
  for (const x of res) x.score += nMax ? wN * x.n / nMax : 0;
  res.sort((a, b) => b.score - a.score);
  // Alternativen = beste Kandidaten, die sich deutlich (> 40°) von der gewählten Richtung unterscheiden
  const alts = []; for (const r of res.slice(1)) if (Math.abs(wrap(r.W - res[0].W)) > 40 && alts.every((x) => Math.abs(wrap(x.W - r.W)) > 40)) alts.push(r);
  return { best: res[0].W, candidates: [res[0], ...alts.slice(0, 3)], ambiguous: nMax < 4 || (alts.length > 0 && res[0].score - alts[0].score < AXIS_GAP) };
}

// ---------- Hauptfunktion ----------
export function analyze(track, settings = {}) {
  const st = { ...DEFAULTS, ...settings };
  for (const k of ['lossPre', 'lossPost']) st[k] = lossWindow(k, st[k]);
  const P = prepare(track, st);
  const sensor = windFromSensor(track, P);
  let baseTWD = estimateTWDFromHeadings(P);
  let heelCount = 0; for (let i = 0; i < P.n; i += 2) if (P.moving[i] && Math.abs(P.heel[i]) > 5) heelCount++;
  const hasHeel = heelCount >= 50;
  let axis = null;
  if (Number.isFinite(st.twdBase)) baseTWD = st.twdBase; // vom Nutzer gewählte Windachse, wird weiter kalibriert
  else if (!hasHeel && !(st.twdMode === 'manual' && Number.isFinite(st.twd)) && !(st.twdMode === 'sensor' && sensor)) {
    axis = chooseAxisWithoutHeel(P, baseTWD, st); baseTWD = axis.best;
  }
  let twdArr, windSource, windPoints = [];
  const mode = st.twdMode === 'sensor' && !sensor ? 'auto' : st.twdMode;

  const manual = mode === 'manual' && Number.isFinite(st.twd);
  if (manual) baseTWD = st.twd;
  if (mode === 'sensor') { twdArr = sensor.twd; windSource = 'Calypso-Windmesser'; }
  else if (manual && st.twdFollow === false) { twdArr = new Float64Array(P.n).fill(st.twd); windSource = 'manuell (fest)'; }
  else {
    // Kalibrierung: Basis aus Kursen -> Manöver -> Winkelhalbierende -> zeitlicher Windverlauf (2 Iterationen)
    twdArr = new Float64Array(P.n).fill(baseTWD);
    for (let it = 0; it < (manual ? 4 : 2); it++) {
      const d = detectManeuvers(P, twdArr, st);
      const m = maneuverMetrics(P, twdArr, d.twa, d.raw, st);
      const w = windFromManeuvers(P, m, baseTWD, manual);
      twdArr = w.twd; windPoints = w.points;
    }
    windSource = manual ? 'manuell, Winddreher aus Manövern' : hasHeel ? 'aus Kursen & Manövern kalibriert' : 'aus Kursen & Manövern kalibriert (ohne Krängung)';
  }

  const det = detectManeuvers(P, twdArr, st);
  const maneuvers = maneuverMetrics(P, twdArr, det.twa, det.raw, st);
  const twa = det.twa;
  const legs = buildLegs(P, twa, twdArr, maneuvers, st);
  const { stats, nearMan, vmgArr } = courseStats(P, twa, twdArr, maneuvers, st);
  const polar = buildPolar(P, twa, nearMan, sensor && sensor.tws);

  // Zielwerte des "aktuellen Polars": Ø-Niveau und Bestwerte (oberste 20 % VMG) der stabilen Phasen
  polar.targetUp = mkTarget(stats.up_all); polar.targetDown = mkTarget(stats.down_all);
  // verlorene Meter: Soll-VMG × Fenster − tatsächlicher Raumgewinn
  //  metersLost      gegen Ø-VMG der Session auf diesem Kurs (Standardwert)
  //  metersLostPolar gegen Ziel-VMG (Bestwerte, oberste 20 %)
  //  metersLostLocal gegen VMG unmittelbar vor/nach dem Manöver
  for (const m of maneuvers) {
    const tgt = m.type === 'tack' ? polar.targetUp : polar.targetDown;
    m.metersLost = tgt ? tgt.vmgAvg * KN * m.lossWindow - m.made : m.metersLostLocal;
    m.metersLostPolar = tgt ? tgt.vmg * KN * m.lossWindow - m.made : NaN;
  }

  // Manueller Wind weit daneben → kaum Manöver erkannt, die Nachführung hat keinen Anhalt. Dann mit der Automatik
  // vergleichen und deren Richtung vorschlagen, wenn sie deutlich mehr Kurswechsel als Wenden/Halsen erklärt.
  // Etwa entgegengesetzter Wind fällt nur an der Krängung auf: Das Boot würde dann überwiegend nach Luv krängen.
  let windSuggest = null, windwardHeel = false;
  if (manual && hasHeel) { let ok = 0, n = 0; for (let i = 0; i < P.n; i += 2) if (P.moving[i] && Math.abs(P.heel[i]) > 5 && Math.abs(twa[i]) < 150) { n++; if ((twa[i] < 0) === (P.heel[i] < 0)) ok++; } windwardHeel = n > 50 && ok / n < 0.35; }
  if (manual && st.twdFollow !== false && (windwardHeel || maneuvers.length < 4 || windPoints.length < 0.5 * maneuvers.length)) {
    const a = analyze(track, { ...settings, twdMode: 'auto', twdBase: null }).summary, own = maneuvers.filter((m) => !m.rounding).length;
    const here = circMean(Array.from(twdArr).filter((_, i) => i % 10 === 0));
    if ((windwardHeel || a.nTacks + a.nGybes > 1.5 * own + 1) && Math.abs(wrap(a.twd - here)) > 15) windSuggest = Math.round(a.twd) % 360;
  }

  // Vorschlag Krängungs-Nullpunkt: Am-Wind beide Bugs symmetrisch
  const hs = stats.up_stb, hb = stats.up_bb;
  const heelOffsetSuggest = hs && hb && hs.n > 50 && hb.n > 50 ? (hs.heel + hb.heel) / 2 + (st.heelOffset || 0) : null;

  // Kennzahlen
  let maxSog = 0, sumSog = 0, nMov = 0, maxHeel = 0;
  for (let i = 0; i < P.n; i++) { if (P.sog[i] > maxSog) maxSog = P.sog[i]; if (P.moving[i]) { sumSog += P.sog[i]; nMov++; } if (Math.abs(P.heel[i]) > Math.abs(maxHeel)) maxHeel = P.heel[i]; }
  let dist = 0; for (let i = 1; i < P.n; i++) if (P.moving[i]) dist += Math.hypot(P.x[i] - P.x[i - 1], P.y[i] - P.y[i - 1]);
  // Datenqualität: GPS-Lücken (> 5 s), Sprünge (unmöglich schnell), Kompass, Krängungssensor
  let gaps = 0, gapMax = 0, jumps = 0;
  for (let i = 1; i < P.n; i++) {
    const dt = P.s[i] - P.s[i - 1];
    if (dt > 5) { gaps++; if (dt > gapMax) gapMax = dt; }
    else if (dt > 0 && Math.hypot(P.x[i] - P.x[i - 1], P.y[i] - P.y[i - 1]) / dt > 20) jumps++; // > ~39 kn
  }
  const quality = { compassBad: !!(P.hdgCheck && !P.hdgCheck.ok), compassPct: P.hdgCheck ? Math.round(P.hdgCheck.R * 100) : null, gaps, gapMax: Math.round(gapMax), jumps, noHeel: !hasHeel && /vkx|csv/i.test(track.meta?.format || track.meta?.type || '') };
  const issues = [];
  if (quality.compassBad) issues.push({ key: 'compass', short: 'Kompass unplausibel', text: `Der Kompass folgt dem GPS-Kurs nur zu ${quality.compassPct} % – vermutlich nicht kalibriert oder gestört. Bootsrichtung kommt aus dem GPS-Kurs. Atlas in der Vakaros-App neu kalibrieren.` });
  if (gaps) issues.push({ key: 'gaps', short: `${gaps} GPS-Lücke${gaps === 1 ? '' : 'n'}`, text: `${gaps} Lücke${gaps === 1 ? '' : 'n'} in der Aufzeichnung (längste ${Math.round(gapMax)} s) – dort fehlen Track und Werte.` });
  if (jumps >= 3) issues.push({ key: 'jumps', short: `${jumps} GPS-Sprünge`, text: `${jumps} unmögliche Positionssprünge (über 39 kn) – schlechter GPS-Empfang; Max-Speed und Strecke können zu hoch sein.` });
  const tacks = maneuvers.filter((m) => m.type === 'tack' && !m.rounding), gybes = maneuvers.filter((m) => m.type === 'gybe' && !m.rounding);
  const twdMean = circMean(Array.from(twdArr).filter((_, i) => i % 10 === 0));
  let twdMin = 0, twdMax = 0; for (let i = 0; i < P.n; i += 10) { const d = wrap(twdArr[i] - twdMean); twdMin = Math.min(twdMin, d); twdMax = Math.max(twdMax, d); }

  const summary = {
    start: track.t[0], end: track.t[P.n - 1], duration: P.s[P.n - 1], distance: dist,
    maxSpeed: maxSog, avgSpeed: nMov ? sumSog / nMov : 0, maxHeel,
    nTacks: tacks.length, nGybes: gybes.length, nRoundings: maneuvers.filter((m) => m.rounding).length,
    tackAngle: median(tacks.map((m) => m.angle)), gybeAngle: median(gybes.map((m) => m.angle)),
    tackLoss: median(tacks.map((m) => m.metersLost)), gybeLoss: median(gybes.map((m) => m.metersLost)),
    tackOvershoot: median(tacks.map((m) => m.overshoot)), tackT90: median(tacks.map((m) => m.t90)),
    vmgUp: stats.up_all?.vmg, vmgDown: stats.down_all?.vmg,
    twd: twdMean, twdRange: [twdMin, twdMax], baseTWD, windSource, windSuggest, windwardHeel,
    tws: sensor ? mean(Array.from(sensor.tws)) : st.tws, hasWindSensor: !!sensor,
    heelOffsetSuggest, center: [P.lat0, P.lon0], hasHeel,
    hdgSource: P.hdgSource, hdgCheck: P.hdgCheck, hdgOffset: P.hdgOffset, quality, issues,
    windAlternatives: axis ? axis.candidates.slice(1).map((c) => c.W) : [], windAmbiguous: axis ? axis.ambiguous : false,
  };

  return { settings: st, track, P, twd: twdArr, twa, vmg: vmgArr, sensor, maneuvers, legs, stats, polar, summary, windPoints };
}

export const fmt = {
  n: (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '–'),
  time: (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  date: (ms) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }),
  dur: (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`; },
};
export const helpers = { median, mean, quantile, circMean, std };
