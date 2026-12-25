// Rechen-Tests ohne Browser: node --test test/unit.test.mjs  (oder npm test)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate, file, T0 } from './gen-data.mjs';
import { parseFile } from '../js/parsers.js';
import { analyze, wrap } from '../js/analysis.js';
import { parseFIT, fitnessToTrack } from '../js/fitness.js';
import { analyzeBio, energyShare, estimateOffset } from '../js/bio.js';
import { findStarts, startStats, startFleet, parseClock } from '../js/start.js';
import { speedTest } from '../js/speedtest.js';

const load = (k) => parseFile(file(k), readFileSync(file(k), 'utf8'));
const fit = (k) => { const b = readFileSync(file(k)); return parseFIT(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
let alpha, bravo, A, B;
before(() => {
  generate({ videos: false });
  alpha = load('alpha'); bravo = load('bravo');
  A = analyze(alpha); B = analyze(bravo);
});

test('Analyse: Wind, Wenden, Halsen', () => {
  assert.ok(Math.abs(wrap(A.summary.twd - 270)) < 5, `Wind ${A.summary.twd}`);
  assert.ok(A.summary.nTacks >= 13 && A.summary.nTacks <= 15, `Wenden ${A.summary.nTacks}`);
  assert.ok(A.summary.nGybes >= 7 && A.summary.nGybes <= 9, `Halsen ${A.summary.nGybes}`);
  assert.ok(A.summary.avgSpeed > 5 && A.summary.avgSpeed < 6.5);
  for (const m of A.maneuvers.filter((x) => x.type === 'tack')) assert.ok(m.angle > 60 && m.angle < 110, `Wendewinkel ${m.angle}`);
});

test('Analyse: Kompass gut → Kompass wird benutzt, keine Hinweise', () => {
  assert.equal(A.summary.issues.length, 0, JSON.stringify(A.summary.issues));
  assert.doesNotMatch(String(A.P.hdgSource), /GPS/);
});

test('Datenqualität: unplausibler Kompass → GPS-Kurs + Hinweis', () => {
  const C = analyze(load('compass'));
  assert.ok(C.summary.issues.some((x) => x.key === 'compass'));
  assert.match(String(C.P.hdgSource), /GPS/);
  assert.ok(C.summary.nTacks >= 12, `Wenden trotz kaputtem Kompass ${C.summary.nTacks}`);
});

test('Datenqualität: GPS-Lücken werden gemeldet', () => {
  const G = analyze(load('gaps'));
  const g = G.summary.issues.find((x) => x.key === 'gaps');
  assert.ok(g, 'kein Hinweis'); assert.equal(G.summary.quality.gaps, 2); assert.ok(G.summary.quality.gapMax >= 29);
});

test('Start: Atlas-Startuhr – Schüsse, Doppelte, Rennende', () => {
  const tr = { ...alpha, events: [
    { type: 'timer', t: T0 + 60000, event: 1, value: 300 },
    { type: 'timer', t: T0 + 300000, event: 3, value: 0 },
    { type: 'timer', t: T0 + 310000, event: 3, value: 0 }, // doppelt
    { type: 'timer', t: T0 + 900000, event: 4, value: 300 },
    { type: 'timer', t: T0 + 1000000, event: 3, value: 0 },
  ] };
  const s = findStarts(tr, [T0 + 1500000]);
  assert.deepEqual(s.map((x) => [x.t - T0, x.src, x.endSrc]), [[300000, 'atlas', 'uhr'], [1000000, 'atlas', 'start'], [1500000, 'manuell', 'ende']]);
  assert.equal(s[0].end, T0 + 900000);
  assert.equal(findStarts(alpha).length, 0);
});

test('Start: Kennzahlen und Boote zueinander', () => {
  const T = T0 + 300000, st = startStats(A, T);
  assert.ok(st.sog > 3 && st.sog < 7, `Speed ${st.sog}`);
  assert.ok(st.gain60 > 30, `Höhe nach 1 min ${st.gain60}`); // am Wind ≈ 5 kn · cos 42° · 60 s ≈ 120 m
  assert.equal(st.curves.xs.length, 241);
  assert.equal(startStats(A, T0 - 3600000), null);
  const fleet = startFleet({ A }, [{ A: B }], T);
  assert.equal(fleet.length, 2); assert.equal(fleet[0].up0, 0);
  assert.ok(Number.isFinite(fleet[1].up0) && Number.isFinite(fleet[1].up60));
});

test('Start: Uhrzeit eintippen mit Sekunden', () => {
  const ref = new Date(2026, 5, 6, 9, 0, 0).getTime();
  const at = (h, m, s) => new Date(2026, 5, 6, h, m, s).getTime();
  assert.equal(parseClock('12:15:11', ref), at(12, 15, 11));
  assert.equal(parseClock('121511', ref), at(12, 15, 11));
  assert.equal(parseClock('12.15.11', ref), at(12, 15, 11));
  assert.equal(parseClock('7:05', ref), at(7, 5, 0));
  for (const bad of ['', '25:00:00', '12:60:00', '12:15:61', 'abc', '1215']) assert.equal(parseClock(bad, ref), bad === '1215' ? at(12, 15, 0) : null, bad);
});

test('Speedtest: zeitgleiche Boote ergeben Abschnitte', () => {
  const r = speedTest({ A, track: alpha }, { A: B, track: bravo }, { minDur: 20 }); // wie in der App
  assert.ok(r && r.segments.length > 0, 'keine Abschnitte');
  for (const s of r.segments) assert.ok(s.t1 > s.t0 || s.dur > 0 || s.i1 > s.i0, JSON.stringify(Object.keys(s)));
});

test('Garmin FIT: Puls, GPS, Brustgurt, Kalorien, Body Battery', () => {
  const f = fit('watch');
  assert.ok(f.hasHr && f.hasGps); assert.ok(f.hasStrap);
  assert.match(f.device, /Forerunner 965/);
  assert.equal(f.summary.kcal, 600); assert.equal(f.summary.sweatMl, 700);
  assert.equal(f.summary.teAer, 2.4); assert.equal(f.summary.load, 42);
  assert.equal(f.bb[0], 80); assert.ok(f.bb.at(-1) <= 61);
  assert.ok(fitnessToTrack(f).t.length > 1000);
});

test('Garmin: Zuordnung, Kalorien anteilig, je Wettfahrt', () => {
  const f = fit('watch');
  const off = estimateOffset(alpha, f);
  assert.ok(off != null && Math.abs(off.offsetSec ?? off) < 3, `Versatz ${JSON.stringify(off)}`);
  const [b] = analyzeBio(A, [{ id: 'w', label: 'Steuermann', f, offsetSec: 0 }]);
  assert.ok(b.avg > 100 && b.avg < 180, `Puls ${b.avg}`);
  assert.ok(Math.abs(b.kcal - 600) < 15, `kcal ${b.kcal}`); // Uhr lief genau so lange wie das Boot
  assert.equal(b.bbStart, 80);
  const half = b.kcalIn(T0, T0 + 900000) + b.kcalIn(T0 + 900000, T0 + 1800000);
  assert.ok(Math.abs(half - b.kcal) < 2, 'Hälften ergeben zusammen das Ganze');
  assert.ok(Math.abs(energyShare(f, 0, 0, Infinity) - 1) < 1e-9);
  assert.equal(energyShare(f, 0, 0, 1), 0);
});
