// Jahresplan aus Excel: Kalender mit einer Zeile Datumswerte je Monat, darunter farbige Balken, dazu eine Farblegende.
// Welche Farbe was bedeutet, steht in der Legende der Datei – nichts ist fest eingebaut. Ohne DOM.
import { readGrid } from './xlsx.js';
import { addDays, iso, daysBetween } from './calc.js';

const KINDS = [['camp', /trainingslager|lehrgang|camp/i], ['race', /regatt|wettkampf|wettkämpf|wettfahrt/i], ['ath', /athletik|kraft/i], ['base', /stützpunkt|vereinstraining/i], ['travel', /reise|anreise|transfer/i], ['hol', /ferien/i], ['off', /urlaub|trainingsfrei|pause/i]];
const toIso = (n) => iso(new Date(1899, 11, 30 + Math.floor(n), 12));
const isDate = (c) => c?.num > 36526 && c.num < 73050;

export async function readYearPlan(buffer) {
  for (const g of await readGrid(buffer)) { const r = parse(g.rows); if (r) return r; }
  throw new Error('In der Datei ist kein Kalender mit Datumszeilen zu erkennen');
}
export function parse(rows) {
  const nos = [...rows.keys()].sort((a, b) => a - b), heads = nos.filter((r) => { const l = [...rows.get(r)].filter(([, c]) => isDate(c)).sort((a, b) => a[0] - b[0]); return l.length >= 20 && l.every(([, c], i) => !i || c.num === l[i - 1][1].num + 1); });
  if (!heads.length) return null;
  const gap = Math.min(20, ...heads.slice(1).map((r, i) => r - heads[i])), h = heads.length > 1 ? gap : 4, inCal = (r) => heads.some((x) => r >= x && r < x + h), colors = new Map(), groups = [];
  for (const r of nos) if (!inCal(r)) for (const c of rows.get(r).values()) { if (c.m || !c.v || !c.fill || colors.has(c.fill)) continue; const k = KINDS.find(([, re]) => re.test(c.v))?.[0]; if (!k) continue; colors.set(c.fill, { kind: k, label: c.v }); if (k === 'hol') groups.push(c.v); }
  if (![...colors.values()].some((x) => x.kind !== 'hol')) return null;
  const ev = [];
  for (const [i, H] of heads.entries()) {
    const days = [...rows.get(H)].filter(([, c]) => isDate(c)).sort((a, b) => a[0] - b[0]), end = Math.min(H + h, heads[i + 1] ?? Infinity), open = new Map(); // Farbe → laufender Balken
    for (const [col, dc] of days) {
      const d = toIso(dc.num), seen = new Set(), free = [];
      for (let r = H; r < end; r++) {
        const c = rows.get(r)?.get(col); if (!c) continue; const own = r > H && c.v && !c.m ? c.v : ''; if (own && /lay ?day|ruhetag/i.test(own)) free.push(own);
        const k = colors.get(c.fill); if (!k || (r === H) !== (k.kind === 'hol')) continue;
        const cur = open.get(c.fill); // neuer Text in der ersten Zeile des Balkens beginnt einen neuen Termin
        if (!cur || cur.to < addDays(d, -1) || (own && !seen.has(c.fill) && cur.text.length)) { const e = { kind: k.kind, label: k.label, from: d, to: d, text: own ? [own] : [], fill: c.fill }; ev.push(e); open.set(c.fill, e); } else { cur.to = d; if (own) cur.text.push(own); }
        seen.add(c.fill);
      }
      for (const t of free) ev.push({ kind: 'off', label: 'Layday', from: d, to: d, text: [t], fill: '-' });
    }
  }
  // Balken über den Monatswechsel: ohne eigenen Text gehört der zweite Teil zum ersten
  const out = []; for (const e of ev.sort((a, b) => a.from.localeCompare(b.from))) { const p = e.text.length ? null : out.findLast((x) => x.fill === e.fill && x.to === addDays(e.from, -1)); if (p) p.to = e.to; else out.push(e); }
  // „nur HH“ bei einer anderen Gruppe als der eigenen → nicht vorausgewählt
  const code = (l) => l.replace(/schulferien|ferien|[^\p{L}\d ]/giu, '').trim();
  return { groups: groups.map((l) => ({ label: l, code: code(l) })), events: out.map((e) => { const all = e.text.join(' · '); return { kind: e.kind, label: e.label, date: e.from, days: daysBetween(e.from, e.to) + 1, name: e.text[0]?.slice(0, 80) || e.label, note: e.text.slice(1).join(' · ').slice(0, 300), unsure: /\bTBC\b|unklar|vakant|oder\b/i.test(all), only: groups.map(code).filter((g) => g && new RegExp(`\\bnur (\\d+ ?x )?${g}\\b`, 'i').test(all)) }; }) };
}
// Verschobene Termine erkennen: gleiche Art, gleicher Name, anderes Datum (höchstens ein halbes Jahr) → [[alte Kennung, neue Kennung]]
export function moved(gone, fresh) {
  const key = (e) => `${e.type}|${e.name.toLowerCase().replace(/\b(tbc|unklar|unsicher)\b/g, ' ').replace(/[^\p{L}\d]+/gu, ' ').trim()}`, used = new Set(), out = [];
  const pairs = gone.flatMap((g) => fresh.filter((f) => key(f) === key(g)).map((f) => [g, f, Math.abs(daysBetween(g.date, f.date))])).filter(([, , n]) => n <= 183).sort((a, b) => a[2] - b[2]);
  for (const [g, f] of pairs) if (!used.has(g.id) && !used.has(f.id)) { used.add(g.id); used.add(f.id); out.push([g.id, f.id]); }
  return out;
}
// Hauptwettkampf vorschlagen: der erste kommende mit Meisterschafts-Kürzel, sonst der letzte
export const guessMain = (races) => races.find((e) => /\b(EM|WM)\b/.test(e.name)) || races.find((e) => /\b(J?EM|J?WM|IDM|IDJM|DM)\b|meisterschaft/i.test(e.name)) || races.at(-1);
