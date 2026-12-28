// Barcode lesen (EAN-13/EAN-8/UPC-A) ohne Fremdbibliothek und Produktdaten von Open Food Facts holen.
// decodeImage läuft auch in Node (Tests).

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const runs = (bits) => bits.match(/0+|1+/g).map((x) => x.length);
const PL = L.map(runs), PG = L.map((s) => runs([...s].map((b) => 1 - b).reverse().join(''))); // G = gespiegeltes R
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function checkEan(code) {
  if (!/^(\d{8}|\d{12,13})$/.test(code)) return false;
  const d = [...code].map(Number), c = d.pop();
  return (10 - d.reverse().reduce((s, x, i) => s + x * (i % 2 ? 1 : 3), 0) % 10) % 10 === c;
}

// Vier Streifenbreiten einer Ziffer → beste Ziffer; zu ungenau = null
function digit(w, pats) {
  const t = w[0] + w[1] + w[2] + w[3]; let best = null, err = 1.6;
  for (let set = 0; set < pats.length; set++) for (let d = 0; d < 10; d++) {
    let e = 0; for (let k = 0; k < 4; k++) e += Math.abs(w[k] / t * 7 - pats[set][d][k]);
    if (e < err) { err = e; best = [d, set]; }
  }
  return best;
}
const guard = (w, from, n, unit) => { for (let k = 0; k < n; k++) if (Math.abs(w[from + k] / unit - 1) > 0.65) return false; return true; };

// Streifenbreiten einer Zeile (beginnend mit einem dunklen Streifen bei geradem Index) auswerten
function decodeRuns(w) {
  for (let s = 0; s + 43 <= w.length; s += 2) {
    for (const half of [6, 4]) {
      const len = 3 + half * 4 + 5 + half * 4 + 3; if (s + len > w.length) continue;
      let tot = 0; for (let k = 0; k < len; k++) tot += w[s + k];
      const unit = tot / (half * 14 + 11);
      if (!guard(w, s, 3, unit) || !guard(w, s + 3 + half * 4, 5, unit) || !guard(w, s + len - 3, 3, unit)) continue;
      let out = '', par = '', ok = true;
      for (let k = 0; k < half && ok; k++) { const d = digit(w.slice(s + 3 + k * 4, s + 7 + k * 4), half === 6 ? [PL, PG] : [PL]); if (!d) ok = false; else { out += d[0]; par += 'LG'[d[1]]; } }
      for (let k = 0; k < half && ok; k++) { const o = s + 8 + half * 4 + k * 4, d = digit(w.slice(o, o + 4), [PL]); if (!d) ok = false; else out += d[0]; }
      if (!ok) continue;
      if (half === 6) { const f = PARITY.indexOf(par); if (f < 0) continue; out = f + out; }
      if (checkEan(out)) return out;
    }
  }
  return null;
}
function decodeLine(lum) {
  const n = lum.length, r = Math.max(8, Math.round(n / 24)), pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + lum[i];
  // Örtliche Schwelle gleicht Schatten aus; Übergänge zwischen zwei Pixeln genau bestimmen
  const v = new Float64Array(n); for (let i = 0; i < n; i++) { const a = Math.max(0, i - r), b = Math.min(n, i + r + 1); v[i] = lum[i] - (pre[b] - pre[a]) / (b - a); }
  const edges = []; let dark = false;
  for (let i = 1; i < n; i++) if ((v[i] < 0) !== (v[i - 1] < 0)) { if (!edges.length) { if (v[i] >= 0) continue; dark = true; } edges.push(i - 1 + v[i - 1] / (v[i - 1] - v[i])); }
  if (!dark) return null;
  const w = []; for (let i = 1; i < edges.length; i++) w.push(edges[i] - edges[i - 1]);
  return decodeRuns(w) || decodeRuns(w.length % 2 ? [...w].reverse() : w.slice(0, -1).reverse());
}
// img: { width, height, data: RGBA }. Mehrere Zeilen, auch senkrecht und leicht schräg. Zwei gleiche Treffer nötig (sicher gegen Zufall).
export function decodeImage(img, need = 2) {
  const { width: W, height: H, data } = img, hits = {};
  const line = (x0, y0, x1, y1) => {
    const n = Math.round(Math.hypot(x1 - x0, y1 - y0)), l = new Float64Array(n);
    for (let i = 0; i < n; i++) { const x = Math.min(W - 1, Math.max(0, Math.round(x0 + (x1 - x0) * i / n))), y = Math.min(H - 1, Math.max(0, Math.round(y0 + (y1 - y0) * i / n))), o = (y * W + x) * 4; l[i] = data[o] * 0.3 + data[o + 1] * 0.59 + data[o + 2] * 0.11; }
    const c = decodeLine(l); if (c) hits[c] = (hits[c] || 0) + 1; return c && hits[c] >= need ? c : null;
  };
  for (let k = 0; k < 25; k++) {
    const u = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.038; // von der Mitte nach außen
    for (const t of [0, 0.08, -0.08]) { const c = line(0, (u - t) * H, W - 1, (u + t) * H) || line((u - t) * W, 0, (u + t) * W, H - 1); if (c) return c; }
  }
  return null;
}

// ---- Open Food Facts ----
const OFF = 'https://world.openfoodfacts.org', FIELDS = 'code,product_name,product_name_de,brands,serving_quantity,nutriments,allergens_tags,traces_tags,ingredients_text_de,ingredients_text';
// Kennung der Datenbank → eigene Kennung (recipes.js); alles andere nur als Name
const AL = { gluten: 'gluten', wheat: 'gluten', rye: 'gluten', barley: 'gluten', oats: 'gluten', spelt: 'gluten', hazelnuts: 'nuss', almonds: 'nuss', walnuts: 'nuss', cashews: 'nuss', milk: 'milch', eggs: 'ei', nuts: 'nuss', peanuts: 'erdnuss', soybeans: 'soja', fish: 'fisch', 'sesame-seeds': 'sesam' }, ALX = { celery: 'Sellerie', mustard: 'Senf', crustaceans: 'Krebstiere', molluscs: 'Weichtiere', lupin: 'Lupine', 'sulphur-dioxide-and-sulphites': 'Sulfite' };
const tags = (l) => [...new Set((Array.isArray(l) ? l : []).map((t) => String(t).replace(/^\w\w:/, '')).map((t) => AL[t] || ALX[t] || (/nuts?$/.test(t) && !/^(coconut|nutmeg|chestnut)/.test(t) ? 'nuss' : '') || (t === 'none' ? '' : t)).filter(Boolean))]; // Unbekanntes lieber so zeigen als verschweigen
const MAP = { kcal: ['energy-kcal', 1], p: ['proteins', 1], c: ['carbohydrates', 1], f: ['fat', 1], fib: ['fiber', 1], sug: ['sugars', 1], sat: ['saturated-fat', 1], na: ['sodium', 1e3], ca: ['calcium', 1e3], fe: ['iron', 1e3], mg: ['magnesium', 1e3], zn: ['zinc', 1e3], k: ['potassium', 1e3],
  vd: ['vitamin-d', 1e6], b12: ['vitamin-b12', 1e6], fol: ['vitamin-b9', 1e6], vc: ['vitamin-c', 1e3], va: ['vitamin-a', 1e6], b1: ['vitamin-b1', 1e3], b2: ['vitamin-b2', 1e3], b6: ['vitamin-b6', 1e3], ve: ['vitamin-e', 1e3], iod: ['iodine', 1e6], se: ['selenium', 1e6] };
export function offFood(pr) {
  const N = pr.nutriments || {}, n = {};
  for (const [k, [key, f]] of Object.entries(MAP)) { const x = N[key + '_100g']; if (x != null && x !== '' && Number.isFinite(+x)) n[k] = +(+x * f).toPrecision(5); }
  if (n.kcal == null && N['energy_100g'] != null) n.kcal = Math.round(N['energy_100g'] / 4.184);
  const name = (pr.product_name_de || pr.product_name || '').trim();
  if (!name || n.kcal == null) return null;
  // al = enthalten, tr = Spuren, alk = gibt es überhaupt Angaben?
  const al = tags(pr.allergens_tags), tr = tags(pr.traces_tags).filter((x) => !al.includes(x)), ing = String(pr.ingredients_text_de || pr.ingredients_text || '').trim().slice(0, 2000);
  return { al, tr, alk: !!(al.length || ing), ing, id: 'o:' + pr.code, name: pr.brands ? `${name} (${pr.brands.split(',')[0].trim()})` : name, n, portion: +pr.serving_quantity || 100, code: pr.code, src: 'Open Food Facts' };
}
async function get(url) {
  let r; try { r = await fetch(url); } catch { throw new Error('Open Food Facts ist nicht erreichbar – Internet prüfen'); }
  if (r.status === 404) return null; if (!r.ok) throw new Error(`Open Food Facts antwortet mit Fehler ${r.status}`);
  return r.json();
}
export async function lookup(code) { const j = await get(`${OFF}/api/v2/product/${code}.json?fields=${FIELDS}`); return j?.product ? offFood({ ...j.product, code }) : null; }
export async function searchOff(q) { const j = await get(`${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=${FIELDS}`); return (j?.products || []).map(offFood).filter(Boolean); }

// ---- Kamera ---- liefert den Code oder null (abgebrochen über signal)
export async function scanCamera(video, signal) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false });
  try {
    if (signal.aborted) return null;
    video.srcObject = stream; await video.play();
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
    while (!signal.aborted) {
      const w = video.videoWidth, h = video.videoHeight;
      if (w) { const s = Math.min(1, 1100 / w); cv.width = w * s; cv.height = h * s; g.drawImage(video, 0, 0, cv.width, cv.height); const c = decodeImage(g.getImageData(0, 0, cv.width, cv.height)); if (c) return c; }
      await new Promise((r) => setTimeout(r, 90));
    }
    return null;
  } finally { stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; }
}
