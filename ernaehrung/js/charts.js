// Kleine SVG-Diagramme mit Ablesehilfe. Werte stehen zusätzlich in der Tabelle „Zahlen anzeigen“.
const W = 640, H = 190, P = { l: 40, r: 8, t: 10, b: 22 };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x || 1)), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
const reg = new Map(); let nid = 0;
const label = (d) => `${+d.slice(8)}.${+d.slice(5, 7)}.`;
const de = (x, dec) => x.toLocaleString('de-DE', { maximumFractionDigits: dec });

// series: [{ name, color (CSS-Variable), type: 'bar'|'line'|'step', v: [Zahl|null] }], band: [[von, bis]] je Tag
export function chart({ dates, series, band, unit = '', dec = 0, zero = true, title }) {
  const vals = [...series.flatMap((s) => s.v), ...(band || []).flat()].filter((x) => x != null && Number.isFinite(x));
  if (!vals.length) return '<p class="muted small">Noch keine Werte in diesem Zeitraum.</p>';
  let lo = Math.min(...vals), hi = Math.max(...vals); if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); } if (hi === lo) { hi++; if (!zero) lo--; }
  const st = nice((hi - lo) / 4); lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
  const n = dates.length, cw = (W - P.l - P.r) / n, x = (i) => P.l + cw * (i + 0.5), y = (v) => P.t + (hi - v) / (hi - lo) * (H - P.t - P.b), y0 = y(Math.max(lo, Math.min(hi, 0)));
  let g = ''; for (let v = lo; v <= hi + st / 2; v += st) g += `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end">${de(v, 1)}</text>`;
  const every = Math.ceil(n / 7); dates.forEach((d, i) => { if (i % every === 0) g += `<text x="${x(i)}" y="${H - 5}" text-anchor="middle">${label(d)}</text>`; });
  if (band) band.forEach((b, i) => { if (b) g += `<rect x="${x(i) - cw / 2}" y="${y(b[1])}" width="${cw}" height="${Math.max(1, y(b[0]) - y(b[1]))}" fill="var(--fg)" opacity=".13"/>`; });
  for (const s of series) {
    if (s.type === 'bar') { const bw = Math.min(26, Math.max(2, cw - 2)); s.v.forEach((v, i) => { if (v) { const h = Math.max(1, Math.abs(y(v) - y0)), r = Math.min(4, h, bw / 2), X = x(i) - bw / 2, T = y0 - h; g += `<path d="M${X} ${y0}V${T + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y0}z" fill="var(${s.color})"/>`; } }); }
    else { let d = '', pen = false; s.v.forEach((v, i) => { if (v == null || !Number.isFinite(v)) { if (!s.join) pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); g += `<path d="${d}" fill="none" stroke="var(${s.color})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (n <= 31 && s.dots !== false) s.v.forEach((v, i) => { if (v != null && Number.isFinite(v)) g += `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="var(${s.color})" stroke="var(--card)" stroke-width="2"/>`; }); }
  }
  const id = 'c' + nid++; reg.set(id, { dates, series, band, unit, dec, cw });
  const leg = series.length > 1 || band ? `<div class="legend">${series.map((s) => `<span class="${s.type === 'bar' ? 'box' : ''}" style="--c:var(${s.color})">${esc(s.name)}</span>`).join('')}${band ? '<span class="box" style="--c:color-mix(in srgb, var(--fg) 20%, transparent)">Zielbereich</span>' : ''}</div>` : '';
  const rows = dates.map((d, i) => (series.some((s) => s.v[i] != null) ? `<tr><td>${label(d)}</td>${series.map((s) => `<td>${s.v[i] == null ? '–' : de(s.v[i], dec)}</td>`).join('')}${band ? `<td>${band[i] ? band[i].map((v) => de(v, dec)).join('–') : '–'}</td>` : ''}</tr>` : '')).join('');
  return `${leg}<div class="chart" data-chart="${id}" tabindex="0" role="img" aria-label="${esc(title)}"><svg viewBox="0 0 ${W} ${H}">${g}<line class="cur" y1="${P.t}" y2="${H - P.b}" stroke="var(--fg)" visibility="hidden"/></svg></div>
    <details><summary class="small muted">Zahlen anzeigen</summary><div class="scroll"><table><thead><tr><th>Tag</th>${series.map((s) => `<th>${esc(s.name)}</th>`).join('')}${band ? '<th>Zielbereich</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}
export const resetCharts = () => reg.clear();

export function wireCharts(root, tip) {
  const show = (el, i) => {
    const c = reg.get(el.dataset.chart); if (!c) return; i = Math.max(0, Math.min(c.dates.length - 1, i)); el._i = i;
    const box = el.getBoundingClientRect(), X = P.l + c.cw * (i + 0.5), ln = el.querySelector('.cur'); ln.setAttribute('x1', X); ln.setAttribute('x2', X); ln.setAttribute('visibility', 'visible');
    const l = c.series.map((s) => `${s.v[i] == null ? '–' : de(s.v[i], c.dec) + ' ' + c.unit}  ${s.name}`); if (c.band?.[i]) l.push(`${c.band[i].map((v) => de(v, c.dec)).join('–')} ${c.unit}  Zielbereich`);
    tip.textContent = `${label(c.dates[i])}\n${l.join('\n')}`; tip.hidden = false;
    const px = box.left + X / W * box.width; tip.style.left = Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, px + 12)) + 'px'; tip.style.top = Math.max(6, box.top - 6) + 'px';
  };
  const hide = () => { tip.hidden = true; root.querySelectorAll('.cur').forEach((l) => l.setAttribute('visibility', 'hidden')); };
  const at = (e) => { const el = e.target.closest?.('[data-chart]'); if (!el) return hide(); const b = el.getBoundingClientRect(), c = reg.get(el.dataset.chart); if (c) show(el, Math.floor(((e.clientX - b.left) / b.width * W - P.l) / c.cw)); };
  root.addEventListener('pointermove', at); root.addEventListener('pointerdown', at); root.addEventListener('pointerleave', hide); addEventListener('scroll', hide, { passive: true });
  root.addEventListener('focusout', hide);
  root.addEventListener('keydown', (e) => { const el = e.target.closest?.('[data-chart]'); if (el && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); show(el, (el._i ?? reg.get(el.dataset.chart).dates.length) + (e.key === 'ArrowLeft' ? -1 : 1)); } });
}
