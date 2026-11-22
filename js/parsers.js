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
  const head = lines[0].split(/[,;]/).map((h) => h.trim().toLowerCase());
  const col = (...names) => { for (const nm of names) { const k = head.indexOf(nm); if (k >= 0) return k; } return -1; };
  const c = {
    t: col('timestamp', 'time', 'utc'), lat: col('latitude', 'lat'), lon: col('longitude', 'lon', 'lng'),
    sog: col('sog_kts', 'sog', 'speed'), cog: col('cog'), hdg: col('hdg_true', 'heading', 'hdg'),
    heel: col('heel', 'roll'), trim: col('trim', 'pitch'),
    awa: col('awa', 'wind_angle', 'apparent_wind_angle'), aws: col('aws_kts', 'aws', 'wind_speed'),
  };
  if (c.t < 0 || c.lat < 0 || c.lon < 0) throw new Error('CSV-Spalten timestamp/latitude/longitude fehlen');
  const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const rec = { t: [], lat: [], lon: [], sog: [], cog: [], hdg: [], heel: [], trim: [] };
  const wind = { t: [], awa: [], aws: [] };
  for (let k = 1; k < lines.length; k++) {
    const f = lines[k].split(sep);
    const t = parseTime(f[c.t]);
    const lat = +f[c.lat], lon = +f[c.lon];
    if (!isFinite(t) || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) continue;
    rec.t.push(t); rec.lat.push(lat); rec.lon.push(lon);
    rec.sog.push(c.sog >= 0 ? +f[c.sog] : NaN);
    rec.cog.push(c.cog >= 0 ? +f[c.cog] : NaN);
    rec.hdg.push(c.hdg >= 0 ? +f[c.hdg] : NaN);
    rec.heel.push(c.heel >= 0 ? +f[c.heel] : 0);
    rec.trim.push(c.trim >= 0 ? +f[c.trim] : 0);
    if (c.awa >= 0 && c.aws >= 0 && f[c.awa] !== '' && isFinite(+f[c.awa])) {
      wind.t.push(t); wind.awa.push(+f[c.awa]); wind.aws.push(+f[c.aws]);
    }
  }
  return finish(rec, wind.t.length ? wind : null, null, [], { format: 'csv' }, null);
}

// ISO-Zeit mit "+0100" (ohne Doppelpunkt) parst Safari nicht – normalisieren.
function parseTime(s) {
  if (!s) return NaN;
  s = s.trim().replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
  const v = Date.parse(s);
  return isFinite(v) ? v : (isFinite(+s) ? +s : NaN);
}

function finish(rec, wind, stw, events, meta, warn) {
  const n = rec.t.length;
  if (n < 10) throw new Error('Keine GPS-Daten gefunden');
  // nach Zeit sortieren & Duplikate entfernen
  const idx = [...Array(n).keys()].sort((a, b) => rec.t[a] - rec.t[b]);
  const keep = idx.filter((k, j) => j === 0 || rec.t[k] > rec.t[idx[j - 1]]);
  const out = {};
  for (const key of Object.keys(rec)) out[key] = Float64Array.from(keep, (k) => rec[key][k]);
  // fehlende SOG/COG aus Positionen ergänzen
  fillFromPositions(out);
  return {
    ...out, wind: wind && { t: Float64Array.from(wind.t), awa: Float64Array.from(wind.awa), aws: Float64Array.from(wind.aws) },
    stw: stw && { t: Float64Array.from(stw.t), v: Float64Array.from(stw.v) },
    events, meta: { ...meta, warning: warn, points: keep.length },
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
