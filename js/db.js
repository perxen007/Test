// Lokale Session-Bibliothek in IndexedDB (bleibt auf dem Gerät).
// Gespeichert wird die Original-Datei; Analysen werden beim Öffnen neu berechnet,
// damit verbesserte Algorithmen auch auf alte Sessions wirken.

const DB_NAME = 'vakaros-analyse', STORE = 'sessions', VIDEOS = 'videos', VERSION = 2;
let dbp = null;

function open() {
  if (dbp) return dbp;
  const p = dbp = new Promise((resolve, reject) => {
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
    req.onsuccess = () => {
      const db = req.result, forget = () => { if (dbp === p) dbp = null; }; // nächster Zugriff öffnet neu
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget; // Safari trennt die Verbindung manchmal, wenn die App im Hintergrund war
      resolve(db);
    };
    req.onerror = () => { if (dbp === p) dbp = null; reject(req.error); };
  });
  return p;
}

// Verbindung zur Datenbank verloren (nicht: Speicher voll o. ä.) → neu öffnen lohnt sich
const isLost = (e) => e?.name === 'InvalidStateError' || (e?.name === 'UnknownError' && /connection|server/i.test(e.message || ''));

async function tx(mode, fn, store = STORE) {
  for (let attempt = 0; ; attempt++) {
    const p = open();
    try {
      const db = await p;
      return await new Promise((resolve, reject) => {
        const t = db.transaction(store, mode), os = t.objectStore(store);
        const r = fn(os);
        t.oncomplete = () => resolve(r && 'result' in r ? r.result : r);
        t.onerror = (e) => reject(e.target?.error || t.error); // t.error ist hier noch leer
        t.onabort = () => reject(t.error || new Error('Speichern abgebrochen'));
      });
    } catch (e) {
      // Eine nicht abgeschlossene Transaktion hat nichts verändert – einmal mit neuer Verbindung wiederholen
      if (attempt || !isLost(e)) throw e;
      if (dbp === p) dbp = null;
      p.then((db) => db.close()).catch(() => {});
    }
  }
}

// ---- Liste ohne Rohdaten ----
// Einmal aus der Datenbank gelesen (Datensatz für Datensatz), danach im Speicher gehalten und bei jeder Änderung
// mitgeführt – sonst würden nach jeder Kleinigkeit alle Originaldateien (oft hunderte MB) erneut geladen.
let meta = null, metaGen = 0; // Map id → Datensatz ohne Rohdaten
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('vakaros-analyse');
if (channel) channel.onmessage = () => { meta = null; metaGen++; }; // anderer Tab hat etwas geändert
const strip = ({ raw, ...m }) => ({ ...m, extras: m.extras?.map(({ raw: r, ...e }) => e) });
function changed(id, rec) { metaGen++; if (meta) rec ? meta.set(id, strip(rec)) : meta.delete(id); channel?.postMessage(1); }

async function readMeta() {
  for (;;) {
    const gen = metaGen;
    const m = await tx('readonly', (os) => {
      const out = new Map(), req = os.openCursor();
      req.onsuccess = () => { const c = req.result; if (c) { out.set(c.key, strip(c.value)); c.continue(); } };
      return out;
    });
    if (gen === metaGen) return (meta = m); // sonst wurde währenddessen etwas geändert
  }
}

export const db = {
  // Liste ohne Rohdaten (schnell)
  async list() {
    return [...(meta || await readMeta()).values()].map((m) => ({ ...m })).sort((a, b) => b.start - a.start);
  },
  get: (id) => tx('readonly', (os) => os.get(id)),
  async put(rec) { const r = await tx('readwrite', (os) => os.put(rec)); changed(rec.id, rec); return r; },
  // Lesen + Ändern + Schreiben in einer Transaktion; patch = Objekt oder Funktion (Datensatz) => Objekt
  async update(id, patch) {
    let rec, err;
    await tx('readwrite', (os) => {
      rec = err = undefined;
      const g = os.get(id);
      g.onsuccess = () => {
        if (!g.result) return;
        try { rec = Object.assign(g.result, typeof patch === 'function' ? patch(g.result) : patch); os.put(rec); }
        catch (e) { err = e; os.transaction.abort(); }
      };
    }).catch((e) => { throw err || e; });
    if (rec) changed(id, rec);
    return rec;
  },
  async remove(id) { await tx('readwrite', (os) => os.delete(id)); changed(id, null); },
  // Videos (Blob) – je Eintrag { id, sessionId, blob }
  putVideo: (v) => tx('readwrite', (os) => os.put(v), VIDEOS),
  getVideo: (id) => tx('readonly', (os) => os.get(id), VIDEOS),
  hasVideo: async (id) => (await tx('readonly', (os) => os.count(id), VIDEOS)) > 0,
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
// Gültiges JSON mit genau einer Session pro Zeile. So lässt es sich Session für Session schreiben und lesen:
// Ein einziger großer Text sprengt bei vielen Sessions das Textlimit des Browsers bzw. den Speicher des iPads.
function toB64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out.buffer; }
const enc = (raw) => (raw == null ? null : typeof raw === 'string' ? { text: raw } : { b64: toB64(raw) });
const dec = (r) => (r?.b64 ? fromB64(r.b64) : r?.text ?? null);

export async function exportBackup() {
  const ids = await tx('readonly', (os) => os.getAllKeys());
  const parts = [`{"app":"vakaros-analyse","version":1,"exported":${Date.now()},"sessions":[`]; let n = 0;
  for (const id of ids) {
    const r = await db.get(id); if (!r) continue;
    const json = JSON.stringify({ ...r, raw: enc(r.raw), extras: (r.extras || []).map((e) => ({ ...e, raw: enc(e.raw) })) });
    parts.push(new Blob([n++ ? ',\n' : '\n', json]));
  }
  parts.push('\n]}\n');
  return new Blob(parts, { type: 'application/json' });
}

// Sessions eines Backups nacheinander liefern (file: Blob/File)
async function* backupSessions(file) {
  const bad = () => new Error('Keine gültige Backup-Datei');
  const head = await file.slice(0, 300).text(), nl = head.indexOf('\n');
  if (nl < 0 || !/"sessions":\[$/.test(head.slice(0, nl))) { // ältere Backups: alles in einer Zeile
    let data; try { data = JSON.parse(await file.text()); } catch { throw bad(); }
    if (data?.app !== 'vakaros-analyse' || !Array.isArray(data.sessions)) throw bad();
    yield* data.sessions; return;
  }
  if (JSON.parse(head.slice(0, nl) + ']}').app !== 'vakaros-analyse') throw bad();
  const CHUNK = 4 * 1024 * 1024; let rest = [], complete = false;
  const line = async (pieces) => (await new Blob(pieces).text()).replace(/,?\r?$/, '');
  for (let o = nl + 1; o < file.size; o += CHUNK) {
    const u8 = new Uint8Array(await file.slice(o, o + CHUNK).arrayBuffer());
    let a = 0;
    for (let b; (b = u8.indexOf(10, a)) >= 0; a = b + 1) {
      const text = await line([...rest, u8.subarray(a, b)]); rest = [];
      if (text === ']}') complete = true; else if (text) yield JSON.parse(text);
    }
    if (a < u8.length) rest.push(u8.slice(a));
  }
  if (!complete) throw new Error('Die Backup-Datei ist unvollständig – es fehlen Sessions am Ende');
}

const uniqBy = (list, keyOf) => { const seen = new Set(); return list.filter((x) => { const k = keyOf(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
// Vom Nutzer veränderbarer Stand einer Session (ohne berechnete Werte) – zum Erkennen von Unterschieden
const userState = (r) => JSON.stringify([r.name, r.boat || '', r.spot || '', r.tags || [], r.notes || '', Object.entries(r.settings || {}).filter(([, v]) => v != null).sort(),
  (r.extras || []).map((e) => [e.id, e.label, e.offsetSec || 0, e.hfmax ?? null]).sort(), (r.videos || []).map((v) => [v.id, v.offsetSec || 0]).sort()]);
// Beides behalten: Stand auf dem Gerät gilt, Fehlendes wird aus dem Backup ergänzt
function mergeRecords(have, old) {
  const notes = have.notes && old.notes && !have.notes.includes(old.notes) ? `${have.notes}\n\n(aus Backup) ${old.notes}` : have.notes || old.notes || '';
  return { ...have, boat: have.boat || old.boat, spot: have.spot || old.spot, notes, tags: [...new Set([...(have.tags || []), ...(old.tags || [])])],
    settings: { ...(old.settings || {}), ...(have.settings || {}) },
    extras: uniqBy([...(have.extras || []), ...(old.extras || [])], (e) => e.sig || e.id), videos: uniqBy([...(have.videos || []), ...(old.videos || [])], (v) => v.id) };
}

// Backup laden. Unterscheidet sich eine schon vorhandene Session, entscheidet onConflict (einmal gefragt):
// 'merge' = zusammenführen, 'replace' = Stand aus dem Backup, sonst bleibt der Stand auf dem Gerät.
export async function importBackup(file, onConflict = async () => 'keep') {
  const res = { added: 0, changed: 0, kept: 0, same: 0 }; let mode = null;
  try {
    for await (const s of backupSessions(file)) {
      const rec = { ...s, raw: dec(s.raw) ?? '', extras: (s.extras || []).map((e) => ({ ...e, raw: dec(e.raw) })) };
      const have = await db.get(rec.id);
      if (!have) { await db.put(rec); res.added++; continue; }
      if (userState(have) === userState(rec)) { res.same++; continue; }
      mode ??= await onConflict(have);
      if (mode === 'merge') await db.put(mergeRecords(have, rec));
      else if (mode === 'replace') await db.put({ ...rec, videos: uniqBy([...(rec.videos || []), ...(have.videos || [])], (v) => v.id) }); // Videos stehen nie im Backup → Verweise behalten
      else { res.kept++; continue; }
      res.changed++;
    }
  } catch (e) { e.partial = res; throw e; }
  return res;
}
