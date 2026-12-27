// Nährwerte zum Antippen: woher ein Nährstoff kam und womit das Ziel zu schaffen ist. Ohne DOM – läuft auch in Node (Tests).
import { BASE } from './foods.js';
import { INGR, allowed, allergensOf } from './recipes.js';

// days = je Tag eine Liste mit Einträgen. → { list: [{ name, g, v, q, days }] absteigend, none: [Namen ohne Angabe], sum }, Mengen im Schnitt je Tag
export function sources(days, k) {
  const by = new Map(), none = new Set(), n = days.length || 1;
  days.forEach((items, d) => { for (const i of items) {
    const x = i.n?.[k]; if (x == null || !Number.isFinite(+x)) { none.add(i.name || 'Ohne Namen'); continue; }
    const v = x * (i.g || 0) / 100; if (!(v > 0)) continue; const o = by.get(i.name) || { name: String(i.name || 'Ohne Namen'), g: 0, v: 0, d: new Set() }; o.g += i.g / n; o.v += v / n; o.d.add(d); by.set(i.name, o);
  } });
  const sum = [...by.values()].reduce((s, x) => s + x.v, 0);
  return { list: [...by.values()].sort((a, b) => b.v - a.v || a.name.localeCompare(b.name, 'de')).map(({ d, ...x }) => ({ ...x, q: x.v / sum, days: d.size })), none: [...none], sum };
}

// Gute Quellen, übliche zuerst. Mengen und Werte kommen aus dem eingebauten Grundsortiment.
const GOOD = {
  kcal: ['Nudeln, gekocht', 'Haferflocken', 'Banane', 'Reis, gekocht', 'Walnüsse', 'Vollkornbrot', 'Kakao mit Milch'],
  c: ['Reis, gekocht', 'Nudeln, gekocht', 'Haferflocken', 'Banane', 'Kartoffeln, gekocht', 'Brötchen', 'Apfelschorle'],
  p: ['Skyr, natur', 'Hähnchenbrust, gegart', 'Magerquark', 'Linsen, gekocht', 'Hühnerei', 'Tofu, natur', 'Kichererbsen, gekocht'],
  f: ['Walnüsse', 'Avocado', 'Olivenöl', 'Lachs, gegart', 'Mandeln', 'Rapsöl', 'Sonnenblumenkerne'],
  fib: ['Vollkornbrot', 'Haferflocken', 'Linsen, gekocht', 'Beeren, gemischt', 'Vollkornnudeln, gekocht', 'Erbsen, gegart', 'Kidneybohnen, gekocht', 'Apfel'],
  ca: ['Skyr, natur', 'Kuhmilch 1,5 %', 'Emmentaler', 'Naturjoghurt 3,5 %', 'Mineralwasser, kalziumreich', 'Sojadrink mit Kalzium', 'Haferdrink mit Kalzium', 'Brokkoli, gegart'],
  fe: ['Linsen, gekocht', 'Haferflocken', 'Rindfleisch, mager, gegart', 'Kichererbsen, gekocht', 'Tofu, natur', 'Vollkornbrot', 'Spinat, gegart'],
  mg: ['Haferflocken', 'Vollkornbrot', 'Banane', 'Cashewkerne', 'Kidneybohnen, gekocht', 'Sonnenblumenkerne', 'Quinoa, gekocht'],
  zn: ['Rindfleisch, mager, gegart', 'Haferflocken', 'Emmentaler', 'Linsen, gekocht', 'Cashewkerne', 'Sonnenblumenkerne'],
  k: ['Kartoffeln, gekocht', 'Banane', 'Spinat, gegart', 'Avocado', 'Tomaten', 'Linsen, gekocht', 'Orangensaft'],
  vd: ['Lachs, gegart', 'Hering, Makrele', 'Hühnerei', 'Champignons'],
  b12: ['Skyr, natur', 'Kuhmilch 1,5 %', 'Lachs, gegart', 'Rindfleisch, mager, gegart', 'Hühnerei', 'Emmentaler'],
  fol: ['Spinat, gegart', 'Linsen, gekocht', 'Brokkoli, gegart', 'Kichererbsen, gekocht', 'Kidneybohnen, gekocht', 'Orangensaft'],
  vc: ['Paprika, rot', 'Kiwi', 'Orange', 'Erdbeeren', 'Brokkoli, gegart'],
};
// Für diese Stoffe hat das Grundsortiment keine Zahlen: nur gute Quellen nennen, keine Mengen
const TYPICAL = {
  va: ['Karotten', 'Süßkartoffel', 'Spinat', 'Eier', 'Butter'], b1: ['Haferflocken', 'Vollkornbrot', 'Erbsen', 'Schweinefleisch', 'Sonnenblumenkerne'], b2: ['Milch und Joghurt', 'Käse', 'Eier', 'Champignons', 'Mandeln'], b6: ['Kartoffeln', 'Banane', 'Hähnchen', 'Lachs', 'Linsen'],
  ve: ['Rapsöl', 'Sonnenblumenkerne', 'Mandeln', 'Haselnüsse', 'Paprika'], iod: ['Seefisch', 'Milch und Joghurt', 'Eier', 'Jodsalz beim Kochen'], se: ['Eier', 'Fisch', 'Fleisch', 'Linsen', 'Champignons'],
};
const ART = { 'Rindfleisch, mager, gegart': 'f', 'Hering, Makrele': 'm', 'Emmentaler': 't', 'Eier': 't', 'Butter': 't', 'Schweinefleisch': 's', 'Milch und Joghurt': 't', 'Käse': 't', 'Hähnchen': 'f', 'Lachs': 'm', 'Seefisch': 'm', 'Fisch': 'm', 'Fleisch': 'f' };
const byName = new Map(BASE.map((f) => [f.name, f])), may = (name, prefs) => allowed({ name, items: [{ name }], allergens: allergensOf([{ name }]), kinds_: INGR[name]?.[1] || ART[name] || '-' }, prefs);
export const goodNames = () => Object.entries(GOOD).flatMap(([k, l]) => l.map((n) => [k, n, byName.get(n)]));
export const nice = (name) => name.replace(/, (gekocht|gegart|natur|roh|rot|gemischt|mager, gegart)$/, (m, x) => (/gek|geg/.test(x) ? ` (${x.replace('mager, ', '')})` : ''));
const step = (g) => (g < 30 ? Math.ceil(g / 5) * 5 : Math.ceil(g / 10) * 10);
// Womit lässt sich die Lücke schließen? → { take: [{ name, g, ml, v }] höchstens drei zusammen, left: was dann noch fehlt, more: [weitere Namen] }
export function fill(k, gap, { prefs = {}, uses = {} } = {}) {
  if (!GOOD[k]) return { take: [], left: gap, more: (TYPICAL[k] || []).filter((n) => may(n, prefs)) };
  if (k === 'vd') return { take: [], left: gap, more: GOOD.vd.filter((n) => may(n, prefs)) }; // über das Essen kaum zu schaffen, deshalb keine Mengen
  const l = GOOD[k].filter((n) => may(n, prefs)).map((n, i) => { const f = byName.get(n), v = f.n[k] * f.portion / 100; return { f, v, s: Math.min(1, v / gap) + (uses[f.id] ? 0.3 : 0) - i * 0.04 }; }).sort((a, b) => b.s - a.s), take = []; let left = gap;
  for (const { f, v } of l) { if (left <= 0 || take.length === 3) break; const g = v > left ? Math.min(f.portion, step(left / f.n[k] * 100)) : f.portion, x = f.n[k] * g / 100; if (take.length && g < f.portion * 0.15) break; // Kleinkram lohnt nicht
    take.push({ name: f.name, g, ml: /milch|drink|wasser|schorle|saft/i.test(f.name), v: x }); left -= x; }
  return { take, left: Math.max(0, left), more: l.map((x) => x.f.name).filter((n) => !take.some((t) => t.name === n)).slice(0, 4) };
}
// Über dem Bereich: von den größten Quellen etwas weniger, höchstens die halbe Menge → [{ name, g, v }]
export function less(list, over) {
  const out = []; let left = over;
  for (const x of list) { if (left <= 0 || out.length === 2 || x.q < 0.1) break; const g = Math.min(x.g / 2, left / x.v * x.g), r = step(g); if (r > x.g) break; out.push({ name: x.name, g: r, v: x.v * r / x.g }); left -= x.v * r / x.g; }
  return out;
}
