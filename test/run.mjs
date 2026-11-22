// Schnelltest der Analyse mit lokalen Beispieldateien: node test/run.mjs <datei>
import { readFileSync } from 'node:fs';
import { parseFile } from '../js/parsers.js';
import { analyze, fmt } from '../js/analysis.js';
const f = process.argv[2];
const buf = readFileSync(f);
const tr = parseFile(f, f.endsWith('.vkx') ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) : buf.toString('utf8'));
const settings = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const t = performance.now(); const r = analyze(tr, settings); const ms = performance.now() - t;
const S = r.summary;
console.log(`Punkte ${tr.t.length}, Analyse ${ms.toFixed(0)} ms, Wind ${fmt.n(S.twd,0)}° (Basis ${S.baseTWD}°, Spanne ${fmt.n(S.twdRange[0],0)}…+${fmt.n(S.twdRange[1],0)}) ${S.windSource}`);
console.log(`Dauer ${fmt.dur(S.duration)}, ${fmt.n(S.distance/1852,2)} sm, max ${fmt.n(S.maxSpeed)} Ø ${fmt.n(S.avgSpeed,2)} kn, Wenden ${S.nTacks} Halsen ${S.nGybes} Rundungen ${S.nRoundings}`);
console.log(`Wendewinkel ${fmt.n(S.tackAngle,0)}°, Verlust Wende ${fmt.n(S.tackLoss)} m, Halse ${fmt.n(S.gybeLoss)} m, Überschießen ${fmt.n(S.tackOvershoot)}°, t90 ${fmt.n(S.tackT90)} s, Krängungs-Offset-Vorschlag ${fmt.n(S.heelOffsetSuggest)}`);
for (const [k, v] of Object.entries(r.stats)) console.log(k.padEnd(10), `n=${v.n} sog=${fmt.n(v.speed,2)} vmg=${fmt.n(v.vmg,2)} twa=${fmt.n(v.twa,0)} heel=${fmt.n(v.heel)}`);
console.log('Polar Ziel am Wind', r.polar.targetUp, 'vor dem Wind', r.polar.targetDown);
for (const m of r.maneuvers) console.log(fmt.time(m.t), m.type.padEnd(5), m.rounding?'R':' ', `∠${fmt.n(m.angle,0)}`, `${fmt.n(m.vIn)}→${fmt.n(m.vMin)}`, `t90 ${fmt.n(m.t90)}`, `Verlust ${fmt.n(m.metersLost)} m / Polar ${fmt.n(m.metersLostPolar)} m`, `Kräng.Spitze ${fmt.n(m.heelPeak)} Übersch ${fmt.n(m.overshoot)}`, `Bis ${fmt.n(m.bisector,0)}`);
