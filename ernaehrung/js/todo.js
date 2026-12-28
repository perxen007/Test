// To-dos mit Frist: ein Tag, eine Uhrzeit oder „bis zum nächsten Training“. Ohne DOM – läuft auch in Node (Tests).
// { id, t: Text, at: angelegt (2026-01-05T17:30), by: { date, time } | { train: '' oder Sportart } | null, done: Zeitpunkt }
import { addDays, SPORTS } from './calc.js';

export const WHEN = [['now', 'Bis heute'], ['eve', 'Bis heute Abend, 20:00'], ['morn', 'Bis morgen früh, 8:00'], ['tom', 'Bis morgen'], ['train', 'Bis zum nächsten Training'], ['sail', 'Bis zum nächsten Segeln'], ['week', 'In den nächsten 7 Tagen'], ['pick', 'Tag selbst wählen'], ['none', 'Ohne Frist']];
export const byOf = (w, today, date, time) => ({ now: { date: today }, eve: { date: today, time: '20:00' }, morn: { date: addDays(today, 1), time: '08:00' }, tom: { date: addDays(today, 1) }, train: { train: '' }, sail: { train: 'sail' }, week: { date: addDays(today, 7) }, pick: { date, ...(time ? { time } : {}) } })[w] || null;
// Nächstes Training nach dem Anlegen. Verschiebt es sich, wandert die Frist mit. Gestrichenes und Boatwork zählen nicht.
export function nextTrain(at, workouts, sport) {
  const key = (w) => `${w.date}T${w.time || '23:59'}`; return workouts.filter((w) => w.sport !== 'boat' && (!sport || w.sport === sport) && (w.done || w.min > 0) && key(w) > at).sort((a, b) => (key(a) < key(b) ? -1 : 1))[0] || null;
}
// → { date, time, w } oder null, wenn es (noch) keine feste Zeit gibt
export function due(x, workouts) {
  if (!x.by) return null; if (x.by.train == null) return { date: x.by.date, time: x.by.time || null };
  const w = nextTrain(x.at, workouts, x.by.train); return w && { date: w.date, time: w.time || null, w };
}
export const GROUPS = { over: 'Überfällig', today: 'Heute', tom: 'Morgen', week: 'Nächste 7 Tage', later: 'Später', none: 'Ohne festen Tag' };
export function groupOf(d, now) { // now = 2026-01-05T17:30
  if (!d) return 'none'; const t = now.slice(0, 10); if (d.date < t || (d.date === t && d.time && d.time < now.slice(11))) return 'over';
  return d.date === t ? 'today' : d.date === addDays(t, 1) ? 'tom' : d.date <= addDays(t, 7) ? 'week' : 'later';
}
export function sorted(todos, workouts, now) {
  const l = todos.filter((x) => !x.done).map((x) => { const d = due(x, workouts); return { x, d, g: groupOf(d, now) }; }), key = ({ x, d }) => `${d ? d.date + (d.time || '24:00') : '9'}|${x.at}`;
  return l.sort((a, b) => (key(a) < key(b) ? -1 : 1));
}
export const trainName = (x) => (x.by.train ? `zum nächsten ${SPORTS[x.by.train]?.[0] || 'Training'}` : 'zum nächsten Training');
