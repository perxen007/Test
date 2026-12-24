// Import von Fitness-Daten (Garmin-Uhr, Brustgurt): FIT, ZIP (Garmin-Connect-Export), TCX, GPX, Puls-CSV.
// Ergebnis: { t: Float64Array (ms UTC), hr, lat, lon, speed (kn), cad, temp, rr: [ms…] | null,
//             device: 'Garmin …', hasGps, hasHr, start, end }
// Ohne DOM – läuft auch in Node (Tests).

import { validPoints } from './parsers.js';

const MS_TO_KN = 1.943844;
const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z in Unix-Sekunden
const SEMI = 180 / 2 ** 31;

// Garmin-Produkt-IDs (Auswahl) – sonst wird die Nummer angezeigt
const GARMIN_PRODUCTS = {
  1: 'HRM1', 2: 'AXH01 (HRM)', 1752: 'HRM-Run', 2327: 'HRM-Tri', 2328: 'HRM-Swim', 3299: 'HRM-Dual', 3300: 'HRM-Pro', 4024: 'HRM-Pro Plus', 4589: 'HRM-Fit', 4813: 'HRM 600',
  2697: 'fenix 5', 3110: 'fenix 6 Pro', 3290: 'fenix 6X Pro', 3906: 'fenix 7', 3907: 'fenix 7S', 3908: 'fenix 7X', 4536: 'fenix 8',
  2604: 'quatix 5', 3288: 'quatix 6', 4135: 'quatix 7', 4587: 'quatix 7 Pro',
  3113: 'Forerunner 945', 3652: 'Forerunner 945 LTE', 4315: 'Forerunner 965', 4257: 'Forerunner 265', 3589: 'Forerunner 745', 3076: 'Forerunner 245',
  3289: 'Instinct', 3888: 'Instinct 2', 4588: 'Instinct 3', 3943: 'epix (Gen 2)', 4313: 'epix Pro / quatix 7 Pro', 3851: 'Venu 2', 4260: 'Venu 3', 4061: 'Enduro 2',
};
const MANUFACTURERS = { 1: 'Garmin', 123: 'Polar', 69: 'Stryd', 32: 'Wahoo', 263: 'Coros', 294: 'Coros', 255: 'Entwicklung', 15: 'Dynastream' };

// ---------------- FIT ----------------
// Basis-Typen: Index (untere 5 Bits) -> [Größe, Leser, ungültiger Wert]
const BT = {
  0: [1, 'u8', 0xff], 1: [1, 's8', 0x7f], 2: [1, 'u8', 0xff], 3: [2, 's16', 0x7fff], 4: [2, 'u16', 0xffff],
  5: [4, 's32', 0x7fffffff], 6: [4, 'u32', 0xffffffff], 7: [1, 'str', null], 8: [4, 'f32', null], 9: [8, 'f64', null],
  10: [1, 'u8', 0x00], 11: [2, 'u16', 0x0000], 12: [4, 'u32', 0x00000000], 13: [1, 'u8', 0xff],
  14: [8, 's64', null], 15: [8, 'u64', null], 16: [8, 'u64', null],
};

function readVal(dv, o, kind, le) {
  switch (kind) {
    case 'u8': return dv.getUint8(o); case 's8': return dv.getInt8(o);
    case 'u16': return dv.getUint16(o, le); case 's16': return dv.getInt16(o, le);
    case 'u32': return dv.getUint32(o, le); case 's32': return dv.getInt32(o, le);
    case 'f32': return dv.getFloat32(o, le); case 'f64': return dv.getFloat64(o, le);
    case 's64': case 'u64': return Number(dv[kind === 's64' ? 'getBigInt64' : 'getBigUint64'](o, le));
    default: return null;
  }
}

export function parseFIT(buffer) {
  const dv = new DataView(buffer), n = buffer.byteLength;
  const rec = { t: [], hr: [], lat: [], lon: [], speed: [], cad: [], temp: [], bb: [] };
  const sum = { kcal: 0, restKcal: 0, sweatMl: 0, teAer: NaN, teAna: NaN, load: 0, benefit: null, recoveryMin: NaN, n: 0 };
  const rr = []; // RR-Intervalle (ms) aus HRV-Nachrichten (Brustgurt)
  const devices = [];
  let fileStart = 0, sport = null;

  while (fileStart + 12 <= n) {
    const hSize = dv.getUint8(fileStart);
    if (hSize !== 12 && hSize !== 14) break;
    const dataSize = dv.getUint32(fileStart + 4, true);
    const sig = String.fromCharCode(dv.getUint8(fileStart + 8), dv.getUint8(fileStart + 9), dv.getUint8(fileStart + 10), dv.getUint8(fileStart + 11));
    if (sig !== '.FIT') throw new Error('Keine gültige FIT-Datei');
    let o = fileStart + hSize; const end = Math.min(n, o + dataSize);
    const defs = {}; let lastTs = 0;

    while (o < end) {
      const hdr = dv.getUint8(o++);
      if (hdr & 0x80) { // komprimierter Zeitstempel
        const local = (hdr >> 5) & 0x03, off = hdr & 0x1f;
        let ts = (lastTs & ~0x1f) + off; if (off < (lastTs & 0x1f)) ts += 0x20; lastTs = ts;
        const d = defs[local]; if (!d) throw new Error('FIT: Daten ohne Definition');
        o = readData(d, o, ts);
        continue;
      }
      const local = hdr & 0x0f;
      if (hdr & 0x40) { // Definitionsnachricht
        const le = dv.getUint8(o + 1) === 0;
        const gnum = dv.getUint16(o + 2, le), nf = dv.getUint8(o + 4); o += 5;
        const fields = [];
        for (let k = 0; k < nf; k++) { fields.push({ num: dv.getUint8(o), size: dv.getUint8(o + 1), bt: dv.getUint8(o + 2) & 0x1f }); o += 3; }
        let devSize = 0;
        if (hdr & 0x20) { const nd = dv.getUint8(o++); for (let k = 0; k < nd; k++) { devSize += dv.getUint8(o + 1); o += 3; } }
        defs[local] = { gnum, le, fields, devSize };
      } else {
        const d = defs[local]; if (!d) throw new Error('FIT: Daten ohne Definition');
        o = readData(d, o, null);
      }
    }
    fileStart = end + 2; // CRC

    function readData(d, o, tsCompressed) {
      const v = {};
      for (const f of d.fields) {
        const [bsz, kind, inval] = BT[f.bt] || [1, 'u8', null];
        if (kind === 'str') { let s = ''; for (let k = 0; k < f.size; k++) { const c = dv.getUint8(o + k); if (!c) break; s += String.fromCharCode(c); } v[f.num] = s; }
        else if (f.size >= bsz && o + bsz <= n) {
          if (f.size > bsz && d.gnum === 78) { // Array (HRV)
            const arr = []; for (let k = 0; k + bsz <= f.size; k += bsz) { const x = readVal(dv, o + k, kind, d.le); if (x !== inval) arr.push(x); } v[f.num] = arr;
          } else { const x = readVal(dv, o, kind, d.le); v[f.num] = x === inval ? null : x; }
        }
        o += f.size;
      }
      o += d.devSize;
      if (v[253] != null) lastTs = v[253];
      const ts = v[253] ?? tsCompressed;
      if (d.gnum === 20 && ts != null) { // record
        rec.t.push((ts + FIT_EPOCH) * 1000);
        rec.hr.push(v[3] ?? NaN);
        rec.lat.push(v[0] != null ? v[0] * SEMI : NaN); rec.lon.push(v[1] != null ? v[1] * SEMI : NaN);
        const sp = v[73] ?? v[6]; rec.speed.push(sp != null ? sp / 1000 * MS_TO_KN : NaN);
        rec.cad.push(v[4] ?? NaN); rec.temp.push(v[13] ?? NaN);
        rec.bb.push(v[143] != null && v[143] <= 100 ? v[143] : NaN); // Body Battery (Garmin, nicht offiziell dokumentiert)
      } else if (d.gnum === 78 && Array.isArray(v[0])) { for (const x of v[0]) rr.push(x); } // hrv.time in 1/1000 s
      else if (d.gnum === 0 || d.gnum === 23) { // file_id / device_info
        const man = v[d.gnum === 0 ? 1 : 2], prod = v[d.gnum === 0 ? 2 : 4], name = d.gnum === 23 ? v[27] : null;
        if (man != null) devices.push(name || `${MANUFACTURERS[man] || 'Hersteller ' + man} ${man === 1 ? GARMIN_PRODUCTS[prod] || prod || '' : prod ?? ''}`.trim());
      } else if (d.gnum === 12 || d.gnum === 18) {
        if (v[d.gnum === 12 ? 0 : 5] != null) sport = v[d.gnum === 12 ? 0 : 5];
        if (d.gnum === 18) { // session: Werte, die die Uhr selbst berechnet
          sum.n++;
          if (v[11] != null) sum.kcal += v[11];
          if (v[196] != null) sum.restKcal += v[196];
          if (v[178] != null) sum.sweatMl += v[178];
          if (v[24] != null) sum.teAer = Math.max(Number.isFinite(sum.teAer) ? sum.teAer : 0, v[24] / 10);
          if (v[137] != null) sum.teAna = Math.max(Number.isFinite(sum.teAna) ? sum.teAna : 0, v[137] / 10);
          if (v[168] != null) sum.load += v[168] / 65536;
          if (v[188] != null) sum.benefit = v[188];
        }
      } else if (d.gnum === 140 && v[9] != null && v[9] > 0 && v[9] < 6000) sum.recoveryMin = v[9]; // Erholungszeit in min (nicht offiziell dokumentiert)
      return o;
    }
  }
  const out = finishFit(rec, rr.length ? rr : null);
  // Gerät: Uhr zuerst, Brustgurt dazu (device_info nennt beides)
  const uniq = [...new Set(devices.filter(Boolean))];
  out.device = uniq.slice(0, 3).join(' + ') || 'FIT-Gerät';
  out.hasStrap = uniq.some((d) => /HRM/i.test(d)) || !!out.rr;
  out.sport = sport;
  if (!out.bb.some(Number.isFinite)) delete out.bb;
  out.summary = sum.n && sum.kcal > 0 ? { kcal: sum.kcal, restKcal: sum.restKcal || null, sweatMl: sum.sweatMl || null, teAer: sum.teAer, teAna: sum.teAna, load: sum.load || null, benefit: sum.benefit, recoveryMin: sum.recoveryMin } : null;
  return out;
}

function finishFit(rec, rr) {
  const idx = [...rec.t.keys()].sort((a, b) => rec.t[a] - rec.t[b]).filter((k, j, arr) => j === 0 || rec.t[k] > rec.t[arr[j - 1]]);
  const o = {};
  for (const key of Object.keys(rec)) o[key] = Float64Array.from(idx, (k) => rec[key][k]);
  const n = o.t.length;
  if (!n) throw new Error('Keine Messwerte in der Datei');
  let nHr = 0, nGps = 0; for (let i = 0; i < n; i++) { if (o.hr[i] > 0) nHr++; if (Number.isFinite(o.lat[i])) nGps++; }
  return { ...o, rr, hasHr: nHr > 10, hasGps: nGps > 30, start: o.t[0], end: o.t[n - 1] };
}

// ---------------- TCX / GPX (XML, ohne DOMParser für Node-Tests) ----------------
const tag = (s, name) => { const m = s.match(new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`)); return m ? m[1].trim() : null; };

export function parseTCX(text) {
  const rec = { t: [], hr: [], lat: [], lon: [], speed: [], cad: [], temp: [] };
  for (const m of text.matchAll(/<(?:\w+:)?Trackpoint>([\s\S]*?)<\/(?:\w+:)?Trackpoint>/g)) {
    const s = m[1], t = Date.parse(tag(s, 'Time')); if (!Number.isFinite(t)) continue;
    const hrB = tag(s, 'HeartRateBpm');
    rec.t.push(t); rec.hr.push(hrB ? +tag(hrB, 'Value') : NaN);
    rec.lat.push(+(tag(s, 'LatitudeDegrees') ?? NaN)); rec.lon.push(+(tag(s, 'LongitudeDegrees') ?? NaN));
    const sp = tag(s, 'Speed'); rec.speed.push(sp != null ? +sp * MS_TO_KN : NaN);
    rec.cad.push(+(tag(s, 'Cadence') ?? NaN)); rec.temp.push(NaN);
  }
  const out = finishFit(rec, null);
  const name = tag(text, 'Creator') ? tag(tag(text, 'Creator'), 'Name') : null;
  out.device = name || 'TCX';
  let kcal = 0; for (const m of text.matchAll(/<(?:\w+:)?Calories>(\d+)<\/(?:\w+:)?Calories>/g)) kcal += +m[1];
  out.summary = kcal > 0 ? { kcal } : null;
  return out;
}

export function parseGPX(text) {
  const rec = { t: [], hr: [], lat: [], lon: [], speed: [], cad: [], temp: [] };
  for (const m of text.matchAll(/<trkpt\s+([^>]*)>([\s\S]*?)<\/trkpt>/g)) {
    const at = m[1], s = m[2];
    const t = Date.parse(tag(s, 'time')); if (!Number.isFinite(t)) continue;
    const lat = +(at.match(/lat="([^"]+)"/)?.[1] ?? NaN), lon = +(at.match(/lon="([^"]+)"/)?.[1] ?? NaN);
    rec.t.push(t); rec.lat.push(lat); rec.lon.push(lon);
    rec.hr.push(+(tag(s, 'hr') ?? NaN)); rec.cad.push(+(tag(s, 'cad') ?? NaN)); rec.temp.push(+(tag(s, 'atemp') ?? NaN));
    const sp = tag(s, 'speed'); rec.speed.push(sp != null ? +sp * MS_TO_KN : NaN);
  }
  const out = finishFit(rec, null);
  out.device = text.match(/creator="([^"]+)"/)?.[1] || 'GPX'; return out;
}

// Einfache CSV: Zeit + Puls (z. B. Export aus Polar/Elite HRV/…): Spalten time|timestamp, hr|heart_rate|bpm
export function parseHrCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/"/g, ''));
  const ti = head.findIndex((h) => /^(time|timestamp|zeit|datetime|date)/.test(h));
  const hi = head.findIndex((h) => /^(hr|heart.?rate|bpm|puls|herzfrequenz)/.test(h));
  if (ti < 0 || hi < 0) throw new Error('CSV braucht Spalten für Zeit und Puls (z. B. „timestamp“, „hr“)');
  const rec = { t: [], hr: [], lat: [], lon: [], speed: [], cad: [], temp: [] };
  for (const l of lines.slice(1)) {
    const f = l.split(sep).map((x) => x.replace(/"/g, '').trim());
    let t = f[ti]; t = /^\d{10,13}$/.test(t) ? (+t < 1e12 ? +t * 1000 : +t) : Date.parse(t.replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
    if (!Number.isFinite(t)) continue;
    rec.t.push(t); rec.hr.push(+f[hi]); rec.lat.push(NaN); rec.lon.push(NaN); rec.speed.push(NaN); rec.cad.push(NaN); rec.temp.push(NaN);
  }
  const out = finishFit(rec, null); out.device = 'Puls-CSV'; return out;
}

// ---------------- ZIP (Garmin Connect „Original exportieren“) ----------------
// Alle passenden Dateien im ZIP: [{ name, read() → ArrayBuffer }] (entpackt wird erst bei read)
export function zipEntries(buffer, re = /\.(fit|tcx|gpx)$/i) {
  const dv = new DataView(buffer), u8 = new Uint8Array(buffer), out = [];
  let e = buffer.byteLength - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ZIP-Verzeichnis nicht gefunden');
  const count = dv.getUint16(e + 10, true); let o = dv.getUint32(e + 16, true);
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(o, true) !== 0x02014b50) break;
    const method = dv.getUint16(o + 10, true), csize = dv.getUint32(o + 20, true);
    const nlen = dv.getUint16(o + 28, true), xlen = dv.getUint16(o + 30, true), clen = dv.getUint16(o + 32, true), loff = dv.getUint32(o + 42, true);
    const name = new TextDecoder().decode(u8.subarray(o + 46, o + 46 + nlen));
    o += 46 + nlen + xlen + clen;
    if (!re.test(name) || /(^|\/)(__MACOSX\/|\._)/.test(name)) continue; // macOS legt Schattendateien mit ins ZIP
    out.push({ name, async read() {
      const ds = loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true);
      const data = u8.slice(ds, ds + csize);
      if (method === 0) return data.buffer;
      if (method !== 8) throw new Error('ZIP-Kompression nicht unterstützt');
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    } });
  }
  if (!out.length) throw new Error('Keine .fit/.tcx/.gpx-Datei im ZIP');
  return out;
}

export const FITNESS_RE = /\.(fit|tcx|gpx|zip)$/i;

// Einstieg: Dateiname + Inhalt (ArrayBuffer) -> Fitness-Track
export async function parseFitnessFile(name, buffer) {
  if (/\.zip$/i.test(name)) { const [z] = zipEntries(buffer); return { ...(await parseFitnessFile(z.name, await z.read())), innerName: z.name }; }
  if (/\.fit$/i.test(name)) return parseFIT(buffer);
  const text = new TextDecoder().decode(buffer);
  if (/\.tcx$/i.test(name)) return parseTCX(text);
  if (/\.gpx$/i.test(name)) return parseGPX(text);
  return parseHrCSV(text);
}

// Fitness-Track als Segel-Track (wenn keine Vakaros-Datei dazu existiert): ohne Krängung.
// Uhren speichern oft nur alle 1–10 s einen Punkt („intelligente Aufzeichnung“) – deshalb auf 1 Hz
// umrechnen (Lücken bis 30 s linear interpoliert), damit die Manövererkennung genug Punkte hat.
export function fitnessToTrack(f) {
  const keep = validPoints(f.t, f.lat, f.lon); // nur Punkte mit GPS, ohne Sprünge
  if (keep.length < 10) throw new Error('Zu wenige GPS-Punkte');
  const T = [], LAT = [], LON = [], SP = [];
  for (let k = 0; k < keep.length; k++) {
    const i = keep[k]; T.push(f.t[i]); LAT.push(f.lat[i]); LON.push(f.lon[i]); SP.push(f.speed[i]);
    const j = keep[k + 1]; if (j === undefined) break;
    const gap = (f.t[j] - f.t[i]) / 1000;
    if (gap > 1.5 && gap <= 30) for (let s = 1; s < gap; s++) {
      const u = s / gap; T.push(f.t[i] + s * 1000); LAT.push(f.lat[i] + (f.lat[j] - f.lat[i]) * u); LON.push(f.lon[i] + (f.lon[j] - f.lon[i]) * u);
      SP.push(Number.isFinite(f.speed[i]) && Number.isFinite(f.speed[j]) ? f.speed[i] + (f.speed[j] - f.speed[i]) * u : NaN);
    }
  }
  const n = T.length, t = Float64Array.from(T), lat = Float64Array.from(LAT), lon = Float64Array.from(LON);
  const sog = new Float64Array(n), cog = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
    const dy = (lat[b] - lat[a]) * 111320, dx = (lon[b] - lon[a]) * 111320 * Math.cos(lat[i] * Math.PI / 180), dt = (t[b] - t[a]) / 1000 || 1;
    cog[i] = ((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360;
    sog[i] = Number.isFinite(SP[i]) ? SP[i] : Math.hypot(dx, dy) / dt * MS_TO_KN;
  }
  const rawDt = (f.t[keep[keep.length - 1]] - f.t[keep[0]]) / 1000 / Math.max(1, keep.length - 1);
  return { t, lat, lon, sog, cog, hdg: Float64Array.from(cog), heel: new Float64Array(n).fill(NaN), trim: new Float64Array(n).fill(NaN), wind: null, stw: null, events: [],
    meta: { format: 'fit', noHeel: true, points: n, rawPoints: keep.length, rawInterval: rawDt, warning: rawDt > 2.5 ? `Uhr hat nur etwa alle ${rawDt.toFixed(0)} s einen Punkt gespeichert – für genauere Manöverwerte in den Uhr-Einstellungen „Aufzeichnung: jede Sekunde“ wählen.` : null } };
}
