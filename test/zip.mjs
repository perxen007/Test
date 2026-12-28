// Hilfen für Tests: kleines ZIP und ein erfundener Jahresplan als Excel-Datei
import { deflateRawSync } from 'node:zlib';
import { addDays, daysBetween } from '../ernaehrung/js/calc.js';

// Kleines ZIP ohne Kompression bzw. mit deflate bauen, darin eine Excel-Datei wie beim BLS
export function zip(files) {
  const a = [], c = []; let o = 0;
  for (const [name, data, comp] of files) {
    const n = Buffer.from(name), raw = Buffer.from(data), d = comp ? deflateRawSync(raw) : raw, h = Buffer.alloc(30), k = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); k.writeUInt32LE(0x02014b50, 0); k.writeUInt16LE(comp ? 8 : 0, 10); k.writeUInt32LE(d.length, 20); k.writeUInt32LE(raw.length, 24); k.writeUInt16LE(n.length, 28); k.writeUInt32LE(o, 42);
    a.push(h, n, d); c.push(k, n); o += 30 + n.length + d.length;
  }
  const e = Buffer.alloc(22), cd = Buffer.concat(c); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(o, 16); return Buffer.concat([...a, cd, e]);
}

// Jahresplan: n Monate ab Monat m0 („2027-01“), bars: [Kalendertag, Tage, Zeile 0–2, Stil, Text]. Stile: 1 Lager, 2 Regatta, 3 Ferien A, 4 Ferien B, 5 Reise, 6 unbekannte Farbe
export function yearXlsx(m0, n, bars) {
  const S = [], str = (t) => (S.includes(t) ? S.indexOf(t) : S.push(t) - 1), L = (i) => (i > 25 ? 'A' : '') + String.fromCharCode(65 + i % 26), rows = new Map(), merges = [], cell = (r, i, s, body = '', t = '') => { if (!rows.has(r)) rows.set(r, new Map()); rows.get(r).set(i, `<c r="${L(i)}${r}" s="${s}"${t}>${body}</c>`); };
  let y = +m0.slice(0, 4), m = +m0.slice(5); const top = {};
  for (let k = 0; k < n; k++) { const key = `${y}-${String(m).padStart(2, '0')}`, r = top[key] = 2 + k * 4; for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) cell(r, d, 0, `<v>${daysBetween('1899-12-30', `${key}-${String(d).padStart(2, '0')}`)}</v>`); if (++m > 12) { m = 1; y++; } }
  for (const [d, len, row, style, text] of bars) { let first = null, last; for (let k = 0; k < len; k++) { const x = addDays(d, k), t = top[x.slice(0, 7)]; if (!t) continue; const i = +x.slice(8), r = t + row; if (row) cell(r, i, style, !k && text ? `<v>${str(text)}</v>` : '', !k && text ? ' t="s"' : ''); else rows.get(r).set(i, rows.get(r).get(i).replace('s="0"', `s="${style}"`)); if (!first || first[0] !== r) { if (row && text && first && last > first[1]) merges.push([first, last]); first = [r, i]; } last = i; } if (row && text && last > first[1]) merges.push([first, last]); }
  const e = 2 + n * 4 + 1; ['Trainingslager', 'Regatten', 'Ferien AA', 'Ferien BB', 'Reisetage'].forEach((t, i) => cell(e, 1 + i * 5, i + 1, `<v>${str(t)}</v>`, ' t="s"'));
  const fills = ['rgb="FF00B050"', 'rgb="FFFF0000"', 'rgb="FF00C1D0"', 'theme="5" tint="0.59999"', 'rgb="FFFFFF00"', 'rgb="FFC4C4C4"'];
  return zip([['xl/sharedStrings.xml', `<sst>${S.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`, true], ['xl/styles.xml', `<styleSheet><fills><fill><patternFill patternType="none"/></fill>${fills.map((c) => `<fill><patternFill patternType="solid"><fgColor ${c}/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills><cellXfs>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<xf numFmtId="0" fillId="${i}"/>`).join('')}</cellXfs></styleSheet>`, true],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${[...rows].sort((a, b) => a[0] - b[0]).map(([r, c]) => `<row r="${r}">${[...c].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('')}</row>`).join('')}</sheetData><mergeCells>${merges.map(([a, b]) => `<mergeCell ref="${L(a[1])}${a[0]}:${L(b)}${a[0]}"/>`).join('')}</mergeCells></worksheet>`, true]]);
}
