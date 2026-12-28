// Erzeugt künstliche Testdaten nach test/data/synth/ (wird nicht eingecheckt – eigene Messdaten gehören nicht ins Repository).
// node test/gen-data.mjs [--force]
//   alpha.csv, bravo.csv   zwei Boote gleichzeitig, 30 min ab 2026-06-06 10:00 UTC, Wind aus 270°, Kreuz + Vorwind
//   compass.csv            wie alpha, aber Kompass zeigt Unsinn (Prüfung „Kompass unplausibel“)
//   gaps.csv               wie alpha, mit zwei GPS-Lücken
//   alpha_watch.fit        Garmin-Uhr + Brustgurt auf alpha (Puls, GPS, Kalorien, Body Battery)
//   crew_watch.fit         zweite Uhr, GPS weit weg von alpha (wird beim Import eigenes Boot – zum Zusammenführen)
//   vid_alpha.mp4 / vid_bravo.mp4  Testvideos mit Aufnahmezeit (nur wenn ffmpeg installiert ist)
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseFile } from '../js/parsers.js';
import { makeFit } from './make-fit.mjs';

export const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'synth');
export const T0 = Date.UTC(2026, 5, 6, 10, 0, 0);
export const FILES = { alpha: 'alpha.csv', bravo: 'bravo.csv', compass: 'compass.csv', gaps: 'gaps.csv', watch: 'alpha_watch.fit', watch2: 'crew_watch.fit', vidAlpha: 'vid_alpha.mp4', vidBravo: 'vid_bravo.mp4' };
export const file = (k) => path.join(DIR, FILES[k]);

// reproduzierbarer Zufall
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const D2R = Math.PI / 180;

// Ein Boot: Kreuz bis 1150 s mit Wenden alle ~tackPeriod s, dann Abfallen und Vorwind mit Halsen
export function boat({ seed, dlat = 0, speedf = 1, tackPeriod = 75, badCompass = false, gaps = [] }) {
  const r = rng(seed), W = 270;
  let lat = 54.8 + dlat, lon = 9.6, side = 1, nextTack = 40 + seed * 7, tackT = -999, phase = 'up', hdg = (W + side * 42) % 360, gybNext = null, bearT = 0;
  const dt = 0.5, rows = [];
  for (let T = 0; T < 1800; T += dt) {
    if (phase === 'up' && T > 1150) { phase = 'bear'; bearT = T; }
    if (phase === 'up' && T >= nextTack) { side = -side; tackT = T; nextTack = T + tackPeriod + (r() * 30 - 15); }
    if (phase === 'bear' && T - bearT > 20) { phase = 'down'; gybNext = T + 70; side = 1; }
    if (phase === 'down' && T >= gybNext) { side = -side; tackT = T; gybNext = T + 90 + (r() * 20 - 10); }
    const target = phase === 'up' ? W + side * 42 : phase === 'bear' ? W + 210 : W + 180 + side * 30;
    const d = ((target - hdg + 540) % 360) - 180, rate = Math.abs(T - tackT) < 8 ? 12 : 6;
    hdg = (hdg + Math.max(-rate * dt, Math.min(rate * dt, d)) + 360) % 360;
    const since = T - tackT, base = (phase === 'up' ? 5.2 : 6.8) * speedf;
    let v = since >= 0 && since < 25 ? base * (1 - 0.45 * Math.exp(-(((since - 5) / 4) ** 2))) : base;
    v += gauss(r) * 0.08;
    const twa = ((hdg - W + 540) % 360) - 180;
    let heel = (phase === 'up' ? 14 : 4) * (twa > 0 ? 1 : -1) + gauss(r);
    if (since >= 0 && since < 6) heel *= (since - 3) / 3;
    const cog = hdg + gauss(r) * 1.5;
    lat += v * 0.514444 * dt * Math.cos(cog * D2R) / 111320;
    lon += v * 0.514444 * dt * Math.sin(cog * D2R) / (111320 * Math.cos(lat * D2R));
    if (gaps.some(([a, b]) => T >= a && T < b)) continue;
    const h = badCompass ? (r() * 360) : hdg;
    rows.push(`${new Date(T0 + T * 1000).toISOString()},${lat.toFixed(7)},${lon.toFixed(7)},${v.toFixed(2)},${((cog % 360) + 360) % 360},${h.toFixed(1)},${heel.toFixed(1)},-2.0`);
  }
  return 'timestamp,latitude,longitude,sog_kts,cog,hdg_true,heel,trim\n' + rows.join('\n') + '\n';
}

export const hasFfmpeg = () => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } };

function video(dst, startUtc, src) {
  const ct = new Date(startUtc).toISOString().replace(/\.\d+Z$/, 'Z');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `${src}=duration=540:size=320x180:rate=10`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-metadata', `creation_time=${ct}`, dst]);
}

export function generate({ force = false, videos = true } = {}) {
  mkdirSync(DIR, { recursive: true });
  const put = (k, make) => { const f = file(k); if (force || !existsSync(f)) writeFileSync(f, make()); };
  put('alpha', () => boat({ seed: 1 }));
  put('bravo', () => boat({ seed: 2, dlat: 0.0008, speedf: 0.97, tackPeriod: 95 }));
  put('compass', () => boat({ seed: 1, badCompass: true }));
  put('gaps', () => boat({ seed: 1, gaps: [[300, 320], [900, 930]] }));
  put('watch', () => makeFit(parseFile('alpha.csv', boat({ seed: 1 })), { gps: true, summary: true }).buf);
  put('watch2', () => makeFit(parseFile('crew.csv', boat({ seed: 3, dlat: 0.004 })), { gps: true, summary: true, hrbase: 118 }).buf);
  const vids = videos && hasFfmpeg();
  if (vids) {
    if (force || !existsSync(file('vidAlpha'))) video(file('vidAlpha'), T0 + 60000, 'testsrc');
    if (force || !existsSync(file('vidBravo'))) video(file('vidBravo'), T0 + 90000, 'testsrc2');
  }
  return { videos: vids && existsSync(file('vidAlpha')) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = generate({ force: process.argv.includes('--force') });
  console.log(`Testdaten in ${DIR}${r.videos ? ' (mit Videos)' : ' (ohne Videos – ffmpeg fehlt)'}`);
}
