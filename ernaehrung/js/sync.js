// Abgleich zwischen Geräten über einen privaten GitHub-Speicher. Alles wird auf dem Gerät verschlüsselt (AES-GCM, Schlüssel aus dem Passwort per PBKDF2).
// Jedes Gerät schreibt nur seinen eigenen Zweig (geraet-…) und liest die der anderen; so überschreibt keins das andere. Der Zweig hat immer nur einen Commit.
import { S, incoming, kv, onLocal, outgoing, setKv, stampAll, uid } from './store.js';
import { canon } from './merge.js';
import { addDays, iso, monday } from './calc.js';

const API = 'https://api.github.com', PRE = 'geraet-', ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder();
export const TIMES = { wait: 6000, gap: 45000, look: 90000 };
const err = (msg, code) => Object.assign(new Error(msg), { code });

// ---- Verschlüsselung ----
export async function keysFrom(pass, repo) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: ITER, salt: enc.encode(`kombuese|${repo.toLowerCase()}`) }, base, 512);
  return { aes: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']), mac: await crypto.subtle.importKey('raw', bits.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
}
const pipe = async (bytes, t) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(t)).arrayBuffer());
const HEAD = [75, 77, 66, 1]; // „KMB“, Fassung 1; danach 1 Byte gepackt ja/nein, 12 Byte Zufall, Inhalt
export async function seal(keys, text) {
  const zip = typeof CompressionStream !== 'undefined', data = zip ? await pipe(enc.encode(text), new CompressionStream('gzip')) : enc.encode(text), head = new Uint8Array([...HEAD, zip ? 1 : 0]), iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, keys.aes, data)), out = new Uint8Array(17 + c.length); out.set(head); out.set(iv, 5); out.set(c, 17); return out;
}
export async function unseal(keys, b) {
  if (b.length < 33 || HEAD.slice(0, 3).some((x, i) => b[i] !== x)) throw err('Im Speicher liegt etwas, das nicht von Kombüse stammt', 'data');
  if (b[3] !== HEAD[3]) throw err('Das andere Gerät hat eine neuere Kombüse. Bitte die App hier schließen und neu öffnen.', 'data');
  let d; try { d = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(5, 17), additionalData: b.slice(0, 5) }, keys.aes, b.slice(17))); } catch { throw err('Das Passwort passt nicht zu den Daten im Speicher', 'pass'); }
  if (b[4] && typeof DecompressionStream === 'undefined') throw err('Dieses Gerät ist zu alt für den Abgleich (nötig ist iOS 16.4 oder neuer)', 'data');
  return dec.decode(b[4] ? await pipe(d, new DecompressionStream('gzip')) : d);
}
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };

// ---- GitHub ----
async function gh(c, path, { method = 'GET', body, raw, ok = [] } = {}) {
  let r; try { r = await fetch(`${API}/repos/${c.repo}${path}`, { method, cache: 'no-store', headers: { Authorization: `Bearer ${c.token}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
  catch { throw err('GitHub ist gerade nicht erreichbar', 'net'); }
  if (ok.includes(r.status)) return null;
  if (r.status === 401) throw err('GitHub lehnt den Zugangsschlüssel ab. Vielleicht ist er abgelaufen.', 'auth');
  if (r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(await r.clone().text())))) throw err('GitHub bremst gerade. Der Abgleich läuft später weiter.', 'slow');
  if (r.status === 403 || r.status === 404) throw err('Der Zugangsschlüssel darf nicht in diesen Speicher. Prüfe den Namen und das Recht „Contents: Read and write“.', 'auth');
  if (!r.ok) throw err(`GitHub meldet Fehler ${r.status}`, r.status === 422 ? 'gone' : 'net');
  return raw ? new Uint8Array(await r.arrayBuffer()) : r.json();
}
export const repoName = (s) => { const m = s.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$|\/+$/g, '').match(/^([\w-]+)\/([\w.-]+)$/); return m ? `${m[1]}/${m[2]}` : null; };
const refs = async (c) => new Map((await gh(c, `/git/matching-refs/heads/${PRE}`, { ok: [404, 409] }) || []).map((r) => [r.ref.replace('refs/heads/', ''), r.object.sha]));

// ---- Datei-Aufteilung: Mahlzeiten der letzten Wochen einzeln, Älteres je Monat, Training und Tageswerte je Jahr. Hochgeladen wird nur Geändertes. ----
export function buckets(data, today) {
  const out = {}, since = addDays(today, -35), add = (n, s, r) => { ((out[n] ??= {})[s] ??= []).push(r); };
  for (const [s, l] of Object.entries(data)) for (const r of [...l].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))) { const d = r.date || r.id || ''; add(s === 'meals' ? `m${d >= since ? monday(d) : d.slice(0, 7)}` : s === 'workouts' || s === 'body' ? `${s}${d.slice(0, 4)}` : s, s, r); }
  return out;
}

const get = () => kv('sync'), save = (x) => setKv('sync', { ...get(), ...x });
async function pull(c, replace) {
  const now = await refs(c), seen = {}, files = [], old = c.seen || {};
  for (const [b, sha] of now) if (b !== c.dev) {
    if (old[b]?.c === sha && !replace) { seen[b] = old[b]; continue; }
    const t = await gh(c, `/git/trees/${sha}`), have = new Set(replace ? [] : Object.values(old[b]?.f || {})); seen[b] = { c: sha, f: Object.fromEntries(t.tree.map((x) => [x.path, x.sha])) };
    for (const x of t.tree) if (x.type === 'blob' && !have.has(x.sha)) files.push(x.sha);
  }
  const sets = []; for (let i = 0; i < files.length; i += 4) sets.push(...await Promise.all(files.slice(i, i + 4).map(async (sha) => JSON.parse(await unseal(c.keys, await gh(c, `/git/blobs/${sha}`, { raw: true }))))));
  let n = 0; const by = new Map(); // je Gerät nacheinander einarbeiten: gleiche Kennungen aus mehreren Geräten werden dabei richtig verglichen
  for (const x of sets) by.set(x.dev, [...(by.get(x.dev) || []), x]); let first = replace;
  for (const l of by.values()) { const d = {}; for (const x of l) for (const [s, r] of Object.entries(x.recs)) (d[s] ??= []).push(...r); n += await incoming(d, first); first = false; }
  return { n, seen, mine: now.has(c.dev), changed: canon(seen) !== canon(old) };
}
async function push(c, mine) {
  const parts = buckets(await outgoing(), iso(Date.now())), old = mine ? c.blobs || {} : {}, blobs = {}, tree = []; let up = 0;
  for (const [n, recs] of Object.entries(parts)) {
    const text = canon({ dev: c.dev, recs }), h = hex(await crypto.subtle.digest('SHA-256', enc.encode(text))); let sha = old[n]?.h === h ? old[n].sha : null;
    if (!sha) { const body = { content: b64(await seal(c.keys, text)), encoding: 'base64' }; let r = await gh(c, '/git/blobs', { method: 'POST', body, ok: [409] }); if (!r) { await gh(c, '/contents/README.md', { method: 'PUT', body: { message: 'Start', content: btoa('Verschluesselte Daten der App Kombuese. Bitte nichts aendern.\n'), committer: WHO }, ok: [422] }); r = await gh(c, '/git/blobs', { method: 'POST', body }); } sha = r.sha; up++; }
    blobs[n] = { h, sha }; tree.push({ path: hex(await crypto.subtle.sign('HMAC', c.keys.mac, enc.encode(n))).slice(0, 24), mode: '100644', type: 'blob', sha });
  }
  if (!up && mine && Object.keys(old).length === tree.length) return null;
  const t = await gh(c, '/git/trees', { method: 'POST', body: { tree } }), k = await gh(c, '/git/commits', { method: 'POST', body: { message: 'Stand', tree: t.sha, parents: [], author: WHO, committer: WHO } });
  if (mine) await gh(c, `/git/refs/heads/${c.dev}`, { method: 'PATCH', body: { sha: k.sha, force: true } }); else await gh(c, '/git/refs', { method: 'POST', body: { ref: `refs/heads/${c.dev}`, sha: k.sha } });
  return blobs;
}
const WHO = { name: 'Kombüse', email: 'kombuese@example.invalid' }; // statt der eigenen E-Mail-Adresse

// ---- Ablauf ----
export const state = { busy: false, at: 0, error: null };
let cb = {}, timer, edits = 0, sent = 0, lastPush = 0, rest = 0, saved = 0;
const only = (fn) => (navigator.locks ? navigator.locks.request('et-sync', { ifAvailable: true }, (l) => (l ? fn() : null)) : fn());
export async function syncNow() { // → { n } oder null, wenn schon ein Abgleich läuft
  if (!get() || state.busy) return null; state.busy = true;
  try {
    return await only(async () => {
      const at = edits, c = get(), p = await pull(c); let blobs;
      try { blobs = await push(c, p.mine); } catch (e) { if (e.code !== 'gone') throw e; blobs = await push({ ...c, blobs: {} }, p.mine); } // alte Teile bei GitHub aufgeräumt: alles neu
      if (!get()) return null; // inzwischen getrennt
      state.at = Date.now(); state.error = null; sent = at; if (blobs) lastPush = Date.now();
      if (blobs || p.changed || state.at - saved > 600000) { saved = state.at; await save({ seen: p.seen, ...(blobs ? { blobs } : {}), at: state.at }); }
      if (edits !== sent) plan(); if (p.n) cb.data?.(p.n); return { n: p.n };
    });
  } catch (e) { state.error = e; if (e.code === 'slow') rest = Date.now() + 300000; throw e; } finally { state.busy = false; cb.state?.(); }
}
const quiet = () => { if (get() && navigator.onLine && Date.now() > rest) syncNow().catch((e) => { if (e.code !== 'net') console.warn(e); }); };
function plan() { if (!get()) return; clearTimeout(timer); timer = setTimeout(quiet, Math.max(TIMES.wait, lastPush + TIMES.gap - Date.now())); }
export function startSync(calls) {
  cb = calls; state.at = get()?.at || 0; onLocal(() => { edits++; plan(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden || edits !== sent) quiet(); }); addEventListener('online', quiet);
  setInterval(() => { if (!document.hidden) quiet(); }, TIMES.look); quiet();
}
// Verbinden in zwei Schritten: erst prüfen (→ gibt es schon Daten?), dann festlegen
export async function check({ repo, token, pass }) {
  const c = { repo, token, dev: PRE + uid().replace(/-/g, '').slice(0, 12) }, r = await gh(c, '');
  if (!r.private) throw err('Dieser Speicher ist öffentlich. Bitte einen privaten anlegen.', 'auth'); if (r.permissions && !r.permissions.push) throw err('Der Zugangsschlüssel darf nur lesen. Nötig ist „Contents: Read and write“.', 'auth');
  c.keys = await keysFrom(pass, repo); const l = await refs(c);
  for (const sha of l.values()) { const t = await gh(c, `/git/trees/${sha}`), f = t.tree.filter((x) => x.type === 'blob').sort((a, b) => a.size - b.size)[0]; if (f) await unseal(c.keys, await gh(c, `/git/blobs/${f.sha}`, { raw: true })); }
  return { c, others: l.size };
}
export async function connect({ c, others }, replace) {
  if (!others) await stampAll(); if (replace) { const p = await pull(c, true); c = { ...c, seen: p.seen }; }
  await setKv('sync', c); state.error = null; return syncNow();
}
export async function disconnect() { clearTimeout(timer); await setKv('sync', null); state.at = 0; state.error = null; }
export const hasData = () => ['meals', 'workouts', 'events', 'recipes'].some((s) => S[s].size) || !!kv('profile');
