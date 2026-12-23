// Kartenansicht mit Leaflet: Track als eigene Canvas-Ebene (Farbe = Größe A, Breite = Größe B),
// Manöver-Marker, Windpfeil, Ladder-Linien und Boots-Cursor.
/* global L */
import { wrap } from './analysis.js';

// Farbskala ähnlich "Turbo": blau → cyan → grün → gelb → rot
const STOPS = [[0, [48, 18, 160]], [0.2, [40, 120, 230]], [0.4, [30, 200, 190]], [0.6, [120, 220, 80]], [0.8, [250, 190, 40]], [1, [220, 40, 40]]];
export function colorAt(f) {
  f = Math.max(0, Math.min(1, f));
  for (let k = 1; k < STOPS.length; k++) if (f <= STOPS[k][0]) {
    const [a, ca] = STOPS[k - 1], [b, cb] = STOPS[k], u = (f - a) / (b - a);
    return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * u)).join(',')})`;
  }
  return 'rgb(220,40,40)';
}
export const GRADIENT_CSS = `linear-gradient(90deg, ${STOPS.map(([f, c]) => `rgb(${c}) ${f * 100}%`).join(',')})`;
export const BOAT_COLORS = ['#3b82f6', '#f97316', '#22c55e', '#e11d48', '#a855f7', '#eab308', '#06b6d4', '#ec4899'];

// Werte je Darstellungsmodus
export const METRICS = {
  speed: { label: 'Speed', unit: 'kn', get: (A, i) => A.P.sog[i] },
  vmg: { label: 'VMG', unit: 'kn', get: (A, i) => Math.abs(A.vmg[i]) },
  heel: { label: 'Krängung', unit: '°', get: (A, i) => Math.abs(A.P.heel[i]) },
  twa: { label: 'Windwinkel', unit: '°', get: (A, i) => Math.abs(A.twa[i]) },
  target: { label: 'VMG % Ziel', unit: '%', get: (A, i) => { const up = Math.abs(A.twa[i]) < 90; const t = up ? A.polar.targetUp : A.polar.targetDown; return t ? Math.abs(A.vmg[i]) / t.vmg * 100 : NaN; } },
  hr: { label: 'Puls', unit: 'bpm', get: (A, i) => A.bio?.[0]?.hr[i] },
  none: { label: 'konstant' },
};

// Bootsfarbe nach Speed aufhellen/abdunkeln: f = 0 dunkel (langsam) … 0,5 Grundfarbe … 1 hell (schnell)
export function shadeColor(hex, f) {
  const h = hex.replace('#', ''), c = [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16));
  f = Math.max(0, Math.min(1, f));
  const o = f < 0.5 ? c.map((x) => x * (0.35 + 1.3 * f)) : c.map((x) => x + (255 - x) * (f - 0.5) * 1.0);
  return `rgb(${o.map((x) => Math.round(x)).join(',')})`;
}
export function rangeOf(A, key) {
  if (key === 'target') return [50, 110];
  if (key === 'twa') return [30, 180];
  const v = []; for (let i = 0; i < A.P.n; i += 3) { if (!A.P.moving[i]) continue; const x = METRICS[key].get(A, i); if (Number.isFinite(x)) v.push(x); }
  v.sort((a, b) => a - b);
  return [v[Math.floor(v.length * 0.02)] ?? 0, v[Math.floor(v.length * 0.98)] ?? 1];
}

const TrackLayer = L.Layer.extend({
  initialize(opts) { this.tracks = []; this.opts = opts; },
  onAdd(map) {
    this._map = map;
    this.canvas = L.DomUtil.create('canvas', 'track-canvas leaflet-zoom-hide');
    map.getPanes().overlayPane.appendChild(this.canvas);
    map.on('moveend zoomend resize viewreset', this.redraw, this);
    this.redraw();
  },
  onRemove(map) { this.canvas.remove(); map.off('moveend zoomend resize viewreset', this.redraw, this); },
  setTracks(t) { this.tracks = t; this.redraw(); },
  redraw() {
    if (!this._map) return;
    const map = this._map, size = map.getSize(), dpr = window.devicePixelRatio || 1;
    const c = this.canvas; c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
    const topLeft = map.containerPointToLayerPoint([0, 0]); L.DomUtil.setPosition(c, topLeft);
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const zoom = map.getZoom(), step = zoom >= 16 ? 1 : zoom >= 15 ? 2 : 4;
    for (const T of this.tracks) {
      const { A, colorKey, widthKey, fixedColor, i0 = 0, i1 = A.P.n - 1, alpha = 1 } = T;
      const lat = A.track.lat, lon = A.track.lon;
      const cr = colorKey !== 'none' ? (T.colorRange || rangeOf(A, colorKey)) : null;
      // shade: { range: [lo, hi] } → Bootsfarbe, Helligkeit = Speed (gleiche Skala für alle Boote)
      const sh = T.shade && fixedColor ? T.shade : null, shades = sh ? Array.from({ length: 21 }, (_, k) => shadeColor(fixedColor, k / 20)) : null;
      const wr = widthKey !== 'none' ? (widthKey === 'heel' ? [0, 30] : rangeOf(A, widthKey)) : null;
      T.colorRange = cr;
      ctx.globalAlpha = alpha;
      let prev = map.latLngToContainerPoint([lat[i0], lon[i0]]);
      for (let i = i0 + step; i <= i1; i += step) {
        const p = map.latLngToContainerPoint([lat[i], lon[i]]);
        if ((p.x < -50 && prev.x < -50) || (p.y < -50 && prev.y < -50) || (p.x > size.x + 50 && prev.x > size.x + 50) || (p.y > size.y + 50 && prev.y > size.y + 50)) { prev = p; continue; }
        let col = fixedColor || '#94a3b8';
        if (cr) { const v = METRICS[colorKey].get(A, i); col = Number.isFinite(v) ? colorAt((v - cr[0]) / (cr[1] - cr[0] || 1)) : '#666'; }
        else if (sh) { const v = A.P.sog[i], f = (v - sh.range[0]) / (sh.range[1] - sh.range[0] || 1); col = shades[Math.round(Math.max(0, Math.min(1, f)) * 20)]; }
        let w = T.baseWidth || 3;
        if (wr) { const v = METRICS[widthKey].get(A, i); w = 1.5 + 14 * Math.max(0, Math.min(1, (v - wr[0]) / (wr[1] - wr[0] || 1))); }
        if (!A.P.moving[i]) { col = '#64748b'; w = 1.5; }
        ctx.strokeStyle = col; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        prev = p;
      }
      ctx.globalAlpha = 1;
    }
  },
});

export class MapView {
  constructor(el, { onPick } = {}) {
    this.map = L.map(el, { zoomControl: true, preferCanvas: true, tap: true }).setView([54, 10], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', crossOrigin: true /* sonst kann der Service Worker die Kacheln nicht für offline speichern */ }).addTo(this.map);
    this.track = new TrackLayer(); this.track.addTo(this.map);
    this.markers = L.layerGroup().addTo(this.map);
    this.ladder = L.layerGroup().addTo(this.map);
    this.cursors = [];
    this.onPick = onPick;
    this.map.on('click', (e) => this._pick(e));
    this.windCtl = L.control({ position: 'topright' });
    this.windCtl.onAdd = () => { const d = L.DomUtil.create('div', 'wind-badge'); this.windEl = d; return d; };
    this.windCtl.addTo(this.map);
  }
  invalidate() { setTimeout(() => this.map.invalidateSize(), 50); }

  show(tracks, { fit = false, maneuvers = null, ladder = false, selected = null } = {}) {
    this.tracks = tracks;
    for (const T of tracks) if (!T.colorRange && T.colorKey && T.colorKey !== 'none') T.colorRange = rangeOf(T.A, T.colorKey);
    this._drawTracks();
    this.markers.clearLayers(); this.ladder.clearLayers();
    const A = tracks[0]?.A;
    if (!A) return;
    if (fit) {
      const b = L.latLngBounds([]);
      // nur den gezeigten Abschnitt (i0…i1) einpassen
      for (const T of tracks) { const i0 = T.i0 ?? 0, i1 = Math.min(T.i1 ?? T.A.P.n - 1, T.A.P.n - 1), st = Math.max(1, Math.floor((i1 - i0) / 300)); for (let i = i0; i <= i1; i += st) b.extend([T.A.track.lat[i], T.A.track.lon[i]]); b.extend([T.A.track.lat[i1], T.A.track.lon[i1]]); }
      if (b.isValid()) this.map.fitBounds(b, { padding: [30, 30] });
    }
    this.setManeuvers(maneuvers, A, selected);
    if (ladder) this.drawLadder(A);
    this.setWind(A.summary.twd, A.summary.tws);
  }
  setManeuvers(maneuvers, A, selected = null) {
    this.markers.clearLayers();
    if (maneuvers) for (const m of maneuvers) {
      const fill = m.rounding ? '#94a3b8' : m.type === 'tack' ? '#f5b301' : '#ef4444', sel = m === selected;
      const mk = L.circleMarker([A.track.lat[m.idx], A.track.lon[m.idx]], { radius: sel ? 10 : 6, color: sel ? '#ffffff' : '#0b1220', weight: sel ? 3 : 1.5, fillColor: fill, fillOpacity: 1 });
      mk.bindTooltip(`${m.label}<br>∠ ${m.angle.toFixed(0)}° · ${Number.isFinite(m.metersLost) ? m.metersLost.toFixed(1) + ' m' : '–'}`, { direction: 'top' });
      mk.on('click', (e) => { L.DomEvent.stop(e); this.onPick && this.onPick({ index: m.idx, maneuver: m, A }); });
      mk.addTo(this.markers);
    }
  }

  // Zeitfenster [i0, i1]: dieser Abschnitt kräftig, der Rest des Tracks blass (null = alles normal)
  // Das Fenster gilt nur für den Track, für den es gesetzt wurde – nach dem Öffnen einer anderen Session passt es nicht mehr
  setWindow(w) { this.window = w; this.windowA = this.tracks?.[0]?.A; this._drawTracks(); }
  _drawTracks() {
    const ts = this.tracks || [], w = ts[0]?.A === this.windowA ? this.window : null;
    this.track.setTracks(w && ts.length === 1 ? [{ ...ts[0], alpha: 0.18 }, { ...ts[0], i0: w[0], i1: w[1] }] : ts);
  }
  // nur die Track-Linien neu setzen (schnell, Marker bleiben) – z. B. beim Video-Abspielen
  setTrackList(tracks) { this.tracks = tracks; this._drawTracks(); }
  // Index-Bereich auf die Karte zoomen
  fitRange(A, i0, i1) {
    const b = L.latLngBounds([]), st = Math.max(1, Math.floor((i1 - i0) / 400));
    for (let i = i0; i <= i1; i += st) b.extend([A.track.lat[i], A.track.lon[i]]);
    b.extend([A.track.lat[i1], A.track.lon[i1]]);
    if (b.isValid()) this.map.fitBounds(b, { padding: [30, 30], maxZoom: 18, animate: false });
  }

  drawLadder(A) {
    const W = A.summary.twd * Math.PI / 180, P = A.P;
    let lo = Infinity, hi = -Infinity, cmin = Infinity, cmax = -Infinity;
    for (let i = 0; i < P.n; i += 10) { const u = P.x[i] * Math.sin(W) + P.y[i] * Math.cos(W), c = P.x[i] * Math.cos(W) - P.y[i] * Math.sin(W); lo = Math.min(lo, u); hi = Math.max(hi, u); cmin = Math.min(cmin, c); cmax = Math.max(cmax, c); }
    const span = hi - lo, stepM = span > 2000 ? 200 : span > 800 ? 100 : 50, pad = 100;
    const toLL = (u, c) => { const x = u * Math.sin(W) + c * Math.cos(W), y = u * Math.cos(W) - c * Math.sin(W); return [P.lat0 + y / 111320, P.lon0 + x / P.kx]; };
    for (let u = Math.floor(lo / stepM) * stepM; u <= hi + stepM; u += stepM) {
      L.polyline([toLL(u, cmin - pad), toLL(u, cmax + pad)], { className: 'ladder-line', weight: 1, interactive: false }).addTo(this.ladder);
    }
  }

  setWind(twd, tws) {
    if (!this.windEl) return;
    this.windEl.innerHTML = `<div class="wind-arrow" style="transform:rotate(${(twd + 180) % 360}deg)">↑</div><div><b>${Math.round(twd)}°</b>${Number.isFinite(tws) ? `<br>${tws.toFixed(1).replace('.', ',')} kn` : ''}</div>`;
    this.windEl.title = 'Wahre Windrichtung (woher)';
  }

  setCursor(list) {
    // list: [{lat, lon, color, hdg}]
    while (this.cursors.length > list.length) this.cursors.pop().remove();
    list.forEach((c, k) => {
      if (!this.cursors[k]) {
        const icon = L.divIcon({ className: 'boat-icon', html: '<div class="boat"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
        this.cursors[k] = L.marker([c.lat, c.lon], { icon, interactive: false, keyboard: false }).addTo(this.map);
      }
      const m = this.cursors[k]; m.setLatLng([c.lat, c.lon]);
      const el = m.getElement()?.firstChild; if (el) { el.style.transform = `rotate(${c.hdg}deg)`; el.style.setProperty('--boat', c.color || '#fff'); }
    });
  }
  // alle Boote (Cursor) im sichtbaren Ausschnitt halten: verschieben, nur wenn nötig herauszoomen
  keepInView(pts) {
    if (!pts.length) return;
    const inner = this.map.getBounds().pad(-0.15);
    if (pts.every((p) => inner.contains([p.lat, p.lon]))) return;
    const bb = L.latLngBounds(pts.map((p) => [p.lat, p.lon]));
    if (this.map.getBoundsZoom(bb, false, L.point(80, 80)) >= this.map.getZoom()) this.map.panTo(bb.getCenter());
    else this.map.fitBounds(bb, { padding: [40, 40], animate: false });
  }
  panTo(lat, lon) { if (!this.map.getBounds().pad(-0.15).contains([lat, lon])) this.map.panTo([lat, lon]); }
  zoomTo(lat, lon, z = 17) { this.map.setView([lat, lon], Math.max(this.map.getZoom(), z)); }

  _pick(e) {
    if (!this.tracks?.length || !this.onPick) return;
    const p = this.map.latLngToContainerPoint(e.latlng);
    let best = null, bd = 30 * 30;
    for (const T of this.tracks) {
      const { A } = T;
      for (let i = 0; i < A.P.n; i += 2) {
        const q = this.map.latLngToContainerPoint([A.track.lat[i], A.track.lon[i]]);
        const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
        if (d < bd) { bd = d; best = { index: i, A }; }
      }
    }
    if (best) this.onPick(best);
  }
}

export { wrap };
