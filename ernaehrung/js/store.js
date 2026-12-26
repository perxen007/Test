// Lokale Datenbank (IndexedDB). Alles wird beim Start in den Speicher geladen (kleine Datenmengen) und bei Änderungen geschrieben.
const NAME = 'ernaehrung-training', VERSION = 1;
export const STORES = ['kv', 'meals', 'foods', 'recipes', 'workouts', 'events', 'phases', 'body', 'sweat', 'labs'];
const LOCAL_ONLY = ['secrets', 'bls', 'wx']; // nicht ins Backup: Schlüssel und große Tabellen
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
export async function loadAll() {
  const reqs = {};
  await tx(STORES, 'readonly', (t) => { for (const s of STORES) reqs[s] = t.objectStore(s).getAll(); });
  for (const s of STORES) { S[s].clear(); for (const r of reqs[s].result) S[s].set(r.id, r); }
}
export function onOtherTab(fn) { if (channel) channel.onmessage = fn; }
export const all = (s) => [...S[s].values()];
export const kv = (id, def = null) => S.kv.get(id)?.v ?? def;
export async function put(s, rec) { rec.id ??= uid(); await tx([s], 'readwrite', (t) => t.objectStore(s).put(rec)); S[s].set(rec.id, rec); channel?.postMessage(1); return rec; }
export async function putMany(s, recs) { await tx([s], 'readwrite', (t) => { for (const r of recs) t.objectStore(s).put(r); }); for (const r of recs) S[s].set(r.id, r); channel?.postMessage(1); }
export async function del(s, id) { await tx([s], 'readwrite', (t) => t.objectStore(s).delete(id)); S[s].delete(id); channel?.postMessage(1); }
export const setKv = (id, v) => put('kv', { id, v });

export function backup() {
  return JSON.stringify({ app: NAME, version: 1, exported: Date.now(), data: Object.fromEntries(STORES.map((s) => [s, all(s).filter((r) => s !== 'kv' || !LOCAL_ONLY.includes(r.id))])) });
}
// Backup einlesen: vorhandene Einträge mit gleicher Kennung werden ersetzt, alle anderen bleiben
export async function restore(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('Keine gültige Backup-Datei'); }
  if (j?.app !== NAME || !j.data) throw new Error('Das ist kein Backup dieser App');
  let n = 0; for (const s of STORES) { const l = (j.data[s] || []).filter((r) => r?.id && !(s === 'kv' && LOCAL_ONLY.includes(r.id))); if (l.length) await putMany(s, l); n += l.length; }
  return n;
}
