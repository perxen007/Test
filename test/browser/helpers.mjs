// Hilfen für die Browser-Tests: kleiner Webserver für die App, Chromium über Playwright, Seite mit Fehlerprotokoll.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.json': 'application/json' };

// Playwright aus node_modules (npm install) oder global installiert
export async function playwright() {
  try { return await import('playwright'); } catch { /* weiter */ }
  try { return createRequire(import.meta.url)('playwright'); } catch { /* weiter */ }
  return null;
}

export function server() {
  const srv = http.createServer((req, res) => {
    let f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    if (f.endsWith(path.sep)) f += 'index.html';
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// Neue Seite (eigener Speicher je Test). errs sammelt JavaScript-Fehler der App; Kartenkacheln (offline) werden ignoriert.
export async function openApp(browser, srv, { mode = 'expert', viewport = { width: 1366, height: 1000 }, newLook = false } = {}) {
  const ctx = await browser.newContext({ viewport, timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.abort());
  const page = await ctx.newPage(), errs = [];
  await page.addInitScript(([m, nl]) => { try { if (!localStorage.getItem('va_mode')) localStorage.setItem('va_mode', m); if (!localStorage.getItem('va_newlook')) localStorage.setItem('va_newlook', nl ? '1' : '0'); } catch { /* egal */ } }, [mode, newLook]);
  page.on('pageerror', (e) => errs.push('Seitenfehler: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/tile|Failed to load resource|ERR_FAILED/.test(m.text())) errs.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(`http://127.0.0.1:${srv.address().port}/`);
  return { page, errs, ctx };
}

export const sleep = (p, ms) => p.waitForTimeout(ms);
// Dateien importieren und warten, bis die Sessions in der Liste stehen
export async function importFiles(page, files, n = files.length) {
  await page.setInputFiles('#file-input', files);
  await page.waitForFunction((n) => document.querySelectorAll('.s-card').length >= n, n, { timeout: 30000 });
  await page.waitForTimeout(800);
}
export async function openSession(page, name) {
  await page.click('[data-view=sessions]');
  await page.click(`.s-card:has-text("${name}") [data-act=open]`);
  await page.waitForFunction(() => document.querySelector('#current-label')?.textContent.trim().length > 0, null, { timeout: 20000 });
  await page.waitForTimeout(800);
}
