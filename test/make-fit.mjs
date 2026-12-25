// Erzeugt synthetische FIT-Dateien (wie von einer Garmin-Uhr mit Brustgurt) zum Testen des Imports.
// node test/make-fit.mjs <vakaros.csv|vkx> <ausgabe.fit> [--gps] [--offset=Sekunden] [--hrbase=130] [--summary]
// Puls wird aus dem Segelverlauf simuliert: höher am Wind / bei Krängung, Spitze nach Wenden.
// --summary: zusätzlich Body Battery je Datensatz und eine session-Nachricht mit Kalorien, Schweiß, Trainingseffekt.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFile } from '../js/parsers.js';
import { analyze } from '../js/analysis.js';

export const SUMMARY = { kcal: 600, sweatMl: 700, teAer: 2.4, teAna: 1.1, load: 42 };

export function makeFit(tr, opt = {}) {
const A = analyze(tr);
const base = +(opt.hrbase || 130), offset = +(opt.offset || 0);

const bytes = []; const u8 = (v) => bytes.push(v & 0xff);
const u16 = (v) => { u8(v); u8(v >> 8); }; const u32 = (v) => { u16(v & 0xffff); u16(v >>> 16); };
const s32 = (v) => u32(v >>> 0);
const FIT_EPOCH = 631065600;
// file_id
u8(0x40); u8(0); u8(0); u16(0); u8(4); [[0, 1, 0x00], [1, 2, 0x84], [2, 2, 0x84], [4, 4, 0x86]].forEach(([a, b, c]) => { u8(a); u8(b); u8(c); });
u8(0x00); u8(4); u16(1); u16(4315); u32(Math.round(tr.t[0] / 1000) - FIT_EPOCH);
// device_info Brustgurt (mit Entwicklerfeld, das übersprungen werden muss)
u8(0x61); u8(0); u8(0); u16(23); u8(2); [[2, 2, 0x84], [4, 2, 0x84]].forEach(([a, b, c]) => { u8(a); u8(b); u8(c); }); u8(1); u8(0); u8(3); u8(0);
u8(0x01); u16(1); u16(3300); u8(9); u8(9); u8(9);
// record-Definition (lokal 2)
const fields = [[253, 4, 0x86], [3, 1, 0x02], [6, 2, 0x84]]; if (opt.gps) fields.push([0, 4, 0x85], [1, 4, 0x85]); if (opt.summary) fields.push([143, 1, 0x02]);
u8(0x42); u8(0); u8(0); u16(20); u8(fields.length); fields.forEach(([a, b, c]) => { u8(a); u8(b); u8(c); });
// record ohne Zeitstempel für komprimierte Header (lokal 3)
const f2 = fields.slice(1);
u8(0x43); u8(0); u8(0); u16(20); u8(f2.length); f2.forEach(([a, b, c]) => { u8(a); u8(b); u8(c); });
// hrv-Definition (lokal 4): Feld 0 = Array aus 5 × uint16
u8(0x44); u8(0); u8(0); u16(78); u8(1); u8(0); u8(10); u8(0x84);

let hr = base - 15, last = -1, k = 0;
const SEMI = 2 ** 31 / 180;
for (let i = 0; i < tr.t.length; i += 2) { // 1 Hz
  const ts = Math.round((tr.t[i] + offset * 1000) / 1000) - FIT_EPOCH;
  if (ts === last) continue;
  const up = Math.abs(A.twa[i]) < 70, heel = Math.abs(tr.heel[i]) || 0;
  let target = base + (up ? 18 : 0) + Math.min(15, heel * 0.6) + (tr.sog[i] < 1 ? -25 : 0);
  for (const m of A.maneuvers) { const d = (tr.t[i] - m.t) / 1000; if (d > 0 && d < 25) target += (m.type === 'tack' ? 22 : 12) * Math.exp(-d / 10); }
  hr += (target - hr) * 0.15 + Math.sin(k++ * 0.7) * 1.5;
  const compressed = last >= 0 && ts - last < 16 && k % 3 !== 0;
  if (compressed) u8(0x80 | (3 << 5) | (ts & 0x1f)); else { u8(0x02); u32(ts); }
  u8(Math.round(hr)); u16(Math.round(tr.sog[i] / 1.943844 * 1000));
  if (opt.gps) { s32(Math.round(tr.lat[i] * SEMI)); s32(Math.round(tr.lon[i] * SEMI)); }
  if (opt.summary) u8(Math.round(80 - 20 * i / tr.t.length)); // Body Battery 80 → 60
  if (k % 5 === 0) { u8(0x04); for (let r = 0; r < 5; r++) u16(Math.round(60000 / hr + Math.sin(k + r) * 15)); }
  last = ts;
}
if (opt.summary) { // session (lokal 5)
  const S = SUMMARY, fs5 = [[253, 4, 0x86], [11, 2, 0x84], [178, 2, 0x84], [24, 1, 0x02], [137, 1, 0x02], [168, 4, 0x86]];
  u8(0x45); u8(0); u8(0); u16(18); u8(fs5.length); fs5.forEach(([a, b, c]) => { u8(a); u8(b); u8(c); });
  u8(0x05); u32(last); u16(S.kcal); u16(S.sweatMl); u8(S.teAer * 10); u8(S.teAna * 10); u32(S.load * 65536);
}
const data = Uint8Array.from(bytes);
const head = new Uint8Array(14); const hv = new DataView(head.buffer);
head[0] = 14; head[1] = 0x20; hv.setUint16(2, 2132, true); hv.setUint32(4, data.length, true); head.set([46, 70, 73, 84], 8);
return { buf: Buffer.concat([head, data, Buffer.from([0, 0])]), n: k, base, offset };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [src, dst, ...flags] = process.argv.slice(2);
  const opt = Object.fromEntries(flags.map((f) => { const [k, v] = f.replace(/^--/, '').split('='); return [k, v ?? true]; }));
  const buf = readFileSync(src);
  const tr = parseFile(src, src.endsWith('.vkx') ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) : buf.toString('utf8'));
  const r = makeFit(tr, opt);
  writeFileSync(dst, r.buf);
  console.log(`${dst}: ${r.buf.length} Bytes, ${r.n} Datensätze, Basis ${r.base} bpm, Versatz ${r.offset} s${opt.gps ? ', mit GPS' : ''}${opt.summary ? ', mit Zusammenfassung' : ''}`);
}
