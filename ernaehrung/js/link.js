// Verknüpfungen: Vakaros Analyse (gleicher Browser), Garmin-Dateien, Intervals.icu
import { parseFitnessFile, zipEntries } from '../../js/fitness.js';
import { iso, addDays, SPORTS } from './calc.js';
import { fromFile, fromIcu, fitExtra } from './stats.js';

const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);

// ---- Vakaros Analyse: Sessions der letzten Tage nur lesen. Gibt es die Datenbank nicht, wird auch keine angelegt. ----
export function vakarosSessions(days = 60) {
  return new Promise((res) => {
    let fresh = false; const r = indexedDB.open('vakaros-analyse');
    r.onupgradeneeded = () => { fresh = true; r.transaction.abort(); };
    r.onerror = (e) => { e.preventDefault(); res(fresh ? [] : null); };
    r.onsuccess = () => {
      const db = r.result, out = []; db.onversionchange = () => db.close();
      if (!db.objectStoreNames.contains('sessions')) { db.close(); return res([]); }
      const t = db.transaction('sessions', 'readonly'), q = t.objectStore('sessions').index('start').openCursor(IDBKeyRange.lowerBound(Date.now() - days * 86400000), 'prev');
      q.onsuccess = () => { const c = q.result; if (!c) return; const v = c.value, s = v.summary || {}; // Rohdaten werden sofort verworfen
        out.push({ ext: 'v:' + v.id, name: v.name || 'Segel-Session', boat: v.boat || '', start: s.start ?? v.start, min: Math.round((s.duration || 0) / 60), kcal: s.kcal || null, sweatMl: s.sweatMl || null, sail: sailOf(v.id, s) }); c.continue(); };
      t.oncomplete = () => { db.close(); res(out); }; t.onerror = () => { db.close(); res(null); };
    };
  });
}
// Kennzahlen aus der Analyse, so wie sie dort auf der Session-Karte stehen (Tempo in Knoten, Strecke in m)
const sailOf = (id, s) => ({ id, end: s.end ?? null, ...Object.fromEntries(['distance', 'maxSpeed', 'avgSpeed', 'nTacks', 'nGybes', 'tackLoss', 'tackAngle', 'vmgUp', 'vmgDown', 'tws'].filter((k) => Number.isFinite(s[k])).map((k) => [k, +s[k].toFixed(2)])), wind: !!s.hasWindSensor, issues: (s.issues || []).length });
// Analyse-Sessions zu schon erledigten Segel-Einheiten finden. Mehrere Boote zur selben Zeit: nur das eigene (bekannte) Boot, sonst keins.
export function matchSail(workouts, sessions, boats = []) {
  const out = [], used = new Set(), ids = new Set(workouts.map((w) => w.ext));
  for (const w of workouts) if (w.sport === 'sail' && w.done && w.time) {
    const own = sessions.find((v) => v.ext === w.ext), a = new Date(`${w.date}T${w.time}`).getTime(), b = a + (w.done.min || 0) * 60000, hit = own ? [own] : sessions.filter((v) => !ids.has(v.ext) && Math.min(b, v.start + v.min * 60000) - Math.max(a, v.start) > 10 * 60000), mine = hit.length > 1 || (boats.length && !own) ? hit.filter((v) => boats.includes(v.boat)) : hit;
    if (mine.length === 1) { used.add(mine[0].ext); const sw = !w.done.sweatMl && Math.abs(mine[0].min - w.done.min) <= 0.2 * w.done.min && mine[0].sweatMl; if (sw || JSON.stringify(w.done.sail) !== JSON.stringify(mine[0].sail)) out.push({ ...w, done: { ...w.done, sail: mine[0].sail, ...(sw ? { sweatMl: sw } : {}) } }); }
  }
  const days = new Set(workouts.filter((w) => w.sport === 'sail' && w.done).map((w) => w.date));
  return { changed: out, missing: [...new Set(sessions.filter((v) => !ids.has(v.ext) && !used.has(v.ext)).map((v) => iso(v.start)))].filter((d) => !days.has(d)) };
}
export const fromVakaros = (v) => ({ date: iso(v.start), time: hhmm(v.start), sport: 'sail', title: v.name, min: v.min, rpe: 5, ext: v.ext, done: { min: v.min, kcal: v.kcal, sweatMl: v.sweatMl, src: 'Vakaros Analyse', sail: v.sail } });

// ---- Garmin-Datei (.fit, .zip, .tcx, .gpx) ----
const FIT_SPORT = { 1: 'run', 2: 'bike', 5: 'swim', 10: 'gym', 4: 'other', 7: 'ball', 8: 'ball', 15: 'row', 32: 'sail', 43: 'mob', 62: 'hiit' };
export async function fromFitness(file) {
  const buf = await file.arrayBuffer(), parts = /\.zip$/i.test(file.name) ? await Promise.all(zipEntries(buf).map(async (z) => [z.name, await z.read()])) : [[file.name, buf]];
  const out = [];
  for (const [name, b] of parts) {
    const f = await parseFitnessFile(name, b), s = f.summary || {}, hr = f.hr.filter((x) => x > 0), min = Math.round((f.end - f.start) / 60000);
    const sport = FIT_SPORT[f.sport] || 'other';
    out.push({ ser: fromFile(f, sport), date: iso(f.start), time: hhmm(f.start), sport, title: SPORTS[sport][0], min, rpe: 5, ext: 'f:' + Math.round(f.start / 60000), done: { min, kcal: s.kcal ? Math.round(s.kcal) : null, sweatMl: s.sweatMl ? Math.round(s.sweatMl) : null, hr: hr.length ? Math.round(hr.reduce((a, x) => a + x, 0) / hr.length) : null, src: f.device } });
  }
  return out;
}

// Neue Einheit einem Plan zuordnen: gleicher Tag, gleiche Sportart, noch offen; sonst eigener Eintrag. Schon übernommene werden erkannt
// (gleiche Herkunft oder dieselbe Zeit aus einer zweiten Quelle, z. B. Garmin-Datei und Intervals.icu).
export function assign(w, list) {
  const m = (t) => { const [h, x] = (t || '0:0').split(':'); return h * 60 + +x; };
  const same = list.find((x) => x.ext === w.ext || (x.done && x.date === w.date && x.time && x.ext && Math.abs(m(x.time) - m(w.time)) < 10 && x.ext[0] !== w.ext[0]));
  if (same) return { dup: same };
  // Kraftprogramm schon in der App abgehakt: Dauer und Puls der Uhr dazunehmen, nicht als zweites Training zählen
  const gym = w.sport === 'gym' && list.find((x) => x.gym && x.done && !x.ext && x.date === w.date);
  if (gym) return { rec: { ...gym, ext: w.ext, time: w.time, done: { ...w.done, rpe: gym.done.rpe, note: gym.done.note } } };
  // Zwei gleiche Einheiten am Tag (Trainingslager): die zeitlich nächste, nicht die zuerst gespeicherte
  const far = (x) => (x.time ? Math.abs(m(x.time) - m(w.time)) : 720), plan = list.filter((x) => !x.done && x.date === w.date && x.sport === w.sport).sort((a, b) => far(a) - far(b))[0];
  return { rec: plan ? { ...plan, ext: w.ext, time: w.time, done: { ...w.done, rpe: plan.rpe } } : { ...w, planned: false } };
}

// Gelöschtes Training nicht von selbst wieder holen. Aus Dateien oder der Analyse gibt es keine Kennung von Intervals.icu, dort zählen Tag und Uhrzeit.
export const skipKey = (w) => (!w.ext ? null : w.ext.startsWith('i:') ? w.ext : `t:${w.date}|${w.time || ''}`);
export const skipped = (w, skip) => skip.some((s) => { if (s === w.ext) return true; const m = s.match(/^t:(\d{4}-\d\d-\d\d)\|(\d+):(\d+)$/), [h, x] = (w.time || '99:0').split(':'); return !!m && m[1] === w.date && Math.abs(m[2] * 60 + +m[3] - h * 60 - x) < 10; });
// Dasselbe Krafttraining zweimal: in der App abgehakt und getrennt davon von der Uhr geholt (anderes Gerät oder andere Reihenfolge) → [{ rec, gone }]
export function gymPairs(list) {
  const m = (t) => { const [h, x] = (t || '0:0').split(':'); return h * 60 + +x; }, out = [], used = new Set();
  for (const g of list) if (g.gym && g.done && !g.ext) {
    const w = list.filter((x) => x.sport === 'gym' && x.done && x.ext && !x.gym && x.date === g.date && !used.has(x.id)).sort((a, b) => Math.abs(m(a.time) - m(g.time)) - Math.abs(m(b.time) - m(g.time)) || (a.id < b.id ? -1 : 1))[0]; if (!w) continue;
    used.add(w.id); out.push({ rec: { ...g, ext: w.ext, time: w.time || g.time, done: { ...w.done, rpe: g.done.rpe, note: g.done.note } }, gone: w.id });
  }
  return out;
}

// ---- Intervals.icu ----
const API = 'https://intervals.icu/api/v1', ICU = API + '/athlete/0';
async function icu(key, path, opt = {}) {
  let r; try { r = await fetch((path.startsWith('/activity/') ? API : ICU) + path, { ...opt, headers: { Authorization: 'Basic ' + btoa('API_KEY:' + key), ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } }); }
  catch { throw new Error('Intervals.icu ist nicht erreichbar (Internet prüfen; möglich ist auch, dass der Dienst Zugriffe aus dem Browser nicht zulässt)'); }
  if (r.status === 401 || r.status === 403) throw new Error('Intervals.icu lehnt den Schlüssel ab'); if (!r.ok) throw new Error(`Intervals.icu meldet Fehler ${r.status}`);
  return opt.raw ? r.arrayBuffer() : r.json();
}
const ICU_TYPE = { sail: 'Sail', run: 'Run', bike: 'Ride', row: 'Rowing', swim: 'Swim', gym: 'WeightTraining', hiit: 'HighIntensityIntervalTraining', ball: 'Soccer', mob: 'Yoga', other: 'Workout' };
const icuSport = (t = '') => (/run/i.test(t) ? 'run' : /ride|cycl/i.test(t) ? 'bike' : /sail/i.test(t) ? 'sail' : /row/i.test(t) ? 'row' : /swim/i.test(t) ? 'swim' : /weight/i.test(t) ? 'gym' : /yoga|pilates/i.test(t) ? 'mob' : /interval/i.test(t) ? 'hiit' : /soccer|ball|tennis|hockey/i.test(t) ? 'ball' : 'other');
export async function icuActivities(key, today, days = 28) {
  const l = await icu(key, `/activities?oldest=${addDays(today, -days)}&newest=${today}T23:59:59`);
  return icuList(l);
}
// → { list, hidden }: hidden zählt Einträge ohne Zeiten, die Intervals.icu nicht herausgibt (z. B. von Strava)
export function icuList(l) {
  const secs = (a) => (a.type === 'Sail' ? a.elapsed_time || a.moving_time : a.moving_time || a.elapsed_time) || 0, ok = l.filter((a) => a.start_date_local && secs(a) >= 30);
  return { hidden: l.filter((a) => !secs(a) && (a._note || /strava/i.test(a.source || '') || !a.start_date_local)).length, list: ok.map((a) => { const min = Math.max(1, Math.round(secs(a) / 60));
    return { date: a.start_date_local.slice(0, 10), time: a.start_date_local.slice(11, 16), sport: icuSport(a.type), title: a.name || a.type, min, rpe: a.icu_rpe || 5, ext: 'i:' + a.id, done: { min, kcal: a.calories || null, tl: a.icu_training_load || undefined, rpe: a.icu_rpe || undefined, hr: a.average_heartrate ? Math.round(a.average_heartrate) : null, hrMax: a.max_heartrate || undefined, ...(Array.isArray(a.icu_hr_zone_times) && a.icu_hr_zone_times.some((x) => x > 0) ? { hrz: a.icu_hr_zone_times, hrb: a.icu_hr_zones || undefined } : {}), src: 'Intervals.icu' } }; }) };
}
// Alle Messwerte einer Aktivität. Die Originaldatei der Uhr ist eine Zugabe (Trainingseffekt, Body Battery): klappt sie nicht, geht es ohne.
export async function icuDetail(key, id, sport) {
  const p = `/activity/${encodeURIComponent(id)}`, sig = () => AbortSignal.timeout(30000);
  const [act, streams, fit] = await Promise.all([icu(key, `${p}?intervals=true`, { signal: sig() }), icu(key, `${p}/streams.json?types=time,heartrate,velocity_smooth,distance,altitude,cadence,watts,temp,latlng`, { signal: sig() }).catch((e) => { if (/Fehler 4(04|22)/.test(e.message)) return []; throw e; }), icuFit(key, p).catch(() => null)]);
  return { data: fromIcu(act, streams, fit, sport), strava: !!act?._note || /strava/i.test(act?.source || '') };
}
async function icuFit(key, p) {
  let b = await icu(key, `${p}/file`, { raw: true, signal: AbortSignal.timeout(12000) }); const u = new Uint8Array(b);
  if (u[0] === 0x1f && u[1] === 0x8b) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return String.fromCharCode(...new Uint8Array(b, 8, 4)) === '.FIT' ? fitExtra(await parseFitnessFile('a.fit', b)) : null;
}
export async function icuWellness(key, today, days = 28) {
  const l = await icu(key, `/wellness?oldest=${addDays(today, -days)}&newest=${today}`);
  return l.map((w) => ({ id: w.id, date: w.id, weight: w.weight ?? undefined, hr: w.restingHR ?? undefined, hrv: w.hrv ?? undefined, sleep: w.sleepSecs ? +(w.sleepSecs / 3600).toFixed(1) : undefined })).filter((w) => w.weight || w.hr || w.hrv || w.sleep);
}
export const icuEvent = (w) => ({ category: 'WORKOUT', external_id: 'et-' + w.id, start_date_local: `${w.date}T${w.time || '00:00'}:00`, type: ICU_TYPE[w.sport] || 'Workout', name: w.title || SPORTS[w.sport][0], description: w.note || '', moving_time: (w.min || 0) * 60 });
// Was ist zu senden, was zu löschen? sent = { Kennung: { d: Datum, s: Inhalt } }, nur von diesem Gerät Gesendetes. Erledigtes und Vergangenes bleibt drüben stehen.
export function icuDiff(workouts, sent, today, days = 14) {
  const to = addDays(today, days), list = workouts.filter((w) => !w.done && w.sport !== 'boat' && w.min > 0 && w.date >= today && w.date <= to), events = list.map(icuEvent), now = Object.fromEntries(events.map((e, i) => [e.external_id, { d: list[i].date, s: JSON.stringify(e) }]));
  const done = new Set(workouts.filter((w) => w.done).map((w) => 'et-' + w.id)), old = Object.entries(sent).filter(([k, v]) => v.d >= today && !done.has(k)), gone = old.filter(([k]) => !now[k]).map(([k]) => k);
  return { events, now, gone, changed: old.filter(([k, v]) => !now[k] || now[k].s !== v.s).length };
}
export const icuPush = (key, events) => icu(key, '/events/bulk?upsert=true', { method: 'POST', body: JSON.stringify(events) });
export const icuDelete = (key, ids) => icu(key, '/events/bulk-delete', { method: 'PUT', body: JSON.stringify(ids.map((external_id) => ({ external_id }))) });
