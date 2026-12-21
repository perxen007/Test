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
    if (ad) { const t = Date.parse(ad[1] + (ad[2] === 'Z' ? 'Z' : ad[2].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2'))); if (Number.isFinite(t)) { meta.start = t; meta.source = 'Aufnahmezeit (mit Zeitzone)'; meta.tzKnown = ad[2] !== 'Z'; } }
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

// ---------- Uhrzeit der Kamera → Versatz (s) zur echten Zeit ----------
//  • Zeitzone im Video bekannt (iPhone): Zeit stimmt, nie verschieben
//  • GoPro speichert Ortszeit, als wäre es UTC: zuerst um die Zeitzone dieses Geräts korrigieren – auch wenn die
//    unkorrigierte Zeit zufällig ebenfalls in die Session fällt (mehrstündige Regattatage)
const tzFix = (meta) => new Date(meta.start).getTimezoneOffset() * 60;
const isLocalClock = (meta) => meta.make === 'GoPro' && meta.source !== 'Dateidatum (ungenau)';
const overlapOf = (meta, dur, sStart, sEnd) => (fix) => { const a = meta.start + fix * 1000; return Math.max(0, Math.min(a + Math.max(1, dur || 0) * 1000, sEnd) - Math.max(a, sStart)); };

// Vom Nutzer gewählte Session: Versatz suchen, mit dem das Video hineinfällt (notfalls beliebige ganze Stunden)
export function hourFix(meta, dur, sStart, sEnd) {
  if (meta.tzKnown || !meta.start) return 0;
  const ov = overlapOf(meta, dur, sStart, sEnd), tz = tzFix(meta);
  for (const fix of isLocalClock(meta) ? [tz, 0] : [0, tz]) if (ov(fix) > 0) return fix;
  let best = 0, bo = 0;
  for (let k = 1; k <= 14; k++) for (const h of [-k, k]) { const o = ov(h * 3600); if (o > bo) { bo = o; best = h * 3600; } }
  return best;
}
// Automatische Zuordnung („Alle Videos“): nur plausible Versätze, der erste mit Treffer gilt für alle Sessions.
// Lieber „keine passende Session“ melden, als ein Video vom Abend in die Fahrt vom Mittag zu schieben.
export function plausibleFixes(meta) {
  if (meta.tzKnown) return [0];
  if (isLocalClock(meta)) return [tzFix(meta)];
  return /^(Insta360|DJI)$/.test(meta.make || '') && meta.source !== 'Dateidatum (ungenau)' ? [...new Set([0, tzFix(meta)])] : [0];
}
export const videoOverlap = (meta, dur, fix, sStart, sEnd) => overlapOf(meta, dur, sStart, sEnd)(fix);
