// Rechen-Tests der Kombüse (ernaehrung/): node --test test/ernaehrung.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../ernaehrung/js/calc.js';
import { BASE, search, matchAi, importTable, importXlsx } from '../ernaehrung/js/foods.js';
import { checkEan, decodeImage, offFood } from '../ernaehrung/js/barcode.js';
import { clean, costOf } from '../ernaehrung/js/ai.js';
import { assign, icuEvent } from '../ernaehrung/js/link.js';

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
test('Belastung, Sprungwarnung, Saisonplan ohne Lücken', () => {
  const ws = [-28, -21, -14, -7, 0].map((k) => ({ date: C.addDays('2026-03-04', k), sport: 'run', min: 60, rpe: 5, done: { min: k ? 60 : 120, rpe: 5 } }));
  assert.ok(C.rampWarning(ws, '2026-03-02').ratio > 1.9); assert.equal(C.rampWarning(ws, '2026-02-23'), null);
  const f = C.formCurve(ws, '2026-02-20', '2026-03-05'); assert.equal(f.length, 14); assert.ok(f.at(-1).fat > f.at(-1).fit);
  const s = C.seasonPlan('2026-01-05', '2026-06-20'); assert.equal(s.at(-1).to, '2026-06-20'); for (let i = 1; i < s.length; i++) assert.equal(C.addDays(s[i - 1].to, 1), s[i].from); assert.deepEqual(C.seasonPlan('2026-01-05', '2026-01-12'), []);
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

// Kleines ZIP ohne Kompression bzw. mit deflate bauen, darin eine Excel-Datei wie beim BLS
import { deflateRawSync } from 'node:zlib';
function zip(files) {
  const a = [], c = []; let o = 0;
  for (const [name, data, comp] of files) {
    const n = Buffer.from(name), raw = Buffer.from(data), d = comp ? deflateRawSync(raw) : raw, h = Buffer.alloc(30), k = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); k.writeUInt32LE(0x02014b50, 0); k.writeUInt16LE(comp ? 8 : 0, 10); k.writeUInt32LE(d.length, 20); k.writeUInt32LE(raw.length, 24); k.writeUInt16LE(n.length, 28); k.writeUInt32LE(o, 42);
    a.push(h, n, d); c.push(k, n); o += 30 + n.length + d.length;
  }
  const e = Buffer.alloc(22), cd = Buffer.concat(c); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(o, 16); return Buffer.concat([...a, cd, e]);
}
test('BLS-Import direkt aus ZIP mit Excel-Datei: leere Zellen, Umlaute, zwei Tabellen', async () => {
  const S = ['BLS Code', 'Lebensmittelbezeichnung', 'ENERCC Energie (Kilokalorien) [kcal/100g]', 'PROT625 Protein [g/100g]', 'CA Calcium [mg/100g]', 'X1', 'Käse &amp; Brot'], s = (r, i) => `<c r="${r}" t="s"><v>${i}</v></c>`;
  const x = zip([['xl/sharedStrings.xml', `<sst>${S.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`, true], ['xl/worksheets/sheet1.xml', `<sheetData><row r="1">${S.slice(0, 5).map((_, i) => s('ABCDE'[i] + 1, i)).join('')}</row><row r="2">${s('A2', 5)}${s('B2', 6)}<c r="C2"><v>250.5</v></c><c r="D2" s="1"/><c r="E2"><v>1.2E2</v></c></row></sheetData>`, true]]);
  const z = zip([['a/Klein.xlsx', 'x'], ['a/Daten.xlsx', x]]), r = await importXlsx(z.buffer.slice(z.byteOffset, z.byteOffset + z.length));
  assert.deepEqual(r.foods, [{ id: 'b:X1', name: 'Käse & Brot', n: { kcal: 250.5, ca: 120 }, src: 'Import' }]); await assert.rejects(importXlsx(new ArrayBuffer(50)));
});
test('Richtwerte: Stichproben aus den EFSA-Tabellen', () => {
  const r = (sex, age) => C.microRef({ sex, age }); assert.equal(r('m', 16).zn, 14.2); assert.equal(r('w', 16).fe, 13); assert.equal(r('w', 11).fe, 11); assert.equal(r('m', 10).mg, 300); assert.equal(r('w', 9).mg, 230); assert.equal(r('w', 30).fe, 16);
});
