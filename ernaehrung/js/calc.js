// Rechenkern: Energiebedarf, Makros, Trinken, Energieverfügbarkeit, Trainingsbelastung.
// Ohne DOM – läuft auch in Node (Tests).
// Quellen:
//  [P] Reber S. Ernährung für sportliche Kinder und Jugendliche. Paediatrica 2022;33(3): Protein 1,4–2 g/kg, 3–5 Portionen à ca. 20 g,
//      Fett 30–35 % der Energie, 30–60 g Kohlenhydrate/h ab 60 min Belastung.
//  [S] Schofield 1985 (Grundumsatz nach Gewicht, Alter, Geschlecht).
//  [B] Burke et al. 2011 (Kohlenhydrate in g/kg nach Trainingsumfang).
//      Neuere Übersichten für Jugendliche (Everett 2025, Nutrients 17:2792) nennen beim Protein 1,2–2 g/kg und dieselben Schwellen für die Energieverfügbarkeit.
//  [R] IOC-Konsens REDs 2023 (Energieverfügbarkeit; Schwellen 30/45 stammen von Erwachsenen und sind nur Anhaltspunkte).

export const DAY = 86400000;
export const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
export const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
export const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
export const monday = (s) => addDays(s, -((fromIso(s).getDay() + 6) % 7));
export const daysBetween = (a, b) => Math.round((fromIso(b) - fromIso(a)) / DAY);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sum = (l, f) => l.reduce((s, x) => s + (f(x) || 0), 0);

export function ageOn(birth, date) {
  const b = fromIso(birth), d = fromIso(date);
  return d.getFullYear() - b.getFullYear() - (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate()) ? 1 : 0);
}

// [S] kcal/Tag = a × kg + b
const SCHOFIELD = {
  m: [[3, 59.512, -30.4], [10, 22.706, 504.3], [18, 17.686, 658.2], [30, 15.057, 692.2], [60, 11.472, 873.1], [999, 11.711, 587.7]],
  w: [[3, 58.317, -31.1], [10, 20.315, 485.9], [18, 13.384, 692.6], [30, 14.818, 486.6], [60, 8.126, 845.6], [999, 9.082, 658.5]],
};
export function bmr({ sex, age, weight, rmr }) {
  if (rmr > 500) return rmr; // im Labor gemessen
  const one = (s) => { const [, a, b] = SCHOFIELD[s].find(([to]) => age < to); return a * weight + b; };
  return sex === 'm' || sex === 'w' ? one(sex) : (one('m') + one('w')) / 2;
}

export const PAL = { 1.4: 'Fast nur sitzen', 1.5: 'Schule/Büro, wenig zu Fuß', 1.6: 'Schule/Büro, viel zu Fuß oder mit dem Rad', 1.75: 'Körperlich aktiv über den Tag' };

// Sportarten: MET locker / mittel / hart (gerundet nach dem Compendium of Physical Activities)
export const SPORTS = {
  sail: ['Segeln', '⛵', [3, 4.5, 7]], run: ['Laufen', '🏃', [7, 9.5, 12]], bike: ['Rad', '🚴', [5.5, 8, 11]], row: ['Rudern', '🚣', [5, 7.5, 11]],
  swim: ['Schwimmen', '🏊', [5.5, 7.5, 10]], gym: ['Kraft', '🏋️', [3.5, 5, 6]], hiit: ['Intervalle/HIIT', '⚡', [6, 8, 10]], ball: ['Ballsport', '⚽', [5, 7, 10]],
  mob: ['Mobilität/Yoga', '🧘', [2.3, 2.8, 3.5]], boat: ['Boatwork', '🔧', [2.5, 3, 3.5]], other: ['Anderes', '🎯', [4, 6, 8]],
};
export const isBoat = (w) => w.sport === 'boat'; // Arbeit am Boot: kostet etwas Energie, zählt aber nicht als Training
export const INTENS = ['Locker', 'Mittel', 'Hart'];
export const intensOf = (rpe) => (rpe <= 3 ? 0 : rpe <= 6 ? 1 : 2);

export const minutes = (w) => w.done?.min ?? w.min ?? 0;
export const rpeOf = (w) => w.done?.rpe ?? w.rpe ?? 5;
export const isDone = (w) => !!w.done;

// Zusätzliche Energie durch das Training. Der Alltag (Grundumsatz × PAL) läuft in dieser Zeit im Tageswert schon mit
// und wird deshalb abgezogen – sonst zählt die Trainingszeit doppelt.
export function workoutKcal(w, p) {
  const min = minutes(w); if (!min) return 0;
  const base = bmr(p) * (p.pal || 1.5) / 1440 * min;
  const gross = w.done?.kcal > 0 ? w.done.kcal : (SPORTS[w.sport] || SPORTS.other)[2][intensOf(rpeOf(w))] * bmr(p) / 1440 * min;
  return Math.max(0, gross - base);
}
// Trainingsverbrauch über Ruhe – für die Energieverfügbarkeit
export function exerciseEnergy(w, p) {
  const min = minutes(w); if (!min) return 0;
  const rest = bmr(p) / 1440 * min;
  return Math.max(0, (w.done?.kcal > 0 ? w.done.kcal : (SPORTS[w.sport] || SPORTS.other)[2][intensOf(rpeOf(w))] * rest) - rest);
}

// [B] Kohlenhydrat-Korridor in g/kg nach Trainingszeit des Tages (locker zählt halb)
export function carbCorridor(workouts) {
  const h = sum(workouts, (w) => (isBoat(w) ? 0 : minutes(w)) / 60 * [0.5, 1, 1.15][intensOf(rpeOf(w))]);
  if (h < 0.5) return { h, range: [3, 5], label: 'Ruhetag / sehr leicht' };
  if (h < 1.5) return { h, range: [5, 7], label: 'Normaler Trainingstag' };
  if (h < 4) return { h, range: [6, 10], label: 'Harter Trainingstag' };
  return { h, range: [8, 12], label: 'Sehr langer Tag' };
}

// Rund um Wettkämpfe: Kohlenhydrate in g/kg am Tag davor (eve), am Wettkampftag (race) und am Tag danach (after), je nach Priorität
export const RACE_C = { eve: { A: [7, 8], B: [6, 8], C: [5, 7] }, race: { A: [6, 8], B: [6, 8], C: [5, 7] }, after: { A: [5, 7], B: [5, 7], C: [4, 6] } };
const RACE_T = { eve: 'Tag vor dem Wettkampf', race: 'Wettkampftag', after: 'Erholung nach dem Wettkampf' };

// Tagesbedarf. p = { sex, age, weight, pal, rmr }, race = { phase, prio } oder null
export function dayNeed(p, workouts = [], race = null) {
  const est = race?.phase === 'race' && !workouts.some((w) => minutes(w) > 0); if (est) workouts = [{ sport: race.sport || 'sail', min: 180, rpe: race.prio === 'C' ? 6 : 7 }]; // noch nichts eingetragen: wie im Trainingsplan
  const n = baseNeed(p, workouts); if (!race) return n;
  // Mehr Kohlenhydrate, Fett an die untere Grenze. Nie weniger als ohne Wettkampf.
  const g = RACE_C[race.phase][race.prio] || RACE_C[race.phase].C, c = Math.max(n.c, (g[0] + g[1]) / 2 * p.weight), f = c > n.c ? n.fRange[0] : n.f, kcal = Math.max(n.kcal, n.p * 4 + f * 9 + c * 4), up = c > n.c;
  return { ...n, phase: race.phase, est, extra: kcal - n.kcal, kcal, range: [kcal * 0.9, kcal * 1.1], c, f, cRange: up ? g.map((x) => x * p.weight) : n.cRange, cPerKg: c / p.weight, corridor: { ...n.corridor, range: n.corridor.range[0] > g[0] ? n.corridor.range : g, label: RACE_T[race.phase] } };
}
function baseNeed(p, workouts) {
  const b = bmr(p), everyday = b * (p.pal || 1.5), growth = p.age < 18 ? 30 : 0; // Wachstum: rund 15 g Gewebe/Tag × 2 kcal/g
  const train = sum(workouts, (w) => workoutKcal(w, p)), kcal = everyday + growth + train;
  const teen = p.age < 19, prot = [1.4 * p.weight, 2 * p.weight];
  const fatPct = teen ? [0.30, 0.35] : [0.25, 0.35], fat = fatPct.map((x) => x * kcal / 9);
  const mid = (r) => (r[0] + r[1]) / 2;
  const pT = mid(prot), corridor = carbCorridor(workouts);
  // Lange Tage: Fett an die untere Grenze, damit Platz für Kohlenhydrate ist
  const fT = corridor.h >= 1.5 ? fat[0] : mid(fat);
  const cT = Math.max(0, (kcal - pT * 4 - fT * 9) / 4);
  return { bmr: b, everyday, growth, train, kcal, range: [kcal * 0.9, kcal * 1.1], p: pT, pRange: prot, f: fT, fRange: fat, c: cT, cRange: [cT * 0.9, cT * 1.1], cPerKg: cT / p.weight, corridor,
    portions: clamp(Math.round(pT / 20), 3, 6), meal: Math.max(20, 0.3 * p.weight) };
}

// ---- Trinken ----
// Schweißrate aus Wiegen vor/nach dem Training (kg), Getrunkenem (ml) und Dauer (min)
export function sweatRate({ before, after, drank = 0, min }) {
  const loss = (before - after) * 1000 + drank;
  return { lossMl: loss, perHour: min ? loss / (min / 60) : NaN, pct: (before - after) / before * 100 };
}
export const baseDrink = (age) => (age < 10 ? 950 : age < 13 ? 1150 : age < 15 ? 1300 : 1500);
export function meanSweat(tests) { const l = tests.filter((t) => t.perHour > 50 && t.perHour < 3500).slice(-5); return l.length ? sum(l, (t) => t.perHour) / l.length : null; }

// Schweißrate fürs Trinken: eigene Tests gehen vor, sonst die Schätzung der Uhr (mindestens zwei Trainings, möglichst dieselbe Sportart)
export function sweatBasis(tests, workouts, sport) {
  const t = meanSweat(tests); if (t) return { rate: t, src: 'test', n: Math.min(5, tests.length) };
  const l = workouts.filter((w) => w.done?.sweatMl > 0 && w.done.min >= 30).sort((a, b) => a.date.localeCompare(b.date)).map((w) => ({ sport: w.sport, r: w.done.sweatMl / (w.done.min / 60) })).filter((x) => x.r > 50 && x.r < 3500), own = l.filter((x) => x.sport === sport), use = (own.length >= 2 ? own : l).slice(-5);
  return use.length < 2 ? null : { rate: sum(use, (x) => x.r) / use.length, src: 'watch', n: use.length };
}
// ---- Pulszonen ---- Sekunden je Zone (3 bis 7 Zonen, wie bei Intervals.icu eingestellt) → Anteile locker / mittel / hart
export function hrSplit(z) {
  const n = z?.length || 0, all = sum(z || [], (x) => x || 0); if (n < 3 || all < 300) return null;
  const [a, b] = n >= 6 ? [2, 4] : n >= 4 ? [2, 3] : [1, 2], part = (i, j) => sum(z.slice(i, j), (x) => x || 0) / all; return { sec: all, easy: part(0, a), mid: part(a, b), hard: part(b, n) };
}
export const hrTooHard = (w) => { const s = hrSplit(w.done?.hrz); return !!s && w.planned !== false && ['run', 'bike', 'row', 'swim'].includes(w.sport) && w.min > 0 && w.rpe <= 3 && s.easy < 0.7; };
export function hrTotal(workouts) { // gewichtet nach Zeit
  const l = workouts.map((w) => hrSplit(w.done?.hrz)).filter(Boolean), sec = sum(l, (x) => x.sec); return sec ? { n: l.length, sec, ...Object.fromEntries(['easy', 'mid', 'hard'].map((k) => [k, sum(l, (x) => x[k] * x.sec) / sec])) } : null;
}

// Essen und Trinken rund um eine Einheit
export function fuelPlan(w, p, { sweat = null, nextInH = Infinity } = {}) {
  const min = minutes(w), h = min / 60, hard = intensOf(rpeOf(w)), adult = p.age >= 19, out = {};
  const g = (x) => Math.round(x / 5) * 5;
  const big = min >= 90 || hard === 2;
  out.before = big ? { c: [g(p.weight * 1), g(p.weight * 2)], text: '2–3 h vorher eine kohlenhydratreiche, fettarme Mahlzeit' } : { c: [g(p.weight * 0.5), g(p.weight)], text: '1–3 h vorher eine normale Mahlzeit oder ein kleiner Snack' };
  const long = min > 150 && hard >= 1 && adult;
  out.during = min > 60 ? { perH: long ? [60, 90] : [30, 60], c: (long ? [60, 90] : [30, 60]).map((x) => g(x * h)), text: long ? 'Traubenzucker und Fruchtzucker mischen, vorher im Training üben' : 'z. B. Banane, Riegel, Brot oder verdünnter Saft' } : { perH: [0, 0], c: [0, 0], text: 'Bis 60 Minuten reicht Wasser' };
  const rate = sweat ? [sweat * 0.6, sweat * 0.8] : [400, 800];
  out.drink = { ml: rate.map((x) => Math.round(x * h / 50) * 50), own: !!sweat };
  const fast = nextInH < 24 || min >= 90;
  out.after = { c: fast ? [g(p.weight * 1), g(p.weight * 1.2)] : [g(p.weight * 0.5), g(p.weight)], p: Math.round(Math.max(20, 0.3 * p.weight)), text: fast ? 'möglichst in der ersten Stunde' : 'mit der nächsten Mahlzeit' };
  return out;
}

// ---- Energieverfügbarkeit [R] ----
export function leanMass(p) { // fettfreie Masse; ohne Messung grob geschätzt
  if (p.ffm > 10) return { kg: p.ffm, measured: true };
  const share = p.sex === 'm' ? 0.86 : p.sex === 'w' ? 0.78 : 0.82;
  return { kg: p.weight * share, measured: false };
}
export const energyAvailability = (kcalIn, exercise, ffm) => (kcalIn - exercise) / ffm;
// days: [{ complete, ea }]. Warnung nur bei genug vollständig erfassten Tagen – Lücken im Tagebuch sehen sonst wie zu wenig Essen aus.
export function eaStatus(days) {
  const ok = days.filter((d) => d.complete && Number.isFinite(d.ea));
  if (ok.length < 4) return { level: 'unknown', n: ok.length };
  const mean = sum(ok, (d) => d.ea) / ok.length;
  return { level: mean < 30 ? 'low' : mean < 40 ? 'watch' : 'ok', mean, n: ok.length };
}

// ---- Trainingsbelastung (Session-RPE nach Foster: Minuten × Anstrengung 1–10) ----
export const load = (w) => (isBoat(w) ? 0 : minutes(w) * rpeOf(w));
export const plannedLoad = (w) => (w.min || 0) * (w.rpe ?? 5);
// Belastungspunkte für die Fitness-Kurve: der Wert von Intervals.icu, sonst geschätzt aus Minuten × Anstrengung.
// Der Umrechnungsfaktor kommt aus den eigenen Trainings, die beides haben (ab 5 Stück), sonst 6 (1 h mittel ≈ 50 Punkte).
export function loadFactor(workouts) {
  const l = workouts.filter((w) => w.done?.tl > 0 && load(w) > 0).map((w) => load(w) / w.done.tl).sort((a, b) => a - b); return l.length < 5 ? 6 : Math.max(3, Math.min(20, l[Math.floor(l.length / 2)]));
}
// Fitness = 42-Tage-, Ermüdung = 7-Tage-Mittel (exponentiell, wie bei Intervals.icu), Form = Fitness − Ermüdung. Nach heute zählt das Geplante.
export function formCurve(workouts, from, to, today = iso(Date.now())) {
  const k = loadFactor(workouts), by = {}, raw = {}; for (const w of workouts) if (isDone(w) || w.date > today) { by[w.date] = (by[w.date] || 0) + (w.done?.tl > 0 ? w.done.tl : load(w) / k); raw[w.date] = (raw[w.date] || 0) + load(w); }
  const first = Object.keys(by).sort()[0]; if (!first) return [];
  const a = 1 - Math.exp(-1 / 42), b = 1 - Math.exp(-1 / 7); let fit = 0, fat = 0; const out = [];
  for (let d = first < from ? first : from; d <= to; d = addDays(d, 1)) {
    fit += ((by[d] || 0) - fit) * a; fat += ((by[d] || 0) - fat) * b;
    if (d >= from) out.push({ date: d, load: raw[d] || 0, fit, fat, form: fit - fat });
  }
  return out;
}
// Bereiche der Form: [ab, Name, Farbe, Erklärung], von oben nach unten
export const ZONES = [[20, 'Übergang', '--z1', 'Du hast länger wenig trainiert, die Fitness sinkt.'], [5, 'Frisch', '--z2', 'Du bist ausgeruht. Gut für Wettkämpfe.'], [-10, 'Grauzone', '--z3', 'Weder besonders frisch noch besonders belastet.'], [-30, 'Optimal', '--z4', 'Belastung, die dich besser macht, wenn du dich auch erholst.'], [-Infinity, 'Hohes Risiko', '--z5', 'Sehr viel Belastung in kurzer Zeit. Plane jetzt Erholung ein.']];
export const zoneOf = (form) => ZONES.find(([v]) => form >= v);
export function weekStats(workouts, mon) {
  const end = addDays(mon, 6), l = workouts.filter((w) => !isBoat(w) && w.date >= mon && w.date <= end), done = l.filter(isDone);
  return { n: l.length, nDone: done.length, planMin: sum(l, (w) => w.min || 0), doneMin: sum(done, minutes), planLoad: sum(l, plannedLoad), doneLoad: sum(done, load) };
}
// Sprung gegenüber dem Mittel der vier Wochen davor
export function rampWarning(workouts, mon) {
  const cur = weekStats(workouts, mon), prev = [1, 2, 3, 4].map((k) => weekStats(workouts, addDays(mon, -7 * k)).doneLoad).filter((x) => x > 0);
  if (prev.length < 3) return null;
  const mean = sum(prev, (x) => x) / prev.length, now = Math.max(cur.planLoad, cur.doneLoad), ratio = now / mean;
  return ratio > 1.3 ? { ratio, mean, now } : null;
}

export const PHASES = { base: ['Grundlage', '--s1'], build: ['Aufbau', '--s2'], spec: ['Wettkampfnah', '--s4'], race: ['Wettkampf', '--s4'], peak: ['Feinschliff', '--fg'], taper: ['Zuspitzen', '--s3'], rest: ['Pause', '--muted'] };

// ---- Nährstoffe ----
export const NUTR = {
  kcal: ['Energie', 'kcal', 0], p: ['Protein', 'g', 0], c: ['Kohlenhydrate', 'g', 0], f: ['Fett', 'g', 0], fib: ['Ballaststoffe', 'g', 0], sug: ['Zucker', 'g', 0], sat: ['Gesättigte Fette', 'g', 0],
  ca: ['Kalzium', 'mg', 0], fe: ['Eisen', 'mg', 1], vd: ['Vitamin D', 'µg', 1], mg: ['Magnesium', 'mg', 0], zn: ['Zink', 'mg', 1], k: ['Kalium', 'mg', 0], b12: ['Vitamin B12', 'µg', 1], fol: ['Folat', 'µg', 0], vc: ['Vitamin C', 'mg', 0],
  va: ['Vitamin A', 'µg', 0], b1: ['Vitamin B1', 'mg', 1], b2: ['Vitamin B2', 'mg', 1], b6: ['Vitamin B6', 'mg', 1], ve: ['Vitamin E', 'mg', 1], iod: ['Jod', 'µg', 0], se: ['Selen', 'µg', 0], na: ['Natrium', 'mg', 0],
};
export const MACROS = ['kcal', 'p', 'c', 'f'];
export const MICROS = ['ca', 'fe', 'vd', 'mg', 'zn', 'k', 'b12', 'fol', 'vc', 'va', 'b1', 'b2', 'b6', 've', 'iod', 'se'];
export const KEY_MICROS = ['ca', 'fe', 'vd', 'mg'];
// Tagesreferenz je Alter: [ab 7, ab 11, ab 15, ab 18]; m/w getrennt, wo nötig. EFSA-Referenzwerte (Summary Report 2017, Tab. 2, 5, 7, 9, 11),
// Kalzium (13–18 J. 1200 mg) und Vitamin D nach DGE, Eisen (Stand 2023) und Jod (Stand 2025) in microRef ganz nach DGE. Gilt für die Allgemeinbevölkerung, nicht als Zielwert für Supplemente.
const REF = {
  fib: [16, 19, 21, 25], ca: [800, 1150, 1200, 1000], vd: [20, 20, 20, 20], mg: { m: [230, 300, 300, 350], w: [230, 250, 250, 300] },
  zn: { m: [7.4, 10.7, 14.2, 11.7], w: [7.4, 10.7, 11.9, 9.3] }, k: [1800, 2700, 3500, 3500], b12: [2.5, 3.5, 4, 4], fol: [200, 270, 330, 330], vc: { m: [45, 70, 100, 110], w: [45, 70, 90, 95] },
  va: { m: [400, 600, 750, 750], w: [400, 600, 650, 650] }, b2: [1, 1.4, 1.6, 1.6], b6: { m: [1, 1.4, 1.7, 1.7], w: [1, 1.4, 1.6, 1.6] }, ve: { m: [9, 13, 13, 13], w: [9, 11, 11, 11] }, se: [35, 55, 70, 70],
};
export function microRef(p, kcal = 2500) {
  const i = p.age < 11 ? 0 : p.age < 15 ? 1 : p.age < 18 ? 2 : 3, out = {};
  for (const [k, v] of Object.entries(REF)) out[k] = Array.isArray(v) ? v[i] : p.sex === 'm' || p.sex === 'w' ? v[p.sex][i] : Math.max(v.m[i], v.w[i]);
  out.fe = p.age < 10 ? 10 : p.age < 13 ? 14 : p.sex === 'm' ? 11 : 16; // 16 mg gelten mit Periode, ohne 11 mg
  out.iod = p.age < 13 ? 120 : 150;
  if (p.age === 10) { out.mg = p.sex === 'w' ? 250 : 300; out.ve = p.sex === 'w' ? 11 : 13; } // andere Altersgrenzen bei Magnesium und Vitamin E
  if (p.age >= 13 && p.age < 19) out.ca = 1200;
  out.b1 = 0.1 * kcal * 0.004184; // 0,1 mg je MJ
  return out;
}

// Summe von Einträgen: items = [{ g, n: { kcal, … je 100 g } }]. cover[k] = Anteil der Energie, für den der Nährstoff bekannt ist.
export function total(items) {
  const out = {}, cover = {}; let e = 0;
  for (const it of items) {
    const q = (it.g || 0) / 100, kc = (it.n.kcal || 0) * q; e += kc;
    for (const k of Object.keys(NUTR)) if (it.n[k] != null && Number.isFinite(+it.n[k])) { out[k] = (out[k] || 0) + it.n[k] * q; cover[k] = (cover[k] || 0) + kc; }
  }
  for (const k of Object.keys(cover)) cover[k] = e ? cover[k] / e : 1;
  return { ...Object.fromEntries(MACROS.map((k) => [k, 0])), ...out, cover };
}
// Rezept → Nährwerte je 100 g fertiges Gericht
export function recipeFood(r) {
  const t = total(r.items), w = r.cooked || sum(r.items, (i) => i.g) || 1, n = {};
  for (const k of Object.keys(NUTR)) if (t[k] != null && (MACROS.includes(k) || t.cover[k] > 0.6)) n[k] = t[k] / w * 100;
  return { id: 'r:' + r.id, name: r.name, n, portion: Math.round(w / (r.portions || 1)), src: 'Rezept' };
}

export const csvCell = (x) => { let s = x == null ? '' : typeof x === 'number' ? String(+x.toFixed(2)).replace('.', ',') : String(x); if (typeof x === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows) => '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');

// ---- Morgen-Check ----
// b: sleepQ 0 schlecht/1 mittel/2 gut, sleep h, tired und sore 1–5, pain 0–2, sick, hr, hrv; hist: frühere Tage (für den eigenen Normalwert)
const med = (l) => { const s = [...l].sort((a, b) => a - b); return s.length < 5 ? null : s[Math.floor(s.length / 2)]; };
const sleepOf = (b) => b.sleepQ ?? (b.sleep ? (b.sleep < 6.5 ? 0 : b.sleep < 8 ? 1 : 2) : null);
export const checkDone = (b) => sleepOf(b) != null && !!b.tired && !!b.sore && b.pain != null && b.sick != null;
export function readiness(b, hist = []) {
  const why = [], q = sleepOf(b); let s = 0; const add = (n, t) => { if (n) { s += n; why.push(t); } };
  if (q != null) add(2 - q, q ? 'mittlerer Schlaf' : 'schlechter Schlaf');
  if (b.tired) add(b.tired >= 4 ? 2 : b.tired === 3 ? 1 : 0, b.tired >= 4 ? 'sehr müde' : 'etwas müde');
  if (b.sore) add(b.sore >= 4 ? 2 : b.sore === 3 ? 1 : 0, b.sore >= 4 ? 'starker Muskelkater' : 'etwas Muskelkater');
  const hr = med(hist.map((x) => x.hr).filter(Boolean)), hrv = med(hist.map((x) => x.hrv).filter(Boolean));
  if (hr && b.hr) add(b.hr >= hr + 7 ? 1 : 0, `Ruhepuls höher als sonst (${b.hr} statt ${hr})`);
  if (hrv && b.hrv) add(b.hrv <= hrv * 0.8 ? 1 : 0, 'HRV niedriger als sonst');
  if (b.sick) return { level: 'rest', cause: 'sick', why: ['krank'] };
  if (b.pain === 2) return { level: 'rest', cause: 'pain', why: ['starke Schmerzen'] };
  return { level: s >= 4 || (b.pain === 1 && s >= 2) ? 'easy' : s >= 2 || b.pain === 1 ? 'watch' : 'ok', cause: b.pain === 1 ? 'pain' : null, why: b.pain === 1 ? ['leichte Schmerzen', ...why] : why };
}
// Einheit für heute kürzen und lockerer machen (easy) oder streichen (rest); „was“ merkt sich das Original
export function soften(w, level) {
  const { auto, was, ...r } = w, o = was || { min: w.min, rpe: w.rpe, title: w.title, auto };
  return { ...r, was: o, ...(level === 'rest' ? { min: 0, rpe: 1, title: `Pause (war: ${o.title})` } : { min: Math.max(20, Math.round((o.min || 0) * 0.6 / 5) * 5), rpe: Math.min(4, o.rpe || 4), title: o.title }) };
}
export function unsoften(w) { const { was, ...r } = w; if (!was) return w; const o = { ...r, min: was.min, rpe: was.rpe, title: was.title }; if (was.auto) o.auto = true; return o; }

// ---- Wassertage ---- (ein Tag zählt einmal, egal wie viele Einheiten)
export function waterSeason(today, start = '08-01') { const y = +today.slice(0, 4), a = `${y}-${start}`, from = a <= today ? a : `${y - 1}-${start}`; return { from, to: addDays(`${+from.slice(0, 4) + 1}-${start}`, -1) }; }
export function waterDays(workouts, events, { from, to }, today) {
  const done = new Set(workouts.filter((w) => w.sport === 'sail' && isDone(w) && w.date >= from && w.date <= to && w.date <= today).map((w) => w.date)), plan = new Set(), free = new Set();
  const each = (e, f) => { for (let k = 0; k < Math.max(1, e.days || 1); k++) { const d = addDays(e.date, k); if (d >= today && d >= from && d <= to) f(d); } };
  for (const w of workouts) if (w.sport === 'sail' && !isDone(w) && w.min > 0 && w.date >= today && w.date <= to) plan.add(w.date);
  for (const e of events) { if (['camp', 'race', 'base', undefined].includes(e.type)) each(e, (d) => plan.add(d)); if (['off', 'sick', 'travel'].includes(e.type)) each(e, (d) => free.add(d)); }
  for (const d of [...free, ...done]) plan.delete(d);
  const months = {}; for (const d of done) months[d.slice(0, 7)] = (months[d.slice(0, 7)] || 0) + 1;
  return { done: done.size, plan: plan.size, months };
}

// ---- Nährwerte im Überblick ---- days: [{ e: total(), n: dayNeed() }] → Durchschnitt je Tag. micro.q = Anteil vom Richtwert, null bei zu wenigen Angaben
export function nutrients(days, ref) {
  const n = days.length, avg = (f) => days.reduce((s, x) => s + f(x), 0) / (n || 1), e = Object.fromEntries(MACROS.map((k) => [k, avg((x) => x.e[k] || 0)])), kc = e.c * 4 + e.p * 4 + e.f * 9;
  const one = (k) => { const l = days.filter((x) => x.e[k] != null), cov = avg((x) => (x.e[k] == null ? 0 : x.e.cover[k] || 0)), v = l.length && cov >= 0.5 ? l.reduce((s, x) => s + x.e[k], 0) / l.length : null; return { k, v, cov, ref: ref[k] ?? null, q: v != null && ref[k] ? v / ref[k] : null }; };
  const R = (k) => [0, 1].map((i) => avg((x) => x.n[k][i])), share = kc ? [e.c * 4, e.f * 9, e.p * 4].map((x) => x / kc) : null;
  return { e, share: share && { c: share[0], f: share[1], p: share[2] }, goal: { c: R('cRange'), p: R('pRange'), f: R('fRange'), kcal: R('range') }, one };
}

// ---- Erholung ---- days: [{ date, b (Befinden), load }], ältester zuerst. Vergleicht die letzten 7 Tage mit den drei Wochen davor.
export function recovery(days, age = 18) {
  const mean = (l) => (l.length ? sum(l, (x) => x) / l.length : null), get = (l, k) => l.map((x) => x.b?.[k]).filter((x) => x != null && x !== '').map(Number), last = days.slice(-7), prev = days.slice(-28, -7), out = { notes: [] };
  for (const k of ['sleep', 'tired', 'sore', 'hr', 'hrv']) { const a = get(last, k), b = get(prev, k); out[k] = { now: a.length >= 3 ? mean(a) : null, was: b.length >= 5 ? mean(b) : null, n: a.length }; }
  const la = sum(last, (x) => x.load || 0) / 7, lb = sum(prev, (x) => x.load || 0) / Math.max(1, prev.length), up = lb > 0 && la > lb * 1.2, want = age < 18 ? [8, 10] : [7, 9], { sleep: s, tired: t, sore: o, hr } = out;
  if (s.now != null && s.now < want[0]) out.notes.push(['sleep', `Du schläfst im Schnitt weniger als ${want[0]} Stunden. ${age < 18 ? 'Jugendliche' : 'Erwachsene'} brauchen meist ${want[0]} bis ${want[1]}, mit viel Training eher mehr.`]);
  if (t.now != null && t.was != null && t.now >= t.was + 0.7) out.notes.push(['tired', up ? 'Du bist müder als sonst, und dein Training war zuletzt mehr. Plane einen lockeren oder freien Tag ein.' : 'Du bist müder als sonst, obwohl dein Training nicht mehr geworden ist. Schlaf, Essen, Schule oder ein Infekt können dahinterstecken.']);
  if (o.now != null && o.was != null && o.now >= o.was + 0.7) out.notes.push(['sore', 'Du hast mehr Muskelkater als sonst.']);
  if (hr.now != null && hr.was != null && hr.now >= hr.was + 5) out.notes.push(['hr', 'Dein Ruhepuls ist höher als sonst. Das kann von viel Training, wenig Schlaf oder einem Infekt kommen.']);
  return out;
}

// ---- Ziele ----
// Einheiten der Bestwerte; true = kleiner ist besser
export const UNITS = { kg: ['kg', false], x: ['Wiederholungen', false], s: ['Sekunden halten', false], t: ['Sekunden, schneller ist besser', true], cm: ['cm', false] };
export function bests(list) { // [{ name, value, unit, date }] → je Übung Bestwert, letzter Wert und Verlauf
  const by = {}; for (const x of [...list].sort((a, b) => a.date.localeCompare(b.date))) (by[`${x.name.trim().toLowerCase()}|${x.unit}`] ??= []).push(x);
  return Object.values(by).map((l) => { const low = UNITS[l[0].unit]?.[1], best = l.reduce((a, b) => (low ? b.value < a.value : b.value > a.value) ? b : a); return { name: l.at(-1).name, unit: l[0].unit, best, first: l[0], last: l.at(-1), list: l }; }).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
// Wie steht es um ein Ziel? g.kind: 'week' (n-mal pro Woche), 'best' (Bestwert), sonst selbst eingeschätzt (pct)
// → { q: Anteil 0–1, mood: done | ahead | track | behind | late | start, … }. Wochen mit Krankheit oder Ferien zählen nicht.
export function goalState(g, { workouts = [], events = [], best = [], today }) {
  const out = { q: 0 };
  if (g.kind === 'week') {
    const mon = monday(today), cnt = (m) => workouts.filter((w) => w.done && w.date >= m && w.date <= addDays(m, 6) && (g.sport ? w.sport === g.sport : !isBoat(w))).length;
    const from = g.from || today, first = monday(from) === from ? from : addDays(monday(from), 7), free = (m) => [0, 1, 2, 3, 4, 5, 6].filter((i) => events.some((e) => ['sick', 'off'].includes(e.type) && e.date <= addDays(m, i) && addDays(e.date, Math.max(1, e.days || 1) - 1) >= addDays(m, i))).length >= 3;
    out.weeks = []; for (let m = addDays(mon, -84); m < mon; m = addDays(m, 7)) if (m >= first) { const n = cnt(m); out.weeks.push({ mon: m, n, ok: n >= g.n, free: n < g.n && free(m) }); }
    const c = out.weeks.filter((w) => !w.free); out.now = cnt(mon); out.hits = c.filter((w) => w.ok).length; out.counted = c.length; out.free = free(mon); out.q = clamp(out.now / g.n, 0, 1);
    const r = out.counted ? out.hits / out.counted : null; out.mood = out.q >= 1 ? 'done' : out.free || r == null ? 'start' : r >= 0.8 ? 'ahead' : r >= 0.5 ? 'track' : 'behind'; return out;
  }
  if (g.kind === 'best') {
    const b = bests(best).find((x) => x.name.trim().toLowerCase() === g.name.trim().toLowerCase() && x.unit === g.unit), low = UNITS[g.unit]?.[1];
    if (b) { const start = g.start ?? b.first.value; out.cur = b.best.value; out.start = start; out.q = (low ? out.cur <= g.target : out.cur >= g.target) ? 1 : start === g.target ? 0 : clamp((out.cur - start) / (g.target - start), 0, 0.99); }
  } else out.q = g.done ? 1 : (g.pct || 0) / 100;
  if (out.q >= 1) out.mood = 'done'; else if (g.by && g.by < today) out.mood = 'late';
  else { const el = g.by && g.from ? daysBetween(g.from, today) / Math.max(1, daysBetween(g.from, g.by)) : 0; out.mood = el <= 0.1 ? (out.q >= 0.25 ? 'track' : 'start') : out.q >= el + 0.1 ? 'ahead' : out.q >= el - 0.15 ? 'track' : 'behind'; }
  return out;
}
