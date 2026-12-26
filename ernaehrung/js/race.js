// Wettkampf: Essen und Trinken rund um den Wettkampftag, Packliste. Ohne DOM – läuft auch in Node (Tests).
import { fuelPlan } from './calc.js';

const g5 = (x) => Math.round(x / 5) * 5, g50 = (x) => Math.round(x / 50) * 50;
export const clock = (h) => { const m = Math.round((((h % 24) + 24) % 24) * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
export const RACE = { start: '11:00', hours: 5 };
// p = { weight, age }, start = erster Start, hours = Stunden vom ersten Start bis zurück an Land
export function racePlan(p, { start = RACE.start, hours = RACE.hours, sweat = null } = {}) {
  const [h, m] = start.split(':').map(Number), s = h + m / 60, f = fuelPlan({ min: hours * 60, rpe: 6 }, p, { sweat, nextInH: 20 }), perH = [30, 60];
  return {
    eve: { c: [g5(p.weight * 6), g5(p.weight * 8)] },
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
