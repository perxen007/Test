// Trainingsplan: Makrozyklus (bis zum Hauptwettkampf) → Mesozyklen (Blöcke) → Mikrozyklen (Wochen) → Einheiten.
// Ohne DOM – läuft auch in Node (Tests). Ein Vorschlag nach üblicher Periodisierung (Belastungswochen, dann eine leichte Woche), kein Ersatz für Trainer.
import { addDays, monday, daysBetween, fromIso, weekStats } from './calc.js';

export const EVENTS = { race: ['Wettkampf', '🏁'], camp: ['Trainingslager', '⛺'], off: ['Frei / Ferien', '🌴'], sick: ['Krank', '🤒'], base: ['Stützpunkttraining', '⚓'], ath: ['Athletik', '🏋️'], travel: ['Reisetag', '🚐'], hol: ['Schulferien', '🎒'] }; // Schulferien sind nur Info, dann ist oft Training
export const typeOf = (e) => (EVENTS[e.type] ? e.type : 'race');
export const endOf = (e) => addDays(e.date, Math.max(1, e.days || 1) - 1);
export const covers = (e, d) => e.date <= d && endOf(e) >= d;
export const FOCUS = {
  base: 'Ausdauer, Kraft und saubere Technik. Viel ruhig, wenig hart.',
  build: 'Mehr Umfang und Kraft, Manöver unter Belastung.',
  spec: 'Training wie im Rennen: Starts, Taktik und Wettfahrten.',
  peak: 'Kürzer, aber schnell und genau. Abläufe für den Wettkampf festigen.',
  taper: 'Weniger Umfang, Tempo halten, ausgeruht an den Start.',
};
const spread = (n, k) => Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));

// Von der Person eingestellte Belastung in Prozent je Woche (100 = wie berechnet). ease = { weeks: { Montag: % }, from, rest } (rest gilt ab „from“ für alle Wochen ohne eigenen Wert)
// Unter 100: kürzer und lockerer, bis 70 auch weniger Tage und nichts Hartes. Über 100: nur mehr Umfang, nie härter; Erholungs- und Wettkampfwochen bleiben, wie sie sind.
export const EASE = { min: 50, max: 120, step: 5 };
export const easeOf = (plan, mon) => plan.ease?.weeks?.[mon] ?? (plan.ease?.from && mon >= plan.ease.from ? plan.ease.rest || 100 : 100);
export function setEase(plan, mon, pct, all) {
  const e = plan.ease || {}, weeks = Object.fromEntries(Object.entries(e.weeks || {}).filter(([m]) => !all || m < mon));
  if (!all) return { ...plan, ease: { ...e, weeks: { ...weeks, [mon]: pct } } };
  for (let m = e.from; m && m < mon; m = addDays(m, 7)) weeks[m] ??= e.rest || 100; // frühere Wochen behalten ihren Wert
  return { ...plan, ease: { weeks, from: mon, rest: pct } };
}

// Wochen des Makrozyklus. Kinder unter 15 bekommen kürzere Blöcke (2 Belastungswochen + 1 leichte).
export function weeksOf(plan, events = [], age = 18) {
  const start = monday(plan.start), N = Math.round(daysBetween(start, monday(plan.target)) / 7) + 1; if (N < 4 || N > 60) return [];
  const taper = N >= 8 ? 2 : 1, peak = N >= 14 ? 2 : N >= 10 ? 1 : 0, rest = N - taper - peak, size = age < 15 ? 3 : 4, k = Math.max(1, Math.round(rest / size));
  const nBase = Math.round(k * 0.4), nSpec = k < 3 ? 0 : Math.max(1, Math.round(k * 0.25)), out = [];
  const add = (phase, n, light) => { const meso = (out.at(-1)?.meso ?? 0) + 1; for (let i = 0; i < n; i++) out.push({ no: out.length + 1, of: N, mon: addDays(start, 7 * out.length), phase, meso, pos: i + 1, len: n, light: light && n > 1 && i === n - 1 }); };
  spread(rest, k).forEach((n, i) => add(i < nBase ? 'base' : i >= k - nSpec ? 'spec' : 'build', n, true));
  if (peak) add('peak', peak, false); add('taper', taper, false);
  for (const w of out) { w.ease = easeOf(plan, w.mon); w.events = events.filter((e) => e.date <= addDays(w.mon, 6) && endOf(e) >= w.mon); const n = [0, 1, 2, 3, 4, 5, 6].filter((i) => events.some((e) => typeOf(e) === 'camp' && covers(e, addDays(w.mon, i)))).length; w.camp = n >= 3; }
  // Trainingslager in der leichten Woche: die Erholung rückt eine Woche weiter
  out.forEach((w, i) => { if (w.camp && w.light) { w.light = false; const nx = out[i + 1]; if (nx && !nx.camp && !['peak', 'taper'].includes(nx.phase)) nx.light = true; } });
  // Umfang in Minuten: Start beim jetzigen Umfang, je Belastungswoche 7 % mehr, höchstens die freie Zeit
  const cap = plan.days.reduce((s, d) => s + (d.min || 0), 0); let level = Math.min(cap, (plan.hours || 4) * 60);
  for (const w of out) {
    const f = plan.adjust && w.mon >= plan.adjust.from ? plan.adjust.f : 1;
    w.vol = Math.round(Math.min(cap, level) * f * (w.light ? 0.6 : w.phase === 'peak' ? 0.8 : w.phase === 'taper' ? (w.pos === w.len ? 0.5 : 0.65) : 1));
    if (!w.light && !['peak', 'taper'].includes(w.phase)) level = Math.min(cap, level * 1.07);
  }
  // Schwerer gestellt: höchstens 15 % über der stärksten der drei Wochen davor, damit es nicht sprunghaft steigt
  const eff = (w) => w.vol * Math.min(100, w.ease) / 100; let last = [Math.min(cap, (plan.hours || 4) * 60)];
  for (const w of out) { if (w.ease > 100 && !w.light && !['peak', 'taper'].includes(w.phase)) w.vol = Math.round(Math.max(w.vol, Math.min(w.vol * w.ease / 100, cap, Math.max(...last) * 1.15))); last = [...last, eff(w)].slice(-3); }
  return out;
}
export const mesosOf = (weeks) => Object.values(weeks.reduce((o, w) => { const m = (o[w.meso] ??= { phase: w.phase, from: w.mon }); m.to = addDays(w.mon, 6); return o; }, {}));

// Bausteine: [Titel, Anstrengung 1–10, Ziel, Hauptteil (wechselt von Woche zu Woche)]
const SAIL = {
  tech: ['Segeln: Technik', 4, 'Boot sauber und gleichmäßig führen', ['Je 10 min ein Thema: Krängung, Trimm, Steuern, Körpereinsatz', 'Lange Schläge am Wind, alle 5 min eine Sache verbessern', 'Ohne Pinnenbewegung steuern: nur Gewicht und Segel, dann normal']],
  man: ['Segeln: Manöver', 6, 'Wenden, Halsen und Tonnen sicher und schnell', ['4 × 8 min Wenden alle 30–40 s, dazwischen 4 min locker', 'Dreieck mit engen Tonnenrundungen, 6–8 Runden, danach besprechen', '4 × 6 min Halsen auf Zuruf, danach 20 min Tonnen']],
  start: ['Segeln: Starts', 6, 'Zeit und Platz an der Linie im Griff', ['10–12 Startfolgen mit 3 min, jeweils 2 min weitersegeln', 'Boot an einer Tonne halten und auf Signal beschleunigen, 15 ×', '8 Starts mit Vorgabe: Luv, Mitte oder Lee']],
  race: ['Segeln: Wettfahrten', 7, 'Taktik und Tempo unter Druck', ['4–5 kurze Wettfahrten à 15 min, nach jeder 3 min besprechen', '3 längere Wettfahrten à 25 min mit Plan für die erste Kreuz', 'Verfolgungsrennen und Match-Race im Wechsel']],
  speed: ['Segeln: Geschwindigkeit', 6, 'Schnell am Wind und vor dem Wind', ['Zu zweit nebeneinander 6 × 6 min, nach jedem Lauf eine Einstellung ändern', '5 × 4 min voll ausreiten, 4 min locker', 'Vorwind: 6 × 5 min Wellen und Druck suchen']],
  easy: ['Segeln: kurz und frisch', 5, 'Gefühl behalten, nicht müde werden', ['4 Starts, 1 kurze Wettfahrt, dann heim', '20 min Speed, 4 saubere Manöver je Seite', 'Einfahren wie am Wettkampftag, 3 Starts']],
};
const MAIN = { // andere Sportarten
  tech: ['Technik', 4, 'Bewegung sauber und locker', ['Technikübungen in kleinen Blöcken, dazwischen locker', 'Ruhig trainieren und alle 5 min auf einen Punkt achten', 'Koordination, danach lockerer Dauerteil']],
  man: ['Fahrtspiel', 6, 'Tempowechsel vertragen', ['8 × 1 min zügig, 2 min locker', '5 × 2 min zügig, 2 min locker', '10 × 30 s schnell, 90 s locker']],
  start: ['Schnelligkeit', 6, 'Schnell starten und beschleunigen', ['10 × 10 s schnell mit voller Pause', '8 × 15 s schnell, 2 min Pause', '3 × 5 kurze Antritte']],
  race: ['Wettkampftempo', 7, 'Tempo des Wettkampfs treffen', ['3 × 8 min im Wettkampftempo, 4 min locker', '5 × 4 min im Wettkampftempo, 3 min locker', 'Testlauf über die halbe Wettkampfdauer']],
  speed: ['Lange Einheit', 5, 'Ausdauer für den Wettkampf', ['Gleichmäßig durchgehend, reden ist noch möglich', 'Lang, die letzten 10 min zügiger', 'Lang und ruhig, Verpflegung üben']],
  easy: ['Kurz und frisch', 5, 'Gefühl behalten, nicht müde werden', ['4 × 1 min zügig, 3 min locker', '6 kurze Antritte, sonst locker', 'Aufwärmen wie am Wettkampftag, 3 × 1 min Tempo']],
};
const DRY = {
  gym: ['gym', 'Kraft: Beine und Rumpf', 6, 'Stabil und kräftig, saubere Technik vor Gewicht', ['3 × 10 Kniebeugen, 3 × 8 Liegestütze, 3 × 10 Rudern, 3 × 40 s Unterarmstütz', '3 × 8 Ausfallschritte je Seite, 3 × 8 Klimmzüge mit Hilfe, 3 × 12 Hüftheben, 3 × 30 s Seitstütz', 'Kreis mit 6 Übungen, 40 s Arbeit, 20 s Pause, 3–4 Runden']],
  end: ['run', 'Ausdauer: ruhig', 4, 'Grundlage, Reden ist noch möglich', ['Durchgehend locker laufen', 'Locker laufen, darin 5 Steigerungen à 20 s', 'Ruhig, gern im Gelände. Rad geht auch.']],
  int: ['bike', 'Ausdauer: Intervalle', 7, 'Herz und Kreislauf für harte Wettfahrten', ['5 × 3 min zügig, 3 min locker', '8 × 1 min hart, 2 min locker', '4 × 4 min zügig, 3 min locker']],
  mob: ['mob', 'Beweglichkeit und Rumpf', 3, 'Erholen und beweglich bleiben', ['Hüfte, Rücken und Schultern je 2 × 45 s, dazu 3 × 30 s Rumpf', 'Ruhiger Ablauf für den ganzen Körper', 'Faszienrolle, danach dehnen']],
};
const WANT = { // Reihenfolge der Haupt- und Landeinheiten, Anteil Land
  base: [['tech', 'man', 'tech', 'speed'], ['gym', 'end', 'gym', 'end', 'mob'], 0.45], build: [['man', 'speed', 'race', 'tech'], ['gym', 'int', 'gym', 'end'], 0.35], spec: [['race', 'start', 'man', 'speed'], ['gym', 'int', 'mob'], 0.25],
  peak: [['race', 'start', 'speed'], ['gym', 'mob'], 0.25], taper: [['easy', 'start', 'tech'], ['mob', 'end'], 0.25],
};
const r5 = (x) => Math.round(x / 5) * 5;
function unit(key, min, { sport, wk, title, open, ease = 100, fixed }) {
  if (ease <= 70 && key === 'int') key = 'end'; // statt harter Intervalle ruhig
  const softer = ease < 100 && !fixed && key !== 'mob' && key !== 'end', d = DRY[key], m = d ? null : (sport === 'sail' ? SAIL : MAIN)[key], [name, rpe0, goal, mains] = d ? d.slice(1) : m, rpe = softer && rpe0 > 5 ? Math.max(5, rpe0 - (ease <= 70 ? 2 : 1)) : rpe0; min = Math.max(20, r5(min));
  if (open && !d && sport === 'sail') return { sport, title: 'Segeln', min, rpe: key === 'easy' ? 4 : 5, note: 'Inhalt kommt vom Trainer oder der Trainerin.' };
  const warm = Math.max(5, Math.min(15, r5(min * 0.15))), cool = Math.max(5, Math.min(10, r5(min * 0.1)));
  return { sport: d ? d[0] : sport, title: title || name, min, rpe, note: `Ziel: ${goal}\nAufwärmen ${warm} min: ${d || sport !== 'sail' ? 'locker beginnen, Gelenke bewegen' : 'locker einfahren, 4 Wenden und 4 Halsen'}\nHauptteil ${min - warm - cool} min: ${mains[wk % mains.length]}${softer ? '\nLeichtere Fassung: weniger Wiederholungen, längere Pausen, nicht bis an die Grenze.' : ''}\nAusklang ${cool} min: locker, dann kurz notieren, was gut war` };
}

// Einheiten ab „from“. taken: Tage, an denen schon etwas von Hand steht; plan.skip: bewusst gestrichene Tage
export function build(plan, { events = [], workouts = [], age = 18, sport = 'sail', from = plan.start } = {}) {
  const weeks = weeksOf(plan, events, age), out = [], taken = new Set(workouts.filter((w) => !w.auto || w.done).map((w) => w.date)), on = (t, d) => events.find((e) => typeOf(e) === t && covers(e, d));
  const after = (t, d, n) => events.some((e) => typeOf(e) === t && endOf(e) < d && daysBetween(endOf(e), d) <= n);
  const put = (d, ...u) => { if (d < from || taken.has(d) || plan.skip?.[d]) return; u.forEach((x, i) => out.push({ id: `p:${d}:${i}`, date: d, time: x.time, auto: true, ...x })); };
  for (const w of weeks) {
    const ctx = { sport, wk: w.no, open: plan.open, ease: w.ease }, ef = Math.min(1, w.ease / 100), normal = [], end = addDays(w.mon, 6);
    // Eigene und erledigte Einheiten zählen zum Wochenumfang
    const own = workouts.filter((x) => taken.has(x.date) && (!x.auto || x.done) && x.date >= w.mon && x.date <= end), ownMin = own.reduce((s, x) => s + (x.done?.min ?? x.min ?? 0), 0), fixed = [0, 1, 2, 3, 4, 5, 6].filter((i) => on('base', addDays(w.mon, i))).length; let extra = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(w.mon, i), slot = plan.days[i], race = on('race', d), time = slot?.time || (i > 4 ? '10:00' : '16:30');
      if (on('off', d) || on('sick', d)) continue;
      if (race) { put(d, { sport, title: `Wettkampf: ${race.name}`, min: 180, rpe: race.prio === 'C' ? 6 : 7, time: '11:00', note: `Ziel: ${race.prio === 'A' ? 'Hauptwettkampf. Alles wie geübt, nichts Neues ausprobieren.' : 'Trainingswettkampf. Eine Sache aus dem Training bewusst üben.'}\nWarm werden, Essen und Trinken einpacken, danach kurz auswerten.` }); continue; }
      if (d > plan.target || on('travel', d)) continue;
      const camp = on('camp', d);
      if (camp) {
        const n = daysBetween(camp.date, d), half = n % 4 === 3, k = ['tech', 'man', 'speed', 'half', 'start', 'race', 'man'][n % 7];
        if (on('race', addDays(d, 1))) put(d, { ...unit('mob', 30, { ...ctx, title: 'Vorbereitung auf morgen' }), time: '10:00' });
        else if (w.phase === 'taper') put(d, { ...unit(['easy', 'start', 'speed'][n % 3], (half ? 60 : 90) * ef, ctx), time: '10:00' }); // kurz vor dem Hauptwettkampf: nur einmal am Tag
        else if (half) put(d, { ...unit('easy', 90 * ef, ctx), time: '10:00' });
        else put(d, { ...unit(k === 'half' ? 'tech' : k, (age < 15 ? 120 : 150) * ef, ctx), time: '10:00' }, { ...unit(n % 2 ? 'gym' : 'mob', n % 2 ? 45 * ef : 30, ctx), time: '17:00' });
        continue;
      }
      const sick = events.filter((e) => typeOf(e) === 'sick' && endOf(e) < d).sort((a, b) => endOf(b).localeCompare(endOf(a)))[0], back = sick && daysBetween(endOf(sick), d) <= Math.min(7, Math.max(2, sick.days || 1));
      if (after('race', d, 1) || after('camp', d, 2)) continue; // Erholung
      if (events.some((e) => typeOf(e) === 'race' && e.date === addDays(d, 1))) { put(d, { ...unit('mob', 30, { ...ctx, title: 'Vorbereitung auf morgen' }), time }); continue; }
      if (on('base', d)) { put(d, { ...unit(['man', 'start', 'race', 'speed'][(w.no + i) % 4], slot?.min >= 90 ? slot.min : 120, { ...ctx, fixed: true }), time }); extra += slot?.min >= 90 ? slot.min : 120; continue; } // Stützpunkt: Termin steht fest
      if (!slot?.min || taken.has(d)) continue;
      if (back) { put(d, { ...unit('end', Math.min(30, slot.min / 2), { ...ctx, title: 'Wieder einsteigen: locker' }), rpe: 3, time }); continue; }
      normal.push({ d, i, min: slot.min, water: !on('ath', d) && (sport !== 'sail' || !!slot.water), time });
    }
    const vol = Math.max(0, w.vol - ownMin - extra);
    // Höchstens sechs Trainingstage, in leichten Wochen weniger
    const quiet = w.light || w.phase === 'taper' || w.ease <= 70; let days = normal; const n = (ownMin || extra) && vol < 30 ? 0 : Math.min(Math.max(0, 6 - fixed - new Set(own.map((x) => x.date)).size), quiet ? Math.max(2, Math.round(normal.length * 0.7)) : normal.length);
    while (days.length > n) { // kürzesten Tag streichen, zuerst solche direkt neben einem anderen
      const near = (x) => days.some((y) => Math.abs(y.i - x.i) === 1); const drop = [...days].sort((a, b) => a.min - b.min || near(b) - near(a) || a.i - b.i)[0]; days = days.filter((x) => x !== drop);
    }
    const [mains, dry, share] = WANT[w.phase], nMain = Math.min(days.length > 1 ? days.length - Math.max(days.length > 2 ? 1 : 0, Math.round(days.length * share)) : 1, days.filter((x) => x.water).length);
    const main = new Set([...days].filter((x) => x.water).sort((a, b) => b.min - a.min || b.i - a.i).slice(0, nMain)), f = Math.min(1, vol / Math.max(1, days.reduce((s, x) => s + x.min, 0)), w.phase === 'taper' ? 1.3 * w.vol / Math.max(1, plan.days.reduce((s, x) => s + (x.min || 0), 0)) : 1) * ef;
    let a = 0, b = 0;
    for (const x of [...main].concat(days.filter((y) => !main.has(y)))) {
      const key = main.has(x) ? mains[a++ % mains.length] : dry[b++ % dry.length], max = { gym: age < 15 ? 45 : 75, mob: 30, int: 60, end: 90 }[key] || 240, u = unit(key, Math.min(max, x.min, Math.max(20, x.min * f)), ctx);
      if (w.light) u.rpe = Math.min(u.rpe, 5); x.u = { ...u, time: x.time };
    }
    for (const x of days) if (x.d <= end) put(x.d, x.u);
  }
  return { weeks, mesos: mesosOf(weeks), workouts: out };
}
// Wurde in den letzten zwei vollen Wochen deutlich weniger geschafft als geplant, startet der Rest niedriger
export function adherence(plan, workouts, today) {
  const mon = monday(today), l = [2, 1].map((k) => addDays(mon, -7 * k)).filter((m) => m >= monday(plan.start)).map((m) => weekStats(workouts, m)); if (l.length < 2) return null;
  const p = l.reduce((s, w) => s + w.planMin, 0), d = l.reduce((s, w) => s + w.doneMin, 0); if (!p || !d) return null; // nichts abgehakt heißt nicht: nichts trainiert
  const q = d / p; return q < 0.8 ? { from: mon, f: Math.max(0.6, Math.round((q + 0.1) * 100) / 100) } : null;
}
