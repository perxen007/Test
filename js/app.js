// Vakaros Analyse – App-Steuerung (Ansichten, Import, Sessions, Synchronisation Karte ↔ Zeitstrahl)
import { parseFile } from './parsers.js';
import { analyze, fmt, wrap, lowerBound, helpers, DEFAULTS } from './analysis.js';
import { db, exportBackup, importBackup } from './db.js';
import { MapView, METRICS, GRADIENT_CSS, BOAT_COLORS } from './map.js';
import * as charts from './charts.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v, d = 1) => fmt.n(v, d);

const state = {
  view: 'sessions', sessions: [], cur: null, // cur: { rec, track, A }
  color: 'speed', width: 'heel', ladder: false, selMan: null, cursor: 0,
  manFilter: 'tack', manRounding: false, scatterCourse: 'up',
  compare: new Set(JSON.parse(localStore('compare') || '[]')),
  cache: new Map(),
};
function localStore(k, v) { try { if (v === undefined) return localStorage.getItem('va_' + k); localStorage.setItem('va_' + k, v); } catch { return null; } }

// ---------------- Hilfen ----------------
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); }
function busy(on, text = 'Analysiere …') { $('#busy').hidden = !on; $('#busy-text').textContent = text; }
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function manLabel(m) {
  const cls = (a) => Math.abs(a) < DEFAULTS.upwindMax ? 'up' : Math.abs(a) > DEFAULTS.downwindMin ? 'down' : 'reach';
  if (!m.rounding) return m.type === 'tack' ? 'Wende' : 'Halse';
  const a = cls(m.preTwa), b = cls(m.postTwa);
  if (a === b) return m.type === 'tack' ? 'Wende (raum)' : 'Halse (raum)';
  return 'Rundung';
}
function lossClass(v) { return !Number.isFinite(v) ? '' : v < 5 ? 'good' : v < 12 ? 'mid' : 'bad'; }
const courseName = { up: 'Am Wind', down: 'Vorwind', reach: 'Raum' };
const sideName = { stb: 'Stb', bb: 'Bb' };

// ---------------- Laden & Analysieren ----------------
async function loadSession(id) {
  const rec = await db.get(id);
  if (!rec) throw new Error('Session nicht gefunden');
  const track = parseFile(rec.fileName, rec.raw);
  const A = analyze(track, rec.settings || {});
  decorate(A);
  return { rec, track, A };
}
function decorate(A) { for (const m of A.maneuvers) m.label = manLabel(m); }

function summaryForStore(A) {
  const S = A.summary;
  return { start: S.start, end: S.end, duration: S.duration, distance: S.distance, maxSpeed: S.maxSpeed, avgSpeed: S.avgSpeed, nTacks: S.nTacks, nGybes: S.nGybes, tackLoss: S.tackLoss, tackAngle: S.tackAngle, vmgUp: S.vmgUp, vmgDown: S.vmgDown, twd: S.twd, tws: S.tws, hasWindSensor: S.hasWindSensor };
}
function thumbOf(track) {
  const n = track.t.length, step = Math.max(1, Math.floor(n / 150));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; const pts = [];
  const k = Math.cos(track.lat[0] * Math.PI / 180);
  for (let i = 0; i < n; i += step) { const x = track.lon[i] * k, y = -track.lat[i]; pts.push([x, y]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const sc = 90 / Math.max(x1 - x0, y1 - y0 || 1e-9);
  return pts.map(([x, y]) => [+(5 + (x - x0) * sc).toFixed(1), +(5 + (y - y0) * sc).toFixed(1)]);
}

async function importFiles(files) {
  let ok = 0;
  for (const f of files) {
    busy(true, `Importiere ${f.name} …`); await nextFrame();
    try {
      const isVkx = /\.vkx$/i.test(f.name);
      const raw = isVkx ? await f.arrayBuffer() : await f.text();
      const track = parseFile(f.name, raw);
      const A = analyze(track, {});
      const base = f.name.replace(/\.[^.]+$/, '');
      const rec = {
        id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
        name: base.replace(/[_]+/g, ' '), boat: base.split(/[_\s]/)[0] || '', spot: '', tags: [], notes: '',
        fileName: f.name, fileType: isVkx ? 'vkx' : 'csv', raw, settings: {}, created: Date.now(),
        start: A.summary.start, summary: summaryForStore(A), thumb: thumbOf(track), points: track.t.length,
        warning: track.meta.warning || null,
      };
      // Duplikat?
      if (state.sessions.some((s) => s.fileName === f.name && s.start === rec.start)) { toast(`${f.name} ist bereits importiert`); continue; }
      await db.put(rec); ok++;
      if (track.meta.warning) toast(track.meta.warning, 6000);
    } catch (e) { console.error(e); toast(`Fehler bei ${f.name}: ${e.message}`, 6000); }
  }
  busy(false);
  await refreshSessions();
  if (ok) { toast(`${ok} Datei(en) importiert`); db.persist(); }
  if (ok === 1 && files.length === 1) openSession(state.sessions.find((s) => s.fileName === files[0].name)?.id);
}

async function refreshSessions() { state.sessions = await db.list(); renderSessions(); renderComparePick(); }

async function openSession(id, view = 'map') {
  if (!id) return;
  busy(true); await nextFrame();
  try {
    state.cur = await loadSession(id); state.selMan = null; state.cursor = 0;
    localStore('last', id);
    $('#current-label').textContent = `${state.cur.rec.name} · ${fmt.date(state.cur.A.summary.start)}`;
    updateTabs(); renderSessions();
    setView(view, true);
  } catch (e) { console.error(e); toast('Fehler: ' + e.message, 6000); }
  busy(false);
}

async function applySettings(patch) {
  const c = state.cur; if (!c) return;
  c.rec.settings = { ...(c.rec.settings || {}), ...patch };
  busy(true, 'Neu analysieren …'); await nextFrame();
  c.A = analyze(c.track, c.rec.settings); decorate(c.A);
  await db.update(c.rec.id, { settings: c.rec.settings, summary: summaryForStore(c.A) });
  state.cache.clear(); state.selMan = null;
  busy(false);
  renderAnalysis(false);
  if (state.view === 'maneuvers') renderManeuvers();
  if (state.view === 'polar') renderPolar();
}

// ---------------- Ansichten ----------------
function updateTabs() { $$('.tabs button[data-needs="session"]').forEach((b) => (b.disabled = !state.cur)); }
function setView(v, fresh = false) {
  if (!state.cur && ['map', 'maneuvers', 'polar'].includes(v)) v = 'sessions';
  state.view = v;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  stopPlay();
  if (v === 'map') renderAnalysis(fresh);
  if (v === 'maneuvers') renderManeuvers();
  if (v === 'polar') renderPolar();
  if (v === 'compare') renderCompare();
}

// ---------- Sessions ----------
function renderSessions() {
  const q = ($('#search').value || '').toLowerCase();
  const list = state.sessions.filter((s) => !q || [s.name, s.boat, s.spot, ...(s.tags || [])].join(' ').toLowerCase().includes(q));
  const el = $('#session-list');
  if (!state.sessions.length) { el.innerHTML = '<div class="empty">Noch keine Sessions. Importiere eine <b>.vkx</b>- oder <b>.csv</b>-Datei deines Vakaros Atlas.</div>'; return; }
  el.innerHTML = list.map((s) => {
    const S = s.summary || {};
    const poly = (s.thumb || []).map((p) => p.join(',')).join(' ');
    return `<div class="s-card ${state.cur?.rec.id === s.id ? 'current' : ''}" data-id="${s.id}">
      <svg class="s-thumb" viewBox="0 0 100 100"><polyline points="${poly}"/></svg>
      <div class="s-body">
        <div class="s-title">${esc(s.name)}</div>
        <div class="s-meta">${fmt.date(s.start)} · ${new Date(s.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${esc(s.boat || '–')}${s.spot ? ' · ' + esc(s.spot) : ''} · ${s.fileType.toUpperCase()}</div>
        <div class="s-stats"><span><b>${fmt.dur(S.duration || 0)}</b></span><span>${n1((S.distance || 0) / 1852, 1)} sm</span><span>Ø <b class="c-speed">${n1(S.avgSpeed, 1)}</b> kn</span><span>max ${n1(S.maxSpeed)} kn</span><span>VMG↑ <b class="c-vmg">${n1(S.vmgUp, 2)}</b></span><span><span class="c-tack">●</span> ${S.nTacks ?? '–'} <span class="c-gybe">●</span> ${S.nGybes ?? '–'}</span><span>Wind ${n1(S.twd, 0)}°${Number.isFinite(S.tws) ? ' / ' + n1(S.tws, 0) + ' kn' : ''}${S.hasWindSensor ? ' 🌬️' : ''}</span></div>
        <div>${(s.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <div class="s-actions">
          <button class="btn sm" data-act="open">Öffnen</button>
          <button class="btn sm" data-act="edit">Bearbeiten</button>
          <label class="btn sm"><input type="checkbox" data-act="cmp" ${state.compare.has(s.id) ? 'checked' : ''}> Vergleich</label>
          <button class="btn sm danger" data-act="del" title="Löschen">🗑</button>
        </div>
      </div></div>`;
  }).join('') || '<div class="empty">Keine Treffer</div>';
}

async function sessionAction(id, act, target) {
  if (act === 'open') return openSession(id);
  if (act === 'cmp') { target.checked ? state.compare.add(id) : state.compare.delete(id); localStore('compare', JSON.stringify([...state.compare])); renderComparePick(); return; }
  if (act === 'del') {
    const s = state.sessions.find((x) => x.id === id);
    if (!confirm(`Session „${s?.name}“ wirklich löschen? Die Originaldatei wird aus der App entfernt.`)) return;
    await db.remove(id); state.compare.delete(id);
    if (state.cur?.rec.id === id) { state.cur = null; $('#current-label').textContent = ''; updateTabs(); }
    return refreshSessions();
  }
  if (act === 'edit') {
    const rec = await db.get(id), dlg = $('#edit-dlg'), f = dlg.querySelector('form');
    f.name.value = rec.name; f.boat.value = rec.boat || ''; f.spot.value = rec.spot || ''; f.tags.value = (rec.tags || []).join(', '); f.notes.value = rec.notes || '';
    dlg.returnValue = ''; dlg.showModal();
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'ok') return;
      const patch = { name: f.name.value.trim() || rec.name, boat: f.boat.value.trim(), spot: f.spot.value.trim(), tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean), notes: f.notes.value };
      await db.update(id, patch);
      if (state.cur?.rec.id === id) Object.assign(state.cur.rec, patch);
      refreshSessions();
    };
  }
}

// ---------- Karte / Analyse ----------
let mapView = null, tl = null;
function ensureMap() {
  if (mapView) return;
  mapView = new MapView($('#map'), { onPick: ({ index, maneuver }) => { if (maneuver) selectManeuver(maneuver); else setCursor(index, 'map'); } });
}

function renderAnalysis(fresh) {
  const c = state.cur; if (!c) return;
  ensureMap(); mapView.invalidate();
  const A = c.A, S = A.summary;
  // KPIs
  const kpi = (label, val, unit, cls = '', sub = '') => `<div class="kpi"><div class="k-label">${label}</div><div class="k-val ${cls}">${val}<small>${unit}</small></div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
  $('#kpis').innerHTML = [
    kpi('Max. Speed', n1(S.maxSpeed), 'kn', 'c-speed'),
    kpi('Ø Speed', n1(S.avgSpeed, 2), 'kn', 'c-speed', `${n1(S.distance / 1852, 2)} sm · ${fmt.dur(S.duration)}`),
    kpi('Ø VMG ↑ Am Wind', n1(S.vmgUp, 2), 'kn', 'c-vmg', A.polar.targetUp ? `Ziel ${n1(A.polar.targetUp.vmg, 2)} kn @ ${n1(A.polar.targetUp.twa, 0)}°` : ''),
    kpi('Ø VMG ↓ Vorwind', n1(S.vmgDown, 2), 'kn', 'c-vmg', A.polar.targetDown ? `Ziel ${n1(A.polar.targetDown.vmg, 2)} kn @ ${n1(A.polar.targetDown.twa, 0)}°` : ''),
    kpi('Wenden', S.nTacks, '', 'c-tack', `Ø ∠ ${n1(S.tackAngle, 0)}°`),
    kpi('Halsen', S.nGybes, '', 'c-gybe', `Ø ∠ ${n1(S.gybeAngle, 0)}°`),
    kpi('Verlust je Wende', n1(S.tackLoss), 'm', 'c-tack', `Median · 90 % Speed nach ${n1(S.tackT90)} s`),
    kpi('Verlust je Halse', n1(S.gybeLoss), 'm', 'c-gybe', 'Median · negativ = besser als Ø'),
    kpi('Max. Krängung', n1(Math.abs(S.maxHeel)), '°', 'c-heel'),
    kpi('Überschießen Wende', n1(S.tackOvershoot), '°', 'c-heel', 'Krängungsspitze − stabil'),
  ].join('');
  // Darstellung
  const seg = (el, keys, cur, set) => { el.innerHTML = keys.map((k) => `<button data-k="${k}" class="${k === cur ? 'active' : ''}">${METRICS[k].label}</button>`).join(''); el.onclick = (e) => { const k = e.target.dataset.k; if (k) { set(k); renderAnalysis(false); } }; };
  seg($('#color-seg'), ['speed', 'vmg', 'target', 'heel', 'twa'], state.color, (k) => (state.color = k));
  seg($('#width-seg'), ['none', 'heel', 'speed'], state.width, (k) => (state.width = k));
  $('#ladder-chk').checked = state.ladder;
  // Track zeichnen
  const T = { A, colorKey: state.color, widthKey: state.width, baseWidth: 3.5 };
  mapView.show([T], { fit: fresh, maneuvers: A.maneuvers, ladder: state.ladder, selected: state.selMan });
  const cr = T.colorRange || [0, 1], M = METRICS[state.color];
  $('#legend-bar').style.background = GRADIENT_CSS;
  $('#legend-lo').textContent = `${n1(cr[0])} ${M.unit}`; $('#legend-hi').textContent = `${n1(cr[1])} ${M.unit}`;
  $('#legend-title').textContent = `Farbe = ${M.label}${state.width !== 'none' ? ' · Breite = ' + METRICS[state.width].label : ''}`;
  renderWindPanel();
  renderManList();
  renderLegs();
  if (fresh || !tl || tl._A !== A) {
    charts.destroy(tl);
    tl = charts.timeline($('#timeline'), A, { onCursor: (i) => setCursor(i, 'timeline') });
    tl._A = A;
  }
  setCursor(state.cursor, 'init');
}

function renderWindPanel() {
  const A = state.cur.A, S = A.summary, st = A.settings;
  const mode = st.twdMode === 'sensor' && !S.hasWindSensor ? 'auto' : st.twdMode;
  const sug = S.heelOffsetSuggest;
  $('#wind-panel').innerHTML = `
    <div class="row seg" id="wind-mode">
      <button data-m="auto" class="${mode === 'auto' ? 'active' : ''}">Auto-Kalibrierung</button>
      <button data-m="manual" class="${mode === 'manual' ? 'active' : ''}">Manuell</button>
      <button data-m="sensor" class="${mode === 'sensor' ? 'active' : ''}" ${S.hasWindSensor ? '' : 'disabled title="Keine Calypso-Daten in dieser Datei"'}>Calypso</button>
    </div>
    <div class="row"><b>TWD ${n1(S.twd, 0)}°</b> <span class="hint">Spanne ${n1(S.twdRange[0], 0)}…+${n1(S.twdRange[1], 0)}° · ${esc(S.windSource)}</span></div>
    <div class="hint">Basis aus Kursverteilung + Krängung: ${S.baseTWD}°. ${mode === 'auto' ? `Verfeinert über ${A.windPoints.length} Manöver (Winkelhalbierende vor/nach), folgt Winddrehern.` : ''}</div>
    <div class="row">Wind aus <input type="number" id="twd-in" min="0" max="359" step="1" value="${Math.round(mode === 'manual' ? st.twd : S.twd)}">° <button class="btn sm" id="twd-set">Manuell setzen</button></div>
    <div class="row">Windstärke <input type="number" id="tws-in" min="0" max="50" step="0.5" value="${S.hasWindSensor && mode === 'sensor' ? n1(S.tws).replace(',', '.') : (st.tws ?? '')}" ${S.hasWindSensor && mode === 'sensor' ? 'disabled' : ''} placeholder="kn"> kn <span class="hint">${S.hasWindSensor ? 'vom Calypso' : 'manuell (für Vergleich & Archiv)'}</span></div>
    <div class="row">Krängungs-Nullpunkt <input type="number" id="heel-in" step="0.5" value="${st.heelOffset || 0}">°
      ${Number.isFinite(sug) && Math.abs(sug - (st.heelOffset || 0)) > 0.4 ? `<button class="btn sm" id="heel-sug">Vorschlag ${n1(sug)}° übernehmen</button>` : ''}</div>
    <div class="hint">Vorschlag = Mittel der Am-Wind-Krängung beider Bugs (Sensor schief montiert?)</div>
    <div class="row">Verlust-Fenster −<input type="number" id="lp-in" min="3" max="30" value="${st.lossPre}"> s … +<input type="number" id="lq-in" min="5" max="60" value="${st.lossPost}"> s</div>`;
  $('#wind-mode').onclick = (e) => { const m = e.target.dataset.m; if (!m || e.target.disabled) return; applySettings(m === 'manual' ? { twdMode: 'manual', twd: Math.round(S.twd) } : { twdMode: m }); };
  $('#twd-set').onclick = () => applySettings({ twdMode: 'manual', twd: +$('#twd-in').value });
  $('#tws-in').onchange = (e) => applySettings({ tws: e.target.value === '' ? null : +e.target.value });
  $('#heel-in').onchange = (e) => applySettings({ heelOffset: +e.target.value || 0 });
  const hs = $('#heel-sug'); if (hs) hs.onclick = () => applySettings({ heelOffset: Math.round(sug * 2) / 2 });
  $('#lp-in').onchange = (e) => applySettings({ lossPre: +e.target.value });
  $('#lq-in').onchange = (e) => applySettings({ lossPost: +e.target.value });
}

function renderManList() {
  const A = state.cur.A;
  $('#man-count').textContent = `(${A.maneuvers.length})`;
  $('#man-list').innerHTML = A.maneuvers.map((m, k) => `<div class="man-item ${m === state.selMan ? 'sel' : ''}" data-k="${k}">
      <span class="dot ${m.rounding ? 'round' : m.type}"></span>
      <span><b>${m.label}</b> ${fmt.time(m.t).slice(0, 5)} · ∠${n1(m.angle, 0)}°</span>
      <span class="muted small">${n1(m.vIn)}→${n1(m.vMin)} kn</span>
      <span class="loss ${lossClass(m.metersLost)}">${n1(m.metersLost)} m</span></div>`).join('') || '<span class="muted">Keine Manöver erkannt</span>';
}

function renderLegs() {
  const A = state.cur.A;
  $('#legs').innerHTML = `<table class="data compact"><thead><tr><th>#</th><th>Kurs</th><th>Bug</th><th>Dauer</th><th>Ø kn</th><th>VMG</th><th>TWA</th><th>Kräng.</th></tr></thead><tbody>${
    A.legs.map((l, k) => `<tr data-i="${l.i0}"><td>${k + 1}</td><td><span class="pill ${l.course}">${courseName[l.course]}</span></td><td>${sideName[l.side]}</td><td>${Math.round(l.dur)} s</td><td>${n1(l.speed)}</td><td class="c-vmg">${l.course === 'reach' ? '–' : n1(l.vmg, 2)}</td><td>${n1(l.twa, 0)}°</td><td>${n1(l.heel, 0)}°</td></tr>`).join('')}</tbody></table>`;
}

function setCursor(i, src) {
  const c = state.cur; if (!c) return;
  const A = c.A, P = A.P; i = Math.max(0, Math.min(P.n - 1, i | 0)); state.cursor = i;
  mapView?.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: P.hdg[i], color: '#ffffff' }]);
  if (src === 'map' || src === 'play' || src === 'maneuver') charts.setTimelineCursor(tl, i);
  if (src === 'play') mapView?.panTo(A.track.lat[i], A.track.lon[i]);
  const twa = A.twa[i];
  $('#cursor-info').innerHTML = `<b>${fmt.time(A.track.t[i])}</b> · <span class="c-speed">${n1(P.sog[i])} kn</span> · <span class="c-vmg">VMG ${n1(Math.abs(A.vmg[i]))}</span> · <span class="c-heel">${n1(P.heel[i], 0)}°</span> · TWA ${n1(Math.abs(twa), 0)}° ${twa < 0 ? 'Stb' : 'Bb'} · Wind ${n1(A.twd[i], 0)}°`;
}

function selectManeuver(m) {
  state.selMan = m;
  const A = state.cur.A;
  if (state.view === 'map') {
    renderManList();
    mapView.show([{ A, colorKey: state.color, widthKey: state.width, baseWidth: 3.5 }], { maneuvers: A.maneuvers, ladder: state.ladder, selected: m });
    mapView.zoomTo(A.track.lat[m.idx], A.track.lon[m.idx], 17);
    if (tl) tl.setScale('x', { min: m.t / 1000 - 40, max: m.t / 1000 + 60 });
    setCursor(m.idx, 'maneuver');
  } else if (state.view === 'maneuvers') renderManeuvers();
}

// Wiedergabe
let playH = null;
function stopPlay() { if (playH) { cancelAnimationFrame(playH); playH = null; } $('#play-btn').textContent = '▶'; }
function togglePlay() {
  if (playH) return stopPlay();
  const A = state.cur?.A; if (!A) return;
  $('#play-btn').textContent = '⏸';
  let last = performance.now();
  const tick = (now) => {
    const f = +$('#play-speed').value, dt = (now - last) / 1000; last = now;
    const tNow = A.P.s[state.cursor] + dt * f;
    const i = lowerBound(A.P.s, tNow);
    if (i >= A.P.n - 1) return stopPlay();
    setCursor(i, 'play');
    playH = requestAnimationFrame(tick);
  };
  playH = requestAnimationFrame(tick);
}

// ---------- Manöver ----------
const fps = {};
function filteredMans(A) { return A.maneuvers.filter((m) => (state.manFilter === 'all' || m.type === state.manFilter) && (state.manRounding || !m.rounding)); }
function renderManeuvers() {
  const A = state.cur.A, list = filteredMans(A), st = A.settings;
  $$('#man-filter button').forEach((b) => b.classList.toggle('active', b.dataset.f === state.manFilter));
  $('#man-rounding').checked = state.manRounding;
  $$('.lp').forEach((e) => (e.textContent = st.lossPre)); $$('.lq').forEach((e) => (e.textContent = st.lossPost));
  const med = (k) => helpers.median(list.map((m) => m[k]));
  const best = [...list].filter((m) => Number.isFinite(m.metersLost)).sort((a, b) => a.metersLost - b.metersLost);
  const kpi = (label, val, unit, cls = '', sub = '') => `<div class="kpi"><div class="k-label">${label}</div><div class="k-val ${cls}">${val}<small>${unit}</small></div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
  $('#man-summary').innerHTML = [
    kpi('Anzahl', list.length, ''),
    kpi('Ø Winkel', n1(med('angle'), 0), '°'),
    kpi('Verlust (Median)', n1(med('metersLost')), 'm', 'c-tack', 'vs. Ø-VMG der Session · negativ = Gewinn'),
    kpi('Verlust vs. Ziel', n1(med('metersLostPolar')), 'm', '', 'vs. Bestwert-VMG (Polar)'),
    kpi('Speed-Einbruch', n1(med('dropPct'), 0), '%', 'c-speed', `${n1(med('vIn'))} → ${n1(med('vMin'))} kn`),
    kpi('90 % Speed nach', n1(med('t90')), 's'),
    kpi('Krängungsspitze', n1(med('heelPeak'), 0), '°', 'c-heel', `Überschießen ${n1(med('overshoot'), 0)}°`),
    kpi('Drehdauer', n1(med('turnTime')), 's'),
    best.length ? kpi('Bestes', fmt.time(best[0].t).slice(0, 5), '', 'c-good', `${n1(best[0].metersLost)} m`) : '',
    best.length > 1 ? kpi('Schlechtestes', fmt.time(best[best.length - 1].t).slice(0, 5), '', 'c-bad', `${n1(best[best.length - 1].metersLost)} m`) : '',
  ].join('');
  for (const [key, title, unit] of [['speed', 'Speed (kn)', ''], ['vmg', 'VMG in Kursrichtung (kn)', ''], ['heel', 'Krängung (°, + = neue Leeseite)', '°'], ['turn', 'Kursänderung (°)', '°']]) {
    charts.destroy(fps[key]);
    fps[key] = list.length ? charts.fingerprint($('#fp-' + key), list, key, { title, unit, selected: state.selMan }) : null;
    if (!list.length) $('#fp-' + key).innerHTML = '<p class="muted">Keine Manöver in dieser Auswahl</p>';
  }
  const cols = [
    ['t', 'Zeit', (m) => fmt.time(m.t)], ['label', 'Typ', (m) => `<span class="dot ${m.rounding ? 'round' : m.type}" style="display:inline-block"></span> ${m.label}`],
    ['side', 'auf Bug', (m) => sideName[m.side]], ['angle', 'Winkel', (m) => n1(m.angle, 0) + '°'],
    ['vIn', 'v ein', (m) => n1(m.vIn)], ['vMin', 'v min', (m) => n1(m.vMin)], ['dropPct', 'Einbruch', (m) => n1(m.dropPct, 0) + ' %'],
    ['t90', '90 % nach', (m) => n1(m.t90) + ' s'], ['metersLost', 'm verloren', (m) => `<span class="loss ${lossClass(m.metersLost)}">${n1(m.metersLost)}</span>`],
    ['metersLostPolar', 'vs. Ziel', (m) => n1(m.metersLostPolar)], ['metersLostLocal', 'vs. vorher/nachher', (m) => n1(m.metersLostLocal)],
    ['heelPeak', 'Kräng.-Spitze', (m) => n1(m.heelPeak, 0) + '°'], ['overshoot', 'Überschießen', (m) => n1(m.overshoot, 0) + '°'],
    ['heelPost', 'Kräng. danach', (m) => n1(m.heelPost, 0) + '°'], ['turnTime', 'Drehdauer', (m) => n1(m.turnTime) + ' s'],
  ];
  const sk = state.manSort || 't', dir = state.manSortDir || 1;
  const sorted = [...list].sort((a, b) => { const x = a[sk], y = b[sk]; return (typeof x === 'string' ? x.localeCompare(y) : (Number.isFinite(x) ? x : 1e9) - (Number.isFinite(y) ? y : 1e9)) * dir; });
  $('#man-table').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th data-k="${k}">${l}${k === sk ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th></th></tr></thead><tbody>${
    sorted.map((m) => `<tr data-k="${A.maneuvers.indexOf(m)}" class="${m === state.selMan ? 'sel' : ''}">${cols.map(([, , f]) => `<td>${f(m)}</td>`).join('')}<td><button class="btn sm" data-map="1">Karte</button></td></tr>`).join('')}</tbody>`;
}

// ---------- Polar ----------
function renderPolar() {
  const A = state.cur.A, S = A.summary;
  $('#polar-sub').textContent = `${state.cur.rec.name} · Wind ${n1(S.twd, 0)}° (${S.windSource})${Number.isFinite(S.tws) ? ' · ' + n1(S.tws) + ' kn' : ''}`;
  requestAnimationFrame(() => {
    charts.polar($('#polar-canvas'), A, { colorBy: 'heel' });
    charts.heelScatter($('#scatter-canvas'), A, { course: state.scatterCourse });
  });
  $$('#scatter-seg button').forEach((b) => b.classList.toggle('active', b.dataset.c === state.scatterCourse));
  const rows = [['up_stb', 'Am Wind', 'Stb'], ['up_bb', 'Am Wind', 'Bb'], ['reach_stb', 'Raum', 'Stb'], ['reach_bb', 'Raum', 'Bb'], ['down_stb', 'Vorwind', 'Stb'], ['down_bb', 'Vorwind', 'Bb']];
  $('#course-table').innerHTML = `<thead><tr><th>Kurs</th><th>Bug</th><th>Zeit</th><th>Ø Speed</th><th>Speed P90</th><th>Ø VMG</th><th>TWA</th><th>Ø Krängung</th><th>Krängung ±</th><th>Speed ±</th></tr></thead><tbody>${
    rows.filter(([k]) => A.stats[k]).map(([k, c, s]) => { const g = A.stats[k]; return `<tr><td>${c}</td><td>${s}</td><td>${fmt.dur(g.time)}</td><td class="c-speed">${n1(g.speed, 2)} kn</td><td>${n1(g.speedP90)} kn</td><td class="c-vmg">${c === 'Raum' ? '–' : n1(g.vmg, 2) + ' kn'}</td><td>${n1(g.twa, 0)}°</td><td class="c-heel">${n1(g.heel)}°</td><td>${n1(g.heelStd)}°</td><td>${n1(g.speedStd, 2)} kn</td></tr>`; }).join('')}</tbody>`;
}

// ---------- Vergleich ----------
function renderComparePick() {
  const el = $('#compare-pick'); if (!el) return;
  const ids = [...state.compare];
  el.innerHTML = state.sessions.length ? state.sessions.map((s) => { const k = ids.indexOf(s.id); return `<label><input type="checkbox" data-id="${s.id}" ${k >= 0 ? 'checked' : ''}>${k >= 0 ? `<span class="swatch" style="background:${BOAT_COLORS[k % BOAT_COLORS.length]}"></span>` : ''}${esc(s.boat || s.name)} <span class="muted small">${fmt.date(s.start)}</span></label>`; }).join('') : '<span class="muted">Erst Sessions importieren.</span>';
}

let cmpMap = null, cmpCharts = [];
async function renderCompare() {
  renderComparePick();
  const body = $('#compare-body');
  cmpCharts.forEach(charts.destroy); cmpCharts = [];
  const ids = [...state.compare].filter((id) => state.sessions.some((s) => s.id === id)).slice(0, 6);
  if (ids.length < 1) { body.innerHTML = '<div class="empty">Sessions oben anhaken (oder in der Session-Liste „Vergleich“ wählen). Mehrere Boote derselben Session werden zeitlich synchronisiert, unterschiedliche Tage werden als Verlauf verglichen.</div>'; return; }
  busy(true, 'Lade Vergleich …'); await nextFrame();
  const items = [];
  for (const id of ids) {
    if (!state.cache.has(id)) { try { state.cache.set(id, await loadSession(id)); } catch (e) { toast(e.message); continue; } }
    items.push(state.cache.get(id));
  }
  busy(false);
  const names = items.map((it) => it.rec.boat || it.rec.name), colors = items.map((_, k) => BOAT_COLORS[k % BOAT_COLORS.length]);
  // zeitliche Überlappung?
  const t0 = Math.max(...items.map((it) => it.A.summary.start)), t1 = Math.min(...items.map((it) => it.A.summary.end));
  const sync = items.length > 1 && t1 - t0 > 5 * 60 * 1000;
  const rows = [
    ['Datum', (A) => fmt.date(A.summary.start), null], ['Dauer', (A) => fmt.dur(A.summary.duration), null],
    ['Wind', (A) => `${n1(A.summary.twd, 0)}°${Number.isFinite(A.summary.tws) ? ' · ' + n1(A.summary.tws) + ' kn' : ''}`, null],
    ['Ø Speed (kn)', (A) => A.summary.avgSpeed, 1], ['Max. Speed (kn)', (A) => A.summary.maxSpeed, 1],
    ['Ø VMG Am Wind (kn)', (A) => A.stats.up_all?.vmg, 1], ['Ø VMG Vorwind (kn)', (A) => A.stats.down_all?.vmg, 1],
    ['Speed Am Wind (kn)', (A) => A.stats.up_all?.speed, 1], ['TWA Am Wind (°)', (A) => A.stats.up_all?.twa, -1],
    ['Wenden', (A) => A.summary.nTacks, 0], ['Wendewinkel (°)', (A) => A.summary.tackAngle, -1],
    ['Verlust/Wende (m)', (A) => A.summary.tackLoss, -1], ['Verlust/Halse (m)', (A) => A.summary.gybeLoss, -1],
    ['90 % Speed nach Wende (s)', (A) => A.summary.tackT90, -1], ['Überschießen Wende (°)', (A) => A.summary.tackOvershoot, -1],
    ['Ø Krängung Am Wind (°)', (A) => A.stats.up_all?.heelAbs, null], ['Krängung ± Am Wind (°)', (A) => A.stats.up_all?.heelStd, -1],
  ];
  const table = `<table class="data"><thead><tr><th></th>${names.map((nm, k) => `<th style="color:${colors[k]}">${esc(nm)}</th>`).join('')}</tr></thead><tbody>${rows.map(([label, f, better]) => {
    const vals = items.map((it) => f(it.A));
    const nums = vals.filter(Number.isFinite); const bestV = !better || nums.length < 2 ? null : better > 0 ? Math.max(...nums) : Math.min(...nums);
    return `<tr><td class="muted">${label}</td>${vals.map((v) => `<td class="${v === bestV ? 'best' : ''}">${typeof v === 'number' ? n1(v, better === 0 ? 0 : label.includes('VMG') || label.includes('Ø Speed') ? 2 : 1) : esc(v ?? '–')}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table>`;
  const tacks = items.map((it) => it.A.maneuvers.filter((m) => m.type === 'tack' && !m.rounding));
  body.innerHTML = `
    <p class="muted">${sync ? `⏱️ <b>Synchron</b>: ${items.length} Boote überlappen zeitlich (${fmt.time(t0)}–${fmt.time(t1)}). Ladder bezogen auf ${esc(names[0])}.` : items.length > 1 ? '📅 Keine zeitliche Überlappung – Vergleich der Kennzahlen (z. B. Entwicklung über mehrere Trainings).' : 'Wähle weitere Sessions zum Vergleichen.'}</p>
    <div class="cmp-grid">
      <div class="card table-card" style="margin:0"><h3>Kennzahlen</h3>${table}<p class="muted small">Grün = bester Wert der Reihe.</p></div>
      <div class="card"><h3>Tracks</h3><div id="cmp-map" class="cmp-map"></div></div>
    </div>
    ${sync ? '<div class="card" style="margin-top:12px"><h3>Ladder: Luv-Abstand zum Referenzboot (+ = weiter in Luv)</h3><div id="cmp-ladder" class="ladder"></div></div>' : ''}
    <div class="cmp-grid">
      <div class="card"><h3>Verlorene Meter je Wende</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.metersLost)), colors, names, 'm')}
        <h3>Wendewinkel</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.angle)), colors, names, '°')}
        <h3>Überschießende Krängung</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.overshoot)), colors, names, '°')}
        <h3>Zeit bis 90 % Speed</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.t90)), colors, names, 's')}</div>
      <div class="card"><h3>Wende-Steckbrief (Median je Boot)</h3><div id="cmp-fp-speed" class="fp"></div><div id="cmp-fp-heel" class="fp"></div></div>
    </div>`;
  // Karte (nur sinnvoll, wenn die Reviere nah beieinander liegen)
  if (cmpMap) { cmpMap.map.remove(); cmpMap = null; }
  const cs = items.map((it) => it.A.summary.center);
  const farKm = Math.max(...cs.map((c) => Math.hypot((c[0] - cs[0][0]) * 111, (c[1] - cs[0][1]) * 111 * Math.cos(c[0] * Math.PI / 180))));
  if (farKm > 20) { $('#cmp-map').outerHTML = `<p class="muted">Die Sessions liegen in verschiedenen Revieren (${Math.round(farKm)} km auseinander) – keine gemeinsame Karte.</p>`; }
  else {
  cmpMap = new MapView($('#cmp-map'));
  const tracks = items.map((it, k) => ({ A: it.A, colorKey: 'none', widthKey: 'none', fixedColor: colors[k], baseWidth: 3, ...(sync ? { i0: lowerBound(it.track.t, t0), i1: Math.max(lowerBound(it.track.t, t1) - 1, 1) } : {}) }));
  cmpMap.show(tracks, { fit: true }); cmpMap.invalidate();
  }
  // Steckbrief
  const groups = items.map((it, k) => ({ name: names[k], list: tacks[k] })).filter((g) => g.list.length);
  if (groups.length) {
    const gc = items.map((_, k) => colors[k]).filter((_, k) => tacks[k].length);
    cmpCharts.push(charts.fingerprint($('#cmp-fp-speed'), groups, 'speed', { title: 'Speed (kn)', colors: gc, medianOnly: true }));
    cmpCharts.push(charts.fingerprint($('#cmp-fp-heel'), groups, 'heel', { title: 'Krängung (°)', unit: '°', colors: gc, medianOnly: true }));
  }
  // Ladder
  if (sync) {
    const ref = items[0], R = ref.A.P, kx = R.kx;
    const xs = [], series = items.map(() => []);
    for (let t = t0; t <= t1; t += 2000) {
      const ir = Math.min(R.n - 1, lowerBound(ref.track.t, t)); const W = ref.A.twd[ir] * Math.PI / 180;
      const up = (it) => { const i = Math.min(it.track.t.length - 1, lowerBound(it.track.t, t)); const x = (it.track.lon[i] - R.lon0) * kx, y = (it.track.lat[i] - R.lat0) * 111320; return x * Math.sin(W) + y * Math.cos(W); };
      const u0 = up(ref); xs.push(t / 1000); items.forEach((it, k) => series[k].push(up(it) - u0));
    }
    cmpCharts.push(charts.ladderChart($('#cmp-ladder'), xs, series, names, colors));
  }
}

// ---------------- Events ----------------
function bind() {
  $$('.tabs button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('#file-input').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };
  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === dz) dz.classList.remove('over'); }));
  document.addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files || [])].filter((x) => /\.(vkx|csv)$/i.test(x.name)); if (f.length) importFiles(f); else if (e.dataTransfer?.files?.length) toast('Nur .vkx- und .csv-Dateien'); });
  $('#search').oninput = renderSessions;
  $('#session-list').onclick = (e) => {
    const card = e.target.closest('.s-card'); if (!card) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act) { if (act !== 'cmp' || e.target.tagName === 'INPUT') sessionAction(card.dataset.id, act, e.target); return; }
    openSession(card.dataset.id);
  };
  $('#backup-btn').onclick = async () => {
    const blob = await exportBackup(); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `vakaros-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Backup erstellt – am besten in iCloud Drive sichern');
  };
  $('#backup-input').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const n = await importBackup(await f.text()); toast(`${n} Sessions wiederhergestellt`); refreshSessions(); } catch (err) { toast(err.message); } e.target.value = ''; };
  $('#side-toggle').onclick = () => { $('#side').classList.toggle('collapsed'); mapView?.invalidate(); };
  $('#ladder-chk').onchange = (e) => { state.ladder = e.target.checked; renderAnalysis(false); };
  $('#man-list').onclick = (e) => { const it = e.target.closest('.man-item'); if (it) selectManeuver(state.cur.A.maneuvers[+it.dataset.k]); };
  $('#legs').onclick = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) { const i = +tr.dataset.i; setCursor(i, 'map'); mapView.zoomTo(state.cur.A.track.lat[i], state.cur.A.track.lon[i], 15); } };
  $('#play-btn').onclick = togglePlay;
  $('#man-filter').onclick = (e) => { if (e.target.dataset.f) { state.manFilter = e.target.dataset.f; renderManeuvers(); } };
  $('#man-rounding').onchange = (e) => { state.manRounding = e.target.checked; renderManeuvers(); };
  $('#man-table').onclick = (e) => {
    const th = e.target.closest('th[data-k]'); if (th) { const k = th.dataset.k; state.manSortDir = state.manSort === k ? -(state.manSortDir || 1) : 1; state.manSort = k; return renderManeuvers(); }
    const tr = e.target.closest('tr[data-k]'); if (!tr) return;
    const m = state.cur.A.maneuvers[+tr.dataset.k];
    if (e.target.dataset.map) { setView('map'); selectManeuver(m); } else selectManeuver(m);
  };
  $('#scatter-seg').onclick = (e) => { if (e.target.dataset.c) { state.scatterCourse = e.target.dataset.c; renderPolar(); } };
  $('#compare-pick').onchange = (e) => { const id = e.target.dataset.id; if (!id) return; e.target.checked ? state.compare.add(id) : state.compare.delete(id); localStore('compare', JSON.stringify([...state.compare])); renderSessions(); renderCompare(); };
  $('#theme-btn').onclick = () => { const r = document.documentElement; const t = r.dataset.theme === 'light' ? 'dark' : 'light'; r.dataset.theme = t; localStore('theme', t); setView(state.view, false); };
  window.addEventListener('resize', () => { if (state.view === 'polar') renderPolar(); });
}

async function init() {
  const th = localStore('theme'); if (th) document.documentElement.dataset.theme = th;
  bind(); updateTabs();
  try { await refreshSessions(); } catch (e) { toast('Speicher nicht verfügbar: ' + e.message, 8000); }
  const u = await db.usage(); if (u) $('#storage-info').textContent = `${state.sessions.length} Sessions · ${(u.usage / 1048576).toFixed(1)} MB belegt`;
  const last = localStore('last');
  if (last && state.sessions.some((s) => s.id === last)) { state.cur = await loadSession(last).catch(() => null); if (state.cur) { $('#current-label').textContent = `${state.cur.rec.name} · ${fmt.date(state.cur.A.summary.start)}`; updateTabs(); renderSessions(); } }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
init();
