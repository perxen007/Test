// Küche: Essensplan für die Woche und Einkaufsliste. Ohne DOM – läuft auch in Node (Tests).
import { addDays, daysBetween } from './calc.js';
import { RECIPES, INGR, suggest, scaled, mealTarget, allowed, portion, allergensOf, disliked } from './recipes.js';

export const GROUPS = ['Obst und Gemüse', 'Kühlregal', 'Brot', 'Vorrat', 'Sonstiges'];
// Zutat → [Name im Laden, Faktor vom Rezept- zum Einkaufsgewicht, Abteilung, Gramm je Stück]
const BUY = {
  'Haferflocken': [, 1, 3], 'Vollkornbrot': [, 1, 2], 'Wrap, Weizentortilla': ['Wraps', 1, 2], 'Nudeln, roh': ['Nudeln', 1, 3], 'Couscous, gekocht': ['Couscous, trocken', 0.4, 3], 'Gnocchi, gekocht': ['Gnocchi', 1, 1], 'Brötchen': [, 1, 2], 'Müsli mit Früchten': [, 1, 3], 'Reiswaffel': ['Reiswaffeln', 1, 3],
  'Reis, roh': ['Reis', 1, 3], 'Quinoa, gekocht': ['Quinoa, trocken', 0.35, 3], 'Kartoffeln, gekocht': ['Kartoffeln', 1.1, 0], 'Süßkartoffel, gegart': ['Süßkartoffeln', 1.1, 0],
  'Kuhmilch 1,5 %': ['Milch 1,5 %', 1, 1], 'Kakao mit Milch': ['Kakaomilch', 1, 1], 'Naturjoghurt 3,5 %': ['Naturjoghurt', 1, 1], 'Skyr, natur': ['Skyr', 1, 1], 'Magerquark': [, 1, 1], 'Speisequark 20 %': ['Quark 20 %', 1, 1], 'Hüttenkäse': [, 1, 1], 'Gouda': [, 1, 1], 'Mozzarella': [, 1, 1], 'Feta': [, 1, 1], 'Parmesan': [, 1, 1], 'Frischkäse': [, 1, 1],
  'Hühnerei': ['Eier', 1, 1, 60], 'Honig': [, 1, 3], 'Sojadrink mit Kalzium': [, 1, 3], 'Tofu, natur': ['Tofu', 1, 1],
  'Hähnchenbrust, gegart': ['Hähnchenbrust', 1.35, 1], 'Putenbrust, gegart': ['Putenbrust', 1.35, 1], 'Rinderhack, gegart': ['Rinderhack', 1.35, 1], 'Kochschinken': [, 1, 1], 'Lachs, gegart': ['Lachs', 1.2, 1], 'Thunfisch in Wasser, Dose': ['Thunfisch, Dose', 1, 3],
  'Linsen, gekocht': ['Linsen, Dose oder gekocht', 1, 3], 'Kichererbsen, gekocht': ['Kichererbsen, Dose oder gekocht', 1, 3], 'Kidneybohnen, gekocht': ['Kidneybohnen, Dose oder gekocht', 1, 3], 'Hummus': [, 1, 1], 'Erbsen, gegart': ['Erbsen, tiefgekühlt', 1, 1], 'Mais': [, 1, 3],
  'Banane': ['Bananen', 1, 0, 120], 'Apfel': ['Äpfel', 1, 0, 150], 'Beeren, gemischt': ['Beeren, frisch oder tiefgekühlt', 1, 0], 'Rosinen': [, 1, 3], 'Datteln, getrocknet': ['Datteln', 1, 3],
  'Tomaten': [, 1, 0], 'Gurke': ['Gurke', 1, 0], 'Paprika, rot': ['Paprika', 1.1, 0], 'Karotten': [, 1.1, 0], 'Brokkoli, gegart': ['Brokkoli', 1.2, 0], 'Spinat, gegart': ['Spinat, frisch oder tiefgekühlt', 1.2, 0], 'Zucchini, gegart': ['Zucchini', 1.1, 0], 'Mischgemüse, gegart': ['Mischgemüse, tiefgekühlt', 1, 0], 'Avocado': [, 1, 0],
  'Olivenöl': [, 1, 3], 'Rapsöl': [, 1, 3], 'Tomatensoße': [, 1, 3], 'Pesto': [, 1, 3], 'Walnüsse': [, 1, 3], 'Mandeln': [, 1, 3], 'Erdnussbutter': [, 1, 3], 'Leinsamen, geschrotet': ['Leinsamen', 1, 3], 'Marmelade': [, 1, 3],
};
export const missingBuy = () => Object.keys(INGR).filter((k) => !BUY[k]);

const byName = new Map(RECIPES.map((r) => [r.name, r]));
export const isBuiltIn = (m) => !m.own && byName.has(m.name);
// Passt das geplante Gericht noch zu Allergien und Vorlieben? Bei eigenen Rezepten zählen die Zutaten und mitgespeicherte Allergene.
export const fits = (m, prefs) => (isBuiltIn(m) ? allowed(byName.get(m.name), prefs) : ![...(m.allergens || []), ...allergensOf(m.items || [])].some((a) => prefs.allergy?.includes(a)) && !disliked({ items: m.items || [] }, prefs.dislike));
export const entry = (r, scale = 1) => ({ name: r.name, min: r.min, steps: r.steps, allergens: r.allergens, items: scaled(r, scale), ...(r.own ? { own: true } : {}) });

// Freie Felder füllen. menu = { Tag: { Bereich: Gericht } }, needOf(Tag) → dayNeed, whenOf(Tag, Bereich) → 'before' | 'after' | null
export function fillMenu({ menu = {}, days, kinds, needOf, whenOf = () => null, goOf = () => false, prefs = {} }) {
  const out = structuredClone(menu), zero = { kcal: 0, p: 0, c: 0, f: 0 }, used = Object.entries(out).flatMap(([d, m]) => Object.values(m).map((x) => [x.name, d])); let n = 0;
  for (const d of days) {
    const need = needOf(d);
    for (const kind of [...kinds].sort()) {
      if (out[d]?.[kind]) continue;
      const l = suggest({ kind, target: mealTarget(need, zero, kind), when: whenOf(d, kind), prefs, go: goOf(d, kind) }); if (!l.length) continue; if (goOf(d, kind) && l[0].r.go) l.splice(0, l.length, ...l.filter((x) => x.r.go));
      const tired = (x) => used.reduce((s, [name, u]) => s + (name !== x.r.name ? 0 : Math.abs(daysBetween(u, d)) <= 3 ? 1.2 : 0.35), 0), best = l.map((x) => ({ x, s: x.score + tired(x) })).sort((a, b) => a.s - b.s)[0].x;
      (out[d] ??= {})[kind] = entry(best.r, best.scale); used.push([best.r.name, d]); n++;
    }
  }
  return { menu: out, n };
}
// Zwei Felder tauschen (oder in ein freies verschieben). Feste Rezepte bekommen die Portion, die zum neuen Tag passt.
const refit = (m, need, kind) => { if (!m || !isBuiltIn(m)) return m; const r = byName.get(m.name); return entry(r, portion(r, mealTarget(need, { kcal: 0, p: 0, c: 0, f: 0 }, kind).kcal)); };
export function swap(menu, [d1, k1], [d2, k2], needOf) {
  const out = structuredClone(menu), a = out[d1]?.[k1], b = out[d2]?.[k2]; if (!a || (d1 === d2 && k1 === k2)) return menu;
  (out[d2] ??= {})[k2] = refit(a, needOf(d2), k2); if (b) out[d1][k1] = refit(b, needOf(d1), k1); else delete out[d1][k1];
  if (!Object.keys(out[d1]).length) delete out[d1]; return out;
}
// Portionen an den heutigen Stand von Training und Wettkämpfen angleichen
export function resize(menu, days, needOf) {
  const out = structuredClone(menu); let n = 0;
  for (const d of days) for (const [k, m] of Object.entries(out[d] || {})) { const x = refit(m, needOf(d), +k); if (JSON.stringify(x.items) !== JSON.stringify(m.items)) { out[d][k] = x; n++; } }
  return { menu: out, n };
}
// Wohin gehört ein losgelassenes Gericht? Mittag- und Abendessen sind untereinander tauschbar, sonst bleibt es beim gleichen Bereich.
export function dropAt([d, k], d2, k2 = k) { const main = (x) => x === 1 || x === 2, to = k2 === k || (main(k) && main(k2)) ? k2 : k; return d2 === d && to === k ? null : [d2, to]; }
export const prune = (menu, today) => Object.fromEntries(Object.entries(menu).filter(([d]) => d >= addDays(today, -28)));

const LIQ = /^(Milch|Kakaomilch|Sojadrink)/;
const amount = (g, piece, liq) => (liq ? `${(Math.ceil(g / 100) / 10).toLocaleString('de-DE')} l` : piece ? `${Math.max(1, Math.ceil(g / piece - 0.1))} Stück` : g >= 1000 ? `${(Math.ceil(g / 100) / 10).toLocaleString('de-DE')} kg` : `${Math.ceil(g / 10) * 10} g`);
// Alles aus dem Plan an diesen Tagen, gleiche Zutaten zusammengezählt
export function shopping(menu, days, persons = 1) {
  const sum = new Map();
  for (const d of days) for (const m of Object.values(menu[d] || {})) for (const i of m.items) {
    const b = BUY[i.name], name = b ? b[0] || i.name : i.name, x = sum.get(name) || { name, g: 0, group: b ? b[2] : 4, piece: b?.[3] }; x.g += i.g * (b ? b[1] : 1) * persons; sum.set(name, x);
  }
  return [...sum.values()].sort((a, b) => a.group - b.group || a.name.localeCompare(b.name, 'de')).map((x) => { const how = /öl$/i.test(x.name) && x.g < 100 ? 'etwas' : amount(x.g, x.piece, LIQ.test(x.name)); return { ...x, how, key: x.name.replace(/\|/g, '/') }; });
}
// Haken der Einkaufsliste: „Zeitraum|Zutat|Gramm“. Er gilt nur in seinem Zeitraum (Woche oder Tag) und nur, solange nicht mehr gebraucht wird als gekauft.
export const bought = (ok, spans, x) => ok.some((s) => { const p = s.split('|'); return p.length === 3 && spans.includes(p[0]) && p[1] === x.key && +p[2] >= Math.round(x.g); });
export const buy = (ok, spans, x, on) => { const l = ok.filter((s) => { const p = s.split('|'); return !(p.length === 3 && spans.includes(p[0]) && p[1] === x.key); }); return on ? [...l, `${spans[0]}|${x.key}|${Math.round(x.g)}`].slice(-400) : l; };
