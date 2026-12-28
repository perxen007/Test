// Zusammenführen zweier Stände (ohne DOM, in Node testbar). Jeder Datensatz trägt u = Zeit der letzten Änderung; bei Tageswerten und Einstellungen
// zusätzlich k = { Feld: Zeit }, damit z. B. Trinken am Handy und Schlaf am iPad beide erhalten bleiben. Es gewinnt immer die neuere Änderung.
// Die Regeln sind symmetrisch: Beide Geräte kommen unabhängig voneinander zum selben Ergebnis.
const ATOMIC = ['plan', 'wxHome']; // gehören zusammen, nie feldweise mischen
export const canon = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v)) ?? '';
const plainObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const bare = ({ u, k, ...r }) => r;
// → { t: 'o' | 'l', m: Map(Feld → Wert) } oder null, wenn der Datensatz nur als Ganzes zählt
export function parts(store, rec) {
  if (store === 'body') return { t: 'o', m: new Map(Object.entries(bare(rec)).filter(([k, v]) => k !== 'id' && v !== undefined)) };
  if (store !== 'kv' || ATOMIC.includes(rec.id)) return null;
  if (plainObj(rec.v)) return { t: 'o', m: new Map(Object.entries(rec.v).filter(([, v]) => v !== undefined)) };
  if (Array.isArray(rec.v) && rec.v.every((x) => x?.id != null)) return { t: 'l', m: new Map(rec.v.map((x) => [String(x.id), x])) };
  return null;
}
// Fingerabdruck des gespeicherten Stands; nötig, weil die App Datensätze auch direkt verändert
export const shot = (store, rec) => { const p = parts(store, rec); return { all: canon(bare(rec)), f: p && new Map([...p.m].map(([k, v]) => [k, canon(v)])) }; };
// Änderungszeit setzen. old/was = Datensatz und Fingerabdruck davor. Unverändertes behält seine alte Zeit.
export function stamp(store, rec, old, was, now) {
  const p = parts(store, rec), t = Math.max(now, (old?.u || 0) + 1), out = bare(rec);
  if (old && was?.all === canon(out)) return { ...out, ...(old.u ? { u: old.u } : {}), ...(old.k ? { k: old.k } : {}) };
  out.u = t; if (!p) return out;
  const k = { ...old?.k }; for (const [f, v] of p.m) if (!was?.f || was.f.get(f) !== canon(v)) k[f] = t; if (was?.f) for (const f of was.f.keys()) if (!p.m.has(f)) k[f] = t;
  return { ...out, k };
}
const newer = (a, b) => ((a.u || 0) !== (b.u || 0) ? (a.u || 0) > (b.u || 0) : canon(a) >= canon(b));
// Packliste eines Termins (kv „race“): Haken, eigene Einträge und Zeiten einzeln zusammenführen. win = der insgesamt neuere Stand, at = { 'ok|Sache': Zeit }
function mergeRace(win, other) {
  if (!plainObj(win) || !plainObj(other) || win.pack || other.pack) return win;
  const a = win.at || {}, b = other.at || {}, out = { ...win }, at = { ...a }; for (const [k, t] of Object.entries(b)) if (!(at[k] >= t)) at[k] = t;
  for (const f of ['ok', 'own', 'off']) { const l = win[f] || [], m = other[f] || [], take = (y) => ((b[`${f}|${y}`] || 0) > (a[`${f}|${y}`] || 0) ? m : l).includes(y), r = [...l.filter(take), ...m.filter((y) => !l.includes(y) && take(y)).sort()]; if (win[f] || r.length) out[f] = r; }
  for (const f of ['start', 'hours']) if (other[f] != null && (win[f] == null || (b[f] || 0) > (a[f] || 0))) out[f] = other[f];
  return { ...out, ...(Object.keys(at).length ? { at } : {}) };
}
export function mergeRec(store, a, b) {
  const pa = parts(store, a), pb = parts(store, b), top = newer(a, b) ? a : b; if (!pa || !pb || pa.t !== pb.t) return top;
  const first = top === a ? pa : pb, second = top === a ? pb : pa, val = new Map(), k = {};
  for (const f of new Set([...first.m.keys(), ...second.m.keys(), ...Object.keys(a.k || {}), ...Object.keys(b.k || {})])) {
    const ta = a.k?.[f] || 0, tb = b.k?.[f] || 0, ha = pa.m.has(f), hb = pb.m.has(f), x = pa.m.get(f), y = pb.m.get(f);
    const useA = ta !== tb ? ta > tb : ha !== hb ? ha : canon(x) >= canon(y); if (Math.max(ta, tb)) k[f] = Math.max(ta, tb);
    if (useA ? ha : hb) val.set(f, store === 'kv' && a.id === 'race' && ha && hb ? mergeRace(useA ? x : y, useA ? y : x) : useA ? x : y);
  }
  const u = Math.max(a.u || 0, b.u || 0), meta = { ...(u ? { u } : {}), ...(Object.keys(k).length ? { k } : {}) };
  return store === 'body' ? { id: a.id, ...Object.fromEntries(val), ...meta } : { id: a.id, v: first.t === 'l' ? [...val.values()] : Object.fromEntries(val), ...meta };
}
// local = { Store: Map }, remote = { Store: [Datensätze] } (auch Teile). tomb = Datensatz kv „tomb“: { 'Store|Kennung': Löschzeit }.
// → { put: [[Store, Datensatz]], del: [[Store, Kennung]] }, local bleibt unverändert
export function mergeState(local, remote, now = Date.now()) {
  const put = new Map(), del = new Map(), lt = local.kv.get('tomb')?.v || {}, rt = (remote.kv || []).find((r) => r.id === 'tomb')?.v || {}, tomb = { ...lt };
  for (const [k, t] of Object.entries(rt)) if (!(tomb[k] >= t)) tomb[k] = t;
  const dead = (s, r) => tomb[`${s}|${r.id}`] >= (r.u || 0);
  for (const [k, t] of Object.entries(tomb)) if (lt[k] !== t) { const i = k.indexOf('|'), s = k.slice(0, i), id = k.slice(i + 1), r = local[s]?.get(id); if (r && dead(s, r)) del.set(k, [s, id]); }
  for (const [s, list] of Object.entries(remote)) if (local[s]) for (const r of list) {
    if (s === 'kv' && r.id === 'tomb') continue; if (s !== 'kv' && dead(s, r)) continue;
    const key = `${s}|${r.id}`, l = del.has(key) ? null : local[s].get(r.id), m = l ? mergeRec(s, l, r) : r; if (!l || canon(m) !== canon(l)) { put.set(key, [s, m]); del.delete(key); }
  }
  // Dieselbe Aktivität auf beiden Geräten geholt (gleiche Herkunft, andere Kennung): eine behalten, die aus dem Plan zuerst
  if ([...put.values()].some(([s, r]) => s === 'workouts' && r.ext)) {
    const by = new Map(), see = (r) => { if (r.ext && !del.has(`workouts|${r.id}`)) by.set(r.ext, [...(by.get(r.ext) || []), r]); };
    for (const r of local.workouts.values()) if (!put.has(`workouts|${r.id}`)) see(r); for (const [s, r] of [...put.values()]) if (s === 'workouts') see(r);
    for (const l of by.values()) if (l.length > 1) {
      l.sort((a, b) => (a.planned === false) - (b.planned === false) || (a.id < b.id ? -1 : 1)); const [w, ...rest] = l, done = Object.assign({}, ...rest.map((x) => x.done).reverse(), w.done);
      if (canon(done) !== canon(w.done)) put.set(`workouts|${w.id}`, ['workouts', { ...w, done, u: Math.max(now, (w.u || 0) + 1) }]);
      for (const x of rest) { const key = `workouts|${x.id}`; put.delete(key); if (local.workouts.has(x.id)) del.set(key, ['workouts', x.id]); tomb[key] = Math.max(now, x.u || 0); }
    }
  }
  if (canon(tomb) !== canon(lt)) put.set('kv|tomb', ['kv', { id: 'tomb', v: tomb }]);
  return { put: [...put.values()], del: [...del.values()] };
}
