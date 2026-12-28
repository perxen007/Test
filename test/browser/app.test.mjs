// Browser-Tests: bedienen die echte App in Chromium. node --test test/browser/  (oder npm run test:browser)
// Braucht Playwright (npm install && npx playwright install chromium). Videotests nur, wenn ffmpeg installiert ist.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generate, file, T0 } from '../gen-data.mjs';
import { playwright, server, openApp, importFiles, openSession } from './helpers.mjs';

const pw = await playwright();
const skip = pw ? false : 'Playwright fehlt – npm install && npx playwright install chromium';
let browser, srv, data;
before(async () => { if (skip) return; data = generate(); srv = await server(); browser = await pw.chromium.launch(); });
after(async () => { await browser?.close(); srv?.close(); });

const noErrors = (errs) => assert.deepEqual(errs, [], 'JavaScript-Fehler in der App');
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();

test('Import, alle Reiter in beiden Modi, ohne Fehler', { skip, timeout: 180000 }, async () => {
  for (const mode of ['expert', 'simple']) {
    const { page, errs, ctx } = await openApp(browser, srv, { mode });
    await importFiles(page, [file('alpha'), file('bravo')]);
    if (mode === 'expert') {
      await openSession(page, 'alpha');
      for (const v of ['map', 'maneuvers', 'polar', 'start', 'fitness', 'video', 'compare', 'help', 'sessions']) { await page.click(`[data-view=${v}]`); await page.waitForTimeout(700); }
    } else {
      await page.click('[data-go=sessions]').catch(() => {}); await page.waitForTimeout(400);
      await page.click('.s-card:has-text("alpha") [data-act=open]'); await page.waitForTimeout(2500);
      const tiles = await page.$$eval('.tile[data-go]', (e) => e.map((x) => x.dataset.go));
      assert.ok(tiles.includes('start'), 'Kachel Start fehlt');
      for (const g of tiles.filter((g) => !['sessions', 'video'].includes(g))) { await page.click(`.tile[data-go="${g}"]`); await page.waitForTimeout(900); await page.click('#home-btn').catch(() => {}); await page.waitForTimeout(300); }
    }
    noErrors(errs); await ctx.close();
  }
});

test('Analyse in der App: Wenden, Halsen, Wind', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha')]);
  const stats = await text(page, '.s-card:has-text("alpha") .s-stats');
  assert.match(stats, /● 1[3-5] ● [7-9]/, stats);
  assert.match(stats, /Wind 2(6[5-9]|7[0-5])°/, stats);
  noErrors(errs); await ctx.close();
});

test('Verweis aus der Kombüse öffnet die Session', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv); await importFiles(page, [file('alpha'), file('bravo')]);
  const [id, name] = await page.evaluate(async () => { const l = await (await import('./js/db.js')).db.list(), x = l.find((s) => /alpha/.test(s.fileName)); return [x.id, x.name]; });
  await page.evaluate((x) => { location.hash = '#s=' + encodeURIComponent(x); }, id); await page.waitForFunction((n) => document.querySelector('#current-label').textContent.startsWith(n), name); assert.equal(await page.evaluate(() => location.hash), ''); assert.notEqual(await page.evaluate(() => document.body.dataset.view), 'sessions');
  await page.evaluate(() => { location.hash = '#s=gibtsnicht'; }); await page.waitForFunction(() => /nicht gespeichert/.test(document.body.textContent)); noErrors(errs); await ctx.close();
});

test('Datenqualität: Hinweis bei unplausiblem Kompass und GPS-Lücken', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('compass'), file('gaps')]);
  await page.click('[data-view=sessions]');
  assert.match(await text(page, '.s-card:has-text("compass")'), /Kompass unplausibel/);
  assert.match(await text(page, '.s-card:has-text("gaps")'), /2 GPS-Lücken/);
  noErrors(errs); await ctx.close();
});

test('Vergleich: Zeitleisten, Ladder, Speedtest, Karten zum Ausklappen', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha'), file('bravo')]);
  await page.click('[data-view=sessions]'); for (const c of await page.$$('[data-act=cmp]')) await c.check();
  await page.click('[data-view=compare]'); await page.waitForTimeout(3000);
  assert.ok(await page.$$eval('#view-compare .uplot', (e) => e.length) >= 3);
  for (const id of ['sm-ladder', 'sm-st', 'sm-mc']) {
    const el = await page.$('#' + id); assert.ok(el, id + ' fehlt');
    await el.scrollIntoViewIfNeeded(); await page.click(`#${id} > summary`); await page.waitForTimeout(900);
    assert.ok(await page.isVisible(`#${id} .submap-map`), id + ': Karte nicht sichtbar');
  }
  assert.ok(!(await page.$eval('#st-segs', (d) => d.open)), 'Speedtest-Abschnitte sollen zugeklappt sein');
  noErrors(errs); await ctx.close();
});

test('Start: von Hand setzen (Zeitleiste, ±1 s, Eingabe mit Sekunden), Kennzahlen, Boote', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha'), file('bravo')]);
  await openSession(page, 'alpha');
  await page.click('[data-view=start]'); await page.waitForTimeout(500);
  assert.match(await text(page, '#start-body'), /kein Startschuss/);
  await page.click('#start-pick-btn'); await page.waitForTimeout(600);
  const box = await (await page.$('#start-pick-tl .u-over')).boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + 30); await page.waitForTimeout(300);
  const tapped = await page.inputValue('#start-time');
  assert.match(tapped, /^\d\d:\d\d:\d\d$/);
  await page.click('[data-sp="1"]'); await page.click('[data-sp="1"]');
  const [h, m, s] = tapped.split(':').map(Number), plus2 = new Date(2026, 0, 1, h, m, s + 2).toTimeString().slice(0, 8);
  assert.equal(await page.inputValue('#start-time'), plus2, '+1 s zweimal');
  // Eingabe mit Sekunden: 10:05:07 UTC in Ortszeit (Europe/Berlin = 12:05:07)
  await page.fill('#start-time', '120507'); await page.click('#start-add-btn'); await page.waitForTimeout(2500);
  assert.match(await text(page, '.start-head h3'), /Start 1 · 12:05:07/);
  const kpis = await text(page, '.start-kpis');
  assert.match(kpis, /Speed beim Schuss\s*\d+,\d kn/); assert.match(kpis, /Höhe gutgemacht\s*\+\d+ m/);
  assert.match(await text(page, '.start-card table.data'), /alpha.*Bezug.*bravo/);
  noErrors(errs); await ctx.close();
});

test('Garmin-Uhr: automatisch zum Boot, Kalorien, Schweiß, Body Battery', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha')]);
  await page.setInputFiles('#file-input', [file('watch')]); await page.waitForTimeout(4000);
  assert.equal(await page.$$eval('.s-card', (e) => e.length), 1, 'Uhr soll zu alpha gehören, nicht eigenes Boot sein');
  await openSession(page, 'alpha');
  await page.click('[data-view=fitness]'); await page.waitForTimeout(1500);
  const e = await text(page, '.energy');
  assert.match(e, /Kalorien\s*600\s*kcal/, e); assert.match(e, /Schweißverlust\s*0,7/, e);
  assert.match(e, /Trainingseffekt\s*2,4 \/ 1,1/, e); assert.match(e, /Body Battery\s*80 → 6\d/, e);
  await page.click('[data-view=sessions]'); await page.waitForTimeout(500);
  assert.match(await text(page, '.s-card:has-text("alpha") .s-stats'), /600 kcal/);
  noErrors(errs); await ctx.close();
});

test('Schneiden: zwei Boote + Garmin-Uhr in zwei Rennen, benannt', { skip, timeout: 120000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha'), file('bravo')]);
  await page.setInputFiles('#file-input', [file('watch')]); await page.waitForTimeout(3500); // Uhr gehört zu alpha
  await page.click('[data-view=sessions]');
  await page.click('.s-card:has-text("alpha") [data-act=cut]');
  await page.waitForSelector('#cut-tl .u-over', { timeout: 20000 }); await page.waitForTimeout(800);
  assert.match(await text(page, '#cut-boats'), /alpha.*❤️ 1 Person.*bravo/);
  // Abschnitt 1: Bereich auf der Zeitleiste aufziehen
  const box = await (await page.$('#cut-tl .u-over')).boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + 40); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + 40, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(500);
  await page.click('#cut-add'); await page.waitForTimeout(300);
  await page.click('#cut-zoomout');
  // Abschnitt 2: Cursor setzen, dann Zeiten mit Sekunden eintippen
  await page.mouse.click(box.x + box.width * 0.6, box.y + 40); await page.waitForTimeout(300);
  assert.match(await text(page, '#cut-cur'), /Cursor: \d\d:\d\d:\d\d/);
  await page.click('#cut-add'); await page.waitForTimeout(300);
  assert.equal(await page.$$eval('.cut-seg', (e) => e.length), 2);
  await page.fill('.cut-seg[data-k="1"] [data-a]', '12:15:00'); await page.press('.cut-seg[data-k="1"] [data-a]', 'Tab');
  await page.fill('.cut-seg[data-k="1"] [data-b]', '122500'); await page.press('.cut-seg[data-k="1"] [data-b]', 'Tab');
  await page.fill('.cut-seg[data-k="0"] [data-name]', 'Rennen A'); await page.press('.cut-seg[data-k="0"] [data-name]', 'Tab');
  await page.fill('.cut-seg[data-k="1"] [data-name]', 'Rennen B'); await page.press('.cut-seg[data-k="1"] [data-name]', 'Tab');
  assert.match(await text(page, '.cut-seg[data-k="1"]'), /10 min/);
  assert.match(await text(page, '#cut-go'), /4 neue Sessions/);
  await page.click('#cut-go');
  await page.waitForFunction(() => document.querySelectorAll('.s-card').length >= 6, null, { timeout: 30000 }); await page.waitForTimeout(500);
  const cards = await page.$$eval('.s-card', (e) => e.map((x) => x.querySelector('.s-title').textContent + ' | ' + x.textContent.replace(/\s+/g, ' ')));
  assert.equal(cards.filter((x) => /^Rennen B \|/.test(x)).length, 2, cards.join('\n'));
  const b1 = cards.find((x) => /^Rennen B \|.*alpha/.test(x));
  assert.match(b1, /✂ Ausschnitt/); assert.match(b1, /10 min/); assert.match(b1, /❤️/);
  // geschnittene alpha-Session: Puls und anteilige Kalorien (600 kcal für 30 min → ca. 200 kcal für 10 min)
  await page.click('.s-card:has-text("Rennen B"):has-text("alpha") [data-act=open]'); await page.waitForTimeout(2000);
  await page.click('[data-view=fitness]'); await page.waitForTimeout(1200);
  const kcal = +(await text(page, '.energy')).match(/Kalorien\s*(\d+)/)[1];
  assert.ok(kcal > 150 && kcal < 260, `kcal ${kcal}`);
  noErrors(errs); await ctx.close();
});

test('Neue Ansicht: Erkenntnisse, Rennen-Auswahl für alle Reiter, Manöver-Ampel, abschaltbar', { skip, timeout: 120000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv, { newLook: true });
  await importFiles(page, [file('alpha')]);
  await page.setInputFiles('#file-input', [file('watch')]); await page.waitForTimeout(3000);
  await openSession(page, 'alpha');
  assert.equal(await page.getAttribute('body', 'data-view'), 'home', 'Übersicht nach dem Öffnen');
  const cards = await text(page, '.nl-grid');
  assert.match(cards, /Das Wichtigste/); assert.match(cards, /Wenden: Ø \d+,\d m (Verlust|Gewinn)/); assert.match(cards, /Am Wind: VMG/); assert.match(cards, /Puls Ø \d+ bpm/);
  assert.equal(await page.$('.nl-races'), null, 'ohne Startschüsse keine Rennen-Auswahl');
  // zwei Starts von Hand → Rennen 1 / 2
  for (const t of ['120500', '122000']) {
    await page.click('[data-view=start]'); await page.waitForTimeout(500);
    await page.click('#start-pick-btn'); await page.waitForTimeout(500);
    await page.fill('#start-time', t); await page.click('#start-add-btn'); await page.waitForTimeout(1500);
  }
  await page.click('#home-btn'); await page.waitForTimeout(800);
  assert.match(await text(page, '.nl-races'), /Ganzer Tag.*Rennen 1 · 12:05.*Rennen 2 · 12:20/);
  await page.click('.nl-chip[data-race="1"]'); await page.waitForTimeout(1500);
  assert.match(await text(page, '#current-label'), /Rennen 2/);
  assert.match(await text(page, '.nl-grid'), /Start: .*% vom Ziel-Speed/);
  assert.match(await text(page, '.nl-grid'), /Tagesschnitt/);
  // gilt für alle Reiter: Start-Reiter zeigt nur den Start von Rennen 2
  await page.click('[data-view=start]'); await page.waitForTimeout(1200);
  assert.match(await text(page, '#start-sub'), /1 Start/);
  await page.click('[data-view=map]'); await page.waitForTimeout(1200);
  // Manöver-Ampel
  await page.click('[data-view=maneuvers]'); await page.waitForTimeout(1200);
  assert.match(await text(page, '#man-ampel'), /Wenden · Ø Verlust.*gut.*mittel.*schwach/);
  assert.ok(await page.$$eval('#man-ampel .amp-row', (e) => e.length) >= 1);
  await page.click('[data-amp=best]'); await page.waitForTimeout(400);
  assert.match(await page.getAttribute('[data-amp=best]', 'class'), /active/);
  assert.equal(await page.isVisible('#man-topflop'), false);
  // zurück zum ganzen Tag über die Auswahlliste, dann ausschalten
  await page.selectOption('#race-sel', ''); await page.waitForTimeout(1200);
  assert.doesNotMatch(await text(page, '#current-label'), /Rennen/);
  await page.click('#newlook-btn'); await page.waitForTimeout(1200);
  assert.equal(await text(page, '#man-ampel'), '');
  assert.equal(await page.isVisible('#man-topflop'), true);
  assert.equal(await page.isVisible('#race-sel'), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('va_newlook')), '0');
  noErrors(errs); await ctx.close();
});

test('Garmin: zwei Uhren als getrennte Sessions → zu einer Crew zusammenführen und wieder abtrennen', { skip, timeout: 120000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await page.setInputFiles('#file-input', [file('watch'), file('watch2')]);
  await page.waitForFunction(() => document.querySelectorAll('.s-card').length >= 2, null, { timeout: 30000 }); await page.waitForTimeout(1500);
  await page.click('[data-view=sessions]'); await page.waitForTimeout(300);
  await page.click('.s-card:has-text("alpha watch") [data-act=open]'); await page.waitForTimeout(2000);
  await page.click('[data-view=fitness]'); await page.waitForTimeout(1200);
  assert.match(await text(page, '#fit-body'), /weitere Garmin-Aufzeichnungen.*crew watch/);
  await page.click('[data-crew]'); // Bestätigung wird automatisch angenommen
  await page.waitForFunction(() => document.querySelectorAll('.s-card').length === 1, null, { timeout: 30000 }); await page.waitForTimeout(1500);
  assert.equal(await page.getAttribute('body', 'data-view'), 'fitness');
  assert.match(await text(page, '#fit-body'), /Person 1.*Person 2/);
  assert.doesNotMatch(await text(page, '#fit-body'), /weitere Garmin-Aufzeichnungen/);
  // wieder trennen
  await page.click('[data-dt]'); await page.waitForTimeout(3000);
  assert.equal(await page.$$eval('.s-card', (e) => e.length), 2);
  noErrors(errs); await ctx.close();
});

test('Video: laden, Manöververgleich, Videos unter den Karten, Speicher-Übersicht', { skip: skip || (data && !data.videos ? 'ffmpeg fehlt – keine Testvideos' : false), timeout: 180000 }, async () => {
  const { page, errs, ctx } = await openApp(browser, srv);
  await importFiles(page, [file('alpha'), file('bravo')]);
  for (const [s, f, at] of [['bravo', 'vidBravo', '12:01:30'], ['alpha', 'vidAlpha', '12:01:00']]) {
    await openSession(page, s);
    await page.click('[data-view=video]'); await page.waitForTimeout(500);
    await page.setInputFiles('#video-input', [file(f)]);
    // Aufnahmezeit aus der Datei (UTC 10:01:00 / 10:01:30 → Ortszeit)
    await page.waitForFunction((at) => document.querySelector('#video-sync-info')?.textContent.includes('Video ' + at) && document.querySelector('#view-video video')?.readyState >= 1, at, { timeout: 30000 });
  }
  // Manöververgleich mit zwei Videos, beide laufen synchron
  await page.click('#video-cmp-btn'); await page.waitForTimeout(2500);
  assert.ok(await page.isVisible('#vmc'));
  assert.ok((await page.$$eval('#vmc-sel0 optgroup', (g) => g.map((x) => x.label))).some((l) => /Mit Video/.test(l)));
  await page.click('#vmc-pp'); await page.waitForTimeout(2000); await page.click('#vmc-pp');
  const t = await page.$$eval('#vmc video', (v) => v.map((x) => x.currentTime));
  assert.ok(t.some((x) => x > 0), 'Videos im Vergleich laufen nicht: ' + t);
  await page.click('#vmc-close'); await page.waitForTimeout(300);
  // Videos unter der Ladder-Karte im Vergleich
  await page.click('[data-view=sessions]'); for (const c of await page.$$('[data-act=cmp]')) await c.check();
  await page.click('[data-view=compare]'); await page.waitForTimeout(3000);
  await (await page.$('#sm-ladder')).scrollIntoViewIfNeeded(); await page.click('#sm-ladder > summary'); await page.waitForTimeout(800);
  await page.click('#sm-ladder [data-smv]'); await page.waitForTimeout(2500);
  assert.equal(await page.$$eval('#sm-ladder .smv', (e) => e.length), 2);
  await page.click('#sm-ladder [data-smv-pp]'); await page.waitForTimeout(1500); await page.click('#sm-ladder [data-smv-pp]');
  // Speicher-Übersicht
  await page.click('[data-view=sessions]'); await page.waitForTimeout(500);
  assert.match(await text(page, '#storage-info'), /2 Videos/);
  await page.click('#vstore-btn'); await page.waitForTimeout(800);
  assert.equal(await page.$$eval('#vstore-list .vday-row', (e) => e.length), 2);
  await page.click('#vstore-dlg [value=ok]');
  noErrors(errs); await ctx.close();
});
