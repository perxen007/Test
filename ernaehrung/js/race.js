// Wettkampf: Essen und Trinken rund um den Wettkampftag, Packliste. Ohne DOM – läuft auch in Node (Tests).
import { fuelPlan, RACE_C, addDays } from './calc.js';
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
