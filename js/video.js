// Video-Metadaten (MP4/MOV von Handy, GoPro, Insta360-Export): Aufnahmebeginn und Dauer.
// Liest nur die Box-Köpfe und die 'moov'-Box, nicht das ganze (oft GB-große) Video.

const MAC_EPOCH = 2082844800; // Sekunden 1904-01-01 → 1970-01-01
const str = (dv, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(o + i)); return s; };

async function readBytes(file, a, b) { return new DataView(await file.slice(a, b).arrayBuffer()); }

// 'moov'-Box finden (kann am Anfang oder am Ende der Datei liegen)
async function findMoov(file) {
  let off = 0; const size = file.size;
  for (let guard = 0; guard < 200 && off + 8 <= size; guard++) {
    const h = await readBytes(file, off, Math.min(size, off + 16));
    let len = h.getUint32(0); const type = str(h, 4, 4);
    if (len === 1 && h.byteLength >= 16) len = Number(h.getBigUint64(8)); else if (len === 0) len = size - off;
    if (type === 'moov') return readBytes(file, off, Math.min(size, off + Math.min(len, 64 * 1024 * 1024)));
    if (len < 8) break;
    off += len;
  }
  return null;
}

// Kind-Box mit Typ innerhalb [a, b) suchen
function child(dv, a, b, type) {
  let o = a;
  while (o + 8 <= b) {
    let len = dv.getUint32(o); if (len === 1) len = Number(dv.getBigUint64(o + 8)); if (len < 8 || o + len > b + 8) break;
    if (str(dv, o + 4, 4) === type) return { o, len };
    o += len;
  }
  return null;
}

export async function videoMeta(file) {
  const meta = { start: null, duration: null, source: null, make: null, tzKnown: false };
  if (/\.(insv|lrv|360)$/i.test(file.name)) { meta.unsupported = 'Insta360-Rohdatei – bitte in der Insta360-App als MP4 exportieren'; return meta; }
  let moov = null;
  try { moov = await findMoov(file); } catch { moov = null; }
  if (moov) {
    const text = (() => { let s = ''; const n = Math.min(moov.byteLength, 4 * 1024 * 1024); for (let i = 0; i < n; i++) { const c = moov.getUint8(i); s += c >= 32 && c < 127 ? String.fromCharCode(c) : ' '; } return s; })();
    meta.make = /GoPro|GPMF|HERO\d/i.test(text) ? 'GoPro' : /Insta360/i.test(text) ? 'Insta360' : /com\.apple\.quicktime|Apple|iPhone|iPad/i.test(text) ? 'Apple' : /DJI/i.test(text) ? 'DJI' : null;
    // Apple: Aufnahmezeit mit Zeitzone, z. B. "2026-06-06T10:15:30+0200"
    const ad = text.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})([+-]\d{2}:?\d{2}|Z)/);
    if (ad) { const t = Date.parse(ad[1] + (ad[2] === 'Z' ? 'Z' : ad[2].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2'))); if (Number.isFinite(t)) { meta.start = t; meta.source = 'Aufnahmezeit (mit Zeitzone)'; meta.tzKnown = true; } }
    // mvhd: Erstellzeit + Dauer
    const mv = child(moov, 8, moov.byteLength, 'mvhd');
    if (mv) {
      const o = mv.o + 8, v = moov.getUint8(o);
      let created, scale, dur;
      if (v === 1) { created = Number(moov.getBigUint64(o + 4)); scale = moov.getUint32(o + 20); dur = Number(moov.getBigUint64(o + 24)); }
      else { created = moov.getUint32(o + 4); scale = moov.getUint32(o + 12); dur = moov.getUint32(o + 16); }
      if (scale) meta.duration = dur / scale;
      if (!meta.start && created > MAC_EPOCH + 86400 * 365 * 20) { meta.start = (created - MAC_EPOCH) * 1000; meta.source = meta.make === 'GoPro' ? 'Kamera-Uhr (oft Ortszeit)' : 'Video-Erstellzeit'; }
    }
  }
  if (!meta.start && file.lastModified) {
    meta.start = file.lastModified - (meta.duration || 0) * 1000; meta.source = 'Dateidatum (ungenau)';
  }
  return meta;
}

// Versatz in ganzen Stunden, damit das Video in die Session fällt (Kamera-Uhr in Ortszeit / falsche Zeitzone)
export function hourFix(vStart, vDur, sStart, sEnd) {
  const ov = (s) => Math.max(0, Math.min(vStart + s + vDur * 1000, sEnd) - Math.max(vStart + s, sStart));
  if (ov(0) > 0) return 0;
  // zuerst: Kamera hat Ortszeit als UTC gespeichert (typisch GoPro) → um die Zeitzone dieses Geräts verschieben
  const tz = new Date(vStart).getTimezoneOffset() * 60;
  if (tz && ov(tz * 1000) > 0) return tz;
  let best = 0, bo = 0;
  for (let k = 1; k <= 14; k++) for (const h of [-k, k]) { const o = ov(h * 3600000); if (o > bo) { bo = o; best = h; } }
  return best * 3600;
}
