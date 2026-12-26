// Wettkampf: Essen und Trinken rund um den Wettkampftag, Packliste. Ohne DOM – läuft auch in Node (Tests).
import { fuelPlan, RACE_C, addDays, daysBetween } from './calc.js';
import { typeOf, covers, endOf } from './plan.js';

const g5 = (x) => Math.round(x / 5) * 5, g50 = (x) => Math.round(x / 50) * 50;
export const clock = (h) => { const m = Math.round((((h % 24) + 24) % 24) * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
// Welche Rolle spielt der Tag? Wettkampf geht vor Vortag, Vortag vor Erholung; bei mehreren zählt der wichtigste. Wer krank ist, isst nach Gefühl.
export function racePhase(events, d) {
  if (events.some((e) => typeOf(e) === 'sick' && covers(e, d))) return null;
  const l = events.filter((e) => typeOf(e) === 'race'), next = addDays(d, 1), was = addDays(d, -1);
  for (const [phase, f] of [['race', (e) => covers(e, d)], ['eve', (e) => e.date === next], ['after', (e) => endOf(e) === was]]) { const x = l.filter(f).sort((a, b) => (a.prio || 'C').localeCompare(b.prio || 'C'))[0]; if (x) return { phase, prio: x.prio || 'C' }; }
  return null;
}
// Vor dem Start leicht und fettarm, danach Kohlenhydrate und Protein. k = Bereich (0 Frühstück, 1 Mittag, 2 Abend, 3 Snacks)
export const raceWhen = (phase, k) => (phase === 'race' ? (k === 2 ? 'after' : 'before') : phase === 'eve' && k === 2 ? 'before' : null);
export const RACE = { start: '11:00', hours: 5 };
// p = { weight, age }, start = erster Start, hours = Stunden vom ersten Start bis zurück an Land
export function racePlan(p, { start = RACE.start, hours = RACE.hours, sweat = null, prio = 'B' } = {}) {
  const [h, m] = start.split(':').map(Number), s = h + m / 60, f = fuelPlan({ min: hours * 60, rpe: 6 }, p, { sweat, nextInH: 20 }), perH = [30, 60];
  return {
    eve: { c: (RACE_C.eve[prio] || RACE_C.eve.C).map((x) => g5(p.weight * x)) },
    morning: { at: clock(s - 3), c: [g5(p.weight), g5(p.weight * 2)], ml: [g50(p.weight * 5), g50(p.weight * 7)] },
    snack: { at: clock(s - 1) },
    during: { perH, c: perH.map((x) => g5(x * hours)), ml: f.drink.ml, own: f.drink.own },
    after: { at: clock(s + hours), c: f.after.c, p: f.after.p },
  };
}
export const FOODS = [['Banane', 25], ['Müsliriegel', 20], ['Brötchen mit Marmelade', 45], ['0,5 l Saftschorle, halb und halb', 25]];
const PACK = ['Trinkflaschen, gefüllt', 'Essen für unterwegs', 'Essen für danach', 'Startunterlagen und Ausweis', 'Eigene Medikamente', 'Wechselkleidung und Handtuch', 'Sonnencreme und Mütze', 'Ladekabel'];
const SAIL = ['Schwimmweste', 'Neopren oder Trockenanzug', 'Segelschuhe und Handschuhe', 'Uhr und Vakaros, geladen'];
export const packList = (sport) => [...PACK, ...(sport === 'sail' ? SAIL : ['Sportkleidung und Schuhe'])];

// Eine gemeinsame Liste für alle Termine. Je Termin stehen in kv „race“ nur Haken (ok) und Abweichungen: nur hier (own), hier weggelassen (off).
// Ältere Stände hatten je Termin eine ganze Liste (pack): Was nicht in der gemeinsamen steht, bleibt als „nur hier“ erhalten.
const packRec = (list, r = {}) => (r.pack ? { ok: r.pack.filter((x) => x.ok).map((x) => x.t), own: r.pack.map((x) => x.t).filter((t) => !list.includes(t)), off: [] } : { ok: r.ok || [], own: r.own || [], off: r.off || [] });
export const packItems = (list, rec) => { const r = packRec(list, rec); return [...list.filter((t) => !r.off.includes(t)).map((t) => ({ t, own: false })), ...r.own.filter((t) => !list.includes(t)).map((t) => ({ t, own: true }))].map((x) => ({ ...x, ok: r.ok.includes(x.t) })); };
export const packOff = (list, rec) => packRec(list, rec).off.filter((t) => list.includes(t));
// op: tick, add, del, back (wieder dazunehmen). here = nur für diesen Termin. Gibt die neue Liste und die neuen Einträge zurück.
// Jede Änderung an Haken und Einträgen bekommt ihre Zeit (at), damit der Abgleich zwei Geräte Punkt für Punkt zusammenführt (merge.js)
export function packChange(list, race, id, op, t, here = false, now = Date.now()) {
  const r = change(list, race, id, op, t, here);
  for (const [k, x] of Object.entries(r.race)) if (x !== race[k]) { const old = packRec(list, race[k]), at = { ...x.at }; for (const f of ['ok', 'own', 'off']) for (const y of new Set([...old[f], ...x[f]])) if (old[f].includes(y) !== x[f].includes(y)) at[`${f}|${y}`] = Math.max(now, (at[`${f}|${y}`] || 0) + 1); r.race[k] = { ...x, at }; }
  return r;
}
function change(list, race, id, op, t, here) {
  const all = { ...race }, no = (l) => l.filter((x) => x !== t), set = (k, f) => { const { pack, ...rest } = all[k] || {}; all[k] = { ...rest, ...f(packRec(list, all[k])) }; }; let next = list;
  if (op === 'tick') set(id, (r) => ({ ...r, ok: r.ok.includes(t) ? no(r.ok) : [...r.ok, t] }));
  else if (op === 'back') set(id, (r) => ({ ...r, off: no(r.off) }));
  else if (op === 'add' && here) set(id, (r) => ({ ...r, own: list.includes(t) ? r.own : [...no(r.own), t], off: no(r.off) }));
  else if (op === 'del' && (here || !list.includes(t))) set(id, (r) => ({ ok: no(r.ok), own: no(r.own), off: list.includes(t) ? [...no(r.off), t] : r.off }));
  else {
    next = op === 'add' ? [...no(list), t] : no(list);
    for (const k of Object.keys(all)) { const r = packRec(list, all[k]); if (all[k].pack || r.own.includes(t) || r.off.includes(t) || (op === 'del' && r.ok.includes(t))) set(k, () => ({ ok: op === 'del' && !r.own.includes(t) ? no(r.ok) : r.ok, own: op === 'add' ? no(r.own) : r.own, off: no(r.off) })); }
  }
  return { list: next, race: all };
}
// Wann packen? Am Tag vor dem Reisetag zum Wettkampf oder Trainingslager, ohne Reisetag am Tag vor dem Beginn. Ein Reisetag ohne Termin bekommt eine eigene Liste, die Rückreise keine.
export function packDays(events) {
  const trips = events.filter((e) => ['race', 'camp'].includes(typeOf(e))), travel = events.filter((e) => typeOf(e) === 'travel').sort((a, b) => a.date.localeCompare(b.date)), used = new Set(), gap = (a, b) => daysBetween(endOf(a), b.date);
  const out = trips.map((e) => { const l = travel.filter((t) => t.date <= e.date && gap(t, e) <= 2); l.forEach((t) => used.add(t)); return { date: addDays((l[0] || e).date, -1), e }; });
  for (const t of travel) if (!used.has(t) && !trips.some((e) => e.date <= t.date && gap(e, t) <= 2)) out.push({ date: addDays(t.date, -1), e: t });
  return out;
}
