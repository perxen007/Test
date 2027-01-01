// Lokale Datenbank (IndexedDB). Alles wird beim Start in den Speicher geladen (kleine Datenmengen) und bei Änderungen geschrieben.
import { mergeState, shot, stamp } from './merge.js';
const NAME = 'ernaehrung-training', VERSION = 1;
export const STORES = ['kv', 'meals', 'foods', 'recipes', 'workouts', 'events', 'phases', 'body', 'sweat', 'labs'];
const LOCAL_ONLY = ['secrets', 'bls', 'wx', 'sync', 'tomb']; // nicht ins Backup: Schlüssel, große Tabellen, Abgleich
const NOSYNC = ['secrets', 'bls', 'wx', 'sync', 'icuLast', 'icuTl', 'icuHr', 'cost'], OWN = ['theme', 'model']; // gilt nur für dieses Gerät; OWN = Felder in settings
let db;
export const S = Object.fromEntries(STORES.map((s) => [s, new Map()])); // Store → Map(id → Datensatz)
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => { db = r.result; db.onversionchange = () => { db.close(); db = null; }; db.onclose = () => { db = null; }; res(db); };
    r.onerror = () => rej(r.error);
  });
}
async function tx(stores, mode, fn) {
  for (let i = 0; ; i++) {
    try {
      const d = db || await open();
      return await new Promise((res, rej) => { const t = d.transaction(stores, mode); fn(t); t.oncomplete = () => res(); t.onabort = t.onerror = () => rej(t.error || new Error('Speichern abgebrochen')); });
    } catch (e) { if (i || e?.name !== 'InvalidStateError') throw e; db = null; } // Safari trennt die Verbindung im Hintergrund
  }
}
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME);
// Fingerabdrücke des gespeicherten Stands und eine Warteschlange: Schreiben und Abgleichen laufen nie gleichzeitig
const SH = Object.fromEntries(STORES.map((s) => [s, new Map()])), local = (s, id) => s === 'kv' && (NOSYNC.includes(id) || id.startsWith('st:')); // st: = Messkurven einer Aktivität
let queue = Promise.resolve(), heard = null;
const lock = (fn) => { const r = queue.then(fn); queue = r.catch(() => {}); return r; };
const keep = (s, r) => { S[s].set(r.id, r); if (!local(s, r.id)) SH[s].set(r.id, shot(s, r)); }, drop = (s, id) => { S[s].delete(id); SH[s].delete(id); };
export const onLocal = (fn) => { heard = fn; }; // meldet eigene Änderungen, die andere Geräte angehen
export const loadAll = () => lock(async () => {
  const reqs = {};
  await tx(STORES, 'readonly', (t) => { for (const s of STORES) reqs[s] = t.objectStore(s).getAll(); });
  for (const s of STORES) { S[s].clear(); SH[s].clear(); for (const r of reqs[s].result) keep(s, r); }
});
export function onOtherTab(fn) { if (channel) channel.onmessage = fn; }
export const all = (s) => [...S[s].values()];
export const kv = (id, def = null) => S.kv.get(id)?.v ?? def;
async function write(s, recs, back) {
  const now = Date.now(), tomb = S.kv.get('tomb')?.v || {};
  const out = recs.map((r) => {
    r.id ??= uid(); if (local(s, r.id) || (s === 'kv' && r.id === 'tomb')) return r; const old = S[s].get(r.id), dead = tomb[`${s}|${r.id}`];
    if (back && !old && !dead) return r; // Backup auf leerem Gerät: alte Zeiten behalten
    const x = stamp(s, r, old, SH[s].get(r.id), Math.max(now, (dead || 0) + 1)); delete r.u; delete r.k; return Object.assign(r, x);
  });
  await tx([s], 'readwrite', (t) => { for (const r of out) t.objectStore(s).put(r); }); for (const r of out) keep(s, r);
  channel?.postMessage(1); if (out.some((r) => !local(s, r.id))) heard?.();
}
export const put = (s, rec) => lock(async () => { await write(s, [rec]); return rec; });
export const putMany = (s, recs, back) => lock(() => write(s, recs, back));
export const del = (s, id) => lock(async () => {
  const r = S[s].get(id), mark = r && s !== 'kv' && { id: 'tomb', v: { ...S.kv.get('tomb')?.v, [`${s}|${id}`]: Math.max(Date.now(), r.u || 0) } };
  await tx(mark ? [s, 'kv'] : [s], 'readwrite', (t) => { t.objectStore(s).delete(id); if (mark) t.objectStore('kv').put(mark); }); drop(s, id); if (mark) keep('kv', mark);
  channel?.postMessage(1); if (mark) heard?.();
});
export const setKv = (id, v) => put('kv', { id, v });

// ---- Für den Abgleich ----
const forOthers = (s, r) => { if (s !== 'kv' || r.id !== 'settings') return r; const no = (o) => o && Object.fromEntries(Object.entries(o).filter(([k]) => !OWN.includes(k))); return { ...r, v: no(r.v), ...(r.k ? { k: no(r.k) } : {}) }; };
const forOwn = (o) => Object.fromEntries(OWN.filter((k) => o?.[k] != null).map((k) => [k, o[k]]));
export const outgoing = () => lock(() => Object.fromEntries(STORES.map((s) => [s, all(s).filter((r) => !local(s, r.id)).map((r) => forOthers(s, r))])));
// Erstes Gerät: alles ohne Zeitangabe gilt ab jetzt, damit es gegen ungestempelte Reste auf dem zweiten gewinnt
export const stampAll = () => lock(async () => {
  const now = Date.now(), l = STORES.flatMap((s) => all(s).filter((r) => !r.u && !local(s, r.id) && r.id !== 'tomb').map((r) => [s, stamp(s, r, null, null, now)]));
  await tx(STORES, 'readwrite', (t) => { for (const [s, r] of l) t.objectStore(s).put(r); }); for (const [s, r] of l) keep(s, r);
});
// Stand anderer Geräte einarbeiten. replace: vorher alles Eigene entfernen (außer Schlüsseln und Gerätesachen). → Anzahl Änderungen
export const incoming = (remote, replace = false) => lock(async () => {
  const mine = replace && forOwn(kv('settings')), gone = replace ? STORES.flatMap((s) => all(s).filter((r) => !local(s, r.id)).map((r) => [s, r.id])) : [], base = replace ? Object.fromEntries(STORES.map((s) => [s, new Map()])) : S, m = mergeState(base, remote); if (mine) m.put = m.put.map(([s, r]) => (s === 'kv' && r.id === 'settings' ? [s, { ...r, v: { ...r.v, ...mine } }] : [s, r]));
  const dels = [...gone, ...m.del];
  if (!dels.length && !m.put.length) return 0;
  await tx(STORES, 'readwrite', (t) => { for (const [s, id] of dels) t.objectStore(s).delete(id); for (const [s, r] of m.put) t.objectStore(s).put(r); });
  for (const [s, id] of dels) drop(s, id); for (const [s, r] of m.put) keep(s, r); channel?.postMessage(1);
  return dels.length + m.put.filter(([, r]) => r.id !== 'tomb').length;
});

export function backup() {
  return JSON.stringify({ app: NAME, version: 1, exported: Date.now(), data: Object.fromEntries(STORES.map((s) => [s, all(s).filter((r) => s !== 'kv' || !(LOCAL_ONLY.includes(r.id) || r.id.startsWith('st:i:')))])) });
}
// Backup einlesen: vorhandene Einträge mit gleicher Kennung werden ersetzt, alle anderen bleiben
export async function restore(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('Keine gültige Backup-Datei'); }
  if (j?.app !== NAME || !j.data) throw new Error('Das ist kein Backup dieser App');
  let n = 0; for (const s of STORES) { const l = (j.data[s] || []).filter((r) => r?.id && !(s === 'kv' && LOCAL_ONLY.includes(r.id))); if (l.length) await putMany(s, l, true); n += l.length; }
  return n;
}
