// Lebensmittel: Grundsortiment (gerundete Richtwerte je 100 g essbarer Anteil), Suche, Import der offiziellen BLS-Tabelle.
// Ohne DOM – läuft auch in Node (Tests).
import { readXlsx } from './xlsx.js';
import { NUTR } from './calc.js';

const COLS = ['kcal', 'p', 'c', 'f', 'fib', 'ca', 'fe', 'mg', 'zn', 'k', 'vd', 'b12', 'fol', 'vc'];
// Name | übliche Portion (g) | Werte in der Reihenfolge von COLS | weitere Suchwörter
const RAW = `
Haferflocken|60|370 13 59 7 10 43 4.4 130 3.6 400 0 0 40 0|müsli porridge oats
Müsli mit Früchten|60|360 10 62 7 8 50 3.5 100 2.3 420 0 0 40 1|früchtemüsli
Cornflakes|40|375 7 83 1 3 5 1.5 15 0.3 100 0 0 10 0|frühstücksflocken
Knuspermüsli|60|440 9 64 16 7 45 3.2 90 2 350 0 0 25 0|granola crunchy
Vollkornbrot|50|215 7 39 1.5 8 25 2.2 55 1.3 250 0 0 25 0|brot roggen
Mischbrot|50|235 7 47 1.2 5 20 1.5 27 0.9 170 0 0 20 0|graubrot bauernbrot
Weißbrot, Toast|30|260 8 49 3.5 3 25 1 20 0.6 120 0 0 22 0|toastbrot baguette
Brötchen|50|270 9 54 1.5 3 22 1.2 25 0.7 125 0 0 25 0|semmel weggli schrippe
Vollkornbrötchen|60|245 9 43 2.5 7 28 2.3 60 1.5 240 0 0 30 0|semmel
Laugenbrezel|80|280 9 54 3 3 25 1.2 22 0.7 120 0 0 20 0|breze laugenstange
Croissant|60|410 8 45 22 2.5 40 1 18 0.6 120 0.4 0.1 25 0|gipfeli
Reiswaffel|8|385 8 82 3 3.5 10 1.3 130 2.5 260 0 0 20 0|
Knäckebrot|12|335 10 65 1.7 15 40 3.5 95 2.8 430 0 0 40 0|
Wrap, Weizentortilla|60|305 8 51 7 3 90 1.6 22 0.6 140 0 0 20 0|fladen
Nudeln, gekocht|250|150 5.3 30 0.9 1.8 8 0.6 20 0.6 45 0 0 7 0|pasta spaghetti teigwaren penne
Vollkornnudeln, gekocht|250|140 5.8 26 1.2 4.5 15 1.4 42 1 90 0 0 12 0|pasta spaghetti
Nudeln, roh|100|355 12.5 71 1.7 3.5 22 1.5 50 1.4 220 0 0 20 0|pasta spaghetti trocken
Reis, gekocht|200|130 2.7 28 0.3 0.4 6 0.3 12 0.5 35 0 0 3 0|weißer basmati
Vollkornreis, gekocht|200|125 2.8 25 1 1.8 8 0.5 42 0.7 80 0 0 5 0|naturreis
Reis, roh|70|350 7 78 0.7 1.4 9 0.8 32 1.4 105 0 0 12 0|basmati trocken
Couscous, gekocht|200|125 4 24 0.4 1.6 8 0.5 10 0.4 60 0 0 10 0|
Quinoa, gekocht|180|120 4.4 20 1.9 2.8 17 1.5 64 1.1 172 0 0 42 0|
Kartoffeln, gekocht|250|73 2 15 0.1 2 8 0.6 21 0.3 380 0 0 15 13|salzkartoffeln pellkartoffeln
Süßkartoffel, gegart|200|86 1.6 18 0.2 3 32 0.7 25 0.3 380 0 0 8 17|
Kartoffelpüree|250|90 2 13 3.3 1.3 25 0.4 17 0.3 280 0.1 0.1 12 8|kartoffelbrei stock
Pommes frites|150|290 3.8 36 14 3.5 13 0.9 30 0.5 580 0 0 25 9|fritten
Gnocchi, gekocht|250|160 4 33 0.7 2 10 0.6 15 0.3 180 0 0 12 3|
Kuhmilch 3,5 %|200|65 3.4 4.8 3.5 0 120 0.05 12 0.4 150 0.1 0.4 8 1|vollmilch
Kuhmilch 1,5 %|200|47 3.4 4.9 1.5 0 122 0.05 12 0.4 152 0 0.4 8 1|fettarme milch
Kakao mit Milch|250|85 3.5 11 3.2 0.7 115 0.4 22 0.5 190 0.1 0.4 8 1|schokomilch trinkschokolade
Haferdrink, ungesüßt|200|45 0.8 7 1.4 0.8 10 0.2 6 0.1 40 0 0 5 0|hafermilch pflanzendrink
Haferdrink mit Kalzium|200|45 0.8 7 1.4 0.8 120 0.2 6 0.1 40 0.8 0.4 5 0|hafermilch pflanzendrink angereichert
Sojadrink mit Kalzium|200|40 3.3 2.5 1.8 0.6 120 0.5 18 0.3 130 0.8 0.4 15 0|sojamilch pflanzendrink angereichert
Naturjoghurt 3,5 %|150|68 3.8 4.5 3.7 0 125 0.05 12 0.4 160 0.1 0.4 12 1|jogurt
Fruchtjoghurt|150|98 3.5 14 2.8 0.4 110 0.1 12 0.4 150 0.1 0.3 10 1|jogurt
Skyr, natur|150|63 11 4 0.2 0 125 0.1 11 0.5 140 0 0.5 12 0|
Magerquark|150|68 12 4 0.3 0 92 0.1 11 0.5 125 0 0.8 16 0|topfen
Speisequark 20 %|150|102 11 3.3 4.7 0 90 0.1 11 0.5 120 0.1 0.8 16 0|topfen
Hüttenkäse|100|98 12.5 3 4.2 0 80 0.1 9 0.5 95 0.1 0.8 15 0|körniger frischkäse
Gouda|30|355 25 0 28 0 800 0.3 30 3.9 80 0.9 1.7 20 0|käse schnittkäse
Emmentaler|30|385 28 0 30 0 1030 0.3 35 4.6 95 1 3 9 0|käse bergkäse
Mozzarella|60|250 18.5 1 19 0 500 0.2 20 2.7 70 0.3 1.8 9 0|käse
Feta|50|270 16 0.8 22 0 480 0.4 20 2.7 80 0.4 1.6 25 0|schafskäse hirtenkäse
Parmesan|15|395 35 0.1 28 0 1180 0.8 43 4 100 0.6 2 7 0|käse reibekäse
Frischkäse|30|255 6 3.5 24 0 90 0.1 8 0.5 110 0.4 0.5 14 0|
Butter|10|740 0.7 0.7 82 0 15 0.05 2 0.1 20 1.2 0.1 2 0|
Sahne 30 %|30|295 2.4 3.3 30 0 80 0.05 9 0.3 110 1 0.4 4 1|rahm schlagsahne
Hühnerei|60|140 12.5 0.7 10 0 53 1.9 12 1.4 140 2.9 1.9 65 0|ei eier rührei spiegelei gekocht
Hähnchenbrust, gegart|150|155 31 0 3 0 10 0.8 32 1 300 0.1 0.4 6 0|huhn poulet pute
Putenbrust, gegart|150|150 30 0 2.5 0 11 0.9 32 1.7 330 0.1 1 8 0|truthahn
Hähnchenschenkel mit Haut, gegart|150|230 25 0 14.5 0 12 1.2 24 2.4 240 0.2 0.4 7 0|huhn poulet
Rindfleisch, mager, gegart|150|190 30 0 7.5 0 8 2.9 25 5.5 330 0.1 2.4 8 0|steak rind
Hackfleisch gemischt, gegart|125|260 24 0 18 0 12 2 21 4.5 290 0.3 2 7 0|hack faschiertes bolognese
Rinderhack, gegart|125|245 25 0 16 0 15 2.5 21 5.7 310 0.1 2.6 8 0|hack burger patty
Schweinefilet, gegart|150|160 30 0 4 0 8 1.3 30 2.8 400 0.3 0.8 6 0|schwein lende
Schnitzel, paniert|150|245 20 13 12.5 0.8 20 1.2 25 2 310 0.3 0.7 12 0|wiener
Kochschinken|30|110 20 1 3 0 8 0.8 20 2 290 0.5 0.5 3 0|schinken aufschnitt
Salami|20|380 20 1 33 0 15 1.5 18 3 260 0.5 1.5 4 0|wurst
Bratwurst|120|290 13 1.5 26 0 12 1 18 2 220 0.4 1 4 0|wurst
Wiener Würstchen|100|280 13 1 25 0 10 1.1 14 1.8 190 0.3 1 4 0|wurst frankfurter
Lachs, gegart|150|205 23 0 12.5 0 12 0.5 30 0.6 400 11 4 25 1|fisch
Räucherlachs|50|180 21 0.5 10.5 0 12 0.5 28 0.5 390 8 4 10 0|fisch
Thunfisch in Wasser, Dose|100|110 25 0 0.9 0 12 1.2 28 0.7 230 2 2.5 4 0|fisch
Kabeljau, gegart|150|95 21 0 0.9 0 18 0.3 30 0.5 380 1.2 1.6 12 1|dorsch fisch
Fischstäbchen|150|215 13 20 9 1 20 0.6 24 0.4 240 0.6 1.1 15 0|fisch
Hering, Makrele|100|230 18 0 17.5 0 25 1.2 30 0.8 330 14 9 6 0|fisch
Garnelen, gegart|100|95 21 0.5 1 0 65 0.8 38 1.5 230 0.2 1.5 12 1|shrimps crevetten
Tofu, natur|100|125 13.5 1.5 7.5 1 200 2.7 60 1.2 150 0 0 25 0|soja
Linsen, gekocht|180|115 9 17 0.5 8 20 3 35 1.2 340 0 0 100 1|hülsenfrüchte
Kichererbsen, gekocht|150|140 7.5 20 2.6 7 45 2.4 40 1.2 240 0 0 100 1|hülsenfrüchte
Kidneybohnen, gekocht|150|115 8 17 0.6 7 35 2.3 40 0.9 370 0 0 75 1|bohnen
Hummus|50|270 7.5 13 20 6 45 2.3 60 1.5 220 0 0 60 1|kichererbsen
Erbsen, gegart|150|80 5.5 11 0.5 5 25 1.6 33 1 230 0 0 60 15|gemüse
Banane|120|93 1.1 20 0.2 2 7 0.4 30 0.2 370 0 0 15 10|obst
Apfel|150|55 0.3 12 0.2 2.2 6 0.2 5 0 115 0 0 4 10|obst
Birne|150|56 0.5 12.5 0.3 3 9 0.2 7 0.2 115 0 0 12 5|obst
Orange|150|46 1 8.5 0.2 2 42 0.2 12 0.1 170 0 0 32 50|obst apfelsine mandarine
Kiwi|80|58 1 10 0.6 2.8 35 0.5 18 0.1 300 0 0 25 80|obst
Trauben|125|70 0.7 15.5 0.3 1.2 14 0.4 8 0.1 195 0 0 5 4|obst
Beeren, gemischt|125|45 1 7 0.5 4.5 25 0.7 20 0.2 160 0 0 25 35|heidelbeeren himbeeren obst
Erdbeeren|150|33 0.8 5.8 0.4 1.7 20 0.5 14 0.2 160 0 0 45 58|obst
Datteln, getrocknet|30|290 2.2 66 0.4 8 50 1.5 50 0.4 680 0 0 18 1|trockenobst
Rosinen|30|305 2.7 70 0.5 5 50 2 32 0.2 770 0 0 8 1|trockenobst
Avocado|80|140 1.8 1.5 13 6 11 0.5 27 0.6 480 0 0 60 9|
Tomaten|100|19 0.9 2.8 0.2 1.2 9 0.3 11 0.1 235 0 0 25 19|gemüse
Gurke|100|13 0.6 1.9 0.2 0.6 15 0.2 9 0.2 165 0 0 15 7|gemüse
Paprika, rot|100|37 1.1 6 0.4 3 9 0.4 13 0.2 230 0 0 55 130|gemüse
Karotten|100|35 0.9 6 0.2 3 33 0.4 12 0.3 310 0 0 20 6|möhren rüebli gemüse
Brokkoli, gegart|150|30 3 2.8 0.3 3 55 0.8 20 0.5 260 0 0 65 60|gemüse
Spinat, gegart|150|24 3 1 0.5 2.6 120 3 60 0.6 430 0 0 100 20|blattspinat gemüse
Blattsalat|60|14 1.2 1.2 0.2 1.4 30 0.7 11 0.3 230 0 0 60 12|kopfsalat gemüse
Zucchini, gegart|150|20 1.6 2 0.3 1.1 28 0.8 20 0.3 190 0 0 30 14|gemüse
Mais|100|90 3 16 1.4 2.8 4 0.5 25 0.6 240 0 0 35 7|gemüse
Champignons|100|20 2.7 0.6 0.3 2 8 0.9 12 0.5 390 1.5 0 25 4|pilze
Mischgemüse, gegart|150|50 2.7 7 0.4 3.5 30 0.8 20 0.4 190 0 0 40 12|gemüsepfanne
Olivenöl|10|884 0 0 100 0 1 0.3 0 0 1 0 0 0 0|öl
Rapsöl|10|884 0 0 100 0 1 0.1 0 0 1 0 0 0 0|öl sonnenblumenöl
Mandeln|25|610 24 6 53 11 250 4 220 3.3 740 0 0 45 1|nüsse
Walnüsse|25|690 15.5 8 65 6 90 2.6 145 2.8 510 0 0 75 2|nüsse baumnüsse
Cashewkerne|25|590 18 29 46 3.5 40 6.3 280 5.5 630 0 0 25 0|nüsse
Studentenfutter|40|480 13 40 29 6 80 2.6 125 2 620 0 0 35 1|nüsse trail mix
Erdnussbutter|20|620 24 14 50 7 45 1.9 165 2.9 640 0 0 80 0|erdnussmus
Sonnenblumenkerne|20|600 22 12 51 7 100 6 390 5.5 700 0 0 120 1|kerne
Leinsamen, geschrotet|15|500 22 5 37 23 230 8 350 5 700 0 0 90 1|
Honig|20|325 0.4 81 0 0 5 0.4 3 0.2 45 0 0 2 1|
Marmelade|20|255 0.4 62 0.1 1 12 0.3 6 0.1 70 0 0 3 5|konfitüre
Nuss-Nougat-Creme|20|540 6 57 31 4 100 3 60 1 400 0 0.2 15 0|nutella
Vollmilchschokolade|20|540 7.5 56 31 2.5 215 1.8 65 1.3 420 0.2 0.5 12 0|schoggi
Zartbitterschokolade|20|540 7.5 45 35 9 50 9 160 2.3 600 0 0 15 0|dunkle
Gummibärchen|30|340 6.5 77 0.1 0 5 0.3 3 0.1 10 0 0 0 0|fruchtgummi
Kekse|25|480 6.5 66 21 3 40 1.5 25 0.6 160 0.3 0.1 12 0|gebäck guetzli
Rührkuchen|80|395 6 48 20 1.5 50 1.1 16 0.6 140 0.7 0.3 15 0|kuchen gebäck
Müsliriegel|25|410 6.5 65 13 5 45 2.4 65 1.4 280 0 0 15 0|riegel
Proteinriegel|50|360 32 35 11 6 150 2 60 1.5 300 0 0.3 20 0|eiweißriegel
Molkenprotein, Pulver|30|385 78 7 6 1 500 1.5 90 2 600 0 2 30 0|whey eiweißpulver
Energiegel|40|260 0 65 0 0 3 0 2 0 40 0 0 0 0|gel
Kartoffelchips|40|535 5.5 50 34 4.5 25 1.8 60 1 1200 0 0 45 20|
Eiscreme|100|205 4 24 10.5 0.5 125 0.2 14 0.5 190 0.2 0.4 7 1|eis glace
Pizza Margherita|350|240 10 30 8.5 2 170 1 22 1.3 180 0.1 0.6 25 4|
Pizza Salami|350|260 11 28 11.5 2 150 1.1 22 1.5 200 0.2 0.8 22 4|
Döner Kebab|350|215 12 18 10.5 1.8 45 1.7 22 2 210 0.1 0.9 25 7|kebap
Hamburger|120|250 13 28 10 1.8 60 1.9 22 2.3 210 0.1 1 30 1|burger
Cheeseburger|130|265 14 26 12 1.7 120 1.9 23 2.4 210 0.2 1 28 1|burger
Lasagne|350|145 8 12 7 1.2 100 0.9 18 1.3 200 0.2 0.7 14 4|
Tomatensoße|120|55 1.5 6.5 2.3 1.6 16 0.7 16 0.2 300 0 0 14 10|sugo pasta
Bolognesesoße|150|110 7.5 4.5 6.8 1.2 18 1.2 18 1.6 290 0.1 0.7 14 7|sauce hack
Sahnesoße|80|150 2 6 13 0.3 55 0.2 8 0.3 90 0.4 0.2 6 1|rahmsauce
Pesto|30|450 5 6 45 2 170 1.2 40 1 230 0.1 0.2 15 1|basilikum
Gemüsesuppe|300|35 1.5 5 0.9 1.4 20 0.5 11 0.2 160 0 0 16 6|eintopf minestrone
Linseneintopf|400|80 5 10.5 1.7 3.2 20 1.6 23 0.7 260 0 0 30 3|suppe
Chili con Carne|350|105 8 8.5 3.8 3 28 1.7 24 1.6 320 0 0.6 25 7|eintopf
Reispfanne mit Gemüse und Hähnchen|400|120 8 15 2.8 1.4 18 0.6 19 0.6 190 0 0.1 18 10|wok curry
Pfannkuchen|100|200 7 25 8 1.2 80 1 15 0.7 140 0.7 0.5 25 0|eierkuchen crepe
Ketchup|20|110 1.2 25 0.2 0.8 15 0.5 14 0.2 330 0 0 10 5|soße
Mayonnaise|15|710 1.2 2.5 77 0 12 0.4 3 0.2 20 0.4 0.3 5 0|soße
Zucker|5|400 0 100 0 0 1 0.1 0 0 2 0 0 0 0|
Mineralwasser, kalziumreich|300|0 0 0 0 0 40 0 8 0 1 0 0 0 0|wasser
Wasser|300|0 0 0 0 0 7 0 1 0 0 0 0 0 0|leitungswasser
Apfelschorle|300|26 0.1 6 0 0.1 9 0.1 4 0 60 0 0 1 1|saftschorle
Orangensaft|200|44 0.7 9 0.2 0.3 12 0.2 11 0.1 170 0 0 25 45|saft
Apfelsaft|200|47 0.1 11 0.1 0.1 7 0.2 5 0 110 0 0 1 1|saft
Cola, Limonade|330|42 0 10.5 0 0 4 0 1 0 2 0 0 0 0|softdrink
Isotonisches Sportgetränk|500|25 0 6 0 0 5 0 3 0 15 0 0 0 0|iso
Tee, ungesüßt|250|1 0 0.2 0 0 2 0 1 0 15 0 0 1 0|
Kaffee|150|2 0.2 0.3 0 0 3 0.1 6 0 60 0 0 1 0|
`;
export const BASE = RAW.trim().split('\n').map((l, i) => {
  const [name, portion, vals, alias = ''] = l.split('|'), v = vals.split(' ').map(Number);
  return { id: 'g:' + i, name, portion: +portion, n: Object.fromEntries(COLS.map((k, j) => [k, v[j]])), alias, src: 'Richtwert' };
});

export const norm = (s) => String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const stem = (w) => (w.length > 4 ? w.replace(/(en|er|n|e|s)$/, '') : w);

// Suche: alle Wörter müssen vorkommen; ganzes Wort > Wortanfang > Wortteil; kurze Namen und eigene/oft benutzte zuerst
export function search(list, q, { limit = 30, uses = {} } = {}) {
  const words = norm(q).split(' ').filter(Boolean).map(stem); if (!words.length) return [];
  const out = [];
  for (const f of list) {
    f._n ??= norm(f.name).split(' '); f._a ??= norm(f.alias || '').split(' ');
    let s = 0;
    for (const w of words) {
      const hit = (l) => l.reduce((m, x, i) => Math.max(m, stem(x) === w ? 10 - Math.min(i, 3) : x.startsWith(w) ? 6 - Math.min(i, 2) : x.includes(w) ? 2 : 0), 0);
      const h = Math.max(hit(f._n), hit(f._a) * 0.9); if (!h) { s = 0; break; } s += h;
    }
    if (s) out.push([s - f._n.length * 0.4 + Math.min(4, uses[f.id] || 0) + (f.own ? 4 : f.src === 'Import' ? 0 : 2), f]);
  }
  return out.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length).slice(0, limit).map((x) => x[1]);
}

// Bester Treffer für ein von der KI erkanntes Lebensmittel. Weicht der Brennwert deutlich ab, ist es wohl etwas anderes
// (z. B. Nudeln roh statt gekocht) – dann gelten die Schätzwerte der KI.
export function matchAi(list, query, est) {
  for (const f of search(list, query, { limit: 8 })) {
    const a = f.n.kcal, b = est?.kcal;
    if (a == null) continue;
    if (b == null || Math.abs(a - b) <= Math.max(25, 0.25 * b)) return f;
  }
  return null;
}

// ---- Tabellen-Import (CSV/TSV, z. B. aus der BLS-Excel-Datei gespeichert) ----
export function parseTable(text) {
  text = text.replace(/^\ufeff/, '');
  const first = text.slice(0, text.search(/\r?\n/) < 0 ? undefined : text.search(/\r?\n/)), sep = [';', '\t', ','].map((s) => [first.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const HEAD = { // Spaltenüberschrift → Nährstoff (BLS-Kürzel und ausgeschriebene Namen)
  kcal: /^(enercc|gcal)\b|kcal|kilokalorien/i, p: /^prot(625|cnt)?\b|^(protein|eiwei)/i, c: /^cho(avl)?\b|kohlenhydrate/i, f: /^fat\b|^fett\b/i, fib: /^fib(t|c)?\b|ballaststoff/i, sug: /^sugar\b|^zucker/i, sat: /^fasat\b|gesättigte fetts.*(ges|insg)|^gesättigte/i,
  na: /^na\b|natrium/i, ca: /^ca\b|calcium|kalzium/i, fe: /^fe\b|eisen/i, mg: /^mg\b|magnesium/i, zn: /^zn\b|zink/i, k: /^k\b|kalium/i, vd: /^vitd\b|vitamin d\b/i, b12: /^vitb12\b|vitamin b ?12/i, fol: /^fol(ate)?\b|folat/i, vc: /^vitc\b|vitamin c\b/i,
  va: /^vita\b|vitamin a\b/i, b1: /^thia\b|vitamin b ?1\b|thiamin/i, b2: /^ribf\b|vitamin b ?2\b|riboflavin/i, b6: /^vitb6\b|vitamin b ?6\b/i, ve: /^vite\b|vitamin e\b/i, iod: /^id\b|jod|iod/i, se: /^se\b|selen/i,
};
const numDe = (s) => { s = String(s ?? '').trim(); if (!s) return null; const x = +(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(x) ? x : null; };
// Zeilen einzeln einlesen: add(zelle, anzahl) mit zelle(i) = Text der Spalte i
function reader() {
  let cols = null, factor, nameCol, codeCol; const out = [];
  return {
    add(cell, width) {
      if (!cols) {
        if (width < 5) return; const head = Array.from({ length: width }, (_, i) => cell(i).trim());
        if (!head.some((c) => /lebensmittel|bezeichnung|^name/i.test(c))) return;
        nameCol = head.findIndex((c) => /lebensmittelbez|^bezeichnung|^name|^lebensmittel(?!.*(code|schlüssel))/i.test(c)); codeCol = head.findIndex((c) => /code|schlüssel|^sbls/i.test(c));
        if (nameCol < 0) return;
        cols = {}; factor = {};
        for (const [k, re] of Object.entries(HEAD)) {
          const i = head.findIndex((c, j) => j !== nameCol && j !== codeCol && re.test(c) && !/herkunft|referenz|quelle|datenquelle/i.test(c)); if (i < 0) continue;
          cols[k] = i; const u = head[i].match(/[[(]\s*(kcal|kj|mg|µg|μg|ug|g)\b/i)?.[1]?.toLowerCase().replace('μ', 'µ').replace('ug', 'µg'), want = NUTR[k][1], F = { g: 1, mg: 1e-3, 'µg': 1e-6 };
          factor[k] = u === 'kj' ? 1 / 4.184 : u && F[u] && F[want] ? F[u] / F[want] : 1;
        }
        return;
      }
      const name = cell(nameCol).trim(); if (!name) return;
      const n = {}; for (const k in cols) { const x = numDe(cell(cols[k])); if (x != null) n[k] = +(x * factor[k]).toPrecision(5); }
      if (n.kcal != null) out.push({ id: 'b:' + (codeCol >= 0 && cell(codeCol).trim() || norm(name)), name, n, src: 'Import' });
    },
    end() {
      if (!cols) throw new Error('Keine Kopfzeile mit einer Spalte „Lebensmittel“ oder „Name“ gefunden');
      if (cols.kcal == null || cols.p == null) throw new Error('Spalten für kcal und Protein nicht gefunden');
      if (!out.length) throw new Error('Keine Lebensmittel mit Nährwerten gefunden');
      return { foods: out, found: Object.keys(cols) };
    },
  };
}
export function importTable(text) { const r = reader(); for (const row of parseTable(text)) r.add((i) => row[i] ?? '', row.length); return r.end(); }
export async function importXlsx(buffer) { const r = reader(); await readXlsx(buffer, (cell, _, width) => r.add(cell, width)); return r.end(); }
