// Kraftprogramme: Übungen mit Sätzen, Wiederholungen und Gewicht, dazu was beim letzten Mal geschafft wurde. Ohne DOM – läuft auch in Node (Tests).
// Programm = { id, name, ex: [{ name, sets, n, unit, kg }] } in kv „gymP“. Einheit.gym = { pid, name, at, ex: [{ name, unit, pk, sets: [{ n, kg, ok }] }] }
export const GUNITS = { x: 'Wdh.', s: 'Sek.' };
export const LIM = { ex: 15, sets: 10, n: 600, kg: 400 };
export const EXAMPLE = { name: 'Beine und Rumpf', ex: [{ name: 'Kniebeugen', sets: 3, n: 10, unit: 'x', kg: null }, { name: 'Liegestütze', sets: 3, n: 8, unit: 'x', kg: null }, { name: 'Rudern', sets: 3, n: 10, unit: 'x', kg: null }, { name: 'Unterarmstütz', sets: 3, n: 40, unit: 's', kg: null }] };
const key = (e) => `${e.name.trim().toLowerCase()}|${e.unit}`, num = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 2 });
// Das letzte Training mit dieser Übung, egal in welchem Programm. Es zählen nur abgehakte Sätze.
export function lastOf(workouts, ex, not = null) {
  const l = workouts.filter((w) => w.id !== not && w.gym).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  for (const w of l) for (const e of w.gym.ex) if (key(e) === key(ex)) { const sets = e.sets.filter((s) => s.ok); if (sets.length) return { date: w.date, sets, pk: e.pk ?? null }; }
  return null;
}
// Vorgabe: Wiederholungen aus dem Programm, Gewicht vom letzten Mal. Wurde das Gewicht im Programm seitdem geändert, gilt das Programm.
export const start = (p, workouts, id = null) => ({ pid: p.id, name: p.name, ex: p.ex.map((e) => { const kg = e.kg ?? null, l = lastOf(workouts, e, id), keep = l && l.pk === kg; return { name: e.name, unit: e.unit, pk: kg, sets: Array.from({ length: e.sets }, (_, i) => ({ n: e.n, kg: keep ? (l.sets[i] || l.sets.at(-1)).kg ?? null : kg, ok: false })) }; }) });
export const doneSets = (g) => g.ex.reduce((s, e) => s + e.sets.filter((x) => x.ok).length, 0);
export const allSets = (g) => g.ex.reduce((s, e) => s + e.sets.length, 0);
// „3 × 10 mit 20 kg“ oder, wenn die Sätze verschieden waren, „10 mit 20 kg, 8 mit 22,5 kg“
export function setsText(sets, unit) {
  const u = unit === 's' ? ' s' : '', one = (s) => `${s.n}${u}${s.kg ? ` mit ${num(s.kg)} kg` : ''}`, out = [];
  for (const s of sets) { const t = one(s), l = out.at(-1); if (l?.t === t) l.c++; else out.push({ t, c: 1 }); }
  return out.map((x) => (x.c > 1 ? `${x.c} × ${x.t}` : sets.length === 1 ? `1 × ${x.t}` : x.t)).join(', ');
}
export const planText = (e) => `${e.sets} × ${e.n}${e.unit === 's' ? ' s' : ''}${e.kg ? ` mit ${num(e.kg)} kg` : ''}`;
