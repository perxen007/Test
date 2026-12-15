// Lokale Session-Bibliothek in IndexedDB (bleibt auf dem Gerät).
// Gespeichert wird die Original-Datei; Analysen werden beim Öffnen neu berechnet,
// damit verbesserte Algorithmen auch auf alte Sessions wirken.

const DB_NAME = 'vakaros-analyse', STORE = 'sessions', VIDEOS = 'videos', VERSION = 2;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id' });
        os.createIndex('start', 'start');
      }
      // Videos getrennt speichern (groß, nicht im Backup)
      if (!db.objectStoreNames.contains(VIDEOS)) db.createObjectStore(VIDEOS, { keyPath: 'id' });
    };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbp = null; /* nächster Zugriff öffnet neu */ }; resolve(db); };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(mode, fn, store = STORE) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode), os = t.objectStore(store);
    const r = fn(os);
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : r);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaktion abgebrochen'));
  }));
}

export const db = {
  // Liste ohne Rohdaten (schnell)
  async list() {
    const all = await tx('readonly', (os) => os.getAll());
    return all.map(({ raw, ...meta }) => meta).sort((a, b) => b.start - a.start);
  },
  get: (id) => tx('readonly', (os) => os.get(id)),
  put: (rec) => tx('readwrite', (os) => os.put(rec)),
  async update(id, patch) {
    const rec = await db.get(id); if (!rec) return;
    Object.assign(rec, patch); await db.put(rec); return rec;
  },
  remove: (id) => tx('readwrite', (os) => os.delete(id)),
  // Videos (Blob) – je Eintrag { id, sessionId, blob }
  putVideo: (v) => tx('readwrite', (os) => os.put(v), VIDEOS),
  getVideo: (id) => tx('readonly', (os) => os.get(id), VIDEOS),
  removeVideo: (id) => tx('readwrite', (os) => os.delete(id), VIDEOS),
  async persist() {
    try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch { /* ignorieren */ }
    return false;
  },
  async usage() {
    try { const e = await navigator.storage.estimate(); return e; } catch { return null; }
  },
};

// ---- Backup (alle Sessions inkl. Originaldateien als JSON) ----
function toB64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out.buffer; }

export async function exportBackup() {
  const all = await tx('readonly', (os) => os.getAll());
  const enc = (raw) => (raw == null ? null : typeof raw === 'string' ? { text: raw } : { b64: toB64(raw) });
  const sessions = all.map((r) => ({ ...r, raw: enc(r.raw), extras: (r.extras || []).map((e) => ({ ...e, raw: enc(e.raw) })) }));
  return new Blob([JSON.stringify({ app: 'vakaros-analyse', version: 1, exported: Date.now(), sessions })], { type: 'application/json' });
}

export async function importBackup(text) {
  const data = JSON.parse(text);
  if (data.app !== 'vakaros-analyse' || !Array.isArray(data.sessions)) throw new Error('Keine gültige Backup-Datei');
  let n = 0;
  for (const s of data.sessions) {
    const dec = (r) => (r?.b64 ? fromB64(r.b64) : r?.text ?? null);
    await db.put({ ...s, raw: dec(s.raw) ?? '', extras: (s.extras || []).map((e) => ({ ...e, raw: dec(e.raw) })) }); n++;
  }
  return n;
}
