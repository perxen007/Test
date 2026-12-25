// Neue Ansicht (abschaltbar): Erkenntnisse in Worten, Rennen-Auswahl, Manöver-Ampel.
// Reine Rechenfunktionen ohne DOM – die Anzeige baut app.js. Zum Entfernen: diese Datei und den
// Block „Neue Ansicht“ in app.js löschen.
import { helpers } from './analysis.js';
import { findStarts, startStats } from './start.js';
import { segmentsFromStarts } from './cut.js';

const med = (a) => helpers.median(a.filter(Number.isFinite));
const fin = Number.isFinite;
const n1 = (v, d = 1) => (fin(v) ? v.toFixed(d).replace('.', ',') : '–');
const lossTxt = (v) => (v < 0 ? `${n1(-v)} m Gewinn` : `${n1(v)} m Verlust`); // negativ = besser als normales Segeln

// Rennen aus den Startschüssen (inkl. 5 min Vorstart, bis 1 min nach Rennende)
export function raceWindows(track, manual = []) {
  const t = track.t; if (!t.length) return [];
  const st = findStarts(track, manual);
  const segs = segmentsFromStarts(st, t[0], t[t.length - 1]);
  // ein einziges Rennen über (fast) die ganze Session bringt keine Auswahl
  if (segs.length === 1 && segs[0].b - segs[0].a > 0.9 * (t[t.length - 1] - t[0])) return [];
  return segs.map((s, k) => ({ ...s, k, gun: st.find((x) => x.t >= s.a && x.t <= s.b)?.t ?? null }));
}

// Manöver-Ampel: grün bis Median, gelb bis doppelter Median, rot darüber (Median mind. 1 m)
export function ampelLimits(list) {
  const m = Math.max(1, med(list.map((x) => x.metersLost)) || 0);
  return { good: m, mid: 2 * m };
}
export function ampelClass(v, lim) { return !fin(v) ? '' : v <= lim.good ? 'good' : v <= lim.mid ? 'mid' : 'bad'; }
export function ampelCounts(list) {
  const lim = ampelLimits(list), c = { good: 0, mid: 0, bad: 0 };
  for (const m of list) { const k = ampelClass(m.metersLost, lim); if (k) c[k]++; }
  return { ...c, lim, median: med(list.map((x) => x.metersLost)) };
}

// Größter Hebel: worin unterscheiden sich die schwächsten Manöver am deutlichsten von den besten?
const LEVERS = [
  { k: 'vIn', unit: ' kn', d: 1, low: true, what: 'zu langsam ins Manöver gegangen', tip: 'mit vollem Speed reingehen, vorher nicht abfallen oder kneifen' },
  { k: 'dropPct', unit: ' %', d: 0, what: 'viel Speed im Manöver verloren', tip: 'runder steuern, Ruder nicht zu hart legen' },
  { k: 't90', unit: ' s', d: 1, what: 'lange gebraucht, bis wieder Speed da war', tip: 'nach dem Manöver erst Fahrt aufnehmen, dann hoch an den Wind' },
  { k: 'overshoot', unit: '°', d: 0, what: 'Krängung schießt nach dem Manöver über', tip: 'früher ausreiten, Boot flach halten' },
  { k: 'angle', unit: '°', d: 0, tackOnly: true, what: 'zu weit gedreht', tip: 'Kurs nach der Wende früher stoppen' },
];
export function biggestLever(list) {
  const ok = list.filter((m) => fin(m.metersLost)).sort((a, b) => a.metersLost - b.metersLost);
  if (ok.length < 6) return null;
  const n = Math.max(2, Math.floor(ok.length / 3)), best = ok.slice(0, n), worst = ok.slice(-n);
  let pick = null;
  for (const L of LEVERS) {
    if (L.tackOnly && ok.some((m) => m.type !== 'tack')) continue;
    const b = med(best.map((m) => m[L.k])), w = med(worst.map((m) => m[L.k])), all = med(ok.map((m) => m[L.k]));
    if (!fin(b) || !fin(w)) continue;
    const scale = Math.max(Math.abs(all), L.k === 'overshoot' || L.k === 'angle' ? 10 : 1);
    const score = (L.low ? b - w : w - b) / scale;
    if (score > 0.15 && (!pick || score > pick.score)) pick = { ...L, score, best: b, worst: w, n };
  }
  if (!pick) return null;
  return { title: `Schwächste Manöver: ${pick.what}`,
    text: `Bei deinen ${pick.n} schwächsten ${n1(pick.worst, pick.d)}${pick.unit}, bei den ${pick.n} besten ${n1(pick.best, pick.d)}${pick.unit}. Tipp: ${pick.tip}.` };
}

// Erkenntnisse für die Übersicht. A = angezeigter Abschnitt, F = ganzer Tag (nur wenn ein Rennen gewählt ist)
export function insights({ A, track, manual = [], F = null, raceName = '' }) {
  const out = [], S = A.summary, where = raceName ? ` in ${raceName}` : '';
  // Start
  const st = findStarts(track, manual);
  if (st.length) {
    const s = startStats(A, st[0].t);
    if (s && fin(s.pctTarget)) {
      const p = Math.round(s.pctTarget), good = p >= 90;
      out.push({ key: 'start', tone: good ? 'good' : 'warn', ico: 'start',
        title: good ? `Start: mit ${p} % vom Ziel-Speed über die Linie` : `Start: nur ${p} % vom Ziel-Speed beim Schuss`,
        text: `${n1(s.sog)} kn beim Schuss, Ziel ${n1(s.target)} kn.` + (fin(s.t90) ? ` Volle Fahrt (90 %) nach ${n1(s.t90, 0)} s.` : ' Volle Fahrt in den ersten 2 min nicht erreicht.')
          + (fin(s.gain60) ? ` ${n1(s.gain60, 0)} m Höhe in der ersten Minute.` : ''),
        links: [{ label: 'Start ansehen', go: 'start' }, { label: 'Im Video', video: st[0].t }] });
    }
  }
  // Wenden
  const tacks = A.maneuvers.filter((m) => m.type === 'tack' && !m.rounding && fin(m.metersLost));
  if (tacks.length) {
    const ml = med(tacks.map((m) => m.metersLost)), worst = [...tacks].sort((a, b) => b.metersLost - a.metersLost)[0];
    const day = F ? med(F.maneuvers.filter((m) => m.type === 'tack' && !m.rounding).map((m) => m.metersLost)) : NaN;
    const worse = fin(day) && ml > day * 1.3 + 0.5, better = fin(day) && ml < day * 0.8 - 0.5;
    const lever = biggestLever(tacks);
    out.push({ key: 'tacks', tone: worse ? 'warn' : better ? 'good' : 'info', ico: 'man',
      title: fin(day) ? `${tacks.length} Wenden${where}: Ø ${lossTxt(ml)} – Tagesschnitt ${lossTxt(day)}` : `${tacks.length} Wenden: Ø ${lossTxt(ml)}`,
      text: `Schwächste um ${new Date(worst.t).toTimeString().slice(0, 5)} mit ${lossTxt(worst.metersLost)}.` + (lever ? ` ${lever.title.replace('Schwächste Manöver: ', 'Bei den schwächsten: ')}.` : ''),
      links: [{ label: 'Schwächste Wende', go: 'maneuvers' }, { label: 'Abspielen', play: worst }] });
  }
  // Am Wind
  if (fin(S.vmgUp)) {
    const stb = A.stats?.up_stb, bb = A.stats?.up_bb;
    const dayUp = F?.summary?.vmgUp;
    let txt = '';
    if (stb?.n > 60 && bb?.n > 60 && fin(stb.vmg) && fin(bb.vmg) && Math.abs(stb.vmg - bb.vmg) >= 0.15) {
      const fast = stb.vmg > bb.vmg ? 'Steuerbord' : 'Backbord', slow = fast === 'Steuerbord' ? 'Backbord' : 'Steuerbord';
      txt = `${fast}-Bug ${n1(Math.abs(stb.vmg - bb.vmg), 2)} kn VMG besser als ${slow} – ${slow} gezielt trainieren (Trimm, Höhe).`;
    } else txt = 'Beide Bugs etwa gleich schnell.';
    const tone = fin(dayUp) ? (S.vmgUp >= dayUp * 1.03 ? 'good' : S.vmgUp <= dayUp * 0.97 ? 'warn' : 'info') : 'info';
    out.push({ key: 'up', tone, ico: 'polar',
      title: `Am Wind${where}: VMG ${n1(S.vmgUp, 2)} kn` + (fin(dayUp) ? ` (Tag ${n1(dayUp, 2)} kn)` : ''),
      text: txt, links: [{ label: 'Polar ansehen', go: 'polar' }] });
  }
  // Puls / Energie
  const b = A.bio?.[0];
  if (b && fin(b.avg)) {
    out.push({ key: 'hr', tone: 'info', ico: 'fit',
      title: `Puls Ø ${n1(b.avg, 0)} bpm${fin(b.max) ? `, Spitze ${n1(b.max, 0)}` : ''}${A.bio.length > 1 ? ` (${b.label})` : ''}`,
      text: (b.kcal ? `${Math.round(b.kcal)} kcal` + (b.sweatMl ? `, ca. ${n1(b.sweatMl / 1000, 2)} l Schweiß` : '') + '. ' : '') + 'Belastung je Kurs und Manöver im Puls-Reiter.',
      links: [{ label: 'Belastung ansehen', go: 'fitness' }] });
  }
  return out;
}
