// Liest das erste Tabellenblatt einer .xlsx (auch in einem ZIP, wie beim BLS) zeilenweise.
// Das BLS-Blatt ist entpackt rund 100 MB groß, deshalb wird gestreamt statt alles in den Speicher zu laden.
function entries(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Das ist keine Excel- oder ZIP-Datei');
  const out = []; let o = dv.getUint32(e + 16, true);
  for (let k = dv.getUint16(e + 10, true); k > 0 && dv.getUint32(o, true) === 0x02014b50; k--) {
    const nlen = dv.getUint16(o + 28, true), loff = dv.getUint32(o + 42, true), size = dv.getUint32(o + 20, true), method = dv.getUint16(o + 10, true), name = new TextDecoder().decode(u8.subarray(o + 46, o + 46 + nlen));
    const ds = loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true);
    out.push({ name, full: dv.getUint32(o + 24, true), stream: () => { const s = new Blob([u8.subarray(ds, ds + size)]).stream(); return method === 0 ? s : s.pipeThrough(new DecompressionStream('deflate-raw')); } });
    o += 46 + nlen + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
  }
  return out;
}
const bytes = async (e) => new Uint8Array(await new Response(e.stream()).arrayBuffer());
const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, c) => (c[0] === '#' ? String.fromCodePoint(/^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1)) : ent[c] ?? m));
const texts = (x) => plain([...x.replace(/<rPh\b.*?<\/rPh>/gs, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
const colNo = (r) => { let n = 0; for (const c of r) { if (c < 'A') break; n = n * 26 + c.charCodeAt(0) - 64; } return n - 1; };

// onRow(zelle, nr): zelle(i) liefert den Text der Spalte i. Zellen werden erst beim Abruf gelesen.
export async function readXlsx(buffer, onRow) {
  let list = entries(new Uint8Array(buffer));
  if (!list.some((e) => /worksheets\/sheet\d+\.xml$/.test(e.name))) {
    const x = list.filter((e) => /\.xlsx$/i.test(e.name) && !/(^|\/)(__MACOSX\/|\._)/.test(e.name)).sort((a, b) => b.full - a.full)[0];
    if (!x) throw new Error('Im ZIP ist keine Excel-Tabelle');
    list = entries(await bytes(x));
  }
  const ss = list.find((e) => e.name === 'xl/sharedStrings.xml'), sheet = list.filter((e) => /worksheets\/sheet\d+\.xml$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))[0];
  if (!sheet) throw new Error('Kein Tabellenblatt gefunden');
  const S = ss ? [...new TextDecoder().decode(await bytes(ss)).matchAll(/<si>(.*?)<\/si>|<si\/>/gs)].map((m) => texts(m[1] || '')) : [];
  const rd = sheet.stream().getReader(), dec = new TextDecoder(); let buf = '', nr = 0;
  for (;;) {
    const { done, value } = await rd.read(); buf += done ? dec.decode() : dec.decode(value, { stream: true });
    let a = 0, z;
    while ((z = buf.indexOf('</row>', a)) >= 0) {
      const cells = new Map(); for (const m of buf.slice(a, z).matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) if (m[3]) cells.set(colNo(m[1]), [m[2], m[3]]);
      onRow((i) => { const c = cells.get(i); if (!c) return ''; if (/t="inlineStr"/.test(c[0])) return texts(c[1]); const v = c[1].match(/<v>([^<]*)<\/v>/)?.[1] ?? ''; return /t="s"/.test(c[0]) ? S[+v] ?? '' : plain(v); }, nr++, cells.size);
      a = z + 6;
    }
    buf = buf.slice(a); if (done) return nr;
  }
}

// Kleine Tabelle ganz lesen, mit Hintergrundfarbe und verbundenen Zellen (für Jahrespläne).
// → je Blatt { name, rows: Map(Zeile → Map(Spalte → { v, num, fill })) }, Zeilen ab 1, Spalten ab 0
export async function readGrid(buffer) {
  const list = entries(new Uint8Array(buffer)), text = async (n) => { const e = list.find((x) => x.name === n); if (!e) return ''; if (e.full > 3e7) throw new Error('Die Tabelle ist zu groß'); return new TextDecoder().decode(await bytes(e)); };
  const at = (s, n) => s.match(new RegExp(`\\b${n}="([^"]*)"`))?.[1];
  const S = [...(await text('xl/sharedStrings.xml')).matchAll(/<si>(.*?)<\/si>|<si\/>/gs)].map((m) => texts(m[1] || '')), st = await text('xl/styles.xml');
  const fills = [...(st.match(/<fills\b.*?<\/fills>/s)?.[0] || '').matchAll(/<fill>(.*?)<\/fill>|<fill\/>/gs)].map((m) => { const c = m[1]?.match(/<fgColor\b[^>]*>/)?.[0]; if (!c || !/patternType="solid"/.test(m[1])) return ''; return at(c, 'rgb') ? at(c, 'rgb').slice(-6).toUpperCase() : at(c, 'theme') ? `t${at(c, 'theme')}${(+(at(c, 'tint') || 0)).toFixed(1)}` : `i${at(c, 'indexed')}`; });
  const xf = [...(st.match(/<cellXfs\b.*?<\/cellXfs>/s)?.[0] || '').matchAll(/<xf\b[^>]*>/g)].map((m) => fills[+at(m[0], 'fillId')] || ''), out = [];
  for (const e of list.filter((x) => /worksheets\/sheet\d+\.xml$/.test(x.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
    const x = await text(e.name), rows = new Map();
    for (const m of x.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const raw = m[4]?.match(/<v>([^<]*)<\/v>/)?.[1], t = at(m[3], 't'), v = t === 's' ? S[+raw] ?? '' : t === 'inlineStr' ? texts(m[4]) : plain(raw ?? ''), row = +m[2];
      if (!rows.has(row)) rows.set(row, new Map()); rows.get(row).set(colNo(m[1]), { v: v.replace(/\s+/g, ' ').trim(), num: raw != null && (!t || t === 'n') ? +raw : null, fill: xf[+(at(m[3], 's') || 0)] || '' });
    }
    for (const m of x.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) { const a = rows.get(+m[2])?.get(colNo(m[1])); if (!a || (+m[4] - m[2] + 1) * (colNo(m[3]) - colNo(m[1]) + 1) > 5000) continue; for (let r = +m[2]; r <= +m[4]; r++) for (let c = colNo(m[1]); c <= colNo(m[3]); c++) { if (!rows.has(r)) rows.set(r, new Map()); rows.get(r).set(c, r === +m[2] && c === colNo(m[1]) ? a : { ...a, m: true }); } }
    out.push({ name: e.name, rows });
  }
  return out;
}
