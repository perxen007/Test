// Feste Rezeptsammlung (kostenlos, offline) und Auswahl passend zum Tag. Ohne DOM – läuft auch in Node (Tests).
// Mengen für eine Portion, Nährwerte aus dem Grundsortiment (foods.js).
import { BASE, norm } from './foods.js';
import { total } from './calc.js';

export const ALLERGENS = { gluten: 'Gluten', milch: 'Milch / Laktose', ei: 'Ei', nuss: 'Nüsse', erdnuss: 'Erdnuss', soja: 'Soja', fisch: 'Fisch', sesam: 'Sesam' };
export const DIETS = { alles: 'Alles', schwein: 'Kein Schweinefleisch', veggie: 'Vegetarisch', vegan: 'Vegan' };
// Jede verwendete Zutat steht hier: [Allergene, Art]; Art: f Fleisch, s Schwein, m Fisch, t tierisch (Milch, Ei, Honig), - pflanzlich
export const INGR = {
  'Haferflocken': ['gluten', '-'], 'Vollkornbrot': ['gluten', '-'], 'Wrap, Weizentortilla': ['gluten', '-'], 'Nudeln, roh': ['gluten', '-'], 'Couscous, gekocht': ['gluten', '-'], 'Gnocchi, gekocht': ['gluten ei', '-'], 'Brötchen': ['gluten milch', '-'], 'Müsli mit Früchten': ['gluten nuss', '-'], 'Reiswaffel': ['', '-'],
  'Reis, roh': ['', '-'], 'Quinoa, gekocht': ['', '-'], 'Kartoffeln, gekocht': ['', '-'], 'Süßkartoffel, gegart': ['', '-'],
  'Kuhmilch 1,5 %': ['milch', 't'], 'Kakao mit Milch': ['milch', 't'], 'Naturjoghurt 3,5 %': ['milch', 't'], 'Skyr, natur': ['milch', 't'], 'Magerquark': ['milch', 't'], 'Speisequark 20 %': ['milch', 't'], 'Hüttenkäse': ['milch', 't'], 'Gouda': ['milch', 't'], 'Mozzarella': ['milch', 't'], 'Feta': ['milch', 't'], 'Parmesan': ['milch', 't'], 'Frischkäse': ['milch', 't'],
  'Hühnerei': ['ei', 't'], 'Honig': ['', 't'], 'Sojadrink mit Kalzium': ['soja', '-'], 'Tofu, natur': ['soja', '-'],
  'Hähnchenbrust, gegart': ['', 'f'], 'Putenbrust, gegart': ['', 'f'], 'Rinderhack, gegart': ['', 'f'], 'Kochschinken': ['', 's'], 'Lachs, gegart': ['fisch', 'm'], 'Thunfisch in Wasser, Dose': ['fisch', 'm'],
  'Linsen, gekocht': ['', '-'], 'Kichererbsen, gekocht': ['', '-'], 'Kidneybohnen, gekocht': ['', '-'], 'Hummus': ['sesam', '-'], 'Erbsen, gegart': ['', '-'], 'Mais': ['', '-'],
  'Banane': ['', '-'], 'Apfel': ['', '-'], 'Beeren, gemischt': ['', '-'], 'Rosinen': ['', '-'], 'Datteln, getrocknet': ['', '-'],
  'Tomaten': ['', '-'], 'Gurke': ['', '-'], 'Paprika, rot': ['', '-'], 'Karotten': ['', '-'], 'Brokkoli, gegart': ['', '-'], 'Spinat, gegart': ['', '-'], 'Zucchini, gegart': ['', '-'], 'Mischgemüse, gegart': ['', '-'], 'Avocado': ['', '-'],
  'Olivenöl': ['', '-'], 'Rapsöl': ['', '-'], 'Tomatensoße': ['', '-'], 'Pesto': ['milch nuss', 't'], 'Walnüsse': ['nuss', '-'], 'Mandeln': ['nuss', '-'], 'Erdnussbutter': ['erdnuss', '-'], 'Leinsamen, geschrotet': ['', '-'], 'Marmelade': ['', '-'],
};
// [Name, Bereiche (0 Frühstück, 1 Mittag, 2 Abend, 3 Snack), Minuten, Zutaten, Schritte]
const RAW = [
  ['Porridge mit Banane', '0', 10, 'Haferflocken 70, Kuhmilch 1,5 % 250, Banane 120, Honig 10', ['Haferflocken mit Milch und einer Prise Salz aufkochen.', '3–5 Minuten bei kleiner Hitze rühren.', 'Banane in Scheiben und Honig darauf.']],
  ['Porridge mit Apfel und Soja', '0', 12, 'Haferflocken 70, Sojadrink mit Kalzium 250, Apfel 150, Rosinen 20', ['Apfel klein schneiden.', 'Mit Haferflocken, Sojadrink und Rosinen aufkochen.', '5 Minuten köcheln, mit Zimt würzen.']],
  ['Overnight Oats mit Beeren', '0 3', 5, 'Haferflocken 60, Kuhmilch 1,5 % 150, Skyr, natur 150, Beeren, gemischt 125, Honig 10', ['Am Abend alles in einem Glas verrühren.', 'Über Nacht in den Kühlschrank stellen.', 'Morgens Beeren darauf.']],
  ['Brot mit Ei und Tomate', '0 2', 10, 'Vollkornbrot 100, Hühnerei 120, Tomaten 100, Rapsöl 5', ['Eier im Öl braten, bis das Eigelb fest ist.', 'Auf das Brot legen.', 'Mit Tomate, Salz und Pfeffer servieren.']],
  ['Quarkbrötchen mit Marmelade', '0 3', 5, 'Brötchen 100, Magerquark 120, Marmelade 40', ['Brötchen aufschneiden.', 'Quark mit einem Schuss Wasser cremig rühren und verteilen.', 'Marmelade darauf.']],
  ['Müsli mit Joghurt und Apfel', '0 3', 5, 'Müsli mit Früchten 80, Naturjoghurt 3,5 % 200, Apfel 100', ['Apfel klein schneiden.', 'Alles in einer Schüssel mischen.']],
  ['Bananen-Pfannkuchen', '0 3', 15, 'Banane 120, Hühnerei 120, Haferflocken 50, Rapsöl 5, Marmelade 20', ['Banane zerdrücken, mit Ei und Haferflocken verrühren.', 'Kleine Pfannkuchen im Öl von beiden Seiten durchbacken.', 'Mit Marmelade servieren.']],
  ['Nudeln mit Hähnchen und Tomatensoße', '1 2', 20, 'Nudeln, roh 110, Hähnchenbrust, gegart 100, Tomatensoße 180, Parmesan 10', ['Nudeln nach Packung kochen.', 'Hähnchen in Stücken durchbraten, bis innen nichts mehr rosa ist.', 'Soße dazugeben und erhitzen, mit Nudeln und Parmesan mischen.']],
  ['Nudeln mit Linsen-Bolognese', '1 2', 25, 'Nudeln, roh 100, Linsen, gekocht 150, Tomatensoße 180, Karotten 80, Olivenöl 5', ['Karotten fein würfeln und im Öl anbraten.', 'Linsen und Tomatensoße dazu, 10 Minuten köcheln.', 'Mit den gekochten Nudeln servieren.']],
  ['Nudeln mit Pesto und Erbsen', '1 2', 15, 'Nudeln, roh 100, Pesto 30, Erbsen, gegart 150, Hähnchenbrust, gegart 60', ['Nudeln kochen, die Erbsen in den letzten 3 Minuten mitkochen.', 'Hähnchen durchbraten.', 'Alles mit Pesto mischen.']],
  ['Reispfanne mit Pute und Gemüse', '1 2', 25, 'Reis, roh 90, Putenbrust, gegart 120, Mischgemüse, gegart 200, Rapsöl 10', ['Reis kochen.', 'Pute in Streifen durchbraten, Gemüse dazugeben.', 'Reis untermischen und würzen.']],
  ['Reis mit Tofu und Brokkoli', '1 2', 25, 'Reis, roh 90, Tofu, natur 150, Brokkoli, gegart 200, Rapsöl 10', ['Reis kochen.', 'Tofu würfeln und im Öl knusprig braten.', 'Brokkoli 5 Minuten dämpfen und alles mischen.']],
  ['Lachs mit Kartoffeln und Spinat', '1 2', 30, 'Lachs, gegart 130, Kartoffeln, gekocht 300, Spinat, gegart 150, Olivenöl 5', ['Kartoffeln kochen.', 'Lachs im Öl von beiden Seiten durchbraten.', 'Spinat erwärmen und würzen.']],
  ['Wraps mit Bohnen und Käse', '1 2', 15, 'Wrap, Weizentortilla 130, Kidneybohnen, gekocht 130, Mais 60, Paprika, rot 80, Gouda 40', ['Bohnen, Mais und Paprika in der Pfanne erhitzen und würzen.', 'Auf die Wraps geben, Käse darüber.', 'Einrollen und kurz anbraten.']],
  ['Wraps mit Pute und Hummus', '1 2 3', 10, 'Wrap, Weizentortilla 130, Putenbrust, gegart 90, Hummus 50, Gurke 100, Karotten 50', ['Wraps mit Hummus bestreichen.', 'Mit durchgebratener Pute, Gurke und geraspelter Karotte belegen.', 'Fest einrollen, gut zum Mitnehmen.']],
  ['Chili mit Reis', '1 2', 30, 'Rinderhack, gegart 100, Kidneybohnen, gekocht 120, Mais 60, Tomatensoße 150, Reis, roh 80', ['Hackfleisch krümelig durchbraten.', 'Bohnen, Mais und Tomatensoße dazu, 15 Minuten köcheln.', 'Mit Reis servieren.']],
  ['Kichererbsen-Couscous', '1 2', 15, 'Couscous, gekocht 250, Kichererbsen, gekocht 150, Zucchini, gegart 100, Tomaten 100, Olivenöl 10', ['Couscous mit kochendem Wasser übergießen und quellen lassen.', 'Zucchini und Kichererbsen im Öl anbraten.', 'Mit Tomaten und Couscous mischen.']],
  ['Ofenkartoffel mit Kräuterquark', '1 2', 45, 'Kartoffeln, gekocht 400, Speisequark 20 % 200, Gurke 100, Leinsamen, geschrotet 10', ['Kartoffeln in Spalten bei 200 °C etwa 35 Minuten backen.', 'Quark mit Kräutern, Salz und Leinsamen verrühren.', 'Mit Gurke servieren.']],
  ['Gnocchi mit Tomate und Mozzarella', '1 2', 20, 'Gnocchi, gekocht 300, Tomatensoße 150, Mozzarella 80, Spinat, gegart 80', ['Gnocchi nach Packung garen.', 'Soße und Spinat erhitzen.', 'Mozzarella darauf schmelzen lassen.']],
  ['Quinoa-Schale mit Süßkartoffel', '1 2', 30, 'Quinoa, gekocht 220, Süßkartoffel, gegart 200, Kichererbsen, gekocht 120, Avocado 40, Paprika, rot 80', ['Süßkartoffel würfeln und 25 Minuten im Ofen backen.', 'Quinoa kochen.', 'Alles in einer Schale anrichten.']],
  ['Thunfisch-Brot mit Hüttenkäse', '1 2 3', 10, 'Vollkornbrot 120, Thunfisch in Wasser, Dose 80, Hüttenkäse 80, Gurke 80', ['Thunfisch abtropfen und mit Hüttenkäse mischen.', 'Auf das Brot geben.', 'Mit Gurke belegen.']],
  ['Milchreis mit Beeren', '1 2 3', 35, 'Reis, roh 80, Kuhmilch 1,5 % 400, Beeren, gemischt 125, Honig 10', ['Am besten Milchreis nehmen und mit der Milch aufkochen.', '30 Minuten bei kleiner Hitze quellen lassen, öfter umrühren.', 'Mit Beeren und Honig servieren.']],
  ['Belegtes Brötchen mit Schinken', '0 3', 5, 'Brötchen 100, Kochschinken 50, Frischkäse 20, Tomaten 60', ['Brötchen mit Frischkäse bestreichen.', 'Mit Schinken und Tomate belegen.']],
  ['Bananen-Kakao-Shake', '3', 5, 'Kakao mit Milch 300, Banane 120, Haferflocken 20', ['Alles fein pürieren.', 'Gut direkt nach dem Training.']],
  ['Quark mit Beeren und Nüssen', '3 0', 5, 'Magerquark 200, Beeren, gemischt 125, Walnüsse 15, Honig 10', ['Quark cremig rühren.', 'Beeren, Nüsse und Honig darauf.']],
  ['Reiswaffeln mit Banane', '3', 3, 'Reiswaffel 32, Banane 120, Honig 15', ['Banane in Scheiben auf die Reiswaffeln legen.', 'Etwas Honig darüber. Leicht verdaulich, gut kurz vor dem Training.']],
  ['Erdnuss-Bananen-Brot', '3 0', 5, 'Vollkornbrot 80, Erdnussbutter 25, Banane 100', ['Brot mit Erdnussbutter bestreichen.', 'Mit Bananenscheiben belegen.']],
  ['Dattel-Hafer-Kugeln', '3', 15, 'Datteln, getrocknet 40, Haferflocken 30, Mandeln 10', ['Datteln kurz in warmem Wasser einweichen.', 'Mit Haferflocken und Mandeln fein mixen.', 'Kugeln formen, 1 Stunde kühlen. Gut für die Bordtasche.']],
  ['Nudelsalat mit Erbsen und Feta', '1 2', 20, 'Nudeln, roh 100, Erbsen, gegart 80, Tomaten 100, Feta 50, Olivenöl 10', ['Nudeln und Erbsen kochen, kalt abspülen und abtropfen lassen.', 'Mit Tomaten, Feta, Öl, Salz und etwas Essig mischen.', 'In eine Dose füllen und bis zur Abfahrt in den Kühlschrank stellen.']],
  ['Reissalat mit Mais und Kidneybohnen', '1 2', 25, 'Reis, roh 90, Kidneybohnen, gekocht 120, Mais 80, Paprika, rot 80, Olivenöl 10', ['Reis kochen, flach ausbreiten und schnell abkühlen lassen.', 'Mit Bohnen, Mais, Paprika, Öl, Salz und etwas Essig mischen.', 'In eine Dose füllen, gleich in den Kühlschrank stellen und am nächsten Tag essen.']],
  ['Käsebrot mit Gurke', '1 3', 5, 'Vollkornbrot 120, Gouda 50, Gurke 80', ['Brot mit Käse und Gurkenscheiben belegen.', 'Zusammenklappen und in eine Dose legen.']],
  ['Hummusbrot mit Karotten', '1 3', 5, 'Vollkornbrot 120, Hummus 60, Karotten 100', ['Brot mit Hummus bestreichen und zusammenklappen.', 'Karotten in Stifte schneiden und dazu einpacken.']],
  ['Reiswaffeln, Datteln und Banane', '3', 3, 'Reiswaffel 32, Datteln, getrocknet 30, Banane 120', ['Alles einpacken, die Banane am besten in einer festen Dose.', 'Braucht keine Kühlung.']],
  ['Mandeln, Rosinen und Apfel', '3', 3, 'Mandeln 25, Rosinen 30, Apfel 150', ['Mandeln und Rosinen in einer kleinen Dose mischen.', 'Mit dem Apfel einpacken. Braucht keine Kühlung.']],
];
// Lässt sich gut einpacken und kalt essen (Reisetag)
const GO = new Set(['Overnight Oats mit Beeren', 'Wraps mit Pute und Hummus', 'Kichererbsen-Couscous', 'Thunfisch-Brot mit Hüttenkäse', 'Belegtes Brötchen mit Schinken', 'Erdnuss-Bananen-Brot', 'Dattel-Hafer-Kugeln', 'Nudelsalat mit Erbsen und Feta', 'Reissalat mit Mais und Kidneybohnen', 'Käsebrot mit Gurke', 'Hummusbrot mit Karotten', 'Reiswaffeln, Datteln und Banane', 'Mandeln, Rosinen und Apfel']);
export const isGo = (name) => GO.has(name);
const byName = new Map(BASE.map((f) => [f.name, f]));
function parse(s) { // „Name Menge, Name Menge“ – Namen dürfen selbst Kommas und Zahlen enthalten
  const out = []; let rest = s;
  while (rest) { const n = Object.keys(INGR).filter((k) => rest.startsWith(k + ' ')).sort((a, b) => b.length - a.length)[0], m = n && rest.slice(n.length).match(/^ (\d+)(?:, |$)/); if (!m || !byName.has(n)) throw new Error('Zutat unbekannt: ' + rest); const f = byName.get(n); out.push({ name: n, g: +m[1], n: f.n, fid: f.id, src: f.src }); rest = rest.slice(n.length + m[0].length); }
  return out;
}
export const RECIPES = RAW.map(([name, k, min, z, steps], i) => { const items = parse(z), t = total(items); return { id: 'v' + i, name, go: GO.has(name), kinds: k.split(' ').map(Number), min, items, steps, sum: { kcal: t.kcal, p: t.p, c: t.c, f: t.f, fib: t.fib }, allergens: [...new Set(items.flatMap((x) => INGR[x.name][0].split(' ').filter(Boolean)))], kinds_: items.map((x) => INGR[x.name][1]).join('') }; });

export function allowed(r, { diet = 'alles', allergy = [], dislike = '' } = {}) {
  if (r.allergens.some((a) => allergy.includes(a))) return false;
  if (diet === 'schwein' && /s/.test(r.kinds_) || diet === 'veggie' && /[fsm]/.test(r.kinds_) || diet === 'vegan' && /[fsmt]/.test(r.kinds_)) return false;
  const txt = norm([r.name, ...r.items.map((i) => i.name)].join(' ')); return !wishes(dislike).some(({ w, al }) => (al ? r.allergens.includes(al) : false) || (/^fleisch/.test(w) && /[fs]/.test(r.kinds_)) || (/^kaes/.test(w) && CHEESE.test(txt)) || hasWord(w, txt));
}
// Freitext „Mag ich nicht / weitere Allergien“: { t: Text, w: Wortstamm, al: gemeinte Allergie }. „Nüsse“ muss auch Mandeln treffen, „Eier“ auch Hühnerei.
const MEANT = [['erdnuss', /^erdnuss|^erdnuess/], ['nuss', /^(nuss|nuess|schalenfr)/], ['ei', /^(ei|eier|huehnerei(er)?|vollei)$/], ['milch', /^(milch|kuhmilch|laktose?|lactose?)/], ['gluten', /^(gluten|weizen|getreide|zoeliakie)/], ['fisch', /^fisch/], ['soja', /^soja/], ['sesam', /^sesam/]];
const CHEESE = /kaes|gouda|mozzarella|feta|parmesan|emmentaler/;
const words = (s) => String(s || '').split(/[,;\n]| und /).map(norm).filter((w) => w.length > 1).map((w) => (w.length > 4 ? w.replace(/(en|n|e)$/, '') : w));
const wishes = (s) => String(s || '').split(/[,;/\n]| und | oder /).map((t) => [t.trim(), norm(t).replace(/^(kein(e|en)?|ohne|nicht) /, '')]).filter(([, w]) => w.length > 1).map(([t, w]) => ({ t, w: w.length > 4 ? w.replace(/(en|n|e)$/, '') : w, al: MEANT.find(([, re]) => re.test(w))?.[0] }));
const one = (t) => t.replace(/nuess/g, 'nuss'), hasWord = (w, t) => (w.length < 4 ? t.split(' ').includes(w) : one(t).includes(one(w))); // kurze Wörter nur ganz: „Ei“ steckt sonst in „Reis“

// Produkt aus der Barcode-Datenbank gegen die eigenen Angaben prüfen. hit = enthalten, trace = Spuren, known = Angaben vorhanden (null: Lebensmittel ohne solche Daten)
// Die Kennzeichen der Datenbank sind lückenhaft, deshalb zählt auch die Zutatenliste. Im Zweifel lieber einmal zu viel warnen.
const IN_TEXT = { gluten: /gluten|weizen|roggen|gerste|dinkel|hafer|gruenkern|\bemmer|einkorn|kamut|couscous|bulgur|seitan|wheat|barley|\brye\b|\boats?\b/, milch: /milch|laktose|lactose|molke|sahne|joghurt|quark|kaese|kasein|casein|butter|skyr|kefir|mozzarella|parmesan|gouda|emmentaler|\bfeta\b|ricotta|mascarpone|\bmilk|whey|cream|cheese/, ei: /\bei(er|es|weiss|klar|gelb)?\b|eier|\bvollei|eigelb|eiweisspulver|\beggs?\b/, nuss: /nuss|nuess|mandel|cashew|pistazi|marzipan|nougat|\bpekan|macadamia|\bnuts?\b|hazelnut|almond|walnut/, erdnuss: /erdnuss|erdnuess|peanut/, soja: /soja|tofu|tempeh|edamame|\bsoy/, fisch: /fisch|lachs|hering|makrele|kabeljau|forelle|sardine|seelachs|sardelle|anchovi|\bfish/, sesam: /sesam|tahin|hummus/ };
const sure = (t) => norm(t).replace(/\b\w*frei(e[rsnm]?)?\b/g, ' ').replace(/\b(ohne|without) \w+/g, ' ');
const plain = (t) => sure(t).replace(/buchweizen|kokosnuss|kokosnuess|muskatnuss|milchsaeure|kakaobutter|cocoa butter|sheabutter|(hafer|soja|mandel|kokos|reis)milch/g, (m) => ({ hafermilch: 'hafer', sojamilch: 'soja', mandelmilch: 'mandel' })[m] || ' ');
const cut = (t, f = plain) => { const x = f(t), i = x.search(/(kann|koennen|may)( \w+){0,3} (spuren|traces|contain)|spuren (von|an)/); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i)]; };
const inTxt = (k, t) => IN_TEXT[k].test(k === 'nuss' ? t.replace(/erdnuss|erdnuess|peanut/g, ' ') : t);
export function allergyCheck(f, { allergy = [], dislike = '' } = {}) {
  if (!Array.isArray(f.al)) return { known: null, hit: [], trace: [], has: [] };
  const name = (k) => ALLERGENS[k] || k, [ing, may] = cut(f.ing || ''), text = `${plain(f.name)} ${ing} ${f.al.map((k) => norm(name(k))).join(' ')}`, soft = `${may} ${(f.tr || []).map((k) => norm(name(k))).join(' ')}`;
  const own = wishes(dislike).map(({ t, w, al }) => [t, w, al]), [ing2, may2] = cut(f.ing || '', sure), has = (w, al, t, raw) => hasWord(w, al ? t : `${t} ${raw}`) || (!!al && inTxt(al, t)); // „Kokosnuss“ oder „Buchweizen“ stehen nur im ungekürzten Text
  const hit = [...new Set([...allergy.filter((k) => f.al.includes(k) || inTxt(k, `${plain(f.name)} ${ing}`)).map(name), ...own.filter(([, w, al]) => has(w, al, text, `${sure(f.name)} ${ing2}`)).map(([l]) => l)])];
  const trace = [...new Set([...allergy.filter((k) => (f.tr || []).includes(k) || inTxt(k, may)).map(name), ...own.filter(([, w, al]) => has(w, al, soft, may2)).map(([l]) => l)])].filter((x) => !hit.includes(x));
  return { known: !!f.alk, has: f.al.map(name), hit, trace };
}

// Allergene eines eigenen Rezepts aus seinen Zutaten. Lose Lebensmittel haben keine Zutatenliste, deshalb zählen auch typische Fertiggerichte.
const WHOLE = { gluten: /brot|broet|toast|brezel|croissant|nudel|pasta|spaghetti|cornflakes|muesli|keks|kuchen|pizza|paniert|staebchen|burger|doener|lasagne|mehl|griess/, milch: /pizza|lasagne|schokolade|eiscreme|pueree|kuchen|keks|croissant|burger/, ei: /kuchen|mayonnaise|omelett|lasagne/, nuss: /studentenfutter/ };
export function allergensOf(items) {
  const one = (i) => { if (INGR[i.name]) return INGR[i.name][0].split(' ').filter(Boolean); const t = plain(i.name), w = t.replace(/(reis|mais|glas|buchweizen|kichererbsen|linsen|mandel|kokos)(nudel|mehl|griess|brot)\w*/g, ' '), gf = /glutenfrei/.test(norm(i.name)); return Object.keys(ALLERGENS).filter((k) => i.al?.includes(k) || (!(k === 'gluten' && gf) && (inTxt(k, t) || WHOLE[k]?.test(w)))); };
  return Object.keys(ALLERGENS).filter((k) => items.some((i) => one(i).includes(k)));
}
export const disliked = (r, dislike) => { const txt = norm(r.items.map((i) => i.name).join(' ')), al = allergensOf(r.items); return wishes(dislike).some((x) => al.includes(x.al) || hasWord(x.w, txt)); };

// Wie viel dieser Bereich vom Rest des Tages abdecken sollte
export const SHARE = [0.25, 0.3, 0.3, 0.15];
export function mealTarget(need, eaten, kind, doneKinds = []) {
  const open = [0, 1, 2, 3].filter((k) => k === kind || (k > kind || kind === 3) && !doneKinds.includes(k)).reduce((s, k) => s + SHARE[k], 0), lim = (x, full) => Math.min(full * SHARE[kind] * 1.5, Math.max(full * SHARE[kind] * 0.7, x));
  const f = SHARE[kind] / open; // nie sehr kleine Portionen vorschlagen, auch wenn schon viel gegessen wurde
  return { kcal: lim((need.kcal - eaten.kcal) * f, need.kcal), p: lim((need.p - eaten.p) * f, need.p), c: lim((need.c - eaten.c) * f, need.c) };
}
export const portion = (r, kcal) => Math.min(1.75, Math.max(0.75, Math.round(kcal / r.sum.kcal * 4) / 4)); // Portionsgröße in Viertelschritten
// when: 'before' = Training in den nächsten Stunden (fettarm, wenig Ballaststoffe), 'after' = danach (Kohlenhydrate + Protein)
export function suggest({ kind, target, when = null, maxMin = 0, have = '', prefs = {}, go = false }, list = RECIPES) {
  const h = words(have), out = [];
  for (const r of list) {
    if (!r.kinds.includes(kind) || (maxMin && r.min > maxMin) || !allowed(r, prefs)) continue;
    const s = portion(r, target.kcal), k = r.sum.kcal * s, p = r.sum.p * s, c = r.sum.c * s, fatE = r.sum.f * 9 / r.sum.kcal;
    let x = Math.abs(k - target.kcal) / target.kcal + 0.7 * Math.max(0, target.p - p) / target.p + 0.7 * Math.max(0, target.c - c) / target.c;
    if (when === 'before') x += Math.max(0, fatE - 0.2) * 3 + Math.max(0, r.sum.fib * s - 8) * 0.05;
    if (when === 'after') x += Math.max(0, 20 - p) * 0.04;
    const txt = norm(r.items.map((i) => i.name).join(' ')), hits = h.filter((w) => txt.includes(w)).length; x -= hits * 0.5;
    out.push({ r, scale: s, score: x, hits, sum: { kcal: k, p, c, f: r.sum.f * s } });
  }
  return out.sort((a, b) => (go ? b.r.go - a.r.go : 0) || a.score - b.score); // Reisetag: Gerichte zum Mitnehmen zuerst
}
export const scaled = (r, s) => r.items.map((i) => ({ ...i, g: Math.max(1, i.g * s >= 20 ? Math.round(i.g * s / 5) * 5 : Math.round(i.g * s)) }));

// Suchwort für eine Rezept-Website: was vom Tagesbedarf am meisten fehlt, dazu Ernährungsweise und die erste vorhandene Zutat
export function webQuery({ need, eaten, kind, when = null, have = '', diet = 'alles' }) {
  const miss = (k) => 1 - eaten[k] / need[k], p = miss('p'), c = miss('c'), less = Math.max(p, c) < 0.05 ? null : when === 'before' ? 'c' : when === 'after' || p >= c ? 'p' : 'c';
  const word = less === 'p' ? 'proteinreich' : less === 'c' ? ['Haferflocken', 'Nudeln', 'Nudeln', 'Banane'][kind] : ['Frühstück', 'Mittagessen', 'Abendessen', 'Snack'][kind];
  const first = String(have).split(/[,;\n]| und /)[0].trim().slice(0, 40);
  return { less, q: [diet === 'vegan' || diet === 'veggie' ? DIETS[diet].toLowerCase() : '', less === 'c' && first ? '' : word, first].filter(Boolean).join(' ') };
}
export const WEB = { chefkoch: ['Bei Chefkoch suchen', (q) => `https://www.chefkoch.de/rs/s0/${encodeURIComponent(q.replace(/[/\\]/g, ' ').trim())}/Rezepte.html`], google: ['Im ganzen Internet suchen', (q) => `https://www.google.com/search?q=${encodeURIComponent(`${q.trim()} Rezept`)}`] };
