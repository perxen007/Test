// Vakaros Analyse – App-Steuerung (Ansichten, Import, Sessions, Synchronisation Karte ↔ Zeitstrahl)
import { parseFile } from './parsers.js';
import { analyze, fmt, wrap, lowerBound, helpers, DEFAULTS, lossWindow, sections, subsetStats } from './analysis.js';
import { db, exportBackup, importBackup } from './db.js';
import { MapView, METRICS, GRADIENT_CSS, BOAT_COLORS, rangeOf } from './map.js';
import * as charts from './charts.js';
import { parseFitnessFile, fitnessToTrack, zipEntries, FITNESS_RE } from './fitness.js';
import { analyzeBio, overlap, ZONES, estimateOffset, boatDistance } from './bio.js';
import { videoMeta, hourFix, plausibleFixes, videoOverlap } from './video.js';
import { speedTest } from './speedtest.js';
import { findStarts, startStats, startFleet, parseClock } from './start.js';
import { VideoClip, SyncClock } from './player.js';
import { cropTrack, segmentsFromStarts, segmentsFromPauses } from './cut.js';
import { raceWindows, insights, ampelCounts, ampelLimits, ampelClass, biggestLever } from './insights.js'; // Neue Ansicht (abschaltbar)

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v, d = 1) => fmt.n(v, d);
// Zahl mit Vorzeichen: „+3“, „-2“, „0“
const signed = (v, d = 0) => { if (!Number.isFinite(v)) return '–'; const r = +v.toFixed(d) || 0; return (r > 0 ? '+' : '') + n1(r, d); };

const state = {
  view: 'sessions', sessions: [], cur: null, // cur: { rec, track, A }
  color: 'speed', width: 'heel', ladder: false, selMan: null, cursor: 0,
  manFilter: 'tack', manRounding: false, scatterCourse: 'up', bioX: 'heel', attachTarget: null,
  compare: new Set(JSON.parse(localStore('compare') || '[]')),
  cache: new Map(),
  sync: localStore('sync') === '1', // Zeitleiste an Kartenausschnitt gekoppelt
  vOnly: localStore('vonly') === '1',
  cmpOnly: localStore('cmponly') === '1', // Vergleich: Karte zeigt nur den Zeitleisten-Bereich
  subOpen: new Set((localStore('subopen') || '').split(',').filter(Boolean)), // aufgeklappte Abschnitts-Karten // Video: Karte zeigt nur den Abschnitt, den das Video abdeckt
  vFuture: localStore('vfuture') !== '0', // Video: kommender Track grau
  pselMode: localStore('pselmode') || 'sec',
  cmpWin: localStore('cmpwin') === '1', // Vergleich: Zeitleisten an Kartenausschnitt gekoppelt
  cmpFuture: localStore('cmpfuture') === '1', // Vergleich: Track nach dem Cursor grau
  vTlOpen: localStore('vtlopen') !== '0',
  vWin: localStore('vwin') === '1', // Video: Zeitleiste an Kartenausschnitt gekoppelt
  // Einfacher Modus (Kacheln, nur das Wichtigste) – neue Nutzer starten einfach, bisherige im Expertenmodus
  newLook: localStore('newlook') !== '0', // Neue Ansicht: Erkenntnisse, Rennen-Auswahl, Manöver-Ampel (Schalter „✨ Neu“)
  simple: (localStore('mode') || (localStore('last') ? 'expert' : 'simple')) === 'simple',
  pTlOpen: localStore('ptlopen') === '1', // Polar: Zeitleiste für eigene Abschnitte aufgeklappt // Video: Zeitleisten weiterer Boote aufgeklappt // Polar: Auswahl nach Abschnitten oder Schlägen
};
function localStore(k, v) { try { if (v === undefined) return localStorage.getItem('va_' + k); localStorage.setItem('va_' + k, v); } catch { return null; } }

// ---------------- Hilfen ----------------
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); }
function busy(on, text = 'Analysiere …') { $('#busy').hidden = !on; $('#busy-text').textContent = text; }
// Fehlertext für den Nutzer; voller Speicher ist auf dem iPad der häufigste Grund
const errText = (e) => (e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '') ? 'Speicher voll – nicht gespeichert. Bitte Videos oder alte Sessions löschen (vorher Backup sichern).' : e?.message || String(e));
// Klick-/Import-Funktionen absichern: Bei einem Fehler nie mit dem „Bitte warten“-Schleier hängen bleiben, sondern melden
const safe = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); busy(false); toast('Fehler: ' + errText(e), 8000); } };
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function manLabel(m) {
  const cls = (a) => Math.abs(a) < DEFAULTS.upwindMax ? 'up' : Math.abs(a) > DEFAULTS.downwindMin ? 'down' : 'reach';
  if (!m.rounding) return m.type === 'tack' ? 'Wende' : 'Halse';
  const a = cls(m.preTwa), b = cls(m.postTwa);
  if (a === b) return m.type === 'tack' ? 'Wende (raum)' : 'Halse (raum)';
  return 'Rundung';
}
// Manöver-Kennzahlen: [Titel, Feld, Einheit, Nachkommastellen, besser: 1 = größer, -1 = kleiner, 0 = neutral]
const MAN_ROWS = [['Winkel', 'angle', '°', 0, 0], ['Speed ein', 'vIn', ' kn', 1, 1], ['Speed min', 'vMin', ' kn', 1, 1], ['Speed-Einbruch', 'dropPct', ' %', 0, -1], ['90 % Speed nach', 't90', ' s', 1, -1],
  ['Verlorene Meter', 'metersLost', ' m', 1, -1], ['vs. Ziel', 'metersLostPolar', ' m', 1, -1], ['Krängungsspitze', 'heelPeak', '°', 0, 0], ['Überschießen', 'overshoot', '°', 0, -1], ['Drehdauer', 'turnTime', ' s', 1, 0],
  ['❤️ Puls-Anstieg', 'dHr', ' bpm', 0, 0]];
const manRows = (...ms) => MAN_ROWS.filter(([, k]) => k !== 'dHr' || ms.some((m) => Number.isFinite(m?.dHr)));
function lossClass(v) { return !Number.isFinite(v) ? '' : v < 5 ? 'good' : v < 12 ? 'mid' : 'bad'; }
const courseName = { up: 'Am Wind', down: 'Vorwind', reach: 'Raum' };
const sideName = { stb: 'Stb', bb: 'Bb' };

// ---------------- Laden & Analysieren ----------------
async function loadSession(id) {
  const rec = await db.get(id);
  if (!rec) throw new Error('Session nicht gefunden');
  const isFit = FITNESS_RE.test(rec.fileName) || rec.fileType === 'fit';
  const mainFit = isFit ? await parseFitnessFile(rec.fileName, rec.raw) : null;
  const full = isFit ? fitnessToTrack(mainFit) : parseFile(rec.fileName, rec.raw);
  const track = rec.range ? cropTrack(full, rec.range[0], rec.range[1]) : full; // geschnittene Session: nur ihr Zeitbereich
  // Puls-Quellen (Uhr/Brustgurt) parsen
  const sources = [];
  for (const e of rec.extras || []) {
    try { sources.push({ ...e, f: e.self ? mainFit : await parseFitnessFile(e.fileName, e.raw) }); } catch (err) { toast(`${e.fileName}: ${err.message}`, 5000); }
  }
  // Originaldateien nach dem Auswerten nicht im Arbeitsspeicher behalten (sie stehen in der Datenbank)
  delete rec.raw; for (const e of [...(rec.extras || []), ...sources]) delete e.raw;
  const c = { rec, track, sources, A: analyze(track, rec.settings || {}) };
  runBio(c);
  return c;
}
// geladene weitere Boote (Vergleich, Video); nur die zuletzt benutzten behalten – jedes belegt viele MB
async function cachedSession(id) {
  const c = state.cache.get(id) || await loadSession(id);
  state.cache.delete(id); state.cache.set(id, c);
  while (state.cache.size > MAX_BOATS) state.cache.delete(state.cache.keys().next().value);
  return c;
}
function decorate(A) { for (const m of A.maneuvers) m.label = manLabel(m); }
// Puls-Auswertung an die Analyse hängen; erste Person liefert die Manöver-Pulskurve
function runBio(c) {
  decorate(c.A);
  c.A.bio = c.sources.length ? analyzeBio(c.A, c.sources).filter((b) => !b.empty) : [];
  const b0 = c.A.bio[0];
  c.A.maneuvers.forEach((m, j) => { m.hr = b0 ? b0.mans[j] : null; m.dHr = b0 ? b0.mans[j].dHr : NaN; m.hrPeak = b0 ? b0.mans[j].hrPeak : NaN; m.curve.hr = b0 ? b0.mans[j].curve : null; });
}
const hasHeel = (c) => !c.track.meta?.noHeel;

function summaryForStore(A) {
  const S = A.summary;
  return { start: S.start, end: S.end, duration: S.duration, distance: S.distance, maxSpeed: S.maxSpeed, avgSpeed: S.avgSpeed, nTacks: S.nTacks, nGybes: S.nGybes, tackLoss: S.tackLoss, tackAngle: S.tackAngle, vmgUp: S.vmgUp, vmgDown: S.vmgDown, twd: S.twd, tws: S.tws, hasWindSensor: S.hasWindSensor, kcal: A.bio?.[0]?.kcal ? Math.round(A.bio[0].kcal) : undefined, sweatMl: A.bio?.[0]?.sweatMl ? Math.round(A.bio[0].sweatMl) : undefined, issues: (S.issues || []).map((x) => ({ key: x.key, short: x.short, text: x.text })) };
}
function thumbOf(track) {
  const n = track.t.length, step = Math.max(1, Math.floor(n / 150));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; const pts = [];
  const k = Math.cos(track.lat[0] * Math.PI / 180);
  for (let i = 0; i < n; i += step) { const x = track.lon[i] * k, y = -track.lat[i]; pts.push([x, y]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const sc = 90 / Math.max(x1 - x0, y1 - y0 || 1e-9);
  return pts.map(([x, y]) => [+(5 + (x - x0) * sc).toFixed(1), +(5 + (y - y0) * sc).toFixed(1)]);
}

async function isHrCsv(f) { if (!/\.csv$/i.test(f.name)) return false; const head = (await f.slice(0, 400).text()).split(/\r?\n/)[0].toLowerCase(); return !/latitude|lat\b/.test(head); }
// Signatur einer Aufzeichnung (Anzahl Punkte + Pulssumme) – erkennt dieselbe Datei als .fit und als ZIP
const fitSig = (f) => { let s = 0; for (let i = 0; i < Math.min(600, f.t.length); i++) s += f.hr[i] > 0 ? f.hr[i] : 0; return `${f.t.length}:${Math.round(s)}:${f.start}`; };
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

// ZIP mit mehreren Aktivitäten → einzelne Dateien (ein ZIP mit nur einer Aktivität bleibt, wie es ist).
// target: Session, der die Dateien ausdrücklich angehängt werden – dann nur zeitlich passende Aktivitäten nehmen.
async function expandZips(files, target = null) {
  const out = [], msgs = [];
  for (const f of files) {
    if (!/\.zip$/i.test(f.name)) { out.push(f); continue; }
    busy(true, `Entpacke ${f.name} …`); await nextFrame();
    let list; try { list = zipEntries(await f.arrayBuffer()); } catch { out.push(f); continue; } // Fehler meldet der Import dieser Datei
    // dieselbe Aktivität in mehreren Formaten: .fit enthält am meisten
    const best = new Map(), rank = (n) => ['fit', 'tcx', 'gpx'].indexOf(n.split('.').pop().toLowerCase());
    for (const z of list) { const k = z.name.replace(/\.[^.]+$/, ''), h = best.get(k); if (!h || rank(z.name) < rank(h.name)) best.set(k, z); }
    if (best.size < 2) { out.push(f); continue; }
    let skipped = 0;
    for (const z of best.values()) {
      const name = z.name.split('/').pop();
      try {
        const buf = await z.read(), S = target?.summary;
        if (S) { const a = await parseFitnessFile(name, buf); if (overlap(a.start, a.end, S.start, S.end) < 60000 && !hourOffset(S.start, a.start, S.end, a.end)) { skipped++; continue; } }
        out.push(new File([buf], name));
      } catch (e) { console.error(e); msgs.push(`${name}: ${errText(e)}`); }
    }
    if (skipped) msgs.push(`${f.name}: ${skipped} von ${best.size} Aktivitäten passen zeitlich nicht zu dieser Session`);
  }
  return { files: out, msgs };
}

// Ist genau diese Datei schon importiert (auch unter anderem Namen)? Rückgabe: vorhandene Session.
// Verglichen wird der Inhalt: gleiche Start-/Endzeiten allein genügen nicht (z. B. auf dieselbe Wettfahrt zugeschnittene Exporte mehrerer Boote)
async function findImported(rec) {
  const same = (a, b) => {
    if (typeof a === 'string' || typeof b === 'string') return a === b;
    if (a?.byteLength !== b?.byteLength) return false;
    const x = new Uint8Array(a), y = new Uint8Array(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true;
  };
  for (const s of state.sessions) {
    if (s.fileType !== rec.fileType || (s.start !== rec.start && s.fileName !== rec.fileName)) continue;
    if (s.fileName === rec.fileName && s.start === rec.start) return s;
    const old = await db.get(s.id); if (old && same(old.raw, rec.raw)) return old;
  }
  return null;
}

async function importFiles(picked) {
  const { files, msgs: zipMsgs } = await expandZips(picked);
  const fit = [], vak = [], vakMsgs = [], mergedMsgs = [], newRecs = []; let mergedInto = null;
  for (const f of files) ((FITNESS_RE.test(f.name) || await isHrCsv(f)) ? fit : vak).push(f);
  let ok = 0;
  for (const f of vak) {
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
      const dup = await findImported(rec);
      if (dup) { vakMsgs.push(`${f.name} ist bereits importiert${dup.fileName === f.name ? '' : ` („${dup.name}“)`}`); continue; }
      await db.put(rec); ok++; newRecs.push(rec); state.sessions = await db.list(); // nächste Datei muss diese schon kennen
      if (track.meta.warning) vakMsgs.push(track.meta.warning);
    } catch (e) { console.error(e); vakMsgs.push(`Fehler bei ${f.name}: ${errText(e)}`); }
  }
  if (vak.length) await refreshSessions();
  // bereits importierte Uhr-Sessions (Garmin mit GPS) den neuen Booten zuordnen – bei zeitgleichen Booten per GPS-Abstand
  if (newRecs.length) {
    for (const w of state.sessions.filter((x) => x.fileType === 'fit')) {
      const ws = w.summary?.start ?? w.start, we = w.summary?.end ?? w.start;
      if (!newRecs.some((r) => Math.abs(ws - r.summary.start) <= 15 * 3600000)) continue;
      busy(true, `Ordne ${w.name} zu …`); await nextFrame();
      let wf; try { const wr = await db.get(w.id); wf = await parseFitnessFile(wr.fileName, wr.raw); } catch (e) { console.warn(e); continue; }
      const cands = [];
      for (const s of state.sessions) {
        if (s.fileType === 'fit' || FITNESS_RE.test(s.fileName) || !s.summary) continue;
        if (overlap(ws, we, s.summary.start, s.summary.end) >= 60000) { cands.push(s); continue; }
        if (Math.abs(ws - s.summary.start) > 15 * 3600000) continue; // evtl. Zeitzonen-Fehler der Uhr: über GPS-Positionen prüfen
        try { const r = await db.get(s.id); if (estimateOffset(await trackOfRec(r), wf)?.sure) cands.push(s); } catch { /* keine Aussage */ }
      }
      if (!cands.some((s) => newRecs.some((r) => r.id === s.id))) continue;
      const pk = await pickBoat(wf, cands, `die Uhr-Aufzeichnung „${w.name}“ (${wf.device})`);
      if (pk?.own) { mergedMsgs.push(`⛵ ${w.name}: bleibt eigenes Boot (nur Garmin)${pk.info}`); continue; }
      if (!pk) { mergedMsgs.push(`❤️ ${w.name}: keinem Boot zugeordnet – bleibt eigene Session`); continue; }
      try { mergedMsgs.push((await mergeWatchSession(w.id, pk.s.id)) + pk.info); mergedInto = pk.s.id; } catch (e) { console.error(e); }
    }
    await refreshSessions();
  }
  const msgs = [...(newRecs.length && (vakMsgs.length || zipMsgs.length || mergedMsgs.length || fit.length) ? [`${newRecs.length} Datei(en) importiert`] : []), ...vakMsgs, ...zipMsgs, ...mergedMsgs];
  for (const f of fit) { busy(true, `Lese ${f.name} …`); await nextFrame(); try { msgs.push(await attachFitness(f, null)); ok++; } catch (e) { console.error(e); msgs.push(`${f.name}: ${errText(e)}`); } state.sessions = await db.list(); /* nächste Uhr muss diese schon kennen (Dubletten, gleiche Crew) */ }
  busy(false);
  await refreshSessions();
  if (msgs.length) toast(msgs.join(' · '), 7000); else if (ok) toast(`${ok} Datei(en) importiert`);
  if (ok) db.persist();
  if (ok === 1 && vak.length === 1 && !fit.length) openSession(newRecs[0]?.id); // nicht über den Dateinamen: „export.csv“ kann es mehrfach geben
  if (mergedInto) return openSession(mergedInto);
  if (state.cur && fit.length) { const id = state.cur.rec.id; state.cur = await loadSession(id); state.cache.clear(); setView(state.view, false); }
}

// Versatz Uhr ↔ Vakaros-Session über GPS-Positionen (nur wenn die Uhr GPS hat)
async function gpsOffset(rec, f) {
  if (!f.hasGps) return null;
  try { return estimateOffset(await trackOfRec(rec), f); } catch (e) { console.error(e); return null; }
}
// GPS-Track einer gespeicherten Session – Vakaros-Datei oder (bei Booten nur mit Garmin) die Uhr
// dieselbe Uhr-Aufzeichnung schon als eigene Session da? (Start und Ende gleich – zwei Uhren einer Crew unterscheiden sich am Ende)
const sameRecording = (s, f) => { if (!isWatchRec(s) || Math.abs(s.start - f.start) > 5000 || Math.abs((s.summary?.end ?? s.start) - f.end) > 5000) return false; const sig = s.extras?.find((e) => e.self)?.sig; return !sig || sig === fitSig(f); };
const isWatchRec = (r) => r.fileType === 'fit' || FITNESS_RE.test(r.fileName);
async function trackOfRec(rec) { return isWatchRec(rec) ? fitnessToTrack(await parseFitnessFile(rec.fileName, rec.raw)) : parseFile(rec.fileName, rec.raw); }
const offText = (s) => { const a = Math.abs(s), h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), x = Math.round(a % 60); return [h && h + ' h', m && m + ' min', (x || a < 60) && x + ' s'].filter(Boolean).join(' '); };

// Zeitzonen-Fehler erkennen: Startzeiten liegen fast genau ganze Stunden auseinander → Versatz in s (watch_t = boat_t - off)
function hourOffset(boatStart, watchStart, boatEnd, watchEnd) {
  if (overlap(watchStart, watchEnd, boatStart, boatEnd) >= 60000) return 0;
  const d = (boatStart - watchStart) / 3600000, k = Math.round(d);
  return k && Math.abs(k) <= 14 && Math.abs(d - k) < 0.25 && overlap(watchStart + k * 3600000, watchEnd + k * 3600000, boatStart, boatEnd) >= 60000 ? k * 3600 : 0;
}

// ---------- Uhr ↔ Boot: zeitgleich segelnde Boote per GPS-Abstand unterscheiden ----------
const boatName = (s) => (s.boat && !/garmin/i.test(s.boat) && state.sessions.filter((x) => x.boat === s.boat).length < 2 ? s.boat : s.name);
const mTxt = (d) => (Number.isFinite(d) ? (d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`) : '–');
async function rankBoats(f, cands) {
  const r = [];
  for (const s of cands) {
    let d = null;
    if (f.hasGps) try { const rec = await db.get(s.id); d = boatDistance(await trackOfRec(rec), f); } catch (e) { console.warn(e); }
    r.push({ s, d: d ?? Infinity });
  }
  return r.sort((a, b) => a.d - b.d);
}
// Ziel-Boot für eine Uhr. Ergebnis { s, info } (Boot), { own: true, info } (eigenes Boot nur mit Garmin) oder null (keinem zuordnen).
// Mit GPS: wenige Meter Abstand → dieses Boot; weit weg von allen Booten → eigenes Boot (Crew hatte nur Garmin); dazwischen fragen.
async function pickBoat(f, cands, what) {
  if (!cands.length) return null;
  const r = await rankBoats(f, cands), [a, b] = r, gps = f.hasGps && Number.isFinite(a.d);
  const dists = r.filter((x) => Number.isFinite(x.d)).map((x) => `${mTxt(x.d)} zu ${boatName(x.s)}`).join(', ');
  if (!f.hasGps && cands.length === 1) return { s: cands[0], info: '' };
  if (gps && a.d < 40 && (!b || a.d < 0.5 * b.d)) return { s: a.s, info: cands.length > 1 ? ` – per GPS erkannt (Ø ${dists})` : '' };
  if (gps && a.d > 100) return { own: true, info: ` – GPS passt zu keinem Boot (Ø ${dists})` };
  busy(false);
  const s = await chooseBoat(`Zu welchem Boot gehört ${what}?`, gps
    ? `Zur selben Zeit war ${cands.length > 1 ? 'mehr als ein Boot' : 'ein anderes Boot'} auf dem Wasser und die GPS-Spur der Uhr passt nicht eindeutig (Abstand: ${dists}). Gehört die Uhr zu einer Crew ohne Vakaros, „Eigenes Boot“ wählen.`
    : f.hasGps ? 'Uhr und Boot waren zwar zur selben Zeit an, aber kaum gemeinsam in Fahrt (z. B. nur im Hafen) – per GPS lässt sich das nicht entscheiden.'
    : 'Mehrere Boote waren zur selben Zeit auf dem Wasser und die Uhr hat kein GPS – bitte das Boot wählen.', r, 'Keinem zuordnen', f.hasGps ? '⛵ Eigenes Boot (nur Garmin)' : '');
  if (s === 'own') return { own: true, info: ' – von dir so gewählt' };
  return s ? { s, info: ' – von dir zugeordnet' } : null;
}
function chooseBoat(title, text, ranked, noneLabel = 'Keinem zuordnen', ownLabel = '') {
  return new Promise((res) => {
    const dlg = $('#boat-dlg'), span = (s) => (s.summary ? ` · ${fmt.time(s.summary.start).slice(0, 5)}–${fmt.time(s.summary.end).slice(0, 5)}` : '');
    $('#boat-dlg-title').textContent = title; $('#boat-dlg-text').textContent = text; $('#boat-dlg-none').textContent = noneLabel;
    const own = $('#boat-dlg-own'); own.hidden = !ownLabel; own.textContent = ownLabel;
    $('#boat-dlg-list').innerHTML = ranked.map((x, k) => `<button type="button" class="btn boat-choice${k === 0 && Number.isFinite(x.d) && x.d < 100 ? ' primary' : ''}" data-k="${k}"><b>${esc(boatName(x.s))}${isWatchRec(x.s) ? ' <span class="muted small">⌚ nur Garmin</span>' : ''}</b><span class="small">${esc(x.s.name)}${span(x.s)}${Number.isFinite(x.d) ? ` · Ø ${mTxt(x.d)} entfernt` : ''}</span></button>`).join('');
    let val = null;
    $('#boat-dlg-list').onclick = (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k != null) { val = ranked[+k].s; dlg.close(); } };
    dlg.returnValue = '';
    dlg.addEventListener('close', () => res(dlg.returnValue === 'own' ? 'own' : val), { once: true });
    dlg.showModal();
  });
}
// Backup enthält eine vorhandene Session mit anderem Stand: 'merge' | 'replace' | 'keep' (auch bei Abbruch)
function askRestore(s) {
  return new Promise((res) => {
    const dlg = $('#restore-dlg');
    $('#restore-text').textContent = `Im Backup sind Sessions, die es auf diesem Gerät schon gibt, aber mit anderem Stand – z. B. „${s.name}“ vom ${fmt.date(s.start)}. Was soll mit diesen Sessions passieren? Neue Sessions werden in jedem Fall ergänzt.`;
    dlg.returnValue = '';
    dlg.addEventListener('close', () => res(['merge', 'replace'].includes(dlg.returnValue) ? dlg.returnValue : 'keep'), { once: true });
    dlg.showModal();
  });
}
// andere Boote, die zeitgleich mit der aktuellen Session segelten
function otherBoats(c) {
  const S = c.A.summary;
  return state.sessions.filter((s) => s.id !== c.rec.id && s.summary && overlap(s.summary.start, s.summary.end, S.start, S.end) >= 60000);
}
// Person / Uhr in eine zeitgleiche andere Session verschieben (falls beim Import das falsche Boot erwischt wurde)
async function moveExtra(extraId) {
  const c = state.cur; if (!c) return;
  const rec = await db.get(c.rec.id), ex = (rec.extras || []).find((e) => e.id === extraId); if (!ex || ex.self || !ex.raw) return;
  const cands = otherBoats(c); if (!cands.length) return detachExtra(extraId);
  busy(true, 'Vergleiche GPS-Spuren …'); await nextFrame();
  let f, all;
  try { f = await parseFitnessFile(ex.fileName, ex.raw); all = await rankBoats(f, [state.sessions.find((s) => s.id === rec.id) || { ...rec }, ...cands]); }
  catch (e) { busy(false); return toast(e.message); }
  busy(false);
  const here = all.find((x) => x.s.id === rec.id), others = all.filter((x) => x !== here);
  const s = await chooseBoat(`„${ex.label}“ zu welchem Boot verschieben?`, f.hasGps
    ? `GPS-Abstand der Uhr zu diesem Boot (${boatName(here.s)}): ${mTxt(here.d)}. Das richtige Boot hat meist nur wenige Meter Abstand.`
    : 'Die Uhr hat kein GPS – die Zuordnung geht nur über die Uhrzeit.', others, 'Abbrechen', f.hasGps ? '✂ Eigenes Boot (abtrennen)' : '');
  if (s === 'own') return detachExtra(extraId, true);
  if (!s) return;
  const tr = await db.get(s.id), tex = tr.extras || [];
  if (tex.some((e) => e.sig && e.sig === ex.sig)) return toast(`Diese Aufzeichnung hängt bereits an „${tr.name}“`);
  const est = await gpsOffset(tr, f);
  const off = est?.sure ? est.offsetSec : hourOffset(tr.summary.start, f.start, tr.summary.end, f.end);
  await db.update(tr.id, (t) => { const n = t.extras || []; return { extras: [...n, { ...ex, offsetSec: off, label: /^Person \d+$/.test(ex.label) ? `Person ${n.length + 1}` : ex.label }] }; });
  await db.update(rec.id, (t) => ({ extras: (t.extras || []).filter((e) => e.id !== extraId) }));
  state.cache.delete(rec.id); state.cache.delete(tr.id);
  state.cur = await loadSession(rec.id);
  await refreshSessions();
  toast(`❤️ ${ex.label} → „${tr.name}“ verschoben${est?.sure ? ` (GPS Ø ${mTxt(est.dist)})` : ''}`, 6000);
  setView('fitness', false);
}

// Andere Garmin-Session (zweite Person derselben Crew) in die aktuelle Session holen – Gegenstück zu „✂ Abtrennen“
async function joinCrew(watchId) {
  const c = state.cur, w = state.sessions.find((s) => s.id === watchId); if (!c || !w) return;
  if (!confirm(`„${w.name}“ (${boatName(w)}) als weitere Person in „${c.rec.name}“ holen?\nDie Session „${w.name}“ verschwindet aus der Liste; Puls, Kalorien und Videos kommen hierher. Mit „✂ Abtrennen“ lässt sich das wieder trennen.`)) return;
  const id = c.rec.id;
  busy(true, 'Führe zusammen …'); await nextFrame();
  let msg; try { msg = await mergeWatchSession(watchId, id); } finally { busy(false); }
  await refreshSessions(); toast(msg, 6000);
  await openSession(id, 'fitness');
}
// Person / Uhr abtrennen: wird ein eigenes Boot nur mit Garmin-Daten (z. B. Trainingspartner ohne Vakaros)
async function detachExtra(extraId, sure = false) {
  const c = state.cur; if (!c) return;
  const rec = await db.get(c.rec.id), ex = (rec.extras || []).find((e) => e.id === extraId); if (!ex || ex.self || !ex.raw) return;
  let f; try { f = await parseFitnessFile(ex.fileName, ex.raw); } catch (e) { return toast(e.message); }
  if (!f.hasGps) return toast('Diese Uhr hat kein GPS aufgezeichnet – daraus lässt sich kein eigenes Boot machen. Ggf. „✕ Entfernen“.', 6000);
  if (!sure && !confirm(`„${ex.label}“ (${ex.device || ex.fileName}) abtrennen?\nDaraus wird ein eigenes Boot nur mit den Garmin-Daten (GPS + Puls) – z. B. für eine Crew ohne Vakaros.`)) return;
  busy(true, 'Lege eigenes Boot an …'); await nextFrame();
  const id = await createWatchSession(ex.fileName, ex.raw, f, { label: ex.label, hfmax: ex.hfmax });
  await db.update(rec.id, (t) => ({ extras: (t.extras || []).filter((e) => e.id !== extraId) }));
  state.cache.delete(rec.id);
  state.cur = await loadSession(rec.id);
  await refreshSessions(); busy(false);
  const s = state.sessions.find((x) => x.id === id);
  toast(`✂ ${ex.label} ist jetzt ein eigenes Boot „${s?.name || ex.fileName}“ (nur Garmin) – zeitgleich, also im Vergleich und Video mit „${rec.name}“ nutzbar`, 7000);
  setView('fitness', false);
}
// Eigene Session (Boot nur mit Garmin-Daten) aus einer Uhr-Aufzeichnung mit GPS anlegen; Rückgabe: id
async function createWatchSession(fileName, raw, f, { label = 'Person 1', hfmax = null } = {}) {
  const track = fitnessToTrack(f), A = analyze(track, {});
  const base = fileName.replace(/\.[^.]+$/, ''), id = newId(), named = label && !/^Person \d+$/.test(label);
  await db.put({
    id, name: base.replace(/[_]+/g, ' '), boat: named ? label : f.device.split(' + ')[0], spot: '', tags: ['Uhr'], notes: '',
    fileName, fileType: 'fit', raw, settings: {}, created: Date.now(), start: A.summary.start, summary: summaryForStore(A), thumb: thumbOf(track), points: track.t.length,
    extras: f.hasHr ? [{ id: newId(), sig: fitSig(f), label: label || 'Person 1', self: true, fileName, device: f.device, hasStrap: !!f.hasStrap, offsetSec: 0, hfmax, start: f.start, end: f.end }] : [],
  });
  return id;
}

// Eine eigenständige Uhr-Session als Puls-/Garmin-Quelle in eine Vakaros-Session übernehmen (Uhr-Session wird entfernt)
async function mergeWatchSession(watchId, targetId) {
  const w = await db.get(watchId), rec = await db.get(targetId);
  const f = await parseFitnessFile(w.fileName, w.raw);
  if (!f.hasHr) return `${w.fileName}: enthält keinen Puls – nicht angehängt`;
  const self = (w.extras || []).find((e) => e.self) || {}, est = await gpsOffset(rec, f);
  const clock = est?.sure ? est.offsetSec : hourOffset(rec.summary.start, f.start, rec.summary.end, f.end); // Uhrzeit der Uhr ↔ Boot
  const main = { id: newId(), sig: fitSig(f), label: self.label || 'Person 1', fileName: w.fileName, raw: w.raw, device: f.device, hasStrap: !!f.hasStrap,
    offsetSec: self.offsetSec || clock, hfmax: self.hfmax ?? null, start: f.start, end: f.end };
  // weitere Personen der Uhr-Session: ihr Versatz gilt relativ zu deren Uhrzeit
  const add = [main, ...(w.extras || []).filter((e) => !e.self && e.raw).map((e) => ({ ...e, offsetSec: (e.offsetSec || 0) + clock }))];
  await db.update(targetId, (t) => {
    // alles aus der Uhr-Session übernehmen – sie wird danach gelöscht
    const extras = [...(t.extras || [])];
    for (const e of add) if (!extras.some((x) => x.id === e.id || (x.sig && x.sig === e.sig))) extras.push({ ...e, label: /^Person \d+$/.test(e.label) ? `Person ${extras.length + 1}` : e.label });
    const notes = w.notes?.trim() ? [t.notes, `(aus „${w.name}“) ${w.notes}`].filter(Boolean).join('\n\n') : t.notes;
    return { extras, notes, spot: t.spot || w.spot || '', tags: [...new Set([...(t.tags || []), ...(w.tags || []).filter((x) => x !== 'Uhr' || isWatchRec(t))])], videos: [...(t.videos || []), ...(w.videos || [])],
      starts: [...new Set([...(t.starts || []), ...(w.starts || [])])].sort((a, b) => a - b) };
  });
  await db.remove(watchId); state.cache.delete(watchId); state.cache.delete(targetId);
  if (state.cur?.rec.id === watchId || state.cur?.rec.id === targetId) { state.cur = null; $('#current-label').textContent = ''; updateTabs(); }
  return `❤️ ${f.device} → „${rec.name}“ zusammengeführt${isWatchRec(rec) ? ' – jetzt eine Crew' : ''}`;
}

// Garmin-/Puls-Datei einer Session zuordnen (zeitgleich) oder als eigene Session anlegen (nur Uhr-GPS)
async function attachFitness(file, targetId) {
  const raw = await file.arrayBuffer();
  const f = await parseFitnessFile(file.name, raw);
  if (!f.hasHr && !f.hasGps) throw new Error('weder Puls noch GPS enthalten');
  let target = targetId ? state.sessions.find((s) => s.id === targetId) : null, best = 0, pickInfo = '', declined = false, own = false;
  if (!target) {
    if (state.sessions.some((s) => sameRecording(s, f))) return `${file.name}: diese Aufzeichnung ist bereits importiert`;
    // zeitgleiche Boote (mit Vakaros oder nur mit Garmin): per GPS-Abstand unterscheiden, sonst fragen
    const cands = state.sessions.filter((s) => s.summary && overlap(f.start, f.end, s.summary.start, s.summary.end) >= 60000);
    if (cands.length) {
      const pk = await pickBoat(f, cands, `${file.name} (${f.device})`);
      if (pk?.own) { own = true; pickInfo = pk.info; } else if (pk) { target = pk.s; best = Infinity; pickInfo = pk.info; } else declined = true;
    }
  }
  let est = null;
  if (declined && !f.hasGps) return `❤️ ${file.name}: keinem Boot zugeordnet – nicht importiert`;
  if (own) {
    await createWatchSession(file.name, raw, f);
    return `⛵ ${file.name}: eigenes Boot nur mit Garmin-Daten angelegt${pickInfo}`;
  }
  if (!declined && (!target || !(targetId || best >= 60000))) {
    // keine Überschneidung: Uhrzeit evtl. in falscher Zeitzone → Sessions bis ±15 h über GPS-Positionen prüfen
    if (f.hasGps) for (const s of state.sessions) {
      if (FITNESS_RE.test(s.fileName) || s.fileType === 'fit' || !s.summary || Math.abs(s.summary.start - f.start) > 15 * 3600000) continue;
      const e = await gpsOffset(await db.get(s.id), f);
      if (e?.sure && (!est || e.dist < est.dist)) { est = e; target = s; best = Infinity; }
    }
  }
  if (target && (targetId || best >= 60000)) {
    const rec = await db.get(target.id); const extras = rec.extras || [];
    if (!est) est = await gpsOffset(rec, f);
    const off = est?.sure ? est.offsetSec : 0;
    // gleiche Aktivität (z. B. .fit und Garmin-ZIP derselben Aufzeichnung) nicht doppelt anhängen
    const sig = fitSig(f);
    if (extras.some((e) => e.sig === sig)) return `${file.name}: diese Aufzeichnung ist bereits an „${rec.name}“`;
    const ex = { id: newId(), sig, fileName: file.name, raw, device: f.device, hasStrap: !!f.hasStrap, offsetSec: off, hfmax: null, start: f.start, end: f.end };
    await db.update(rec.id, (t) => { const n = t.extras || []; return { extras: [...n, { ...ex, label: `Person ${n.length + 1}` }] }; });
    const ov = overlap(f.start + off * 1000, f.end + off * 1000, rec.summary.start, rec.summary.end);
    return `❤️ ${f.device} → „${rec.name}“${f.hasHr ? '' : ' (ohne Puls!)'}${pickInfo}${off ? ` – Uhrzeit wich um ${offText(off)} ab, per GPS automatisch ausgeglichen` : ''}${ov < 60000 ? ' – Zeiten überlappen kaum, Zeitversatz prüfen' : ''}`;
  }
  if (state.sessions.some((s) => sameRecording(s, f))) return `${file.name}: diese Aufzeichnung ist bereits importiert`;
  if (!f.hasGps) throw new Error(`keine zeitgleiche Session (${fmt.date(f.start)} ${fmt.time(f.start).slice(0, 5)}) – an einer Session über „❤️ Puls“ direkt anhängen`);
  await createWatchSession(file.name, raw, f);
  const near = state.sessions.filter((s) => !FITNESS_RE.test(s.fileName) && s.summary).map((s) => ({ s, d: Math.min(Math.abs(s.summary.start - f.end), Math.abs(f.start - s.summary.end)) })).sort((a, b) => a.d - b.d)[0];
  const hint = near && near.d < 24 * 3600000 ? ` Nächste Vakaros-Session „${near.s.name}“ liegt ${near.d < 3600000 ? Math.round(near.d / 60000) + ' min' : (near.d / 3600000).toFixed(1).replace('.', ',') + ' h'} daneben – falls zusammengehörig: Uhr-Session „Bearbeiten“ → „Mit Vakaros-Session verbinden“.` : '';
  return `${file.name}: keine Vakaros-Session zur selben Zeit – als eigene Session aus dem Uhr-GPS angelegt (ohne Krängung).${hint}`;
}

const importSafe = safe((files) => importFiles(files));

const saveCompare = () => localStore('compare', JSON.stringify([...state.compare]));
async function refreshSessions() {
  state.sessions = await db.list();
  // gelöschte Sessions aus der Vergleichs-Auswahl nehmen (sonst verschieben sich die Bootsfarben)
  const gone = [...state.compare].filter((id) => !state.sessions.some((s) => s.id === id));
  if (gone.length) { gone.forEach((id) => state.compare.delete(id)); saveCompare(); }
  renderSessions(); renderComparePick();
}

async function openSession(id, view = 'map') {
  if (!id) return;
  busy(true); await nextFrame();
  try {
    state.cur = await loadSession(id); state.selMan = null; state.cursor = 0;
    localStore('last', id);
    { // nach Verbesserungen der Auswertung: gespeicherte Kurzwerte (Session-Karte) aktualisieren
      const A = state.cur.A, old = state.cur.rec.summary || {}, nu = summaryForStore(A);
      if (old.nTacks !== nu.nTacks || old.nGybes !== nu.nGybes || Math.round(old.twd) !== Math.round(nu.twd) || JSON.stringify(old.issues || []) !== JSON.stringify(nu.issues) || old.kcal !== nu.kcal) {
        state.cur.rec.summary = nu; db.update(id, { summary: nu }).then(() => refreshSessions()).catch((e) => console.warn(e));
      }
    }
    $('#current-label').textContent = `${state.cur.rec.name} · ${fmt.date(state.cur.A.summary.start)}`;
    updateTabs(); renderSessions(); updateRaceSel();
    setView((state.simple || state.newLook) && view === 'map' ? 'home' : view, true);
  } catch (e) { console.error(e); toast('Fehler: ' + errText(e), 6000); }
  busy(false);
}

const setSettings = safe((patch) => applySettings(patch));
async function applySettings(patch) {
  const c = state.cur; if (!c) return;
  const settings = { ...(c.rec.settings || {}), ...patch };
  busy(true, 'Neu analysieren …'); await nextFrame();
  const A = analyze(c.track, settings);
  c.rec.settings = settings; c.A = A; runBio(c);
  if (c.full) { const F = { sources: c.sources, A: analyze(c.full.track, settings) }; runBio(F); c.full.A = F.A; } // Rennen gewählt: ganzer Tag für die Session-Karte
  try { await db.update(c.rec.id, { settings, summary: summaryForStore(c.full ? c.full.A : A) }); }
  catch (e) { console.error(e); toast('Einstellung gilt nur bis zum Schließen der App: ' + errText(e), 8000); }
  if (state.cur !== c) return busy(false);
  state.cache.clear(); state.selMan = null;
  refreshSessions(); // Session-Karte (Wenden/Halsen, Wind) aktualisieren
  busy(false);
  renderAnalysis(false);
  if (state.view === 'maneuvers') renderManeuvers();
  if (state.view === 'polar') renderPolar();
  if (state.view === 'fitness') renderFitness();
}

// ---------------- Ansichten ----------------
function updateTabs() { $$('.tabs button[data-needs="session"]').forEach((b) => (b.disabled = !state.cur)); }
function setView(v, fresh = false) {
  if (!state.cur && ['map', 'maneuvers', 'polar', 'fitness', 'video', 'start', 'cut'].includes(v)) v = state.simple ? 'home' : 'sessions';
  if (v === 'home' && !state.simple && !(state.newLook && state.cur)) v = state.cur ? 'map' : 'sessions';
  if (v !== 'video') pauseVideo();
  if (v !== 'compare') subMapsPause();
  if (v !== 'start') startCleanup();
  if (v !== 'cut') cutCleanup();
  if (v === 'cut' && state.cur?.full) selectRace(null, false); // Schneiden immer am ganzen Tag
  state.view = v; document.body.dataset.view = v;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  stopPlay();
  if (v === 'map') renderAnalysis(fresh);
  if (v === 'maneuvers') renderManeuvers();
  if (v === 'polar') renderPolar();
  if (v === 'compare') renderCompare();
  if (v === 'fitness') renderFitness();
  if (v === 'video') renderVideo();
  if (v === 'home') renderHome();
  if (v === 'start') renderStart();
  if (v === 'cut') renderCut();
}
// Modus umschalten (Einfach ↔ Experte)
function applyMode() {
  document.body.classList.toggle('simple', state.simple);
  $$('#mode-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.mode === 'simple') === state.simple));
}
function setMode(simple) {
  if (simple === state.simple) return;
  state.simple = simple; localStore('mode', simple ? 'simple' : 'expert'); applyMode();
  charts.destroy(tl); tl = null; // Zeitleiste mit/ohne Zusatzlinien neu aufbauen
  if (state.cur) state.cur.secsA = null; // Polar: Abschnitte neu (einfach = ohne Schläge)
  setView(simple ? 'home' : state.view === 'home' ? (state.cur ? 'map' : 'sessions') : state.view);
}

// ---------- Übersicht mit Kacheln (einfacher Modus) ----------
const MAX_BOATS = 8;
const ICO = {
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  man: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M17 2v4h-4"/>',
  polar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v18"/>',
  cmp: '<path d="M4 18h16M7 18V9M12 18V5M17 18v-6"/>',
  fit: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
  sessions: '<path d="M3 7h6l2 2h10v10H3z"/><path d="M12 12v5M9.5 14.5h5"/>',
  start: '<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01"/>',
};
function tile({ go, ico, color, title, q, val = '', unit = '', add = '', sub = '', cls = '' }) {
  return `<button class="tile ${cls}" data-go="${go}" style="--ic:${color}"><span class="t-ico"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[ico]}</svg></span>
    <span class="t-title">${title}</span><span class="t-q">${q}</span><span class="t-grow"></span>
    ${val !== '' ? `<span class="t-val">${val} <small>${unit}</small></span>` : ''}${add ? `<span class="t-add">＋ ${add}</span>` : ''}${sub ? `<span class="t-sub">${sub}</span>` : ''}</button>`;
}
// zeitgleiche Sessions (andere Boote) zur aktuellen
function overlapping(c) {
  const a = c.A.summary.start, b = c.A.summary.end;
  return state.sessions.filter((s) => s.id === c.rec.id || overlap(s.summary?.start ?? s.start, s.summary?.end ?? s.start, a, b) >= 5 * 60 * 1000).map((s) => s.id);
}
function renderHome() {
  if (state.newLook && state.cur) return renderHomeNew();
  const el = $('#home-body'), c = state.cur, nS = state.sessions.length;
  const sessT = tile({ go: 'sessions', ico: 'sessions', color: '#cbd5e1', cls: 'quiet', title: 'Sessions &amp; Import', q: 'Neue Daten laden, Archiv, Backup', val: nS, unit: nS === 1 ? 'Session gespeichert' : 'Sessions gespeichert' });
  const helpT = tile({ go: 'help', ico: 'help', color: '#93c5fd', cls: 'quiet', title: 'Anleitung', q: 'Was bedeuten VMG, TWA, Polar? Erste Schritte', add: '', sub: 'Los geht’s →' });
  if (!c) {
    el.innerHTML = `<div class="home-head"><div class="grow"><div class="eyebrow">Willkommen</div><h1>Vakaros Analyse</h1>
      <div class="meta">Wertet die Daten deines Vakaros Atlas aus: Speed, Wenden, Polar, Bootsvergleich.</div></div></div>
      <div class="home-start"><div style="flex:1;min-width:240px"><b>${nS ? 'Session öffnen oder neue Datei laden' : 'Erste Session importieren'}</b>
        <p>${nS ? 'Unter „Sessions &amp; Import“ eine gespeicherte Session antippen.' : 'Datei aus der Vakaros-Connect-App als .vkx oder .csv exportieren (z. B. in iCloud Drive) und hier laden.'}</p></div>
        <button class="btn primary" data-go="import">＋ Dateien importieren</button></div>
      <div class="tiles">${sessT}${helpT}</div>`;
    return;
  }
  const A = c.A, S = A.summary, tu = A.polar.targetUp, bio = A.bio, vids = (c.rec.videos || []).length, ov = overlapping(c).length;
  el.innerHTML = `<div class="home-head"><div class="grow"><div class="eyebrow">Deine Session</div><h1>${esc(c.rec.name)} · ${fmt.date(S.start)}</h1>
      <div class="meta">${fmt.dur(S.duration)} · ${n1(S.distance / 1852, 2)} sm gesegelt · Wind aus ${n1(S.twd, 0)}°</div>
      ${(S.issues || []).map((x) => `<div class="quality-line">⚠️ <b>${esc(x.short)}:</b> ${esc(x.text)}</div>`).join('')}</div>
      <button class="btn" data-go="sessions">Session wechseln</button></div>
    <div class="tiles">
      ${tile({ go: 'map', ico: 'map', color: '#60a5fa', title: 'Karte', q: 'Wo war ich schnell, wo langsam?', val: n1(S.avgSpeed), unit: 'kn Ø', sub: `max. ${n1(S.maxSpeed)} kn` })}
      ${tile({ go: 'maneuvers', ico: 'man', color: '#f5b301', title: 'Manöver', q: 'Wie gut waren meine Wenden und Halsen?', val: S.nTacks, unit: `Wenden · ${S.nGybes} Halsen`, sub: S.nTacks ? `Verlust je Wende ${n1(S.tackLoss)} m (Median)` : 'keine Wenden erkannt' })}
      ${tile({ go: 'polar', ico: 'polar', color: '#c084fc', title: 'Polar &amp; Krängung', q: 'Wie schnell bei welchem Windwinkel – und wie flach?', ...(tu ? { val: n1(tu.twa, 0) + '°', unit: 'bester Am-Wind-Kurs', sub: `Ziel-VMG ${n1(tu.vmg, 1)} kn` } : { val: n1(S.vmgUp, 1), unit: 'kn VMG am Wind' }) })}
      ${tile(ov > 1 ? { go: 'compare-ov', ico: 'cmp', color: '#2dd4bf', title: 'Vergleich', q: 'Wer war schneller – Boot gegen Boot?', val: ov, unit: 'Boote zeitgleich', sub: 'Speedtests ab 20 s' }
        : { go: 'compare', ico: 'cmp', color: '#2dd4bf', cls: 'add', title: 'Vergleich', q: 'Wer war schneller – Boot gegen Boot?', add: 'Weitere Boote laden', sub: 'Vakaros-Dateien der anderen Boote importieren' })}
      ${tile(bio.length ? { go: 'fitness', ico: 'fit', color: '#fb7185', title: 'Belastung', q: 'Wie hoch war der Puls – je Kurs und Manöver?', val: n1(bio[0].avg, 0), unit: 'bpm Ø', sub: (bio.length > 1 ? `${bio.length} Personen` : esc(bio[0].label)) + (bio[0].kcal ? ` · 🔥 ${Math.round(bio[0].kcal)} kcal` : '') }
        : { go: 'fitness', ico: 'fit', color: '#fb7185', cls: 'add', title: 'Belastung', q: 'Wie hoch war der Puls – je Kurs und Manöver?', add: 'Uhr-Daten hinzufügen', sub: 'Garmin, Apple Watch (.fit / .gpx)' })}
      ${(() => { const n = findStarts(c.track, c.rec.starts || []).length; return n ? tile({ go: 'start', ico: 'start', color: '#f97316', title: 'Start', q: 'Wie gut war ich beim Startschuss?', val: n, unit: n === 1 ? 'Start' : 'Starts', sub: 'Speed, Beschleunigung, Position' }) : tile({ go: 'start', ico: 'start', color: '#f97316', cls: 'add', title: 'Start', q: 'Wie gut war ich beim Startschuss?', add: 'Start setzen', sub: 'keine Startuhr in der Datei – Zeit von Hand wählen' }); })()}
      ${tile(vids ? { go: 'video', ico: 'video', color: '#facc15', title: 'Video', q: 'Video mit Track und Werten synchron ansehen', val: vids, unit: vids === 1 ? 'Video' : 'Videos' }
        : { go: 'video', ico: 'video', color: '#facc15', cls: 'add', title: 'Video', q: 'Video mit Track und Werten synchron ansehen', add: 'Video verknüpfen', sub: 'GoPro, iPhone, Insta360' })}
      ${sessT}${helpT}
    </div>`;
}
function homeGo(go) {
  if (go === 'import') return $('#file-input').click();
  if (go === 'compare-ov' && state.cur) { // zeitgleiche Boote automatisch anhaken
    const ids = overlapping(state.cur), cur = state.cur.rec.id;
    if (!state.compare.has(cur) || ![...state.compare].some((id) => id !== cur && ids.includes(id))) {
      state.compare = new Set([cur, ...ids.filter((id) => id !== cur)]); saveCompare(); renderSessions(); renderComparePick();
    }
    go = 'compare';
  }
  setView(go);
}

// ---------- Neue Ansicht (abschaltbar über „✨ Neu“) ----------
// Übersicht mit Erkenntnissen, Rennen-Auswahl für alle Reiter, Manöver-Ampel. Rechnungen in insights.js.
function applyNewLook() {
  document.body.classList.toggle('newlook', state.newLook);
  const b = $('#newlook-btn'); if (b) { b.classList.toggle('active', state.newLook); b.setAttribute('aria-pressed', state.newLook); }
  updateRaceSel();
}
function setNewLook(on) {
  state.newLook = on; localStore('newlook', on ? '1' : '0');
  if (!on && state.cur?.full) selectRace(null, false); // ganzer Tag wie bisher
  applyNewLook();
  toast(on ? 'Neue Ansicht an – Übersicht mit Erkenntnissen, Rennen-Auswahl, Manöver-Ampel' : 'Neue Ansicht aus – alles wie bisher', 3500);
  if (state.view === 'home' && !on && !state.simple) setView(state.cur ? 'map' : 'sessions');
  else setView(on && state.cur && ['map', 'home'].includes(state.view) ? 'home' : state.view);
}
// Rennen der aktuellen Session (immer aus dem ganzen Tag)
function racesOf(c) { return c ? raceWindows(c.full?.track || c.track, c.rec.starts || []) : []; }
const raceName = (r) => `Rennen ${r.k + 1}`;
function updateRaceSel() {
  const sel = $('#race-sel'); if (!sel) return;
  const c = state.cur, races = state.newLook ? racesOf(c) : [];
  sel.hidden = !races.length;
  if (!races.length) return;
  sel.innerHTML = `<option value="">Ganzer Tag</option>` + races.map((r) => `<option value="${r.k}" ${c.race === r.k ? 'selected' : ''}>${raceName(r)} · ${fmt.time(r.gun ?? r.a).slice(0, 5)}</option>`).join('');
}
// Rennen wählen: alle Reiter zeigen nur diesen Zeitraum (wie eine geschnittene Session, ohne etwas zu speichern)
function selectRace(k, rerender = true) {
  const c = state.cur; if (!c) return;
  if (!c.full) c.full = { track: c.track, A: c.A };
  const r = k == null ? null : racesOf(c).find((x) => x.k === k);
  if (!r) { c.track = c.full.track; c.A = c.full.A; c.race = null; c.full = null; }
  else { c.track = cropTrack(c.full.track, r.a, r.b); c.A = analyze(c.track, c.rec.settings || {}); runBio(c); c.race = k; }
  c.secsA = null; state.selMan = null; state.cursor = 0;
  charts.destroy(tl); tl = null;
  $('#current-label').textContent = `${c.rec.name} · ${fmt.date(c.A.summary.start)}${r ? ' · ' + raceName(r) : ''}`;
  updateRaceSel();
  if (rerender) setView(state.view, true);
}
function videoAtTime(T) { return (state.cur?.rec.videos || []).find((x) => x.duration && T >= vTime(x, 0) - 30000 && T <= vTime(x, x.duration)); }
const NL_ICO = { start: 'start', man: 'man', polar: 'polar', fit: 'fit' };
const NL_COL = { good: '#4ade80', warn: '#fb923c', info: '#60a5fa' };
function renderHomeNew() {
  const el = $('#home-body'), c = state.cur, A = c.A, S = A.summary, races = racesOf(c);
  const r = races.find((x) => x.k === c.race);
  const list = insights({ A, track: c.track, manual: c.rec.starts || [], F: r ? c.full.A : null, raceName: r ? raceName(r) : '' });
  homeLinks = [];
  const link = (l) => {
    if (l.video != null && !videoAtTime(l.video)) return '';
    homeLinks.push(l); return `<button class="nl-link" data-nl="${homeLinks.length - 1}">${esc(l.label)} →</button>`;
  };
  const svg = (k) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[NL_ICO[k] || k]}</svg>`;
  const kpi = (label, val, unit, col) => `<div class="nl-kpi"><div class="k-label">${label}</div><div class="k-val" style="color:${col}">${val} <small>${unit}</small></div></div>`;
  const b0 = A.bio[0], vids = (c.rec.videos || []).length, ov = overlapping(c).length;
  const nav = [['map', 'Karte'], ['maneuvers', 'Manöver'], ['start', 'Start'], ['polar', 'Polar'], ['fitness', 'Puls'], ['video', 'Video' + (vids ? ` (${vids})` : '')], [ov > 1 ? 'compare-ov' : 'compare', 'Vergleich' + (ov > 1 ? ` (${ov})` : '')]];
  el.innerHTML = `<div class="home-head"><div class="grow"><div class="eyebrow">Deine Session</div><h1>${esc(c.rec.name)} · ${fmt.date(S.start)}</h1>
      <div class="meta">${fmt.dur(S.duration)} · ${n1(S.distance / 1852, 2)} sm · Wind aus ${n1(S.twd, 0)}°</div></div>
      <button class="btn" data-go="sessions">Session wechseln</button></div>
    ${races.length ? `<div class="nl-races" role="group" aria-label="Rennen"><span class="nl-eyebrow">Zeigen</span>
      <button class="nl-chip ${c.race == null ? 'active' : ''}" data-race="">Ganzer Tag · ${fmt.dur((c.full?.A || A).summary.duration)}</button>
      ${races.map((x) => `<button class="nl-chip ${c.race === x.k ? 'active' : ''}" data-race="${x.k}">${raceName(x)} · ${fmt.time(x.gun ?? x.a).slice(0, 5)} · ${Math.round((x.b - x.a) / 60000)} min</button>`).join('')}
      <span class="nl-note">gilt für alle Reiter</span></div>` : ''}
    <div class="nl-grid">
      <section><h2 class="nl-h">Das Wichtigste${r ? ' aus ' + raceName(r) : ''}</h2>
        ${list.map((x) => `<article class="nl-card ${x.tone}"><span class="nl-ico" style="--ic:${NL_COL[x.tone]}">${svg(x.ico)}</span><div>
          <div class="nl-title">${esc(x.title)}</div><div class="nl-text">${esc(x.text)}</div>
          <div class="nl-links">${x.links.map(link).join('')}</div></div></article>`).join('') || '<p class="muted">Noch keine Erkenntnisse – zu wenig Daten in diesem Abschnitt.</p>'}
        ${(S.issues || []).map((x) => `<div class="quality-line">⚠️ <b>${esc(x.short)}:</b> ${esc(x.text)}</div>`).join('')}
      </section>
      <section class="nl-kpis">
        ${kpi('Ø Speed', n1(S.avgSpeed), 'kn', 'var(--speed)')}${kpi('max. Speed', n1(S.maxSpeed), 'kn', 'var(--speed)')}
        ${kpi('VMG am Wind', n1(S.vmgUp, 2), 'kn', 'var(--vmg)')}${kpi('VMG Vorwind', n1(S.vmgDown, 2), 'kn', 'var(--vmg)')}
        ${kpi('Manöver', S.nTacks, `Wenden · ${S.nGybes} Halsen`, 'var(--tack)')}
        ${b0 ? kpi('Puls / Energie', n1(b0.avg, 0), 'bpm Ø' + (b0.kcal ? ` · ${Math.round(b0.kcal)} kcal` : ''), '#fb7185') : kpi('Strecke', n1(S.distance / 1852, 2), 'sm', 'var(--fg)')}
      </section>
    </div>
    <nav class="nl-nav" aria-label="Bereiche">${nav.map(([g, l]) => `<button class="btn" data-go="${g}">${l}</button>`).join('')}<button class="btn" data-go="help">Anleitung</button></nav>`;
}
let homeLinks = [];
function homeLink(l) {
  const c = state.cur; if (!c) return;
  if (l.go === 'maneuvers') { state.manFilter = 'tack'; state.ampSort = 'worst'; }
  if (l.go) return setView(l.go);
  if (l.play) return replayManeuver(l.play);
  if (l.video != null) { const v = videoAtTime(l.video); if (!v) return; if (vmc.open) closeVideoCompare(false); state.videoId = v.id; vPending = Math.max(vTime(v, 0), l.video - 30000); setView('video'); }
}
// Manöver-Ampel über der Manöver-Tabelle
function renderAmpel(list) {
  const A = state.cur.A, el = $('#man-ampel');
  const typ = (t) => A.maneuvers.filter((m) => m.type === t && !m.rounding && Number.isFinite(m.metersLost));
  const bar = (t, name, col) => { const L = typ(t); if (!L.length) return ''; const a = ampelCounts(L);
    return `<div class="nl-amp"><div class="k-label">${L.length} ${name} · Ø Verlust</div><div class="k-val" style="color:${col}">${n1(a.median)} <small>m</small></div>
      <div class="amp-bar" role="img" aria-label="${a.good} gut, ${a.mid} mittel, ${a.bad} schwach"><i class="good" style="flex:${a.good}"></i><i class="mid" style="flex:${a.mid}"></i><i class="bad" style="flex:${a.bad}"></i></div>
      <div class="amp-leg"><span>${a.good} gut</span><span>${a.mid} mittel</span><span>${a.bad} schwach</span></div></div>`; };
  const ok = list.filter((m) => Number.isFinite(m.metersLost)), lim = ampelLimits(ok), lev = biggestLever(ok);
  const sort = state.ampSort || 'worst';
  const rows = sort === 'time' ? [...ok].sort((a, b) => a.t - b.t) : [...ok].sort((a, b) => (sort === 'best' ? 1 : -1) * (a.metersLost - b.metersLost));
  const best = [...ok].sort((a, b) => a.metersLost - b.metersLost)[0];
  const show = rows.slice(0, 6);
  const row = (m, vorbild) => { const cl = ampelClass(m.metersLost, lim), k = A.maneuvers.indexOf(m);
    const note = manNotes(m, ok, cl === 'good')[0] || (cl === 'good' ? 'sauber gefahren' : 'im Rahmen deines Durchschnitts');
    return `<div class="amp-row ${vorbild ? 'vorbild' : ''}"><span class="amp-dot ${cl}" role="img" aria-label="${{ good: 'gut', mid: 'mittel', bad: 'schwach' }[cl] || ''}"></span>
      <b>${vorbild ? 'Vorbild: ' : ''}${m.label}</b><span class="muted">${fmt.time(m.t)}</span><span class="amp-note">${esc(note)}</span>
      <span class="loss ${cl}">${n1(m.metersLost)} m</span><span class="muted">${n1(m.vIn)}→${n1(m.vMin)} kn</span>
      <span class="amp-act"><button class="btn sm" data-tf="play" data-k="${k}">▶ Abspielen</button><button class="btn sm" data-tf="map" data-k="${k}">Karte</button>${videoCovering(m.t) ? `<button class="btn sm" data-tf="video" data-k="${k}">🎬</button>` : ''}</span></div>`; };
  el.innerHTML = `<div class="nl-amps">${bar('tack', 'Wenden', 'var(--tack)')}${bar('gybe', 'Halsen', 'var(--gybe)')}
      ${lev ? `<div class="nl-amp lever"><div class="k-label">Größter Hebel (${state.manFilter === 'gybe' ? 'Halsen' : state.manFilter === 'all' ? 'alle' : 'Wenden'})</div><div class="nl-title">${esc(lev.title)}</div><div class="nl-text">${esc(lev.text)}</div></div>` : ''}</div>
    ${ok.length ? `<div class="seg amp-sort" role="group" aria-label="Sortierung">${[['worst', 'Schwächste zuerst'], ['best', 'Beste zuerst'], ['time', 'Zeitlich']].map(([k, l]) => `<button data-amp="${k}" class="${sort === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    <div class="amp-list">${show.map((m) => row(m, false)).join('')}${sort === 'worst' && best && !show.includes(best) ? row(best, true) : ''}</div>
    <p class="muted small">${ok.length > show.length ? `+ ${ok.length - show.length} weitere in der Tabelle unten · ` : ''}Ampel: grün bis Ø-Verlust (${n1(lim.good)} m), gelb bis doppelt so viel, rot darüber.</p>` : ''}`;
}
function bindNewLook() {
  $('#newlook-btn').onclick = () => setNewLook(!state.newLook);
  $('#race-sel').onchange = (e) => selectRace(e.target.value === '' ? null : +e.target.value);
  $('#home-body').addEventListener('click', (e) => {
    const rc = e.target.closest('[data-race]'); if (rc) return selectRace(rc.dataset.race === '' ? null : +rc.dataset.race);
    const l = e.target.closest('[data-nl]'); if (l) homeLink(homeLinks[+l.dataset.nl]);
  });
  $('#man-ampel').onclick = (e) => {
    const s = e.target.closest('[data-amp]'); if (s) { state.ampSort = s.dataset.amp; return renderManeuvers(); }
    const b = e.target.closest('button[data-tf]'); if (!b) return;
    const m = state.cur.A.maneuvers[+b.dataset.k]; if (!m) return;
    if (b.dataset.tf === 'map') { setView('map'); selectManeuver(m); } else if (b.dataset.tf === 'play') replayManeuver(m); else playManeuverVideo(m);
  };
}

// ---------- Start ----------
let startCharts = [], startMaps = [];
function startCleanup() { startCharts.forEach(charts.destroy); startCharts = []; startMaps.forEach((m) => m.map.remove()); startMaps = []; startPickClose(); }
// ---------- Start von Hand: Uhrzeit (mit Sekunden) eintippen oder auf Zeitleiste / Track wählen ----------
const sp = { t: null, tl: null, map: null };
function startPickClose() {
  if (sp.tl) { charts.destroy(sp.tl); sp.tl = null; } if (sp.map) { sp.map.map.remove(); sp.map = null; }
  const el = $('#start-pick'); if (el) el.hidden = true;
}
function startPickOpen() {
  const c = state.cur; if (!c) return;
  const A = c.A, box = $('#start-pick');
  if (!box.hidden) return startPickClose();
  box.hidden = false;
  sp.map = new MapView($('#start-pick-map'), { onPick: ({ index, A: B }) => { if (B === A) startPickSet(A.track.t[index], 'map'); } });
  sp.map.show([{ A, colorKey: 'speed', widthKey: 'none', baseWidth: 3 }], { maneuvers: A.maneuvers });
  setTimeout(() => { sp.map?.map.invalidateSize(); sp.map?.fitRange(A, 0, A.P.n - 1); }, 80);
  sp.tl = charts.timeline($('#start-pick-tl'), A, { simple: true, showTwd: false, onTap: (x) => startPickSet(x * 1000, 'tl'),
    onCursor: (i) => sp.map?.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color: '#ffffff' }]) });
  startPickSet(sp.t && sp.t >= A.summary.start && sp.t <= A.summary.end ? sp.t : A.track.t[Math.floor(A.P.n / 3)], 'open');
  box.scrollIntoView({ block: 'nearest' });
}
function startPickSet(t, from) {
  const c = state.cur; if (!c || !Number.isFinite(t)) return;
  const A = c.A; t = Math.max(A.summary.start, Math.min(A.summary.end, Math.round(t / 1000) * 1000)); sp.t = t;
  const i = idxAt(A, t);
  if (from !== 'input') $('#start-time').value = fmt.time(t);
  sp.map?.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color: '#f97316' }]);
  if (from !== 'map' && from !== 'open') sp.map?.panTo?.(A.track.lat[i], A.track.lon[i]);
  if (sp.tl && from !== 'tl') sp.tl.setCursor({ left: sp.tl.valToPos(t / 1000, 'x'), top: 10 });
  const twa = A.twa[i];
  $('#start-pick-info').innerHTML = `Gewählt: <b>${fmt.time(t)}</b> · ${n1(A.P.sog[i])} kn · TWA ${n1(Math.abs(twa), 0)}° ${twa < 0 ? 'Stb' : 'Bb'} · antippen auf Zeitleiste / Track ändert die Zeit, −1 s / +1 s stellt sekundengenau ein`;
}
function bindStartPick() {
  $('#start-pick-btn').onclick = safe(startPickOpen);
  $('#start-pick-close').onclick = startPickClose;
  $('#start-pick').querySelectorAll('[data-sp]').forEach((b) => (b.onclick = () => { const c = state.cur; if (!c) return; startPickSet((sp.t ?? c.A.summary.start) + +b.dataset.sp * 1000, 'btn'); }));
  const inp = $('#start-time');
  inp.oninput = () => { const c = state.cur; if (!c) return; const t = parseClock(inp.value, c.A.summary.start); if (t != null && /\d{1,2}\D\d{2}\D\d{2}|^\d{6}$/.test(inp.value.trim())) startPickSet(t, 'input'); };
  inp.onkeydown = (e) => { if (e.key === 'Enter') $('#start-add-btn').click(); };
}
const sgn = (v, d = 0, u = ' m') => (Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : '±'}${n1(Math.abs(v), d)}${u}` : '–');
async function renderStart() {
  const c = state.cur; if (!c) return;
  startCleanup();
  const body = $('#start-body'), starts = findStarts(c.track, c.rec.starts || []);
  $('#start-sub').textContent = `${c.rec.name} · ${starts.length} Start${starts.length === 1 ? '' : 's'}`;
  if (!starts.length) {
    body.innerHTML = `<div class="empty">In dieser Aufzeichnung ist kein Startschuss der Atlas-Startuhr gespeichert${c.rec.fileType === 'csv' ? ' (CSV-Dateien enthalten die Startuhr nicht – dafür die .vkx-Datei laden)' : ''}.<br>Oben „＋ Start setzen“ tippen: Uhrzeit mit Sekunden eintragen oder den Moment auf Zeitleiste / Track antippen.</div>`;
    return;
  }
  // zeitgleiche Boote laden (für die Position beim Start)
  const ids = overlapping(c).filter((id) => id !== c.rec.id), others = [];
  for (const id of ids.slice(0, MAX_BOATS - 1)) { try { const o = await cachedSession(id); others.push(o); } catch (e) { console.warn(e); } }
  if (state.view !== 'start' || state.cur !== c) return;
  const own = boatName(c.rec);
  body.innerHTML = starts.map((s, k) => {
    const st = startStats(c.A, s.t); if (!st) return '';
    const fleet = others.length ? startFleet(c, others, s.t) : [];
    const vid = (c.rec.videos || []).find((v) => v.duration && s.t >= vTime(v, 0) - 30000 && s.t <= vTime(v, v.duration));
    const dur = (s.end - s.t) / 1000;
    const kpi = (label, val, sub = '', cls = '') => `<div class="kpi ${cls}"><div class="k-label">${label}</div><div class="k-val">${val}</div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
    const good = (ok) => (ok == null ? '' : ok ? 'good' : 'bad');
    return `<div class="card start-card" data-k="${k}">
      <div class="start-head"><h3>🏁 Start ${k + 1} · ${fmt.time(s.t)}</h3>
        <span class="muted small">${s.src === 'atlas' ? 'Atlas-Startuhr' : 'von Hand gesetzt'} · danach ${fmt.dur(dur)}${s.endSrc === 'uhr' ? ' bis die Uhr neu gestellt wurde' : s.endSrc === 'start' ? ' bis zum nächsten Start' : ' bis Aufzeichnungsende'}</span>
        <span class="grow"></span>
        ${vid ? `<button class="btn sm" data-svid="${k}">🎬 Start im Video</button>` : ''}
        ${s.src === 'manuell' ? `<button class="btn sm danger" data-sdel="${k}" title="Von Hand gesetzten Start löschen">🗑</button>` : ''}</div>
      <div class="kpis start-kpis">
        ${kpi('Speed beim Schuss', `${n1(st.sog)} <small>kn</small>`, Number.isFinite(st.pctTarget) ? `${n1(st.pctTarget, 0)} % vom Ziel-Speed am Wind (${n1(st.target)} kn)` : '', good(Number.isFinite(st.pctTarget) ? st.pctTarget >= 85 : null))}
        ${kpi('Beschleunigt?', sgn(st.accel, 1, ' kn'), `in den letzten 10 s vor dem Schuss · langsamster Moment in den letzten 30 s: ${n1(st.minPre)} kn`, good(st.accel > 0.3 ? true : st.accel < -0.3 ? false : null))}
        ${kpi('90 % Ziel-Speed', Number.isFinite(st.t90) ? (st.t90 === 0 ? 'beim Schuss' : `nach ${n1(st.t90, 0)} s`) : 'nicht erreicht', 'erst dann ist das Boot wirklich auf Speed', good(Number.isFinite(st.t90) ? st.t90 <= 10 : false))}
        ${kpi('Höhe gutgemacht', sgn(st.gain60), `nach 1 min Richtung Wind · nach 30 s ${sgn(st.gain30)} · nach 3 min ${sgn(st.gain180)}`)}
        ${kpi('Ø VMG 1. Minute', `${n1(st.vmg60, 2)} <small>kn</small>`, `beim Schuss ${n1(st.vmg, 2)} kn · TWA ${n1(Math.abs(st.twa), 0)}° ${st.side}`)}
        ${kpi('Erste Wende', Number.isFinite(st.firstTack) ? `nach ${fmt.dur(st.firstTack)}` : '–', `Krängung beim Schuss ${n1(st.heel, 0)}° · Manöver in den 2 min davor: ${st.mansPre}`)}
      </div>
      ${(() => { const b = c.A.bio[0]; if (!b?.kcalIn) return ''; const kc = b.kcalIn(s.t, s.end), sw = b.sweatIn(s.t, s.end); return `<p class="muted small" style="margin:8px 0 0">❤️ ${esc(b.label)} in dieser Wettfahrt: 🔥 ${Math.round(kc)} kcal${sw ? ` · 💧 ${n1(sw / 1000, 2)} l` : ''} (laut Uhr, anteilig)</p>`; })()}
      <div class="start-grid"><div><div class="start-chart" id="start-ch-${k}"></div><p class="muted small">Speed (blau) und VMG (lila) von 60 s vor bis 3 min nach dem Schuss · Finger/Maus = Boot auf der Karte</p></div>
        <div class="start-map map" id="start-map-${k}"></div></div>
      ${fleet.length > 1 ? `<h3 style="margin-top:12px">Boote beim Start <span class="muted small" style="text-transform:none;letter-spacing:0">bezogen auf ${esc(own)} · Luv + = weiter in Luv (beim Schuss: näher an / über der Linie) · quer + = rechts mit Blick in den Wind</span></h3>
        <div class="table-card"><table class="data compact"><thead><tr><th>Boot</th><th>Speed beim Schuss</th><th>Luv beim Schuss</th><th>quer</th><th>Luv nach 1 min</th><th>Luv nach 3 min</th></tr></thead><tbody>
        ${fleet.map((r, j) => `<tr class="${j ? '' : 'sel'}"><td><i class="vm-dot" style="background:${BOAT_COLORS[j % BOAT_COLORS.length]}"></i> ${esc(boatName(r.b.rec))}</td><td>${n1(r.p0.sog)} kn</td><td>${j ? sgn(r.up0) : 'Bezug'}</td><td>${j ? sgn(r.cross0) : ''}</td><td>${j ? sgn(r.up60) : ''}</td><td>${j ? sgn(r.up180) : ''}</td></tr>`).join('')}
        </tbody></table></div>` : ''}
    </div>`;
  }).join('');
  // Diagramme + Karten
  starts.forEach((s, k) => {
    const st = startStats(c.A, s.t), el = $('#start-ch-' + k); if (!st || !el) return;
    const fleet = others.length ? startFleet(c, others, s.t) : [];
    const map = new MapView($('#start-map-' + k)); startMaps.push(map);
    const P = c.A.P, i0 = idxAt(c.A, s.t - 60000), i1 = idxAt(c.A, s.t + 180000);
    const tracks = [{ A: c.A, colorKey: 'speed', widthKey: 'none', baseWidth: 4, i0, i1 },
      ...fleet.slice(1).map((r, j) => ({ A: r.b.A, colorKey: 'none', widthKey: 'none', fixedColor: BOAT_COLORS[(j + 1) % BOAT_COLORS.length], baseWidth: 3, i0: idxAt(r.b.A, s.t - 60000), i1: idxAt(r.b.A, s.t + 180000) }))];
    map.show(tracks, { maneuvers: c.A.maneuvers.filter((m) => m.t >= s.t - 60000 && m.t <= s.t + 180000) });
    const boatsAt = (T) => [{ A: c.A, color: '#ffffff' }, ...fleet.slice(1).map((r, j) => ({ A: r.b.A, color: BOAT_COLORS[(j + 1) % BOAT_COLORS.length] }))]
      .map(({ A, color }) => { const t = A.track.t; if (T < t[0] || T > t[t.length - 1]) return null; const i = idxAt(A, T); return { lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color }; }).filter(Boolean);
    map.setCursor(boatsAt(s.t));
    setTimeout(() => { map.map.invalidateSize(); map.fitRange(c.A, i0, i1); }, 80);
    const u = charts.startChart(el, st.curves, (x) => map.setCursor(boatsAt(s.t + (x == null ? 0 : x) * 1000)));
    startCharts.push(u);
  });
  body.onclick = safe(async (e) => {
    const vb = e.target.closest('[data-svid]'), db_ = e.target.closest('[data-sdel]');
    if (vb) { const s = starts[+vb.dataset.svid]; const v = (c.rec.videos || []).find((x) => x.duration && s.t >= vTime(x, 0) - 30000 && s.t <= vTime(x, x.duration)); if (!v) return;
      if (vmc.open) closeVideoCompare(false); state.videoId = v.id; vPending = Math.max(vTime(v, 0), s.t - 30000); setView('video'); return; }
    if (db_) { const s = starts[+db_.dataset.sdel]; if (!confirm(`Von Hand gesetzten Start ${fmt.time(s.t)} löschen?`)) return;
      const rec = await db.update(c.rec.id, (r) => ({ starts: (r.starts || []).filter((t) => Math.abs(t - s.t) > 1000) })); c.rec.starts = rec.starts; state.cache.delete(c.rec.id); renderStart(); }
  });
}
async function addManualStart() {
  const c = state.cur, v = $('#start-time').value; if (!c) return;
  const t = parseClock(v, c.A.summary.start);
  if (t == null) return toast('Bitte die Uhrzeit des Startschusses mit Sekunden eintragen, z. B. 12:15:11');
  if (t < c.A.summary.start || t > c.A.summary.end) return toast(`${v} liegt nicht in dieser Session (${fmt.time(c.A.summary.start).slice(0, 5)}–${fmt.time(c.A.summary.end).slice(0, 5)})`);
  const rec = await db.update(c.rec.id, (r) => ({ starts: [...(r.starts || []), t].sort((a, b) => a - b) }));
  c.rec.starts = rec.starts; state.cache.delete(c.rec.id); toast(`Start ${fmt.time(t)} gesetzt`); startPickClose(); renderStart();
}

// ---------- Schneiden: eine Session (und zeitgleiche Boote / Personen) in mehrere aufteilen ----------
const cut = { forId: null, segs: [], act: 0, t: null, sel: null, tl: null, map: null, boats: [], skip: new Set() };
const SEG_COLORS = ['#f97316', '#22c55e', '#a855f7', '#eab308', '#06b6d4', '#ef4444', '#84cc16', '#ec4899'];
const segCol = (k) => SEG_COLORS[k % SEG_COLORS.length];
function cutCleanup() { if (cut.tl) { charts.destroy(cut.tl); cut.tl = null; } if (cut.map) { cut.map.map.remove(); cut.map = null; } }
const cutBoats = () => [state.cur, ...cut.boats.filter((x) => !cut.skip.has(x.rec.id))];
async function renderCut() {
  const c = state.cur; if (!c) return;
  cutCleanup();
  if (cut.forId !== c.rec.id) Object.assign(cut, { forId: c.rec.id, segs: [], act: 0, t: null, sel: null, skip: new Set() });
  const A = c.A, S = A.summary;
  $('#cut-sub').textContent = `${c.rec.name} · ${fmt.date(S.start)} ${fmt.time(S.start).slice(0, 5)}–${fmt.time(S.end).slice(0, 5)}${c.rec.range ? ' · schon ein Ausschnitt' : ''}`;
  cut.boats = [];
  for (const id of overlapping(c).filter((id) => id !== c.rec.id).slice(0, MAX_BOATS - 1)) { try { cut.boats.push(await cachedSession(id)); } catch (e) { console.warn(e); } }
  if (state.view !== 'cut' || state.cur !== c) return;
  const people = (x) => { const n = (x.rec.extras || []).length; return n ? ` · ❤️ ${n} ${n === 1 ? 'Person' : 'Personen'}` : ''; };
  const kind = (x) => (x.rec.fileType === 'fit' ? 'Garmin' : 'Vakaros');
  $('#cut-boats').innerHTML = `<b>Mitschneiden:</b>
    <label class="cut-boat"><input type="checkbox" checked disabled> <i class="vm-dot" style="background:#ffffff"></i> ${esc(boatName(c.rec))} <span class="muted small">${kind(c)}${people(c)} · diese Session</span></label>
    ${cut.boats.map((x, k) => `<label class="cut-boat"><input type="checkbox" data-cb="${esc(x.rec.id)}" ${cut.skip.has(x.rec.id) ? '' : 'checked'}> <i class="vm-dot" style="background:${BOAT_COLORS[(k + 1) % BOAT_COLORS.length]}"></i> ${esc(boatName(x.rec))} <span class="muted small">${kind(x)}${people(x)} · ${fmt.time(x.A.summary.start).slice(0, 5)}–${fmt.time(x.A.summary.end).slice(0, 5)}</span></label>`).join('')}
    <p class="muted small">${cut.boats.length ? 'Zeitgleiche Boote und Uhren werden an denselben Zeiten mitgeschnitten. Puls-Dateien, die an einem Boot hängen, gehen automatisch mit.' : 'Keine zeitgleichen Boote geladen – es wird nur diese Session geschnitten. Puls-Dateien, die an ihr hängen, gehen automatisch mit.'}</p>`;
  // Karte und Zeitleiste
  cut.map = new MapView($('#cut-map'), { onPick: ({ index, A: B }) => cutCursor(B.track.t[index], 'map') });
  cut.tl = charts.timeline($('#cut-tl'), A, { simple: true, showTwd: false,
    onTap: (x) => cutCursor(x * 1000, 'tl'),
    onCursor: (i) => cut.map?.setCursor(cutBoatsAt(A.track.t[i])),
    onRange: (min, max) => { const whole = min <= A.track.t[0] / 1000 + 1 && max >= A.track.t[A.P.n - 1] / 1000 - 1; cut.sel = whole ? null : [min * 1000, max * 1000]; cutHint(); } });
  cut.tl.hooks.draw.push((u) => {
    const ctx = u.ctx, dpr = devicePixelRatio || 1, L0 = u.bbox.left, R0 = L0 + u.bbox.width; ctx.save();
    cut.segs.forEach((s, k) => {
      const L = Math.max(L0, u.valToPos(s.a / 1000, 'x', true)), R = Math.min(R0, u.valToPos(s.b / 1000, 'x', true)); if (R <= L) return;
      ctx.fillStyle = segCol(k) + (k === cut.act ? '44' : '1f'); ctx.fillRect(L, u.bbox.top, R - L, u.bbox.height);
      ctx.fillStyle = segCol(k); ctx.fillRect(L, u.bbox.top, R - L, 4 * dpr);
      ctx.font = `${(k === cut.act ? 'bold ' : '') + 11 * dpr}px system-ui, sans-serif`; ctx.fillText(s.name, L + 4 * dpr, u.bbox.top + 16 * dpr, Math.max(10, R - L - 6 * dpr));
    });
    if (cut.t != null) { const x = u.valToPos(cut.t / 1000, 'x', true); if (x >= L0 && x <= R0) { ctx.strokeStyle = '#f97316'; ctx.lineWidth = 2 * dpr; ctx.setLineDash([5 * dpr, 4 * dpr]); ctx.beginPath(); ctx.moveTo(x, u.bbox.top); ctx.lineTo(x, u.bbox.top + u.bbox.height); ctx.stroke(); } }
    ctx.restore();
  });
  $('#cut-starts').disabled = !findStarts(c.track, c.rec.starts || []).length;
  cutMap(true); cutList(); cutHint();
  if (cut.t != null) cutCursor(cut.t, 'init');
}
function cutBoatsAt(T) {
  return cutBoats().map((x, k) => { const t = x.A.track.t; if (T < t[0] || T > t[t.length - 1]) return null; const i = idxAt(x.A, T); return { lat: x.A.track.lat[i], lon: x.A.track.lon[i], hdg: x.A.P.hdg[i], color: k ? BOAT_COLORS[k % BOAT_COLORS.length] : '#ffffff' }; }).filter(Boolean);
}
function cutMap(fit) {
  const c = state.cur, m = cut.map; if (!c || !m) return;
  const s = cut.segs[cut.act], all = cutBoats(), T = all.map((x) => ({ A: x.A, colorKey: 'none', widthKey: 'none', fixedColor: '#94a3b8', baseWidth: 1.5, alpha: s ? 0.5 : 1 }));
  if (s) all.forEach((x, k) => { const i0 = idxAt(x.A, s.a), i1 = idxAt(x.A, s.b); if (i1 > i0) T.push({ A: x.A, colorKey: k ? 'none' : 'speed', widthKey: 'none', fixedColor: k ? BOAT_COLORS[k % BOAT_COLORS.length] : undefined, baseWidth: k ? 3 : 4, i0, i1 }); });
  m.show(T, {});
  if (fit) setTimeout(() => { if (!cut.map) return; cut.map.map.invalidateSize(); const A = c.A; s ? cut.map.fitRange(A, idxAt(A, s.a), idxAt(A, s.b)) : cut.map.fitRange(A, 0, A.P.n - 1); }, 80);
}
function cutCursor(t, from) {
  const c = state.cur; if (!c || !Number.isFinite(t)) return;
  const S = c.A.summary; cut.t = Math.max(S.start, Math.min(S.end, Math.round(t / 1000) * 1000));
  cut.map?.setCursor(cutBoatsAt(cut.t));
  cut.tl?.redraw(false);
  const i = idxAt(c.A, cut.t);
  $('#cut-cur').innerHTML = `Cursor: <b>${fmt.time(cut.t)}</b> · ${n1(c.A.P.sog[i])} kn`;
}
function cutHint() {
  $('#cut-hint').textContent = cut.sel ? `Auswahl ${fmt.time(cut.sel[0])}–${fmt.time(cut.sel[1])}: „＋ Abschnitt“ übernimmt sie.` : 'Zeitleiste oder Track antippen = Cursor setzen · auf der Zeitleiste einen Bereich aufziehen = Auswahl (zoomt hinein)';
}
function cutList() {
  const c = state.cur; if (!c) return;
  $('#cut-list').innerHTML = cut.segs.length ? cut.segs.map((s, k) => `<div class="cut-seg ${k === cut.act ? 'active' : ''}" data-k="${k}">
      <i class="cut-dot" style="background:${segCol(k)}"></i>
      <input class="cut-name" data-name value="${esc(s.name)}" placeholder="Name der neuen Session" title="Name der neuen Session">
      <span class="cut-times"><input class="cut-time" data-a value="${fmt.time(s.a)}" inputmode="numeric" title="Anfang (hh:mm:ss)"> – <input class="cut-time" data-b value="${fmt.time(s.b)}" inputmode="numeric" title="Ende (hh:mm:ss)">
      <span class="muted small">${fmt.dur((s.b - s.a) / 1000)}</span></span>
      <span class="cut-acts"><button class="btn sm" data-set="a" title="Anfang auf den Cursor setzen">⟦ Cursor</button><button class="btn sm" data-set="b" title="Ende auf den Cursor setzen">Cursor ⟧</button>
      <button class="btn sm" data-zoom title="Zeitleiste und Karte auf diesen Abschnitt">🔍</button><button class="btn sm danger" data-del title="Abschnitt entfernen">🗑</button></span></div>`).join('')
    : '<p class="muted">Noch keine Abschnitte. „🏁 Aus Startschüssen“ oder „⏸ An Pausen trennen“ schlägt welche vor – oder Bereich auf der Zeitleiste aufziehen und „＋ Abschnitt“.</p>';
  const n = cut.segs.reduce((sum, s) => sum + cutBoats().filter((x) => overlap(x.A.summary.start, x.A.summary.end, s.a, s.b) >= 60000).length, 0); // nur wo Daten sind
  $('#cut-go').disabled = !cut.segs.length;
  $('#cut-go').textContent = cut.segs.length ? `✂ ${n} neue Session${n === 1 ? '' : 's'} anlegen` : '✂ Schneiden';
}
function cutRefresh(fit = false) { cut.segs.sort((x, y) => x.a - y.a); cut.act = Math.min(cut.act, Math.max(0, cut.segs.length - 1)); cutList(); cutMap(fit); cut.tl?.redraw(false); }
function cutSetSegs(list) {
  const base = state.cur.rec.name;
  if (cut.segs.length && !confirm('Vorhandene Abschnitte ersetzen?')) return;
  cut.segs = list.map((s) => ({ ...s, name: `${base} – ${s.name}` })); cut.act = 0;
  if (!list.length) toast('Keine passenden Abschnitte gefunden');
  cutRefresh(true);
}
async function doCut() {
  const c = state.cur; if (!c || !cut.segs.length) return;
  const bad = cut.segs.find((s) => s.b - s.a < 60000); if (bad) return toast(`„${bad.name}“ ist kürzer als 1 min`);
  const keep = $('#cut-keep').checked, ids = cutBoats().map((x) => x.rec.id);
  if (!confirm(`${cut.segs.length} Abschnitt${cut.segs.length === 1 ? '' : 'e'} × ${ids.length} Session${ids.length === 1 ? '' : 's'} schneiden?${keep ? ' Die Originale bleiben erhalten.' : '\n\nDie Originale werden danach gelöscht!'}`)) return;
  busy(true, 'Schneide …'); await nextFrame();
  let made = 0; const skipped = [];
  const guns = findStarts(c.track, c.rec.starts || []).map((x) => x.t); // Startschüsse gelten für alle Boote im Rennen
  const pre = `${c.rec.name} – `;
  try {
    for (const id of ids) {
      const rec = await db.get(id); if (!rec) continue;
      const isFit = FITNESS_RE.test(rec.fileName) || rec.fileType === 'fit';
      const full = isFit ? fitnessToTrack(await parseFitnessFile(rec.fileName, rec.raw)) : parseFile(rec.fileName, rec.raw);
      for (const s of cut.segs) {
        const a = Math.max(s.a, rec.range?.[0] ?? -Infinity, full.t[0]), b = Math.min(s.b, rec.range?.[1] ?? Infinity, full.t[full.t.length - 1]);
        let track = null; if (b - a >= 60000) { try { track = cropTrack(full, a, b); } catch { /* zu wenig Punkte */ } }
        if (!track) { skipped.push(`${boatName(rec)} · ${s.name}`); continue; }
        const A2 = analyze(track, rec.settings || {});
        // Name: bei den mitgeschnittenen Sessions deren eigenen Namen statt des Namens dieser Session voranstellen
        const name = id !== c.rec.id && s.name.startsWith(pre) ? `${rec.name} – ${s.name.slice(pre.length)}` : s.name;
        await db.put({ ...rec, id: newId(), name, range: [a, b], cutFrom: rec.cutFrom || rec.id, created: Date.now(),
          start: A2.summary.start, summary: summaryForStore(A2), thumb: thumbOf(track), points: track.t.length,
          starts: [...new Set([...(rec.starts || []), ...(id !== c.rec.id ? guns : [])])].filter((t) => t >= a && t <= b).sort((x, y) => x - y),
          videos: (rec.videos || []).filter((v) => v.duration && overlap(vTime(v, 0), vTime(v, v.duration), a, b) > 0).map((v) => ({ ...v, id: newId(), blobId: vKey(v), linkedFrom: rec.id })) });
        made++; await nextFrame();
      }
    }
    if (!keep) for (const id of ids) { const s = await db.get(id); await db.remove(id); for (const v of s?.videos || []) await dropVideoFile(vKey(v)); }
  } finally { busy(false); }
  if (!keep) { state.cur = null; $('#current-label').textContent = ''; updateTabs(); }
  state.cache.clear(); cut.forId = null;
  await refreshSessions();
  toast(`✂ ${made} neue Session${made === 1 ? '' : 's'} angelegt${skipped.length ? ` · übersprungen (keine Daten in dem Zeitraum): ${skipped.join(', ')}` : ''}`, 7000);
  setView('sessions', true);
}
function bindCut() {
  $('#cut-back').onclick = () => setView(state.simple ? 'home' : 'sessions');
  $('#cut-boats').onchange = (e) => { const id = e.target.dataset?.cb; if (!id) return; e.target.checked ? cut.skip.delete(id) : cut.skip.add(id); cutList(); cutMap(false); };
  $('#cut-add').onclick = () => {
    const c = state.cur; if (!c) return; const S = c.A.summary;
    const [a, b] = cut.sel || (cut.t != null ? [cut.t, Math.min(S.end, cut.t + 600000)] : [S.start, S.end]);
    cut.segs.push({ name: `${c.rec.name} – Teil ${cut.segs.length + 1}`, a: Math.round(a / 1000) * 1000, b: Math.round(b / 1000) * 1000 });
    cut.segs.sort((x, y) => x.a - y.a); cut.act = cut.segs.findIndex((s) => s.a === Math.round(a / 1000) * 1000); cutRefresh(false);
  };
  $('#cut-starts').onclick = () => { const c = state.cur; if (c) cutSetSegs(segmentsFromStarts(findStarts(c.track, c.rec.starts || []), c.A.summary.start, c.A.summary.end)); };
  $('#cut-pauses').onclick = () => { const c = state.cur; if (c) cutSetSegs(segmentsFromPauses(c.A)); };
  $('#cut-zoomout').onclick = () => { cut.sel = null; charts.setTimelineRange(cut.tl, null, null); cutHint(); cutMap(true); };
  $('#cut-go').onclick = safe(doCut);
  const list = $('#cut-list');
  list.onclick = (e) => {
    const row = e.target.closest('.cut-seg'); if (!row) return; const k = +row.dataset.k, s = cut.segs[k], c = state.cur;
    if (e.target.closest('[data-del]')) { cut.segs.splice(k, 1); return cutRefresh(false); }
    if (e.target.closest('[data-set]')) {
      if (cut.t == null) return toast('Erst den Cursor setzen: Zeitleiste oder Track antippen');
      const w = e.target.closest('[data-set]').dataset.set; s[w] = cut.t;
      if (s.b <= s.a) { toast('Ende muss nach dem Anfang liegen'); if (w === 'a') s.b = Math.min(c.A.summary.end, s.a + 60000); else s.a = Math.max(c.A.summary.start, s.b - 60000); }
      cut.act = k; return cutRefresh(false);
    }
    if (e.target.closest('[data-zoom]')) { cut.act = k; charts.setTimelineRange(cut.tl, s.a / 1000 - 60, s.b / 1000 + 60); cutRefresh(true); return; }
    if (e.target.closest('input')) { if (cut.act !== k) { cut.act = k; $$('.cut-seg').forEach((r) => r.classList.toggle('active', +r.dataset.k === k)); cutMap(false); cut.tl?.redraw(false); } return; }
    if (cut.act !== k) { cut.act = k; cutRefresh(true); }
  };
  list.onchange = (e) => {
    const row = e.target.closest('.cut-seg'); if (!row) return; const s = cut.segs[+row.dataset.k], c = state.cur;
    if (e.target.matches('[data-name]')) { s.name = e.target.value.trim() || s.name; cut.tl?.redraw(false); return; }
    const w = e.target.matches('[data-a]') ? 'a' : e.target.matches('[data-b]') ? 'b' : null; if (!w) return;
    const t = parseClock(e.target.value, c.A.summary.start);
    if (t == null) { toast('Uhrzeit mit Sekunden eintragen, z. B. 12:15:11'); return cutList(); }
    s[w] = Math.max(c.A.summary.start, Math.min(c.A.summary.end, t));
    if (s.b <= s.a) toast('Ende muss nach dem Anfang liegen');
    cutRefresh(false);
  };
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
    return `<div class="s-card ${state.cur?.rec.id === s.id ? 'current' : ''}" data-id="${esc(s.id)}">
      <svg class="s-thumb" viewBox="0 0 100 100"><polyline points="${poly}"/></svg>
      <div class="s-body">
        <div class="s-title">${esc(s.name)}</div>
        <div class="s-meta">${fmt.date(s.start)} · ${new Date(s.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${esc(s.boat || '–')}${s.spot ? ' · ' + esc(s.spot) : ''} · ${esc(String(s.fileType || '').toUpperCase())}</div>
        <div class="s-stats"><span><b>${fmt.dur(S.duration || 0)}</b></span><span>${n1((S.distance || 0) / 1852, 1)} sm</span><span>Ø <b class="c-speed">${n1(S.avgSpeed, 1)}</b> kn</span><span>max ${n1(S.maxSpeed)} kn</span><span>VMG↑ <b class="c-vmg">${n1(S.vmgUp, 2)}</b></span><span><span class="c-tack">●</span> ${S.nTacks ?? '–'} <span class="c-gybe">●</span> ${S.nGybes ?? '–'}</span><span>Wind ${n1(S.twd, 0)}°${Number.isFinite(S.tws) ? ' / ' + n1(S.tws, 0) + ' kn' : ''}${S.hasWindSensor ? ' 🌬️' : ''}</span>${S.kcal ? `<span title="laut Uhr, anteilig für diese Session">🔥 ${S.kcal} kcal${S.sweatMl ? ` · 💧 ${n1(S.sweatMl / 1000, 1)} l` : ''}</span>` : ''}</div>
        <div>${s.range ? `<span class="tag" title="Ausschnitt ${fmt.time(s.range[0]).slice(0, 5)}–${fmt.time(s.range[1]).slice(0, 5)} aus einer längeren Aufzeichnung">✂ Ausschnitt</span>` : ''}${(S.issues || []).map((x) => `<span class="tag warn-tag" title="${esc(x.text)}">⚠️ ${esc(x.short)}</span>`).join('')}${(s.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${(s.extras || []).map((e) => `<span class="tag hr-tag" title="${esc(e.device)}">❤️ ${esc(e.label)}${e.hasStrap ? ' · Gurt' : ''}</span>`).join('')}</div>
        <div class="s-actions">
          <button class="btn sm" data-act="open">Öffnen</button>
          <button class="btn sm" data-act="edit">Bearbeiten</button>
          <button class="btn sm" data-act="cut" title="In mehrere Sessions schneiden, z. B. einzelne Rennen aus einer Tagesdatei">✂ Schneiden</button>
          <button class="btn sm" data-act="hr" title="Garmin-Uhr / Brustgurt-Datei an diese Session hängen">❤️ Puls</button>
          <label class="btn sm"><input type="checkbox" data-act="cmp" ${state.compare.has(s.id) ? 'checked' : ''}> Vergleich</label>
          <button class="btn sm danger" data-act="del" title="Löschen">🗑</button>
        </div>
      </div></div>`;
  }).join('') || '<div class="empty">Keine Treffer</div>';
}

async function sessionAction(id, act, target) {
  if (act === 'open') return openSession(id);
  if (act === 'hr') { state.attachTarget = id; return $('#hr-input').click(); }
  if (act === 'cut') return openSession(id, 'cut');
  if (act === 'cmp') { target.checked ? state.compare.add(id) : state.compare.delete(id); saveCompare(); renderComparePick(); return; }
  if (act === 'del') {
    const s = state.sessions.find((x) => x.id === id);
    if (!confirm(`Session „${s?.name}“ wirklich löschen? Die Originaldatei wird aus der App entfernt.`)) return;
    await db.remove(id);
    for (const v of s?.videos || []) await dropVideoFile(vKey(v));
    if (state.cur?.rec.id === id) { state.cur = null; $('#current-label').textContent = ''; updateTabs(); }
    return refreshSessions();
  }
  if (act === 'edit') {
    const rec = await db.get(id), dlg = $('#edit-dlg'), f = dlg.querySelector('form');
    f.name.value = rec.name; f.boat.value = rec.boat || ''; f.spot.value = rec.spot || ''; f.tags.value = (rec.tags || []).join(', '); f.notes.value = rec.notes || '';
    const ex = rec.extras || [];
    $('#extras-edit').innerHTML = ex.length ? `<h3>Garmin / Puls</h3>${ex.map((e, k) => `<fieldset class="extra" data-k="${k}">
        <legend>❤️ ${esc(e.device)} <span class="muted small">${esc(e.fileName)}</span></legend>
        <label>Person / Rolle<input data-f="label" value="${esc(e.label)}" placeholder="z. B. Steuermann, Vorschoter"></label>
        <div class="extra-row"><label>HFmax (bpm)<input data-f="hfmax" type="number" min="120" max="230" value="${e.hfmax ?? ''}" placeholder="aus Daten"></label>
        <label>Zeitversatz (s)<input data-f="offsetSec" type="number" step="1" value="${e.offsetSec || 0}" title="Positiv = Uhr geht nach"></label>
        <label class="check"><input data-f="remove" type="checkbox"> entfernen</label></div></fieldset>`).join('')}
        <p class="muted small">HFmax bestimmt die Pulszonen (ohne Angabe: höchster gemessener Wert). Zeitversatz nur nötig, wenn die Uhrzeit der Uhr abweicht.</p>` : '';
    // Ziel: Vakaros-Sessions (auch mit Zeitzonen-Versatz) oder zeitgleiche andere Garmin-Sessions (gleiche Crew ohne Vakaros)
    const rEnd = rec.summary?.end ?? rec.start;
    const boats = isWatchRec(rec) ? state.sessions.filter((s) => s.id !== id && s.summary && (!isWatchRec(s) || overlap(s.summary.start, s.summary.end, rec.start, rEnd) >= 60000))
      .map((s) => ({ s, d: Math.abs(s.summary.start - rec.start) })).sort((a, b) => a.d - b.d) : [];
    if (boats.length) $('#extras-edit').insertAdjacentHTML('beforeend', `<label>🔗 Mit anderer Session verbinden (Boot oder Crew)<select data-f="merge"><option value="">– nein, eigene Session behalten –</option>
      ${boats.map(({ s }) => `<option value="${esc(s.id)}">${isWatchRec(s) ? '⌚ ' : '⛵ '}${esc(s.name)} · ${fmt.date(s.summary.start)} ${fmt.time(s.summary.start).slice(0, 5)}–${fmt.time(s.summary.end).slice(0, 5)}</option>`).join('')}</select></label>
      <p class="muted small">Puls und Uhr-Daten werden an die gewählte Session angehängt (⛵ Vakaros-Boot oder ⌚ Garmin-Session einer zweiten Person derselben Crew), diese Uhr-Session verschwindet aus der Liste. Weicht die Uhrzeit um ganze Stunden ab (Zeitzone), wird das automatisch ausgeglichen. Getrennt werden kann später wieder mit „✂ Abtrennen“ im Reiter Belastung.</p>`);
    dlg.returnValue = ''; dlg.showModal();
    dlg.onclose = safe(async () => {
      if (dlg.returnValue !== 'ok') return;
      const patch = { name: f.name.value.trim() || rec.name, boat: f.boat.value.trim(), spot: f.spot.value.trim(), tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean), notes: f.notes.value };
      if (ex.length) {
        patch.extras = ex.map((e, k) => {
          const fs = $(`#extras-edit fieldset[data-k="${k}"]`), val = (n) => fs.querySelector(`[data-f="${n}"]`);
          if (val('remove').checked) return null;
          return { ...e, label: val('label').value.trim() || e.label, hfmax: val('hfmax').value ? +val('hfmax').value : null, offsetSec: +val('offsetSec').value || 0 };
        }).filter(Boolean);
      }
      await db.update(id, patch);
      state.cache.delete(id);
      const mergeTo = $('#extras-edit [data-f="merge"]')?.value;
      if (mergeTo) {
        try { toast(await mergeWatchSession(id, mergeTo), 5000); } catch (e) { console.error(e); toast('Fehler: ' + errText(e), 6000); }
        await refreshSessions(); return openSession(mergeTo, state.view === 'sessions' ? 'map' : state.view);
      }
      if (state.cur?.rec.id === id) { state.cur = await loadSession(id); setView(state.view, false); }
      await refreshSessions();
    });
  }
}

// ---------- Karte / Analyse ----------
let mapView = null, tl = null;
function ensureMap() {
  if (mapView) return;
  mapView = new MapView($('#map'), { onPick: ({ index, maneuver }) => { if (maneuver) selectManeuver(maneuver); else setCursor(index, 'map'); } });
  mapView.map.on('moveend', () => { if (!(mapQuietUntil > Date.now())) syncFromMap(); });
}

// ---------- Kopplung Karte ↔ Zeitleiste ----------
let mapQuietUntil = 0;
// Karte → Zeitleiste: Zeitraum, in dem das Boot im sichtbaren Ausschnitt ist; Zeiten außerhalb grau
function syncFromMap() {
  const c = state.cur; if (!state.sync || !c || !tl || !mapView || state.view !== 'map') return;
  const A = c.A, n = A.P.n, b = mapView.map.getBounds(), st = Math.max(1, Math.round(1 / A.P.dt));
  const lat = A.track.lat, lon = A.track.lon, t = A.track.t;
  let first = -1, last = -1, out = null; const shade = [];
  for (let i = 0; i < n; i += st) {
    if (b.contains([lat[i], lon[i]])) {
      if (first < 0) first = i;
      if (out != null) { shade.push([t[out] / 1000, t[i] / 1000]); out = null; }
      last = i;
    } else if (first >= 0 && out == null) out = i;
  }
  if (first < 0) { charts.setTimelineRange(tl, null, null, null); mapView.setWindow([0, 0]); updateSyncInfo('Kein Track im Kartenausschnitt'); return; }
  const pad = Math.max(5, (t[last] - t[first]) / 1000 * 0.02);
  charts.setTimelineRange(tl, t[first] / 1000 - pad, t[last] / 1000 + pad, shade.filter(([a, z]) => z - a >= 3));
  const whole = first <= st && last >= n - 1 - st;
  mapView.setWindow(whole ? null : [first, last]);
  updateSyncInfo(whole ? 'ganzer Track sichtbar' : `${fmt.time(t[first]).slice(0, 5)}–${fmt.time(t[last]).slice(0, 5)} im Ausschnitt`);
}
// Zeitleiste → Karte: aufgezogenen Zeitbereich auf der Karte zeigen
function syncFromTimeline(min, max) {
  const c = state.cur; if (!state.sync || !c || !mapView) return;
  const A = c.A, t = A.track.t, n = A.P.n;
  let i0 = lowerBound(t, min * 1000), i1 = lowerBound(t, max * 1000) - 1;
  i0 = Math.max(0, Math.min(n - 1, i0)); i1 = Math.max(i0, Math.min(n - 1, i1));
  const whole = i0 <= 1 && i1 >= n - 2;
  tl._shade = null;
  mapQuietUntil = Date.now() + 400;
  mapView.fitRange(A, whole ? 0 : i0, whole ? n - 1 : i1);
  mapView.setWindow(whole ? null : [i0, i1]);
  updateSyncInfo(whole ? 'ganze Session' : `${fmt.time(t[i0]).slice(0, 5)}–${fmt.time(t[i1]).slice(0, 5)} auf der Karte`);
}
function updateSyncInfo(txt) { const el = $('#sync-info'); if (el) el.textContent = state.sync ? txt || '' : 'Aufziehen (iPad: Doppeltipp + wischen oder 2 Finger) = Zoom · Doppelklick/-tipp = alles · Karte antippen = Zeitpunkt'; }
function setSync(on) {
  state.sync = on; localStore('sync', on ? '1' : '0');
  $$('#sync-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === on));
  if (on) syncFromMap();
  else { mapView?.setWindow(null); charts.setTimelineRange(tl, null, null, null); updateSyncInfo(); }
}

// Darstellung des Tracks: im Einfach-Modus immer Farbe = Speed, gleiche Breite
const trackStyle = () => ({ colorKey: state.simple ? 'speed' : state.color, widthKey: state.simple ? 'none' : state.width, baseWidth: 3.5 });

function renderAnalysis(fresh) {
  const c = state.cur; if (!c) return;
  ensureMap(); mapView.invalidate();
  const A = c.A, S = A.summary;
  const qb = $('#quality-bar'); if (qb) { qb.hidden = !S.issues?.length; qb.innerHTML = (S.issues || []).map((x) => `<div>⚠️ <b>${esc(x.short)}:</b> ${esc(x.text)}</div>`).join(''); }
  // KPIs
  const kpi = (label, val, unit, cls = '', sub = '', x = false) => `<div class="kpi${x ? ' x-only' : ''}"><div class="k-label">${label}</div><div class="k-val ${cls}">${val}<small>${unit}</small></div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
  $('#kpis').innerHTML = [
    kpi('Max. Speed', n1(S.maxSpeed), 'kn', 'c-speed'),
    kpi('Ø Speed', n1(S.avgSpeed, 2), 'kn', 'c-speed', `${n1(S.distance / 1852, 2)} sm · ${fmt.dur(S.duration)}`),
    kpi('Ø VMG ↑ Am Wind', n1(S.vmgUp, 2), 'kn', 'c-vmg', A.polar.targetUp ? `Ziel ${n1(A.polar.targetUp.vmg, 2)} kn @ ${n1(A.polar.targetUp.twa, 0)}°` : '', true),
    kpi('Ø VMG ↓ Vorwind', n1(S.vmgDown, 2), 'kn', 'c-vmg', A.polar.targetDown ? `Ziel ${n1(A.polar.targetDown.vmg, 2)} kn @ ${n1(A.polar.targetDown.twa, 0)}°` : '', true),
    kpi('Wenden', S.nTacks, '', 'c-tack', `Ø ∠ ${n1(S.tackAngle, 0)}°`),
    kpi('Halsen', S.nGybes, '', 'c-gybe', `Ø ∠ ${n1(S.gybeAngle, 0)}°`),
    kpi('Verlust je Wende', n1(S.tackLoss), 'm', 'c-tack', `Median · 90 % Speed nach ${n1(S.tackT90)} s`, true),
    kpi('Verlust je Halse', n1(S.gybeLoss), 'm', 'c-gybe', 'Median · negativ = besser als Ø', true),
    ...(hasHeel(c) ? [kpi('Max. Krängung', n1(Math.abs(S.maxHeel)), '°', 'c-heel', '', true),
      kpi('Überschießen Wende', n1(S.tackOvershoot), '°', 'c-heel', 'Krängungsspitze − stabil', true)] : []),
    ...A.bio.map((b) => kpi(`❤️ Ø Puls · ${esc(b.label)}`, n1(b.avg, 0), 'bpm', 'c-hr', `max ${n1(b.max, 0)} · am Wind ${n1(b.course.up_all?.hr, 0)} · Wende ${signed(b.tackDhr)}`)),
  ].join('');
  if (c.track.meta?.warning) $('#kpis').insertAdjacentHTML('beforeend', `<div class="kpi" style="grid-column:1/-1"><div class="k-sub">⌚ ${esc(c.track.meta.warning)}</div></div>`);
  if (!hasHeel(c) && state.width === 'heel') state.width = 'none';
  if (!A.bio.length && state.color === 'hr') state.color = 'speed';
  // Darstellung
  const seg = (el, keys, cur, set) => { el.innerHTML = keys.map((k) => `<button data-k="${k}" class="${k === cur ? 'active' : ''}">${METRICS[k].label}</button>`).join(''); el.onclick = (e) => { const k = e.target.dataset.k; if (k) { set(k); renderAnalysis(false); } }; };
  seg($('#color-seg'), ['speed', 'vmg', 'target', ...(hasHeel(c) ? ['heel'] : []), 'twa', ...(A.bio.length ? ['hr'] : [])], state.color, (k) => (state.color = k));
  seg($('#width-seg'), ['none', ...(hasHeel(c) ? ['heel'] : []), 'speed', ...(A.bio.length ? ['hr'] : [])], state.width, (k) => (state.width = k));
  $('#ladder-chk').checked = state.ladder;
  // Track zeichnen
  const { colorKey: colK, widthKey: widK } = trackStyle();
  const T = { A, ...trackStyle() };
  const doFit = fresh || mapView._fitA !== A; mapView._fitA = A; // erster Aufruf für diese Session (z. B. über die Übersicht) → einpassen
  mapView.show([T], { fit: doFit, maneuvers: A.maneuvers, ladder: state.ladder && !state.simple, selected: state.selMan });
  const cr = T.colorRange || [0, 1], M = METRICS[colK];
  $('#legend-bar').style.background = GRADIENT_CSS;
  $('#legend-lo').textContent = `${n1(cr[0])} ${M.unit}`; $('#legend-hi').textContent = `${n1(cr[1])} ${M.unit}`;
  $('#legend-title').textContent = `Farbe = ${M.label}${widK !== 'none' ? ' · Breite = ' + METRICS[widK].label : ''}`;
  renderWindPanel();
  renderManList();
  renderLegs();
  if (fresh || !tl || tl._A !== A) {
    charts.destroy(tl);
    tl = charts.timeline($('#timeline'), A, { onCursor: (i) => setCursor(i, 'timeline'), onRange: syncFromTimeline, simple: state.simple });
    tl._A = A;
  }
  setCursor(state.cursor, 'init');
  $$('#sync-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === state.sync));
  if (state.sync && !state.simple) setTimeout(syncFromMap, 120); else { mapView.setWindow(null); updateSyncInfo(); }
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
    ${mode === 'manual' ? `<div class="hint">Startwert von dir: ${Math.round(st.twd)}°. ${S.windSuggest != null ? '' : st.twdFollow !== false ? `Winddreher werden über ${A.windPoints.length} Manöver (Winkelhalbierende vor/nach) nachgeführt – so werden Wenden und Halsen auch bei drehendem Wind richtig erkannt.` : 'Richtung fest für die ganze Session – bei drehendem Wind werden Manöver evtl. falsch eingeordnet.'}</div>`
    : `<div class="hint">Basis ${Number.isFinite(st.twdBase) ? 'von dir gewählt' : S.hasHeel ? 'aus Kursverteilung + Krängung' : 'aus Kursverteilung + Manöververhalten'}: ${Math.round(S.baseTWD)}°. ${mode === 'auto' ? `Verfeinert über ${A.windPoints.length} Manöver (Winkelhalbierende vor/nach), folgt Winddrehern.` : ''}</div>`}
    ${mode === 'manual' && S.windSuggest != null ? `<div class="wind-alt warn">⚠️ ${Math.round(st.twd)}° passt nicht ${S.windwardHeel ? 'zur Krängung – das Boot würde überwiegend nach Luv krängen (Richtung evtl. verwechselt: gemeint ist, woher der Wind kommt)' : 'zu den gesegelten Kursen – Wenden und Halsen werden kaum erkannt und Winddreher nicht nachgeführt'}. Automatisch ermittelt:
      <div class="row"><button class="btn sm" id="twd-sug">${S.windSuggest}° übernehmen</button></div></div>` : ''}
    ${!S.hasHeel && mode === 'auto' ? `<div class="wind-alt ${S.windAmbiguous ? 'warn' : ''}">${S.windAmbiguous ? '⚠️ Windrichtung nicht eindeutig' : 'ℹ️ Ohne Krängungssensor geschätzt'} – passt der Wind? Falls nicht, Alternative wählen:
      <div class="row">${(S.windAlternatives.length ? S.windAlternatives : [90, 180, 270].map((d) => (S.baseTWD + d) % 360)).map((w) => `<button class="btn sm" data-alt="${Math.round(w)}">${Math.round(w)}°</button>`).join('')}
      ${Number.isFinite(st.twdBase) ? '<button class="btn sm" data-alt="reset">automatisch</button>' : ''}</div></div>` : ''}
    <div class="row">Wind aus <input type="number" id="twd-in" min="0" max="359" step="1" value="${Math.round(mode === 'manual' ? st.twd : S.twd) % 360}">° <button class="btn sm" id="twd-set">Manuell setzen</button></div>
    ${mode === 'manual' ? `<label class="row check-row"><input type="checkbox" id="twd-follow" ${st.twdFollow !== false ? 'checked' : ''}> Winddreher aus den Manövern nachführen</label>` : ''}
    <div class="row">Windstärke <input type="number" id="tws-in" min="0" max="50" step="0.5" value="${S.hasWindSensor && mode === 'sensor' ? n1(S.tws).replace(',', '.') : (st.tws ?? '')}" ${S.hasWindSensor && mode === 'sensor' ? 'disabled' : ''} placeholder="kn"> kn <span class="hint">${S.hasWindSensor ? 'vom Calypso' : 'manuell (für Vergleich & Archiv)'}</span></div>
    <div class="row seg" id="hdg-mode" title="Woher die Bootsrichtung (Bug) kommt – wichtig für Wind, Wenden/Halsen und das Boot auf der Karte">
      <span class="hint" style="margin-right:6px">Bootsrichtung</span>
      ${[['auto', 'Automatisch'], ['compass', 'Kompass'], ['gps', 'GPS-Kurs']].map(([k, l]) => `<button data-h="${k}" class="${(st.hdgMode || 'auto') === k ? 'active' : ''}">${l}</button>`).join('')}
    </div>
    <div class="hint">Verwendet: ${esc(S.hdgSource || 'Kompass')}${S.hdgCheck ? ` · Kompass folgt dem GPS-Kurs zu ${Math.round(S.hdgCheck.R * 100)} %` : ''}</div>
    ${S.hdgCheck && !S.hdgCheck.ok ? `<div class="wind-alt warn">⚠️ Der Kompass des Loggers passt nicht zum gefahrenen Kurs (typische Abweichung ${Math.round(S.hdgCheck.medAbs)}°) – vermutlich nicht kalibriert oder durch Metall/Magnet gestört. ${(st.hdgMode || 'auto') === 'compass' ? 'Wenden, Wind und Bootsausrichtung werden so falsch.' : 'Deshalb wird der GPS-Kurs als Bootsrichtung verwendet.'} Tipp: Atlas in der Vakaros-App neu kalibrieren.</div>` : ''}
    <div class="row">Krängungs-Nullpunkt <input type="number" id="heel-in" step="0.5" value="${st.heelOffset || 0}">°
      ${Number.isFinite(sug) && Math.abs(sug - (st.heelOffset || 0)) > 0.4 ? `<button class="btn sm" id="heel-sug">Vorschlag ${n1(sug)}° übernehmen</button>` : ''}</div>
    <div class="hint">Vorschlag = Mittel der Am-Wind-Krängung beider Bugs (Sensor schief montiert?)</div>
    <div class="row">Verlust-Fenster −<input type="number" id="lp-in" min="3" max="30" value="${st.lossPre}"> s … +<input type="number" id="lq-in" min="5" max="60" value="${st.lossPost}"> s</div>`;
  // schon aktiv → nichts tun; „Manuell“ nimmt den zuletzt von dir gesetzten Wert, sonst den aktuellen Mittelwert
  $('#wind-mode').onclick = (e) => { const m = e.target.dataset.m; if (!m || e.target.disabled || (m === mode && !(m === 'auto' && Number.isFinite(st.twdBase)))) return; setSettings(m === 'manual' ? { twdMode: 'manual', twd: Number.isFinite(st.twd) ? st.twd : Math.round(S.twd) % 360 } : { twdMode: m, ...(m === 'auto' ? { twdBase: null } : {}) }); };
  $('#hdg-mode').onclick = (e) => { const h = e.target.dataset.h; if (!h || h === (st.hdgMode || 'auto')) return; setSettings({ hdgMode: h }); };
  $('#twd-set').onclick = () => { const v = $('#twd-in').value; if (v === '') return toast('Bitte eine Windrichtung eingeben (0–359°)'); setSettings({ twdMode: 'manual', twd: ((+v % 360) + 360) % 360 }); };
  const ws = $('#twd-sug'); if (ws) ws.onclick = () => setSettings({ twdMode: 'manual', twd: S.windSuggest });
  const tf = $('#twd-follow'); if (tf) tf.onchange = () => setSettings({ twdFollow: tf.checked });
  $$('#wind-panel [data-alt]').forEach((bt) => (bt.onclick = () => setSettings({ twdMode: 'auto', twdBase: bt.dataset.alt === 'reset' ? null : +bt.dataset.alt })));
  $('#tws-in').onchange = (e) => setSettings({ tws: e.target.value === '' ? null : +e.target.value });
  $('#heel-in').onchange = (e) => setSettings({ heelOffset: +e.target.value || 0 });
  const hs = $('#heel-sug'); if (hs) hs.onclick = () => setSettings({ heelOffset: Math.round(sug * 2) / 2 });
  $('#lp-in').onchange = (e) => setSettings({ lossPre: lossWindow('lossPre', +e.target.value) });
  $('#lq-in').onchange = (e) => setSettings({ lossPost: lossWindow('lossPost', +e.target.value) });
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
  $('#cursor-info').innerHTML = `<b>${fmt.time(A.track.t[i])}</b> · <span class="c-speed">${n1(P.sog[i])} kn</span> · <span class="c-vmg">VMG ${n1(Math.abs(A.vmg[i]))}</span>${hasHeel(c) ? ` · <span class="c-heel">${n1(P.heel[i], 0)}°</span>` : ''} · TWA ${n1(Math.abs(twa), 0)}° ${twa < 0 ? 'Stb' : 'Bb'} · Wind ${n1(A.twd[i], 0)}°${A.bio.map((b) => ` · <span style="color:${b.color}">❤️ ${n1(b.hr[i], 0)}</span>`).join('')}`;
}

function selectManeuver(m) {
  state.selMan = m;
  const A = state.cur.A;
  if (state.view === 'map') {
    renderManList();
    mapView.show([{ A, ...trackStyle() }], { maneuvers: A.maneuvers, ladder: state.ladder && !state.simple, selected: m });
    mapView.zoomTo(A.track.lat[m.idx], A.track.lon[m.idx], 17);
    if (tl) tl.setScale('x', { min: m.t / 1000 - 40, max: m.t / 1000 + 60 });
    setCursor(m.idx, 'maneuver');
  } else if (state.view === 'maneuvers') renderManeuvers();
}

// Wiedergabe
let playH = null, playOpt = null;
function stopPlay() { if (playH) { cancelAnimationFrame(playH); playH = null; } playOpt = null; $('#play-btn').textContent = '▶'; }
function togglePlay() { if (playH) return stopPlay(); startPlay(); }
// from/until: Indizes, factor: feste Geschwindigkeit (sonst Auswahl)
function startPlay({ from = null, until = null, factor = null } = {}) {
  stopPlay();
  const A = state.cur?.A; if (!A) return;
  playOpt = { until: until ?? A.P.n - 1, factor };
  const atEnd = from == null && A.P.s[playOpt.until] - A.P.s[state.cursor] < 1; // steht am Ende → von vorn
  if (atEnd && !state.sync) charts.setTimelineRange(tl, null, null, tl?._shade); // evtl. auf das Ende gezoomt
  if (from != null || atEnd) setCursor(from ?? 0, 'play');
  $('#play-btn').textContent = '⏸';
  let last = performance.now(), tPlay = A.P.s[state.cursor]; // eigene Abspieluhr (Sekunden), unabhängig von der Datenrate
  const tick = (now) => {
    const f = playOpt?.factor || +$('#play-speed').value, dt = Math.max(0, Math.min(0.25, (now - last) / 1000)); last = now;
    tPlay += dt * f;
    let i = lowerBound(A.P.s, tPlay); if (i > 0 && A.P.s[i] > tPlay) i--;
    const until = playOpt?.until ?? A.P.n - 1;
    if (i >= until) { setCursor(until, 'play'); return stopPlay(); }
    if (i !== state.cursor) setCursor(i, 'play');
    playH = requestAnimationFrame(tick);
  };
  playH = requestAnimationFrame(tick);
}
// Manöver auf der Karte abspielen: 15 s davor bis 30 s danach, doppelte Geschwindigkeit
function replayManeuver(m) {
  const A = state.cur.A, s0 = A.P.s[m.idx];
  setView('map'); selectManeuver(m);
  startPlay({ from: lowerBound(A.P.s, s0 - 15), until: Math.min(A.P.n - 1, lowerBound(A.P.s, s0 + 30)), factor: 2 });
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
    A.bio.length ? kpi(`❤️ Puls-Anstieg · ${esc(A.bio[0].label)}`, signed(med('dHr')), 'bpm', 'c-hr', `Spitze ${n1(med('hrPeak'), 0)} bpm`) : '',
    best.length ? kpi('Bestes', fmt.time(best[0].t).slice(0, 5), '', 'c-good', `${n1(best[0].metersLost)} m`) : '',
    best.length > 1 ? kpi('Schlechtestes', fmt.time(best[best.length - 1].t).slice(0, 5), '', 'c-bad', `${n1(best[best.length - 1].metersLost)} m`) : '',
  ].join('');
  renderTopFlop(list, best);
  $('#fp-hr-card').hidden = !A.bio.length;
  for (const [key, title, unit] of [['speed', 'Speed (kn)', ''], ['vmg', 'VMG in Kursrichtung (kn)', ''], ['heel', 'Krängung (°, + = neue Leeseite)', '°'], ['turn', 'Kursänderung (°)', '°'], ...(A.bio.length ? [['hr', `Puls ${A.bio[0].label} (bpm)`, '']] : [])]) {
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
    ...(A.bio.length ? [['dHr', '❤️ Anstieg', (m) => signed(m.dHr)], ['hrPeak', '❤️ Spitze', (m) => n1(m.hrPeak, 0)]] : []),
  ];
  const sk = state.manSort || 't', dir = state.manSortDir || 1;
  const sorted = [...list].sort((a, b) => { const x = a[sk], y = b[sk]; return (typeof x === 'string' ? x.localeCompare(y) : (Number.isFinite(x) ? x : 1e9) - (Number.isFinite(y) ? y : 1e9)) * dir; });
  $('#man-table').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th data-k="${k}">${l}${k === sk ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th></th></tr></thead><tbody>${
    sorted.map((m) => `<tr data-k="${A.maneuvers.indexOf(m)}" class="${m === state.selMan ? 'sel' : ''}">${cols.map(([, , f]) => `<td>${f(m)}</td>`).join('')}<td><button class="btn sm" data-map="1">Karte</button>${videoCovering(m.t) ? ' <button class="btn sm" data-video="1">🎬</button>' : ''}</td></tr>`).join('')}</tbody>`;
  if (state.newLook) renderAmpel(list); else $('#man-ampel').innerHTML = '';
}

// ---------- Polar ----------
// Abschnitte (Kreuz / Vorwind / Raum) der aktuellen Session; Auswahl gilt, solange die Session offen ist
// Einheit: 'sec' = Kreuz/Vorwind/Raum, 'leg' = einzelne Schläge (feiner, für lange Abschnitte)
function polarSections(c) {
  const mode = state.simple ? 'sec' : state.pselMode || 'sec';
  if (c.secsA !== c.A || c.secsMode !== mode) {
    const names = { up: 'Am Wind', down: 'Vorwind', reach: 'Raum' };
    c.secs = mode === 'leg' ? c.A.legs.map((l, k) => ({ ...l, name: `${k + 1} ${names[l.course]} ${l.side === 'stb' ? 'Stb' : 'Bb'}` })) : sections(c.A);
    if (c.secsA !== c.A) c.pcust = []; // eigene Abschnitte (Zeitleiste) bleiben beim Umschalten Abschnitte/Schläge
    c.secsA = c.A; c.secsMode = mode; c.psel = new Set();
  }
  c.pcust ||= [];
  return c.secs;
}
// alle gewählten Bereiche: automatische Abschnitte + eigene (aus der Zeitleiste)
const polarChosen = (c) => [...[...c.psel].sort((a, b) => a - b).map((k) => c.secs[k]), ...c.pcust];
function polarMask(c) {
  const ch = polarChosen(c); if (!ch.length) return null;
  const m = new Uint8Array(c.A.P.n);
  for (const s of ch) m.fill(1, s.i0, s.i1);
  return m;
}
// eigener Abschnitt aus der Zeitleiste (Sekunden)
function polarAddCustom(min, max) {
  const c = state.cur; if (!c || state.view !== 'polar') return;
  const A = c.A, t = A.track.t, T0 = t[0] / 1000, T1 = t[t.length - 1] / 1000;
  if (max - min < 20 || (min <= T0 + 2 && max >= T1 - 2)) return; // Doppelklick = alles / zu kurz
  const i0 = Math.max(0, lowerBound(t, min * 1000)), i1 = Math.min(A.P.n - 1, lowerBound(t, max * 1000));
  let up = 0, down = 0; for (let i = i0; i < i1; i++) { if (!A.P.moving[i]) continue; const a = Math.abs(A.twa[i]); if (a < A.settings.upwindMax) up++; else if (a > A.settings.downwindMin) down++; }
  const course = up > 2 * down ? 'up' : down > 2 * up ? 'down' : 'reach';
  const s0 = A.P.s[i0], s1 = A.P.s[i1];
  c.pcust.push({ custom: true, course, i0, i1, s0, s1, dur: s1 - s0, name: `✂ ${{ up: 'Kreuz', down: 'Vorwind', reach: 'Abschnitt' }[course]} ${fmt.time(t[i0]).slice(0, 5)}–${fmt.time(t[i1]).slice(0, 5)}` });
  setTimeout(() => renderPolar(), 0); // Zoom der Zeitleiste danach zurücksetzen
}
let ptl = null;
function renderPolarTimeline(c) {
  const open = state.pTlOpen;
  $('#psel-tl-wrap').hidden = !open; $('#psel-tl-hint').hidden = !open;
  $('#psel-tl-toggle').textContent = open ? '▾ Zeitleiste – eigenen Abschnitt wählen' : '▸ Zeitleiste – eigenen Abschnitt wählen';
  if (!open) return;
  const A = c.A;
  if (!ptl || ptl._A !== A) {
    charts.destroy(ptl);
    ptl = charts.timeline($('#psel-tl'), A, { onRange: polarAddCustom, onCursor: (i) => pMap?.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color: '#ffffff' }]) });
    ptl._A = A;
  }
  // nicht gewählte Zeiten grau
  const ch = polarChosen(c).map((s) => [A.P.t0 / 1000 + s.s0, A.P.t0 / 1000 + s.s1]).sort((a, b) => a[0] - b[0]);
  const T0 = A.track.t[0] / 1000, T1 = A.track.t[A.track.t.length - 1] / 1000, gaps = [];
  if (ch.length) { let cur = T0; for (const [a, b] of ch) { if (a > cur) gaps.push([cur, a]); cur = Math.max(cur, b); } if (cur < T1) gaps.push([cur, T1]); }
  charts.setTimelineRange(ptl, null, null, gaps);
}
let pMap = null;
function renderPolarSel(c) {
  const secs = c.secs, sel = c.psel;
  $('#psel-list').innerHTML = secs.map((s, k) => `<button class="btn sm ${sel.has(k) ? 'active' : ''}" data-s="${k}"><span class="pill ${s.course}">${s.name}</span>${fmt.time(c.A.P.t0 + s.s0 * 1000).slice(0, 5)} · ${s.dur < 90 ? Math.round(s.dur) + ' s' : fmt.dur(s.dur)}</button>`).join('') || '<span class="muted">Keine Abschnitte erkannt</span>';
  $('#psel-list').insertAdjacentHTML('beforeend', c.pcust.map((s, k) => `<button class="btn sm active" data-cu="${k}" title="Eigenen Abschnitt entfernen"><span class="pill custom">${s.name}</span> ${s.dur < 90 ? Math.round(s.dur) + ' s' : fmt.dur(s.dur)} ✕</button>`).join(''));
  const ch = polarChosen(c), tot = ch.reduce((a, s) => a + s.dur, 0);
  $('#psel-info').textContent = ch.length ? `${ch.length} Abschnitt(e) gewählt · ${fmt.dur(tot)}` : 'Ganze Session – Abschnitt auf der Karte antippen oder in der Zeitleiste aufziehen';
  $$('#psel-quick button[data-q]').forEach((b) => b.classList.toggle('active', b.dataset.q === 'all' && !ch.length));
  $$('#psel-mode button').forEach((b) => b.classList.toggle('active', b.dataset.m === (state.pselMode || 'sec')));
  if (!pMap) pMap = new MapView($('#polar-map'), { onPick: ({ index }) => polarPick(index) });
  const fresh = pMap._A !== c.A; pMap._A = c.A;
  const base = { A: c.A, colorKey: 'speed', widthKey: 'none', baseWidth: 3 };
  const chosen = polarChosen(c);
  pMap.show(chosen.length ? [{ ...base, colorKey: 'none', fixedColor: '#b4bdca', alpha: 0.55 }, ...chosen.map((s) => ({ ...base, baseWidth: 4, i0: s.i0, i1: Math.min(s.i1, c.A.P.n - 1) }))] : [base], { fit: fresh }); // ohne Manöver-Punkte: Antippen trifft den Track
  pMap.invalidate();
}
function polarPick(i) {
  const c = state.cur; if (!c?.secs) return;
  const k = c.secs.findIndex((s) => i >= s.i0 && i < s.i1);
  if (k < 0) return toast('Hier liegt kein Abschnitt (Manöver/Tonne) – etwas daneben antippen');
  c.psel.has(k) ? c.psel.delete(k) : c.psel.add(k);
  renderPolar();
}
function renderPolar() {
  const c = state.cur, A = c.A, S = A.summary, secs = polarSections(c), mask = polarMask(c);
  const sub = mask ? subsetStats(A, mask) : { stats: A.stats, polar: A.polar };
  const chosen = polarChosen(c);
  const kinds = new Set(chosen.map((s) => s.course));
  if (chosen.length && !kinds.has(state.scatterCourse) && (kinds.has('up') || kinds.has('down'))) state.scatterCourse = kinds.has('up') ? 'up' : 'down';
  $('#polar-sub').textContent = `${c.rec.name} · ${chosen.length ? chosen.map((s) => s.name).join(' + ') : 'ganze Session'} · Wind ${n1(S.twd, 0)}° (${S.windSource})${Number.isFinite(S.tws) ? ' · ' + n1(S.tws) + ' kn' : ''}`;
  renderPolarSel(c);
  renderPolarTimeline(c);
  requestAnimationFrame(() => {
    charts.polar($('#polar-canvas'), A, { colorBy: 'heel', polar: sub.polar });
    charts.heelScatter($('#scatter-canvas'), A, { course: state.scatterCourse, mask });
  });
  const stats = sub.stats;
  $$('#scatter-seg button').forEach((b) => b.classList.toggle('active', b.dataset.c === state.scatterCourse));
  const rows = [['up_stb', 'Am Wind', 'Stb'], ['up_bb', 'Am Wind', 'Bb'], ['reach_stb', 'Raum', 'Stb'], ['reach_bb', 'Raum', 'Bb'], ['down_stb', 'Vorwind', 'Stb'], ['down_bb', 'Vorwind', 'Bb']];
  $('#course-table').innerHTML = `<thead><tr><th>Kurs</th><th>Bug</th><th>Zeit</th><th>Ø Speed</th><th>Speed P90</th><th>Ø VMG</th><th>TWA</th><th>Ø Krängung</th><th>Krängung ±</th><th>Speed ±</th></tr></thead><tbody>${
    rows.filter(([k]) => stats[k]).map(([k, c, s]) => { const g = stats[k]; return `<tr><td>${c}</td><td>${s}</td><td>${fmt.dur(g.time)}</td><td class="c-speed">${n1(g.speed, 2)} kn</td><td>${n1(g.speedP90)} kn</td><td class="c-vmg">${c === 'Raum' ? '–' : n1(g.vmg, 2) + ' kn'}</td><td>${n1(g.twa, 0)}°</td><td class="c-heel">${n1(g.heel)}°</td><td>${n1(g.heelStd)}°</td><td>${n1(g.speedStd, 2)} kn</td></tr>`; }).join('')}</tbody>`;
}

// ---------- Belastung (Garmin / Brustgurt) ----------
let fitCharts = [];
const BENEFIT = ['–', 'Erholung', 'Grundlage', 'Tempo', 'Schwelle', 'VO2max', 'Anaerob', 'Sprint'];
const TE_TXT = (x) => (x < 1 ? 'kein Effekt' : x < 2 ? 'leicht' : x < 3 ? 'erhaltend' : x < 4 ? 'verbessernd' : x < 5 ? 'stark verbessernd' : 'überlastend');
// Werte, die die Uhr selbst berechnet (nur FIT/TCX) – Kalorien und Schweiß anteilig für diese Session und je Wettfahrt
function energyCard(b) {
  const W = b.watch, c = state.cur; if (!W && !b.bb) return '';
  const kpi = (label, val, unit, sub = '') => `<div class="kpi"><div class="k-label">${label}</div><div class="k-val">${val}<small>${unit}</small></div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
  const part = b.share != null && b.share < 0.97;
  const tiles = [
    b.kcal ? kpi('🔥 Kalorien', Math.round(b.kcal), 'kcal', `${Math.round(b.kcalPerH)} kcal/h${part ? ` · ganze Uhr-Aktivität ${W.kcal} kcal` : ''}${W.restKcal ? ` · davon Grundumsatz ca. ${Math.round(W.restKcal * (b.share ?? 1))}` : ''}`) : '',
    b.sweatMl ? kpi('💧 Schweißverlust', n1(b.sweatMl / 1000, 2), 'l', 'geschätzt von der Uhr – etwa so viel nachtrinken') : '',
    Number.isFinite(W?.teAer) ? kpi('Trainingseffekt', `${n1(W.teAer, 1)} / ${n1(W.teAna, 1)}`, '', `aerob ${TE_TXT(W.teAer)} · anaerob ${TE_TXT(W.teAna)}${W.benefit ? ` · Hauptnutzen ${BENEFIT[W.benefit] || '–'}` : ''}`) : '',
    W?.load ? kpi('Trainingsbelastung', Math.round(W.load), '', 'laut Uhr (ganze Aktivität)') : '',
    Number.isFinite(W?.recoveryMin) ? kpi('Erholungszeit', Math.round(W.recoveryMin / 60), 'h', 'laut Uhr nach dieser Aktivität') : '',
    Number.isFinite(b.bbStart) ? kpi('🔋 Body Battery', `${Math.round(b.bbStart)} → ${Math.round(b.bbEnd)}`, '', `${Math.round(b.bbStart - b.bbEnd)} Punkte verbraucht`) : '',
  ].join('');
  const starts = findStarts(c.track, c.rec.starts || []);
  const races = b.kcalIn && starts.length ? `<table class="data compact energy-races"><thead><tr><th>Wettfahrt</th><th>Dauer</th><th>🔥 kcal</th><th>kcal/h</th><th>💧</th><th>Ø Puls</th><th>max</th>${b.bb ? '<th>🔋</th>' : ''}</tr></thead><tbody>${starts.map((s, k) => {
    const i0 = idxAt(c.A, s.t), i1 = idxAt(c.A, s.end), h = []; let bb0 = NaN, bb1 = NaN;
    for (let i = i0; i <= i1; i++) { if (Number.isFinite(b.hr[i])) h.push(b.hr[i]); if (b.bb && Number.isFinite(b.bb[i])) { if (!Number.isFinite(bb0)) bb0 = b.bb[i]; bb1 = b.bb[i]; } }
    const kc = b.kcalIn(s.t, s.end), sw = b.sweatIn(s.t, s.end), dur = (s.end - s.t) / 1000;
    return `<tr><td>🏁 ${k + 1} · ${fmt.time(s.t).slice(0, 5)}</td><td>${fmt.dur(dur)}</td><td>${Math.round(kc)}</td><td>${Math.round(kc / dur * 3600)}</td><td>${sw ? n1(sw / 1000, 2) + ' l' : '–'}</td><td>${h.length ? Math.round(h.reduce((x, y) => x + y, 0) / h.length) : '–'}</td><td>${h.length ? Math.round(Math.max(...h)) : '–'}</td>${b.bb ? `<td>${Number.isFinite(bb0) ? `${Math.round(bb0)} → ${Math.round(bb1)}` : '–'}</td>` : ''}</tr>`;
  }).join('')}</tbody></table><p class="muted small">Je Wettfahrt vom Startschuss bis die Startuhr neu gestellt wurde (sonst bis zum nächsten Start bzw. Aufzeichnungsende). Kalorien und Schweiß: Gesamtwert der Uhr, nach Puls auf die Zeit verteilt.</p>` : '';
  return `<div class="energy"><div class="kpi-grid wide">${tiles}</div>${races}</div>`;
}
function renderFitness() {
  const c = state.cur, A = c.A, bio = A.bio, body = $('#fit-body');
  fitCharts.forEach(charts.destroy); fitCharts = [];
  $('#fit-sub').textContent = `${c.rec.name} · ${fmt.date(A.summary.start)}`;
  const shown = new Set(bio.map((b) => b.id));
  const unused = (c.rec.extras || []).filter((e) => !shown.has(e.id));
  const canMove = otherBoats(c).length > 0, selfIds = new Set((c.rec.extras || []).filter((e) => e.self).map((e) => e.id));
  const mvBtn = (id) => (selfIds.has(id) ? '' : (canMove ? `<button class="btn sm" data-mv="${esc(id)}" title="Gehört zu einem anderen, zeitgleich segelnden Boot? Dorthin verschieben">⇄ Anderes Boot</button>` : '')
    + `<button class="btn sm" data-dt="${esc(id)}" title="Gehört zu einer Crew ohne Vakaros? Als eigenes Boot nur mit Garmin-Daten abtrennen">✂ Abtrennen</button>`);
  const crew = otherBoats(c).filter((s) => isWatchRec(s));
  const crewHtml = crew.length ? `<div class="card fit-unused"><h3>👥 Zur selben Zeit: weitere Garmin-Aufzeichnungen als eigene Session</h3>${crew.map((s) => `<div class="fit-unused-row"><span>⌚ ${esc(s.name)} <span class="muted small">${esc(boatName(s))} · ${fmt.time(s.summary.start).slice(0, 5)}–${fmt.time(s.summary.end).slice(0, 5)}</span></span><span><button class="btn sm" data-crew="${esc(s.id)}" title="Gehört zur selben Crew / zum selben Boot? Als weitere Person in diese Session holen">👥 In diese Session holen</button></span></div>`).join('')}
    <p class="muted small">Zwei Personen derselben Crew (z. B. ohne Vakaros) werden so <b>eine Einheit</b> mit beiden Pulskurven. Getrennt werden kann wieder mit „✂ Abtrennen“.</p></div>` : '';
  const unusedHtml = crewHtml + (unused.length ? `<div class="card fit-unused"><h3>Angehängt, aber ohne Puls in dieser Session</h3>${unused.map((e) => `<div class="fit-unused-row"><span>❤️ ${esc(e.label)} <span class="muted small">${esc(e.device || '')} · ${esc(e.fileName)}</span></span><span>${mvBtn(e.id)} <button class="btn sm danger" data-rm="${esc(e.id)}">✕ Entfernen</button></span></div>`).join('')}
    <p class="muted small">Keine Pulswerte im Zeitraum der Session – falsche Datei oder Zeitversatz (unter „Bearbeiten“ prüfen).</p></div>` : '');
  if (!bio.length) {
    body.innerHTML = unusedHtml + `<div class="empty">Für diese Session sind noch keine Puls-Daten vorhanden.<br><br>
      Garmin Connect (Web) → Aktivität → ⚙︎ → <b>„Datei exportieren“</b> (früher „Original exportieren“, ZIP mit .fit – nicht GPX/TCX, die enthalten weniger) oder in der Garmin-Connect-App teilen → Datei sichern.
      Dann hier oder unter „Sessions → Dateien importieren“ laden – die Zuordnung erfolgt automatisch über die Uhrzeit.
      Bei Uhr + Brustgurt (z. B. HRM-Pro) stammt der Puls automatisch vom Gurt.${(c.rec.extras || []).length ? '<br><br>⚠️ Angehängte Dateien enthalten keine Pulswerte im Zeitraum dieser Session – Zeitversatz unter „Bearbeiten“ prüfen.' : ''}</div>`;
    return;
  }
  const kpi = (label, val, unit, cls = '', sub = '') => `<div class="kpi"><div class="k-label">${label}</div><div class="k-val ${cls}">${val}<small>${unit}</small></div>${sub ? `<div class="k-sub">${sub}</div>` : ''}</div>`;
  const zoneBar = (b) => { const tot = b.zones.reduce((a, x) => a + x, 0) || 1; return `<div class="zone-bar">${b.zones.map((z, k) => `<div style="width:${z / tot * 100}%;background:${ZONES[k].color}" title="${ZONES[k].name} ${ZONES[k].label}: ${fmt.dur(z)}"></div>`).join('')}</div>
    <div class="zone-leg">${ZONES.map((Z, k) => `<span><i style="background:${Z.color}"></i>${Z.name} ${Math.round(Z.lo * 100)}–${Z.hi > 1 ? '' : Math.round(Z.hi * 100)} %: <b>${Math.round(b.zones[k] / 60)}</b> min</span>`).join('')}</div>`; };
  const persons = bio.map((b) => `<div class="card person">
      <h3 class="person-head"><span><span class="dot" style="background:${b.color};display:inline-block"></span> ${esc(b.label)} <span class="muted small" style="text-transform:none;letter-spacing:0">${esc(b.device)}${b.hasStrap ? ' · Brustgurt' : ''} · ${Math.round(b.coverage * 100)} % der Session</span></span>
        <span class="person-acts">${mvBtn(b.id)}<button class="btn sm danger" data-rm="${esc(b.id)}" title="Diese Person / Puls-Datei aus der Session entfernen">✕ Entfernen</button></span></h3>
      <div class="kpi-grid wide">
        ${kpi('Ø Puls', n1(b.avg, 0), 'bpm', 'c-hr', `${n1(b.min, 0)}–${n1(b.max, 0)} bpm`)}
        ${kpi('HFmax', b.hfmax, 'bpm', '', b.hfmaxEstimated ? 'aus Daten geschätzt – unter „Bearbeiten“ setzen' : 'eingetragen')}
        ${kpi('Am Wind', n1(b.course.up_all?.hr, 0), 'bpm', 'c-hr', `Stb ${n1(b.course.up_stb?.hr, 0)} · Bb ${n1(b.course.up_bb?.hr, 0)}`)}
        ${kpi('Vorwind', n1(b.course.down_all?.hr, 0), 'bpm', 'c-hr', `Stb ${n1(b.course.down_stb?.hr, 0)} · Bb ${n1(b.course.down_bb?.hr, 0)}`)}
        ${kpi('Anstieg je Wende', signed(b.tackDhr), 'bpm', 'c-tack', `je Halse ${signed(b.gybeDhr)} bpm`)}
        ${kpi('≥ 80 % HFmax', n1(b.highShare * 100, 0), '%', '', 'Anteil Zone 4–5')}
        ${kpi('TRIMP', n1(b.trimp, 0), '', '', `${n1(b.trimpPerHour, 0)} pro Stunde (Edwards)`)}
        ${kpi('Ermüdung am Wind', signed(b.drift), 'bpm', '', 'letztes vs. erstes Drittel')}
        ${b.rmssd ? kpi('HRV (RMSSD)', n1(b.rmssd, 0), 'ms', '', 'aus RR-Intervallen des Gurts') : ''}
      </div>${energyCard(b)}${zoneBar(b)}</div>`).join('');
  const legRows = A.legs.map((l, k) => `<tr data-i="${l.i0}"><td>${k + 1}</td><td><span class="pill ${l.course}">${courseName[l.course]}</span></td><td>${sideName[l.side]}</td><td>${Math.round(l.dur)} s</td><td class="c-speed">${n1(l.speed)}</td><td class="c-vmg">${l.course === 'reach' ? '–' : n1(l.vmg, 2)}</td>${hasHeel(c) ? `<td>${n1(l.heel, 0)}°</td>` : ''}${bio.map((b) => `<td style="color:${b.color}">${n1(b.legs[k], 0)}</td>`).join('')}</tr>`).join('');
  body.innerHTML = `${persons}${unusedHtml}
    <div class="card" style="margin-top:12px"><h3>Puls im Verlauf <span class="muted small" style="text-transform:none;letter-spacing:0">(Speed grau hinterlegt${bio.some((b) => b.bb) ? ' · 🔋 Body Battery gestrichelt, 0–100 %' : ''})</span></h3><div id="fit-tl" class="ladder"></div></div>
    <div class="cmp-grid">
      <div class="card"><h3>Puls ↔ <span class="seg small-seg" id="bio-x">${hasHeel(c) ? `<button data-x="heel" class="${state.bioX === 'heel' ? 'active' : ''}">Krängung (am Wind)</button>` : ''}<button data-x="speed" class="${state.bioX === 'speed' || !hasHeel(c) ? 'active' : ''}">Speed</button><button data-x="twa" class="${state.bioX === 'twa' ? 'active' : ''}">Windwinkel</button></span></h3>
        <canvas id="bio-scatter" class="scatter-canvas"></canvas><p class="muted small">Jeder Punkt = 1 s, Farbe = Person, Linie = Median. Zeigt, ab welcher Krängung / Geschwindigkeit die Belastung steigt.</p></div>
      <div class="card"><h3>Puls im Manöver (Median der Wenden)</h3><div id="fit-fp" class="fp"></div><div id="fit-fp-g" class="fp"></div></div>
    </div>
    <div class="card table-card"><h3>Schläge: Leistung ↔ Puls</h3><table class="data compact"><thead><tr><th>#</th><th>Kurs</th><th>Bug</th><th>Dauer</th><th>Ø kn</th><th>VMG</th>${hasHeel(c) ? '<th>Kräng.</th>' : ''}${bio.map((b) => `<th style="color:${b.color}">❤️ ${esc(b.label)}</th>`).join('')}</tr></thead><tbody>${legRows}</tbody></table></div>`;
  // Diagramme
  fitCharts.push(charts.hrTimeline($('#fit-tl'), A));
  requestAnimationFrame(() => charts.bioScatter($('#bio-scatter'), A, { x: hasHeel(c) ? state.bioX : (state.bioX === 'heel' ? 'speed' : state.bioX) }));
  for (const [el, type, title] of [['#fit-fp', 'tack', 'Wenden'], ['#fit-fp-g', 'gybe', 'Halsen']]) {
    const groups = bio.map((b) => ({ name: b.label, list: A.maneuvers.map((m, j) => (m.type === type && !m.rounding ? { curve: { hr: b.mans[j].curve } } : null)).filter(Boolean) })).filter((g) => g.list.length);
    if (groups.length) fitCharts.push(charts.fingerprint($(el), groups, 'hr', { title: `${title}: Puls (bpm), 0 s = Bug durch den Wind`, colors: bio.filter((b, k) => groups.some((g) => g.name === b.label)).map((b) => b.color), medianOnly: false }));
    else $(el).innerHTML = `<p class="muted">Keine ${title}</p>`;
  }
  $('#bio-x').onclick = (e) => { if (e.target.dataset.x) { state.bioX = e.target.dataset.x; renderFitness(); } };
}

// Person / Puls-Datei aus der aktuellen Session entfernen
async function removeExtra(extraId) {
  const c = state.cur; if (!c) return;
  const rec = await db.get(c.rec.id), ex = (rec.extras || []).find((e) => e.id === extraId); if (!ex) return;
  if (!confirm(`„${ex.label}“ (${ex.device || ex.fileName}) aus dieser Session entfernen?${ex.self ? '\nHinweis: Das ist der Puls der Uhr-Aufzeichnung selbst – die Session bleibt, aber ohne Puls.' : ''}`)) return;
  await db.update(rec.id, (t) => ({ extras: (t.extras || []).filter((e) => e.id !== extraId) }));
  state.cache.delete(rec.id);
  state.cur = await loadSession(rec.id);
  await refreshSessions();
  toast(`❤️ ${ex.label} entfernt`);
  setView('fitness', false);
}

// ---------- Vergleich ----------
function renderComparePick() {
  const el = $('#compare-pick'); if (!el) return;
  const ids = [...state.compare];
  el.innerHTML = state.sessions.length ? state.sessions.map((s) => { const k = ids.indexOf(s.id); return `<label><input type="checkbox" data-id="${esc(s.id)}" ${k >= 0 ? 'checked' : ''}>${k >= 0 ? `<span class="swatch" style="background:${BOAT_COLORS[k % BOAT_COLORS.length]}"></span>` : ''}${esc(s.boat && state.sessions.filter((o) => o.boat === s.boat).length < 2 ? s.boat : s.name)} <span class="muted small">${fmt.date(s.start)}</span></label>`; }).join('') : '<span class="muted">Erst Sessions importieren.</span>';
}

let cmpMap = null, cmpCharts = [];
// Größte Gruppe von Sessions (Indizes), die alle zusammen mehr als 5 min zeitgleich laufen; bei Gleichstand die zuerst angehakten
function syncGroup(items) {
  const S = items.map((it) => it.A.summary); let best = [];
  for (const { start } of S) {
    const g = S.map((x, k) => (x.start <= start && x.end - start > 5 * 60000 ? k : -1)).filter((k) => k >= 0);
    if (g.length > best.length || (g.length === best.length && g[0] < best[0])) best = g;
  }
  return best;
}
const farKm = (list) => { const cs = list.map((it) => it.A.summary.center); return Math.max(...cs.map((c) => Math.hypot((c[0] - cs[0][0]) * 111, (c[1] - cs[0][1]) * 111 * Math.cos(c[0] * Math.PI / 180)))); };
async function renderCompare() {
  renderComparePick();
  const body = $('#compare-body');
  cmpCharts.forEach(charts.destroy); cmpCharts = [];
  const all = [...state.compare].filter((id) => state.sessions.some((s) => s.id === id)), ids = all.slice(0, MAX_BOATS);
  if (ids.length < 1) { body.innerHTML = '<div class="empty">Sessions oben anhaken (oder in der Session-Liste „Vergleich“ wählen). Mehrere Boote derselben Session werden zeitlich synchronisiert, unterschiedliche Tage werden als Verlauf verglichen.</div>'; return; }
  busy(true, 'Lade Vergleich …'); await nextFrame();
  const items = [];
  for (const id of ids) {
    try { items.push(await cachedSession(id)); } catch (e) { toast(errText(e)); }
  }
  busy(false);
  if (!items.length) { body.innerHTML = '<div class="empty">Die Sessions konnten nicht geladen werden.</div>'; return; }
  const names = items.map((it) => it.rec.boat || it.rec.name);
  // gleiche Bootsnamen (z. B. gleiche Klasse) eindeutig machen
  const orig = [...names];
  orig.forEach((nm, k) => { if (orig.filter((x) => x === nm).length > 1) names[k] = items[k].rec.name !== nm && !names.includes(items[k].rec.name) ? items[k].rec.name : `${nm} ${k + 1}`; });
  const colors = items.map((_, k) => BOAT_COLORS[k % BOAT_COLORS.length]);
  // zeitliche Überlappung? Boote, die zu einer anderen Zeit gesegelt sind, stehen nur in den Kennzahlen –
  // Karte, Zeitleisten, Ladder und Speedtest zeigen die (größte) Gruppe zeitgleicher Boote
  const grp = syncGroup(items), sync = grp.length > 1, shown = sync ? grp : items.map((_, k) => k);
  const sI = shown.map((k) => items[k]), sN = shown.map((k) => names[k]), sC = shown.map((k) => colors[k]), others = names.filter((_, k) => !shown.includes(k));
  const t0 = Math.max(...sI.map((it) => it.A.summary.start)), t1 = Math.min(...sI.map((it) => it.A.summary.end));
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
  if (items.some((it) => it.A.bio.length)) rows.push(
    ['❤️ Person', (A) => A.bio[0] ? `${A.bio[0].label}${A.bio.length > 1 ? ` (+${A.bio.length - 1})` : ''}` : '–', null],
    ['❤️ Ø Puls gesamt', (A) => A.bio[0]?.avg, null], ['❤️ Ø Puls Am Wind', (A) => A.bio[0]?.course.up_all?.hr, null],
    ['❤️ Ø Puls Vorwind', (A) => A.bio[0]?.course.down_all?.hr, null], ['❤️ Max. Puls', (A) => A.bio[0]?.max, null],
    ['❤️ Anteil ≥ 80 % HFmax (%)', (A) => A.bio[0] ? A.bio[0].highShare * 100 : NaN, null], ['❤️ TRIMP / h', (A) => A.bio[0]?.trimpPerHour, null],
    ['❤️ Puls-Anstieg je Wende', (A) => A.bio[0]?.tackDhr, null],
    ['❤️ VMG↑ je 100 Schläge Am Wind', (A) => A.bio[0]?.course.up_all?.hr ? A.stats.up_all?.vmg / A.bio[0].course.up_all.hr * 100 : NaN, 1]);
  const table = `<table class="data"><thead><tr><th></th>${names.map((nm, k) => `<th style="color:${colors[k]}">${esc(nm)}</th>`).join('')}</tr></thead><tbody>${rows.map(([label, f, better]) => {
    const vals = items.map((it) => f(it.A));
    const nums = vals.filter(Number.isFinite); const bestV = !better || nums.length < 2 ? null : better > 0 ? Math.max(...nums) : Math.min(...nums);
    const dec = better === 0 || (label.startsWith('❤️') && !label.includes('VMG')) ? 0 : label.includes('VMG') || label.includes('Ø Speed') ? 2 : 1;
    return `<tr><td class="muted">${label}</td>${vals.map((v) => `<td class="${v === bestV ? 'best' : ''}">${typeof v === 'number' ? n1(v, dec) : esc(v ?? '–')}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table>`;
  const tacks = items.map((it) => it.A.maneuvers.filter((m) => m.type === 'tack' && !m.rounding));
  body.innerHTML = `
    ${all.length > MAX_BOATS ? `<p class="warn-line">⚠️ ${all.length} Sessions angehakt – verglichen werden die ersten ${MAX_BOATS}.</p>` : ''}
    <p class="muted">${sync ? `⏱️ <b>Synchron</b>: ${others.length ? `${sI.length} von ${items.length}` : items.length} Boote${others.length ? 'n' : ''} überlappen zeitlich (${fmt.time(t0)}–${fmt.time(t1)}). Ladder bezogen auf ${esc(sN[0])}.${others.length ? ` Zu einer anderen Zeit unterwegs: <b>${others.map(esc).join(', ')}</b> – nur in Kennzahlen, Diagrammen und Wendenvergleich.` : ''}` : items.length > 1 ? '📅 Keine zeitliche Überlappung – Vergleich der Kennzahlen (z. B. Entwicklung über mehrere Trainings).' : 'Wähle weitere Sessions zum Vergleichen.'}</p>
    <div class="cmp-main${items.length > 2 ? ' many' : ''}">
      <div class="card"><h3>Tracks</h3><div id="cmp-map" class="cmp-map"></div><p class="muted small" id="cmp-shade"></p>
        ${sync ? `<div class="timeline-bar cmp-bar x-only"><div class="seg" id="cmp-sync-seg" title="Zeitleisten an den Kartenausschnitt koppeln"><button data-s="0">Ganze Session</button><button data-s="1">🔗 Kartenausschnitt</button></div>
          <button class="btn sm" id="cmp-only" title="Karte zeigt nur den Teil der Tracks, der auf den Zeitleisten gerade zu sehen ist (Zeitleiste aufziehen = Bereich wählen)">✂ Nur Zeitleisten-Bereich</button>
          <button class="btn sm" id="cmp-future" title="Ab dem Zeitleisten-Cursor kommenden Track grau darstellen">◐ Zukunft grau</button><span class="muted small" id="cmp-sync-info"></span></div>` : ''}
        ${sync ? `<div class="${sI.length > 3 ? 'tl-compact' : ''}"><h3 style="margin-top:12px">Zeitleisten (zeitgleich) <span class="muted small" style="text-transform:none;letter-spacing:0">Finger/Maus auf der Zeitleiste = alle Boote auf der Karte · Aufziehen (iPad: Doppeltipp + wischen oder 2 Finger) = Zoom (alle gleich) · Doppelklick/-tipp = alles</span></h3>
        ${sI.map((it, k) => `<div class="tl-row"><div class="tl-label"><i style="background:${sC[k]}"></i>${esc(sN[k])}</div><div class="timeline" id="cmp-tl-${k}"></div></div>`).join('')}</div>` : ''}</div>
      <div class="card table-card cmp-kpi" style="margin:0"><h3>Kennzahlen</h3>${table}<p class="muted small">Grün = bester Wert der Reihe.</p></div>
    </div>
    ${sync ? '<div class="card x-only" style="margin-top:12px"><h3>Ladder: Luv-Abstand zum Referenzboot (+ = weiter in Luv)</h3><div id="cmp-ladder" class="ladder"></div><details class="submap" id="sm-ladder"><summary>🗺 Karte zu diesem Abschnitt</summary><div class="submap-bar"><button class="btn sm" type="button" data-smv title="Gibt es zu diesem Abschnitt ein Video, läuft es hier neben der Karte – die Boote fahren auf der Karte mit">🎬 Video dazu</button><span class="muted small submap-vinfo"></span></div><div class="smv-ctl" hidden><button class="btn sm" type="button" data-smv-all hidden title="Wieder alle Videos nebeneinander zeigen">◀ Alle Videos</button><button class="btn sm" type="button" data-smv-back title="An den Anfang des Abschnitts">⏮</button><button class="btn sm" type="button" data-smv-step="-10" title="10 s zurück">⏪ 10 s</button><button class="btn sm" type="button" data-smv-step="-1" title="1 s zurück">◀ 1 s</button><button class="btn sm primary" type="button" data-smv-pp>▶ Abspielen</button><button class="btn sm" type="button" data-smv-step="1" title="1 s vor">1 s ▶</button><button class="btn sm" type="button" data-smv-step="10" title="10 s vor">10 s ⏩</button><input type="range" class="smv-pos" data-smv-pos min="0" max="60" step="0.1" value="0"><span class="smv-t"></span><select data-smv-rate title="Abspielgeschwindigkeit"><option value="0.5">0,5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div><div class="submap-body"><div class="smv-grid" hidden></div><div class="submap-map map"></div></div><p class="muted small submap-info"></p></details></div>' : ''}
    ${sync ? `<div class="card" style="margin-top:12px" id="st-card"><h3>⏱️ Speedtest – wer ist schneller, wenn beide nebeneinander segeln?</h3>
      <div class="st-ctl">Boot <select id="st-b">${sN.map((nm, k) => `<option value="${k}" ${k === 1 ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select>
        gegen Referenz <select id="st-a">${sN.map((nm, k) => `<option value="${k}" ${k === 0 ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select>
        <span class="muted small">max. Abstand <input id="st-dist" type="number" min="50" max="2000" step="50" value="${state.stDist || 400}"> m</span></div>
      <div id="st-body"></div><details class="submap" id="sm-st"><summary>🗺 Karte zu diesem Abschnitt</summary><div class="submap-bar"><button class="btn sm" type="button" data-smv title="Gibt es zu diesem Abschnitt ein Video, läuft es hier neben der Karte – die Boote fahren auf der Karte mit">🎬 Video dazu</button><span class="muted small submap-vinfo"></span></div><div class="smv-ctl" hidden><button class="btn sm" type="button" data-smv-all hidden title="Wieder alle Videos nebeneinander zeigen">◀ Alle Videos</button><button class="btn sm" type="button" data-smv-back title="An den Anfang des Abschnitts">⏮</button><button class="btn sm" type="button" data-smv-step="-10" title="10 s zurück">⏪ 10 s</button><button class="btn sm" type="button" data-smv-step="-1" title="1 s zurück">◀ 1 s</button><button class="btn sm primary" type="button" data-smv-pp>▶ Abspielen</button><button class="btn sm" type="button" data-smv-step="1" title="1 s vor">1 s ▶</button><button class="btn sm" type="button" data-smv-step="10" title="10 s vor">10 s ⏩</button><input type="range" class="smv-pos" data-smv-pos min="0" max="60" step="0.1" value="0"><span class="smv-t"></span><select data-smv-rate title="Abspielgeschwindigkeit"><option value="0.5">0,5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div><div class="submap-body"><div class="smv-grid" hidden></div><div class="submap-map map"></div></div><p class="muted small submap-info"></p></details></div>` : ''}
    <div class="card x-only" style="margin-top:12px" id="mc-card"><h3>🔄 Wendenvergleich – zwei Manöver direkt nebeneinander</h3><div class="st-ctl" id="mc-ctl"></div><div id="mc-body"></div><details class="submap" id="sm-mc"><summary>🗺 Karte zu diesem Abschnitt</summary><div class="submap-bar"><button class="btn sm" type="button" data-smv title="Gibt es zu diesem Abschnitt ein Video, läuft es hier neben der Karte – die Boote fahren auf der Karte mit">🎬 Video dazu</button><span class="muted small submap-vinfo"></span></div><div class="smv-ctl" hidden><button class="btn sm" type="button" data-smv-all hidden title="Wieder alle Videos nebeneinander zeigen">◀ Alle Videos</button><button class="btn sm" type="button" data-smv-back title="An den Anfang des Abschnitts">⏮</button><button class="btn sm" type="button" data-smv-step="-10" title="10 s zurück">⏪ 10 s</button><button class="btn sm" type="button" data-smv-step="-1" title="1 s zurück">◀ 1 s</button><button class="btn sm primary" type="button" data-smv-pp>▶ Abspielen</button><button class="btn sm" type="button" data-smv-step="1" title="1 s vor">1 s ▶</button><button class="btn sm" type="button" data-smv-step="10" title="10 s vor">10 s ⏩</button><input type="range" class="smv-pos" data-smv-pos min="0" max="60" step="0.1" value="0"><span class="smv-t"></span><select data-smv-rate title="Abspielgeschwindigkeit"><option value="0.5">0,5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div><div class="submap-body"><div class="smv-grid" hidden></div><div class="submap-map map"></div></div><p class="muted small submap-info"></p></details></div>
    <div class="cmp-grid x-only">
      <div class="card"><h3>Verlorene Meter je Wende</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.metersLost)), colors, names, 'm')}
        <h3>Wendewinkel</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.angle)), colors, names, '°')}
        <h3>Überschießende Krängung</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.overshoot)), colors, names, '°')}
        <h3>Zeit bis 90 % Speed</h3>${charts.stripPlot(tacks.map((l) => l.map((m) => m.t90)), colors, names, 's')}</div>
      <div class="card"><h3>Wende-Steckbrief (Median je Boot)</h3><div id="cmp-fp-speed" class="fp"></div><div id="cmp-fp-heel" class="fp"></div>${items.some((it) => it.A.bio.length) ? '<div id="cmp-fp-hr" class="fp"></div>' : ''}</div>
      <div class="card" style="grid-column:1/-1"><details class="submap" id="sm-tacks"><summary>🗺 Karte: alle ausgewerteten Wenden</summary><div class="submap-bar"><button class="btn sm" type="button" data-smv title="Gibt es zu diesem Abschnitt ein Video, läuft es hier neben der Karte – die Boote fahren auf der Karte mit">🎬 Video dazu</button><span class="muted small submap-vinfo"></span></div><div class="smv-ctl" hidden><button class="btn sm" type="button" data-smv-all hidden title="Wieder alle Videos nebeneinander zeigen">◀ Alle Videos</button><button class="btn sm" type="button" data-smv-back title="An den Anfang des Abschnitts">⏮</button><button class="btn sm" type="button" data-smv-step="-10" title="10 s zurück">⏪ 10 s</button><button class="btn sm" type="button" data-smv-step="-1" title="1 s zurück">◀ 1 s</button><button class="btn sm primary" type="button" data-smv-pp>▶ Abspielen</button><button class="btn sm" type="button" data-smv-step="1" title="1 s vor">1 s ▶</button><button class="btn sm" type="button" data-smv-step="10" title="10 s vor">10 s ⏩</button><input type="range" class="smv-pos" data-smv-pos min="0" max="60" step="0.1" value="0"><span class="smv-t"></span><select data-smv-rate title="Abspielgeschwindigkeit"><option value="0.5">0,5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></div><div class="submap-body"><div class="smv-grid" hidden></div><div class="submap-map map"></div></div><p class="muted small submap-info"></p></details></div>
    </div>`;
  // Karte (nur sinnvoll, wenn die Reviere nah beieinander liegen)
  subMapsReset();
  if (cmpMap) { cmpMap.map.remove(); cmpMap = null; }
  cmpX = null;
  const km = farKm(sI);
  if (km > 20) { $('#cmp-map').outerHTML = `<p class="muted">Die Sessions liegen in verschiedenen Revieren (${Math.round(km)} km auseinander) – keine gemeinsame Karte.</p>`; }
  else {
  cmpMap = new MapView($('#cmp-map'));
  // Helligkeit = Speed, gemeinsame Skala aller Boote
  const rs = sI.map((it) => rangeOf(it.A, 'speed')), shade = { range: [Math.min(...rs.map((r) => r[0])), Math.max(...rs.map((r) => r[1]))] };
  const tracks = sI.map((it, k) => ({ A: it.A, colorKey: 'none', widthKey: 'none', fixedColor: sC[k], shade, baseWidth: 3, ...(sync ? { i0: lowerBound(it.track.t, t0), i1: Math.max(lowerBound(it.track.t, t1) - 1, 1) } : {}) }));
  cmpMap.show(tracks, { fit: true }); cmpMap.invalidate();
  cmpX = { tracks, t0, t1, tls: null, win: null, T: null, highlight: false, mapQuietUntil: Date.now() + 600, busyUntil: 0 };
  cmpMap.map.on('moveend', () => { if (!(cmpX?.mapQuietUntil > Date.now())) cmpSyncFromMap(); });
  $('#cmp-shade').textContent = `Helligkeit = Speed: dunkel = langsam (${n1(shade.range[0])} kn), hell = schnell (${n1(shade.range[1])} kn) – gleiche Skala für alle Boote.`;
  }
  // Zeitleisten aller Boote übereinander, zeitgleich gekoppelt
  if (sync) {
    const tls = sI.map((it, k) => charts.timeline($('#cmp-tl-' + k), it.A, { showTwd: false, onRange: cmpFromTimeline, simple: state.simple }));
    cmpCharts.push(...tls);
    if (cmpX) cmpX.tls = tls;
    charts.linkTimelines(tls, (x) => {
      if (!cmpMap) return;
      const T = x * 1000;
      if (cmpX) { cmpX.T = T; if (state.cmpFuture) cmpDrawSoon(); }
      cmpMap.setCursor(sI.map((it, k) => { const t = it.track.t; if (T < t[0] || T > t[t.length - 1]) return null; const i = Math.min(t.length - 1, lowerBound(t, T)); return { lat: it.track.lat[i], lon: it.track.lon[i], hdg: it.A.P.hdg[i], color: sC[k] }; }).filter(Boolean));
    });
    tls.forEach((u) => (u._quietUntil = Date.now() + 250));
    charts.setTimelineRange(tls[0], t0 / 1000, t1 / 1000);
    // Schalter Kartenausschnitt / Zukunft grau
    $$('#cmp-sync-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === state.cmpWin));
    $('#cmp-sync-seg').onclick = (e) => { const s = e.target.closest('button')?.dataset.s; if (s) setCmpWin(s === '1'); };
    const ob = $('#cmp-only'); ob.classList.toggle('active', state.cmpOnly);
    ob.onclick = () => {
      state.cmpOnly = !state.cmpOnly; localStore('cmponly', state.cmpOnly ? '1' : '0'); ob.classList.toggle('active', state.cmpOnly);
      const X = cmpX; if (!X) return;
      const sx = X.tls?.[0]?.scales.x;
      if (state.cmpOnly && sx && Number.isFinite(sx.min)) { X.busyUntil = 0; cmpFromTimeline(sx.min, sx.max); }
      else if (!state.cmpOnly && !state.cmpWin) { X.win = null; X.highlight = false; X.restore = true; X.mapQuietUntil = Date.now() + 500; cmpMap?.show(X.tracks, { fit: true }); X.restore = false; cmpDraw(); }
      else cmpDraw();
      cmpInfo();
    };
    const fb = $('#cmp-future'); fb.classList.toggle('active', state.cmpFuture);
    fb.onclick = () => { state.cmpFuture = !state.cmpFuture; localStore('cmpfuture', state.cmpFuture ? '1' : '0'); fb.classList.toggle('active', state.cmpFuture); if (cmpX) cmpX.highlight = false; cmpDraw(); cmpInfo(); };
    cmpInfo();
    if (state.cmpWin && !state.simple) setTimeout(cmpSyncFromMap, 700);
  }
  renderManCompare(items, names, colors, sync);
  subMap('sm-tacks', () => {
    const segs = []; items.forEach((it, k) => tacks[k].forEach((m) => segs.push(manSeg(it, m, colors[k]))));
    return farKm(items) > 20 ? { tracks: [], info: 'Die Sessions liegen in verschiedenen Revieren – keine gemeinsame Karte.' }
      : { tracks: segs, clips: items.map((it, k) => ({ it, color: colors[k], name: names[k], a: it.A.summary.start, b: it.A.summary.end })), info: `${segs.length} Wenden (je 15 s davor bis 30 s danach), Farbe = Boot · wie in den Diagrammen oben` };
  });
  // Steckbrief
  const groups = items.map((it, k) => ({ name: names[k], list: tacks[k] })).filter((g) => g.list.length);
  if (groups.length) {
    const gc = items.map((_, k) => colors[k]).filter((_, k) => tacks[k].length);
    cmpCharts.push(charts.fingerprint($('#cmp-fp-speed'), groups, 'speed', { title: 'Speed (kn)', colors: gc, medianOnly: true }));
    cmpCharts.push(charts.fingerprint($('#cmp-fp-heel'), groups, 'heel', { title: 'Krängung (°)', unit: '°', colors: gc, medianOnly: true }));
    const hg = groups.map((g, k) => ({ ...g, list: g.list.filter((m) => m.curve.hr) , color: gc[k] })).filter((g) => g.list.length);
    if (hg.length && $('#cmp-fp-hr')) cmpCharts.push(charts.fingerprint($('#cmp-fp-hr'), hg, 'hr', { title: 'Puls (bpm, erste Person)', colors: hg.map((g) => g.color), medianOnly: true }));
  }
  // Ladder
  if (sync) {
    const ref = sI[0], R = ref.A.P, kx = R.kx;
    const xs = [], series = sI.map(() => []);
    for (let t = t0; t <= t1; t += 2000) {
      const ir = Math.min(R.n - 1, lowerBound(ref.track.t, t)); const W = ref.A.twd[ir] * Math.PI / 180;
      const up = (it) => { const i = Math.min(it.track.t.length - 1, lowerBound(it.track.t, t)); const x = (it.track.lon[i] - R.lon0) * kx, y = (it.track.lat[i] - R.lat0) * 111320; return x * Math.sin(W) + y * Math.cos(W); };
      const u0 = up(ref); xs.push(t / 1000); sI.forEach((it, k) => series[k].push(up(it) - u0));
    }
    const lad = charts.ladderChart($('#cmp-ladder'), xs, series, sN, sC);
    cmpCharts.push(lad);
    subMap('sm-ladder', () => {
      const a = Math.max(t0, (lad.scales.x.min ?? t0 / 1000) * 1000), b = Math.min(t1, (lad.scales.x.max ?? t1 / 1000) * 1000);
      return { tracks: sI.map((it, k) => boatSeg(it, sC[k], a, b)), clips: sI.map((it, k) => ({ it, color: sC[k], name: sN[k], a, b })), info: `${fmt.time(a).slice(0, 5)}–${fmt.time(b).slice(0, 5)} · wie im Ladder-Diagramm (aufziehen = zoomen, Doppelklick = alles)` };
    });
    chartLinkSubMap(lad, 'sm-ladder', () => sI.map((it, k) => [it, sC[k]]));
    const run = () => renderSpeedTest(sI, sN, sC);
    $('#st-a').onchange = run; $('#st-b').onchange = run; $('#st-dist').onchange = (e) => { state.stDist = +e.target.value || 400; run(); };
    run();
  }
}

// ---------- Vergleich: Kartenausschnitt ↔ Zeitleisten, Zukunft grau ----------
let cmpX = null, cmpRaf = null;
const idxAt = (A, T) => Math.max(0, Math.min(A.P.n - 1, lowerBound(A.track.t, T)));
function cmpDraw() {
  const X = cmpX; if (!X || !cmpMap || X.highlight) return;
  if (X.restore) { X.restore = false; cmpMap.show(X.tracks, {}); } // nach Hervorhebung wieder alle Tracks
  const faint = [], gray = [], col = [];
  for (const b of X.tracks) {
    const A = b.A; let i0 = b.i0 ?? 0, i1 = b.i1 ?? A.P.n - 1;
    if (X.win) { if (!state.cmpOnly) faint.push({ ...b, alpha: 0.18 }); i0 = Math.max(i0, idxAt(A, X.win[0])); i1 = Math.min(i1, idxAt(A, X.win[1])); if (i1 <= i0) continue; }
    if (state.cmpFuture && X.T != null) {
      const k = Math.max(i0, Math.min(i1, idxAt(A, X.T)));
      gray.push({ ...b, colorKey: 'none', fixedColor: '#b4bdca', shade: null, alpha: 0.7, i0: k, i1 }); col.push({ ...b, i0, i1: k });
    } else col.push({ ...b, i0, i1 });
  }
  cmpMap.setTrackList([...faint, ...gray, ...col]);
}
function cmpDrawSoon() { if (!cmpRaf) cmpRaf = requestAnimationFrame(() => { cmpRaf = null; cmpDraw(); }); }
function cmpInfo(txt) {
  const el = $('#cmp-sync-info'); if (!el) return;
  const X = cmpX;
  el.textContent = txt || (state.cmpWin ? (X?.win ? `${fmt.time(X.win[0]).slice(0, 5)}–${fmt.time(X.win[1]).slice(0, 5)} im Ausschnitt` : 'ganzer Track sichtbar – Karte zoomen oder Zeitleiste aufziehen')
    : state.cmpOnly ? (X?.win ? `nur ${fmt.time(X.win[0]).slice(0, 5)}–${fmt.time(X.win[1]).slice(0, 5)} auf der Karte` : 'Zeitleiste aufziehen = nur diesen Bereich auf der Karte zeigen')
    : (state.cmpFuture ? 'Cursor auf der Zeitleiste bewegen – danach kommender Track grau' : ''));
}
// Karte → Zeitleisten: Zeitraum, in dem ein Boot im sichtbaren Ausschnitt ist; Zeiten ohne Boot im Ausschnitt grau
function cmpSyncFromMap() {
  const X = cmpX; if (!X || !state.cmpWin || !cmpMap || X.highlight || !X.tls) return;
  const bb = cmpMap.map.getBounds(), secs = [];
  for (const tr of X.tracks) {
    const A = tr.A, st = Math.max(1, Math.round(1 / A.P.dt));
    for (let i = tr.i0 ?? 0; i <= (tr.i1 ?? A.P.n - 1); i += st) if (bb.contains([A.track.lat[i], A.track.lon[i]])) secs.push(Math.round(A.track.t[i] / 1000));
  }
  X.tls.forEach((u) => (u._quietUntil = Date.now() + 250));
  if (!secs.length) { X.win = [0, 0]; X.tls.forEach((u) => (u._shade = null)); charts.setTimelineRange(X.tls[0], X.t0 / 1000, X.t1 / 1000); cmpDraw(); return cmpInfo('Kein Track im Kartenausschnitt'); }
  secs.sort((a, b) => a - b);
  const gaps = []; for (let k = 1; k < secs.length; k++) if (secs[k] - secs[k - 1] > 3) gaps.push([secs[k - 1], secs[k]]);
  const first = secs[0], last = secs[secs.length - 1], pad = Math.max(5, (last - first) * 0.02);
  const whole = first <= X.t0 / 1000 + 3 && last >= X.t1 / 1000 - 3;
  X.tls.forEach((u) => (u._shade = gaps));
  charts.setTimelineRange(X.tls[0], first - pad, last + pad, gaps);
  X.win = whole ? null : [first * 1000, last * 1000];
  cmpDraw(); cmpInfo();
}
// Zeitleiste aufgezogen → Karte zeigt diesen Zeitraum aller Boote
function cmpFromTimeline(min, max) {
  const X = cmpX; if (!X || !(state.cmpWin || state.cmpOnly) || !cmpMap || Date.now() < X.busyUntil) return;
  X.busyUntil = Date.now() + 60; X.highlight = false; X.restore = true;
  const whole = min * 1000 <= X.t0 + 2000 && max * 1000 >= X.t1 - 2000;
  X.win = whole ? null : [min * 1000, max * 1000];
  X.tls.forEach((u) => (u._shade = null));
  const b = L.latLngBounds([]);
  for (const tr of X.tracks) {
    const A = tr.A, i0 = Math.max(tr.i0 ?? 0, idxAt(A, min * 1000)), i1 = Math.min(tr.i1 ?? A.P.n - 1, idxAt(A, max * 1000)), st = Math.max(1, Math.floor((i1 - i0) / 300));
    for (let i = i0; i <= i1; i += st) b.extend([A.track.lat[i], A.track.lon[i]]);
  }
  X.mapQuietUntil = Date.now() + 500;
  if (b.isValid()) cmpMap.map.fitBounds(b, { padding: [30, 30], maxZoom: 18, animate: false });
  cmpDraw(); cmpInfo();
}
function setCmpWin(on) {
  state.cmpWin = on; localStore('cmpwin', on ? '1' : '0');
  $$('#cmp-sync-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === on));
  const X = cmpX; if (!X) return;
  if (X.highlight) { X.highlight = false; X.restore = true; }
  if (on) { cmpDraw(); cmpSyncFromMap(); }
  else {
    X.win = null; X.tls?.forEach((u) => { u._shade = null; u._quietUntil = Date.now() + 250; });
    if (X.tls) charts.setTimelineRange(X.tls[0], X.t0 / 1000, X.t1 / 1000);
    X.mapQuietUntil = Date.now() + 500; cmpMap?.show(X.tracks, { fit: true }); X.restore = false; cmpDraw();
  }
  cmpInfo();
}

// ---------- Vergleich: ausklappbare Karte je Auswertung (zeigt genau den Abschnitt der Auswertung) ----------
const subMaps = new Map();
const boatSeg = (it, color, a, b) => ({ A: it.A, colorKey: 'none', widthKey: 'none', fixedColor: color, baseWidth: 3, i0: idxAt(it.A, a), i1: idxAt(it.A, b) });
const manSeg = (it, m, color) => { const s = it.A.P.s; return { A: it.A, colorKey: 'none', widthKey: 'none', fixedColor: color, baseWidth: 4, i0: lowerBound(s, m.s - 15), i1: Math.min(it.A.P.n - 1, lowerBound(s, m.s + 30)) }; };
function subMapsReset() { for (const o of subMaps.values()) { smvClose(o); clearTimeout(o.tm); o.map?.map.remove(); o.map = null; } subMaps.clear(); }
function subMapsPause() { for (const o of subMaps.values()) smvPause(o); }
// ---- Video in der Abschnitts-Karte ----
// bestes Video eines Boots für den Abschnitt [a, b] (größte Überlappung)
function clipVideo(c) {
  let best = null, bo = 0;
  for (const v of c.it.rec.videos || []) { if (!v.duration) continue; const o = overlap(vTime(v, 0), vTime(v, v.duration), c.a, c.b); if (o > bo) { bo = o; best = v; } }
  return best;
}
function smvUpdate(o) {
  const n = o.clips.filter((c) => c.v).length, btn = o.det.querySelector('[data-smv]'), info = o.det.querySelector('.submap-vinfo');
  btn.disabled = !n && !o.vid; btn.classList.toggle('active', !!o.vid);
  btn.textContent = o.vid ? '🎬 Video schließen' : n ? `🎬 Video dazu (${n})` : '🎬 Video dazu';
  info.textContent = n ? '' : 'Kein Video zu diesem Abschnitt';
  if (o.vid) { const key = o.clips.map((c) => `${c.v?.id}|${c.a}|${c.b}`).join(';'); if (key !== o.vid.key) smvOpen(o); }
}
async function smvOpen(o) {
  smvClose(o, true);
  const clips = o.clips.filter((c) => c.v).slice(0, 4); if (!clips.length) return smvClose(o);
  const grid = o.det.querySelector('.smv-grid'), ctl = o.det.querySelector('.smv-ctl');
  const V = o.vid = { key: o.clips.map((c) => `${c.v?.id}|${c.a}|${c.b}`).join(';'), players: [], r: 0, clock: null, get playing() { return !!this.clock?.running; },
    len: Math.max(...o.clips.map((c) => (c.b - c.a) / 1000)), absolute: o.clips.every((c) => c.a === o.clips[0].a), focus: clips.length === 1 ? 0 : null };
  grid.classList.remove('focus'); o.det.querySelector('.submap-body').classList.remove('focus'); o.det.querySelector('[data-smv-all]').hidden = true;
  grid.innerHTML = clips.map((c, k) => `<div class="smv" title="${clips.length > 1 ? 'Antippen = nur dieses Video groß' : 'Antippen = Abspielen/Pause'}"><video playsinline muted preload="auto"></video><div class="video-hud" data-h="${k}"></div><div class="vmc-nov" hidden>kein Video zu diesem Zeitpunkt</div></div>`).join('');
  grid.hidden = false; ctl.hidden = false; o.det.querySelector('.submap-body').classList.add('with-vid');
  for (const [k, c] of clips.entries()) {
    const box = grid.children[k], p = { c, box, clip: new VideoClip(box.querySelector('video'), box.querySelector('.vmc-nov')) };
    const ok = await p.clip.load(c.v, videoBlob, () => { if (o.vid === V) smvShow(o, V.r, true); });
    if (o.vid !== V) { p.clip.unload(); return; } // inzwischen geschlossen
    if (!ok) box.querySelector('.vmc-nov').textContent = `Video „${c.v.name}“ ist auf diesem Gerät nicht gespeichert`;
    V.players.push(p);
  }
  const pos = ctl.querySelector('[data-smv-pos]'); pos.max = Math.round(V.len * 10) / 10;
  // Start: erster Moment, zu dem ein Video läuft
  V.r = Math.max(0, Math.min(...clips.map((c) => (vTime(c.v, 0) - c.a) / 1000)));
  smvShow(o, V.r, true); smvUpdate(o);
  subMapFit(o);
}
function smvClose(o, keepCtl = false) {
  const V = o.vid; if (!V && keepCtl) return;
  smvPause(o);
  if (V) for (const p of V.players) p.clip.unload();
  o.vid = null;
  if (!keepCtl) {
    const grid = o.det.querySelector('.smv-grid'); grid.innerHTML = ''; grid.hidden = true; grid.classList.remove('focus');
    o.det.querySelector('.smv-ctl').hidden = true; o.det.querySelector('.submap-body').classList.remove('with-vid', 'focus');
    o.map?.setCursor([]); subMapFit(o);
    if (o.clips) smvUpdate(o);
  }
}
// Zeit r (s ab Abschnittsbeginn) → Videos, Einblendungen, Boote auf der Karte
function smvCursors(o, r) {
  o.map?.setCursor(o.clips.map((c) => { const T = c.a + r * 1000, t = c.it.track.t; if (T < t[0] || T > t[t.length - 1]) return null; const i = idxAt(c.it.A, T); return { lat: c.it.track.lat[i], lon: c.it.track.lon[i], hdg: c.it.A.P.hdg[i], color: c.color }; }).filter(Boolean));
}
// Cursor der Diagramme dieser Auswertung an die Video-Stelle setzen (from = Diagramm, das gerade selbst den Cursor bewegt)
function smvChartCursor(o, r, from) {
  const V = o.vid; if (!V) return;
  o.syncing = true;
  try {
    for (const { u, rel } of o.charts) {
      if (u === from || !u.root?.isConnected || (!rel && !V.absolute)) continue;
      const x = rel ? r - 15 : (o.clips[0].a + r * 1000) / 1000, left = u.valToPos(x, 'x');
      u.setCursor({ left: left >= 0 && left <= u.bbox.width / devicePixelRatio ? left : -10, top: u.bbox.height / devicePixelRatio / 2 });
    }
  } finally { o.syncing = false; }
}
function smvShow(o, r, seek, from = null) {
  const V = o.vid; if (!V) return;
  V.r = r = Math.max(0, Math.min(V.len, r));
  const ctl = o.det.querySelector('.smv-ctl');
  ctl.querySelector('[data-smv-pos]').value = r;
  ctl.querySelector('.smv-t').textContent = V.absolute ? fmt.time(o.clips[0].a + r * 1000) : `${n1(r - 15)} s zum Manöver`;
  for (const [k, p] of V.players.entries()) {
    if (V.focus != null && k !== V.focus) { p.clip.pause(); continue; } // nur das gewählte Video
    const T = p.c.a + r * 1000;
    p.clip.show((T - vTime(p.c.v, 0)) / 1000, seek, p.c.v.duration);
    const A = p.c.it.A, i = idxAt(A, T);
    p.box.querySelector('.video-hud').innerHTML = `<b><i class="vm-dot" style="background:${p.c.color}"></i> ${esc(p.c.name)}${p.c.label ? ' · ' + p.c.label : ''}</b><br>${fmt.time(T)}<br><span class="big">${n1(A.P.sog[i])}</span> kn · VMG ${n1(Math.abs(A.vmg[i]))}`;
  }
  smvCursors(o, r);
  smvChartCursor(o, r, from);
}
// ein Video groß: nur dieses zeigen (null = wieder alle)
function smvFocus(o, k) {
  const V = o.vid; if (!V) return;
  V.focus = k;
  const grid = o.det.querySelector('.smv-grid');
  [...grid.children].forEach((b, j) => (b.hidden = k != null && j !== k));
  grid.classList.toggle('focus', k != null); o.det.querySelector('.submap-body').classList.toggle('focus', k != null);
  o.det.querySelector('[data-smv-all]').hidden = k == null || V.players.length < 2;
  const playing = V.playing; smvPause(o); smvShow(o, V.r, true); if (playing) smvPlay(o);
  subMapFit(o);
}
function smvPlay(o) {
  const V = o.vid; if (!V) return;
  if (V.r >= V.len - 0.1) smvShow(o, 0, true);
  const ctl = o.det.querySelector('.smv-ctl'), rate = +ctl.querySelector('[data-smv-rate]').value || 1;
  ctl.querySelector('[data-smv-pp]').textContent = '⏸ Pause';
  const playAll = (rt) => V.players.forEach((p, k) => { if (V.focus == null || k === V.focus) p.clip.play(rt); });
  playAll(rate);
  V.clock ||= new SyncClock((r) => { if (o.vid !== V) return V.clock.stop(); smvShow(o, r, false); playAll(); }, (len) => { smvPause(o); smvShow(o, len, true); });
  V.clock.start(V.r, rate, V.len);
}
function smvPause(o) {
  const V = o.vid; if (!V) return;
  V.clock?.stop();
  for (const p of V.players) p.clip.pause();
  const b = o.det.querySelector('[data-smv-pp]'); if (b) b.textContent = '▶ Abspielen';
}
function bindSubMapVideo(o) {
  const d = o.det;
  d.querySelector('[data-smv]').onclick = () => (o.vid ? smvClose(o) : smvOpen(o));
  d.querySelector('[data-smv-pp]').onclick = () => (o.vid?.playing ? smvPause(o) : smvPlay(o));
  d.querySelector('[data-smv-back]').onclick = () => { smvPause(o); smvShow(o, 0, true); };
  d.querySelectorAll('[data-smv-step]').forEach((b) => (b.onclick = () => { const V = o.vid; if (!V) return; const pl = V.playing; smvPause(o); smvShow(o, V.r + +b.dataset.smvStep, true); if (pl) smvPlay(o); }));
  d.querySelector('[data-smv-all]').onclick = () => smvFocus(o, null);
  d.querySelector('.smv-grid').onclick = (e) => {
    const box = e.target.closest('.smv'), V = o.vid; if (!box || !V) return;
    const k = [...box.parentNode.children].indexOf(box);
    if (V.focus == null && V.players.length > 1) smvFocus(o, k); else (V.playing ? smvPause(o) : smvPlay(o));
  };
  d.querySelector('[data-smv-pos]').oninput = (e) => { smvPause(o); smvShow(o, +e.target.value, true); };
  d.querySelector('[data-smv-rate]').onchange = () => { if (o.vid?.playing) { smvPause(o); smvPlay(o); } };
  d.addEventListener('toggle', () => { if (!d.open) smvPause(o); });
}
// get() → { tracks, info }; Karte wird erst beim Aufklappen gebaut
function subMap(id, get) {
  const det = $('#' + id); if (!det) return;
  let o = subMaps.get(id);
  if (!o || o.det !== det) {
    if (o) o.map?.map.remove();
    o = { det, map: null, get, tm: 0, clips: [], vid: null, charts: [] }; subMaps.set(id, o);
    bindSubMapVideo(o);
    if (state.subOpen.has(id)) det.open = true;
    det.addEventListener('toggle', () => {
      if (det.open) state.subOpen.add(id); else state.subOpen.delete(id);
      localStore('subopen', [...state.subOpen].join(','));
      if (det.open) subMapDraw(id);
    });
  }
  o.get = get; o.charts = [];
  subMapDraw(id);
}
function subMapDraw(id) {
  const o = subMaps.get(id); if (!o || !o.det.open || !o.det.isConnected) return;
  const r = o.get() || { tracks: [] }, el = o.det.querySelector('.submap-map');
  o.det.querySelector('.submap-info').innerHTML = r.info || '';
  o.clips = (r.clips || []).map((c) => ({ ...c, v: clipVideo(c) }));
  smvUpdate(o);
  const tracks = r.tracks.filter((t) => t.i1 > t.i0);
  el.hidden = !tracks.length; if (!tracks.length) return;
  if (!o.map) o.map = new MapView(el);
  o.map.setCursor([]);
  o.map.show(tracks, { fit: false });
  o.tracks = tracks; subMapFit(o);
}
function subMapFit(o) {
  if (!o.map || !o.tracks?.length) return;
  const tracks = o.tracks;
  clearTimeout(o.tm);
  o.tm = setTimeout(() => {
    if (!o.map || !o.det.isConnected) return;
    o.map.map.invalidateSize();
    const b = L.latLngBounds([]);
    for (const T of tracks) { const st = Math.max(1, Math.floor((T.i1 - T.i0) / 300)); for (let i = T.i0; i <= T.i1; i += st) b.extend([T.A.track.lat[i], T.A.track.lon[i]]); b.extend([T.A.track.lat[T.i1], T.A.track.lon[T.i1]]); }
    if (b.isValid()) o.map.map.fitBounds(b, { padding: [24, 24], maxZoom: 18, animate: false });
  }, 60);
}
// Diagramm (uPlot, x = Zeit in s) → Karte: Zoomen zeigt den Bereich, Finger/Maus setzt die Boote auf die Karte
// rel = true: x-Achse in s relativ zum Manöver (−15 … +30), sonst Uhrzeit in s
function chartLinkSubMap(u, id, boats, { rel = false } = {}) {
  if (!u) return;
  let tm = 0;
  subMaps.get(id)?.charts.push({ u, rel });
  if (!rel) (u.hooks.setScale ||= []).push((uu, key) => { if (key !== 'x') return; clearTimeout(tm); tm = setTimeout(() => subMapDraw(id), 150); });
  (u.hooks.setCursor ||= []).push((uu) => {
    const o = subMaps.get(id); if (!o?.map || !o.det.open || o.syncing) return;
    const k = uu.cursor.idx; if (k == null) return o.vid ? null : o.map.setCursor([]);
    const x = uu.data[0][k];
    if (o.vid) { if (!o.vid.playing && (rel || o.vid.absolute)) smvShow(o, rel ? x + 15 : (x * 1000 - o.clips[0].a) / 1000, true, uu); return; }
    if (rel) return smvCursors(o, x + 15);
    const T = x * 1000;
    o.map.setCursor(boats().map(([it, color]) => { const t = it.track.t; if (T < t[0] || T > t[t.length - 1]) return null; const i = idxAt(it.A, T); return { lat: it.track.lat[i], lon: it.track.lon[i], hdg: it.A.P.hdg[i], color }; }).filter(Boolean));
  });
}

// ---------- Wendenvergleich: je Boot ein Manöver wählen ----------
let mcCharts = [];
function renderManCompare(items, names, colors, sync) {
  const key = items.map((it) => it.rec.id).join('|');
  if (state.mcKey !== key) { state.mcKey = key; state.mc = { a: 0, b: items.length > 1 ? 1 : 0, ma: null, mb: null }; }
  const mc = state.mc, mans = (k) => items[k].A.maneuvers;
  const firstTack = (k) => { const L = mans(k); const j = L.findIndex((m) => m.type === 'tack' && !m.rounding); return j >= 0 ? j : L.length ? 0 : null; };
  // passendes Manöver des anderen Boots (gleicher Typ, zeitlich am nächsten, max. 2 min)
  const pair = (fromK, j, toK) => {
    const m = mans(fromK)[j]; if (!m || !sync || fromK === toK) return null;
    let best = null, bd = 120000; mans(toK).forEach((x, q) => { const d = Math.abs(x.t - m.t); if (x.type === m.type && d < bd) { bd = d; best = q; } }); return best;
  };
  if (mc.ma == null || !mans(mc.a)[mc.ma]) mc.ma = firstTack(mc.a);
  if (mc.mb == null || !mans(mc.b)[mc.mb]) mc.mb = pair(mc.a, mc.ma, mc.b) ?? (mc.a === mc.b ? (mans(mc.b).length > 1 ? (mc.ma + 1) % mans(mc.b).length : mc.ma) : firstTack(mc.b));
  const boatSel = (id, cur) => `<select id="${id}">${names.map((nm, k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select>`;
  const manSel = (id, k, cur) => `<select id="${id}">${mans(k).map((m, j) => `<option value="${j}" ${j === cur ? 'selected' : ''}>${m.label} ${fmt.time(m.t)} · ${n1(m.metersLost)} m</option>`).join('')}</select>`;
  const cA = colors[mc.a], cB = mc.a === mc.b ? '#f97316' : colors[mc.b];
  $('#mc-ctl').innerHTML = `<span class="swatch-dot" style="background:${cA}"></span>${boatSel('mc-a', mc.a)}${manSel('mc-ma', mc.a, mc.ma)}
    <b>gegen</b> <span class="swatch-dot" style="background:${cB}"></span>${boatSel('mc-b', mc.b)}${manSel('mc-mb', mc.b, mc.mb)}
    <button class="btn sm" id="mc-map">Auf Karte zeigen</button>`;
  const rer = () => renderManCompare(items, names, colors, sync);
  $('#mc-a').onchange = (e) => { mc.a = +e.target.value; mc.ma = firstTack(mc.a); mc.mb = null; rer(); };
  $('#mc-b').onchange = (e) => { mc.b = +e.target.value; mc.mb = pair(mc.a, mc.ma, mc.b) ?? firstTack(mc.b); rer(); };
  $('#mc-ma').onchange = (e) => { mc.ma = +e.target.value; const p = pair(mc.a, mc.ma, mc.b); if (p != null) mc.mb = p; rer(); };
  $('#mc-mb').onchange = (e) => { mc.mb = +e.target.value; rer(); };
  mcCharts.forEach(charts.destroy); mcCharts = [];
  const mA = mans(mc.a)[mc.ma], mB = mans(mc.b)[mc.mb], body = $('#mc-body');
  if (!mA || !mB) { body.innerHTML = '<p class="muted">Keine Manöver erkannt.</p>'; subMap('sm-mc', () => ({ tracks: [], info: 'Keine Manöver erkannt.' })); return; }
  const lA = `${names[mc.a]} ${fmt.time(mA.t).slice(0, 5)}`, lB = `${names[mc.b]} ${fmt.time(mB.t).slice(0, 5)}`;
  // Zeilen: [Titel, Wert, Einheit, Nachkommastellen, besser: 1 = größer, -1 = kleiner, 0 = neutral]
  const rows = manRows(mA, mB);
  const cell = (v, d, u) => Number.isFinite(v) ? n1(v, d) + u : '–';
  body.innerHTML = `<div class="mc-grid">
      <div class="table-card"><table class="data compact"><thead><tr><th></th><th style="color:${cA}">${esc(lA)}</th><th style="color:${cB}">${esc(lB)}</th><th>Differenz</th></tr></thead><tbody>
      <tr><td class="muted">Typ</td><td>${mA.label}</td><td>${mB.label}</td><td></td></tr>
      ${rows.map(([t, k, u, d, better]) => { const a = mA[k], b = mB[k], df = b - a; const cls = !better || !Number.isFinite(df) || Math.round(Math.abs(df) * 10 ** d) === 0 ? '' : (df * better > 0 ? 'gain-pos' : 'gain-neg');
        return `<tr><td class="muted">${t}</td><td>${cell(a, d, u)}</td><td>${cell(b, d, u)}</td><td class="${cls}">${Number.isFinite(df) ? (cls ? (df > 0 ? '+' : '') + n1(df, d) : '±0') + u : '–'}</td></tr>`; }).join('')}
      </tbody></table><p class="muted small">Differenz = rechts − links; grün = rechtes Manöver besser.</p></div>
      <div><div id="mc-fp-speed" class="fp"></div><div id="mc-fp-heel" class="fp"></div><div id="mc-fp-vmg" class="fp"></div></div></div>`;
  subMap('sm-mc', () => ({ tracks: [manSeg(items[mc.a], mA, cA), manSeg(items[mc.b], mB, cB)],
    clips: [{ it: items[mc.a], color: cA, name: lA, a: mA.t - 15000, b: mA.t + 30000, label: mA.label }, { it: items[mc.b], color: cB, name: lB, a: mB.t - 15000, b: mB.t + 30000, label: mB.label }], info: `${esc(lA)} und ${esc(lB)} · je 15 s davor bis 30 s danach` }));
  const groups = [{ name: lA, list: [mA] }, { name: lB, list: [mB] }];
  for (const [k, title, unit] of [['speed', 'Speed (kn)', ''], ['heel', 'Krängung (°, + = neue Leeseite)', '°'], ['vmg', 'VMG in Kursrichtung (kn)', '']]) mcCharts.push(charts.fingerprint($('#mc-fp-' + k), groups, k, { title, unit, colors: [cA, cB], medianOnly: true }));
  for (const u of mcCharts) chartLinkSubMap(u, 'sm-mc', () => [], { rel: true });
  $('#mc-map').onclick = () => {
    if (!cmpMap || farKm([items[mc.a], items[mc.b]]) > 20) return toast('Keine gemeinsame Karte (verschiedene Reviere)');
    const seg = (it, m, col) => { const s = it.A.P.s; return { A: it.A, colorKey: 'none', widthKey: 'none', fixedColor: col, baseWidth: 4, i0: lowerBound(s, m.s - 15), i1: Math.min(it.A.P.n - 1, lowerBound(s, m.s + 30)) }; };
    if (cmpX) { cmpX.highlight = true; cmpInfo('Manöver hervorgehoben – „Ganze Session“ zeigt wieder alle Tracks'); }
    cmpMap.show([seg(items[mc.a], mA, cA), seg(items[mc.b], mB, cB)], { fit: true });
    $('#cmp-map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
}

// ---------- Speedtest (Vergleich) ----------
let stChart = null;
function renderSpeedTest(items, names, colors) {
  const ia = +$('#st-a').value, ib = +$('#st-b').value, body = $('#st-body');
  charts.destroy(stChart); stChart = null;
  if (ia === ib) { body.innerHTML = '<p class="muted">Bitte zwei verschiedene Boote wählen.</p>'; subMap('sm-st', () => ({ tracks: [], info: 'Bitte zwei verschiedene Boote wählen.' })); return; }
  const r = speedTest(items[ia], items[ib], { maxDist: state.stDist || 400, minDur: 20 });
  const nA = esc(names[ia]), nB = esc(names[ib]);
  let sel = null;
  if (!r || !r.segments.length) subMap('sm-st', () => ({ tracks: [], info: 'Keine Test-Abschnitte gefunden.' }));
  if (!r || !r.segments.length) { body.innerHTML = `<p class="muted">Keine Abschnitte gefunden, in denen ${nA} und ${nB} näher als ${state.stDist || 400} m auf gleichem Kurs und Bug segeln (ohne Manöver, mind. 20 s). Abstand erhöhen?</p>`; return; }
  const g = (v, unit = ' m/min') => Number.isFinite(v) ? `<span class="${v >= 0 ? 'gain-pos' : 'gain-neg'}">${v > 0 ? '+' : ''}${n1(v, 1)}${unit}</span>` : '–';
  const box = (label, S) => S.n ? `<div class="kpi"><div class="k-label">${label} · ${S.n} Abschnitte · ${fmt.dur(S.dur)}</div><div class="k-val">${g(S.gainVmg, '')}<small>m/min</small></div>
    <div class="k-sub">${nB} ${S.gainVmg >= 0 ? 'gewinnt' : 'verliert'} gegenüber ${nA} · nach vorne ${g(S.gainFwd)} · Höhe ${g(S.gainHeight)}</div></div>` : '';
  body.innerHTML = `<div class="st-kpis">${box('Am Wind', r.up)}${box('Vor dem Wind', r.down)}</div>
    <p class="muted small">Gewinn = wie viele Meter <b>${nB}</b> pro Minute gegenüber <b>${nA}</b> gutmacht – in Windrichtung (VMG), nach vorne (Speed) und quer zum Kurs nach Luv (Höhe). Positiv / grün = ${nB} besser. Gewertet werden nur Zeiten, in denen beide nah beieinander auf gleichem Kurs und Bug segeln, ohne Manöver.</p>
    <div class="st-legend"><span><i style="background:#22c55e"></i>Vorsprung ${nB} in Windrichtung</span><span><i style="background:${colors[ib]}"></i>vorne (+) / hinten (−)</span><span><i style="background:#a855f7"></i>Luv (+) / Lee (−)</span><span class="muted">Meter relativ zu ${nA}, nur in Test-Abschnitten</span></div>
    <div id="st-chart" class="ladder"></div>
    <details class="st-segs" id="st-segs" ${localStore('stsegs') === '1' ? 'open' : ''}><summary>📋 Alle ${r.segments.length} Test-Abschnitte (Kurse) einzeln</summary>
    <div class="table-card" style="margin-top:8px"><table class="data compact" id="st-table"><thead><tr><th>Zeit</th><th>Dauer</th><th>Kurs</th><th>Abstand</th><th>Speed ${nA} | ${nB}</th><th>TWA</th><th>Krängung</th><th>VMG-Gewinn</th><th>vorne</th><th>Höhe</th></tr></thead><tbody>${
      r.segments.map((s, k) => `<tr data-s="${k}"><td>${fmt.time(s.t0).slice(0, 5)}</td><td>${Math.round(s.dur)} s</td><td><span class="pill ${s.course}">${courseName[s.course]}</span> ${s.side < 0 ? 'Stb' : 'Bb'}</td><td>${n1(s.dist, 0)} m</td>
        <td>${n1(s.sogA, 2)} | ${n1(s.sogB, 2)}</td><td>${n1(s.twaA, 0)}° | ${n1(s.twaB, 0)}°</td><td>${n1(s.heelA, 0)}° | ${n1(s.heelB, 0)}°</td><td>${g(s.gainVmg, '')}</td><td>${g(s.gainFwd, '')}</td><td>${g(s.gainHeight, '')}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted small">Zeile antippen = Abschnitt auf der Karte zeigen. Werte in m/min.</p></details>`;
  $('#st-segs').addEventListener('toggle', (e) => localStore('stsegs', e.target.open ? '1' : '0'));
  stChart = charts.ladderChart($('#st-chart'), r.xs, [r.vmg, r.fwd, r.hgt], [`${nB}: Vorsprung in Windrichtung`, 'vorne (+) / hinten (−)', 'Luv (+) / Lee (−)'], ['#22c55e', colors[ib], '#a855f7']);
  cmpCharts.push(stChart);
  const stSeg = (s) => [{ A: items[ia].A, colorKey: 'none', widthKey: 'none', fixedColor: colors[ia], baseWidth: 4, i0: s.iA[0], i1: s.iA[1] },
    { A: items[ib].A, colorKey: 'none', widthKey: 'none', fixedColor: colors[ib], baseWidth: 4, i0: s.iB[0], i1: s.iB[1] }];
  subMap('sm-st', () => {
    const stClips = (a, b) => [[ia, a, b], [ib, a, b]].map(([k]) => ({ it: items[k], color: colors[k], name: names[k], a, b }));
    if (sel != null) { const s = r.segments[sel]; return { tracks: stSeg(s), clips: stClips(s.t0, s.t0 + s.dur * 1000), info: `Abschnitt ${fmt.time(s.t0).slice(0, 5)} · ${Math.round(s.dur)} s – nochmal antippen = alle Abschnitte` }; }
    const x = stChart?.scales.x, a = (x?.min ?? -Infinity) * 1000, b = (x?.max ?? Infinity) * 1000;
    const segs = r.segments.filter((s) => s.t0 + s.dur * 1000 >= a && s.t0 <= b);
    return { tracks: segs.flatMap(stSeg), clips: segs.length ? stClips(segs[0].t0, Math.max(...segs.map((s) => s.t0 + s.dur * 1000))) : [], info: `${segs.length} von ${r.segments.length} Test-Abschnitten (wie im Diagramm; Zeile antippen = nur diesen)` };
  });
  chartLinkSubMap(stChart, 'sm-st', () => [[items[ia], colors[ia]], [items[ib], colors[ib]]]);
  $('#st-table').onclick = (e) => {
    const tr = e.target.closest('tr[data-s]'); if (!tr) return;
    const k = +tr.dataset.s;
    if (sel === k) { sel = null; tr.classList.remove('sel'); return subMapDraw('sm-st'); }
    sel = k; subMapDraw('sm-st');
    if (!cmpMap) return;
    const s = r.segments[k];
    $$('#st-table tr').forEach((x) => x.classList.toggle('sel', x === tr));
    if (cmpX) { cmpX.highlight = true; cmpInfo('Speedtest-Abschnitt hervorgehoben – „Ganze Session“ zeigt wieder alle Tracks'); }
    cmpMap.show([{ A: items[ia].A, colorKey: 'none', widthKey: 'none', fixedColor: colors[ia], baseWidth: 4, i0: s.iA[0], i1: s.iA[1] },
      { A: items[ib].A, colorKey: 'none', widthKey: 'none', fixedColor: colors[ib], baseWidth: 4, i0: s.iB[0], i1: s.iB[1] }], { fit: true });
    $('#cmp-map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
}

// ---------------- Events ----------------
function bind() {
  $$('.tabs button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('#mode-seg').onclick = (e) => { const m = e.target.closest('button')?.dataset.mode; if (m) setMode(m === 'simple'); };
  $('#home-btn').onclick = () => setView('home');
  bindNewLook();
  $('#home-body').onclick = (e) => { const g = e.target.closest('[data-go]')?.dataset.go; if (g) homeGo(g); };
  // „Was sehe ich hier?“: auf-/zugeklappt merken
  $$('details.whatis').forEach((d) => { if (localStore('wi_' + d.dataset.w) === '0') d.open = false; d.addEventListener('toggle', () => localStore('wi_' + d.dataset.w, d.open ? '1' : '0')); });
  $('#file-input').onchange = (e) => { importSafe([...e.target.files]); e.target.value = ''; };
  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === dz) dz.classList.remove('over'); }));
  document.addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files || [])].filter((x) => /\.(vkx|csv|fit|tcx|gpx|zip)$/i.test(x.name)); if (f.length) importSafe(f); else if (e.dataTransfer?.files?.length) toast('Nur .vkx, .csv, .fit, .tcx, .gpx oder .zip'); });
  $('#search').oninput = renderSessions;
  $('#session-list').onclick = (e) => {
    const card = e.target.closest('.s-card'); if (!card) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act) { if (act !== 'cmp' || e.target.tagName === 'INPUT') safe(sessionAction)(card.dataset.id, act, e.target); return; }
    openSession(card.dataset.id);
  };
  // Backup: auf iPad/Mac über das Teilen-Menü (Dateien/iCloud Drive, AirDrop), sonst Download
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 120000); /* Safari fragt vor dem Laden nach */ };
  $('#backup-btn').onclick = async () => {
    busy(true, 'Backup wird erstellt …'); let blob;
    try { blob = await exportBackup(); } catch (e) { busy(false); return toast('Backup fehlgeschlagen: ' + errText(e), 6000); }
    busy(false);
    const name = `vakaros-backup-${new Date().toISOString().slice(0, 10)}.json`;
    let file = null; try { file = new File([blob], name, { type: 'application/json' }); } catch { file = null; }
    if (!file || !navigator.canShare?.({ files: [file] })) { download(blob, name); return toast('Backup erstellt – am besten in iCloud Drive sichern'); }
    // Teilen muss direkt aus einem Antippen kommen → eigener Dialog mit „Teilen“-Knopf
    const dlg = $('#share-dlg');
    $('#share-info').textContent = `${name} · ${(blob.size / 1048576).toFixed(1).replace('.', ',')} MB · ${state.sessions.length} Sessions`;
    $('#share-go').onclick = async () => {
      try { await navigator.share({ files: [file], title: 'Vakaros-Analyse Backup' }); dlg.close(); toast('Backup geteilt'); }
      catch (e) { if (e.name !== 'AbortError') { console.warn(e); toast('Teilen nicht möglich – bitte „Herunterladen“'); } }
    };
    $('#share-dl').onclick = () => { download(blob, name); dlg.close(); toast('Backup heruntergeladen'); };
    dlg.showModal();
  };
  $('#backup-input').onchange = safe(async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    busy(true, 'Backup wird geladen …'); await nextFrame();
    const sum = (r) => [`${r.added} neu`, r.changed && `${r.changed} aktualisiert`, r.kept && `${r.kept} unverändert behalten`, r.same && `${r.same} bereits aktuell`].filter(Boolean).join(', ');
    let msg;
    try { msg = 'Backup geladen: ' + sum(await importBackup(f, async (s) => { busy(false); const m = await askRestore(s); busy(true, 'Backup wird geladen …'); return m; })); }
    catch (err) { console.error(err); msg = `Backup: ${errText(err)}${err.partial?.added || err.partial?.changed ? ` – bis dahin geladen: ${sum(err.partial)}` : ''}`; }
    state.cache.clear(); await refreshSessions(); updateStorageInfo();
    if (state.cur) { state.cur = await loadSession(state.cur.rec.id).catch(() => null); updateTabs(); setView(state.view, false); }
    busy(false); toast(msg, 9000);
  });
  $('#side-toggle').onclick = () => { $('#side').classList.toggle('collapsed'); mapView?.invalidate(); };
  $('#ladder-chk').onchange = (e) => { state.ladder = e.target.checked; renderAnalysis(false); };
  $('#man-list').onclick = (e) => { const it = e.target.closest('.man-item'); if (it) selectManeuver(state.cur.A.maneuvers[+it.dataset.k]); };
  $('#legs').onclick = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) { const i = +tr.dataset.i; setCursor(i, 'map'); mapView.zoomTo(state.cur.A.track.lat[i], state.cur.A.track.lon[i], 15); } };
  $('#play-btn').onclick = togglePlay;
  $('#man-topflop').onclick = (e) => {
    const b = e.target.closest('button[data-tf]'); if (!b) return;
    const m = state.cur.A.maneuvers[+b.dataset.k];
    if (b.dataset.tf === 'map') { setView('map'); selectManeuver(m); }
    else if (b.dataset.tf === 'play') replayManeuver(m);
    else if (b.dataset.tf === 'video') playManeuverVideo(m);
  };
  bindVideo();
  $('#sync-seg').onclick = (e) => { const s = e.target.closest('button')?.dataset.s; if (s) setSync(s === '1'); };
  $('#man-filter').onclick = (e) => { if (e.target.dataset.f) { state.manFilter = e.target.dataset.f; renderManeuvers(); } };
  $('#man-rounding').onchange = (e) => { state.manRounding = e.target.checked; renderManeuvers(); };
  $('#man-table').onclick = (e) => {
    const th = e.target.closest('th[data-k]'); if (th) { const k = th.dataset.k; state.manSortDir = state.manSort === k ? -(state.manSortDir || 1) : 1; state.manSort = k; return renderManeuvers(); }
    const tr = e.target.closest('tr[data-k]'); if (!tr) return;
    const m = state.cur.A.maneuvers[+tr.dataset.k];
    if (e.target.dataset.map) { setView('map'); selectManeuver(m); } else if (e.target.dataset.video) playManeuverVideo(m); else selectManeuver(m);
  };
  $('#hr-input').onchange = safe(async (e) => {
    const picked = [...e.target.files]; e.target.value = ''; const target = state.attachTarget; state.attachTarget = null;
    const { files, msgs } = await expandZips(picked, target && state.sessions.find((s) => s.id === target)); for (const f of files) { busy(true, `Lese ${f.name} …`); await nextFrame(); try { msgs.push(await attachFitness(f, target)); } catch (err) { msgs.push(`${f.name}: ${errText(err)}`); } state.sessions = await db.list(); }
    busy(false); await refreshSessions(); toast(msgs.join(' · '), 7000); state.cache.clear();
    if (state.cur && (!target || state.cur.rec.id === target)) { state.cur = await loadSession(state.cur.rec.id); setView(state.view, false); }
  });
  $('#fit-attach').onclick = () => { state.attachTarget = state.cur?.rec.id; $('#hr-input').click(); };
  $('#fit-body').onclick = (e) => { const rm = e.target.closest('[data-rm]'); if (rm) return safe(removeExtra)(rm.dataset.rm); const mv = e.target.closest('[data-mv]'); if (mv) return safe(moveExtra)(mv.dataset.mv); const dt = e.target.closest('[data-dt]'); if (dt) return safe(detachExtra)(dt.dataset.dt); const cr = e.target.closest('[data-crew]'); if (cr) return safe(joinCrew)(cr.dataset.crew); const tr = e.target.closest('tr[data-i]'); if (tr) { setView('map'); setCursor(+tr.dataset.i, 'map'); mapView.zoomTo(state.cur.A.track.lat[+tr.dataset.i], state.cur.A.track.lon[+tr.dataset.i], 15); } };
  $('#psel-tl-toggle').onclick = () => { state.pTlOpen = !state.pTlOpen; localStore('ptlopen', state.pTlOpen ? '1' : '0'); if (state.cur) renderPolar(); };
  $('#psel-list').onclick = (e) => { const cu = e.target.closest('button[data-cu]'); if (cu && state.cur) { state.cur.pcust.splice(+cu.dataset.cu, 1); return renderPolar(); } const b = e.target.closest('button[data-s]'); const c = state.cur; if (!b || !c?.secs) return; const k = +b.dataset.s; c.psel.has(k) ? c.psel.delete(k) : c.psel.add(k); renderPolar(); };
  $('#psel-quick').onclick = (e) => {
    const md = e.target.closest('button[data-m]')?.dataset.m;
    if (md) { state.pselMode = md; localStore('pselmode', md); return renderPolar(); }
    const q = e.target.closest('button[data-q]')?.dataset.q, c = state.cur; if (!q || !c?.secs) return;
    c.psel = new Set(q === 'all' ? [] : c.secs.map((s, k) => (s.course === q ? k : -1)).filter((k) => k >= 0));
    if (q === 'all') c.pcust = [];
    if (q !== 'all' && !c.psel.size) toast(q === 'up' ? 'Keine Kreuz erkannt' : 'Kein Vorwind erkannt');
    renderPolar();
  };
  $('#scatter-seg').onclick = (e) => { if (e.target.dataset.c) { state.scatterCourse = e.target.dataset.c; renderPolar(); } };
  $('#compare-pick').onchange = (e) => { const id = e.target.dataset.id; if (!id) return; e.target.checked ? state.compare.add(id) : state.compare.delete(id); saveCompare(); renderSessions(); renderCompare(); };
  $('#theme-btn').onclick = () => { const r = document.documentElement; const t = r.dataset.theme === 'light' ? 'dark' : 'light'; r.dataset.theme = t; localStore('theme', t); setView(state.view, false); };
  window.addEventListener('resize', () => { if (state.view === 'polar') renderPolar(); });
}

// ---------- Beste / schwächste Manöver ----------
function manNotes(m, list, good) {
  const md = (k) => helpers.median(list.map((x) => x[k]));
  const out = [], f0 = (v) => n1(v, 0), f1 = (v) => n1(v, 1);
  const chk = (k, th, badTxt, goodTxt, fmtv, unit) => {
    const v = m[k], M = md(k); if (!Number.isFinite(v) || !Number.isFinite(M)) return;
    const d = v - M, lim = th ?? Math.abs(M) * 0.25;
    if (!good && d > lim && badTxt) out.push(`${badTxt} (${fmtv(v)}${unit} statt ${fmtv(M)}${unit})`);
    if (good && d < -lim && goodTxt) out.push(`${goodTxt} (${fmtv(v)}${unit} statt ${fmtv(M)}${unit})`);
  };
  chk('dropPct', 8, 'starker Speed-Einbruch', 'wenig Speed verloren', f0, ' %');
  chk('t90', null, 'langsam wieder auf Speed', 'schnell wieder auf Speed', f1, ' s');
  if (m.type === 'tack') chk('angle', 8, 'zu weit gedreht – zu tief aus der Wende', null, f0, '°');
  if (Number.isFinite(m.overshoot)) chk('overshoot', 4, 'Krängung überschießt', 'stabile Krängung', f0, '°');
  if (good && Number.isFinite(m.metersLost) && m.metersLost < 0) out.push('besser als dein Ø-VMG – Gewinn durch das Manöver');
  return out.slice(0, 3);
}
function renderTopFlop(list, sorted) {
  const el = $('#man-topflop'); const n = sorted.length;
  if (n < 2) { el.innerHTML = ''; return; }
  const A = state.cur.A, k = Math.min(3, Math.floor(n / 2));
  const card = (m, good) => `<div class="tf-card ${good ? 'good' : 'bad'}">
      <div class="tf-head"><span class="dot ${m.rounding ? 'round' : m.type}"></span><b>${m.label} ${fmt.time(m.t).slice(0, 5)}</b><span class="loss ${lossClass(m.metersLost)}">${n1(m.metersLost)} m</span></div>
      <div class="tf-sub">∠ ${n1(m.angle, 0)}° · ${n1(m.vIn)} → ${n1(m.vMin)} kn · 90 % nach ${n1(m.t90)} s${Number.isFinite(m.overshoot) ? ` · Überschießen ${n1(m.overshoot, 0)}°` : ''}</div>
      <div class="tf-why">${manNotes(m, sorted, good).map((t) => `<div>${t}</div>`).join('') || '<div class="muted">im Rahmen deines Durchschnitts</div>'}</div>
      <div class="tf-act"><button class="btn sm" data-tf="map" data-k="${A.maneuvers.indexOf(m)}">Karte</button><button class="btn sm" data-tf="play" data-k="${A.maneuvers.indexOf(m)}">▶ Abspielen</button>${videoCovering(m.t) ? `<button class="btn sm" data-tf="video" data-k="${A.maneuvers.indexOf(m)}">🎬 Video</button>` : ''}</div></div>`;
  el.innerHTML = `<div><h3>🏆 Beste ${k}</h3><div class="tf-list">${sorted.slice(0, k).map((m) => card(m, true)).join('')}</div></div>
    <div><h3>⚠️ Schwächste ${k}</h3><div class="tf-list">${sorted.slice(-k).reverse().map((m) => card(m, false)).join('')}</div></div>`;
}

// ---------- Video ----------
let vClipMain = null, vMap = null, vtl = null, vRaf = null, vCur = null, vLastTl = 0, vBase = null, vLastTrack = { i: -1, t: 0 };
const videoMem = new Map(); // nicht dauerhaft gespeicherte Videos (Speicher voll): nur bis zum Schließen der App
const vEl = () => $('#video-el');
// Datei-Schlüssel eines Videos: in eine andere Session übernommene Videos verweisen auf dieselbe Datei (kein zweites Mal speichern)
const vKey = (v) => v.blobId || v.id;
async function videoBlob(v) {
  let blob = videoMem.get(vKey(v));
  if (!blob && v.stored !== false) { try { blob = (await db.getVideo(vKey(v)))?.blob; } catch (e) { console.warn(e); } }
  return blob;
}
// Datei nur löschen, wenn keine Session mehr darauf verweist
async function dropVideoFile(key) {
  const list = await db.list();
  if (list.some((s) => (s.videos || []).some((x) => vKey(x) === key))) return;
  await db.removeVideo(key).catch(() => {}); videoMem.delete(key);
}
const vTime = (v, sec) => v.start + (v.offsetSec || 0) * 1000 + sec * 1000;
function videoCovering(t) { return (state.cur?.rec.videos || []).find((v) => v.duration && t >= vTime(v, 0) && t <= vTime(v, v.duration)); }
const vClip = () => (vClipMain ||= new VideoClip(vEl()));
function unloadMainVideo() { vCur = null; vClip().unload(); }
function pauseVideo() { const e = vEl(); if (e && !e.paused) e.pause(); stopVideoLoop(); if (typeof vmc !== 'undefined' && vmc.playing) vmcPause(); }

function probeDuration(file) {
  return new Promise((res) => {
    const el = document.createElement('video'), url = URL.createObjectURL(file);
    const done = (d) => { URL.revokeObjectURL(url); res(Number.isFinite(d) ? d : 0); };
    el.preload = 'metadata'; el.onloadedmetadata = () => done(el.duration); el.onerror = () => done(0); setTimeout(() => done(0), 8000); el.src = url;
  });
}

const sameVideo = (v, f, start) => v.name === f.name && v.size === f.size && (v.start == null || start == null || Math.abs(v.start - start) < 2000);
async function addVideos(files, all = false) {
  const c = state.cur; if (!files.length || (!all && !c)) return;
  const msgs = [], skipped = [], done = [];
  for (const f of files) {
    busy(true, `Lese ${f.name} …`); await nextFrame();
    try {
      const m = await videoMeta(f);
      if (m.unsupported) { msgs.push(`${f.name}: ${m.unsupported}`); continue; }
      // schon vorhanden? Nicht noch einmal speichern (oft mehrere GB) – nur die Datei nachreichen, falls sie auf diesem Gerät fehlt
      const own = state.sessions.find((s) => s.id === c?.rec.id && (s.videos || []).some((v) => sameVideo(v, f, m.start)));
      const dup = own || (all && state.sessions.find((s) => (s.videos || []).some((v) => sameVideo(v, f, m.start))));
      if (dup) {
        const v = dup.videos.find((x) => sameVideo(x, f, m.start)), missing = !(await db.hasVideo(vKey(v)));
        if (missing) await storeVideo(dup.id, { ...v }, f);
        done.push({ id: v.id, sid: dup.id }); msgs.push(`🎬 ${f.name}: ${missing ? 'Datei nachgetragen' : 'schon vorhanden'} („${boatName(dup)}“)`); continue;
      }
      const duration = m.duration || await probeDuration(f);
      // Ziel-Session: die aktuelle oder (bei „Alle Videos“) die, deren Zeitraum die Aufnahme am besten abdeckt
      let sid = c?.rec.id, S = c?.A.summary, fix = S ? hourFix(m, duration, S.start, S.end) : 0, also = [];
      if (all) {
        let hits = [];
        for (const fx of plausibleFixes(m)) {
          hits = state.sessions.filter((s) => s.summary && m.start).map((s) => ({ s, fx, ov: videoOverlap(m, duration, fx, s.summary.start, s.summary.end) })).filter((h) => h.ov > 0).sort((x, y) => y.ov - x.ov);
          if (hits.length) break;
        }
        if (!hits.length) { skipped.push(`${f.name} (${m.start ? fmt.date(m.start) + ' ' + fmt.time(m.start + (plausibleFixes(m)[0] || 0) * 1000).slice(0, 5) : 'ohne Zeit'})`); continue; }
        const top = hits.filter((h) => h.ov >= hits[0].ov * 0.95), pick = top.find((h) => h.s.id === c?.rec.id) || top[0];
        sid = pick.s.id; S = pick.s.summary; fix = pick.fx; also = top.filter((h) => h !== pick).map((h) => boatName(h.s));
      }
      const v = { id: newId(), name: f.name, size: f.size, type: f.type, start: m.start, duration, offsetSec: fix, source: m.source, make: m.make, stored: true, added: Date.now() };
      busy(true, `Speichere ${f.name} (${Math.round(f.size / 1048576)} MB) …`); await nextFrame();
      const rec = await storeVideo(sid, v, f);
      done.push({ id: v.id, sid });
      const ov = overlap(vTime(v, 0), vTime(v, duration || 1), S.start, S.end);
      msgs.push(`🎬 ${f.name}${all ? ` → ${boatName(rec)}` : ''}: ${ov > 0 ? `${fmt.time(vTime(v, 0)).slice(0, 5)}–${fmt.time(vTime(v, duration)).slice(0, 5)}` : 'liegt außerhalb der Session – bitte „Synchronisieren“'}${fix ? ` (Kamera-Uhr um ${offText(fix)} korrigiert)` : ''}${also.length ? ` – zeitgleich auch ${also.join(', ')}: falls falsch, dort hinzufügen` : ''}${v.stored ? '' : ' – Speicher voll, Video nur bis zum Schließen verfügbar'}`);
    } catch (e) { console.error(e); msgs.push(`${f.name}: ${errText(e)}`); }
    state.sessions = await db.list();
  }
  busy(false);
  if (skipped.length) msgs.push(`⚠️ Keine passende Session für: ${skipped.join(', ')} – Track noch nicht importiert oder Kamera-Uhr falsch (dann die Session öffnen und „＋ Video hinzufügen“)`);
  await refreshSessions(); updateStorageInfo();
  if (msgs.length) toast(msgs.join(' · '), 10000);
  const here = done.filter((d) => d.sid === c?.rec.id).at(-1), last = here || done.at(-1);
  if (last) state.videoId = last.id;
  if (last && !here && c) return openSession(last.sid, 'video');
  if (state.cur) renderVideo();
}
// ---------- Kamera-Versatz für den ganzen Tag: geht die Kamera-Uhr falsch, dann bei allen Clips gleich ----------
// Kandidaten: alle anderen Clips (eindeutige Dateien) aus Sessions desselben Tages
function offsetCandidates(v, sid) {
  const day = dayOf(vTime(v, 0)), seen = new Map(), key = vKey(v);
  for (const s of state.sessions) {
    if (!s.start || dayOf(s.start) !== day) continue;
    for (const x of s.videos || []) { const k = vKey(x); if (k === key) continue; const e = seen.get(k) || { x, sessions: [], same: false }; e.sessions.push(s); if (s.id === sid) e.same = true; seen.set(k, e); }
  }
  // vorausgewählt: gleiche Kamera-Marke und dasselbe Boot (andere Boote haben meist eine eigene Kamera)
  return [...seen.values()].map((e) => ({ ...e, pre: e.same && (e.x.make || '') === (v.make || '') })).sort((a, b) => vTime(a.x, 0) - vTime(b.x, 0));
}
async function offerOffsetAll(v, sid, auto = false) {
  const list = offsetCandidates(v, sid);
  if (!list.length) { if (!auto) toast('An diesem Tag gibt es keine weiteren Clips'); return; }
  if (auto && !list.some((e) => e.pre)) return; // nach dem Synchronisieren nur fragen, wenn es Clips derselben Kamera gibt
  const off = v.offsetSec || 0, dlg = $('#voff-dlg');
  $('#voff-text').textContent = `„${v.name}“ hat jetzt den Versatz ${off >= 0 ? '+' : '−'}${Math.abs(off) < 60 ? n1(Math.abs(off)) + ' s' : offText(Math.abs(off))}. Geht die Uhr dieser Kamera falsch, dann bei allen ihren Clips gleich – für welche Clips übernehmen? (Vorausgewählt: gleiche Kamera, gleiches Boot)`;
  $('#voff-list').innerHTML = list.map((e, j) => `<label class="vday-row"><input type="checkbox" data-oj="${j}" ${e.pre ? 'checked' : ''}>
    <span class="vday-main"><b>${esc(e.x.name)}</b><span class="muted small">${fmt.time(vTime(e.x, 0)).slice(0, 5)} · ${e.x.make || 'Kamera unbekannt'} · ${e.sessions.map((s) => esc(boatName(s))).join(', ')} · bisher ${e.x.offsetSec ? (e.x.offsetSec > 0 ? '+' : '−') + (Math.abs(e.x.offsetSec) < 60 ? n1(Math.abs(e.x.offsetSec)) + ' s' : offText(Math.abs(e.x.offsetSec))) : 'kein Versatz'}</span></span></label>`).join('');
  dlg.returnValue = ''; dlg.showModal();
  await new Promise((res) => dlg.addEventListener('close', res, { once: true }));
  if (dlg.returnValue !== 'ok') return;
  const keys = new Set([...$('#voff-list').querySelectorAll('input:checked')].map((i) => vKey(list[+i.dataset.oj].x)));
  if (!keys.size) return;
  let n = 0;
  for (const s of state.sessions) {
    if (!(s.videos || []).some((x) => keys.has(vKey(x)))) continue;
    const rec = await db.update(s.id, (r) => ({ videos: (r.videos || []).map((x) => (keys.has(vKey(x)) ? { ...x, offsetSec: off } : x)) }));
    if (rec) { n++; syncVideos(rec); }
  }
  state.sessions = await db.list(); await refreshSessions();
  if (state.view === 'video') { updateVideoInfo(); onVideoTime(); }
  toast(`Versatz für ${keys.size} Clip${keys.size === 1 ? '' : 's'} in ${n} Session${n === 1 ? '' : 's'} übernommen`);
}

// ---------- Videos dieses Tages: alle Videos der Sessions vom selben Tag, per Haken in diese Session übernehmen ----------
const dayOf = (ms) => new Date(ms).toDateString();
function dayVideos() {
  const c = state.cur; if (!c) return [];
  const day = dayOf(c.A.summary.start), seen = new Map();
  for (const s of state.sessions) {
    if (!s.start || dayOf(s.start) !== day) continue;
    for (const v of s.videos || []) { const k = vKey(v); if (!seen.has(k) || !v.blobId) seen.set(k, { v, s }); } // Original bevorzugen
  }
  return [...seen.values()].sort((a, b) => vTime(a.v, 0) - vTime(b.v, 0));
}
function renderDayVideos() {
  const c = state.cur, box = $('#vday-list'); if (!c) return;
  const S = c.A.summary, list = dayVideos(), mine = new Set((c.rec.videos || []).map(vKey));
  $('#vday-text').textContent = `${fmt.date(S.start)} · ${list.length} Video${list.length === 1 ? '' : 's'} in den Sessions dieses Tages. Haken = läuft in „${boatName(c.rec)}“ (Datei wird nicht kopiert).`;
  box.innerHTML = list.length ? list.map(({ v, s }) => {
    const k = vKey(v), a = vTime(v, 0), e = vTime(v, v.duration || 0), ov = overlap(a, e || a + 1, S.start, S.end) > 0;
    const from = s.id === c.rec.id ? 'diese Session' : boatName(s);
    return `<label class="vday-row ${ov ? '' : 'out'}"><input type="checkbox" data-vk="${esc(k)}" ${mine.has(k) ? 'checked' : ''}>
      <span class="vday-main"><b>${esc(v.name)}</b><span class="muted small">${fmt.time(a).slice(0, 5)}–${v.duration ? fmt.time(e).slice(0, 5) : '?'} · ${v.duration ? fmt.dur(v.duration) : '–'}${v.size ? ` · ${Math.round(v.size / 1048576)} MB` : ''} · aus ${esc(from)}${ov ? '' : ' · ⚠️ außerhalb dieser Session'}</span></span>
      ${mine.has(k) ? `<button class="btn sm" type="button" data-vplay="${esc(k)}" title="Dieses Video jetzt abspielen">▶</button>` : ''}</label>`;
  }).join('') : '<p class="muted">An diesem Tag wurden noch keine Videos hochgeladen.</p>';
}
async function toggleDayVideo(key, on) {
  const c = state.cur; if (!c) return;
  const src = dayVideos().find((x) => vKey(x.v) === key); if (!src) return;
  if (on) {
    if ((c.rec.videos || []).some((x) => vKey(x) === key)) return;
    const v = { ...src.v, id: newId(), blobId: key, linkedFrom: src.s.id, added: Date.now() };
    syncVideos(await db.update(c.rec.id, (r) => ({ videos: [...(r.videos || []), v] })));
    state.videoId = v.id;
  } else {
    const v = (c.rec.videos || []).find((x) => vKey(x) === key); if (!v) return;
    if (vCur && vKey(vCur) === key) { pauseVideo(); unloadMainVideo(); state.videoId = null; }
    syncVideos(await db.update(c.rec.id, (r) => ({ videos: (r.videos || []).filter((x) => x.id !== v.id) })));
    await dropVideoFile(key);
  }
  state.sessions = await db.list();
  await refreshSessions(); updateStorageInfo(); renderVideo(); renderDayVideos();
}
function bindDayVideos() {
  const dlg = $('#vday-dlg');
  $('#video-day-btn').onclick = () => { if (!state.cur) return; renderDayVideos(); dlg.showModal(); };
  $('#vday-list').onchange = safe(async (e) => { const k = e.target.dataset.vk; if (k != null) await toggleDayVideo(k, e.target.checked); });
  $('#vday-list').onclick = (e) => {
    const b = e.target.closest('[data-vplay]'); if (!b) return; e.preventDefault();
    const v = (state.cur?.rec.videos || []).find((x) => vKey(x) === b.dataset.vplay); if (!v) return;
    state.videoId = v.id; dlg.close(); renderVideo();
  };
  $('#video-input-all').addEventListener('change', () => dlg.open && dlg.close());
}

// Video-Datei speichern und in der Session eintragen – immer beides, damit nie eine unsichtbare Datei den Speicher füllt
async function storeVideo(sid, v, f) {
  v.stored = true;
  try { await db.putVideo({ id: vKey(v), sessionId: sid, blob: f }); } catch (e) { console.warn(e); v.stored = false; videoMem.set(vKey(v), f); }
  let rec;
  try { rec = await db.update(sid, (r) => { const l = r.videos || []; return { videos: l.some((x) => x.id === v.id) ? l.map((x) => (x.id === v.id ? { ...x, stored: v.stored } : x)) : [...l, v] }; }); }
  catch (e) { if (v.stored && !v.blobId) await db.removeVideo(v.id).catch(() => {}); throw e; }
  syncVideos(rec);
  return rec;
}
// Video-Liste der offenen Session auf den gespeicherten Stand bringen
function syncVideos(rec) {
  if (!rec) return;
  state.cache.delete(rec.id);
  if (state.cur?.rec.id === rec.id) { state.cur.rec.videos = rec.videos.map((x) => ({ ...x })); if (vCur) vCur = state.cur.rec.videos.find((x) => x.id === vCur.id) || vCur; }
}
// Einzelne Angaben eines Videos ändern (Versatz, Dauer …) und speichern – anhand der ID, nicht des Objekts:
// nach erneutem Öffnen der Session gibt es neue Objekte, Änderungen am alten gingen sonst verloren.
async function patchVideo(id, patch) {
  const c = state.cur; if (!c) return;
  syncVideos(await db.update(c.rec.id, (r) => ({ videos: (r.videos || []).map((x) => (x.id === id ? { ...x, ...patch } : x)) })));
}

async function renderVideo() {
  const c = state.cur; if (!c) return;
  const vids = c.rec.videos || [], A = c.A;
  $('#video-empty').hidden = !!vids.length; $('#video-stage').hidden = !vids.length;
  $('.video-info').hidden = !vids.length; $('#video-del').hidden = !vids.length; $('#video-sync-btn').hidden = !vids.length;
  $('#video-select').hidden = !vids.length; $('#video-rate').hidden = !vids.length;
  $('#video-select').innerHTML = vids.map((v) => `<option value="${esc(v.id)}">${esc(v.name)} · ${fmt.time(vTime(v, 0)).slice(0, 5)} · ${fmt.dur(v.duration)}</option>`).join('');
  if (!vMap) {
    vMap = new MapView($('#video-map'), { onPick: ({ index, maneuver, A: PA }) => (PA && PA !== state.cur?.A ? videoPickTime(PA.track.t[index]) : videoPick(maneuver ? maneuver.idx : index)) });
    vMap.map.on('moveend', () => { if (!(vQuietUntil > Date.now())) videoSyncFromMap(); });
  }
  const fresh = vMap._A !== A; vMap._A = A;
  vBase = { A, colorKey: state.color, widthKey: 'none', baseWidth: 3 };
  vMap.show([vBase], { fit: fresh, maneuvers: A.maneuvers }); // berechnet vBase.colorRange
  vLastTrack = { i: -1, t: 0 }; vOnlyKey = '';
  vMap.invalidate();
  if (!vtl || vtl._A !== A) {
    charts.destroy(vtl);
    vtl = charts.timeline($('#video-timeline'), A, { onRange: videoFromTimeline, onTap: (x) => videoPickTime(x * 1000) }); vtl._A = A;
  }
  $('#video-sync-man').innerHTML = '<option value="">– Manöver wählen –</option>' + A.maneuvers.map((m, k) => `<option value="${k}">${m.label} ${fmt.time(m.t)}</option>`).join('');
  $$('#video-win-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === state.vWin));
  renderVideoBoats();
  vManKey = null; if (!vids.length) $('#video-man').hidden = true;
  // Vergleich gehört zur Session, in der er geöffnet wurde: nach Sessionwechsel, neuer Auswertung oder Löschen schließen
  if (vmc.open && (!vids.length || vmc.forA !== A || !vmc.slots.every((s) => state.sessions.some((x) => x.id === s.c.rec.id)))) closeVideoCompare(false);
  if (state.vWin) setTimeout(videoSyncFromMap, 300);
  if (!vids.length) { vCur = null; vClip().free(); return; }
  const v = vids.find((x) => x.id === state.videoId) || vids[0];
  $('#video-select').value = v.id;
  await loadVideo(v);
}

async function loadVideo(v) {
  const el = vEl();
  if (vCur?.id === v.id && vClip().loaded) { vCur = v; updateVideoInfo(); applyPendingSeek(); return; }
  stopVideoLoop(); vCur = v; state.videoId = v.id;
  const ok = await vClip().load(v, videoBlob, () => {
    if (!v.duration && Number.isFinite(el.duration)) { v.duration = vCur.duration = el.duration; patchVideo(v.id, { duration: el.duration }).catch(console.warn); } applyPendingSeek(); onVideoTime(); updateVideoInfo(); });
  if (ok === null) return; // inzwischen anderes Video gewählt
  $('#video-missing').hidden = ok;
  if (ok) el.playbackRate = +$('#video-rate').value || 1;
  updateVideoInfo();
}

function updateVideoInfo() {
  const v = vCur, c = state.cur; if (!v || !c) return;
  const S = c.A.summary;
  $('#video-sync-info').textContent = `Video ${fmt.time(vTime(v, 0))}–${fmt.time(vTime(v, v.duration || 0))} · ${v.make ? v.make + ' · ' : ''}Zeit aus: ${v.source || '–'}${v.offsetSec ? ` · Versatz ${v.offsetSec > 0 ? '+' : '−'}${offText(v.offsetSec)}` : ''}`;
  if (vtl) { if (state.vWin) videoSyncFromMap(); else charts.setTimelineRange(vtl, null, null, vNoVideo()); }
}

// ---------- Video: Zeitleiste ↔ Kartenausschnitt ----------
let vQuietUntil = 0;
function vNoVideo() { // Zeiten ohne Video (grau)
  const v = vCur, S = state.cur?.A.summary; if (!v || !S) return [];
  return [[S.start / 1000, vTime(v, 0) / 1000], [vTime(v, v.duration || 0) / 1000, S.end / 1000]];
}
function videoWinInfo(txt) { const el = $('#video-win-info'); if (el) el.textContent = txt || 'Zeitleiste oder Karte antippen = Video springt dorthin · grau = kein Video'; }
// Karte → Zeitleisten: Zeitraum, in dem ein Boot im Ausschnitt ist (beim Abspielen nicht – die Karte folgt dann dem Boot)
function videoSyncFromMap() {
  const c = state.cur; if (!state.vWin || !c || !vtl || !vMap || state.view !== 'video' || !vEl().paused) return;
  const bb = vMap.map.getBounds(), secs = [];
  for (const A of [c.A, ...vOth.map((o) => o.c.A)]) {
    const st = Math.max(1, Math.round(1 / A.P.dt));
    for (let i = 0; i < A.P.n; i += st) if (bb.contains([A.track.lat[i], A.track.lon[i]])) secs.push(Math.round(A.track.t[i] / 1000));
  }
  vOthTl.forEach((u) => (u._quietUntil = Date.now() + 250));
  if (!secs.length) { charts.setTimelineRange(vtl, null, null, vNoVideo()); return videoWinInfo('🔗 Kein Track im Kartenausschnitt'); }
  secs.sort((a, b) => a - b);
  const gaps = []; for (let k = 1; k < secs.length; k++) if (secs[k] - secs[k - 1] > 3) gaps.push([secs[k - 1], secs[k]]);
  const first = secs[0], last = secs[secs.length - 1], pad = Math.max(5, (last - first) * 0.02), S = c.A.summary;
  const whole = first <= S.start / 1000 + 3 && last >= S.end / 1000 - 3;
  vOthTl.forEach((u) => (u._shade = gaps));
  charts.setTimelineRange(vtl, first - pad, last + pad, [...vNoVideo(), ...gaps]);
  videoWinInfo(whole ? '🔗 ganzer Track sichtbar – Karte zoomen oder Zeitleiste aufziehen' : `🔗 ${fmt.time(first * 1000).slice(0, 5)}–${fmt.time(last * 1000).slice(0, 5)} im Kartenausschnitt`);
}
// Zeitleiste aufgezogen → Karte zeigt diesen Zeitraum
function videoFromTimeline(min, max) {
  const c = state.cur; if (!state.vWin || !c || !vMap) return;
  const A = c.A, n = A.P.n, i0 = Math.max(0, Math.min(n - 1, lowerBound(A.track.t, min * 1000))), i1 = Math.max(i0, Math.min(n - 1, lowerBound(A.track.t, max * 1000) - 1));
  vQuietUntil = Date.now() + 500;
  vMap.fitRange(A, i0, i1);
  vOthTl.forEach((u) => (u._shade = null)); vtl._shade = vNoVideo();
  const whole = i0 <= 1 && i1 >= n - 2;
  videoWinInfo(whole ? '🔗 ganze Session' : `🔗 ${fmt.time(A.track.t[i0]).slice(0, 5)}–${fmt.time(A.track.t[i1]).slice(0, 5)} auf der Karte`);
}
function setVideoWin(on) {
  state.vWin = on; localStore('vwin', on ? '1' : '0');
  $$('#video-win-seg button').forEach((b) => b.classList.toggle('active', (b.dataset.s === '1') === on));
  if (on) videoSyncFromMap();
  else { vOthTl.forEach((u) => (u._shade = null)); charts.setTimelineRange(vtl, null, null, vNoVideo()); videoWinInfo(); }
}

function onVideoTime() {
  const v = vCur, c = state.cur, el = vEl(); if (!v || !c || !vMap || vBase?.A !== c.A) return; // Session gewechselt, Karte noch nicht neu gezeichnet
  const T = vTime(v, el.currentTime || 0), t = c.A.track.t, A = c.A, P = A.P;
  const hud = $('#video-hud');
  if (T < t[0] || T > t[t.length - 1]) { videoTrackUntil(T < t[0] ? 0 : P.n - 1, true); hud.innerHTML = `<b>${fmt.time(T)}</b><br><span style="opacity:.8">außerhalb der Session</span>`; return; }
  const i = Math.min(P.n - 1, lowerBound(t, T));
  videoTrackUntil(i, el.paused);
  const others = videoOthersAt(T), curs = videoCursors(i, others);
  vMap.setCursor(curs);
  if (!el.paused) vMap.keepInView(curs); // beim Abspielen alle Boote im Bild halten – nicht nur das eigene
  updateVideoMan(T);
  const now = performance.now(); if (now - vLastTl > 150 && !state.vSync) { vLastTl = now; charts.setTimelineCursor(vtl, i); }
  const twa = A.twa[i];
  hud.innerHTML = `<b>${fmt.time(T)}</b><br><span class="big">${n1(P.sog[i])}</span> kn · VMG ${n1(Math.abs(A.vmg[i]))}<br>${hasHeel(c) ? `Krängung ${n1(Math.abs(P.heel[i]), 0)}° · ` : ''}TWA ${n1(Math.abs(twa), 0)}° ${twa < 0 ? 'Stb' : 'Bb'}${A.bio.map((b) => `<br>❤️ ${esc(b.label)} ${n1(b.hr[i], 0)}`).join('')}${others.map(({ o, j }) => `<br><span style="color:${o.color}">●</span> ${esc(o.name)} ${n1(o.c.A.P.sog[j])} kn · VMG ${n1(Math.abs(o.c.A.vmg[j]))}`).join('')}`;
}
// weitere Boote zum Zeitpunkt T: [{ o, j }] (nur solange deren Aufzeichnung läuft)
function videoOthersAt(T) {
  return vOth.map((o) => { const ot = o.c.A.track.t; if (T < ot[0] || T > ot[ot.length - 1]) return null; return { o, j: Math.min(ot.length - 1, lowerBound(ot, T)) }; }).filter(Boolean);
}
function videoCursors(i, others) {
  const A = state.cur.A;
  return [{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color: '#ffffff' }, ...others.map(({ o, j }) => ({ lat: o.c.A.track.lat[j], lon: o.c.A.track.lon[j], hdg: o.c.A.P.hdg[j], color: o.color }))];
}
// Finger/Maus auf einer Zeitleiste (Video steht): alle Boote auf der Karte an diese Stelle – Video bleibt, wo es ist
function videoHover(T) {
  const c = state.cur; if (!c || !vMap || state.vSync || !vEl().paused || state.view !== 'video') return;
  const t = c.A.track.t; if (T < t[0] || T > t[t.length - 1]) return;
  vMap.setCursor(videoCursors(Math.min(c.A.P.n - 1, lowerBound(t, T)), videoOthersAt(T)));
}

// ---------- Video: Kennzahlen des Manövers, das gerade im Video läuft ----------
let vManKey = null;
const VM_LEAD = 8000; // ◀ ▶ springen 8 s vor das Manöver
const VM_PRE = 15000, VM_POST = 30000; // Manöver gilt von −15 s bis +30 s um „Bug durch den Wind“
function maneuverAt(A, T) {
  let best = null, bd = Infinity;
  for (const m of A.maneuvers) { const d = T - m.t; if (d >= -VM_PRE && d <= VM_POST && Math.abs(d) < bd) { bd = Math.abs(d); best = m; } }
  return best;
}
// Mit ◀ ▶ angesprungenes Manöver gilt, bis es im Video vorbei ist – sonst gewänne bei zwei rasch aufeinanderfolgenden immer das andere
let vManSel = null;
function currentMan(A, T) {
  const m = vManSel;
  if (m && A.maneuvers.includes(m) && T >= m.t - VM_LEAD - 500 && T <= m.t) return m;
  vManSel = null;
  return maneuverAt(A, T);
}
function seekToMan(m) { vManSel = m; vEl().currentTime = Math.max(0, (m.t - VM_LEAD - vTime(vCur, 0)) / 1000); }
const videoCovers = (v, m) => v && v.duration && m.t >= vTime(v, 0) && m.t <= vTime(v, v.duration);
// passendes Manöver eines anderen Boots: gleicher Typ, zeitlich am nächsten (max. 60 s)
function pairManeuver(A, m, maxMs = 60000) { let best = null, bd = maxMs; for (const x of A.maneuvers) { const d = Math.abs(x.t - m.t); if (x.type === m.type && d < bd) { bd = d; best = x; } } return best; }
function manCard(m, name, color, other = null) {
  const vals = manRows(m, other).map(([t, k, u, d, better]) => {
    const a = m[k], b = other?.[k]; if (!Number.isFinite(a)) return '';
    const cls = better && Number.isFinite(b) && Math.round(Math.abs(a - b) * 10 ** d) > 0 ? ((a - b) * better > 0 ? 'gain-pos' : 'gain-neg') : '';
    return `<span class="vm-val ${cls}"><small>${t}</small><b>${n1(a, d)}${u}</b></span>`;
  }).join('');
  return `<div class="vm-card"><div class="vm-head">${color ? `<i class="vm-dot" style="background:${color}"></i>` : ''}<b>${name ? esc(name) + ' · ' : ''}${m.label} ${fmt.time(m.t)}</b>${m.rounding ? ' <span class="muted small">(Tonnenrundung)</span>' : ''}</div><div class="vm-vals">${vals}</div></div>`;
}
function updateVideoMan(T, force = false) {
  const c = state.cur, box = $('#video-man'); if (!c || !box) return;
  const v = vCur, m = currentMan(c.A, T);
  const inVid = c.A.maneuvers.filter((x) => videoCovers(v, x));
  const next = !m && inVid.find((x) => x.t > T);
  const key = `${c.rec.id}|${v?.id}|${m ? m.t : 'n' + (next ? next.t : '')}|${vOth.map((o) => o.c.rec.id).join(',')}`;
  if (key === vManKey && !force) return; vManKey = key;
  box.hidden = !v || !inVid.length && !m;
  if (box.hidden) return;
  const nav = `<span class="vm-nav"><button class="btn sm" data-vmn="-1" title="Vorheriges Manöver im Video">◀</button><button class="btn sm" data-vmn="1" title="Nächstes Manöver im Video">▶</button></span>`;
  if (!m) { box.innerHTML = `<div class="vm-bar"><span class="muted small">Gerade kein Manöver im Video${next ? ` – nächstes: <b>${next.label} ${fmt.time(next.t)}</b>` : ''}</span>${nav}</div>`; return; }
  const own = boatName(c.rec), others = vOth.map((o) => ({ o, x: pairManeuver(o.c.A, m) })).filter((p) => p.x);
  box.innerHTML = `<div class="vm-bar"><span class="muted small">Manöver im Video (−15 … +30 s)</span>${nav}
      <button class="btn sm" data-vmplay title="Video 8 s vor dem Manöver starten">▶ Ab −8 s abspielen</button>
      <button class="btn sm primary" data-vmcmp title="Dieses Manöver mit einem anderen Manöver mit Video nebeneinander vergleichen">⚖ Mit anderem Manöver vergleichen</button></div>
    <div class="vm-cards">${manCard(m, others.length ? own : '', others.length ? '#ffffff' : '', others[0]?.x)}${others.map(({ o, x }) => manCard(x, o.name, o.color, m)).join('')}</div>`;
  box._m = m;
}

// Track bis zum Video-Zeitpunkt bunt, die Zukunft blass grau (beim Abspielen max. ~8× pro Sekunde neu zeichnen)
function videoTrackUntil(i, now = false) {
  if (!vMap || !vBase) return;
  const t = performance.now();
  if (i === vLastTrack.i || (!now && t - vLastTrack.t < 120)) return;
  vLastTrack = { i, t };
  const n = vBase.A.P.n, T = vBase.A.track.t[Math.min(i, n - 1)];
  // weitere Boote: Index zum gleichen Zeitpunkt
  // [Track, Index jetzt, Anfang, Ende] – Anfang/Ende = ganzer Track oder (Schalter „Nur Video-Bereich“) der Abschnitt des Videos
  const win = videoOnlyWindow();
  const clip = (A) => { const N = A.P.n; if (!win) return [0, N - 1]; const t = A.track.t; return [Math.min(N - 1, lowerBound(t, win[0])), Math.min(N - 1, lowerBound(t, win[1]))]; };
  const parts = [[vBase, i], ...vOth.map((o) => { const ot = o.c.A.track.t, N = o.c.A.P.n; return [o.base, T < ot[0] ? -1 : Math.min(N - 1, lowerBound(ot, T))]; })]
    .map(([b, k]) => [b, k, ...clip(b.A)]).filter(([, , a, e]) => e > a);
  videoOnlyMarkers(win, parts);
  if (!state.vFuture) { vMap.setTrackList(parts.map(([b, , a, e]) => ({ ...b, i0: a, i1: e }))); return; }
  vMap.setTrackList([
    ...parts.filter(([, k, , e]) => k < e).map(([b, k, a, e]) => ({ ...b, colorKey: 'none', fixedColor: '#b4bdca', shade: null, alpha: 0.7, baseWidth: 3, i0: Math.max(k, a), i1: e })),
    ...parts.filter(([, k, a]) => k > a).map(([b, k, a, e]) => ({ ...b, i0: a, i1: Math.min(k, e) })),
  ]);
}
// Zeitbereich des aktuellen Videos (ms) – nur wenn „Nur Video-Bereich“ an ist
function videoOnlyWindow() {
  const v = vCur; if (!state.vOnly || !v || !v.duration) return null;
  return [vTime(v, 0), vTime(v, v.duration)];
}
// Manöver-Punkte passend zum Bereich; beim Einschalten / Videowechsel auf den Video-Abschnitt zoomen
let vOnlyKey = '';
function videoOnlyMarkers(win, parts) {
  const A = vBase.A, key = `${A.summary.start}|${win ? win.join('-') : 'all'}|${parts.length}`;
  if (key === vOnlyKey) return; vOnlyKey = key;
  vMap.setManeuvers(win ? A.maneuvers.filter((m) => m.t >= win[0] && m.t <= win[1]) : A.maneuvers, A);
  if (win && parts.length) {
    const b = L.latLngBounds([]);
    for (const [bb, , a, e] of parts) { const st = Math.max(1, Math.floor((e - a) / 300)); for (let j = a; j <= e; j += st) b.extend([bb.A.track.lat[j], bb.A.track.lon[j]]); }
    if (b.isValid()) { vQuietUntil = Date.now() + 800; vMap.map.fitBounds(b, { padding: [30, 30], maxZoom: 18, animate: false }); }
  }
}

// ---------- Video: weitere Boote (zeitgleiche Sessions) ----------
let vOth = [], vOthTl = [], vBoatsRun = 0;
async function renderVideoBoats() {
  const c = state.cur; if (!c) return;
  const run = ++vBoatsRun;
  if (state.vOthersFor !== c.rec.id) { state.vOthers = new Set(); state.vOthersFor = c.rec.id; }
  const S = c.A.summary;
  const cand = state.sessions.filter((s) => s.id !== c.rec.id && s.summary && overlap(s.summary.start, s.summary.end, S.start, S.end) > 60000);
  const ids = [...state.vOthers].filter((id) => cand.some((s) => s.id === id));
  const color = (k) => BOAT_COLORS[(k + 1) % BOAT_COLORS.length];
  const el = $('#video-boats'); el.hidden = !cand.length;
  el.innerHTML = cand.length ? '<span class="muted small">Weitere Boote:</span>' + cand.map((s) => { const k = ids.indexOf(s.id); return `<label class="btn sm"><input type="checkbox" data-vb="${esc(s.id)}" ${k >= 0 ? 'checked' : ''}>${k >= 0 ? `<span class="swatch" style="background:${color(k)}"></span>` : ''}${esc(boatName(s))}</label>`; }).join('') : '';
  const list = [];
  for (const [k, id] of ids.entries()) {
    try { const o = await cachedSession(id); list.push({ c: o, name: boatName(o.rec), color: color(k) }); } catch (e) { toast(e.message); }
  }
  if (run !== vBoatsRun || state.cur !== c) return; // inzwischen neu ausgelöst
  for (const o of list) o.base = { A: o.c.A, colorKey: 'none', widthKey: 'none', fixedColor: o.color, shade: { range: rangeOf(o.c.A, 'speed') }, baseWidth: 3 };
  vOth = list;
  // Zeitleisten der weiteren Boote unter der eigenen, zeitlich gekoppelt
  vOthTl.forEach(charts.destroy); vOthTl = [];
  const box = $('#video-tl-extra');
  box.innerHTML = vOth.map((o, k) => `<div class="tl-row"><div class="tl-label"><i style="background:${o.color}"></i>${esc(o.name)}</div><div class="timeline" id="vtl-x${k}"></div></div>`).join('');
  const tg = $('#video-tl-toggle'); tg.hidden = !vOth.length;
  tg.textContent = state.vTlOpen ? `▾ Zeitleisten weiterer Boote (${vOth.length})` : `▸ Zeitleisten weiterer Boote (${vOth.length})`;
  box.hidden = !state.vTlOpen;
  $('.video-tl').style.height = vOth.length && state.vTlOpen ? `${205 + 170 * vOth.length}px` : '';
  vOth.forEach((o, k) => {
    const u = charts.timeline($('#vtl-x' + k), o.c.A, { showTwd: false, onTap: (x) => videoPickTime(x * 1000) });
    vOthTl.push(u);
  });
  charts.linkTimelines([vtl, ...vOthTl], (x) => videoHover(x * 1000));
  for (const u of [vtl, ...vOthTl]) if (u && !u._vLeave) { u._vLeave = true; u.over.addEventListener('mouseleave', () => { if (vEl().paused) onVideoTime(); }); }
  if (vtl) { if (state.vWin) videoSyncFromMap(); else charts.setTimelineRange(vtl, S.start / 1000, S.end / 1000, vtl._shade); }
  vMap?.invalidate();
  vLastTrack = { i: -1, t: 0 };
  if (vCur) onVideoTime(); else videoTrackUntil(0, true);
}
function videoPickTime(T) {
  const t = state.cur?.A.track.t; if (!t) return;
  videoPick(Math.max(0, Math.min(t.length - 1, lowerBound(t, T))));
}
function videoLoop() { onVideoTime(); vRaf = requestAnimationFrame(videoLoop); }
function stopVideoLoop() { if (vRaf) { cancelAnimationFrame(vRaf); vRaf = null; } }

// Karte / Zeitleiste angetippt: Video springt dorthin (im Sync-Modus: Moment für den Abgleich wählen)
function videoPick(i) {
  const c = state.cur, v = vCur; if (!c) return;
  const A = c.A;
  if (state.vSync) {
    state.vSel = i;
    vMap.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: A.P.hdg[i], color: '#f5b301' }]);
    charts.setTimelineCursor(vtl, i);
    $('#video-sync-sel').textContent = `Gewählt: ${fmt.time(A.track.t[i])} · Video steht bei ${fmt.time(vTime(v, vEl().currentTime || 0))}`;
    return;
  }
  if (!v) return;
  const sec = (A.track.t[i] - vTime(v, 0)) / 1000;
  if (sec < 0 || sec > (v.duration || vEl().duration || 0)) { toast('Zu diesem Zeitpunkt gibt es kein Video'); return; }
  vEl().currentTime = sec; onVideoTime();
}

let vPending = null;
function applyPendingSeek() {
  const v = vCur, el = vEl(); if (vPending == null || !v || el.readyState < 1) return;
  el.currentTime = Math.max(0, (vPending - vTime(v, 0)) / 1000); vPending = null;
  el.play().catch(() => {}); onVideoTime();
}
function playManeuverVideo(m) {
  const v = videoCovering(m.t); if (!v) return toast('Kein Video zu diesem Manöver');
  if (vmc.open) closeVideoCompare(false); // sonst liefe das Video unsichtbar hinter dem Vergleich
  state.videoId = v.id; vPending = m.t - VM_LEAD; vManSel = m;
  setView('video');
}

// ---------- Video: zwei Manöver nebeneinander (Video + Track + Kennzahlen) ----------
const vmc = { open: false, slots: [null, null], r: -10, maps: [null, null], clips: [null, null], clock: null, shift: [0, 0], forA: null, get playing() { return !!this.clock?.running; } };
const vmcEl = (k) => $('#vmc-v' + k);
const vmcClip = (k) => (vmc.clips[k] ||= new VideoClip(vmcEl(k), $('#vmc-n' + k)));
// Manöver einer Session, zu denen es ein Video gibt: [{ m, v }]
// Video zu einem Manöver: zeigt irgendeinen Teil von 15 s davor bis 30 s danach (das mit der größten Überdeckung)
function manVideo(c, m) {
  let best = null, bo = 0;
  for (const v of c.rec.videos || []) { if (!v.duration) continue; const o = overlap(vTime(v, 0), vTime(v, v.duration), m.t - 15000, m.t + 30000); if (o > bo) { bo = o; best = v; } }
  return best;
}
// alle Manöver einer Session: [{ m, v }] – mit Video zuerst, dann ohne (v = null), jeweils nach Zeit
const mansAll = (c) => { const l = c.A.maneuvers.map((m) => ({ m, v: manVideo(c, m) })); return [...l.filter((x) => x.v), ...l.filter((x) => !x.v)]; };
const mansWithVideo = (c) => mansAll(c).filter((x) => x.v);
const vmcSession = async (id) => (state.cur?.rec.id === id ? state.cur : cachedSession(id));
async function openVideoCompare(seed) {
  const c = state.cur; if (!c) return;
  // für die Vorauswahl zuerst Manöver, deren „Bug durch den Wind“ im Video liegt
  const full = (l) => [...l.filter((x) => videoCovers(x.v, x.m)), ...l.filter((x) => !videoCovers(x.v, x.m))];
  const own = full(mansWithVideo(c)), every = mansAll(c);
  const m0 = seed || currentMan(c.A, vCur ? vTime(vCur, vEl().currentTime || 0) : 0) || own[0]?.m;
  // ausdrücklich gewähltes Manöver nehmen; sonst das aktuelle nur, wenn es ganz im Video liegt
  const s0 = (seed ? every.find((x) => x.m === seed) : own.find((x) => x.m === m0 && videoCovers(x.v, x.m))) || own[0] || every[0];
  if (!s0) return toast('In dieser Session wurden keine Manöver erkannt');
  pauseVideo();
  // zweites Manöver: zeitgleiches Boot mit Video (gleicher Typ, am nächsten) – sonst nächstes gleiches Manöver dieser Session
  // nur Sessions laden, die um diese Zeit ein Video haben – jede muss komplett ausgewertet werden
  let s1 = null; const near = (v) => v.duration && s0.m.t > vTime(v, 0) - 120000 && s0.m.t < vTime(v, v.duration) + 120000;
  busy(true, 'Lade Vergleich …'); await nextFrame();
  for (const s of state.sessions) {
    if (s.id === c.rec.id || !(s.videos || []).some(near)) continue;
    const o = await cachedSession(s.id).catch(() => null); if (!o) continue;
    const x = full(mansWithVideo(o)).filter((q) => q.m.type === s0.m.type).sort((a, b) => Math.abs(a.m.t - s0.m.t) - Math.abs(b.m.t - s0.m.t))[0];
    if (x && Math.abs(x.m.t - s0.m.t) < 120000 && (!s1 || Math.abs(x.m.t - s0.m.t) < Math.abs(s1.m.t - s0.m.t))) s1 = { c: o, ...x };
  }
  busy(false);
  if (state.cur !== c || state.view !== 'video') return;
  for (const pool of [own, every]) { if (s1) break; const k = Math.max(0, pool.indexOf(s0)), x = [...pool.slice(k + 1), ...pool.slice(0, k)].find((q) => q.m.type === s0.m.type && q.m !== s0.m) || pool.find((q) => q.m !== s0.m); if (x) s1 = { c, ...x }; }
  if (!s1) return toast('Für einen Vergleich braucht es mindestens zwei Manöver');
  vmc.slots = [{ c, ...s0 }, s1]; vmc.r = -10; vmc.shift = [0, 0]; vmc.open = true; vmc.forA = c.A;
  $('#view-video').classList.add('cmpmode'); $('#vmc').hidden = false;
  for (const k of [0, 1]) await vmcLoad(k);
  vmcRender(); for (const k of [0, 1]) vmcSetShift(k, 0); vmcSeek(-10);
}
function closeVideoCompare(refresh = true) {
  vmcPause(); vmc.open = false;
  for (const k of [0, 1]) vmcClip(k).unload();
  $('#view-video').classList.remove('cmpmode'); $('#vmc').hidden = true;
  vMap?.invalidate(); if (refresh) onVideoTime();
}
async function vmcLoad(k) {
  const s = vmc.slots[k], clip = vmcClip(k);
  const ok = await clip.load(s.v, videoBlob);
  if (ok === null || !vmc.open || vmc.slots[k] !== s) return; // inzwischen geschlossen oder anders gewählt
  if (!ok && s.v) toast(`Video „${s.v.name}“ ist auf diesem Gerät nicht gespeichert`);
  // Karte: Track rund um das Manöver (−30 … +45 s), Farbe = Speed
  if (!vmc.maps[k]) vmc.maps[k] = new MapView($('#vmc-m' + k));
  const A = s.c.A, P = A.P, i0 = lowerBound(P.s, s.m.s - 30), i1 = Math.min(P.n - 1, lowerBound(P.s, s.m.s + 45));
  const map = vmc.maps[k];
  map.show([{ A, colorKey: 'speed', widthKey: 'none', baseWidth: 4, i0, i1 }], { maneuvers: [s.m] });
  s.range = [i0, i1];
  map.invalidate(); setTimeout(() => { map.invalidate(); map.fitRange(A, i0, i1); }, 60);
  if (map.windCtl) map.setWind(A.twd[s.m.idx], A.summary.tws);
}
function vmcRender() {
  const sessWithVid = [...state.sessions.filter((s) => (s.videos || []).length), ...state.sessions.filter((s) => !(s.videos || []).length)];
  const colors = ['#ffffff', '#f97316'];
  for (const k of [0, 1]) {
    const s = vmc.slots[k], list = mansAll(s.c), nv = list.filter((q) => q.v).length;
    const opt = (q, j) => `<option value="${j}" ${q.m === s.m ? 'selected' : ''}>${q.m.label} ${fmt.time(q.m.t)} · ${n1(q.m.metersLost)} m${q.v ? '' : ' · ohne Video'}</option>`;
    $('#vmc-sel' + k).innerHTML = `<i class="vm-dot" style="background:${colors[k]}"></i><b>${k + 1}.</b>
      <select data-vs="${k}">${sessWithVid.map((x) => `<option value="${esc(x.id)}" ${x.id === s.c.rec.id ? 'selected' : ''}>${esc(x.boat && !x.name.toLowerCase().includes(x.boat.toLowerCase()) ? `${x.boat} – ${x.name}` : x.name)}${(x.videos || []).length ? ' 🎬' : ''}</option>`).join('')}</select>
      <select data-vm="${k}">${nv ? `<optgroup label="Mit Video (${nv})">${list.slice(0, nv).map(opt).join('')}</optgroup>` : ''}${list.length > nv ? `<optgroup label="Ohne Video (${list.length - nv})">${list.slice(nv).map((q, j) => opt(q, j + nv)).join('')}</optgroup>` : ''}</select>
      <span class="muted small">${s.v ? esc(s.v.name) : 'kein Video zu diesem Manöver'}</span>`;
  }
  const [a, b] = vmc.slots;
  const head = (s) => boatName(s.c.rec); // maskiert wird in manCard
  $('#vmc-p0').innerHTML = manCard(a.m, head(a), colors[0], b.m);
  $('#vmc-p1').innerHTML = manCard(b.m, head(b), colors[1], a.m);
}
// Zeit r (s relativ zum Manöver) → beide Videos, Karten, Einblendungen
function vmcShow(r, seekVideos) {
  vmc.r = r;
  $('#vmc-pos').value = r; $('#vmc-t').textContent = `${r < 0 ? '−' : '+'}${n1(Math.abs(r))} s`;
  vmc.slots.forEach((s, k) => {
    const T = s.m.t + (r + vmc.shift[k]) * 1000, A = s.c.A, P = A.P, t = A.track.t, clip = vmcClip(k);
    clip.show(s.v ? (T - vTime(s.v, 0)) / 1000 : NaN, seekVideos);
    $('#vmc-n' + k).textContent = !s.v ? 'Zu diesem Manöver gibt es kein Video – Track und Kennzahlen siehe Karte und unten' : !clip.loaded ? 'Video auf diesem Gerät nicht gespeichert' : 'kein Video zu diesem Zeitpunkt';
    const i = Math.max(0, Math.min(P.n - 1, lowerBound(t, T)));
    vmc.maps[k]?.setCursor([{ lat: A.track.lat[i], lon: A.track.lon[i], hdg: P.hdg[i], color: k ? '#f97316' : '#ffffff' }]);
    const twa = A.twa[i];
    $('#vmc-h' + k).innerHTML = `<b>${esc(boatName(s.c.rec))} · ${s.m.label}</b> <span style="opacity:.8">${r < 0 ? '−' : '+'}${n1(Math.abs(r))} s${vmc.shift[k] ? ` (Versatz ${vmc.shift[k] > 0 ? '+' : '−'}${n1(Math.abs(vmc.shift[k]))} s)` : ''}</span><br><span class="big">${n1(P.sog[i])}</span> kn · VMG ${n1(Math.abs(A.vmg[i]))}<br>${hasHeel(s.c) ? `Krängung ${n1(Math.abs(P.heel[i]), 0)}° · ` : ''}TWA ${n1(Math.abs(twa), 0)}°${A.bio.map((bb) => `<br>❤️ ${esc(bb.label)} ${n1(bb.hr[i], 0)}`).join('')}`;
  });
}
// ein einzelnes Video gegenüber dem anderen verschieben (das andere bleibt stehen)
function vmcSetShift(k, v) {
  vmcPause();
  vmc.shift[k] = Math.round(Math.max(-15, Math.min(15, v)) * 10) / 10;
  const sv = vmc.shift[k];
  $('#vmc-shv' + k).textContent = `Versatz ${sv > 0 ? '+' : sv < 0 ? '−' : '±'}${n1(Math.abs(sv))} s`;
  $(`[data-shr="${k}"]`).value = sv;
  vmcShow(vmc.r, true);
}
// gefundenen Versatz dauerhaft als Video-Versatz speichern (korrigiert die Video-Uhr überall)
async function vmcSaveShift(k) {
  const s = vmc.slots[k], sh = vmc.shift[k]; if (!s || !sh) return toast('Kein Versatz eingestellt');
  if (!s.v) return toast('Zu diesem Manöver gibt es kein Video');
  const off = Math.round(((s.v.offsetSec || 0) - sh) * 10) / 10;
  const rec = await db.update(s.c.rec.id, (r) => ({ videos: (r.videos || []).map((x) => (x.id === s.v.id ? { ...x, offsetSec: off } : x)) }));
  if (!rec) return toast('Session nicht gefunden – Versatz nicht gespeichert');
  syncVideos(rec);
  // Zeigen beide Seiten Manöver aus demselben Video, gilt der neue Versatz für beide. Eine dort schon eingestellte
  // Verschiebung bleibt im Bild erhalten; ohne eigene Verschiebung übernimmt die andere Seite die Korrektur.
  const o = vmc.slots[1 - k], both = o?.v?.id === s.v.id;
  for (const x of vmc.slots) if (x?.c.rec.id === rec.id) { x.c.rec.videos = rec.videos.map((y) => ({ ...y })); if (x.v) x.v = x.c.rec.videos.find((y) => y.id === x.v.id) || x.v; }
  if (vCur) vCur = state.cur?.rec.videos?.find((x) => x.id === vCur.id) || vCur;
  await refreshSessions();
  if (both && vmc.shift[1 - k]) vmcSetShift(1 - k, vmc.shift[1 - k] - sh);
  vmcSetShift(k, 0);
  setTimeout(() => safe(offerOffsetAll)(s.v, s.c.rec.id, true), 600);
  toast(`Video „${s.v.name}“: Versatz gespeichert (${off >= 0 ? '+' : '−'}${Math.abs(off) < 60 ? n1(Math.abs(off)) + ' s' : offText(Math.abs(off))})`);
}
function vmcSeek(r) { vmcPause(); vmcShow(Math.max(-15, Math.min(30, r)), true); }
function vmcPlay() {
  if (vmc.r >= 29.9) vmcShow(-10, true);
  $('#vmc-pp').textContent = '⏸ Pause';
  const rate = +$('#vmc-rate').value || 1;
  for (const k of [0, 1]) vmcClip(k).play(rate);
  vmc.clock ||= new SyncClock((r) => { vmcShow(r, false); for (const k of [0, 1]) vmcClip(k).play(); }, (len) => { vmcPause(); vmcShow(len, true); });
  vmc.clock.start(vmc.r, rate, 30);
}
function vmcPause() {
  vmc.clock?.stop();
  for (const k of [0, 1]) if (vmcEl(k)) vmcClip(k).pause();
  const pp = $('#vmc-pp'); if (pp) pp.textContent = '▶ Beide abspielen';
}
function bindVideoCompare() {
  $('#video-cmp-btn').onclick = safe(() => openVideoCompare());
  $('#vmc-close').onclick = closeVideoCompare;
  $('#vmc-pp').onclick = () => (vmc.playing ? vmcPause() : vmcPlay());
  $('#vmc-back').onclick = () => vmcSeek(-10);
  $('#vmc-pos').oninput = (e) => vmcSeek(+e.target.value);
  $('#vmc-rate').onchange = () => { if (vmc.playing) { vmcPause(); vmcPlay(); } };
  let rz = 0; // Drehen / Fenstergröße: Karten neu einpassen
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (vmc.open) vmc.slots.forEach((s, k) => { const m = vmc.maps[k]; if (m && s?.range) { m.invalidate(); m.fitRange(s.c.A, ...s.range); } }); }, 250); });
  for (const k of [0, 1]) vmcEl(k).addEventListener('loadedmetadata', () => { if (vmc.open) vmcShow(vmc.r, true); });
  $('#vmc').addEventListener('click', (e) => {
    const row = e.target.closest('.vmc-shift'); if (!row) return; const k = +row.dataset.k;
    const b = e.target.closest('[data-sh]'); if (b) return vmcSetShift(k, vmc.shift[k] + +b.dataset.sh);
    if (e.target.closest('[data-sh0]')) return vmcSetShift(k, 0);
    if (e.target.closest('[data-shsave]')) safe(vmcSaveShift)(k);
  });
  $('#vmc').addEventListener('input', (e) => { const k = e.target.dataset.shr; if (k != null) vmcSetShift(+k, +e.target.value); });
  $('#vmc').onchange = safe(async (e) => {
    const ks = e.target.dataset.vs, km = e.target.dataset.vm;
    if (ks != null) {
      const s = vmc.slots[+ks]; let list = [], o;
      busy(true); await nextFrame();
      try { o = await vmcSession(e.target.value); list = mansAll(o); }
      finally { busy(false); if (!list.length) vmcRender(); } // Auswahl wieder auf die gezeigte Session stellen
      if (!list.length) return toast('In dieser Session wurden keine Manöver erkannt');
      const near = (l) => l.filter((q) => q.m.type === s.m.type).sort((a, b) => Math.abs(a.m.t - s.m.t) - Math.abs(b.m.t - s.m.t))[0];
      const x = near(list.filter((q) => q.v)) || near(list) || list[0];
      vmc.slots[+ks] = { c: o, ...x }; vmc.shift[+ks] = 0; vmcPause(); await vmcLoad(+ks); }
    else if (km != null) { const s = vmc.slots[+km], x = mansAll(s.c)[+e.target.value]; if (!x) return; vmc.slots[+km] = { c: s.c, ...x }; vmc.shift[+km] = 0; vmcPause(); await vmcLoad(+km); }
    else return;
    vmcRender(); for (const k of [0, 1]) vmcSetShift(k, vmc.shift[k]);
  });
  // Manöver-Leiste unter der Zeitleiste
  $('#video-man').onclick = (e) => {
    const box = $('#video-man'), c = state.cur, v = vCur; if (!c || !v) return;
    const T = vTime(v, vEl().currentTime || 0);
    const nb = e.target.closest('[data-vmn]');
    if (nb) { const inVid = c.A.maneuvers.filter((x) => videoCovers(v, x)), cur = currentMan(c.A, T), d = +nb.dataset.vmn;
      const tgt = d > 0 ? inVid.find((x) => x.t > (cur ? cur.t : T)) : [...inVid].reverse().find((x) => x.t < (cur ? cur.t : T));
      if (!tgt) return toast(d > 0 ? 'Kein weiteres Manöver in diesem Video' : 'Kein früheres Manöver in diesem Video');
      seekToMan(tgt); return onVideoTime(); }
    if (e.target.closest('[data-vmplay]') && box._m) { seekToMan(box._m); vEl().play().catch(() => {}); return; }
    if (e.target.closest('[data-vmcmp]') && box._m) safe(openVideoCompare)(box._m);
  };
}

function setVideoSync(on) {
  state.vSync = on; state.vSel = null;
  $('#video-syncpanel').hidden = !on; $('#video-sync-sel').textContent = '';
  $('#video-sync-btn').classList.toggle('active', on);
  if (on) pauseVideo(); else onVideoTime();
}

function bindVideo() {
  const el = vEl();
  $('#start-add-btn').onclick = safe(addManualStart);
  bindCut();
  bindStartPick();
  bindVideoStore();
  $('#video-offall').onclick = safe(async () => { if (!vCur || !state.cur) return; state.sessions = await db.list(); await offerOffsetAll(vCur, state.cur.rec.id); });
  bindDayVideos();
  bindVideoCompare();
  $('#video-input').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; safe(addVideos)(f); };
  $('#video-input-all').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; safe(addVideos)(f, true); };
  $('#video-win-seg').onclick = (e) => { const s = e.target.closest('button')?.dataset.s; if (s) setVideoWin(s === '1'); };
  $('#video-select').onchange = (e) => { const v = state.cur?.rec.videos?.find((x) => x.id === e.target.value); if (v) { setVideoSync(false); loadVideo(v); } };
  $('#video-rate').onchange = (e) => { el.playbackRate = +e.target.value || 1; };
  el.addEventListener('play', () => { stopVideoLoop(); if (state.vSync) setVideoSync(false); videoLoop(); });
  el.addEventListener('pause', () => { stopVideoLoop(); onVideoTime(); if (state.vWin) videoSyncFromMap(); });
  el.addEventListener('seeked', onVideoTime);
  el.addEventListener('timeupdate', () => { if (!vRaf) onVideoTime(); });
  $('#video-sync-btn').onclick = () => setVideoSync(!state.vSync);
  $('#video-tl-toggle').onclick = () => { state.vTlOpen = !state.vTlOpen; localStore('vtlopen', state.vTlOpen ? '1' : '0'); renderVideoBoats(); };
  $('#video-boats').onchange = (e) => { const id = e.target.dataset.vb; if (!id) return; state.vOthers ||= new Set(); e.target.checked ? state.vOthers.add(id) : state.vOthers.delete(id); renderVideoBoats(); };
  const ob = $('#video-only'); ob.classList.toggle('active', state.vOnly);
  ob.onclick = () => { state.vOnly = !state.vOnly; localStore('vonly', state.vOnly ? '1' : '0'); ob.classList.toggle('active', state.vOnly); vLastTrack = { i: -1, t: 0 }; vOnlyKey = '';
    if (!state.vOnly && vBase) vMap.show([vBase], { fit: true, maneuvers: vBase.A.maneuvers });
    onVideoTime(); if (!vCur) videoTrackUntil(0, true); };
  const fb = $('#video-future'); fb.classList.toggle('active', state.vFuture);
  fb.onclick = () => { state.vFuture = !state.vFuture; localStore('vfuture', state.vFuture ? '1' : '0'); fb.classList.toggle('active', state.vFuture); vLastTrack = { i: -1, t: 0 }; onVideoTime(); };
  $('#video-sync-cancel').onclick = () => setVideoSync(false);
  $('#video-sync-man').onchange = (e) => { const m = state.cur?.A.maneuvers[+e.target.value]; if (m) videoPick(m.idx); };
  $('#video-sync-ok').onclick = safe(async () => {
    const v = vCur, c = state.cur; if (!v || !c) return;
    if (state.vSel == null) return toast('Erst den passenden Moment auf Karte, Zeitleiste oder in der Manöver-Liste wählen');
    const tTrack = c.A.track.t[state.vSel], tVideoRaw = v.start + (vEl().currentTime || 0) * 1000;
    const offsetSec = Math.round((tTrack - tVideoRaw) / 100) / 10;
    await patchVideo(v.id, { offsetSec }); setVideoSync(false); updateVideoInfo();
    toast(`Video synchronisiert (Versatz ${offsetSec >= 0 ? '+' : '−'}${offText(Math.abs(offsetSec))})`);
    state.sessions = await db.list();
    await offerOffsetAll(vCur || { ...v, offsetSec }, c.rec.id, true);
  });
  $$('[data-vd]').forEach((b) => (b.onclick = safe(async () => { const v = vCur; if (!v) return; v.offsetSec = Math.round(((v.offsetSec || 0) + +b.dataset.vd) * 10) / 10; /* gleich hier: schnelle Klicks zählen alle */ await patchVideo(v.id, { offsetSec: v.offsetSec }); updateVideoInfo(); onVideoTime(); })));
  $('#video-del').onclick = safe(async () => {
    const v = vCur, c = state.cur; if (!v || !c) return;
    if (!confirm(`Video „${v.name}“ aus dieser Session entfernen?`)) return;
    pauseVideo();
    vCur = null; state.videoId = null; syncVideos(await db.update(c.rec.id, (r) => ({ videos: (r.videos || []).filter((x) => x.id !== v.id) })));
    await dropVideoFile(vKey(v));
    vClip().unload();
    await refreshSessions(); updateStorageInfo(); renderVideo();
  });
  $('#video-relink').onchange = safe(async (e) => {
    const f = e.target.files[0]; e.target.value = ''; const v = vCur, c = state.cur; if (!f || !v || !c) return;
    busy(true, 'Speichere Video …'); await nextFrame();
    await storeVideo(c.rec.id, { ...v }, f);
    busy(false); vCur = null; loadVideo(c.rec.videos.find((x) => x.id === v.id) || v);
  });
}

const mb = (b) => (b >= 1073741824 ? `${n1(b / 1073741824, 1)} GB` : `${Math.round(b / 1048576)} MB`);
// alle Videodateien (eindeutig) mit den Sessions, die sie nutzen
function allVideoFiles() {
  const m = new Map();
  for (const s of state.sessions) for (const v of s.videos || []) { const k = vKey(v); const e = m.get(k) || { k, v, sessions: [] }; if (!v.blobId) e.v = v; e.sessions.push(s); m.set(k, e); }
  return [...m.values()];
}
async function updateStorageInfo() {
  const u = await db.usage(), el = $('#storage-info'); if (!u) return;
  const files = allVideoFiles(), vBytes = files.reduce((a, e) => a + (e.v.size || 0), 0);
  const full = u.quota ? u.usage / u.quota : 0;
  let persisted = true; try { persisted = await navigator.storage?.persisted?.() ?? true; } catch { /* egal */ }
  el.innerHTML = `${state.sessions.length} Sessions · ${mb(u.usage)} belegt${files.length ? ` · davon ${files.length} Video${files.length === 1 ? '' : 's'} ≈ ${mb(vBytes)}` : ''}`
    + (full > 0.8 ? ` · <b class="warn-text">⚠️ Speicher fast voll (${Math.round(full * 100)} %) – Videos aufräumen</b>` : '')
    + (!persisted && vBytes > 200 * 1048576 ? ' · <span class="warn-text" title="Der Browser darf diese Daten bei Platzmangel löschen. Abhilfe: App zum Home-Bildschirm hinzufügen und regelmäßig ein Backup sichern.">⚠️ Speicher nicht dauerhaft geschützt</span>' : '');
  $('#vstore-btn').hidden = !files.length;
}
async function renderVideoStore() {
  const files = allVideoFiles();
  const have = await Promise.all(files.map((e) => (videoMem.has(e.k) ? 'mem' : db.hasVideo(e.k).then((x) => (x ? 'db' : 'none')).catch(() => 'none'))));
  files.forEach((e, j) => (e.where = have[j]));
  files.sort((a, b) => (b.where === 'db') - (a.where === 'db') || (b.v.size || 0) - (a.v.size || 0));
  const onDev = files.filter((e) => e.where === 'db'), bytes = onDev.reduce((a, e) => a + (e.v.size || 0), 0);
  $('#vstore-text').textContent = `${files.length} Video${files.length === 1 ? '' : 's'}, davon ${onDev.length} auf diesem Gerät gespeichert (≈ ${mb(bytes)}). Größte zuerst.`;
  $('#vstore-list').innerHTML = files.map((e, j) => `<div class="vday-row" data-vs="${j}">
    <span class="vday-main"><b>${esc(e.v.name)}</b><span class="muted small">${e.v.size ? mb(e.v.size) : '–'} · ${e.v.start ? fmt.date(vTime(e.v, 0)) + ' ' + fmt.time(vTime(e.v, 0)).slice(0, 5) : 'ohne Zeit'} · ${e.sessions.map((s) => esc(boatName(s))).join(', ')} · ${e.where === 'db' ? 'auf dem Gerät' : e.where === 'mem' ? 'nur bis zum Schließen (Speicher war voll)' : '<span class="warn-text">Datei fehlt</span>'}</span></span>
    ${e.where === 'db' ? `<button class="btn sm" type="button" data-vfile="${j}" title="Datei löschen, Zuordnung und Versatz behalten">Nur Datei</button>` : ''}
    <button class="btn sm danger" type="button" data-vall="${j}" title="Video aus allen Sessions löschen">🗑</button></div>`).join('') || '<p class="muted">Keine Videos gespeichert.</p>';
  $('#vstore-list')._files = files;
}
function bindVideoStore() {
  const dlg = $('#vstore-dlg');
  $('#vstore-btn').onclick = safe(async () => { state.sessions = await db.list(); await renderVideoStore(); dlg.showModal(); });
  $('#vstore-list').onclick = safe(async (e) => {
    const files = $('#vstore-list')._files || [], bf = e.target.closest('[data-vfile]'), ba = e.target.closest('[data-vall]');
    const f = files[+(bf || ba)?.dataset[bf ? 'vfile' : 'vall']]; if (!f) return;
    if (vCur && vKey(vCur) === f.k) { pauseVideo(); unloadMainVideo(); }
    if (bf) {
      if (!confirm(`Datei „${f.v.name}“ (${mb(f.v.size || 0)}) von diesem Gerät löschen? Zuordnung und Versatz bleiben – das Video lässt sich später wieder verknüpfen.`)) return;
      await db.removeVideo(f.k).catch(() => {}); videoMem.delete(f.k);
    } else {
      if (!confirm(`Video „${f.v.name}“ aus ${f.sessions.length === 1 ? 'der Session' : `allen ${f.sessions.length} Sessions`} löschen?`)) return;
      for (const s of f.sessions) syncVideos(await db.update(s.id, (r) => ({ videos: (r.videos || []).filter((x) => vKey(x) !== f.k) })));
      await db.removeVideo(f.k).catch(() => {}); videoMem.delete(f.k);
    }
    state.sessions = await db.list(); await refreshSessions(); await updateStorageInfo(); await renderVideoStore();
    if (state.view === 'video') renderVideo();
  });
}

// Updates: Der Service Worker lädt eine neue Version vollständig im Hintergrund und wartet damit. Beim App-Start wird sie
// sofort übernommen, während der Benutzung erst nach Antippen des Hinweises – so laufen nie alte und neue Dateien gemischt.
function initUpdates() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const sw = navigator.serviceWorker; let wanted = false, atStart = true;
  setTimeout(() => { atStart = false; }, 3000);
  sw.addEventListener('controllerchange', () => { if (wanted) { wanted = false; location.reload(); } });
  const apply = (w) => { wanted = true; w.postMessage('SKIP_WAITING'); };
  const ready = (w) => {
    if (!sw.controller) return; // allererste Installation
    if (atStart) return apply(w);
    const bar = $('#update-bar'); bar.hidden = false; $('#update-go').onclick = () => { bar.hidden = true; apply(w); }; $('#update-later').onclick = () => { bar.hidden = true; };
  };
  sw.register('sw.js').then((reg) => {
    if (reg.waiting) ready(reg.waiting);
    const watch = (w) => w?.addEventListener('statechange', () => { if (w.state === 'installed') ready(w); });
    watch(reg.installing); reg.addEventListener('updatefound', () => watch(reg.installing));
    // Als App auf dem iPad bleibt die Seite oft tagelang geöffnet → beim Zurückkehren nachsehen (höchstens stündlich)
    let last = Date.now();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 3600000) { last = Date.now(); reg.update().catch(() => {}); } });
  }).catch(() => {});
}

async function init() {
  const th = localStore('theme'); if (th) document.documentElement.dataset.theme = th;
  applyMode(); applyNewLook(); document.body.dataset.view = 'sessions';
  bind(); updateTabs(); initUpdates();
  try { await refreshSessions(); } catch (e) { toast('Speicher nicht verfügbar: ' + e.message, 8000); }
  updateStorageInfo();
  const last = localStore('last');
  if (last && state.sessions.some((s) => s.id === last)) { state.cur = await loadSession(last).catch(() => null); if (state.cur) { $('#current-label').textContent = `${state.cur.rec.name} · ${fmt.date(state.cur.A.summary.start)}`; updateTabs(); renderSessions(); } }
  if (state.simple) setView('home');
  await openLinked(); addEventListener('hashchange', openLinked);
}
// Verweis aus der Kombüse: …/#s=<Kennung> öffnet diese Session
async function openLinked() {
  const m = location.hash.match(/^#s=(.+)$/); if (!m) return; let id = m[1]; try { id = decodeURIComponent(id); } catch { /* unverändert */ }
  history.replaceState(null, '', location.pathname + location.search);
  const s = state.sessions.find((x) => String(x.id) === id); if (s) await openSession(s.id); else toast('Diese Session ist in diesem Browser nicht gespeichert', 6000);
}
init();
