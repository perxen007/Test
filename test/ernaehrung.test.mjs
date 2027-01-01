// Rechen-Tests der Kombüse (ernaehrung/): node --test test/ernaehrung.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../ernaehrung/js/calc.js';
import { zip, yearXlsx } from './zip.mjs';
import { BASE, search, matchAi, importTable, importXlsx } from '../ernaehrung/js/foods.js';
import { checkEan, decodeImage, offFood } from '../ernaehrung/js/barcode.js';
import { allergyCheck } from '../ernaehrung/js/recipes.js';
import { clean, costOf } from '../ernaehrung/js/ai.js';
import { compass, hints, parse as wxParse, sky, sum as wxSum } from '../ernaehrung/js/weather.js';
import { assign, icuDiff, icuEvent, icuList, matchSail } from '../ernaehrung/js/link.js';

const teen = { sex: 'm', age: 16, weight: 60, pal: 1.5 };
const near = (a, b, t) => assert.ok(Math.abs(a - b) <= t, `${a} statt ${b}`);

test('Grundumsatz nach Schofield, Messwert hat Vorrang', () => {
  near(C.bmr(teen), 17.686 * 60 + 658.2, 0.1); near(C.bmr({ ...teen, sex: 'w' }), 13.384 * 60 + 692.6, 0.1);
  assert.equal(C.bmr({ ...teen, rmr: 1800 }), 1800); assert.ok(C.bmr({ ...teen, sex: 'x' }) < C.bmr(teen));
});
test('Alter am Tag, Datum über Zeitumstellung und Jahreswechsel', () => {
  assert.equal(C.ageOn('2010-03-29', '2026-03-28'), 15); assert.equal(C.ageOn('2010-03-29', '2026-03-29'), 16);
  assert.equal(C.addDays('2026-03-28', 2), '2026-03-30'); assert.equal(C.addDays('2026-12-31', 1), '2027-01-01'); assert.equal(C.monday('2027-01-03'), '2026-12-28'); assert.equal(C.daysBetween('2026-10-24', '2026-10-26'), 2);
});
test('Tagesbedarf: Werte aus dem Pädiatrie-Artikel, mehr Training = mehr Kohlenhydrate', () => {
  const rest = C.dayNeed(teen, []), hard = C.dayNeed(teen, [{ sport: 'sail', min: 180, rpe: 7 }]);
  assert.deepEqual(rest.pRange.map(Math.round), [84, 120]); near(rest.fRange[0], rest.kcal * 0.3 / 9, 0.1); near(rest.fRange[1], rest.kcal * 0.35 / 9, 0.1);
  assert.ok(hard.kcal > rest.kcal + 500 && hard.c > rest.c + 100, `${rest.kcal} → ${hard.kcal}`); near(hard.p * 4 + hard.c * 4 + hard.f * 9, hard.kcal, 1); assert.ok(rest.portions >= 3 && rest.portions <= 6);
});
test('Uhr-Kalorien enthalten den Ruheanteil – der zählt nicht doppelt', () => {
  const k = C.workoutKcal({ min: 60, done: { min: 60, kcal: 500 } }, teen); near(k, 500 - C.bmr(teen) * 1.5 / 24, 0.1);
  assert.equal(C.workoutKcal({ sport: 'mob', min: 600, done: { min: 600, kcal: 10 } }, teen), 0);
});
test('Essen rund ums Training: ab 60 min 30–60 g/h, Jugendliche nie mehr', () => {
  assert.deepEqual(C.fuelPlan({ min: 60, rpe: 5 }, teen).during.perH, [0, 0]); assert.deepEqual(C.fuelPlan({ min: 240, rpe: 8 }, teen).during.perH, [30, 60]); assert.deepEqual(C.fuelPlan({ min: 240, rpe: 8 }, { ...teen, age: 25 }).during.perH, [60, 90]);
  const s = C.sweatRate({ before: 60, after: 59.2, drank: 400, min: 90 }); near(s.perHour, 800, 1); assert.ok(C.fuelPlan({ min: 60, rpe: 5 }, teen, { sweat: 800 }).drink.ml[1] <= 800);
});
test('Energie-Warnung nur mit genug vollständigen Tagen', () => {
  const d = (ea, complete = true) => ({ ea, complete });
  assert.equal(C.eaStatus([d(20), d(20), d(20)]).level, 'unknown'); assert.equal(C.eaStatus(Array(7).fill(d(10, false))).level, 'unknown'); assert.equal(C.eaStatus(Array(4).fill(d(25))).level, 'low'); assert.equal(C.eaStatus(Array(5).fill(d(46))).level, 'ok');
});
test('Belastung, Sprungwarnung', () => {
  const ws = [-28, -21, -14, -7, 0].map((k) => ({ date: C.addDays('2026-03-04', k), sport: 'run', min: 60, rpe: 5, done: { min: k ? 60 : 120, rpe: 5 } }));
  assert.ok(C.rampWarning(ws, '2026-03-02').ratio > 1.9); assert.equal(C.rampWarning(ws, '2026-02-23'), null);
  const f = C.formCurve(ws, '2026-02-20', '2026-03-05'); assert.equal(f.length, 14); assert.ok(f.at(-1).fat > f.at(-1).fit);
});
test('Grundsortiment: Kalorien passen zu den Makros', () => {
  assert.ok(BASE.length > 100);
  for (const f of BASE) { const n = f.n, k = n.p * 4 + n.c * 4 + n.f * 9 + n.fib * 2; assert.ok(Object.values(n).every(Number.isFinite), f.name); assert.ok(f.name === 'Tee, ungesüßt' || Math.abs(k - n.kcal) <= Math.max(16, n.kcal * 0.1), `${f.name}: ${n.kcal} statt ${k}`); }
});
test('Suche und Zuordnung der KI-Treffer', () => {
  assert.match(search(BASE, 'nudeln gekocht')[0].name, /^Nudeln, gekocht/); assert.match(search(BASE, 'hähnchen')[0].name, /Hähnchen/); assert.match(search(BASE, 'Ei')[0].name, /Hühnerei/); assert.equal(search(BASE, 'xyzqq').length, 0); assert.match(search(BASE, 'Möhre')[0].name, /Karotten/);
  assert.match(matchAi(BASE, 'Nudeln', { kcal: 350 }).name, /roh/); assert.match(matchAi(BASE, 'Nudeln', { kcal: 150 }).name, /gekocht/); assert.equal(matchAi(BASE, 'Banane', { kcal: 500 }), null);
});
test('Summe kennt fehlende Nährstoffe, Rezept je 100 g', () => {
  const t = C.total([{ g: 200, n: { kcal: 100, p: 10, ca: 50 } }, { g: 100, n: { kcal: 200, p: 0 } }]); assert.equal(t.kcal, 400); assert.equal(t.p, 20); assert.equal(t.ca, 100); assert.equal(t.cover.ca, 0.5); assert.equal(t.fe, undefined);
  const r = C.recipeFood({ id: 1, name: 'x', portions: 2, cooked: 400, items: [{ g: 200, n: { kcal: 300, p: 10, c: 1, f: 1 } }] }); assert.equal(r.n.kcal, 150); assert.equal(r.portion, 200);
});
test('Tabellen-Import: Einheiten, Dezimalkomma, Anführungszeichen, Quellenspalten', () => {
  const r = importTable('\ufeffBLS Code;Lebensmittelbezeichnung;ENERCC Energie (Kilokalorien) [kcal/100g];ENERCC Datenherkunft;PROT625 Protein (Nx6,25) [g/100g];CA Calcium [mg/100g];VITD Vitamin D [µg/100g];FE Eisen [µg/100g]\r\nB1;"Brot; dunkel";"215,5";Analyse;7,2;25;;2200\r\nB2;Leer;;;;;;\r\n');
  assert.equal(r.foods.length, 1); assert.deepEqual(r.foods[0], { id: 'b:B1', name: 'Brot; dunkel', n: { kcal: 215.5, p: 7.2, ca: 25, fe: 2.2 }, src: 'Import' }); assert.throws(() => importTable('a;b\n1;2'));
});
test('CSV: keine Formeln, deutsches Komma', () => { assert.equal(C.csvCell('=1+1'), "'=1+1"); assert.equal(C.csvCell(1.5), '1,5'); assert.equal(C.csvCell(-2), '-2'); assert.equal(C.csvCell('a;"b"'), '"a;""b"""'); });

// EAN-Bild erzeugen: Breite je Modul, Unschärfe, Rauschen, Drehung um 90°
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'], PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const inv = (s) => [...s].map((b) => 1 - b).join(''), rev = (s) => [...s].reverse().join('');
export function bits(code) { const half = code.length === 13 ? 6 : 4, d = [...(half === 6 ? code.slice(1) : code)].map(Number), par = half === 6 ? PAR[+code[0]] : 'LLLL'; return '101' + d.slice(0, half).map((x, i) => (par[i] === 'L' ? L[x] : rev(inv(L[x])))).join('') + '01010' + d.slice(half).map((x) => inv(L[x])).join('') + '101'; }
function picture(code, { mod = 3, noise = 0, turn = false, flip = false } = {}) {
  let s = seed(7); const b = bits(code), W = Math.round((b.length + 40) * mod), H = 200, img = { width: turn ? H : W, height: turn ? W : H, data: new Uint8ClampedArray(W * H * 4) };
  const v = (x) => { let a = 0; for (let k = 0; k < 8; k++) { const i = Math.floor((x + (k - 3.5) / 5) / mod - 20); a += b[i] === '1' ? 40 : 215; } return a / 8; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = v(flip ? W - 1 - x : x) + (s() - 0.5) * noise - x / W * 40, o = (turn ? x * H + y : y * W + x) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = c; img.data[o + 3] = 255; }
  return img;
}
function seed(a) { return () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; }; }
test('Barcode: Prüfziffer, EAN-13, EAN-8, Rauschen, gedreht, kopfüber, kein Fehlalarm', () => {
  assert.ok(checkEan('4006381333931') && !checkEan('4006381333932') && checkEan('96385074'));
  for (const c of ['4006381333931', '3017620422003', '7613034626844', '96385074']) for (const o of [{}, { mod: 2.3 }, { noise: 40 }, { turn: true }, { flip: true }]) assert.equal(decodeImage(picture(c, o)), c, `${c} ${JSON.stringify(o)}`);
  const s = seed(3), n = { width: 600, height: 300, data: Uint8ClampedArray.from({ length: 720000 }, () => s() * 255) }; assert.equal(decodeImage(n), null);
});
test('Open Food Facts: Gramm in mg/µg, ohne Kalorien kein Eintrag', () => {
  const f = offFood({ code: '1', product_name: 'Milch', brands: 'A,B', nutriments: { 'energy-kcal_100g': 64, proteins_100g: 3.4, calcium_100g: 0.12, 'vitamin-d_100g': 0.000001 } });
  assert.equal(f.name, 'Milch (A)'); assert.equal(f.n.ca, 120); assert.equal(f.n.vd, 1); assert.equal(offFood({ product_name: 'x', nutriments: {} }), null); assert.equal(offFood({ product_name: 'x', nutriments: { energy_100g: 418.4 } }).n.kcal, 100);
});
test('KI-Antwort: unmögliche Werte fallen weg, Kosten', () => {
  const it = (g, kcal) => ({ name: 'a', search: 'a', grams: g, grams_min: g, grams_max: g, per100: { kcal, p: 200 } });
  const r = clean({ is_food: true, title: 't', items: [it(100, 50), it(-5, 50), it(100, 5000)], questions: ['a', 'b', 'c'] }); assert.equal(r.items.length, 1); assert.equal(r.items[0].est.p, undefined); assert.equal(r.questions.length, 2); assert.equal(clean({ is_food: true, items: [] }).isFood, false);
  near(costOf('claude-opus-5-6', { input_tokens: 3000, output_tokens: 1000 }), 0.032, 1e-6);
});
test('Training zuordnen: offener Plan wird erledigt, Doppelte erkannt', () => {
  const w = { date: '2026-01-02', time: '15:03', sport: 'sail', title: 'S', min: 90, ext: 'f:1', done: { min: 90, kcal: 400 } };
  const r = assign(w, [{ id: 'p', date: '2026-01-02', time: '15:00', sport: 'sail', title: 'Plan', min: 100, rpe: 7 }]).rec; assert.equal(r.id, 'p'); assert.equal(r.done.rpe, 7); assert.equal(r.min, 100);
  assert.ok(assign(w, [{ ...w }]).dup); assert.ok(assign({ ...w, ext: 'i:9' }, [w]).dup); assert.ok(!assign({ ...w, time: '18:00', ext: 'i:9' }, [w]).dup);
  assert.equal(icuEvent({ id: 'a', date: '2026-01-02', time: '15:00', sport: 'sail', min: 90 }).moving_time, 5400);
});

test('BLS-Import direkt aus ZIP mit Excel-Datei: leere Zellen, Umlaute, zwei Tabellen', async () => {
  const S = ['BLS Code', 'Lebensmittelbezeichnung', 'ENERCC Energie (Kilokalorien) [kcal/100g]', 'PROT625 Protein [g/100g]', 'CA Calcium [mg/100g]', 'X1', 'Käse &amp; Brot'], s = (r, i) => `<c r="${r}" t="s"><v>${i}</v></c>`;
  const x = zip([['xl/sharedStrings.xml', `<sst>${S.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`, true], ['xl/worksheets/sheet1.xml', `<sheetData><row r="1">${S.slice(0, 5).map((_, i) => s('ABCDE'[i] + 1, i)).join('')}</row><row r="2">${s('A2', 5)}${s('B2', 6)}<c r="C2"><v>250.5</v></c><c r="D2" s="1"/><c r="E2"><v>1.2E2</v></c></row></sheetData>`, true]]);
  const z = zip([['a/Klein.xlsx', 'x'], ['a/Daten.xlsx', x]]), r = await importXlsx(z.buffer.slice(z.byteOffset, z.byteOffset + z.length));
  assert.deepEqual(r.foods, [{ id: 'b:X1', name: 'Käse & Brot', n: { kcal: 250.5, ca: 120 }, src: 'Import' }]); await assert.rejects(importXlsx(new ArrayBuffer(50)));
});
test('Richtwerte: Stichproben aus den EFSA-Tabellen', () => {
  const r = (sex, age) => C.microRef({ sex, age }); assert.equal(r('m', 16).zn, 14.2); assert.deepEqual([['m', 9], ['w', 10], ['m', 12], ['m', 13], ['w', 13], ['w', 16], ['m', 16], [undefined, 16]].map((x) => r(...x).fe), [10, 14, 14, 11, 16, 16, 11, 16]); assert.deepEqual([9, 12, 13, 16, 30].map((a) => r('w', a).iod), [120, 120, 150, 150, 150]); assert.equal(r('m', 10).mg, 300); assert.equal(r('w', 9).mg, 230); assert.equal(r('w', 30).fe, 16);
});

import * as P from '../ernaehrung/js/plan.js';
import { RECIPES, INGR, allowed, suggest, mealTarget, scaled, webQuery, WEB } from '../ernaehrung/js/recipes.js';
const PLAN = { start: '2027-01-04', target: '2027-04-24', hours: 6, days: [{ min: 0 }, { min: 60 }, { min: 120, water: true }, { min: 45 }, { min: 0 }, { min: 150, water: true }, { min: 150, water: true }] };
const EV = [{ name: 'DM', date: '2027-04-24', days: 2, prio: 'A' }, { type: 'camp', name: 'Lager', date: '2027-02-15', days: 6 }, { name: 'Test', date: '2027-03-20', days: 2, prio: 'C' }, { type: 'sick', date: '2027-01-20', days: 3 }, { type: 'off', date: '2027-03-29', days: 7 }];
test('Plan: Zyklen lückenlos für jede Länge, Belastung steigt langsam, leichte Wochen, Zuspitzen', () => {
  for (let n = 4; n <= 60; n++) for (const age of [13, 17]) {
    const w = P.weeksOf({ ...PLAN, target: C.addDays('2027-01-09', 7 * (n - 1)) }, [], age), m = P.mesosOf(w); assert.equal(w.length, n); assert.equal(w.at(-1).phase, 'taper');
    for (let i = 1; i < m.length; i++) assert.equal(C.addDays(m[i - 1].to, 1), m[i].from);
    const load = w.filter((x) => !x.light && !['peak', 'taper'].includes(x.phase)).map((x) => x.vol); for (let i = 1; i < load.length; i++) assert.ok(load[i] <= load[i - 1] * 1.08 && load[i] <= 525);
    assert.ok(w.at(-1).vol < Math.max(...load) * 0.6); if (n >= 10) assert.ok(w.some((x) => x.light));
  }
  assert.deepEqual(P.weeksOf({ ...PLAN, target: '2027-01-16' }), []); assert.deepEqual(P.mesosOf(P.weeksOf(PLAN)).map((x) => x.phase), ['base', 'build', 'spec', 'peak', 'taper']);
});
test('Plan: Lager, Trainingswettkampf, Ferien, Krankheit, Segeln nur an Bootstagen, freie Tage', () => {
  const b = P.build(PLAN, { events: EV, age: 16 }), on = (d) => b.workouts.filter((w) => w.date === d);
  assert.equal(on('2027-02-16').length, 2); assert.equal(on('2027-02-18').length, 1); assert.equal(on('2027-02-21').length + on('2027-02-22').length, 0, 'Pause nach dem Lager');
  assert.match(on('2027-03-20')[0].title, /Wettkampf: Test/); assert.match(on('2027-03-19')[0].title, /Vorbereitung/); assert.equal(b.workouts.filter((w) => w.date >= '2027-03-29' && w.date <= '2027-04-04').length, 0);
  assert.equal(on('2027-01-21').length, 0); assert.equal(on('2027-01-23')[0].rpe, 3); assert.ok(b.weeks[6].camp && !b.weeks[6].light);
  for (const w of b.workouts) { const d = (C.fromIso(w.date).getDay() + 6) % 7, special = EV.some((e) => P.covers(e, w.date)); assert.ok(w.min >= 20 && w.rpe >= 1); if (!special && w.sport === 'sail') assert.ok(PLAN.days[d].water, w.date); assert.match(w.note, /^Ziel: /); }
  assert.equal(new Set(b.workouts.map((w) => w.id)).size, b.workouts.length); assert.equal(b.workouts.filter((w) => w.date > '2027-04-25').length, 0);
  const seven = P.build({ ...PLAN, days: Array(7).fill({ min: 90 }) }, { age: 17, sport: 'run' }); for (const w of seven.weeks) assert.ok(new Set(seven.workouts.filter((x) => C.monday(x.date) === w.mon).map((x) => x.date)).size <= 6);
});
test('Plan: eigene, erledigte und gestrichene Tage bleiben, weniger geschafft = niedriger weiter', () => {
  const own = [{ id: 'x', date: '2027-01-06', min: 30 }, { id: 'y', date: '2027-01-09', auto: true, done: { min: 60 } }], b = P.build({ ...PLAN, skip: { '2027-01-10': 1 } }, { workouts: own, from: '2027-01-05' }); assert.ok(!b.workouts.some((w) => ['2027-01-06', '2027-01-09', '2027-01-10'].includes(w.date)));
  const ws = P.build(PLAN).workouts.map((w) => ({ ...w, ...(w.date < '2027-01-18' ? { done: { min: w.min * 0.5 } } : {}) })), a = P.adherence(PLAN, ws, '2027-01-20'); assert.equal(a.from, '2027-01-18'); near(a.f, 0.6, 0.02);
  assert.equal(P.adherence(PLAN, P.build(PLAN).workouts, '2027-01-20'), null); assert.ok(P.weeksOf({ ...PLAN, adjust: a })[2].vol < P.weeksOf(PLAN)[2].vol);
});
test('Plan: eigene Einheiten zählen zum Wochenumfang', () => {
  const sum = (ws) => { const b = P.build(PLAN, { workouts: ws }); return b.workouts.filter((w) => w.date <= '2027-01-10').reduce((s, w) => s + w.min, 0); }, a = sum([]), b = sum([{ id: 'x', date: '2027-01-06', min: 180 }]); near(a, 360, 25); assert.ok(b + 180 <= 385, `${b}`); assert.equal(sum([{ id: 'x', date: '2027-01-06', min: 400 }]), 0);
});
test('Rezepte: Allergien, Ernährung, Abneigung, Ziel und Training', () => {
  for (const r of RECIPES) { assert.ok(r.sum.kcal > 200 && r.sum.kcal < 900, r.name); assert.ok(r.steps.length); }
  const milk = suggest({ kind: 1, target: { kcal: 700, p: 35, c: 90 }, prefs: { allergy: ['milch', 'gluten'] } }); assert.ok(milk.length >= 3); for (const x of milk) for (const i of x.r.items) assert.ok(!/milch|gluten/.test(INGR[i.name][0]));
  for (const k of [0, 1, 2, 3]) for (const diet of ['schwein', 'veggie', 'vegan']) assert.ok(suggest({ kind: k, target: { kcal: 500, p: 25, c: 70 }, prefs: { diet } }).length, `${k} ${diet}`);
  assert.ok(RECIPES.filter((r) => allowed(r, { diet: 'vegan' })).every((r) => !/Milch|Honig|Ei|Hähnchen|Lachs|Käse|quark/i.test(r.items.map((i) => i.name).join().replace(/Reis/g, ''))));
  assert.ok(!suggest({ kind: 1, target: { kcal: 700, p: 35, c: 90 }, prefs: { dislike: 'Nudeln, Pilze' } }).some((x) => /Nudel/.test(x.r.name)));
  assert.match(suggest({ kind: 2, target: { kcal: 700, p: 35, c: 90 }, have: 'Linsen und Karotten' })[0].r.name, /Linsen/); assert.ok(suggest({ kind: 3, target: { kcal: 350, p: 15, c: 50 }, when: 'before' })[0].r.sum.f < 9);
  const t = mealTarget({ kcal: 3000, p: 110, c: 420 }, { kcal: 2900, p: 100, c: 400 }, 2, [0, 1]); assert.ok(t.kcal >= 600, 'keine winzigen Portionen'); assert.equal(scaled(RECIPES[0], 1.5)[0].g, 105);
});
test('Rezepte im Internet: Suchwort nach dem, was fehlt', () => {
  const need = { p: 100, c: 400 }, q = (o) => webQuery({ need, eaten: { p: 40, c: 300 }, kind: 2, ...o });
  assert.deepEqual(q({}), { less: 'p', q: 'proteinreich' }); assert.equal(q({ have: 'Reis, Eier', diet: 'veggie' }).q, 'vegetarisch proteinreich Reis'); assert.equal(q({ eaten: { p: 90, c: 100 } }).q, 'Nudeln'); assert.equal(q({ when: 'before', kind: 3 }).q, 'Banane'); assert.equal(q({ eaten: { p: 120, c: 420 } }).q, 'Abendessen');
  assert.equal(WEB.chefkoch[1]('Süß/ & sauer'), 'https://www.chefkoch.de/rs/s0/S%C3%BC%C3%9F%20%20%26%20sauer/Rezepte.html'); assert.match(WEB.google[1]('Reis'), /q=Reis%20Rezept$/);
});

import { readYearPlan, parse, guessMain } from '../ernaehrung/js/yearplan.js';
test('Jahresplan aus Excel: Legende, Monatswechsel, Gruppen, Laydays, fremde Farben', async () => {
  const x = yearXlsx('2027-01', 4, [['2027-01-28', 7, 0, 3], ['2027-01-29', 5, 1, 1, 'Lager Süd'], ['2027-02-03', 1, 1, 5], ['2027-02-10', 4, 1, 1, 'Nur für uns nur BB'], ['2027-02-10', 4, 2, 1, 'Trainer unklar'], ['2027-02-14', 1, 1, 6, 'Layday'], ['2027-02-15', 3, 1, 1, 'Lager 2'], ['2027-02-18', 3, 1, 1, 'Lager 3'], ['2027-02-21', 1, 1, 6, 'Feiertag'], ['2027-03-05', 2, 1, 2, 'Pokal'], ['2027-04-20', 5, 1, 2, 'EM See'], ['2027-03-01', 14, 0, 4]]), r = await readYearPlan(x.buffer.slice(x.byteOffset, x.byteOffset + x.length)), f = (k) => r.events.filter((e) => e.kind === k).map((e) => [e.date, e.days, e.name]);
  assert.deepEqual(r.groups.map((g) => g.code), ['AA', 'BB']); assert.deepEqual(f('camp'), [['2027-01-29', 5, 'Lager Süd'], ['2027-02-10', 4, 'Nur für uns nur BB'], ['2027-02-15', 3, 'Lager 2'], ['2027-02-18', 3, 'Lager 3']]); assert.deepEqual(f('hol'), [['2027-01-28', 7, 'Ferien AA'], ['2027-03-01', 14, 'Ferien BB']]);
  assert.deepEqual(f('race'), [['2027-03-05', 2, 'Pokal'], ['2027-04-20', 5, 'EM See']]); assert.deepEqual(f('off'), [['2027-02-14', 1, 'Layday']]); assert.equal(f('travel').length, 1);
  const n = r.events.find((e) => e.date === '2027-02-10'); assert.deepEqual([n.only, n.unsure, n.note], [['BB'], true, 'Trainer unklar']); assert.equal(guessMain(r.events.filter((e) => e.kind === 'race')).name, 'EM See'); assert.equal(parse(new Map()), null); await assert.rejects(readYearPlan(new ArrayBuffer(40)));
});
test('Plan: Lager direkt vor dem Hauptwettkampf bleibt leicht', () => {
  const l = P.build(PLAN, { events: [EV[0], { type: 'camp', date: '2027-04-19', days: 5 }] }).workouts.filter((w) => w.date >= '2027-04-19' && w.date < '2027-04-24'); assert.equal(l.length, 5); assert.ok(l.every((w) => w.min <= 90)); assert.match(l.at(-1).title, /Vorbereitung/);
});
test('Plan: Schulferien ändern nichts, Reisetage frei, Stützpunkttraining fest', () => {
  const b = (ev) => P.build(PLAN, { events: ev }).workouts, a = b([]); assert.deepEqual(b([{ type: 'hol', date: '2027-01-20', days: 14 }]), a);
  assert.equal(b([{ type: 'travel', date: '2027-01-06' }]).filter((w) => w.date === '2027-01-06').length, 0); const s = b([{ type: 'base', date: '2027-01-04' }]).filter((w) => w.date === '2027-01-04'); assert.equal(s.length, 1); assert.equal(s[0].sport, 'sail');
  assert.ok(b([{ type: 'ath', date: '2027-01-04', days: 7 }]).filter((w) => w.date < '2027-01-11').every((w) => w.sport !== 'sail'));
});
test('Intervals.icu: Aktivität ohne Bewegungszeit zählt, Einträge ohne Daten werden gemeldet', () => {
  const r = icuList([{ id: 1, start_date_local: '2026-12-20T10:00:00', type: 'Sail', moving_time: 0, elapsed_time: 7200 }, { id: 2, start_date_local: '2026-12-21T10:00:00', type: 'WeightTraining', moving_time: null, elapsed_time: 1800 }, { id: 3, source: 'STRAVA', start_date_local: '2026-12-22T10:00:00', _note: 'x' }]);
  assert.equal(r.hidden, 1); assert.deepEqual(r.list.map((x) => x.done.min), [120, 30]);
});
test('Morgen-Check: Ampel, Schmerzen und Krankheit gehen vor, eigener Ruhepuls', () => {
  const ok = { sleepQ: 2, tired: 1, sore: 1, pain: 0, sick: 0 }, L = (x, h) => C.readiness({ ...ok, ...x }, h).level; assert.ok(C.checkDone(ok) && !C.checkDone({ sleepQ: 2, tired: 1 }));
  assert.equal(L({}), 'ok'); assert.equal(L({ tired: 3, sore: 3 }), 'watch'); assert.equal(L({ sleepQ: 0, tired: 5 }), 'easy'); assert.equal(L({ pain: 1 }), 'watch'); assert.equal(L({ pain: 1, tired: 5 }), 'easy'); assert.equal(L({ pain: 2 }), 'rest'); assert.equal(L({ sick: 1 }), 'rest');
  const h = Array.from({ length: 6 }, () => ({ hr: 50 })); assert.equal(L({ tired: 3, hr: 58 }, h), 'watch'); assert.equal(L({ tired: 3, hr: 55 }, h), 'ok'); assert.equal(L({ tired: 3, hr: 58 }, h.slice(3)), 'ok');
  const w = { id: 'a', auto: true, min: 100, rpe: 7, title: 'X' }, e = C.soften(w, 'easy'); assert.deepEqual([e.min, e.rpe, e.auto], [60, 4, undefined]); assert.deepEqual(C.unsoften(e), w); assert.equal(C.soften(e, 'rest').min, 0); assert.deepEqual(C.unsoften(C.soften(e, 'rest')), w);
});
test('Wassertage: jeder Tag einmal, geplant ohne Doppelte, Saisonwechsel', () => {
  const s = C.waterSeason('2026-12-26'); assert.deepEqual(s, { from: '2026-08-01', to: '2027-07-31' }); assert.equal(C.waterSeason('2026-08-01').from, '2026-08-01'); assert.equal(C.waterSeason('2026-07-31').from, '2025-08-01');
  const w = (date, sport, done, min = 60) => ({ date, sport, min, ...(done ? { done: { min } } : {}) }), r = C.waterDays([w('2026-07-30', 'sail', 1), w('2026-08-02', 'sail', 1), w('2026-08-02', 'sail', 1), w('2026-09-02', 'run', 1), w('2026-12-20', 'sail'), w('2027-01-16', 'sail'), w('2027-02-01', 'sail'), w('2027-02-02', 'sail', 0, 0)], [{ type: 'camp', date: '2027-01-16', days: 5 }, { type: 'travel', date: '2027-01-20', days: 1 }, { type: 'race', date: '2027-08-01', days: 3 }, { type: 'hol', date: '2027-03-01', days: 9 }], s, '2026-12-26');
  assert.deepEqual([r.done, r.plan, r.months], [1, 5, { '2026-08': 1 }]);
});
test('Analyse zu Segel-Einheiten: eigenes Boot, mehrdeutig bleibt leer, fehlende Tage', () => {
  const t = (h) => new Date(`2026-12-20T${h}`).getTime(), w = [{ id: 1, date: '2026-12-20', time: '10:00', sport: 'sail', ext: 'i:1', done: { min: 120 } }], v = (id, boat, start = t('10:10')) => ({ ext: 'v:' + id, boat, start, min: 100, sail: { id, tackLoss: 8 } });
  assert.equal(matchSail(w, [v('a', 'A')]).changed[0].done.sail.id, 'a'); assert.equal(matchSail(w, [v('a', 'A'), v('b', 'B')]).changed.length, 0); assert.equal(matchSail(w, [v('a', 'A'), v('b', 'B')], ['B']).changed[0].done.sail.id, 'b'); assert.equal(matchSail(w, [v('a', 'A')], ['B']).changed.length, 0);
  assert.deepEqual(matchSail(w, [v('c', 'A', new Date('2026-12-18T10:00').getTime())]).missing, ['2026-12-18']); assert.equal(matchSail(matchSail(w, [v('a', 'A')]).changed, [v('a', 'A')]).changed.length, 0);
});
test('Plan: Wassertraining nur als Platzhalter', () => {
  const b = P.build({ ...PLAN, open: true }, { events: EV }).workouts, s = b.filter((x) => x.sport === 'sail' && !/^Wettkampf/.test(x.title)); assert.ok(s.length > 20 && s.every((x) => x.title === 'Segeln' && /Trainer/.test(x.note))); assert.ok(b.some((x) => x.sport === 'gym' && /Hauptteil/.test(x.note)));
});
test('Plan senden: nur Geplantes, Gelöschtes weg, Erledigtes und Fremdes bleibt', () => {
  const T = '2026-12-26', w = (id, date, x = {}) => ({ id, date, sport: 'run', title: 'L', min: 60, ...x }), a = icuDiff([w('a', T), w('b', '2027-01-09'), w('c', '2027-01-10'), w('d', '2026-12-25'), w('e', T, { min: 0 }), w('f', T, { done: { min: 5 } })], {}, T);
  assert.deepEqual([a.events.map((e) => e.external_id), a.gone, a.changed], [['et-a', 'et-b'], [], 0]);
  assert.equal(icuDiff([w('a', T), w('b', '2027-01-09')], a.now, T).changed, 0); assert.equal(icuDiff([w('a', T, { min: 50 }), w('b', '2027-01-09')], a.now, T).changed, 1);
  const g = icuDiff([w('a', T, { done: { min: 60 } })], { ...a.now, 'et-alt': { d: '2026-12-01', s: '' } }, T); assert.deepEqual([g.events.length, g.gone], [0, ['et-b']]);
});
test('Belastung einstellen: leichter, schwerer mit Grenze, ab da alles, zurück, Festes bleibt', () => {
  const B = (p) => P.build(p, { events: EV }).workouts, ws = P.weeksOf(PLAN, EV), base = B(PLAN), m = (l, a, b = a) => l.filter((x) => C.monday(x.date) >= a && C.monday(x.date) <= b).reduce((s, x) => s + x.min, 0), rest = (l, a) => l.filter((x) => C.monday(x.date) !== a);
  for (const w of ws.filter((x) => m(base, x.mon) > 200)) { const a = B(P.setEase(PLAN, w.mon, 80)), b = B(P.setEase(PLAN, w.mon, 60)), h = P.setEase(PLAN, w.mon, 120), c = B(h), o = m(base, w.mon);
    assert.ok(m(a, w.mon) < o && m(b, w.mon) < m(a, w.mon) && m(c, w.mon) >= o, `${w.mon} ${o} ${m(a, w.mon)} ${m(b, w.mon)} ${m(c, w.mon)}`); for (const l of [a, b, c]) assert.deepEqual(rest(l, w.mon), rest(base, w.mon)); assert.ok(b.filter((x) => C.monday(x.date) === w.mon && !/^Wettkampf/.test(x.title)).every((x) => x.rpe <= 5));
    const rpe = (l) => l.map((x) => [x.id, x.rpe]); assert.deepEqual(rpe(c), rpe(base)); if (w.light || ['peak', 'taper'].includes(w.phase)) assert.deepEqual(c, base); }
  const up = P.setEase(PLAN, ws[0].mon, 120, true), v = P.weeksOf(up, EV), cap = 525; assert.ok(v[0].vol > ws[0].vol && v.every((x, i) => x.vol >= ws[i].vol && x.vol <= cap && (x.vol === ws[i].vol || x.vol <= 1.15 * Math.max(360, ...v.slice(Math.max(0, i - 3), i).map((y) => y.vol)) + 1)));
  assert.equal(P.weeksOf(P.setEase(P.setEase(PLAN, ws[0].mon, 50, true), ws[4].mon, 120), EV)[4].vol, ws[4].vol); // nach leichten Wochen kein Sprung nach oben
  const mid = ws[4].mon, all = P.setEase(PLAN, mid, 80, true); assert.equal(m(B(all), ws[0].mon, ws[3].mon), m(base, ws[0].mon, ws[3].mon)); const q = m(B(all), mid, ws.at(-1).mon) / m(base, mid, ws.at(-1).mon); assert.ok(q > 0.7 && q < 0.92, q);
  const later = P.setEase(all, ws[8].mon, 100, true); assert.deepEqual([3, 4, 7, 8, 12].map((i) => P.easeOf(later, ws[i].mon)), [100, 80, 80, 100, 100]); assert.equal(P.easeOf(P.setEase(all, ws[6].mon, 100), ws[6].mon), 100); assert.deepEqual(B(P.setEase(all, mid, 100, true)), base);
  const ev = [...EV, { type: 'base', date: '2027-01-12', days: 1 }], g = (p) => P.build(p, { events: ev }).workouts.find((x) => x.date === '2027-01-12'); assert.deepEqual(g(P.setEase(PLAN, '2027-01-11', 60)), g(PLAN));
});
test('Fitness-Kurve: Werte von Intervals.icu, Schätzung geeicht, Vorschau, Bereiche', () => {
  const T = '2026-06-30', w = (k, x) => ({ date: C.addDays(T, -k), sport: 'run', min: 60, rpe: 5, done: { min: 60, ...x } }), one = C.formCurve([w(0, { tl: 42 })], T, T, T)[0]; assert.ok(Math.abs(one.fit - 42 * (1 - Math.exp(-1 / 42))) < 1e-9 && Math.abs(one.form - (one.fit - one.fat)) < 1e-9);
  assert.equal(C.loadFactor([w(1)]), 6); const l = [1, 2, 3, 4, 5].map((k) => w(k, { tl: 30 })); assert.equal(C.loadFactor(l), 10); assert.deepEqual(C.formCurve([...l, w(0)], T, T, T).map((p) => p.fit), C.formCurve([...l, w(0, { tl: 30 })], T, T, T).map((p) => p.fit));
  const plan = { date: C.addDays(T, 3), sport: 'run', min: 60, rpe: 5 }, missed = { ...plan, date: C.addDays(T, -2) }, c = C.formCurve([w(9, { tl: 50 }), plan, missed], C.addDays(T, -5), C.addDays(T, 5), T), at = (k) => c.find((p) => p.date === C.addDays(T, k)); assert.ok(at(3).fat > at(2).fat && at(-2).fat < at(-3).fat);
  assert.deepEqual([25, 20, 5, 0, -10, -11, -30, -31].map((f) => C.zoneOf(f)[1]), ['Übergang', 'Übergang', 'Frisch', 'Grauzone', 'Grauzone', 'Optimal', 'Optimal', 'Hohes Risiko']);
});
test('Wetter: Zusammenfassung, Windrichtung über Nord, Hinweise', () => {
  const t = Array.from({ length: 24 }, (_, h) => `2026-12-27T${String(h).padStart(2, '0')}:00`), f = (g) => t.map((_, h) => g(h)), d = wxParse({ hourly: { time: t, temperature_2m: f((h) => h / 2), weather_code: f((h) => (h === 15 ? 95 : 3)), precipitation_probability: f(() => 40), wind_speed_10m: f((h) => (h < 12 ? 10 : 18.4)), wind_gusts_10m: f((h) => (h === 16 ? 31 : 20)), wind_direction_10m: f((h) => (h % 2 ? 350 : 10)) } })['2026-12-27'];
  const s = wxSum(d); assert.deepEqual([s.tmin, s.tmax, s.code, s.wmin, s.wmax, s.gust, s.dir], [5, 9, 95, 10, 18, 31, 'N']); assert.deepEqual(hints(s, 'sail'), ['Gewitter möglich', 'starke Böen bis 31 kn', 'kalt, warm anziehen']); assert.deepEqual(hints(wxSum(d, 10, 11.5), 'run'), []); assert.equal(wxSum(d, 10, 11.5).wmax, 10);
  assert.equal(wxSum(undefined), null); assert.deepEqual(hints(null, 'sail'), []); assert.deepEqual([0, 2, 3, 48, 63, 82, 99].map((c) => sky(c)[2]), ['klar', 'leicht bewölkt', 'bedeckt', 'Nebel', 'Regen', 'Regenschauer', 'Gewitter']); assert.deepEqual([0, 200, 340].map(compass), ['N', 'S', 'N']); assert.deepEqual(wxParse({}), {});
});
test('Nährwerte: Anteile, Ziele, zu wenige Daten', () => {
  const n = { cRange: [200, 300], pRange: [80, 100], fRange: [60, 90], range: [2000, 2500] }, day = (g, x) => ({ n, e: C.total([{ g: 100, n: { kcal: 500, c: 50, p: 25, f: 20, ca: g } }, ...(x ? [{ g: 100, n: { kcal: 900, c: 0, p: 0, f: 100 } }] : [])]) }), r = C.nutrients([day(300), day(500)], { ca: 800 });
  assert.equal(r.e.c, 50); assert.ok(Math.abs(r.share.c + r.share.f + r.share.p - 1) < 1e-9 && Math.abs(r.share.c - 200 / 480) < 1e-9); assert.deepEqual([r.goal.c, r.one('ca').v, r.one('ca').q], [[200, 300], 400, 0.5]); assert.equal(r.one('fe').q, null); assert.equal(C.nutrients([day(300, true)], { ca: 800 }).one('ca').q, null); assert.equal(C.nutrients([], {}).share, null);
});

test('Küche: jede Zutat ist einkaufbar, Plan ohne Allergene und mit Abwechslung, Liste zählt zusammen', async () => {
  const K = await import('../ernaehrung/js/kitchen.js'); assert.deepEqual(K.missingBuy(), []);
  const days = Array.from({ length: 7 }, (_, i) => C.addDays('2026-12-28', i)), p = { sex: 'm', age: 16, weight: 62, pal: 1.5 }, needOf = () => C.dayNeed(p, []), prefs = { diet: 'veggie', allergy: ['nuss'] };
  const own = { [days[2]]: { 2: { name: 'Omas Eintopf', own: true, items: [{ name: 'Bohnen', g: 200, n: {} }] } } }, r = K.fillMenu({ menu: own, days, kinds: [1, 2], needOf, prefs }), names = days.flatMap((d) => Object.values(r.menu[d]).map((x) => x.name));
  assert.equal(r.n, 13); assert.equal(r.menu[days[2]][2].name, 'Omas Eintopf'); assert.deepEqual(own, { [days[2]]: own[days[2]] }); assert.equal(Object.keys(own[days[2]]).length, 1); assert.ok(new Set(names).size >= 6); for (let i = 2; i < names.length; i++) assert.ok(!names.slice(Math.max(0, i - 4), i).includes(names[i]));
  assert.ok(days.every((d) => Object.values(r.menu[d]).every((x) => K.fits(x, prefs)))); assert.ok(!K.fits({ name: 'Chili mit Reis' }, prefs));
  const m = { a: { 1: { items: [{ name: 'Banane', g: 120 }, { name: 'Kuhmilch 1,5 %', g: 250 }] } }, b: { 0: { items: [{ name: 'Banane', g: 120 }, { name: 'Olivenöl', g: 5 }] } } }, l = Object.fromEntries(K.shopping(m, ['a', 'b', 'c'], 2).map((x) => [x.name, x.how])); assert.deepEqual(l, { Bananen: '4 Stück', 'Milch 1,5 %': '0,5 l', Olivenöl: 'etwas' });
});
test('Wettkampf: Zeiten und Mengen, auch über Mitternacht', async () => {
  const R = await import('../ernaehrung/js/race.js'), r = R.racePlan({ weight: 60, age: 16 }, { start: '11:00', hours: 5 }); assert.deepEqual([r.eve.c, r.morning.at, r.morning.c, r.snack.at, r.during.c, r.after.at], [[360, 480], '08:00', [60, 120], '10:00', [150, 300], '16:00']); assert.equal(R.racePlan({ weight: 60, age: 30 }, { start: '02:00', hours: 3 }).morning.at, '23:00');
  assert.ok(R.packList('sail').includes('Schwimmweste') && !R.packList('run').includes('Schwimmweste'));
});
test('Erholung und Bestwerte', () => {
  const d = (n, f) => Array.from({ length: n }, (_, i) => ({ date: C.addDays('2026-06-01', i), ...f(i) })), r = C.recovery(d(28, (i) => ({ b: { sleep: 8.5, tired: i > 20 ? 4 : 2 }, load: 300 })), 16); assert.deepEqual(r.notes.map((x) => x[0]), ['tired']); assert.match(r.notes[0][1], /obwohl/); assert.deepEqual(C.recovery(d(28, () => ({ b: null, load: 0 }))).notes, []); assert.equal(C.recovery(d(28, () => ({ b: { sleep: 7.5 }, load: 0 })), 25).notes.length, 0);
  const b = C.bests([{ name: 'Rudern', unit: 't', value: 460, date: '2026-01-01' }, { name: 'rudern ', unit: 't', value: 440, date: '2026-02-01' }, { name: 'Rudern', unit: 't', value: 450, date: '2026-03-01' }]); assert.equal(b.length, 1); assert.deepEqual([b[0].best.value, b[0].first.value, b[0].last.value], [440, 460, 450]);
});

test('Allergene: Kennzeichen, Zutatenliste, Spuren, fehlende Angaben', () => {
  const pr = (o) => offFood({ code: '1', product_name: 'Riegel', nutriments: { 'energy-kcal_100g': 400 }, ...o }), hit = (o, allergy, dislike) => { const r = allergyCheck(pr(o), { allergy, dislike }); return [r.hit.join('|'), r.trace.join('|'), r.known]; };
  const nut = { allergens_tags: ['en:milk', 'en:nuts', 'en:celery'], traces_tags: ['en:peanuts', 'en:milk'], ingredients_text_de: 'Zucker, HASELNÜSSE 13 %' };
  assert.deepEqual(pr(nut).al, ['milch', 'nuss', 'Sellerie']); assert.deepEqual(pr(nut).tr, ['erdnuss']);
  assert.deepEqual(hit(nut, ['nuss', 'erdnuss', 'ei']), ['Nüsse', 'Erdnuss', true]); assert.deepEqual(hit(nut, [], 'Sellerie, Zucker und Pilze'), ['Sellerie|Zucker', '', true]);
  // nicht markiert, aber in der Zutatenliste
  assert.equal(hit({ ingredients_text_de: 'Weizenmehl, Magermilchpulver, Eiweißpulver' }, ['gluten', 'milch', 'ei', 'soja'])[0], 'Gluten|Milch / Laktose|Ei'); assert.deepEqual(hit({ ingredients_text_de: 'Reis, Salz. Kann Spuren von Nüssen und Sesam enthalten.' }, ['nuss', 'sesam']), ['', 'Nüsse|Sesam', true]);
  assert.equal(hit({ ingredients_text: 'wheat flour, whey, peanuts' }, ['gluten', 'milch', 'erdnuss', 'nuss'])[0], 'Gluten|Milch / Laktose|Erdnuss');
  // Wörter, die nur so klingen
  assert.deepEqual(hit({ product_name: 'Glutenfreie Kekse', ingredients_text_de: 'Buchweizen, Kokosnuss, Kakaobutter, Muskatnuss, Säuerungsmittel Milchsäure, Reis, Wein' }, ['gluten', 'nuss', 'milch', 'ei']), ['', '', true]);
  assert.equal(hit({ ingredients_text_de: 'Hafermilch' }, ['gluten', 'milch'])[0], 'Gluten');
  assert.deepEqual(hit({}, ['nuss']), ['', '', false]); assert.equal(allergyCheck({ name: 'Apfel' }, { allergy: ['nuss'] }).known, null); assert.deepEqual(pr({ allergens_tags: ['en:none'] }).al, []); assert.deepEqual(pr({ allergens_tags: ['fr:pollen'] }).al, ['pollen']);
});

test('Schweißrate: Tests vor Uhr, gleiche Sportart, mindestens zwei Trainings', () => {
  const w = (date, sport, min, sweatMl) => ({ date, sport, done: { min, sweatMl } }), l = [w('2026-01-01', 'run', 60, 800), w('2026-01-02', 'run', 30, 600), w('2026-01-03', 'sail', 120, 800), w('2026-01-04', 'run', 20, 900), w('2026-01-05', 'run', 60, null)];
  assert.deepEqual(C.sweatBasis([{ perHour: 700 }], l, 'run'), { rate: 700, src: 'test', n: 1 }); assert.deepEqual(C.sweatBasis([], l, 'run'), { rate: 1000, src: 'watch', n: 2 }); assert.equal(C.sweatBasis([], l, 'sail').n, 3); assert.equal(C.sweatBasis([], l.slice(0, 1), 'run'), null);
  const v = (min) => [{ ext: 'v:1', start: new Date('2026-01-03T10:00').getTime(), min, sweatMl: 900, boat: 'A', sail: { id: '1' } }], s = [{ date: '2026-01-03', time: '10:00', sport: 'sail', done: { min: 120 } }];
  assert.equal(matchSail(s, v(110)).changed[0].done.sweatMl, 900); assert.equal(matchSail(s, v(40)).changed[0].done.sweatMl, undefined);
});

test('Pulszonen: Anteile, zu harte lockere Einheit, Summe, Übernahme aus Intervals.icu', () => {
  assert.deepEqual(C.hrSplit([600, 1200, 600, 0, 600]), { sec: 3000, easy: 0.6, mid: 0.2, hard: 0.2 }); assert.equal(C.hrSplit([600, 600, 0, 300, 300, 200, 0]).mid, 0.15); assert.equal(C.hrSplit([1000, 0, 0]).easy, 1); assert.equal(C.hrSplit(null), null); assert.equal(C.hrSplit([10, 0, 0, 0, 0]), null);
  const w = { sport: 'run', min: 50, rpe: 3, done: { hrz: [600, 1200, 600, 0, 600] } }; assert.ok(C.hrTooHard(w)); assert.ok(!C.hrTooHard({ ...w, rpe: 5 })); assert.ok(!C.hrTooHard({ ...w, planned: false })); assert.ok(!C.hrTooHard({ ...w, sport: 'sail' })); assert.ok(!C.hrTooHard({ ...w, done: {} }));
  const t = C.hrTotal([w, { done: { hrz: [3000, 0, 0, 0, 0] } }, { done: null }]); near(t.easy, 0.8, 1e-9); assert.equal(t.n, 2); assert.equal(C.hrTotal([]), null);
  const a = { id: 1, start_date_local: '2026-01-01T10:00:00', type: 'Run', moving_time: 3000 }, d = (o) => icuList([{ ...a, ...o }]).list[0].done; assert.deepEqual(d({ icu_hr_zone_times: [1, 2, 3], icu_hr_zones: [140, 160, 200], max_heartrate: 188 }).hrz, [1, 2, 3]); assert.equal(d({ max_heartrate: 188 }).hrMax, 188); assert.ok(!('hrz' in d({ icu_hr_zone_times: [0, 0, 0] }))); assert.ok(!('hrz' in d({})));
});

test('Essensplan tauschen: Portion passt sich an, leere Felder, passende Bereiche', async () => {
  const K = await import('../ernaehrung/js/kitchen.js'), { RECIPES } = await import('../ernaehrung/js/recipes.js'), p = { sex: 'm', age: 16, weight: 62, pal: 1.5 }, hard = [{ sport: 'run', min: 240, rpe: 7 }], needOf = (d) => C.dayNeed(p, d === 'b' ? hard : []);
  const r = RECIPES.filter((x) => x.kinds.includes(2)).sort((a, b) => b.sum.kcal - a.sum.kcal)[0], own = { name: 'Eintopf', own: true, items: [{ name: 'x', g: 200, n: {} }] }, m = { a: { 2: K.entry(r, 1) }, b: { 2: own } }, g = (x) => x.items.reduce((s, i) => s + i.g, 0);
  const s = K.swap(m, ['a', 2], ['b', 2], needOf); assert.equal(s.b[2].name, r.name); assert.deepEqual(s.a[2], own); assert.ok(g(s.b[2]) > g(K.swap(m, ['a', 2], ['c', 2], needOf).c[2])); assert.equal(m.a[2].name, r.name, 'Original bleibt');
  assert.deepEqual(Object.keys(K.swap(m, ['a', 2], ['c', 1], needOf)).sort(), ['b', 'c']); assert.equal(K.swap(m, ['c', 1], ['a', 2], needOf), m);
  assert.deepEqual(K.dropAt(['a', 2], 'b'), ['b', 2]); assert.deepEqual(K.dropAt(['a', 2], 'b', 1), ['b', 1]); assert.deepEqual(K.dropAt(['a', 2], 'b', 0), ['b', 2]); assert.equal(K.dropAt(['a', 2], 'a', 0), null); assert.equal(K.dropAt(['a', 2], 'a'), null); assert.deepEqual(K.dropAt(['a', 2], 'a', 1), ['a', 1]);
  assert.ok(!K.fits({ own: true, name: 'x', allergens: ['ei'] }, { allergy: ['ei'] })); assert.ok(K.fits({ own: true, name: 'x' }, { allergy: ['ei'] }));
});

test('Ziele: Wochen, Pausen, Bestwert in beide Richtungen, Zeitvergleich', () => {
  const today = '2026-12-24', W = (date, sport = 'gym') => ({ date, sport, done: { min: 60 } }), g = { kind: 'week', n: 2, sport: 'gym', from: '2026-12-02' };
  const ws = [W('2026-12-07'), W('2026-12-09'), W('2026-12-15'), W('2026-12-16', 'run'), W('2026-12-21'), { date: '2026-12-22', sport: 'gym', min: 60 }], a = C.goalState(g, { workouts: ws, today });
  assert.deepEqual([a.now, a.q, a.hits, a.counted, a.mood], [1, 0.5, 1, 2, 'track']); const b = C.goalState(g, { workouts: ws, events: [{ type: 'sick', date: '2026-12-15', days: 4 }], today }); assert.deepEqual([b.hits, b.counted, b.mood], [1, 1, 'ahead']); assert.equal(C.goalState({ ...g, from: today }, { today }).mood, 'start'); assert.equal(C.goalState({ ...g, n: 1 }, { workouts: ws, today }).mood, 'done');
  const best = [{ name: 'Rudern', unit: 't', value: 500, date: '2026-10-01' }, { name: 'Rudern', unit: 't', value: 480, date: '2026-11-01' }], q = (target, x) => C.goalState({ kind: 'best', name: 'rudern', unit: 't', target, ...x }, { best, today }); assert.equal(q(460).q, 0.5); assert.equal(q(480).q, 1); assert.equal(q(460, { start: 480 }).q, 0); assert.equal(q(460, { name: 'anders' }).cur, undefined);
  const f = (pct, by) => C.goalState({ pct, from: '2026-12-04', by }, { today }).mood; assert.deepEqual([f(75, '2027-01-13'), f(50, '2027-01-13'), f(0, '2027-01-13'), f(50, '2026-12-20'), f(0, null), f(100, '2026-12-20')], ['ahead', 'track', 'behind', 'late', 'start', 'done']);
});

test('Wettkampf-Essen: Vortag, Wettkampftag, Erholung nach Priorität', async () => {
  const R = await import('../ernaehrung/js/race.js'), K = await import('../ernaehrung/js/kitchen.js'), p = { sex: 'm', age: 16, weight: 60, pal: 1.5 }, ev = [{ type: 'race', date: '2027-01-09', days: 2, prio: 'A' }, { type: 'race', date: '2027-01-10', prio: 'C' }, { date: '2027-01-12' }], ph = (d) => { const x = R.racePhase(ev, `2027-01-${d}`); return x && x.phase + x.prio; };
  assert.deepEqual(['07', '08', '09', '10', '11', '12', '13', '14'].map(ph), [null, 'eveA', 'raceA', 'raceA', 'eveC', 'raceC', 'afterC', null]); assert.equal(R.racePhase([...ev, { type: 'sick', date: '2027-01-08', days: 3 }], '2027-01-08'), null);
  const N = (phase, prio, w = []) => C.dayNeed(p, w, phase && { phase, prio }), rest = N(), a = N('eve', 'A'), b = N('eve', 'B'), c = N('eve', 'C'); assert.ok(a.c > b.c && b.c > c.c && c.c >= rest.c); near(a.cPerKg, 7.5, 0.01); assert.deepEqual(a.cRange, [420, 480]);
  for (const x of [a, b, c, N('race', 'A'), N('race', 'C'), N('after', 'B')]) { near(x.kcal, x.p * 4 + x.f * 9 + x.c * 4, 1); assert.ok(x.kcal >= rest.kcal && x.kcal < rest.kcal * 1.8); assert.ok(x.f * 9 / x.kcal > 0.18, 'Fett nicht zu niedrig'); }
  assert.equal(N('race', 'B').est, true); const long = [{ sport: 'sail', min: 300, rpe: 7 }], l = N('race', 'B', long); assert.equal(l.est, false); assert.ok(l.c >= C.dayNeed(p, long).c); assert.deepEqual(C.dayNeed(p, []), rest);
  assert.deepEqual(R.racePlan(p, { prio: 'A' }).eve.c, [420, 480]); assert.deepEqual([R.raceWhen('eve', 2), R.raceWhen('eve', 1), R.raceWhen('race', 0), R.raceWhen('race', 2), R.raceWhen(undefined, 0)], ['before', null, 'before', 'after', null]);
  const m = K.fillMenu({ days: ['a'], kinds: [2], needOf: () => rest }).menu; assert.equal(K.resize(m, ['a'], () => rest).n, 0); const s = K.resize(m, ['a'], () => ({ ...rest, kcal: rest.kcal * 1.5 })); assert.equal(s.n, 1); assert.ok(s.menu.a[2].items[0].g > m.a[2].items[0].g);
});

test('Abgleich: neuere Änderung gewinnt, je Feld, Löschen, doppelte Aktivität', async () => {
  const M = await import('../ernaehrung/js/merge.js'), st = (o) => Object.fromEntries(['kv', 'meals', 'workouts', 'body'].map((s) => [s, new Map((o[s] || []).map((r) => [r.id, r]))]));
  const S1 = (s, r, old, t) => M.stamp(s, r, old, old && M.shot(s, old), t);
  const b0 = S1('body', { id: 'd', drink: 250 }, null, 10), bA = S1('body', { ...b0, drink: 500 }, b0, 20), bB = S1('body', { ...b0, sleep: 8 }, b0, 30), m = M.mergeRec('body', bA, bB); assert.equal(m.drink, 500); assert.equal(m.sleep, 8); assert.equal(M.canon(m), M.canon(M.mergeRec('body', bB, bA)));
  assert.equal(S1('body', { id: 'd', drink: 250 }, b0, 99).u, 10, 'Unverändertes behält die Zeit');
  const g0 = S1('kv', { id: 'goals', v: [{ id: 'a', t: 1 }, { id: 'b', t: 1 }] }, null, 10), gA = S1('kv', { id: 'goals', v: [{ id: 'b', t: 1 }] }, g0, 20), gB = S1('kv', { id: 'goals', v: [...g0.v, { id: 'c', t: 1 }] }, g0, 15); assert.deepEqual(M.mergeRec('kv', gA, gB).v.map((x) => x.id).sort(), ['b', 'c'], 'gelöschtes Ziel kommt nicht zurück');
  const p = M.mergeRec('kv', { id: 'plan', v: { a: 1, x: 1 }, u: 5 }, { id: 'plan', v: { b: 1 }, u: 6 }); assert.deepEqual(p.v, { b: 1 });
  const L = st({ meals: [{ id: 'm', t: 1, u: 10 }] }), d = M.mergeState(L, { kv: [{ id: 'tomb', v: { 'meals|m': 20 } }] }); assert.deepEqual(d.del, [['meals', 'm']]);
  assert.equal(M.mergeState(st({ meals: [{ id: 'm', u: 30 }] }), { kv: [{ id: 'tomb', v: { 'meals|m': 20 } }] }).del.length, 0, 'spätere Änderung überlebt'); assert.equal(M.mergeState(st({ kv: [{ id: 'tomb', v: { 'meals|m': 20 } }] }), { meals: [{ id: 'm', u: 10 }] }).put.length, 0);
  const w = M.mergeState(st({ workouts: [{ id: 'z', ext: 'i:1', done: { min: 60 }, u: 1 }] }), { workouts: [{ id: 'q', ext: 'i:1', planned: false, done: { min: 60, sail: 1 }, u: 1 }] }, 50); assert.deepEqual(w.put.filter(([s]) => s === 'workouts').map(([, r]) => [r.id, r.done.sail]), [['z', 1]]); assert.ok(w.put.some(([, r]) => r.v?.['workouts|q'] === 50));
});

test('Abgleich: zufällige Änderungen, alle Geräte enden gleich', async () => {
  const M = await import('../ernaehrung/js/merge.js'); let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const flat = (d) => M.canon(Object.fromEntries(Object.entries(d).map(([s, m]) => [s, [...m.values()].sort((a, b) => (a.id < b.id ? -1 : 1))])));
  for (let run = 0; run < 60; run++) {
    const D = [0, 1, 2].map(() => ({ kv: new Map(), meals: new Map(), workouts: new Map(), body: new Map() })); let t = 100;
    const write = (d, s, r) => { const o = d[s].get(r.id), dead = d.kv.get('tomb')?.v[`${s}|${r.id}`] || 0; d[s].set(r.id, M.stamp(s, r, o, o && M.shot(s, o), Math.max(t, dead + 1))); };
    const take = (d, from) => { const m = M.mergeState(d, Object.fromEntries(Object.entries(from).map(([s, x]) => [s, structuredClone([...x.values()])])), t); for (const [s, id] of m.del) d[s].delete(id); for (const [s, r] of m.put) d[s].set(r.id, r); };
    for (let i = 0; i < 60; i++) {
      t += rnd(3); const d = D[rnd(3)], id = 'x' + rnd(4), o = rnd(6);
      if (o === 0) write(d, 'meals', { id, a: rnd(5) }); else if (o === 1) write(d, 'body', { ...d.body.get(id), id, ['f' + rnd(3)]: rnd(5) }); else if (o === 2) { const v = { ...d.kv.get('menu')?.v }; if (rnd(3)) v[id] = rnd(5); else delete v[id]; write(d, 'kv', { id: 'menu', v }); }
      else if (o === 3) write(d, 'workouts', { id, ext: 'i:' + rnd(3), done: { min: rnd(4) } }); else if (o === 4) { const s = ['meals', 'workouts'][rnd(2)], r = d[s].get(id); if (r) { d[s].delete(id); d.kv.set('tomb', { id: 'tomb', v: { ...d.kv.get('tomb')?.v, [`${s}|${id}`]: Math.max(t, r.u) } }); } } else take(d, D[rnd(3)]);
    }
    for (let i = 0; i < 6; i++) { t += 5; for (const a of D) for (const b of D) if (a !== b) take(a, b); }
    assert.equal(flat(D[0]), flat(D[1])); assert.equal(flat(D[1]), flat(D[2])); const ex = [...D[0].workouts.values()].map((x) => x.ext); assert.equal(new Set(ex).size, ex.length);
  }
});

test('Packliste: für alle, nur hier, alter Stand, Packtag', async () => {
  const R = await import('../ernaehrung/js/race.js'), ts = (l, r) => R.packItems(l, r).map((x) => x.t); let s = { list: ['A', 'B'], race: { old: { start: '9:00', pack: [{ t: 'A', ok: true }, { t: 'X' }] } } }; const go = (...a) => { s = R.packChange(s.list, s.race, ...a); };
  go('e', 'add', 'C'); assert.deepEqual(ts(s.list, s.race.old), ['A', 'B', 'C', 'X']); assert.equal(s.race.old.start, '9:00'); assert.ok(R.packItems(s.list, s.race.old)[0].ok); assert.ok(!s.race.old.pack);
  go('e', 'del', 'A', true); assert.deepEqual(ts(s.list, s.race.e), ['B', 'C']); assert.deepEqual(R.packOff(s.list, s.race.e), ['A']); assert.ok(ts(s.list, s.race.neu).includes('A'));
  go('e', 'add', 'D', true); assert.ok(!s.list.includes('D')); go('e', 'tick', 'D'); go('e', 'add', 'D'); assert.deepEqual(R.packItems(s.list, s.race.e).filter((x) => x.t === 'D'), [{ t: 'D', own: false, ok: true }]); assert.ok(ts(s.list, s.race.old).includes('D'));
  go('old', 'del', 'D'); assert.ok(!ts(s.list, s.race.e).includes('D')); go('old', 'add', 'D'); assert.equal(R.packItems(s.list, s.race.e).find((x) => x.t === 'D').ok, false); go('old', 'del', 'X'); assert.ok(!ts(s.list, s.race.old).includes('X'));
  const E = (id, type, date, days = 1) => ({ id, type, date, days }), d = (...e) => R.packDays(e).map((x) => [x.e.id, x.date]);
  assert.deepEqual(d(E('t', 'travel', '2026-05-07'), E('r', 'race', '2026-05-08', 2), E('z', 'travel', '2026-05-10')), [['r', '2026-05-06']]); assert.deepEqual(d(E('r', 'camp', '2026-05-01')), [['r', '2026-04-30']]); assert.deepEqual(d(E('t', 'travel', '2026-05-07')), [['t', '2026-05-06']]); assert.deepEqual(d(E('r', 'race', '2026-05-20'), E('t', 'travel', '2026-05-07')).sort(), [['r', '2026-05-19'], ['t', '2026-05-06']]);
});

test('Kraftprogramm: letztes Mal, Vorgabe, Text, Uhr wird zusammengeführt', async () => {
  const G = await import('../ernaehrung/js/gym.js'), p = { id: 'p', name: 'A', ex: [{ name: 'Rudern', sets: 3, n: 10, unit: 'x', kg: 20 }, { name: 'Plank', sets: 2, n: 40, unit: 's', kg: null }] };
  const w = (id, date, sets, pk = 20) => ({ id, date, sport: 'gym', time: '10:00', gym: { pid: 'x', name: 'B', ex: [{ name: 'rudern ', unit: 'x', pk, sets }] } }), s = (n, kg, ok = true) => ({ n, kg, ok });
  const l = [w('1', '2026-01-01', [s(10, 20)]), w('2', '2026-01-03', [s(10, 22.5), s(8, 25), s(8, 30, false)]), w('3', '2026-01-05', [s(10, 40, false)])];
  assert.equal(G.lastOf(l, p.ex[0]).date, '2026-01-03'); assert.equal(G.lastOf(l, p.ex[0], '2').date, '2026-01-01'); assert.equal(G.lastOf(l, p.ex[1]), null);
  const g = G.start(p, l); assert.deepEqual(g.ex[0].sets.map((x) => [x.n, x.kg, x.ok]), [[10, 22.5, false], [10, 25, false], [10, 25, false]]); assert.equal(g.ex[1].sets.length, 2); assert.equal(G.allSets(g), 5); assert.equal(G.doneSets(g), 0);
  assert.equal(G.start({ ...p, ex: [{ ...p.ex[0], kg: 30 }] }, l).ex[0].sets[0].kg, 30, 'neues Gewicht im Programm gilt');
  assert.equal(G.setsText([s(10, 20), s(10, 20), s(10, 20)], 'x'), '3 × 10 mit 20 kg'); assert.equal(G.setsText([s(10, 20), s(8, 22.5)], 'x'), '10 mit 20 kg, 8 mit 22,5 kg'); assert.equal(G.setsText([s(40, null)], 's'), '1 × 40 s');
  const { assign } = await import('../ernaehrung/js/link.js'), own = { ...l[0], done: { min: 50, rpe: 7, note: 'gut' } }, r = assign({ ext: 'i:1', date: '2026-01-01', time: '10:20', sport: 'gym', done: { min: 55, kcal: 300, hr: 110 } }, [own]).rec; assert.equal(r.id, '1'); assert.ok(r.gym); assert.deepEqual(r.done, { min: 55, kcal: 300, hr: 110, rpe: 7, note: 'gut' });
  assert.ok(assign({ ext: 'i:1', date: '2026-01-01', time: '10:20', sport: 'gym', done: { min: 55 } }, [r]).dup); assert.ok(!assign({ ext: 'i:2', date: '2026-01-01', time: '18:00', sport: 'run', done: { min: 30 } }, [own]).rec.gym);
});

test('Reisetag: Gerichte zum Mitnehmen, Allergien gehen vor', async () => {
  const K = await import('../ernaehrung/js/kitchen.js'), R = await import('../ernaehrung/js/recipes.js'), need = { kcal: 3000, p: 110, c: 420 }, days = ['2026-05-06', '2026-05-07'], goOf = (d, k) => d === days[1] && (k === 1 || k === 3);
  for (const prefs of [{}, { diet: 'vegan' }, { allergy: ['gluten', 'milch', 'nuss'] }, { diet: 'vegan', allergy: Object.keys(R.ALLERGENS) }]) { const { menu } = K.fillMenu({ days, kinds: [0, 1, 2, 3], needOf: () => need, goOf, prefs }), m = menu[days[1]]; for (const k of [1, 3]) { assert.ok(R.isGo(m[k].name), m[k].name); assert.ok(K.fits(m[k], prefs)); } }
  const l = R.suggest({ kind: 1, target: { kcal: 900, p: 30, c: 120 }, go: true }), i = l.findIndex((x) => !x.r.go); assert.ok(i > 3 && l.slice(i).every((x) => !x.r.go)); assert.deepEqual(K.missingBuy(), []);
  const none = K.fillMenu({ days: [days[1]], kinds: [1], needOf: () => need, goOf, prefs: { dislike: 'Wraps, Couscous, Brot, Nudeln, Reis' } }).menu; assert.ok(!R.isGo(none[days[1]][1].name), 'sonst ein anderes Gericht statt keins');
});

test('Freitext-Allergien: Nüsse, Eier, Milch, Fisch und Fleisch werden ganz verstanden', async () => {
  const R = await import('../ernaehrung/js/recipes.js'), free = (dislike) => R.RECIPES.filter((r) => R.allowed(r, { dislike }));
  for (const [t, k] of [['Eier', 'ei'], ['Ei', 'ei'], ['Nüsse', 'nuss'], ['Nuss', 'nuss'], ['Fisch', 'fisch'], ['kein Fisch', 'fisch'], ['Pilze, Milch', 'milch'], ['Laktose', 'milch'], ['Gluten', 'gluten'], ['Soja', 'soja']]) { const l = free(t); assert.ok(l.length > 5, t); assert.ok(l.every((r) => !r.allergens.includes(k)), t); }
  assert.ok(free('Fleisch').every((r) => !/[fs]/.test(r.kinds_))); assert.ok(free('Käse').every((r) => !r.items.some((i) => /Gouda|Feta|Mozzarella|Parmesan|käse/.test(i.name)))); assert.ok(free('Ei').some((r) => r.items.some((i) => i.name === 'Reis, roh')), '„Ei“ sperrt keinen Reis');
  const hit = (dislike, ing) => R.allergyCheck({ al: [], alk: true, name: 'Riegel', ing }, { dislike }); assert.deepEqual(hit('Eier', 'Mehl, Vollei').hit, ['Eier']); assert.deepEqual(hit('Kokosnuss', 'Zucker, Kokosnuss').hit, ['Kokosnuss']); assert.deepEqual(hit('Ei', 'Reis, Salz').hit, []); assert.deepEqual(hit('Nüsse', 'Zucker. Kann Spuren von Haselnuss enthalten').trace, ['Nüsse']);
});

test('Eigene Rezepte: Allergene kommen aus den Zutaten', async () => {
  const K = await import('../ernaehrung/js/kitchen.js'), R = await import('../ernaehrung/js/recipes.js'), own = (...n) => ({ own: true, name: 'x', items: n.map((name) => ({ name, g: 50 })) });
  assert.ok(!K.fits(own('Walnüsse'), { allergy: ['nuss'] })); assert.ok(!K.fits(own('Nudeln, gekocht'), { allergy: ['gluten'] })); assert.ok(!K.fits(own('Hühnerei'), { allergy: [], dislike: 'Eier' })); assert.ok(K.fits(own('Reis, roh', 'Banane'), { allergy: Object.keys(R.ALLERGENS), dislike: 'Eier' }));
  assert.deepEqual(R.allergensOf([{ name: 'Glutenfreie Nudeln' }, { name: 'Reisnudeln' }]), []); assert.deepEqual(R.allergensOf([{ name: 'Riegel', al: ['nuss', 'Senf'] }, { name: 'Erdnussbutter' }]), ['nuss', 'erdnuss']);
});

test('Einkaufsliste: Haken gelten nur für ihre Woche und nicht für mehr als gekauft', async () => {
  const K = await import('../ernaehrung/js/kitchen.js'), x = { key: 'Reis', g: 300 }, ok = K.buy(['Reis|300 g'], ['w1'], x, true);
  assert.ok(!K.bought(['Reis|300 g'], ['w1'], x)); assert.ok(K.bought(ok, ['w1'], x)); assert.ok(K.bought(ok, ['w1'], { ...x, g: 120 }), 'später in der Woche ist weniger offen'); assert.ok(!K.bought(ok, ['w1'], { ...x, g: 400 })); assert.ok(!K.bought(ok, ['w2'], x)); assert.ok(K.bought(ok, ['t3', 'w1'], x)); assert.ok(!K.bought(K.buy(ok, ['w1'], x, false), ['w1'], x));
});

test('Zuordnung: zweimal am Tag nach Uhrzeit, Krafttraining von App und Uhr zählt einmal', async () => {
  const { assign, gymPairs } = await import('../ernaehrung/js/link.js'), d = '2026-01-02', w = { ext: 'i:1', date: d, time: '08:10', sport: 'run', done: { min: 30 } };
  assert.equal(assign(w, [{ id: 'nachmittag', date: d, time: '16:00', sport: 'run' }, { id: 'ohne', date: d, sport: 'run' }, { id: 'frueh', date: d, time: '08:00', sport: 'run' }]).rec.id, 'frueh');
  const g = { id: 'g', date: d, time: '17:00', sport: 'gym', gym: { ex: [] }, done: { min: 50, rpe: 7, note: 'gut' } }, u = { id: 'u', ext: 'i:2', date: d, time: '17:05', sport: 'gym', done: { min: 55, hr: 120 } }, [p, ...more] = gymPairs([g, u, { ...u, id: 'z', ext: 'i:3', date: '2026-01-03' }]);
  assert.equal(more.length, 0); assert.equal(p.gone, 'u'); assert.equal(p.rec.id, 'g'); assert.equal(p.rec.ext, 'i:2'); assert.ok(p.rec.gym); assert.deepEqual(p.rec.done, { min: 55, hr: 120, rpe: 7, note: 'gut' }); assert.deepEqual(gymPairs([p.rec]), []); assert.deepEqual(gymPairs([{ ...g, done: undefined }, u]), []);
});

test('Nährwerte: Quellen absteigend, Vorschläge passen zu Allergien, weniger statt weglassen', async () => {
  const N = await import('../ernaehrung/js/nutri.js'), R = await import('../ernaehrung/js/recipes.js'), i = (name, g, n) => ({ name, g, n });
  for (const [k, n, f] of N.goodNames()) assert.ok(f?.n[k] > 0, `${k}: ${n}`);
  const s = N.sources([[i('Milch', 200, { ca: 120 }), i('Brot', 100, { ca: 20 }), i('Riegel', 50, {})], [i('Milch', 300, { ca: 120 }), i('Wasser', 500, { ca: 0 })]], 'ca');
  assert.deepEqual(s.list.map((x) => [x.name, x.g, x.v, x.days]), [['Milch', 250, 300, 2], ['Brot', 50, 10, 1]]); assert.ok(Math.abs(s.list[0].q - 300 / 310) < 1e-9); assert.deepEqual(s.none, ['Riegel']); assert.deepEqual(N.sources([], 'ca').list, []);
  for (const [k, gap] of [['ca', 500], ['c', 120], ['p', 30], ['fe', 6], ['kcal', 600]]) { const f = N.fill(k, gap), v = f.take.reduce((a, x) => a + x.v, 0); assert.ok(f.take.length >= 1 && f.take.length <= 3, k); assert.ok(v >= gap * 0.9 && v < gap * 1.2, `${k} ${v}`); assert.ok(Math.abs(Math.max(0, gap - v) - f.left) < 1e-6); }
  const big = N.fill('ca', 5000); assert.equal(big.take.length, 3); assert.ok(big.left > 0); assert.equal(N.fill('vd', 15).take.length, 0);
  const all = (k, prefs) => { const f = N.fill(k, 1e6, { prefs }); return [...f.take.map((x) => x.name), ...f.more].join(' '); };
  assert.ok(!/Kuhmilch|Skyr|Joghurt|Emmentaler/.test(all('ca', { allergy: ['milch'] }))); assert.ok(!/Rind|Hähn|Lachs|Ei|Skyr/.test(all('p', { diet: 'vegan' }))); assert.ok(!/Eier|Fisch|Fleisch/.test(all('se', { diet: 'vegan' }))); assert.ok(!/Lachs|Hering/.test(all('vd', { dislike: 'Fisch' }))); assert.equal(all('b12', { diet: 'vegan', allergy: Object.keys(R.ALLERGENS) }), '');
  const l = N.sources([[i('Käse', 100, { f: 30 }), i('Nüsse', 50, { f: 50 }), i('Brot', 100, { f: 1 })]], 'f').list, w = N.less(l, 20); assert.equal(w[0].name, 'Käse'); assert.ok(w.every((x, j) => x.g <= l[j].g / 2 + 5)); assert.deepEqual(N.less(l, 0), []);
});

test('Packliste auf zwei Geräten gleichzeitig, Regatta verschoben, gelöschtes Training bleibt weg', async () => {
  const R = await import('../ernaehrung/js/race.js'), M = await import('../ernaehrung/js/merge.js'), Y = await import('../ernaehrung/js/yearplan.js'), L = await import('../ernaehrung/js/link.js'), list = ['A', 'B', 'C'];
  const save = (old, v, t) => M.stamp('kv', { id: 'race', v }, old, old && M.shot('kv', old), t), go = (rec, op, x, t, here) => save(rec, R.packChange(list, rec.v, 'e', op, x, here, t).race, t), names = (r) => R.packItems(list, r.v.e).filter((x) => x.ok).map((x) => x.t);
  const base = go(save(null, { e: { start: '9:00' } }, 1), 'tick', 'C', 10); let a = go(base, 'tick', 'A', 20), b = go(base, 'tick', 'B', 21); b = go(b, 'tick', 'C', 22); b = go(b, 'add', 'Kamera', 23, true); a = go(a, 'del', 'B', 24, true);
  const x = M.mergeRec('kv', a, b), y = M.mergeRec('kv', b, a); assert.equal(M.canon(x), M.canon(y)); assert.equal(M.canon(M.mergeRec('kv', x, b)), M.canon(x)); assert.deepEqual(names(x), ['A']); assert.deepEqual(R.packItems(list, x.v.e).map((i) => i.t), ['A', 'C', 'Kamera']); assert.equal(x.v.e.start, '9:00');
  const c = go(x, 'tick', 'A', 30); assert.deepEqual(names(M.mergeRec('kv', c, b)), [], 'abgewählt bleibt abgewählt');
  const e = (id, date, name, type = 'race') => ({ id, date, name, type }); assert.deepEqual(Y.moved([e('1', '2027-05-01', 'EM See TBC'), e('2', '2027-06-01', 'Pokal'), e('3', '2027-03-01', 'Süd', 'camp')], [e('4', '2027-05-08', 'EM See'), e('5', '2027-06-08', 'Pokal', 'camp'), e('6', '2027-12-01', 'Süd', 'camp')]), [['1', '4']]);
  assert.deepEqual(Y.moved([e('1', '2027-05-01', 'Cup'), e('2', '2027-06-01', 'Cup')], [e('3', '2027-06-03', 'Cup'), e('4', '2027-05-03', 'Cup')]).sort(), [['1', '4'], ['2', '3']]);
  const w = { ext: 'f:abc', date: '2026-01-02', time: '16:00' }, k = L.skipKey(w), i = (time, date = w.date) => ({ ext: 'i:9', date, time }); assert.ok(L.skipped(i('16:03'), [k])); assert.ok(!L.skipped(i('18:00'), [k])); assert.ok(!L.skipped(i('16:00', '2026-01-03'), [k])); assert.ok(L.skipped(i('08:00'), ['i:9'])); assert.equal(L.skipKey({}), null);
});

test('To-dos: Frist, Gruppen, nächstes Training; Boatwork zählt nicht als Training', async () => {
  const T = await import('../ernaehrung/js/todo.js'), C = await import('../ernaehrung/js/calc.js'), L = await import('../ernaehrung/js/link.js'), M = await import('../ernaehrung/js/merge.js'), now = '2026-01-05T17:30', w = (id, date, time, sport = 'run', o = {}) => ({ id, date, time, sport, min: 60, rpe: 5, ...o });
  const ws = [w('a', '2026-01-05', '16:00'), w('b', '2026-01-06', '08:00', 'boat'), w('p', '2026-01-06', '09:00', 'run', { min: 0 }), w('c', '2026-01-07', '16:00'), w('d', '2026-01-09', '10:00', 'sail')], x = (by, at = now) => ({ id: '1', t: 'x', at, by });
  assert.equal(T.nextTrain(now, ws, '').id, 'c'); assert.equal(T.nextTrain(now, ws, 'sail').id, 'd'); assert.equal(T.nextTrain('2026-01-05T15:00', ws, '').id, 'a'); assert.equal(T.due(x({ train: '' }), []), null); assert.equal(T.due(x(null), ws), null);
  const g = (by, at) => T.groupOf(T.due(x(by, at), ws), now); assert.deepEqual([g({ date: '2026-01-04' }), g({ date: '2026-01-05', time: '17:00' }), g({ date: '2026-01-05' }), g(T.byOf('eve', '2026-01-05')), g(T.byOf('morn', '2026-01-05')), g({ train: '' }), g({ date: '2026-02-01' }), g(null), g({ train: '' }, '2026-01-05T15:00')], ['over', 'over', 'today', 'today', 'tom', 'week', 'later', 'none', 'over']);
  assert.deepEqual(T.sorted([{ id: '1', t: 'o', at: now, by: null }, { id: '2', t: 'f', at: now, by: { date: '2026-01-06' } }, { id: '3', t: 'e', at: now, by: { date: '2026-01-06', time: '08:00' } }, { id: '4', t: 'x', at: now, by: null, done: now }], ws, now).map((o) => o.x.id), ['3', '2', '1']); for (const [k] of T.WHEN) assert.equal(k === 'none', T.byOf(k, '2026-01-05', '2026-01-08') === null);
  const boat = w('b', '2026-01-06', '08:00', 'boat', { done: { min: 180, rpe: 9 } }); assert.equal(C.load(boat), 0); assert.equal(C.carbCorridor([boat]).h, 0); assert.equal(C.weekStats([boat], '2026-01-05').n, 0); assert.ok(C.workoutKcal(boat, { sex: 'm', age: 16, weight: 62, height: 175, pal: 1.5 }) > 0); assert.equal(C.goalState({ kind: 'week', n: 2, sport: '' }, { workouts: [boat], today: '2026-01-07' }).now, 0); assert.equal(L.icuDiff([w('b', '2026-01-06', '08:00', 'boat')], {}, '2026-01-05').events.length, 0);
  const s0 = M.stamp('kv', { id: 'todos', v: [x(null)] }, null, null, 1), up = (v, t) => M.stamp('kv', { id: 'todos', v }, s0, M.shot('kv', s0), t), r = M.mergeRec('kv', up([{ ...x(null), done: now }], 5), up([x(null), { ...x(null), id: '2' }], 6)); assert.deepEqual(r.v.map((y) => [y.id, !!y.done]).sort(), [['1', true], ['2', false]]);
});

test('Jede Datei der App steht im Offline-Speicher', async () => {
  const { readdirSync, readFileSync } = await import('node:fs'), sw = readFileSync(new URL('../ernaehrung/sw.js', import.meta.url), 'utf8'); for (const f of readdirSync(new URL('../ernaehrung/js/', import.meta.url))) assert.ok(sw.includes(`'js/${f}'`), f);
});

test('Statistik: Kilometerzeiten, Pausen, Verdichten, Einheiten', async () => {
  const ST = await import('../ernaehrung/js/stats.js'), t = [], dist = [], hr = []; for (let i = 0; i <= 1000; i++) { const s = i > 500 ? i + 300 : i; t.push(s); dist.push(i * 2.5); hr.push(150); }
  const k = ST.splits(t, dist, hr); assert.deepEqual(k.map((x) => [x.m, Math.round(x.sec), x.hr]), [[1000, 400, 150], [1000, 400, 150], [500, 200, 150]].map((x, i) => (i === 1 ? [1000, 399, 150] : x)));
  assert.equal(ST.pack({ t: [] }, 'run'), null); assert.equal(ST.pack({ t: [0, 0] }, 'run'), null);
  const p = ST.pack({ t, hr: hr.map((x, i) => (i % 2 ? x : null)), v: t.map(() => 2.5), dist, alt: t.map(() => null), cad: t.map(() => 84), temp: t.map(() => 0) }, 'run'); assert.ok(p.t.length <= 400 && p.s.hr.length === p.t.length); assert.ok(!p.s.alt && !p.s.temp && !p.geo); assert.equal(p.s.cad.find((x) => x), 168); assert.ok(p.s.hr.every((x) => x === null || x === 150)); assert.ok(p.s.v.includes(null), 'Pause bleibt Lücke');
  assert.equal(ST.speedTxt(1000 / 300, 'run'), '5:00 min/km'); assert.equal(ST.speedTxt(1, 'swim'), '1:40 min/100 m'); assert.equal(ST.speedTxt(0, 'run'), 'steht'); assert.equal(ST.speedTxt(5.14444, 'sail'), '10 kn'); assert.equal(ST.speedTxt(10, 'bike'), '36 km/h'); assert.equal(ST.clock(3599.6), '1:00:00');
  const g = ST.pack({ t: [0, 10, 20], lat: [54, 54.001, 54.002], lon: [10, 10, 10] }, 'sail'); assert.ok(Math.abs(g.sum.dist - 222) < 2); const xy = ST.routeXY(g.geo, 300, 200); assert.ok(xy[0][1] > xy[2][1], 'Norden oben');
  for (const x of [ST.fromIcu(null, null, null, 'gym'), ST.fromIcu({}, [{ type: 'time', data: null }], null, 'run')]) { assert.ok(!ST.hasData(x)); assert.equal(ST.view(x, 'run', true).includes('NaN'), false); }
  const all0 = ST.fromIcu({}, [{ type: 'time', data: [0, 1, 2] }, { type: 'velocity_smooth', data: [0, 0.1, 0.1] }, { type: 'heartrate', data: [90, 90, 90] }], null, 'run'); assert.ok(!/NaN|Infinity|undefined/.test(ST.view(all0, 'run', true)));
  for (const sp of ['run', 'bike', 'sail', 'swim', 'gym', 'other']) for (const n of [true, false]) assert.ok(!/NaN|Infinity|undefined/.test(ST.view({ ...p, laps: [], sum: p.sum }, sp, n)), sp);
});
