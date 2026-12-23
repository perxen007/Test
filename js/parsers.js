// Import von Vakaros-Dateien: binäres VKX (Atlas 2, Spezifikation github.com/vakaros/vkx)
// und CSV-Export aus Vakaros Connect.
// Ergebnis ist immer ein einheitliches Track-Objekt:
// { t: Float64Array (ms UTC), lat, lon, sog (kn), cog (°), hdg (°, rechtweisend), heel (°), trim (°),
//   wind: { t, awa (° rel. Bug), aws (kn) } | null, events: [...], meta: {...} }

const MS_TO_KN = 1.943844;
const RAD = 180 / Math.PI;

// Feste Payload-Längen je Zeilen-Schlüssel (VKX 1.4)
const VKX_LEN = {
  0xff: 7, 0xfe: 2, 0x01: 32, 0x02: 44, 0x03: 20, 0x04: 13, 0x05: 17, 0x06: 18,
  0x07: 12, 0x08: 13, 0x0a: 16, 0x0b: 16, 0x0c: 12, 0x0e: 16, 0x0f: 16, 0x10: 12,
  0x20: 13, 0x21: 52,
};

function quatToEuler(w, x, y, z) {
  // NED-Rahmen: roll = Krängung, pitch = Trimm, yaw = rechtweisender Steuerkurs
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * RAD;
  const s = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
  const pitch = Math.asin(s) * RAD;
  let yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * RAD;
  if (yaw < 0) yaw += 360;
  return [roll, pitch, yaw];
}

export function parseVKX(buffer) {
  const dv = new DataView(buffer);
  const n = buffer.byteLength;
  const rec = { t: [], lat: [], lon: [], sog: [], cog: [], hdg: [], heel: [], trim: [] };
  const wind = { t: [], awa: [], aws: [] };
  const stw = { t: [], v: [] };
  const events = [];
  const meta = { format: 'vkx', version: null, rateHz: null, declination: null };
  let i = 0;
  let warn = null;
  const u64 = (o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;

  while (i < n) {
    const key = dv.getUint8(i);
    const len = VKX_LEN[key];
    if (len === undefined) { warn = `Unbekannter Zeilentyp 0x${key.toString(16)} bei Byte ${i} – Rest ignoriert`; break; }
    if (i + 1 + len > n) break;
    const o = i + 1;
    switch (key) {
      case 0xff: if (meta.version === null) meta.version = dv.getUint8(o); break;
      case 0x08: meta.rateHz = dv.getUint8(o + 12); break;
      case 0x02: {
        const lat = dv.getInt32(o + 8, true) / 1e7;
        const lon = dv.getInt32(o + 12, true) / 1e7;
        if (lat === 0 && lon === 0) break; // noch kein GPS-Fix
        const [roll, pitch, yaw] = quatToEuler(
          dv.getFloat32(o + 28, true), dv.getFloat32(o + 32, true),   // w, x
          dv.getFloat32(o + 36, true), dv.getFloat32(o + 40, true));  // y, z (o+24 = Höhe)
        let cog = dv.getFloat32(o + 20, true) * RAD;
        cog = ((cog % 360) + 360) % 360;
        rec.t.push(u64(o)); rec.lat.push(lat); rec.lon.push(lon);
        rec.sog.push(dv.getFloat32(o + 16, true) * MS_TO_KN); rec.cog.push(cog);
        rec.hdg.push(yaw); rec.heel.push(roll); rec.trim.push(pitch);
        break;
      }
      case 0x03: meta.declination = dv.getFloat32(o + 8, true) * RAD; break;
      case 0x04: events.push({ type: 'timer', t: u64(o), event: dv.getUint8(o + 8), value: dv.getInt32(o + 9, true) }); break;
      case 0x05: events.push({ type: 'line', t: u64(o), end: dv.getUint8(o + 8) ? 'boat' : 'pin', lat: dv.getFloat32(o + 9, true), lon: dv.getFloat32(o + 13, true) }); break;
      case 0x0a: wind.t.push(u64(o)); wind.awa.push(dv.getFloat32(o + 8, true)); wind.aws.push(dv.getFloat32(o + 12, true) * MS_TO_KN); break;
      case 0x0b: stw.t.push(u64(o)); stw.v.push(dv.getFloat32(o + 8, true) * MS_TO_KN); break;
      default: break;
    }
    i = o + len;
  }
  return finish(rec, wind.t.length ? wind : null, stw.t.length ? stw : null, events, meta, warn);
}

// Vakaros-Connect-CSV: timestamp,latitude,longitude,sog_kts,cog,hdg_true,heel,trim
export function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
  if (!lines.length) throw new Error('Leere Datei');
  // Trennzeichen aus der Kopfzeile: „;“ (deutsches Excel), Tabulator oder Komma
  const h0 = lines[0].replace(/^\ufeff/, ''), sep = h0.includes(';') ? ';' : h0.includes('\t') ? '\t' : ',';
  const head = splitLine(h0, sep).map((h) => h.toLowerCase());
  const col = (...names) => { for (const nm of names) { const k = head.indexOf(nm); if (k >= 0) return k; } return -1; };
  const c = {
    t: col('timestamp', 'time', 'utc'), lat: col('latitude', 'lat'), lon: col('longitude', 'lon', 'lng'),
    sog: col('sog_kts', 'sog', 'speed'), cog: col('cog'), hdg: col('hdg_true', 'heading', 'hdg'),
    heel: col('heel', 'roll'), trim: col('trim', 'pitch'),
    awa: col('awa', 'wind_angle', 'apparent_wind_angle'), aws: col('aws_kts', 'aws', 'wind_speed'),
  };
  if (c.t < 0 || c.lat < 0 || c.lon < 0) throw new Error('CSV-Spalten timestamp/latitude/longitude fehlen');
  const rec = { t: [], lat: [], lon: [], sog: [], cog: [], hdg: [], heel: [], trim: [] };
  const wind = { t: [], awa: [], aws: [] };
  for (let k = 1; k < lines.length; k++) {
    const f = splitLine(lines[k], sep), val = (j) => (j >= 0 ? toNum(f[j]) : NaN);
    const t = parseTime(f[c.t]);
    const lat = val(c.lat), lon = val(c.lon);
    if (!isFinite(t) || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) continue;
    rec.t.push(t); rec.lat.push(lat); rec.lon.push(lon);
    rec.sog.push(val(c.sog)); rec.cog.push(val(c.cog)); rec.hdg.push(val(c.hdg));
    rec.heel.push(val(c.heel)); rec.trim.push(val(c.trim));
    const awa = val(c.awa), aws = val(c.aws);
    if (isFinite(awa) && isFinite(aws)) { wind.t.push(t); wind.awa.push(awa); wind.aws.push(aws); }
  }
  return finish(rec, wind.t.length ? wind : null, null, [], { format: 'csv' }, null);
}

// Zeile zerlegen; Werte dürfen in Anführungszeichen stehen
function splitLine(line, sep) {
  if (!line.includes('"')) return line.split(sep).map((x) => x.trim());
  const out = []; let cur = '', q = false;
  for (const ch of line) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; }
  out.push(cur.trim()); return out;
}
// Zahl aus der CSV: leer = kein Wert (nicht 0), Dezimalkomma erlaubt
function toNum(s) {
  if (s == null || s === '') return NaN;
  return +(/^[+-]?\d*,\d+$/.test(s) ? s.replace(',', '.') : s);
}

// ISO-Zeit mit "+0100" (ohne Doppelpunkt) parst Safari nicht – normalisieren. Reine Zahlen = Unix-Zeit in s oder ms.
function parseTime(s) {
  if (!s) return NaN;
  const num = toNum(s);
  if (isFinite(num)) return num < 1e11 ? num * 1000 : num;
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3}))?)?$/); // von Excel umgeschrieben: Ortszeit
  if (de) return new Date(+de[3], de[2] - 1, +de[1], +de[4], +de[5], +(de[6] || 0), +(de[7] || '0').padEnd(3, '0')).getTime();
  return Date.parse(s.replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

// ---------- Ausreißer ----------
const MAX_MS = 40; // m/s (~78 kn): schneller „bewegt“ sich nur ein GPS-Fehler
// Messpunkte, die nicht stimmen können (t aufsteigend). Rückgabe: Indizes der brauchbaren Punkte.
//  • Zeit: einzelne Punkte mit völlig falschem Datum (GPS-Uhr beim Einschalten noch nicht gestellt)
//  • Ort: kurze Sprünge weg von der Spur und wieder zurück. Bleibt die Position am neuen Ort, gilt sie.
export function validPoints(t, lat, lon) {
  // Normalfall schnell erkennen: aufeinanderfolgende Punkte liegen immer dicht beieinander
  let clean = t.length > 0 && isFinite(t[0]) && Math.abs(lat[0]) <= 90 && Math.abs(lon[0]) <= 180;
  for (let i = 1; clean && i < t.length; i++) clean = t[i] - t[i - 1] <= 12 * 3600000 && Math.abs(lat[i] - lat[i - 1]) < 0.0003 && Math.abs(lon[i] - lon[i - 1]) < 0.0003;
  if (clean) return Array.from(t, (_, i) => i);
  const all = []; for (let i = 0; i < t.length; i++) if (isFinite(t[i]) && Math.abs(lat[i]) <= 90 && Math.abs(lon[i]) <= 180) all.push(i);
  const groups = []; // durch mehr als 12 h getrennte Stücke
  for (const i of all) { const g = groups[groups.length - 1]; if (g && t[i] - t[g[g.length - 1]] <= 12 * 3600000) g.push(i); else groups.push([i]); }
  const most = Math.max(0, ...groups.map((g) => g.length)), min = Math.min(most, Math.max(20, all.length * 0.01));
  let idx = groups.filter((g) => g.length >= min).flat();
  const jump = (a, b) => {
    const d = Math.hypot((lat[b] - lat[a]) * 111320, (lon[b] - lon[a]) * 111320 * Math.cos(lat[a] * Math.PI / 180));
    return d > 50 && d > MAX_MS * Math.abs(t[b] - t[a]) / 1000;
  };
  const pass = (list) => {
    const out = [];
    for (let k = 0; k < list.length; k++) {
      const p = out[out.length - 1];
      if (p === undefined || !jump(p, list[k])) { out.push(list[k]); continue; }
      let j = k + 1; while (j < list.length && Math.abs(t[list[j]] - t[list[k]]) <= 30000 && jump(p, list[j])) j++;
      const back = j < list.length && Math.abs(t[list[j]] - t[list[k]]) <= 30000;
      if (back) k = j - 1; // Punkte bis zur Rückkehr auf die Spur weglassen
      else if (j >= list.length && list.length - k <= 10 && list.length > 50) break; // die letzten paar Punkte
      else out.push(list[k]); // dauerhaft am neuen Ort (z. B. nach einer Pause)
    }
    return out;
  };
  idx = pass(idx);
  return pass(idx.reverse()).reverse(); // rückwärts: falsche Punkte am Anfang
}
// einzelne Speed-Spitzen (über 10 kn mehr als die Nachbarn) durch deren Mittelwert (Median) ersetzen
function despike(t, sog) {
  const src = Float64Array.from(sog);
  for (let i = 2; i < src.length - 2; i++) {
    if (t[i + 2] - t[i - 2] > 8000) continue;
    const m = [src[i - 2], src[i - 1], src[i + 1], src[i + 2]].filter(isFinite).sort((a, b) => a - b); if (m.length < 4) continue;
    const md = (m[1] + m[2]) / 2; if (src[i] > md + 10) sog[i] = md;
  }
}
// Lücken in Krängung/Trimm: letzter gültiger Wert; gibt es gar keine Werte: 0
function fillGaps(a) {
  let last = a.find((v) => isFinite(v)) ?? 0;
  for (let i = 0; i < a.length; i++) if (isFinite(a[i])) last = a[i]; else a[i] = last;
}

function finish(rec, wind, stw, events, meta, warn) {
  const n = rec.t.length;
  if (n < 10) throw new Error('Keine GPS-Daten gefunden');
  // nach Zeit sortieren & Duplikate entfernen
  const idx = [...Array(n).keys()].sort((a, b) => rec.t[a] - rec.t[b]);
  const keep = idx.filter((k, j) => j === 0 || rec.t[k] > rec.t[idx[j - 1]]);
  const ok = validPoints(keep.map((k) => rec.t[k]), keep.map((k) => rec.lat[k]), keep.map((k) => rec.lon[k])).map((j) => keep[j]);
  if (ok.length < 10) throw new Error('Keine brauchbaren GPS-Daten gefunden');
  const out = {};
  for (const key of Object.keys(rec)) out[key] = Float64Array.from(ok, (k) => rec[key][k]);
  // fehlende SOG/COG aus Positionen ergänzen
  fillFromPositions(out);
  despike(out.t, out.sog); fillGaps(out.heel); fillGaps(out.trim);
  return {
    ...out, wind: wind && { t: Float64Array.from(wind.t), awa: Float64Array.from(wind.awa), aws: Float64Array.from(wind.aws) },
    stw: stw && { t: Float64Array.from(stw.t), v: Float64Array.from(stw.v) },
    events, meta: { ...meta, warning: warn, points: ok.length, dropped: n - ok.length },
  };
}

function fillFromPositions(o) {
  const n = o.t.length;
  for (let i = 0; i < n; i++) {
    if (isFinite(o.sog[i]) && isFinite(o.cog[i]) && isFinite(o.hdg[i])) continue;
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dy = (o.lat[b] - o.lat[a]) * 111320;
    const dx = (o.lon[b] - o.lon[a]) * 111320 * Math.cos(o.lat[i] * Math.PI / 180);
    const dt = (o.t[b] - o.t[a]) / 1000 || 1;
    const cog = ((Math.atan2(dx, dy) * RAD) + 360) % 360;
    if (!isFinite(o.sog[i])) o.sog[i] = Math.hypot(dx, dy) / dt * MS_TO_KN;
    if (!isFinite(o.cog[i])) o.cog[i] = cog;
    if (!isFinite(o.hdg[i])) o.hdg[i] = o.cog[i];
  }
}

export function parseFile(name, data) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.vkx')) return parseVKX(data instanceof ArrayBuffer ? data : data.buffer);
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
  return parseCSV(text);
}
