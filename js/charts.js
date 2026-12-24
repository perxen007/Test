// Diagramme: Zeitstrahl, Manöver-Steckbrief, Polar, Streudiagramme (uPlot + Canvas).
/* global uPlot */
import { colorAt } from './map.js';
import { helpers, wrap } from './analysis.js';

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const axis = (extra = {}) => ({ stroke: css('--muted'), grid: { stroke: css('--grid'), width: 1 }, ticks: { stroke: css('--grid'), width: 1 }, font: '11px system-ui', ...extra });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// größter/kleinster Wert ohne Math.max(...liste): die Zahl der Argumente ist begrenzt (Safari 65536), lange Sessions haben mehr Punkte
const maxOf = (a, start = -Infinity) => { let m = start; for (const v of a) if (v > m) m = v; return m; };
const minOf = (a, start = Infinity) => { let m = start; for (const v of a) if (v < m) m = v; return m; };
export const C = { speed: '#3b82f6', vmg: '#a855f7', heel: '#eab308', twd: '#14b8a6', target: '#22c55e', hr: '#f43f5e' };

function sizeOf(el) { const r = el.getBoundingClientRect(); return { width: Math.max(200, r.width), height: Math.max(120, r.height) }; }
function autoResize(u, el, withLegend = false) {
  // withLegend: Behälter hat feste Höhe → Legende (unter der Grafik) mit einrechnen, damit sie nicht in die nächste Zeile ragt
  // Ausgeblendete Ansicht (display:none → Größe 0) nicht vermessen: sonst schrumpft die Grafik auf Mindestbreite,
  // die Legende bricht vielfach um und beim Wiedereinblenden bleibt nur ein schmaler Streifen übrig.
  const fit = () => {
    const r = el.getBoundingClientRect(); if (r.width < 20 || r.height < 20) return;
    const s = sizeOf(el);
    if (withLegend) {
      if (Math.abs(u.width - s.width) > 1) u.setSize({ width: s.width, height: u.height }); // erst Breite → Legende richtig umbrechen
      const extra = [...u.root.querySelectorAll('.u-legend, .u-title')].reduce((h, e) => h + e.offsetHeight, 0);
      s.height = Math.max(70, s.height - extra - 2);
    }
    if (Math.abs(u.width - s.width) > 1 || Math.abs(u.height - s.height) > 1) u.setSize(s);
  };
  const ro = new ResizeObserver(fit); ro.observe(el); u._ro = ro; if (withLegend) fit();
}
export function destroy(u) { if (u) { u._ro?.disconnect(); if (u._mouseup) document.removeEventListener('mouseup', u._mouseup); u.destroy(); } }

// Beschriftung des gerade aufgezogenen Bereichs (Maus & Touch): Uhrzeit von–bis und Dauer
const durTxt = (s) => s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1).replace('.', ',') + ' h';
function selLabel(u) {
  let lab = u._selLab;
  if (!lab) { lab = u._selLab = document.createElement('div'); lab.className = 'u-sel-label'; u.over.appendChild(lab); }
  const { left, width } = u.select;
  if (!(width > 2)) { lab.hidden = true; return; }
  const a = u.posToVal(left, 'x'), b = u.posToVal(left + width, 'x');
  lab.hidden = false; lab.textContent = `${hhmmss(a).slice(0, 5)}–${hhmmss(b).slice(0, 5)} · ${durTxt(b - a)}`;
  const w = lab.offsetWidth, W = u.over.clientWidth;
  lab.style.left = Math.max(0, Math.min(W - w, left + width / 2 - w / 2)) + 'px';
}
// Touch-Bedienung (iPad):
//  • 1 Finger seitlich wischen: Cursor bewegen, senkrecht: Seite scrollen (macht der Browser, siehe touch-action im CSS), kurz antippen: onTap (z. B. Video springt dorthin)
//  • Doppeltipp, beim 2. Tipp liegen lassen und wischen: Bereich auswählen (wie Aufziehen mit der Maus)
//  • 2 Finger auflegen: Bereich zwischen den Fingern auswählen, beim Loslassen übernehmen
//  • Doppeltipp ohne Wischen: wieder alles zeigen (wie Doppelklick)
function touchCursor(u, { onMove, onTap } = {}) {
  const over = u.over, canSel = !!u.cursor.drag?.x;
  let mode = null, x0 = 0, xs = 0, ys = 0, ts = 0, moved = false, lastTap = 0, lastX = -999;
  const rel = (t) => { const r = over.getBoundingClientRect(); return Math.max(0, Math.min(r.width, t.clientX - r.left)); };
  const cur = (x) => { u.setCursor({ left: x, top: 10 }); onMove && onMove(u.posToVal(x, 'x')); };
  const sel = (a, b) => { u.setSelect({ left: Math.min(a, b), width: Math.abs(b - a), top: 0, height: over.clientHeight }, false); selLabel(u); };
  const clear = () => { u.setSelect({ left: 0, width: 0, top: 0, height: 0 }, false); selLabel(u); };
  const commit = () => { const { left, width } = u.select; clear(); if (width > 8) u.setScale('x', { min: u.posToVal(left, 'x'), max: u.posToVal(left + width, 'x') }); };
  const resetZoom = () => { const d = u.data[0]; u.setScale('x', { min: d[0], max: d[d.length - 1] }); };
  over.addEventListener('touchstart', (e) => {
    const T = e.touches;
    if (T.length > 1) e.preventDefault();
    if (canSel && T.length >= 2) { mode = 'two'; sel(rel(T[0]), rel(T[1])); return; }
    if (T.length !== 1) return;
    const x = rel(T[0]), now = Date.now(); moved = false; xs = x; ys = T[0].clientY; ts = now;
    if (canSel && now - lastTap < 350 && Math.abs(x - lastX) < 40) { e.preventDefault(); mode = 'sel'; x0 = x; sel(x, x); }
    else mode = 'wait'; // Richtung noch offen: seitlich = Cursor, senkrecht = Seite scrollen
  }, { passive: false });
  over.addEventListener('touchmove', (e) => {
    const T = e.touches;
    if (mode === 'wait' && T[0]) {
      const dx = Math.abs(rel(T[0]) - xs), dy = Math.abs(T[0].clientY - ys);
      if (Math.max(dx, dy) < 6) return;
      if (dy > dx) { mode = null; lastTap = 0; return; }
      mode = 'cur'; moved = true;
    }
    if (!mode) return; // Browser scrollt
    if (e.cancelable) e.preventDefault();
    if (mode === 'two') { if (T.length >= 2) sel(rel(T[0]), rel(T[1])); return; }
    if (!T[0]) return; const x = rel(T[0]);
    if (Math.abs(x - xs) > 8) moved = true;
    if (mode === 'sel') sel(x0, x); else if (mode === 'cur') cur(x);
  }, { passive: false });
  const end = (e) => {
    if (mode === 'two') { if (!e.touches.length) { mode = null; lastTap = 0; commit(); } return; }
    if (mode === 'sel') { mode = null; lastTap = 0; if (moved && u.select.width > 8) commit(); else { clear(); resetZoom(); } return; }
    if (mode === 'wait') { // angetippt
      mode = null; e.preventDefault(); cur(xs); // preventDefault: kein nachgemachter Mausklick
      if (Date.now() - ts < 300) { lastTap = Date.now(); lastX = xs; onTap && onTap(u.posToVal(xs, 'x')); } else lastTap = 0;
    } else if (mode === 'cur') { mode = null; lastTap = 0; }
  };
  over.addEventListener('touchend', end); over.addEventListener('touchcancel', (e) => { if (mode === 'sel' || mode === 'two') clear(); mode = null; });
  // Touch löst wegen preventDefault kein „click“ aus (siehe end) – hier nur die Maus
  if (onTap) over.addEventListener('click', () => { if (u.cursor.left >= 0) onTap(u.posToVal(u.cursor.left, 'x')); });
  // Maus: Beschriftung beim Aufziehen
  if (canSel) { over.addEventListener('mousemove', (e) => { if (e.buttons & 1) selLabel(u); }); document.addEventListener('mouseup', u._mouseup = () => setTimeout(() => u._selLab && selLabel(u), 0)); /* wird in destroy() wieder entfernt */ }
}

// ---------- Zeitstrahl ----------
const hhmm = (sec) => new Date(sec * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const hhmmss = (sec) => new Date(sec * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const timeAxis = () => axis({ values: (u, splits) => { const short = splits.length > 1 && splits[1] - splits[0] < 60; return splits.map(short ? hhmmss : hhmm); } });
const xSeries = { value: (u, v) => v == null ? '–' : new Date(v * 1000).toLocaleTimeString('de-DE') };

export function timeline(el, A, { onCursor, onRange, onTap, showTwd = true, simple = false } = {}) {
  const P = A.P, step = Math.max(1, Math.round(1 / P.dt)); // 1 Hz reicht für die Übersicht
  const xs = [], sp = [], vm = [], he = [], tw = [];
  const W0 = A.summary.twd; // Wind als Abweichung vom Mittel zeichnen, sonst springt die Linie bei Nordwind zwischen 0° und 360°
  for (let i = 0; i < P.n; i += step) { xs.push((P.t0 + P.s[i] * 1000) / 1000); sp.push(P.sog[i]); vm.push(Math.abs(A.vmg[i])); he.push(P.heel[i]); tw.push(W0 + wrap(A.twd[i] - W0)); }
  const series = [xSeries,
    { label: 'Speed', stroke: C.speed, width: 1.4, value: (u, v) => v == null ? '–' : v.toFixed(1) + ' kn' },
    { label: 'VMG', stroke: C.vmg, width: 1.2, dash: [4, 3], value: (u, v) => v == null ? '–' : v.toFixed(1) + ' kn' },
    { label: 'Krängung', stroke: C.heel, width: 1.2, scale: 'deg', value: (u, v) => v == null ? '–' : v.toFixed(0) + '°' },
  ];
  const data = [xs, sp, vm, he];
  if (showTwd) { series.push({ label: 'Wind', stroke: C.twd, width: 1.5, scale: 'twd', value: (u, v) => v == null ? '–' : ((Math.round(v) % 360) + 360) % 360 + '°' }); data.push(tw); }
  for (const b of A.bio || []) {
    const v = []; for (let i = 0; i < P.n; i += step) v.push(Number.isFinite(b.hr[i]) ? b.hr[i] : null);
    series.push({ label: '❤️ ' + b.label, stroke: b.color, width: 1.5, scale: 'bpm', value: (u, x) => x == null ? '–' : Math.round(x) + ' bpm' }); data.push(v);
  }
  const opts = {
    ...sizeOf(el), series,
    scales: { x: { time: true }, y: { range: (u, a, b) => [0, Math.max(4, Math.ceil(b))] }, deg: { range: [-45, 45] }, twd: { range: (u, a, b) => [a - 10, b + 10] }, bpm: { range: (u, a, b) => [Math.max(40, (a ?? 60) - 10), (b ?? 180) + 5] } },
    axes: [timeAxis(), axis({ label: 'kn', size: 40 }), axis({ scale: 'deg', side: 1, grid: { show: false }, size: 40, values: (u, v) => v.map((x) => x + '°') })],
    cursor: { drag: { x: true, y: false }, points: { size: 6 } },
    legend: { live: true },
    hooks: {
      setCursor: [(u) => {
        const L = u._link; // gekoppelte Zeitleisten (mehrere Boote): Cursor zeitgleich mitführen
        if (L && !L.busy && u.cursor.left >= 0) {
          L.busy = true; const x = u.posToVal(u.cursor.left, 'x');
          for (const o of L.members) if (o !== u) o.setCursor({ left: o.valToPos(x, 'x'), top: 20 });
          L.busy = false; if (L.onTime) L.onTime(x, u);
        }
        const i = u.cursor.idx; if (i != null && onCursor && !u._prog && u.cursor.left <= u.over.clientWidth) onCursor(Math.min(P.n - 1, i * step));
      }],
      setScale: [(u, key) => {
        if (key !== 'x') return;
        const L = u._link;
        if (L && !L.busy) { L.busy = true; for (const o of L.members) if (o !== u) o.setScale('x', { min: u.scales.x.min, max: u.scales.x.max }); L.busy = false; }
        if (onRange && !(u._quietUntil > Date.now())) onRange(u.scales.x.min, u.scales.x.max);
      }],
      draw: [(u) => { // Zeiten, in denen das Boot außerhalb des Kartenausschnitts ist, grau abdecken
        if (!u._shade?.length) return;
        const ctx = u.ctx; ctx.save(); ctx.fillStyle = css('--panel') + 'cc';
        for (const [a, b] of u._shade) {
          const x0 = Math.max(u.bbox.left, u.valToPos(a, 'x', true)), x1 = Math.min(u.bbox.left + u.bbox.width, u.valToPos(b, 'x', true));
          if (x1 > x0) ctx.fillRect(x0, u.bbox.top, x1 - x0, u.bbox.height);
        }
        ctx.restore();
      }],
    },
  };
  const u = new uPlot(opts, data, el);
  u._step = step; autoResize(u, el, true); touchCursor(u, { onTap });
  if (simple) for (let k = 2; k <= (showTwd ? 4 : 3); k++) u.setSeries(k, { show: false }); // nur Speed (+ Puls); per Legende zuschaltbar
  return u;
}
// Zeitbereich setzen, ohne onRange auszulösen (für die Kopplung Karte → Zeitleiste)
export function setTimelineRange(u, min, max, shade = null) {
  if (!u) return;
  u._shade = shade; u._quietUntil = Date.now() + 250;
  if (min == null) { min = u.data[0][0]; max = u.data[0][u.data[0].length - 1]; }
  u.setScale('x', { min, max });
}
// Zeitleisten koppeln (gleicher Zeitbereich, Cursor & Zoom synchron); onTime(sec) beim Bewegen des Cursors
export function linkTimelines(list, onTime = null) {
  const L = { members: list.filter(Boolean), busy: false, onTime };
  for (const u of L.members) u._link = L;
  return L;
}
export function setTimelineCursor(u, idx) { if (!u) return; const i = Math.round(idx / u._step); const x = u.data[0][i]; if (x == null) return;
  // von der App gesetzt: nicht zurückmelden – liegt die Stelle außerhalb des gezoomten Bereichs, käme sonst eine falsche zurück
  u._prog = true; try { u.setCursor({ left: u.valToPos(x, 'x'), top: 20 }); } finally { u._prog = false; }
}

// ---------- Pulsverlauf aller Personen (Speed als Hintergrund) ----------
export function hrTimeline(el, A) {
  const P = A.P, step = Math.max(1, Math.round(1 / P.dt));
  const xs = [], sp = [], hrs = A.bio.map(() => []), bbs = A.bio.filter((b) => b.bb), bbv = bbs.map(() => []);
  for (let i = 0; i < P.n; i += step) { xs.push((P.t0 + P.s[i] * 1000) / 1000); sp.push(P.sog[i]); A.bio.forEach((b, k) => hrs[k].push(Number.isFinite(b.hr[i]) ? b.hr[i] : null)); bbs.forEach((b, k) => bbv[k].push(Number.isFinite(b.bb[i]) ? b.bb[i] : null)); }
  const opts = {
    ...sizeOf(el),
    series: [xSeries, { label: 'Speed', stroke: css('--muted') + '88', fill: css('--grid'), width: 1, scale: 'kn', value: (u, v) => v == null ? '–' : v.toFixed(1) + ' kn' },
      ...A.bio.map((b) => ({ label: '❤️ ' + b.label, stroke: b.color, width: 1.6, value: (u, v) => v == null ? '–' : Math.round(v) + ' bpm' })),
      ...bbs.map((b) => ({ label: '🔋 ' + b.label, stroke: '#22d3ee', dash: [6, 4], width: 1.6, scale: 'bb', value: (u, v) => v == null ? '–' : Math.round(v) + ' %' }))],
    scales: { x: { time: true }, kn: { range: (u, a, b) => [0, b * 1.1] }, bb: { range: [0, 100] } },
    axes: [timeAxis(), axis({ size: 44, values: (u, v) => v.map((x) => x + '') }), axis({ scale: 'kn', side: 1, grid: { show: false }, size: 40, values: (u, v) => v.map((x) => x + ' kn') })],
    hooks: { drawClear: [(u) => { // Manöver als senkrechte Linien
      const ctx = u.ctx; ctx.save();
      for (const m of A.maneuvers) { if (m.rounding) continue; const x = u.valToPos(m.t / 1000, 'x', true); ctx.strokeStyle = m.type === 'tack' ? 'rgba(245,179,1,.35)' : 'rgba(239,68,68,.35)'; ctx.beginPath(); ctx.moveTo(x, u.bbox.top); ctx.lineTo(x, u.bbox.top + u.bbox.height); ctx.stroke(); }
      ctx.restore(); }] },
  };
  const u = new uPlot(opts, [xs, sp, ...hrs, ...bbv], el); autoResize(u, el, true); touchCursor(u); return u;
}

// ---------- Puls ↔ Krängung / Speed / Windwinkel (alle Personen) ----------
export function bioScatter(canvas, A, { x = 'heel' } = {}) {
  const dpr = window.devicePixelRatio || 1, r0 = canvas.getBoundingClientRect();
  const W = r0.width, H = r0.height; canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const m = { l: 48, r: 12, t: 24, b: 30 };
  const sets = A.bio.map((b) => ({ color: b.color, pts: b.pts.filter((p) => x !== 'heel' || Math.abs(p[3]) < A.settings.upwindMax).map((p) => [x === 'heel' ? Math.abs(p[0]) : x === 'speed' ? p[2] : Math.abs(p[3]), p[1]]) }));
  const all = sets.flatMap((s) => s.pts); if (!all.length) return;
  const xmax = x === 'heel' ? 40 : x === 'twa' ? 180 : Math.ceil(maxOf(all.map((p) => p[0])));
  const ys = all.map((p) => p[1]), y0 = Math.floor(minOf(ys) / 10) * 10, y1 = Math.ceil(maxOf(ys) / 10) * 10;
  const X = (v) => m.l + v / xmax * (W - m.l - m.r), Y = (v) => H - m.b - (v - y0) / (y1 - y0 || 1) * (H - m.t - m.b);
  ctx.strokeStyle = css('--grid'); ctx.fillStyle = css('--muted'); ctx.font = '11px system-ui';
  const xs = x === 'heel' ? 5 : x === 'twa' ? 30 : 1, unit = x === 'speed' ? ' kn' : '°';
  for (let v = 0; v <= xmax; v += xs) { ctx.beginPath(); ctx.moveTo(X(v), m.t); ctx.lineTo(X(v), H - m.b); ctx.stroke(); ctx.fillText(v + unit, X(v) - 8, H - 12); }
  for (let v = y0; v <= y1; v += 10) { ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(W - m.r, Y(v)); ctx.stroke(); ctx.fillText(v + '', 8, Y(v) + 4); }
  ctx.fillText('bpm', 8, 12);
  for (const s of sets) { ctx.fillStyle = s.color + '55'; for (const p of s.pts) ctx.fillRect(X(p[0]) - 1.2, Y(p[1]) - 1.2, 2.4, 2.4); }
  for (const s of sets) { // Median je Klasse
    ctx.strokeStyle = s.color; ctx.lineWidth = 3; ctx.beginPath(); let st = false;
    for (let v = 0; v < xmax; v += xs) { const vals = s.pts.filter((p) => p[0] >= v && p[0] < v + xs).map((p) => p[1]); if (vals.length < 10) { st = false; continue; } const md = helpers.median(vals); st ? ctx.lineTo(X(v + xs / 2), Y(md)) : ctx.moveTo(X(v + xs / 2), Y(md)); st = true; }
    ctx.stroke();
  }
}

// ---------- Manöver-Steckbrief: alle Manöver übereinander + Median ----------
export function fingerprint(el, mans, key, { title, unit, selected, colors, medianOnly = false } = {}) {
  const xs = []; for (let t = -15; t <= 30; t += 0.5) xs.push(t);
  const data = [xs], series = [{}];
  const groups = colors ? mans : [mans];
  groups.forEach((g, gi) => {
    const list = colors ? g.list : g;
    const col = colors ? colors[gi] : C[key === 'turn' ? 'twd' : key] || C.speed;
    if (!medianOnly) for (const m of list) {
      data.push(m.curve[key]);
      series.push({ stroke: m === selected ? '#ffffff' : col + (colors ? '55' : '40'), width: m === selected ? 2.5 : 1, spanGaps: false, points: { show: false } });
    }
    const med = xs.map((_, j) => helpers.median(list.map((m) => m.curve[key][j]).filter((v) => v != null)));
    data.push(med.map((v) => (Number.isFinite(v) ? v : null)));
    series.push({ label: colors ? g.name : 'Median', stroke: col, width: 3, points: { show: false } });
  });
  const opts = {
    ...sizeOf(el), title, series, legend: { show: !!colors && medianOnly },
    scales: { x: { time: false } },
    axes: [axis({ values: (u, v) => v.map((x) => x + ' s') }), axis({ size: 40, values: (u, v) => v.map((x) => x + (unit || '')) })],
    cursor: { points: { show: false }, y: false },
    hooks: { draw: [(u) => { const x = u.valToPos(0, 'x', true); const ctx = u.ctx; ctx.save(); ctx.strokeStyle = css('--muted'); ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x, u.bbox.top); ctx.lineTo(x, u.bbox.top + u.bbox.height); ctx.stroke(); ctx.restore(); }] },
  };
  const u = new uPlot(opts, data, el); autoResize(u, el, true); return u;
}

// ---------- Polar (Canvas): Speed über TWA, links Steuerbord, rechts Backbord ----------
export function polar(canvas, A, { colorBy = 'heel', polar: PL = null } = {}) {
  if (PL) A = { ...A, polar: PL }; // Teilauswahl (Abschnitte)
  const dpr = window.devicePixelRatio || 1, r0 = canvas.getBoundingClientRect();
  const W = r0.width, H = r0.height; canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const pts = A.polar.pts, maxV = Math.ceil(maxOf(pts.map((p) => p[1]), 4));
  const cx = W / 2, cy = H * 0.5, R = Math.min(W / 2 - 20, H / 2 - 20);
  const pos = (twa, v) => { const a = twa * Math.PI / 180; return [cx + Math.sin(a) * v / maxV * R, cy - Math.cos(a) * v / maxV * R]; };
  ctx.strokeStyle = css('--grid'); ctx.fillStyle = css('--muted'); ctx.font = '11px system-ui'; ctx.lineWidth = 1;
  for (let v = 2; v <= maxV; v += 2) { ctx.beginPath(); ctx.arc(cx, cy, v / maxV * R, 0, Math.PI * 2); ctx.stroke(); ctx.fillText(v + ' kn', cx + 3, cy - v / maxV * R - 2); }
  for (let a = 0; a < 360; a += 30) { const [x, y] = pos(a, maxV); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); const lab = a <= 180 ? a : 360 - a; const [lx, ly] = pos(a, maxV * 1.07); ctx.fillText(lab + '°', lx - 10, ly + 4); }
  ctx.fillText('Stb ←', 8, 16); ctx.fillText('→ Bb', W - 40, 16);
  // Punkte
  for (const p of pts) {
    const f = colorBy === 'heel' ? Math.abs(p[2]) / 30 : colorBy === 'tws' && p[3] != null ? p[3] / 20 : 0.3;
    ctx.fillStyle = colorAt(f); ctx.globalAlpha = 0.35;
    const [x, y] = pos(p[0], p[1]); ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
  }
  ctx.globalAlpha = 1;
  // P90-Kurve beidseitig
  ctx.strokeStyle = css('--fg'); ctx.lineWidth = 2.5;
  for (const side of [-1, 1]) {
    ctx.beginPath(); let started = false;
    for (const c of A.polar.curve) { if (c.p90 == null) { started = false; continue; } const [x, y] = pos(side * c.twa, c.p90); started ? ctx.lineTo(x, y) : ctx.moveTo(x, y); started = true; }
    ctx.stroke();
  }
  // Zielpunkte
  for (const t of [A.polar.targetUp, A.polar.targetDown]) if (t) for (const side of [-1, 1]) {
    const [x, y] = pos(side * t.twa, t.speed); ctx.fillStyle = '#22c55e'; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
  }
  // Windpfeil
  ctx.fillStyle = '#14b8a6'; ctx.font = 'bold 13px system-ui'; ctx.fillText('↓ Wind', cx + 14, 14);
}

// ---------- Streudiagramm Krängung vs. Speed/VMG (Am Wind, je Bug) ----------
export function heelScatter(canvas, A, { y = 'speed', course = 'up', mask = null } = {}) {
  const dpr = window.devicePixelRatio || 1, r0 = canvas.getBoundingClientRect();
  const W = r0.width, H = r0.height; canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const P = A.P, m = { l: 44, r: 12, t: 12, b: 30 };
  const pts = [];
  for (let i = 0; i < P.n; i += 2) {
    if (!P.moving[i] || (mask && !mask[i])) continue; const at = Math.abs(A.twa[i]);
    if (course === 'up' ? at > A.settings.upwindMax : at < A.settings.downwindMin) continue;
    pts.push([P.heel[i], y === 'speed' ? P.sog[i] : Math.abs(A.vmg[i]), A.twa[i] < 0]);
  }
  const ymax = Math.ceil(maxOf(pts.map((p) => p[1]), 2));
  const X = (h) => m.l + (h + 40) / 80 * (W - m.l - m.r), Y = (v) => H - m.b - v / ymax * (H - m.t - m.b);
  ctx.strokeStyle = css('--grid'); ctx.fillStyle = css('--muted'); ctx.font = '11px system-ui';
  for (let h = -40; h <= 40; h += 10) { ctx.beginPath(); ctx.moveTo(X(h), m.t); ctx.lineTo(X(h), H - m.b); ctx.stroke(); ctx.fillText(h + '°', X(h) - 9, H - 12); }
  for (let v = 0; v <= ymax; v += 1) { ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(W - m.r, Y(v)); ctx.stroke(); ctx.fillText(v + ' kn', 4, Y(v) + 4); }
  ctx.fillText('← Krängung Stb-Bug     Krängung Bb-Bug →', W / 2 - 110, m.t + 10);
  for (const p of pts) { ctx.fillStyle = p[2] ? 'rgba(34,197,94,.35)' : 'rgba(239,68,68,.35)'; ctx.fillRect(X(p[0]) - 1.2, Y(p[1]) - 1.2, 2.4, 2.4); }
  // Median je 2°-Klasse
  ctx.strokeStyle = css('--fg'); ctx.lineWidth = 2.5; ctx.beginPath(); let st = false;
  for (let h = -40; h < 40; h += 2) { const v = pts.filter((p) => p[0] >= h && p[0] < h + 2).map((p) => p[1]); if (v.length < 15) { st = false; continue; } const md = helpers.median(v); st ? ctx.lineTo(X(h + 1), Y(md)) : ctx.moveTo(X(h + 1), Y(md)); st = true; }
  ctx.stroke();
}

// ---------- Ladder-Diagramm (Vergleich) ----------
export function ladderChart(el, xs, seriesData, names, colors) {
  const opts = {
    ...sizeOf(el),
    series: [xSeries, ...names.map((n, k) => ({ label: n, stroke: colors[k], width: 2, value: (u, v) => v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(0) + ' m' }))],
    scales: { x: { time: true } },
    axes: [timeAxis(), axis({ size: 50, values: (u, v) => v.map((x) => x + ' m') })],
  };
  const u = new uPlot(opts, [xs, ...seriesData], el); autoResize(u, el, true); return u;
}

// ---------- Streifen-Diagramm (Verteilung je Boot), HTML/SVG ----------
export function stripPlot(values, colors, names, unit, { lowerIsBetter = true } = {}) {
  const all = values.flat().filter(Number.isFinite); if (!all.length) return '<p class="muted">Keine Daten</p>';
  const lo = Math.min(0, ...all), hi = Math.max(...all), W = 100;
  const X = (v) => ((v - lo) / (hi - lo || 1)) * W;
  const rows = values.map((vals, k) => {
    const md = helpers.median(vals);
    const dots = vals.filter(Number.isFinite).map((v) => `<circle cx="${X(v)}%" cy="12" r="4" fill="${colors[k]}" fill-opacity=".55"/>`).join('');
    const medLine = Number.isFinite(md) ? `<line x1="${X(md)}%" x2="${X(md)}%" y1="2" y2="22" stroke="var(--fg)" stroke-width="3"/>` : '';
    return `<div class="strip-row"><span class="strip-name" style="color:${colors[k]}">${esc(names[k])}</span><svg class="strip-svg">${dots}${medLine}</svg><span class="strip-med">${Number.isFinite(md) ? md.toFixed(1).replace('.', ',') : '–'} ${unit}</span></div>`;
  }).join('');
  return `<div class="strip">${rows}<div class="strip-axis"><span>${lo.toFixed(0)} ${unit}</span><span>${lowerIsBetter ? '← besser' : 'besser →'}</span><span>${hi.toFixed(0)} ${unit}</span></div></div>`;
}

// ---------- Start: Speed und VMG um den Startschuss (x = s relativ zum Schuss) ----------
export function startChart(el, cv, onCursor) {
  const opts = {
    ...sizeOf(el),
    series: [{ label: 'Zeit zum Schuss', value: (u, v) => v == null ? '–' : (v > 0 ? '+' : '') + v + ' s' },
      { label: 'Speed', stroke: C.speed, width: 2, value: (u, v) => v == null ? '–' : v.toFixed(1) + ' kn' },
      { label: 'VMG', stroke: C.vmg, width: 2, value: (u, v) => v == null ? '–' : v.toFixed(2) + ' kn' }],
    scales: { x: { time: false } },
    axes: [axis({ values: (u, v) => v.map((x) => (x > 0 ? '+' : '') + x + ' s') }), axis({ size: 40, values: (u, v) => v.map((x) => x + ' kn') })],
    cursor: { points: { show: false }, y: false },
    hooks: {
      draw: [(u) => { const x = u.valToPos(0, 'x', true), ctx = u.ctx; ctx.save(); ctx.strokeStyle = '#f97316'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(x, u.bbox.top); ctx.lineTo(x, u.bbox.top + u.bbox.height); ctx.stroke(); ctx.restore(); }],
      setCursor: [(u) => { const k = u.cursor.idx; onCursor && onCursor(k == null ? null : u.data[0][k]); }],
    },
  };
  const u = new uPlot(opts, [cv.xs, cv.sog, cv.vmg], el); autoResize(u, el, true); return u;
}
