// Browser-Tests der Kombüse (ernaehrung/). Fremde Dienste (KI, Open Food Facts, Intervals.icu) werden nachgestellt.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate, file } from '../gen-data.mjs';
import { playwright, server } from './helpers.mjs';
import { yearXlsx } from '../zip.mjs';
import { iso, addDays } from '../../ernaehrung/js/calc.js';
import { gzipSync } from 'node:zlib';

process.env.TZ = 'Europe/Berlin'; // wie der Browser, sonst liegt „heute“ nachts einen Tag auseinander
const pw = await playwright(), skip = pw ? false : 'Playwright fehlt', SHOTS = process.env.SHOTS;
let browser, srv, base;
before(async () => { if (skip) return; generate({ videos: false }); srv = await server(); base = `http://127.0.0.1:${srv.address().port}/ernaehrung/`; browser = await pw.chromium.launch(); });
after(async () => { await browser?.close(); srv?.close(); });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
async function open({ width = 1200, height = 900, profile = true, sw = 'block', dark = false, greet = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'Europe/Berlin', locale: 'de-DE', serviceWorkers: sw, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: SHOTS ? 2 : 1 }), page = await ctx.newPage(), errs = [], calls = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('dialog', (d) => d.accept());
  await ctx.route(/^https:/, (r) => { const q = r.request(); if (q.method() !== 'OPTIONS') calls.push({ url: q.url(), headers: q.headers(), body: q.postData() }); const h = ctx.mock?.(q); return h ? r.fulfill({ status: h.status || 200, headers: { ...cors, 'content-type': 'application/json' }, body: h.body || JSON.stringify(h.json) }) : r.abort(); });
  if (!greet) await ctx.addInitScript((d) => sessionStorage.setItem('greet', d), iso(Date.now())); // Begrüßung nur im eigenen Test
  await page.goto(base);
  if (profile) { await page.click('[data-a=first]'); await page.fill('[name=birth]', `${new Date().getFullYear() - 16}-01-01`); await page.selectOption('[name=sex]', 'm'); await page.fill('[name=height]', '175'); await page.fill('[name=weight]', '62,5'); await page.click('[data-save]'); await page.waitForSelector('.tape'); }
  return { ctx, page, errs, calls };
}
const tx = async (p, s) => (await p.textContent(s)).replace(/\s+/g, ' ');
// Wie ein Mensch: am iPad direkt in der Leiste, am Handy über den Hauptbereich unten und den Umschalter oben
const LEAD = { todos: 'heute', kueche: 'naehrwerte', ziele: 'training', erholung: 'verlauf' };
const nav = async (p, v) => { const a = p.locator(`.nav a[href="#${v}"]:not(.brand)`); if (await a.isVisible()) await a.click(); else if (v === 'mehr') await p.click('.gear'); else { await p.click(`.nav a[href="#${LEAD[v]}"]:not(.brand)`); await p.click(`.subnav a[href="#${v}"]`); } await p.waitForSelector(`.nav a[href="#${v}"][aria-current]`, { state: 'attached' }); };
const addFood = async (p, q, g) => { await p.fill('#q', q); await p.click('#hits [data-i="0"]'); if (g) await p.locator('#items [data-g]').last().fill(String(g)); };

test('Profil, Mahlzeit, Training, Bedarf steigt, bleibt nach Neuladen', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await open();
  const need = async () => +(await tx(page, '.cols')).match(/Bedarf etwa ([\d.]+)/)[1].replace('.', ''), n0 = await need();
  await page.click('.btn.pri[data-a=add]'); await addFood(page, 'Nudeln gekocht', 300); await addFood(page, 'Lachs', 150); await page.click('[data-save]');
  await page.waitForSelector('.entry'); assert.match(await tx(page, '.big'), /7[56]0 kcal/);
  await page.click('.cols [data-a=newwk]'); await page.fill('[name=title]', 'Starttraining'); await page.fill('[name=min]', '150'); await page.selectOption('[name=rpe]', '7'); await page.click('[data-save]');
  await page.waitForSelector('.tape .w'); assert.ok(await need() > n0 + 400); assert.match(await tx(page, '.fuel'), /30–60 g Kohlenhydrate je Stunde/);
  await page.click('[data-a=drink][data-n="250"]'); await page.waitForFunction(() => /0,25 l/.test(document.body.textContent));
  await page.reload(); await page.waitForSelector('.entry'); assert.match(await tx(page, 'main'), /0,25 l.*/);
  assert.deepEqual(errs, []); await ctx.close();
});

test('Snacks: alte Einträge nach Uhrzeit, verschieben mit Maus, Finger und Auswahl', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await open({ width: 390, height: 800 });
  await page.evaluate(async () => { const { putMany } = await import('./js/store.js'), { iso } = await import('./js/calc.js'), items = [{ name: 'Banane', g: 100, n: { kcal: 93, p: 1, c: 20, f: 0 } }], date = iso(Date.now()); await putMany('meals', [{ id: 'a', date, time: '16:00', title: 'Riegel', items }, { id: 'b', date, time: '12:30', title: 'Nudeln', items }]); });
  await page.reload(); await page.waitForSelector('.drag');
  const at = (i) => page.locator(`[data-kind="${i}"] .entry`).allTextContents().then((l) => l.map((x) => x.match(/^[A-Za-z]+/)[0]).join());
  assert.equal(await at(3), 'Riegel'); assert.equal(await at(1), 'Nudeln'); const kcal = await tx(page, '.big');
  const mid = async (sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  await page.evaluate(() => document.querySelector('[data-kind="0"]').scrollIntoView({ block: 'center' }));
  const [x, y] = await mid('.grip[data-id=b]'), [, y2] = await mid('[data-kind="0"]');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 20); await page.mouse.move(x, y2, { steps: 5 }); assert.equal(await page.locator('.meal.over').getAttribute('data-kind'), '0'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/schieben.png` }); await page.mouse.up();
  await page.waitForSelector('[data-kind="0"] .entry'); assert.equal(await at(0), 'Nudeln'); assert.ok(!(await page.evaluate(() => document.querySelector('dialog').open)), 'Ziehen öffnet keine Auswahl');
  await page.waitForTimeout(450); await page.click('.grip[data-id=b]'); await page.click('[data-k="3"]'); await page.waitForFunction(() => document.querySelectorAll('[data-kind="3"] .entry').length === 2);
  const cdp = await ctx.newCDPSession(page), touch = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
  await page.evaluate(() => document.querySelector('[data-kind="2"]').scrollIntoView({ block: 'center' })); const [a, b] = await mid('.grip[data-id=a]'), [, c] = await mid('[data-kind="2"]');
  await touch('touchStart', a, b); await touch('touchMove', a, b - 15); await touch('touchMove', a, (b + c) / 2); await touch('touchMove', a, c); await touch('touchEnd'); await page.waitForSelector('[data-kind="2"] .entry'); assert.equal(await at(2), 'Riegel');
  await page.reload(); await page.waitForSelector('.drag'); assert.equal(await at(2), 'Riegel'); assert.equal(await at(3), 'Nudeln'); assert.equal(await tx(page, '.big'), kcal);
  await page.click('[data-kind="3"] [data-a=add]'); assert.equal(await page.inputValue('[name=kind]'), '3'); await addFood(page, 'Banane'); await page.click('[data-save]'); await page.waitForFunction(() => document.querySelectorAll('[data-kind="3"] .entry').length === 2);
  await page.click('.btn.pri[data-a=add]'); await page.fill('[name=time]', '07:00'); await page.dispatchEvent('[name=time]', 'change'); assert.equal(await page.inputValue('[name=kind]'), '0');
  assert.deepEqual(errs, []); await ctx.close();
});

test('Foto: Anfrage ohne persönliche Daten, Ergebnis änderbar, Fehler verständlich', { skip, timeout: 60000 }, async () => {
  const { page, errs, calls, ctx } = await open();
  await page.click('.btn.pri[data-a=add]'); await page.setInputFiles('[data-photo] >> nth=1', { name: 'a.png', mimeType: 'image/png', buffer: PNG }); await page.click('[data-set]');
  await page.fill('[name=key]', 'sk-ant-test'); await page.click('[data-save]');
  const item = (name, search, grams, per) => ({ name, search, grams, grams_min: grams * 0.8, grams_max: grams * 1.2, per100: { kcal: 150, p: 5, c: 30, f: 1, fib: 2, ca: 8, fe: 0.6, mg: 20, vd: 0, ...per } });
  let answer = { json: { stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 1000 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ is_food: true, title: 'Nudeln <img src=x onerror=alert(1)>', items: [item('Spaghetti', 'Nudeln gekocht', 250), item('Fantasiesoße', 'Fantasiesoße', 100, { kcal: 80 })], questions: ['Mit Öl?'] }) }] } };
  ctx.mock = () => answer;
  await page.click('.btn.pri[data-a=add]'); await page.setInputFiles('[data-photo] >> nth=1', { name: 'a.png', mimeType: 'image/png', buffer: PNG }); await page.fill('[name=ai]', 'mit Käse'); await page.click('[data-go]'); await page.waitForSelector('.it');
  const b = JSON.parse(calls[0].body); assert.equal(b.model, 'claude-opus-5-6'); assert.equal(b.messages[0].content[0].source.media_type, 'image/jpeg'); assert.ok(!/62[.,]5|2010|birth/.test(calls[0].body.replace(/"data":"[^"]+"/, ''))); assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
  assert.match(await tx(page, '#items'), /Spaghetti.*geschätzt 200–300 g.*Werte: Nudeln, gekocht.*Fantasiesoße.*von der KI geschätzt/);
  await page.click('[data-go]'); await page.waitForFunction(() => !document.querySelector('.busy')); assert.equal(await page.locator('.it').count(), 2, 'nochmal erkennen verdoppelt nichts');
  answer = { status: 401, json: { error: { message: 'x' } } }; await page.click('[data-go]'); await page.waitForSelector('#ai-s .bad'); assert.match(await tx(page, '#ai-s'), /Schlüssel ist ungültig/);
  answer = { json: { stop_reason: 'refusal', usage: {}, content: [] } }; await page.click('[data-go]'); await page.waitForFunction(() => /abgelehnt/.test(document.querySelector('#ai-s').textContent));
  await page.click('[data-save]'); await page.waitForSelector('.entry img'); await nav(page, 'mehr'); assert.match(await tx(page, 'main'), /etwa 0,06 \$/);
  assert.deepEqual(errs.filter((e) => !/401/.test(e)), []); await ctx.close();
});

test('OpenRouter: umschalten, richtige Anfrage, Fehler, Claude-Schlüssel bleibt', { skip, timeout: 60000 }, async () => {
  const { page, errs, calls, ctx } = await open(); await nav(page, 'mehr');
  await page.click('[data-a=ai]'); await page.fill('[name=key]', 'sk-ant-eins'); await page.click('[data-save]');
  await page.click('[data-a=ai]'); await page.selectOption('[name=dienst]', 'or'); await page.fill('[name=key]', 'sk-ant-falsch'); await page.click('[data-save]'); await page.waitForFunction(() => /sk-or-/.test(document.querySelector('#toast').textContent));
  await page.fill('[name=key]', 'sk-or-v1-zwei'); await page.click('[data-save]'); await page.waitForFunction(() => /OpenRouter eingerichtet/.test(document.querySelector('main').textContent));
  const d = { is_food: true, title: 'Reis', items: [{ name: 'Reis', search: 'Reis gekocht', grams: 200, grams_min: 150, grams_max: 250, per100: { kcal: 130, p: 3, c: 28, f: 0.3, fib: 0.5, ca: 5, fe: 0.3, mg: 10, vd: 0 } }], questions: [] };
  let answer = { json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(d) } }], usage: { cost: 0.03 } } }; ctx.mock = () => answer;
  await nav(page, 'heute'); await page.click('.btn.pri[data-a=add]'); await page.setInputFiles('[data-photo] >> nth=1', { name: 'a.png', mimeType: 'image/png', buffer: PNG }); await page.click('[data-go]'); await page.waitForSelector('.it');
  const c = calls[0], b = JSON.parse(c.body); assert.equal(c.url, 'https://openrouter.ai/api/v1/chat/completions'); assert.equal(c.headers.authorization, 'Bearer sk-or-v1-zwei'); assert.equal(b.model, 'google/gemini-3-flash-preview'); assert.equal(b.provider.zdr, true); assert.equal(b.response_format.json_schema.strict, true); assert.match(b.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  answer = { status: 402, json: { error: { code: 402, message: 'x' } } }; await page.click('[data-go]'); await page.waitForFunction(() => /Guthaben/.test(document.querySelector('#ai-s').textContent));
  answer = { status: 403, json: { error: { code: 403, message: 'x', metadata: { limit_source: 'openrouter_key_limit' } } } }; await page.click('[data-go]'); await page.waitForFunction(() => /Limit deines/.test(document.querySelector('#ai-s').textContent));
  answer = { json: { error: { code: 503, message: 'x' } } }; await page.click('[data-go]'); await page.waitForFunction(() => /kein passender/.test(document.querySelector('#ai-s').textContent));
  await page.click('[data-x]'); await nav(page, 'mehr'); assert.match(await tx(page, 'main'), /etwa 0,03 \$/); await page.click('[data-a=ai]'); await page.selectOption('[name=dienst]', 'ai'); assert.match(await page.getAttribute('[name=key]', 'placeholder'), /Gespeichert/); await page.click('[data-save]'); await page.waitForFunction(() => /Claude eingerichtet/.test(document.querySelector('main').textContent));
  assert.deepEqual(errs.filter((e) => !/40[23]/.test(e)), []); await ctx.close();
});

test('Rezeptideen: kostenlos ohne Anfrage, KI nur auf Knopfdruck, eintragen und speichern', { skip, timeout: 60000 }, async () => {
  const { page, errs, calls, ctx } = await open(); await nav(page, 'mehr'); await page.click('[data-a=ai]'); await page.selectOption('[name=dienst]', 'or'); await page.fill('[name=key]', 'sk-or-x'); await page.click('[data-save]'); await nav(page, 'heute');
  await page.click('[data-a=ideas]'); await page.selectOption('[name=ikind]', '1'); await page.waitForSelector('#ideas [data-r]'); assert.ok(await page.locator('#ideas [data-r]').count() >= 3);
  await page.waitForSelector('[data-al=gluten]'); await page.check('[data-al=gluten]'); await page.fill('[name=idis]', 'Lachs'); await page.fill('[name=ihave]', 'Reis'); await page.waitForFunction(() => /Reis/.test(document.querySelector('#ideas [data-r]').textContent)); assert.ok(!/Nudeln|Wrap|Lachs/.test(await tx(page, '#ideas')));
  const href = () => page.getAttribute('[data-web=chefkoch]', 'href'); assert.match(await href(), /^https:\/\/www\.chefkoch\.de\/rs\/s0\/.*Reis\/Rezepte\.html$/); assert.ok(!/luten/.test(await href())); await page.fill('[name=webq]', 'Curry'); await page.fill('[name=ihave]', 'Reis, Eier'); assert.match(await href(), /s0\/Curry\/R/); if (SHOTS) { await page.locator('[data-web=chefkoch]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/web.png` }); }
  await page.click('#ideas [data-r="0"]'); await page.click('[data-keep]'); await page.click('[data-back]'); assert.equal(calls.length, 0, 'ohne Knopf keine Anfrage'); assert.ok(await page.isChecked('[data-al=gluten]')); assert.match(await tx(page, 'dialog summary'), /ohne Gluten/);
  ctx.mock = () => ({ json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ recipes: [{ name: 'Reis-<b>Bowl</b>', minutes: 15, steps: ['Kochen.'], items: ['Reis gekocht', 'Hühnerei'].map((n) => ({ name: n, search: n, grams: 150, grams_min: 150, grams_max: 150, per100: { kcal: 130, p: 5, c: 20, f: 2, fib: 1, ca: 5, fe: 1, mg: 9, vd: 0 } })) }] }) } }], usage: { cost: 0.01 } } });
  await page.click('[data-ki]'); await page.click('#ki-s [data-r]'); assert.equal(calls.length, 1); const q = JSON.parse(calls[0].body).messages[1].content[0].text; assert.match(q, /strikt meiden: Gluten/); assert.match(q, /Nicht verwenden: Lachs/); assert.ok(!/62[.,]5|geboren|Jahre/.test(q));
  await page.click('[data-eat]'); assert.equal(await page.inputValue('[name=kind]'), '1'); await page.click('[data-save]'); await page.waitForSelector('[data-kind="1"] .entry'); assert.match(await tx(page, '[data-kind="1"]'), /Reis-<b>Bowl/); await nav(page, 'mehr'); assert.match(await tx(page, 'main'), /1 gespeichert/); assert.match(await tx(page, 'main'), /0,01 \$/);
  assert.deepEqual(errs, []); await ctx.close();
});

test('Trainingsplan: erstellen, Lager und Krankheit passen ihn an, Eigenes bleibt, löschen', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await open(); await nav(page, 'training'); await page.click('[data-v=plan]'); await page.click('[data-a=planedit]'); // ohne Wettkampf kommt zuerst der Termin
  const day = (n) => page.evaluate(async (k) => { const c = await import('./js/calc.js'); return c.addDays(c.iso(Date.now()), k); }, n), W = () => page.evaluate(async () => (await import('./js/store.js')).all('workouts'));
  await page.fill('[name=name]', 'Meisterschaft'); await page.fill('[name=date]', await day(110)); await page.click('[data-save]'); await page.waitForFunction(() => !document.querySelector('dialog').open);
  await page.click('[data-a=planedit]'); assert.ok(await page.isChecked('[name=popen]')); await page.uncheck('[name=popen]'); await page.click('[data-save]'); await page.waitForSelector('.season'); assert.match(await tx(page, 'main'), /Block 1: Grundlage.*Block 5: Zuspitzen/); const n0 = await W(); assert.ok(n0.length > 40 && n0.every((w) => w.auto));
  const pickd = n0.sort((a, b) => a.date.localeCompare(b.date))[3]; await page.evaluate(async (id) => { location.hash = 'heute'; }, 0); await nav(page, 'training');
  await page.evaluate(async (d) => { const b = document.createElement('button'); b.dataset.a = 'pick'; b.dataset.d = d; document.querySelector('#main').append(b); b.click(); }, pickd.date); await page.click(`[data-a=wk][data-id="${pickd.id}"]`); assert.match(await page.inputValue('[name=note]'), /Hauptteil/); await page.fill('[name=title]', 'Mein Training'); await page.click('[data-save]'); await page.waitForFunction(() => !document.querySelector('dialog').open);
  await page.click('[data-v=plan]'); await page.click('[data-t=camp]'); const c = await day(40); await page.fill('[name=date]', c); await page.click('[data-save]'); await page.waitForFunction(() => /Plan angepasst/.test(document.querySelector('#toast').textContent));
  let l = await W(); assert.equal(l.filter((w) => w.date === c).length, 2); assert.equal(l.filter((w) => w.title === 'Mein Training').length, 1); assert.equal(l.filter((w) => w.date === pickd.date).length, 1);
  await page.click('[data-t=sick]'); await page.click('[data-save]'); await page.waitForFunction(() => /Krank/.test(document.querySelector('main').textContent)); const t = await day(0), e = await day(2); l = await W(); assert.equal(l.filter((w) => w.auto && w.date >= t && w.date <= e).length, 0);
  await page.click('[data-v=week]'); assert.match(await tx(page, 'main'), /Woche [12] von 1[67] · Grundlage/);
  await page.click('[data-v=plan]'); await page.click('[data-a=planedit]'); await page.click('[data-del]'); await page.waitForFunction(() => /Plan erstellen/.test(document.querySelector('main').textContent)); l = await W(); assert.deepEqual(l.map((w) => w.title), ['Mein Training']);
  assert.deepEqual(errs, []); await ctx.close();
});

test('Fitness und Form: Kurve, ablesen, Zeitraum, Belastung nachgetragen', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of [['desk', {}], ['handy', { width: 375, height: 812 }], ['dunkel', { dark: true }]]) {
    const { page, errs, ctx } = await open(o); await nav(page, 'verlauf'); assert.match(await tx(page, 'main'), /Erscheint, sobald Trainings erledigt/);
    await page.evaluate(async () => { const s = await import('./js/store.js'), c = await import('./js/calc.js'), t = c.iso(Date.now()), l = []; for (let k = 100; k > -14; k--) if (k % 3 === 0 || (k > 60 && k < 72) || (k > 1 && k < 9)) l.push({ id: 'x' + k, date: c.addDays(t, -k), time: '10:00', sport: 'run', title: 'L', min: 60, rpe: 5, ...(k >= 0 ? { ext: 'i:' + k, done: { min: 60, tl: 50 + k % 40 } } : {}) }); await s.putMany('workouts', l); });
    await nav(page, 'heute'); await nav(page, 'verlauf'); assert.match(await tx(page, '#fitr'), /^Heute.*Fitness ?\d+.*Ermüdung ?\d+.*Form ?-?\d+/); await page.locator('.fitc').scrollIntoViewIfNeeded(); if (SHOTS) await page.screenshot({ path: `${SHOTS}/fit-${name}.png` });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // Scrollen blendet die Ablesung aus: erst das Scroll-Ereignis abwarten
    const b = await page.locator('.fitc .chart').boundingBox(), before = await tx(page, '#fitr'); await page.mouse.move(b.x + b.width * 0.4, b.y + 60); await page.waitForFunction((x) => document.querySelector('#fitr').textContent.trim() !== x && !/^Heute/.test(document.querySelector('#fitr').textContent), before); await page.mouse.move(5, 5); await page.waitForFunction(() => /^Heute/.test(document.querySelector('#fitr').textContent));
    await page.focus('.fitc .chart'); await page.keyboard.press('ArrowRight'); assert.match(await tx(page, '#fitr'), /nach Plan/); await page.click('[data-a=fitrng][data-n="365"]'); assert.equal(await page.getAttribute('[data-a=fitrng][data-n="365"]', 'aria-pressed'), 'true'); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Nährwerte: Reiter mit Kreisen, Tag und Schnitt, ohne Kalorien', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of [['desk', {}], ['handy', { width: 375, height: 812 }], ['dunkel', { dark: true }]]) {
    const { page, errs, ctx } = await open(o); assert.deepEqual(await page.$$eval('.nav a:not(.brand)', (l) => l.filter((a) => a.offsetParent || a.getClientRects().length).map((a) => a.innerText.trim())), name === 'handy' ? ['Heute', 'Essen', 'Training', 'Wettkampf', 'Verlauf'] : ['Heute', 'To-dos', 'Nährwerte', 'Küche', 'Plan', 'Ziele', 'Wettkampf', 'Kurven', 'Erholung', 'Mehr', 'Anleitung']); await nav(page, 'naehrwerte'); assert.match(await tx(page, 'main'), /noch nichts eingetragen/);
    await page.click('[data-a=add]'); await addFood(page, 'Haferflocken', 200); await addFood(page, 'Milch', 500); await addFood(page, 'Banane', 200); await page.click('[data-save]'); await page.waitForSelector('.pie'); assert.equal(await page.locator('.ri').count(), 20); assert.match(await tx(page, 'main'), /noch nicht als vollständig.*Kohlenhydrate \d+ %.*Vitamin C.*Kalzium/); assert.ok(!/▼|✓ gut/.test(await tx(page, 'main')));
    await page.click('[data-a=nut][data-n="7"]'); assert.match(await tx(page, 'main'), /noch keinen vollständigen Tag/); await nav(page, 'heute'); await page.check('[data-c=complete]'); await nav(page, 'naehrwerte'); assert.match(await tx(page, 'main'), /aus 1 vollständigen Tag.*(▼ niedrig|✓ gut)/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/nut-${name}.png`, fullPage: true });
    assert.match(await tx(page, '.pie'), /kcal/); await nav(page, 'mehr'); await page.check('[data-c=hideKcal]'); await nav(page, 'naehrwerte'); assert.ok(!/kcal/.test(await tx(page, 'main'))); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.nav a:not(.brand)')].every((a) => a.scrollWidth <= a.clientWidth))); assert.deepEqual(errs, []); await ctx.close();
  }
});

const VIEWS2 = [['desk', {}], ['handy', { width: 375, height: 812 }], ['dunkel', { dark: true }]];
const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && (!document.querySelector('dialog').open || document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth));
const shut = (p) => p.waitForFunction(() => !document.querySelector('dialog').open);
test('Küche: Woche planen, Allergie, Gericht tauschen, Einkaufsliste, eintragen', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, calls, ctx } = await open(o); await nav(page, 'kueche'); assert.match(await tx(page, '#shop'), /Füllt sich/); assert.ok(await page.$$eval('.mday', (l) => l.length > 0 && l.length <= 7)); await page.click('[data-a=kw][data-n="-1"]'); assert.match(await tx(page, 'main'), /war nichts geplant/); await page.click('[data-a=kw][data-n="0"]');
    await page.click('[data-a=menufill]'); await page.check('[data-mk="1"]'); await page.fill('[name=persons]', '2'); await page.check('[data-al=milch]'); assert.ok(await wide(page)); await page.click('[data-save]'); await shut(page); await page.waitForSelector('#shop [data-c=shop]');
    const shop = await tx(page, '#shop'); assert.match(shop, /für 2 Personen/); assert.ok(!/Mozzarella|Milch 1,5|Quark|Joghurt/.test(shop)); assert.equal(await page.locator('[data-a=menufill]').count(), 0);
    await page.locator('#shop [data-c=shop]').first().check(); await page.fill('#shopin', 'Spülmittel'); await page.click('[data-a=shopadd]'); await page.waitForFunction(() => /Spülmittel/.test(document.querySelector('#shop').textContent)); assert.ok(await page.locator('#shop [data-c=shop]').first().isChecked());
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/kueche-${name}.png`, fullPage: true }); assert.ok(await wide(page));
    const day = iso(Date.now()), dish = page.locator(`[data-a=dish][data-d="${day}"][data-k="2"]`), was = await dish.textContent(); await dish.click(); await page.click('[data-other]'); await page.click('[data-r="3"]'); await shut(page); assert.notEqual(await dish.textContent(), was);
    await page.evaluate(async () => { const s = await import('./js/store.js'); await s.setKv('food', { diet: 'alles', allergy: ['gluten', 'milch', 'soja', 'ei', 'fisch', 'sesam'], dislike: 'Reis, Quinoa' }); }); await nav(page, 'heute'); await nav(page, 'kueche'); assert.match(await tx(page, 'main'), /passt nicht zu deinen Allergien/);
    await nav(page, 'heute'); assert.match(await tx(page, 'main'), /Geplant/); await page.locator('.meal [data-a=dish]').last().click(); await page.click('[data-eat]'); await page.click('[data-save]'); await shut(page); assert.equal(await page.locator('.meal .drag').count(), 1); assert.deepEqual(errs, []); assert.equal(calls.length, 0); await ctx.close();
  }
});

test('Wettkampf: leer, Zeiten, Essensplan, Packliste bleibt für den nächsten', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await nav(page, 'wettkampf'); assert.match(await tx(page, 'main'), /Trag deinen nächsten Wettkampf ein/);
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), t = C.iso(Date.now()); await s.putMany('events', [{ id: 'a', type: 'race', name: 'Probe-Regatta', date: C.addDays(t, 12), days: 2, prio: 'B' }, { id: 'b', type: 'race', name: 'Hauptregatta', date: C.addDays(t, 60), days: 1, prio: 'A' }]); }); await nav(page, 'heute'); await nav(page, 'wettkampf');
    assert.match(await tx(page, 'main'), /Probe-Regatta.*noch 12 Tage.*Ort für Wetter.*gegen 08:00.*30–60 g.*zusammen 150–300 g/); await page.click('[data-a=racetime]'); await page.fill('[name=rstart]', '13:30'); await page.fill('[name=rhours]', '4'); await page.click('[data-save]'); await shut(page); assert.match(await tx(page, 'main'), /gegen 10:30.*zusammen 120–240 g.*gegen 17:30/);
    await page.check('[data-p=tick] >> nth=0'); await page.waitForFunction(() => /^1 von/.test(document.querySelector('#packn').textContent)); await page.fill('#packin', 'Glücksbringer'); await page.press('#packin', 'Tab'); await page.click('[data-p=add]'); await page.waitForFunction(() => /Glücksbringer/.test(document.querySelector('#pack').textContent)); await page.click('[data-p=edit]'); await page.click('[data-p=del] >> nth=1'); await page.waitForFunction(() => !/unterwegs/.test(document.querySelector('#pack').textContent)); await page.click('[data-p=edit]');
    assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/race-${name}.png`, fullPage: true });
    await page.selectOption('[data-c=race]', 'b'); assert.match(await tx(page, 'main'), /Hauptregatta.*noch 60 Tage.*gegen 08:00/); assert.match(await tx(page, '#pack'), /0 von.*Glücksbringer/); await page.reload(); await page.waitForSelector('#pack'); assert.match(await tx(page, '#pack'), /1 von.*Glücksbringer/); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Erholung und Ziele: Hinweise, Bestwerte, kein Abnehmziel', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await nav(page, 'erholung'); assert.match(await tx(page, 'main'), /zu wenige Werte/);
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), t = C.iso(Date.now()); await s.putMany('body', Array.from({ length: 28 }, (_, i) => ({ id: C.addDays(t, i - 27), date: C.addDays(t, i - 27), sleep: i > 20 ? 7.2 : 8.6, sleepQ: 2, tired: i > 20 ? 4 : 2, sore: 2, pain: 0, sick: 0, hr: i > 20 ? 56 : 49 }))); await s.putMany('workouts', Array.from({ length: 27 }, (_, i) => ({ id: 'w' + i, date: C.addDays(t, i - 27), sport: 'sail', title: 'Segeln', min: 60, rpe: 5, done: { min: i > 19 ? 150 : 60, rpe: 6 } }))); });
    await nav(page, 'heute'); await nav(page, 'erholung'); assert.match(await tx(page, 'main'), /7,2 h.*davor 8,6 h.*weniger als 8 Stunden.*müder als sonst, und dein Training.*Ruhepuls ist höher.*Mehrere Zeichen/); await page.click('[data-a=rng][data-n="28"]'); assert.equal(await page.locator('.amp > span').count(), 28); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/erh-${name}.png`, fullPage: true });
    await nav(page, 'ziele'); await page.click('[data-a=goal]'); await page.fill('[name=gtext]', '5 kg abnehmen'); await page.click('[data-save]'); await page.waitForFunction(() => /Sportarzt/.test(document.querySelector('#toast').textContent)); await page.fill('[name=gtext]', 'Zweimal pro Woche Kraft'); await page.click('[data-save]'); await shut(page); assert.match(await tx(page, 'main'), /Zweimal pro Woche Kraft/);
    for (const v of ['8', '10']) { await page.click('[data-a=best]'); await page.fill('[name=bname]', 'Klimmzüge'); await page.fill('[name=bval]', v); await page.selectOption('[name=bunit]', 'x'); await page.click('[data-save]'); await shut(page); } assert.match(await tx(page, '#toast'), /Neuer Bestwert/); assert.match(await tx(page, '#best'), /Klimmzüge: 10 Wiederholungen.*Start 8/); assert.match(await tx(page, 'main'), /Wochenrückblick.*Trainiert.*Wassertage/);
    assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/ziele-${name}.png`, fullPage: true }); await page.check('[data-c=goal]'); await page.waitForFunction(() => /Geschafft: 1/.test(document.querySelector('main').textContent)); await page.click('[data-a=bestlist]'); assert.match(await tx(page, 'dialog'), /Bestwert: 10/); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Wetter im Wochenplan: Ort wählen, eigener Ort im Trainingslager, Hinweise', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of [['desk', {}], ['handy', { width: 375, height: 812 }]]) {
    const { page, errs, calls, ctx } = await open(o), d0 = new Date(); d0.setHours(12, 0, 0, 0); const day = (n) => { const d = new Date(d0); d.setDate(d.getDate() + n); return iso(d); }, wx = () => calls.filter((c) => c.url.includes('api.open-meteo.com/v1/forecast'));
    const hourly = (w) => { const time = Array.from({ length: 16 * 24 }, (_, i) => `${day(Math.floor(i / 24))}T${String(i % 24).padStart(2, '0')}:00`), f = (v) => time.map(() => v); return { time, temperature_2m: f(12), weather_code: f(61), precipitation_probability: f(70), wind_speed_10m: f(w), wind_gusts_10m: f(w + 12), wind_direction_10m: f(225) }; };
    ctx.mock = (q) => (q.url().includes('geocoding') ? { json: { results: q.url().includes('Kiel') ? [{ name: 'Kiel', admin1: 'Schleswig-Holstein', country: 'Deutschland', latitude: 54.3213, longitude: 10.1349 }] : [{ name: 'Palma <b>', admin1: 'Balearen', country: 'Spanien', latitude: 39.57, longitude: 2.65 }] } } : { json: { hourly: hourly(q.url().includes('39.57') ? 9 : 20) } });
    await nav(page, 'training'); assert.equal(calls.length, 0); await page.click('.btn.pri[data-a=newwk]'); await page.click('[data-save]'); await page.waitForFunction(() => !document.querySelector('dialog').open); await page.click('[data-a=wxset]'); await page.fill('[name=place]', 'Kiel'); await page.click('[data-save]'); assert.ok(await page.evaluate(() => document.querySelector('dialog').open)); await page.click('[data-find]'); await page.click('[data-pl="0"]'); await page.click('[data-save]');
    await page.waitForSelector('.wx'); assert.match(await tx(page, '.day.today'), /12° · 20 kn SW, Böen 32.*starke Böen bis 32 kn/); assert.match(wx()[0].url, /latitude=54.32&longitude=10.13&/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/wx-${name}.png` });
    await page.click('.day.today .wx'); assert.match(await tx(page, 'dialog'), /Kiel.*Regen.*20 kn SW.*Open-Meteo/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/wx2-${name}.png` }); await page.click('[data-x]');
    await page.click('.row [data-a=ev][data-t=race]:visible, [data-a=ev]:visible >> nth=0'); await page.selectOption('[name=etype]', 'camp'); await page.fill('[name=date]', day(0)); await page.click('[data-save]'); await page.waitForFunction(() => /Ort für Wetter eintragen/.test(document.querySelector('.day.today').textContent)); await page.click('.day.today .link[data-a=ev]'); await page.fill('[name=place]', 'Palma'); await page.press('[name=place]', 'Enter'); await page.click('[data-pl="0"]'); await page.click('[data-save]');
    await page.waitForFunction(() => /9 kn SW, Böen 21/.test(document.querySelector('.day.today').textContent)); assert.equal(wx().length, 2); await page.reload(); await nav(page, 'training'); await page.waitForSelector('.wx'); assert.equal(wx().length, 2, 'zu oft geladen'); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Belastung einstellen: Woche und ganzer Plan, Vorschau, zurück', { skip, timeout: 90000 }, async () => {
  for (const o of [{}, { width: 375, height: 812 }]) {
    const { page, errs, ctx } = await open(o); await nav(page, 'training'); await page.click('[data-v=plan]'); await page.click('[data-a=planedit]'); const closed = () => page.waitForFunction(() => !document.querySelector('dialog').open), pct = (n) => page.fill('[name=epct]', String(n)), G = () => page.evaluate(async () => { const s = await import('./js/store.js'), c = await import('./js/calc.js'), o = {}; for (const w of s.all('workouts')) { const m = c.monday(w.date); o[m] = (o[m] || 0) + w.min; } return Object.entries(o).sort().map((x) => x[1]); });
    await page.fill('[name=name]', 'Meisterschaft'); await page.fill('[name=date]', await page.evaluate(async () => { const c = await import('./js/calc.js'); return c.addDays(c.iso(Date.now()), 110); })); await page.click('[data-save]'); await closed(); await page.click('[data-a=planedit]'); await page.click('[data-save]'); await page.waitForSelector('.season'); const a = await G();
    await page.click('[data-v=week]'); await page.click('[data-a=wknav][data-n="1"]'); await page.click('.note [data-a=ease]'); assert.match(await tx(page, '#eprev'), /100 %: noch .*Wie die App/); await pct(60); assert.match(await tx(page, '#eprev'), /60 %: noch .* jetzt .*nichts Hartes/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/ease-${o.width || 'desk'}.png` }); await page.click('[data-save]'); await closed(); assert.match(await tx(page, 'main'), /leichter gestellt \(60 %\)/); const b = await G(), hit = b.map((x, i) => x < a[i]); assert.equal(hit.filter(Boolean).length, 1, `${a} → ${b}`); if (SHOTS) await page.screenshot({ path: `${SHOTS}/ease2-${o.width || 'desk'}.png` });
    await page.click('[data-v=plan]'); await page.click('.card [data-a=ease]'); await page.selectOption('[name=escope]', 'all'); await pct(80); assert.match(await tx(page, '#eprev'), /im Schnitt/); await page.click('[data-save]'); await closed(); const c = await G(), S = (l) => l.reduce((x, y) => x + y); assert.ok(S(c) < 0.92 * S(a));
    await page.click('.card [data-a=ease]'); await page.selectOption('[name=escope]', 'all'); await pct(120); assert.match(await tx(page, '#eprev'), /nicht härter/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/ease3-${o.width || 'desk'}.png` }); await page.click('[data-save]'); await closed(); assert.ok(S(await G()) > S(a));
    await page.click('.card [data-a=ease]'); await page.selectOption('[name=escope]', 'all'); await page.click('[data-zero]'); await page.click('[data-save]'); await closed(); assert.deepEqual(await G(), a); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Jahresplan laden: Auswahl, Hauptwettkampf, Plan daraus, neue Version ersetzt die alte', { skip, timeout: 90000 }, async () => {
  const { page, errs, calls, ctx } = await open(), day = (n) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() + n); return iso(d); }, m0 = day(0).slice(0, 7), E = () => page.evaluate(async () => (await import('./js/store.js')).all('events')), W = () => page.evaluate(async () => (await import('./js/store.js')).all('workouts'));
  const load = async (bars) => { await page.setInputFiles('[data-year]', { name: 'plan.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(yearXlsx(m0, 8, bars)) }); }, gone = () => page.waitForFunction(() => !document.querySelector('dialog').open);
  const A = [[day(20), 5, 1, 1, 'Lager <b>Süd</b>'.replace(/</g, '&lt;')], [day(40), 4, 1, 1, 'Lager nur BB'], [day(60), 2, 1, 2, 'Pokal'], [day(120), 5, 1, 2, 'EM See TBC'], [day(30), 8, 0, 3], [day(19), 1, 1, 5]];
  await nav(page, 'training'); await page.click('[data-a=year]'); await page.setInputFiles('[data-year]', { name: 'x.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('kaputt, aber lang genug für den Test') }); await page.waitForSelector('dialog .note.bad');
  await load(A); await page.waitForSelector('[name=ygrp]'); assert.match(await tx(page, 'dialog'), /Lager <b>Süd<\/b>.*noch unsicher/); await page.click('[data-save]'); await page.waitForFunction(() => /Gruppe wählen/.test(document.querySelector('#toast').textContent)); await page.selectOption('[name=ygrp]', 'AA');
  assert.equal(await page.locator('[data-y]:checked').count(), 3); assert.match(await page.locator('[name=ymain] option:checked').textContent(), /EM See/); await page.click('[data-save]'); await gone(); let e = await E(); assert.equal(e.length, 5); assert.deepEqual(e.filter((x) => x.prio === 'A').map((x) => x.name), ['EM See TBC']);
  await page.click('[data-a=planedit]'); await page.click('[data-save]'); await page.waitForSelector('.season'); assert.equal((await W()).filter((w) => w.date === day(19)).length, 0); assert.equal((await W()).filter((w) => w.date === day(20)).length, 2);
  await page.click(`[data-a=ev][data-id="jp:race:${day(60)}"]`); await page.fill('[name=name]', 'Mein Pokal'); await page.click('[data-save]'); await gone();
  await page.evaluate(async (id) => { const s = await import('./js/store.js'); await s.setKv('race', { [id]: { start: '10:30', ok: ['Schwimmweste'] } }); }, `jp:race:${day(120)}`);
  await page.click('[data-a=year]'); await load([[day(27), 5, 1, 1, 'Lager neu'], [day(60), 2, 1, 2, 'Pokal'], [day(127), 5, 1, 2, 'EM See']]); await page.waitForSelector('[data-y]'); assert.match(await tx(page, 'dialog'), /schon eingetragen/); await page.click('[data-save]'); await gone(); assert.match(await tx(page, '#toast'), /übernommen · Plan angepasst/);
  e = await E(); assert.deepEqual(e.map((x) => x.name).sort(), ['EM See', 'Lager neu', 'Mein Pokal']); const race = await page.evaluate(async () => (await import('./js/store.js')).kv('race')); assert.deepEqual(Object.keys(race), [e.find((x) => x.name === 'EM See').id]); assert.equal(Object.values(race)[0].start, '10:30'); assert.equal((await W()).filter((w) => w.date === day(127)).length, 1); assert.equal(calls.length, 0, 'Datei bleibt auf dem Gerät'); assert.deepEqual(errs, []); await ctx.close();
});

test('Morgen-Check: antippen, Training leichter und zurück, krank', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of [['desk', {}], ['handy', { width: 375, height: 812 }]]) {
    const { page, errs, ctx } = await open(o), tap = (k, n) => page.click(`[data-a=chk][data-k=${k}][data-n="${n}"]`), W = () => page.evaluate(async () => (await import('./js/store.js')).all('workouts').map((w) => [w.min, w.rpe]));
    await page.click('[data-a=newwk]'); await page.click('[data-save]'); await page.waitForFunction(() => !document.querySelector('dialog').open); if (SHOTS) await page.screenshot({ path: `${SHOTS}/check-${name}.png` });
    for (const [k, n] of [['sleepQ', 0], ['tired', 5], ['sore', 1], ['pain', 0], ['sick', 0]]) await tap(k, n);
    await page.click('[data-a=soften]'); await page.waitForSelector('[data-a=unsoften]'); assert.deepEqual(await W(), [[55, 4]]); if (SHOTS) await page.screenshot({ path: `${SHOTS}/check2-${name}.png` }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await page.click('[data-a=unsoften]'); await page.waitForSelector('[data-a=soften]'); assert.deepEqual(await W(), [[90, 5]]);
    await page.click('[data-a=chkopen]'); await tap('sick', 1); await page.waitForFunction(() => /Heute Pause/.test(document.querySelector('main').textContent)); await page.click('[data-a=ev][data-t=sick]'); assert.equal(await page.inputValue('[name=etype]'), 'sick'); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Barcode: Produkt wird gefunden und gemerkt, unbekanntes lässt sich anlegen', { skip, timeout: 60000 }, async () => {
  const { page, ctx, calls } = await open();
  ctx.mock = (q) => (q.url().includes('4006381333931') ? { json: { product: { product_name: 'Riegel', brands: 'Test', serving_quantity: 40, nutriments: { 'energy-kcal_100g': 400, proteins_100g: 10, carbohydrates_100g: 60, fat_100g: 12 } } } } : { status: 404, json: {} });
  await page.click('.btn.pri[data-a=add]'); await page.click('[data-w=code]'); await page.fill('[name=ean]', '4006381333931'); await page.click('[data-ean]'); await page.waitForSelector('.it'); assert.match(await tx(page, '#items'), /Riegel \(Test\).*160 kcal/);
  await page.click('[data-w=code]'); await page.fill('[name=ean]', '4006381333931'); await page.click('[data-ean]'); await page.waitForFunction(() => document.querySelectorAll('.it').length === 2); assert.equal(calls.length, 1, 'zweites Mal aus dem eigenen Speicher');
  await page.click('[data-w=code]'); await page.fill('[name=ean]', '96385074'); await page.click('[data-ean]'); await page.fill('[name=o_name]', 'Neu'); await page.fill('[name=o_kcal]', '100'); await page.click('#way [data-ok]'); await page.waitForFunction(() => document.querySelectorAll('.it').length === 3);
  await ctx.close();
});

test('Vakaros-Session und Garmin-Datei übernehmen', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await open();
  await page.goto(base + '#training'); await page.click('[data-a=import]'); await page.waitForFunction(() => /keine Sessions/.test(document.querySelector('#vak').textContent));
  assert.ok(!(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).includes('vakaros-analyse'), 'keine leere Datenbank angelegt'); await page.click('[data-x]');
  await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('vakaros-analyse', 2); r.onupgradeneeded = () => { r.result.createObjectStore('sessions', { keyPath: 'id' }).createIndex('start', 'start'); r.result.createObjectStore('videos', { keyPath: 'id' }); }; r.onsuccess = () => { const start = Math.max(Date.now() - 3600000, new Date().setHours(0, 0, 0, 0)), t = r.result.transaction('sessions', 'readwrite'); t.objectStore('sessions').put({ id: 'a', name: 'Kieler Bucht', start, raw: 'x', summary: { start, duration: 5400, kcal: 650, sweatMl: 900, maxSpeed: 12.34, nTacks: 14, nGybes: 8, tackLoss: 8.25, vmgUp: 3.1, distance: 18520 } }); t.oncomplete = () => { r.result.close(); res(); }; }; }));
  await page.click('[data-a=import]'); await page.check('[data-v="0"]'); await page.click('[data-tv]'); await page.waitForFunction(() => /Kieler Bucht/.test(document.querySelector('main').textContent)); assert.match(await tx(page, 'main'), /Kieler Bucht.*1:30 h.*erledigt/); await nav(page, 'ziele'); assert.match(await tx(page, '#water'), /1 von 140/); await nav(page, 'training');
  await page.locator('.wk', { hasText: 'Kieler Bucht' }).click(); assert.match(await tx(page, 'dialog'), /10 sm.*12,3 kn.*14 \/ 8.*8,3 m/); assert.equal(await page.getAttribute('dialog a[href^="../#"]', 'href'), '../#s=a'); await page.click('[data-x]'); await nav(page, 'verlauf'); assert.match(await tx(page, 'main'), /Segeln, aus der Analyse/); await nav(page, 'training');
  await nav(page, 'ziele'); await page.click('[data-a=water]'); await page.fill('[name=wgoal]', '100'); await page.fill('[name=wextra]', '20'); await page.click('[data-save]'); await page.waitForFunction(() => /21 von 100/.test(document.querySelector('#water').textContent)); await nav(page, 'training');
  await page.click('[data-a=import]'); await page.setInputFiles('[data-fit]', file('watch')); await page.waitForFunction(() => /1 übernommen/.test(document.querySelector('#toast').textContent));
  assert.deepEqual(errs, []); await ctx.close();
});

test('Intervals.icu: holen, Werte ergänzen, Plan senden', { skip, timeout: 60000 }, async () => {
  const { page, errs, calls, ctx } = await open(); const d = await page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; });
  await nav(page, 'mehr'); await page.click('[data-a=icu]'); await page.fill('[name=key]', 'geheim');
  ctx.mock = (q) => ({ json: q.url().includes('wellness') ? [{ id: d, restingHR: 48, sleepSecs: 28800, hrv: 80 }] : q.method() === 'POST' ? [] : [{ id: 'i1', start_date_local: d + 'T08:00:00', type: 'Run', name: 'Dauerlauf', moving_time: 3000, calories: 520 }, { id: 'i2', source: 'STRAVA', _note: 'x' }] });
  await page.click('[data-save]'); await page.waitForSelector('[data-show]'); assert.match(await tx(page, 'dialog'), /1 übernommen.*1 Eintrag kam ohne Daten/); assert.match(calls[0].url, /oldest=\d{4}-/); await page.click('[data-show]'); await page.waitForSelector('.month'); await page.click('[data-v=week]'); await page.waitForFunction(() => /Dauerlauf/.test(document.querySelector('main').textContent));
  // beim Öffnen von selbst, höchstens stündlich; Gelöschtes kommt nicht zurück
  let n = calls.length; await page.reload(); await page.waitForSelector('.head'); assert.equal(calls.length, n); await page.evaluate(async () => { const s = await import('./js/store.js'); await s.setKv('icuLast', 0); }); const old = ctx.mock; ctx.mock = (q) => (q.url().includes('activities') ? { json: [{ id: 'i1', start_date_local: d + 'T08:00:00', type: 'Run', moving_time: 3000, icu_training_load: 47 }, { id: 'i3', start_date_local: d + 'T12:00:00', type: 'Sail', name: 'Segeln neu', moving_time: 0, elapsed_time: 5400 }] } : old(q));
  await page.reload(); await page.waitForFunction(() => /1 neue Aktivität/.test(document.querySelector('#toast').textContent)); assert.equal(await page.evaluate(async () => (await import('./js/store.js')).all('workouts').find((w) => w.ext === 'i:i1').done.tl), 47); await nav(page, 'training'); await page.locator('.wk', { hasText: 'Segeln neu' }).click(); await page.click('[data-del]'); await page.waitForFunction(() => !document.querySelector('dialog').open);
  await page.evaluate(async () => { const s = await import('./js/store.js'); await s.setKv('icuLast', 0); }); n = calls.length; await page.reload(); await page.waitForFunction(async () => (await import('./js/store.js')).kv('icuLast') > 0); assert.ok(calls.length > n); assert.ok(!/Segeln neu/.test(await tx(page, 'main'))); assert.match(await tx(page, 'main'), /Dauerlauf/); await nav(page, 'heute'); assert.match(await tx(page, 'main'), /8 h Schlaf · Ruhepuls 48/);
  await nav(page, 'training'); await page.click('.btn.pri[data-a=newwk]'); await page.click('[data-save]'); await page.waitForFunction(() => !document.querySelector('dialog').open); await page.click('[data-a=import]'); await page.click('[data-push]'); await page.waitForSelector('[data-ok]'); assert.match(await tx(page, 'dialog'), /1 Einheit steht jetzt/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/senden.png` }); await page.click('[data-ok]');
  const ev = JSON.parse(calls.at(-1).body)[0]; assert.equal(ev.category, 'WORKOUT'); assert.match(calls.at(-1).url, /events\/bulk\?upsert=true/); assert.ok(!/alten Stand|Plan hat sich geändert/.test(await tx(page, 'main'))); if (SHOTS) await page.screenshot({ path: `${SHOTS}/senden2.png`, fullPage: true });
  // gestrichen → Hinweis, neu senden löscht genau diese; scheitert das Löschen, bleibt der Hinweis
  await page.locator('.wk', { hasText: 'geplant' }).first().click(); await page.click('[data-del]'); await page.waitForSelector('.note [data-a=icusend]'); const ok = ctx.mock; ctx.mock = (q) => (/bulk-delete/.test(q.url()) ? { status: 500, json: {} } : ok(q)); await page.click('.note [data-a=icusend]'); await page.waitForFunction(() => /Fehler 500/.test(document.querySelector('#toast').textContent)); assert.ok(await page.$('.note [data-a=icusend]'));
  ctx.mock = (q) => (/bulk-delete/.test(q.url()) ? { json: { eventsDeleted: 1 } } : ok(q)); await page.click('.note [data-a=icusend]'); await page.waitForSelector('[data-ok]'); assert.deepEqual(JSON.parse(calls.at(-1).body), [{ external_id: ev.external_id }]); await page.click('[data-ok]'); assert.ok(!(await page.$('.note [data-a=icusend]'))); assert.equal(errs.length, 1); assert.match(errs[0], /status of 500/); // nur der absichtliche Fehler await ctx.close();
});

test('Saison, Rezept, Schweißtest, Blutwert, Backup ohne Schlüssel, zurückladen', { skip, timeout: 90000 }, async () => {
  const { page, errs, ctx } = await open();
  await nav(page, 'training');
  await page.click('[data-a=newwk] >> nth=0'); await page.selectOption('[name=rep]', '4'); await page.click('[data-save]'); await page.click('[data-a=copyweek]'); await page.click('[data-a=cal][data-v=month]'); await page.waitForSelector('.month');
  await nav(page, 'mehr'); await page.click('[data-a=recipes]'); await page.click('[data-new]'); await addFood(page, 'Haferflocken', 80); await addFood(page, 'Banane', 100); await page.fill('[name=title]', 'Porridge'); await page.fill('[name=portions]', '1'); await page.click('[data-save]'); await page.waitForFunction(() => /1 gespeichert/.test(document.querySelector('main').textContent));
  await page.click('[data-a=sweat]'); await page.fill('[name=before]', '62,5'); await page.fill('[name=after]', '61,7'); await page.click('[data-save]'); await page.waitForFunction(() => /0,87 l je Stunde/.test(document.querySelector('dialog').textContent)); await page.click('[data-x]');
  await page.click('[data-a=ai]'); await page.fill('[name=key]', 'sk-ant-geheim'); await page.click('[data-save]');
  await nav(page, 'heute'); await page.click('.btn.pri[data-a=add]'); await addFood(page, 'Porridge'); await page.click('[data-save]'); await page.waitForSelector('.entry'); await page.check('[data-c=complete]');
  await nav(page, 'verlauf'); await page.click('[data-a=lab]'); await page.fill('[name=name]', 'Ferritin'); await page.fill('[name=value]', '22'); await page.fill('[name=lo]', '30'); await page.click('[data-save]'); await page.waitForFunction(() => /Ferritin.*unter/s.test(document.querySelector('main').textContent));
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('[data-a=csv]')]); assert.match(readFileSync(await csv.path(), 'utf8'), /Porridge;180;/);
  await nav(page, 'mehr'); const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a=backup]')]); const bak = readFileSync(await dl.path(), 'utf8'); assert.ok(!bak.includes('geheim')); assert.deepEqual(errs, []); await ctx.close();
  const two = await open({ profile: false }); await two.page.setInputFiles('[data-c=restore]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(bak) }); await two.page.waitForSelector('.entry'); assert.match(await tx(two.page, 'main'), /Porridge/); assert.deepEqual(two.errs, []); await two.ctx.close();
});

test('Beide Apps offline auf derselben Adresse, keine löscht den Cache der anderen', { skip, timeout: 60000 }, async () => {
  const ctx = await browser.newContext(), page = await ctx.newPage();
  await page.goto(base); await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; });
  await page.goto(base + '../'); await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; }); await page.waitForTimeout(1500);
  const k = await page.evaluate(() => caches.keys()); assert.ok(k.some((x) => x.startsWith('va-')) && k.some((x) => x.startsWith('et-')), k.join());
  await ctx.setOffline(true); await page.goto(base); await page.waitForSelector('[data-a=first]'); await page.goto(base + '../'); await page.waitForSelector('#file-input', { state: 'attached' }); await ctx.close();
});

test('Handy und iPad: nichts ragt seitlich heraus', { skip, timeout: 90000 }, async () => {
  for (const [name, o] of [['handy', { width: 375, height: 812 }], ['handy-dunkel', { width: 375, height: 812, dark: true }], ['ipad', { width: 1180, height: 820 }]]) {
    const { page, ctx, errs } = await open(o);
    await page.evaluate(async () => { // drei Wochen Beispieldaten
      const { putMany, uid } = await import('./js/store.js'), { addDays, iso } = await import('./js/calc.js'), { BASE } = await import('./js/foods.js'), t = iso(Date.now()), f = (q, g) => { const x = BASE.find((b) => b.name.startsWith(q)); return { name: x.name, g, n: x.n, fid: x.id, src: x.src }; }, m = [], w = [], b = [];
      for (let i = -20; i <= 0; i++) { const date = addDays(t, i); m.push({ id: uid(), date, time: '07:15', title: '', items: [f('Haferflocken', 80), f('Kuhmilch 3,5', 250), f('Banane', 120)] }, { id: uid(), date, time: '12:40', title: 'Nudeln mit Bolognese', items: [f('Nudeln, gekocht', 320 + i * 4), f('Bolognesesoße', 180), f('Apfelschorle', 300)] }, { id: uid(), date, time: '18:50', title: '', items: [f('Vollkornbrot', 150), f('Gouda', 60), f('Hühnerei', 120), f('Tomaten', 120)] }); b.push({ id: date, date, complete: i > -8, sleep: 7.5 + (i % 3) * 0.5, hr: 52 + i % 4, drink: 750 }); if (i % 3) w.push({ id: uid(), date, time: '15:30', sport: i % 2 ? 'sail' : 'gym', title: i % 2 ? 'Bootstraining' : 'Kraft Rumpf', min: i % 2 ? 150 : 60, rpe: 6, ...(i ? { done: { min: i % 2 ? 150 : 60, rpe: 6 } } : {}) }); }
      w.push({ id: uid(), date: t, time: '15:30', sport: 'sail', title: 'Starttraining', min: 150, rpe: 7 }); await putMany('meals', m); await putMany('workouts', w); await putMany('body', b); await putMany('events', [{ id: uid(), name: 'Kieler Woche', date: addDays(t, 63), days: 4, prio: 'A' }]);
    });
    await page.reload(); await page.waitForSelector('.entry');
    for (const v of ['heute', 'naehrwerte', 'kueche', 'training', 'ziele', 'wettkampf', 'verlauf', 'erholung', 'mehr']) { await nav(page, v); await page.waitForTimeout(200); if (v === 'training') { await page.click('[data-v=plan]'); await page.click('[data-a=planedit]'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-planform.png` }); assert.ok(await page.evaluate(() => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth)); await page.click('[data-save]'); await page.waitForSelector('.season'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-plan.png`, fullPage: true }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await page.click('[data-v=week]'); } if (v === 'verlauf') await page.click('[data-a=rng][data-n="28"]');
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(over <= 0, `${name}/${v}: ${over}px`); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${v}.png`, fullPage: true }); }
    await nav(page, 'heute'); await page.click('[data-a=ideas]'); assert.ok(await page.evaluate(() => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-ideen.png` }); await page.click('[data-x]');
    await page.click('.btn.pri[data-a=add]'); await page.fill('#q', 'brot'); await page.click('#hits [data-i="0"]'); await page.fill('#q', 'käse'); assert.ok(await page.evaluate(() => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-essen.png` });
    assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Allergene beim Barcode: Rückfrage, Hinweis, fehlende Angaben, ältere Produkte', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx, calls } = await open({ width: 375, height: 812 }), P = (o) => ({ json: { product: { product_name: 'Riegel', nutriments: { 'energy-kcal_100g': 400 }, ...o } } });
  let answer = P({ allergens_tags: ['en:nuts', 'en:milk'], traces_tags: ['en:peanuts'], ingredients_text_de: 'Zucker, Haselnüsse' }); ctx.mock = () => answer;
  await page.evaluate(async () => { const s = await import('./js/store.js'); await s.setKv('food', { diet: 'all', allergy: ['nuss'], dislike: '' }); await s.put('foods', { id: 'o:96385074', code: '96385074', name: 'Altes Produkt', n: { kcal: 100 }, portion: 50, src: 'Open Food Facts' }); });
  const scan = async (c) => { await page.click('[data-w=code]'); await page.fill('[name=ean]', c); await page.click('[data-ean]'); };
  await page.click('.btn.pri[data-a=add]'); await scan('4006381333931'); await page.waitForSelector('[data-yes]'); assert.match(await tx(page, '#way'), /Riegel enthält Nüsse/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/al1.png` });
  await page.click('[data-no]'); assert.equal(await page.locator('.it').count(), 0); await scan('4006381333931'); await page.click('[data-yes]'); assert.match(await tx(page, '.it'), /Enthält Nüsse/); assert.equal(calls.length, 1);
  answer = P({ allergens_tags: ['en:nuts'] }); await scan('96385074'); await page.waitForSelector('[data-yes]'); assert.equal(calls.length, 2, 'Allergene einmal nachgeholt'); assert.match(await tx(page, '#way'), /Altes Produkt enthält Nüsse/); await page.click('[data-no]');
  answer = P({ product_name: 'Ohne Angaben' }); await scan('4000417025005'); await page.waitForFunction(() => document.querySelectorAll('.it').length === 2); assert.match(await page.locator('.it').last().textContent(), /Keine Angaben zu Allergenen/);
  await page.locator('#items').scrollIntoViewIfNeeded(); if (SHOTS) await page.screenshot({ path: `${SHOTS}/al2.png` }); await page.click('[data-save]'); await page.waitForSelector('.entry'); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errs, []); await ctx.close();
});

test('Pulszonen und Schweiß von der Uhr: Einheit, Erholung, Trinken', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of [['desk', {}], ['handy', { width: 375, height: 812 }], ['dunkel', { dark: true }]]) {
    const { page, errs, ctx } = await open(o); await nav(page, 'erholung'); assert.match(await tx(page, '#hrz'), /kommen von Intervals\.icu/);
    await page.evaluate(async () => { const s = await import('./js/store.js'), c = await import('./js/calc.js'), t = c.iso(Date.now()); await s.putMany('workouts', [0, 1, 2].map((k) => ({ id: 'p' + k, date: c.addDays(t, -k), time: '10:00', sport: 'run', title: 'Lockerer Lauf', min: 50, rpe: 3, ext: 'i:' + k, done: { min: 50, hr: 150, hrMax: 188, sweatMl: 750, hrz: [600, 1200, 600, 400, 200], hrb: [130, 148, 162, 175, 200] } }))); });
    await nav(page, 'heute'); assert.match(await tx(page, '.fuel'), /geschätzt aus 3 Trainings mit deiner Uhr.*Laut Uhr hast du etwa 0,8 l geschwitzt/);
    await nav(page, 'erholung'); assert.match(await tx(page, '#hrz'), /locker 60 %.*mittel 20 %.*hart 20 %.*Aus 3 Trainings.*3 locker geplante/); await page.locator('#hrz').scrollIntoViewIfNeeded(); if (SHOTS) await page.screenshot({ path: `${SHOTS}/hr-${name}.png` });
    await nav(page, 'training'); await page.locator('.wk', { hasText: 'Lockerer Lauf' }).first().click(); assert.match(await tx(page, 'dialog'), /Geplant war locker.*Zone 5 ab 176.*Höchster Puls 188/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/hr2-${name}.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Küche: Tagesansicht, Gerichte ziehen mit Maus und Finger, Auswahl, Gericht speichern', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open({ ...o, height: 812 }), D = (n) => page.evaluate(async (k) => { const C = await import('./js/calc.js'); return C.addDays(C.iso(Date.now()), k); }, n), t = await D(0), t1 = await D(1), t2 = await D(2);
    await page.evaluate(async (l) => { const s = await import('./js/store.js'); await s.setKv('food', { diet: 'alles', allergy: [], dislike: '' }); await s.setKv('menuSet', { kinds: [1, 2], persons: 1 }); const x = (name) => ({ name, own: true, min: 10, steps: ['Kochen'], items: [{ name: 'Reis, roh', g: 100, n: { kcal: 350, c: 78, p: 7, f: 1 } }] }); await s.setKv('menu', { [l[0]]: { 1: x('Mittag A'), 2: x('Abend A') }, [l[1]]: { 2: x('Abend B') } }); }, [t, t1]);
    const M = () => page.evaluate(async () => { const m = (await import('./js/store.js')).kv('menu'); return Object.fromEntries(Object.entries(m).flatMap(([d, x]) => Object.entries(x).map(([k, y]) => [`${d}|${k}`, y.name]))); }), until = (c, n) => page.waitForFunction(async ([a, b]) => { const [d, k] = a.split('|'); return ((await import('./js/store.js')).kv('menu')[d]?.[k]?.name || '') === b; }, [c, n]);
    await nav(page, 'kueche'); await page.click('[data-a=kview][data-n=day]'); assert.equal(await page.locator('.mday').count(), 1); assert.equal(await page.locator('.mday .slot').count(), 4); assert.match(await tx(page, '#shop'), /für heute/); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/kt-${name}.png` });
    const mid = async (c) => { const b = await page.locator(`[data-cell="${c}"]`).boundingBox(); return [b.x + 60, b.y + b.height / 2]; }, grip = (c) => page.locator(`.grip[data-from="${c}"]`);
    // am selben Tag: Mittag gegen Abend
    await grip(`${t}|1`).scrollIntoViewIfNeeded(); const g = await grip(`${t}|1`).boundingBox(), [, y] = await mid(`${t}|2`); await page.mouse.move(g.x + 20, g.y + 20); await page.mouse.down(); await page.mouse.move(g.x + 20, g.y + 30); await page.mouse.move(g.x + 20, y, { steps: 5 }); assert.equal(await page.locator('.slot.over').count(), 1); if (SHOTS) await page.screenshot({ path: `${SHOTS}/kz-${name}.png` }); await page.mouse.up(); await until(`${t}|1`, 'Abend A'); assert.equal((await M())[`${t}|2`], 'Mittag A'); assert.equal(await page.locator('dialog[open]').count(), 0);
    // nächster Tag füllen, Liste
    await page.click('[data-a=kw][data-n="1"]'); await page.click('[data-a=menufill]'); await page.waitForFunction(() => !document.querySelector('[data-a=menufill]')); assert.equal((await M())[`${t1}|2`], 'Abend B'); assert.equal(Object.keys(await M()).length, 4, 'nur dieser Tag wurde gefüllt'); await page.waitForTimeout(450);
    await grip(`${t1}|2`).click(); assert.match(await tx(page, 'dialog'), /Tauschen mit.*Abend B.*noch frei/); await page.locator('[data-to]', { hasText: 'Mittag A' }).click(); await until(`${t}|2`, 'Abend B'); assert.equal((await M())[`${t1}|2`], 'Mittag A');
    // Gericht speichern
    await page.locator(`[data-a=dish][data-d="${t1}"][data-k="2"]`).click(); await page.click('[data-keep]'); await page.waitForFunction(() => /✓ Gespeichert/.test(document.querySelector('[data-keep]').textContent)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/ks-${name}.png` }); await page.click('[data-x]'); await page.locator(`[data-a=dish][data-d="${t1}"][data-k="2"]`).click(); assert.ok(await page.locator('[data-keep]').isDisabled()); await page.click('[data-x]'); assert.equal(await page.evaluate(async () => (await import('./js/store.js')).all('recipes').length), 1);
    // Woche: mit dem Finger in den nächsten Tag (nur wenn beide in dieser Woche liegen)
    await page.click('[data-a=kview][data-n=week]'); const wk = await page.$$eval('[data-day]', (l) => l.map((x) => x.dataset.day)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/kw-${name}.png`, fullPage: true });
    if (wk.length > 1) { const [a, b] = wk, was = await M(); const has = was[`${a}|2`]; if (has) { const cdp = await ctx.newCDPSession(page), touch = (type, x, yy) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy }] }); await page.locator(`[data-day="${b}"]`).evaluate((x) => x.scrollIntoView({ block: 'center' })); await page.waitForTimeout(80); const f = await grip(`${a}|2`).boundingBox(), [, yb] = await mid(`${b}|2`); await touch('touchStart', f.x + 20, f.y + 20); await touch('touchMove', f.x + 20, f.y + 32); await touch('touchMove', f.x + 20, (f.y + yb) / 2); await touch('touchMove', f.x + 20, yb); await touch('touchEnd'); await until(`${b}|2`, has); assert.equal((await M())[`${a}|2`], was[`${b}|2`]); } }
    await page.click('.dayb >> nth=-1'); assert.equal(await page.locator('.mday').count(), 1); assert.ok(await wide(page)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Ziele: Fortschritt, Wochenziel, Bestwert, Feier', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await nav(page, 'ziele'); const add = async (kind, f) => { await page.click('.card [data-a=goal]'); await page.selectOption('[name=gkind]', kind); await f(); await page.click('[data-save]'); await shut(page); };
    await add('free', () => page.fill('[name=gtext]', 'Rollwende sicher können')); await add('week', async () => { await page.fill('[name=gn]', '2'); await page.selectOption('[name=gsport]', 'gym'); }); await add('best', async () => { await page.fill('[name=gname]', 'Klimmzüge'); await page.fill('[name=gtarget]', '12'); });
    assert.equal(await page.locator('.goal').count(), 3); const G = (t) => page.locator('.goal', { hasText: t }); await G('Rollwende').locator('[data-n="50"]').click(); await page.waitForSelector('.goal [data-n="50"][aria-pressed=true]'); assert.match(await G('Rollwende').textContent(), /50 % geschafft/); assert.equal(await page.locator('.party').count(), 0);
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), t = C.iso(Date.now()), m = C.monday(t), W = (id, date) => ({ id, date, sport: 'gym', title: 'Kraft', min: 60, rpe: 5, done: { min: 60 } }); await s.putMany('workouts', [W('a', t), W('b', t), ...[1, 2, 4].flatMap((k) => [W(`c${k}`, C.addDays(m, -7 * k)), W(`d${k}`, C.addDays(m, 2 - 7 * k))])]); await s.setKv('goals', s.kv('goals').map((g) => ({ ...g, from: C.addDays(m, -28) }))); await s.setKv('best', [{ id: '1', name: 'Klimmzüge', unit: 'x', value: 6, date: C.addDays(t, -20) }, { id: '2', name: 'Klimmzüge', unit: 'x', value: 9, date: t }]); });
    await nav(page, 'heute'); await nav(page, 'ziele'); await page.waitForSelector('.party'); assert.match(await tx(page, '.party'), /Wochenziel geschafft/); assert.match(await G('2× pro Woche').textContent(), /2 von 2 in dieser Woche.*3 von 4 Wochen/s); assert.match(await G('Klimmzüge').textContent(), /9 von 12 Wiederholungen, Start 6/); assert.ok(await wide(page));
    await page.waitForTimeout(1200); if (SHOTS) await page.screenshot({ path: `${SHOTS}/z-${name}.png` }); await page.waitForSelector('.party', { state: 'detached' }); await nav(page, 'heute'); await nav(page, 'ziele'); await page.waitForTimeout(150); assert.equal(await page.locator('.party').count(), 0, 'nur einmal feiern');
    await G('Rollwende').locator('[data-n="100"]').click(); await page.waitForSelector('.party'); assert.match(await tx(page, 'main'), /1 Ziel geschafft/); assert.equal(await page.locator('.goal').count(), 2);
    await page.click('.card [data-a=goal]'); await page.selectOption('[name=gkind]', 'best'); await page.fill('[name=gname]', 'Gewicht'); await page.fill('[name=gtarget]', '50'); await page.click('[data-save]'); await page.waitForFunction(() => /Sportarzt/.test(document.querySelector('#toast').textContent)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Begrüßung mit Countdown und Anleitung', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open({ ...o, greet: true }); await page.reload(); await page.waitForSelector('.tape'); assert.equal(await page.locator('#greet').count(), 0, 'ohne Wettkampf keine Begrüßung');
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), t = C.iso(Date.now()); await s.putMany('events', [{ id: 'a', type: 'race', name: 'Probe-Regatta', date: C.addDays(t, 12), days: 2, prio: 'B' }, { id: 'b', type: 'race', name: 'Deutsche Jugendmeisterschaft', date: C.addDays(t, 160), days: 1, prio: 'A' }]); });
    await page.reload(); await page.waitForSelector('#greet[open]'); assert.match(await tx(page, '#greet'), /Nächster Wettkampf12Tage.*Probe-Regatta.*Hauptziel160Tage.*Deutsche/); assert.ok(await page.evaluate(() => { const g = document.querySelector('#greet'); return g.scrollWidth <= g.clientWidth; })); await page.waitForTimeout(900); if (SHOTS) await page.screenshot({ path: `${SHOTS}/g-${name}.png` });
    await page.mouse.click(30, 200); await page.waitForSelector('#greet', { state: 'detached' }); await page.reload(); await page.waitForSelector('.tape'); assert.equal(await page.locator('#greet').count(), 0, 'nur einmal');
    await nav(page, 'mehr'); await page.uncheck('[data-c=greet]'); await page.waitForFunction(async () => (await import('./js/store.js')).kv('settings')?.noGreet); await page.evaluate(() => sessionStorage.clear()); await page.goto(base); await page.waitForSelector('.tape'); assert.equal(await page.locator('#greet').count(), 0, 'ausgeschaltet');
    await nav(page, 'mehr'); await page.click('main a[href="#anleitung"]'); await page.waitForSelector('.toc'); assert.equal(await page.locator('.help h2').count(), await page.locator('.toc .btn').count()); await page.click('[data-id=h-ziele]'); await page.waitForFunction(() => { const y = document.querySelector('#h-ziele').getBoundingClientRect().top; return y >= -2 && y < 200; }); assert.ok(await wide(page)); await page.evaluate(() => scrollTo(0, 0)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/h-${name}.png` }); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Wettkampf-Essen: Küche und Heute kennen die Regatta, Portionen anpassen', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await page.evaluate(async () => { const s = await import('./js/store.js'); await s.setKv('food', { diet: 'alles', allergy: [], dislike: '' }); await s.setKv('menuSet', { kinds: [0, 1, 2], persons: 1 }); });
    const kcal = async () => +(await tx(page, '.cols')).match(/Bedarf etwa ([\d.]+)/)[1].replace('.', ''), was = await kcal(); await nav(page, 'kueche'); await page.click('[data-a=kview][data-n=day]'); await page.click('[data-a=menufill]'); await page.waitForFunction(() => !document.querySelector('[data-a=menufill]')); assert.equal(await page.locator('[data-a=menufit]').count(), 0);
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'); await s.put('events', { id: 'a', type: 'race', name: 'Meisterschaft', date: C.addDays(C.iso(Date.now()), 1), days: 1, prio: 'A' }); });
    await nav(page, 'heute'); assert.match(await tx(page, '.head'), /Tag vor dem Wettkampf/); assert.ok(await kcal() > was + 100); await page.click('.cols summary'); assert.match(await tx(page, '.cols'), /Mehr Kohlenhydrate rund um den Wettkampf/);
    await nav(page, 'kueche'); assert.match(await tx(page, '.mday'), /Tag vor dem Wettkampf.*Viele Kohlenhydrate/); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/we-${name}.png` }); await page.click('[data-a=menufit]'); await page.waitForFunction(() => !document.querySelector('[data-a=menufit]'));
    await page.click('[data-a=kw][data-n="1"]'); assert.match(await tx(page, '.mday'), /Wettkampftag.*zwischen den Rennen/); await page.click('[data-a=menufill]'); await page.waitForFunction(() => !document.querySelector('[data-a=menufill]')); if (SHOTS) await page.screenshot({ path: `${SHOTS}/we2-${name}.png` });
    await page.click('[data-a=kw][data-n="1"]'); assert.match(await tx(page, '.mday'), /Erholung nach dem Wettkampf/); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Quellen: aus „Mehr“ erreichbar, Links, Link teilen', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied = t; } } }); });
    await nav(page, 'mehr'); await page.click('a[href="quellen.html"]'); await page.waitForSelector('.src'); const l = await page.$$eval('.src li a', (x) => x.map((a) => a.href)); assert.ok(l.length > 15 && l.every((u) => u.startsWith('https://')) && new Set(l).size === l.length); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/q-${name}.png` });
    await page.click('#share'); await page.waitForFunction(() => /Link kopiert/.test(document.querySelector('#share').textContent)); assert.equal(await page.evaluate(() => window.copied), `${base}quellen.html`); if (SHOTS && name === 'desk') await page.pdf({ path: `${SHOTS}/Kombuese-Quellen.pdf`, format: 'A4', printBackground: true });
    await page.click('.src a[href="./"]'); await page.waitForSelector('.tape'); assert.deepEqual(errs, []); await ctx.close();
  }
});

// Nachgestelltes GitHub: Blobs, Bäume, Commits, Zweige. Zu Beginn leer wie ein frisch angelegter Speicher.
function fakeHub() {
  const H = { priv: true, empty: true, down: false, auth: true, blobs: new Map(), trees: new Map(), commits: new Map(), refs: new Map(), log: [], n: 0 }, id = () => (++H.n).toString(16).padStart(40, '0');
  H.route = (ctx) => ctx.route('https://api.github.com/**', (r) => {
    const q = r.request(), p = new URL(q.url()).pathname.replace('/repos/tester/kombuese-daten', ''), m = q.method(), b = q.postDataJSON?.() || {}, h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, J = (json, status = 200) => r.fulfill({ status, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(json) });
    if (m === 'OPTIONS') return r.fulfill({ status: 204, headers: h }); if (H.down) return r.abort(); H.log.push(`${m} ${p}`); if (!H.auth || q.headers().authorization !== 'Bearer github_pat_test') return J({ message: 'Bad credentials' }, 401);
    if (p === '') return J({ private: H.priv, permissions: { push: true } }); if (p.startsWith('/contents/')) { H.empty = false; return J({}, 201); } if (H.empty && p.startsWith('/git/')) return J({ message: 'Git Repository is empty.' }, 409);
    if (p.startsWith('/git/matching-refs/')) return J([...H.refs].map(([ref, sha]) => ({ ref, object: { sha } })));
    if (p === '/git/blobs') { const i = id(); H.blobs.set(i, Buffer.from(b.content, 'base64')); return J({ sha: i }, 201); } if (p.startsWith('/git/blobs/')) return r.fulfill({ status: 200, headers: h, body: H.blobs.get(p.slice(11)) });
    if (p === '/git/trees') { const i = id(); H.trees.set(i, b.tree); return J({ sha: i }, 201); } if (p.startsWith('/git/trees/')) return J({ tree: H.trees.get(H.commits.get(p.slice(11)).tree).map((x) => ({ ...x, size: H.blobs.get(x.sha).length })) });
    if (p === '/git/commits') { const i = id(); H.commits.set(i, b); return J({ sha: i }, 201); } if (p === '/git/refs') { H.refs.set(b.ref, b.sha); return J({}, 201); } if (m === 'PATCH') { H.refs.set(p.replace('/git/', ''), b.sha); return J({}); } return J({}, 404);
  });
  return H;
}
const PASS = 'Wind Welle Pinne 7';
async function link(page, pass = PASS) { await page.fill('[name=repo]', 'https://github.com/tester/kombuese-daten'); await page.fill('[name=token]', 'github_pat_test'); await page.fill('[name=pass]', pass); await page.click('[data-go]'); }
const syncBtn = async (p) => { if (new URL(p.url()).hash !== '#mehr') await nav(p, 'mehr'); await p.click('[data-a=sync]'); await p.click('[data-now]'); await p.waitForFunction(() => { const b = document.querySelector('[data-now]'); return b && !b.disabled; }); await p.click('[data-x]'); await shut(p); };
const db = (p, f, a) => p.evaluate(`(async () => { const s = await import('./js/store.js'); return (${f})(s, ${JSON.stringify(a ?? null)}); })()`);

test('Abgleich: zwei Geräte, verschlüsselt, ändern, löschen, offline', { skip, timeout: 110000 }, async () => {
  const H = fakeHub(), A = await open({ width: 1200 }), B = await open({ width: 375, height: 812, profile: false }); await H.route(A.ctx); await H.route(B.ctx); const a = A.page, b = B.page;
  await db(a, `async (s) => { await s.setKv('secrets', { icu: 'geheim-icu' }); await s.put('meals', { id: 'm1', date: '2026-01-05', time: '08:00', kind: 0, items: [{ name: 'Geheimmüsli', g: 100, n: { kcal: 300 } }] }); await s.setKv('goals', [{ id: 'g1', text: 'Ziel eins', pct: 0 }]); }`);
  await nav(a, 'mehr'); await a.click('[data-a=sync]'); await link(a, 'kurz'); await a.waitForFunction(() => /mindestens 12/.test(document.querySelector('#toast').textContent)); if (SHOTS) await a.screenshot({ path: `${SHOTS}/sy-desk.png` });
  H.priv = false; await link(a); await a.waitForFunction(() => /öffentlich/.test(document.querySelector('#toast').textContent)); H.priv = true;
  await link(a); await a.waitForSelector('[name=pass2]'); await a.fill('[name=pass2]', PASS); await a.click('[data-go]'); await shut(a); await a.waitForFunction(() => /zuletzt/.test(document.querySelector('[data-a=sync]').textContent)); assert.equal(H.refs.size, 1);
  for (const x of H.blobs.values()) for (const w of ['Geheimm', 'geheim-icu', 'meals', '"recs"']) assert.ok(!x.includes(w), 'lesbarer Text im Speicher'); assert.ok([...H.commits.values()].every((c) => c.parents.length === 0 && c.author.email.endsWith('.invalid')));
  // zweites Gerät: falsches Passwort, dann richtig
  await b.click('[data-a=sync]'); if (SHOTS) await b.screenshot({ path: `${SHOTS}/sy-handy.png` }); await link(b, 'Falsches Passwort 1'); await b.waitForFunction(() => /Passwort passt nicht/.test(document.querySelector('#toast').textContent)); assert.equal(H.refs.size, 1, 'nichts hochgeladen');
  await link(b); await b.waitForFunction(() => /Daten holen/.test(document.querySelector('dialog').textContent)); await b.click('[data-go]'); await shut(b); await b.waitForSelector('.tape'); assert.equal(await db(b, `(s) => s.S.meals.get('m1').items[0].name`), 'Geheimmüsli'); assert.equal(await db(b, `(s) => s.kv('secrets', null)`), null); assert.equal(H.refs.size, 2);
  // gleichzeitig auf beiden ändern
  await db(a, `async (s) => { await s.put('body', { id: '2026-01-06', date: '2026-01-06', sleep: 8 }); await s.setKv('goals', [...s.kv('goals'), { id: 'g2', text: 'Ziel zwei', pct: 0 }]); await s.del('meals', 'm1'); }`);
  await db(b, `async (s) => { await s.put('body', { id: '2026-01-06', date: '2026-01-06', drink: 750 }); await s.setKv('goals', s.kv('goals').map((g) => ({ ...g, pct: 50 }))); await s.put('meals', { id: 'm2', date: '2026-01-06', time: '12:00', kind: 1, items: [] }); }`);
  await syncBtn(a); await syncBtn(b); await syncBtn(a); const st = (p) => db(p, `(s) => ({ body: (({ sleep, drink }) => ({ sleep, drink }))(s.S.body.get('2026-01-06')), goals: s.kv('goals').map((g) => [g.id, g.pct]).sort(), meals: [...s.S.meals.keys()] })`), want = { body: { sleep: 8, drink: 750 }, goals: [['g1', 50], ['g2', 0]], meals: ['m2'] }; assert.deepEqual(await st(a), want); assert.deepEqual(await st(b), want);
  // ohne Änderung wird nichts geschrieben
  const n = H.log.filter((x) => !x.startsWith('GET')).length; await syncBtn(b); await syncBtn(a); await syncBtn(b); assert.equal(H.log.filter((x) => !x.startsWith('GET')).length, n);
  // nur der betroffene Teil geht hoch
  const k = H.log.filter((x) => x === 'POST /git/blobs').length; await db(b, `(s) => s.put('events', { id: 'e1', type: 'race', name: 'Testregatta', date: '2030-05-05', days: 1, prio: 'B' })`); await syncBtn(b); assert.equal(H.log.filter((x) => x === 'POST /git/blobs').length, k + 1);
  // offline: bleibt lokal, danach nachgeholt; Neuladen holt von allein
  H.down = true; await db(b, `(s) => s.put('meals', { id: 'm3', date: '2026-01-07', time: '12:00', kind: 1, items: [] })`); await b.click('[data-a=sync]'); await b.click('[data-now]'); await b.waitForFunction(() => /nicht erreichbar/.test(document.querySelector('dialog').textContent)); await b.click('[data-x]'); H.down = false; await syncBtn(b);
  await a.reload(); await a.waitForFunction(async () => (await import('./js/store.js')).S.meals.has('m3')); await nav(a, 'wettkampf'); assert.match(await tx(a, 'main'), /Testregatta/);
  // von allein nach einer Änderung
  await a.evaluate(async () => { const y = await import('./js/sync.js'); y.TIMES.wait = 100; y.TIMES.gap = 0; }); const c = H.commits.size; await db(a, `(s) => s.put('meals', { id: 'm4', date: '2026-01-07', time: '13:00', kind: 1, items: [] })`); for (let i = 0; i < 50 && H.commits.size === c; i++) await a.waitForTimeout(100); assert.equal(H.commits.size, c + 1);
  // Backup ohne Zugang, Schlüssel abgelaufen, trennen
  const bak = await db(a, `(s) => s.backup()`); assert.ok(!bak.includes('github_pat') && !bak.includes('tomb')); H.auth = false; await nav(b, 'heute'); await nav(b, 'mehr'); await b.click('[data-a=sync]'); await b.click('[data-now]'); await b.waitForFunction(() => /abgelaufen/.test(document.querySelector('dialog').textContent)); assert.ok(await wide(b)); if (SHOTS) await b.screenshot({ path: `${SHOTS}/sy2-handy.png` });
  await b.click('[data-off]'); await shut(b); assert.match(await tx(b, '[data-a=sync]'), /Noch nicht eingerichtet/); assert.equal(await db(b, `(s) => s.S.meals.size`), 2);
  const bad = [...A.errs, ...B.errs].filter((x) => !/Failed to load resource/.test(x)); assert.deepEqual(bad, []); await A.ctx.close(); await B.ctx.close();
});

test('Abgleich: zweites Gerät mit eigenen Daten, übernehmen oder zusammenführen', { skip, timeout: 60000 }, async () => {
  for (const mode of ['take', 'both']) {
    const H = fakeHub(), A = await open(), B = await open({ dark: true }); await H.route(A.ctx); await H.route(B.ctx); const meal = (id) => `(s) => s.put('meals', { id: '${id}', date: '2026-01-05', time: '08:00', kind: 0, items: [] })`; await db(A.page, meal('a')); await db(B.page, meal('b')); await db(B.page, `(s) => s.setKv('settings', { theme: 'dark', hideKcal: true })`);
    await nav(A.page, 'mehr'); await A.page.click('[data-a=sync]'); await link(A.page); await A.page.fill('[name=pass2]', PASS); await A.page.click('[data-go]'); await shut(A.page);
    await nav(B.page, 'mehr'); await B.page.click('[data-a=sync]'); await link(B.page); await B.page.waitForSelector('[data-take]'); if (SHOTS) await B.page.screenshot({ path: `${SHOTS}/sy-wahl.png` }); await B.page.click(`[data-${mode}]`); await shut(B.page); assert.deepEqual(await db(B.page, `(s) => [...s.S.meals.keys()].sort()`), mode === 'take' ? ['a'] : ['a', 'b']); await B.page.waitForFunction(() => document.documentElement.dataset.theme !== 'light');
    await syncBtn(A.page); assert.deepEqual(await db(A.page, `(s) => [...s.S.meals.keys()].sort()`), mode === 'take' ? ['a'] : ['a', 'b']); assert.equal(await db(A.page, `(s) => s.kv('settings', {}).theme ?? null`), null); assert.deepEqual([...A.errs, ...B.errs].filter((x) => !/Failed to load/.test(x)), []); await A.ctx.close(); await B.ctx.close();
  }
});

test('Packliste: im Kalender vor dem Reisetag, für alle oder nur hier', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o), P = '#pack', has = (re) => page.waitForFunction((r) => new RegExp(r).test(document.querySelector('#pack')?.textContent), re), not = (re) => page.waitForFunction((r) => !new RegExp(r).test(document.querySelector('#pack').textContent), re);
    // Nächste Woche: Dienstag Reisetag, Mittwoch Trainingslager; später eine Regatta ohne Reisetag, mit alter Liste
    await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), m = C.addDays(C.monday(C.iso(Date.now())), 7); await s.putMany('events', [{ id: 't', type: 'travel', name: '', date: C.addDays(m, 1), days: 1 }, { id: 'c', type: 'camp', name: 'Testcamp', date: C.addDays(m, 2), days: 3 }, { id: 'r', type: 'race', name: 'Regatta', date: C.addDays(m, 16), days: 2, prio: 'B' }]); await s.setKv('packList', ['Pass', 'Weste']); await s.setKv('race', { r: { start: '10:00', hours: 4, pack: [{ t: 'Pass', ok: true }, { t: 'Altes' }] } }); });
    await nav(page, 'training'); await page.click('[data-a=wknav][data-n="1"]'); assert.match(await tx(page, '.day >> nth=0'), /Packen: Testcamp.*0 von 2/); assert.equal(await page.locator('[data-a=pack]').count(), 1);
    await page.click('[data-a=pack]'); await page.check('[data-p=tick][data-t=Weste]'); await has('1 von 2'); await page.fill('#packin', 'Zelt'); await page.press('#packin', 'Enter'); await has('Zelt'); await page.click('[data-p=here]'); await page.fill('#packin', 'Badelatschen'); await page.click('[data-p=add]'); await has('Badelatschen · nur hier'); await page.fill('#packin', 'zelt'); await page.click('[data-p=add]'); await page.waitForFunction(() => /steht schon/.test(document.querySelector('#toast').textContent));
    await page.click('[data-p=edit]'); await page.click('[data-p=del][data-t=Pass]'); await has('Hier weggelassen:.*Pass'); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/pack-${name}.png` });
    await page.click('[data-x]'); await shut(page); await page.waitForFunction(() => /1 von 3/.test(document.querySelector('.day').textContent)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/packcal-${name}.png` }); await page.click('[data-a=cal][data-v=month]'); assert.ok((await tx(page, '.month')).includes('🧳'));
    // Regatta: „für alle“ kam an, „nur hier“ nicht; Haken und eigene Einträge der alten Liste bleiben
    await nav(page, 'wettkampf'); const t = await tx(page, P); assert.match(t, /1 von 4/); assert.match(t, /Pass.*Zelt.*Altes · nur hier/); assert.ok(!/Badelatschen/.test(t)); await page.click('[data-p=edit]'); await page.click('[data-p=del][data-t=Weste]'); await not('Weste'); assert.match(await tx(page, 'main'), /gegen 07:00/);
    await nav(page, 'training'); await page.click('[data-a=cal][data-v=week]'); await page.click('[data-a=pack]'); await not('Weste'); await page.click('[data-p=edit]'); await page.click('[data-p=back][data-t=Pass]'); await not('weggelassen'); await has('0 von 3'); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Kraftprogramm: anlegen, abhaken, unterbrechen, letztes Mal', { skip, timeout: 90000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o), txt = (sel, re) => page.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent), [sel, re]); await nav(page, 'training');
    await page.click('[data-a=prognew]'); await page.click('[data-exa]'); await page.fill('[name=ek2]', '20'); await page.click('[data-more]'); await page.fill('[name=en4]', 'Klimmzüge'); await page.fill('[name=es4]', '99'); await page.click('[data-save]'); await txt('#toast', '1 bis 10 Sätze'); await page.click('[data-rm="4"]'); assert.equal(await page.locator('#exs fieldset').count(), 4); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/gym1-${name}.png` });
    await page.click('[data-save]'); await shut(page); await txt('#gymp', 'Beine und Rumpf.*4 Übungen.*noch nicht trainiert'); await page.click('[data-a=prog]'); await txt('dialog', 'Rudern 3 × 10 mit 20 kg'); await page.click('[data-run]');
    await page.click('[data-end]'); await txt('#toast', 'mindestens einen Satz'); await page.check('[data-g="2,0,ok"]'); await page.fill('[data-g="2,1,kg"]', '22,5'); await page.check('[data-g="2,1,ok"]'); await txt('#gcnt', '^2 von 12'); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/gym2-${name}.png` });
    // Handy geht aus: Stand ist noch da und wird fortgesetzt, nicht doppelt angelegt
    await page.waitForFunction(async () => { const w = [...(await import('./js/store.js')).S.workouts.values()].find((x) => x.gym); return w?.gym.ex[2].sets[1].ok; }); await page.reload(); await nav(page, 'training'); await page.click('[data-a=prog]'); await page.click('[data-run]'); await txt('#gcnt', '^2 von 12'); assert.equal(await page.inputValue('[data-g="2,1,kg"]'), '22,5'); await page.check('[data-g="0,0,ok"]'); await txt('#gcnt', '^3'); await page.click('[data-end]'); await page.fill('[name=gmin]', '45'); await page.click('[data-save]'); await shut(page);
    const w = await db(page, `(s) => [...s.S.workouts.values()].filter((x) => x.gym).map((x) => [x.done.min, x.title])`); assert.deepEqual(w, [[45, 'Beine und Rumpf']]); await txt('#gymp', 'zuletzt'); await page.click('[data-a=prog]'); await txt('dialog', 'Letztes Mal .*10 mit 20 kg, 10 mit 22,5 kg'); await page.click('[data-x]'); await shut(page);
    await page.click('.day [data-a=wk]'); await txt('dialog', '3 von 12 Sätzen.*Sätze ansehen'); await page.click('dialog [data-save]'); await shut(page); assert.equal(await db(page, `(s) => [...s.S.workouts.values()].filter((x) => x.gym).length`), 1);
    // geplante Einheit aus dem Trainingsplan: gehört danach dir und wird nicht mehr überschrieben
    await db(page, `(s) => { const d = new Date(), t = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); return s.put('workouts', { id: 'pl', auto: true, date: t, time: '18:00', sport: 'gym', title: 'Kraft geplant', min: 45, rpe: 6 }).then(() => 1); }`); await nav(page, 'heute'); await page.click('.tape [data-id=pl]'); await page.click('[data-gp]'); await txt('dialog', 'Letztes Mal'); assert.equal(await page.inputValue('[data-g="2,1,kg"]'), '22,5'); await page.check('[data-g="1,0,ok"]'); await page.waitForFunction(async () => { const x = (await import('./js/store.js')).S.workouts.get('pl'); return x.gym && !x.auto && !x.done && x.title === 'Kraft geplant'; });
    await page.click('[data-x]'); await shut(page); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Packhinweis unter Heute und Reisetag in der Küche', { skip, timeout: 60000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/calc.js'), t = C.iso(Date.now()); await s.setKv('packList', ['Pass', 'Weste']); await s.setKv('food', { diet: 'alles', allergy: [], dislike: '' }); await s.putMany('events', [{ id: 't', type: 'travel', name: '', date: C.addDays(t, 1), days: 1 }, { id: 'r', type: 'race', name: 'Regatta', date: C.addDays(t, 2), days: 2, prio: 'B' }]); }); await nav(page, 'kueche'); await nav(page, 'heute');
    const P = '.packnote', has = (re) => page.waitForFunction((r) => new RegExp(r).test(document.querySelector('.packnote')?.textContent), re); await has('Heute packen: noch 2 Sachen.*Regatta'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/note-${name}.png` }); await page.click(P); await page.check('[data-p=tick][data-t=Pass]'); await page.click('[data-x]'); await has('noch 1 Sache'); await page.click(P); await page.check('[data-p=tick][data-t=Weste]'); await page.click('[data-x]'); await has('Alles eingepackt'); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await nav(page, 'kueche'); const day = await page.evaluate(async () => { const C = await import('./js/calc.js'); return C.addDays(C.iso(Date.now()), 1); }); if (!(await page.locator(`[data-day="${day}"]`).count())) await page.click('[data-a=kw][data-n="1"]'); await page.click(`[data-a=kday][data-d="${day}"]`); await page.waitForFunction(() => /Reisetag: Mittagessen/.test(document.querySelector('main').textContent)); await page.click(`[data-a=dish][data-d="${day}"][data-k="1"]`); await page.waitForFunction(() => /zum Mitnehmen/.test(document.querySelector('dialog [data-r="0"]')?.textContent)); await page.click('dialog [data-r="0"]'); await shut(page); await page.click(`[data-a=dish][data-d="${day}"][data-k="1"]`); await page.waitForFunction(() => /Kühltasche/.test(document.querySelector('dialog').textContent)); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/reise-${name}.png` }); await page.click('[data-x]'); await shut(page); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Plan: kurz vor dem Ziel änderbar, Löschen gilt auch auf dem anderen Gerät', { skip, timeout: 90000 }, async () => {
  const H = fakeHub(), A = await open(), B = await open({ profile: false }); await H.route(A.ctx); await H.route(B.ctx); const a = A.page, b = B.page, t = iso(Date.now()), day = (n) => iso(Date.now() + n * 864e5);
  await db(a, `async (s, x) => { await s.put('events', { id: 'ziel', type: 'race', name: 'Zielregatta', date: x.z, days: 1, prio: 'A' }); await s.setKv('plan', { start: x.s, target: x.z, eventId: 'ziel', sport: 'sail', open: true, hours: 5, days: [0, 60, 120, 45, 0, 150, 120].map((min) => ({ min, time: '16:00' })), skip: {} }); }`, { z: day(9), s: day(-49) });
  await a.reload(); await nav(a, 'training'); await a.click('[data-a=cal][data-v=plan]'); await a.click('[data-a=planedit]'); await a.waitForSelector('dialog [name=pev]'); assert.equal(await a.inputValue('[name=pev]'), 'ziel'); await a.fill('[name=pd1]', '30'); await a.click('[data-save]'); await shut(a); assert.equal(await db(a, `(s) => s.kv('plan').days[1].min`), 30);
  await nav(a, 'mehr'); await a.click('[data-a=sync]'); await link(a); await a.waitForSelector('[name=pass2]'); await a.fill('[name=pass2]', PASS); await a.click('[data-go]'); await shut(a); await b.click('[data-a=sync]'); await link(b); await b.waitForFunction(() => /Passwort stimmt/.test(document.querySelector('dialog').textContent)); await b.click('[data-go]'); await shut(b); assert.equal(await db(b, `(s) => s.kv('plan')?.eventId`), 'ziel'); await nav(a, 'training'); await a.click('[data-a=cal][data-v=plan]'); await a.click('[data-a=planedit]'); await a.click('[data-del]'); await shut(a); assert.match(await tx(a, 'main'), /Plan erstellen/);
  await syncBtn(a); await syncBtn(b); await syncBtn(a); for (const p of [a, b]) { assert.equal(await db(p, `(s) => s.kv('plan')`), null); assert.equal(await db(p, `(s) => s.all('workouts').filter((w) => w.auto && !w.done && w.date >= '${t}').length`), 0); }
  assert.deepEqual([...A.errs, ...B.errs].filter((x) => !/Failed to load/.test(x)), []); await A.ctx.close(); await B.ctx.close();
});

test('Krafttraining: Uhr zuerst oder über das andere Gerät, zählt nur einmal; gekürzte Woche kopieren', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await open(), t = iso(Date.now()), set = { n: 8, kg: null, ok: false };
  await db(page, `async (s, x) => { await s.setKv('gymP', [{ id: 'p', name: 'Beine', ex: [{ name: 'Kniebeugen', sets: 1, n: 8, unit: 'x', kg: null }] }]); await s.put('workouts', { id: 'uhr', ext: 'i:7', date: x.t, time: '10:00', sport: 'gym', title: 'Kraft', min: 48, rpe: 5, planned: false, done: { min: 48, hr: 118 } }); }`, { t, set });
  await page.reload(); await nav(page, 'training'); await page.click('[data-a=prog]'); await page.click('[data-run]'); await page.check('[data-g="0,0,ok"]'); await page.click('[data-end]'); await page.fill('[name=gmin]', '50'); await page.click('[data-save]'); await shut(page);
  const l = await db(page, `(s) => s.all('workouts').filter((w) => w.done)`); assert.equal(l.length, 1); assert.equal(l[0].ext, 'i:7'); assert.equal(l[0].done.hr, 118); assert.equal(l[0].gym.name, 'Beine');
  await db(page, `(s, x) => s.put('workouts', { id: 'kurz', date: x.t, time: '18:00', sport: 'run', title: 'Lauf', min: 35, rpe: 4, was: { min: 60, rpe: 6, title: 'Lauf', auto: true } })`, { t }); await page.click('[data-a=copyweek]');
  await page.waitForFunction(async () => { const s = await import('./js/store.js'); return s.all('workouts').some((w) => w.title === 'Lauf' && w.id !== 'kurz'); }); const c = await db(page, `(s) => s.all('workouts').find((w) => w.title === 'Lauf' && w.id !== 'kurz')`); assert.equal(c.min, 60); assert.equal(c.was, undefined); assert.equal(c.auto, undefined);
  assert.deepEqual(errs, []); await ctx.close();
});

test('Nährwerte antippen: Lebensmittel absteigend, mehr oder weniger wovon, Allergien', { skip, timeout: 90000 }, async () => {
  const t = iso(Date.now()), y = iso(Date.now() - 864e5);
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o); await db(page, `async (s, x) => { await s.setKv('food', { diet: 'alles', allergy: ['nuss'], dislike: 'Fisch' }); const m = (id, date, items) => s.put('meals', { id, date, kind: 'lunch', time: '12:00', items });
      await m('m1', x.t, [{ name: 'Nudeln <b>', g: 200, n: { kcal: 150, p: 5, c: 30, f: 1, fib: 2, ca: 8, fe: 0.6 } }, { name: 'Pizza', g: 700, n: { kcal: 280, p: 10, c: 28, f: 14, fib: 2, ca: 150, fe: 1 } }, { name: 'Butterkekse', g: 150, n: { kcal: 480, p: 6, c: 65, f: 40 } }]);
      await m('m2', x.y, [{ name: 'Pizza', g: 300, n: { kcal: 280, p: 10, c: 28, f: 14, fib: 2, ca: 150, fe: 1 } }]); for (const d of [x.t, x.y]) await s.put('body', { id: d, date: d, complete: true }); }`, { t, y });
    await page.reload(); await nav(page, 'naehrwerte'); await page.waitForSelector('.pie'); assert.equal(await page.locator('.nbox').count(), 0); const box = () => tx(page, '.nbox');
    await page.click('.ri[data-k=ca]'); assert.match(await box(), /Kalzium.*Das war drin.*Pizza.*Nudeln <b>.*Ohne Angabe: Butterkekse.*Bis zum Ziel haben etwa \d+ mg gefehlt.*(Geschafft hättest du es zum Beispiel|Näher dran wärst du) mit .* mehr/); assert.equal(await page.getAttribute('.ri[data-k=ca]', 'aria-expanded'), 'true'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/nk-ca-${name}.png`, fullPage: true });
    await page.click('.ri[data-k=f]'); assert.equal(await page.locator('.nbox').count(), 1); assert.match(await box(), /Fett.*über dem Bereich.*Weniger ginge.*g weniger Pizza.*tausche/i); assert.ok(!/Mandeln|Walnüsse|Lachs/.test(await box())); if (SHOTS) await page.screenshot({ path: `${SHOTS}/nk-f-${name}.png`, fullPage: true });
    const pct = await page.$$eval('.nbox table:first-of-type td:last-child', (l) => l.map((x) => parseInt(x.textContent))); assert.deepEqual(pct, [...pct].sort((a, b) => b - a)); assert.ok(await wide(page)); await page.click('.nbox [data-a=nutk]'); assert.equal(await page.locator('.nbox').count(), 0);
    // Kreis und Anfang der Liste sind zusammen im Bild, am Handy über der Leiste
    for (const k of ['f', 'ca', 'se']) { await page.click(`.ri[data-k=${k}]`); await page.waitForTimeout(50); const g = await page.evaluate((k) => { const f = (s) => document.querySelector(s).getBoundingClientRect(), n = f('.nav'), row = document.querySelector('.nbox tr, .nbox p').getBoundingClientRect(); return { ring: f(`.ri[data-k=${k}]`).top, row: row.bottom, free: innerWidth < 900 ? n.top : innerHeight }; }, k); assert.ok(g.ring >= 0 && g.row <= g.free, `${name} ${k} ${JSON.stringify(g)}`); await page.click(`.ri[data-k=${k}]`); assert.equal(await page.locator('.nbox').count(), 0); }
    await page.click('.lgb[data-k=c]'); assert.match(await box(), /Kohlenhydrate.*Nudeln/); assert.equal(await page.locator('.en + .nbox').count(), 1); const pt = await page.evaluate(() => { const c = document.querySelector('.pie circle[data-k=f]'), n = c.getTotalLength(), l = parseFloat(c.getAttribute('stroke-dasharray')), q = c.getPointAtLength(l / 2).matrixTransform(c.getScreenCTM()); return [q.x, q.y]; });
    await page.mouse.click(...pt); assert.match(await box(), /^ ?Fett/); if (SHOTS) await page.screenshot({ path: `${SHOTS}/nk-pie-${name}.png` }); await page.click('.pieb'); assert.match(await box(), /Energie.*kcal/); await page.click('.ri[data-k=vd]'); assert.match(await box(), /fehlen Angaben/); await page.click('.ri[data-k=ca]'); await page.click('[data-a=nut][data-n="7"]'); assert.match(await box(), /pro Tag.*an 2 Tagen/);
    await db(page, `(s) => s.setKv('settings', { ...s.kv('settings', {}), hideKcal: true })`); await page.click('.pieb'); assert.ok(!/kcal/.test(await tx(page, 'main'))); assert.match(await box(), /Energie/); assert.ok(await wide(page)); assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Boatwork: Liste zum Abhaken, zählt nicht als Training', { skip, timeout: 90000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o), W = () => db(page, `(s) => s.all('workouts')`); await page.click('.cols [data-a=newwk]'); assert.ok(!(await page.isVisible('#wl'))); await page.selectOption('[name=sport]', 'boat'); assert.ok(!(await page.isVisible('[name=note]'))); assert.ok(!(await page.isVisible('[name=rpe]')));
    await page.fill('#wlt', 'Schoten <b>prüfen'); await page.press('#wlt', 'Enter'); await page.fill('#wlt', 'Rumpf putzen'); await page.click('[data-wa]'); await page.fill('#wlt', 'Segel trocknen'); await page.check('[data-wo="1"]'); assert.match(await tx(page, '#wln'), /1 von 2/); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/bw-${name}.png` });
    await page.selectOption('[name=rep]', '4'); await page.click('[data-save]'); await shut(page); const l = (await W()).sort((a, b) => (a.date < b.date ? -1 : 1)); assert.equal(l.length, 4); assert.deepEqual(l[0].list, [{ t: 'Schoten <b>prüfen', ok: false }, { t: 'Rumpf putzen', ok: true }, { t: 'Segel trocknen', ok: false }]); assert.ok(l[1].list.every((x) => !x.ok)); assert.equal(l[0].title, 'Boatwork');
    assert.match(await tx(page, 'main'), /Ruhetag \/ sehr leicht/); assert.match(await tx(page, 'main'), /1 von 3 abgehakt/); assert.equal(await page.locator('.fuel').count(), 0); await page.check('[data-c=wl][data-n="0"]'); await page.waitForFunction(() => /2 von 3 abgehakt/.test(document.querySelector('main').textContent));
    await page.click('.cols [data-a=wk]'); await page.check('[data-wo="2"]'); await page.click('[data-wd="1"]'); await page.keyboard.press('Escape'); await page.waitForFunction(() => /2 von 2 abgehakt/.test(document.querySelector('main').textContent)); await page.reload(); await page.waitForSelector('[data-c=wl]'); assert.match(await tx(page, 'main'), /2 von 2 abgehakt/);
    await nav(page, 'training'); assert.match(await tx(page, 'main'), /Boatwork.*2 von 2 abgehakt/); if (name === 'desk') { await page.click('[data-a=copyweek]'); await page.waitForFunction(async () => (await import('./js/store.js')).all('workouts').length === 5); assert.ok((await W()).filter((x) => x.date !== l[0].date).every((x) => x.list.every((y) => !y.ok))); }
    assert.deepEqual(errs, []); await ctx.close();
  }
});

test('To-dos: Fristen, nächstes Training wandert mit, abhaken', { skip, timeout: 90000 }, async () => {
  const day = (n) => iso(Date.now() + n * 864e5);
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o), add = async (t, w, f) => { await page.click('.head [data-a=todo]'); await page.fill('[name=tt]', t); await page.selectOption('[name=tw]', w); await f?.(); await page.click('[data-save]'); await shut(page); };
    await db(page, `(s, d) => s.put('workouts', { id: 'w', date: d, time: '16:00', sport: 'run', title: 'Lauf', min: 60, rpe: 4 })`, day(2)); await nav(page, 'todos'); assert.match(await tx(page, 'main'), /Alles erledigt/);
    await add('Flasche <i>füllen', 'morn'); await add('Schuhe putzen', 'train', async () => assert.match(await tx(page, '#tinfo'), /Lauf/)); await add('Schot besorgen', 'sail', async () => assert.match(await tx(page, '#tinfo'), /noch nichts geplant/)); await add('Meldung abgeben', 'pick', async () => { await page.fill('[name=td]', day(-1)); }); await add('Irgendwann', 'none');
    assert.match(await tx(page, 'main'), /5 offen.*Überfällig.*Meldung abgeben.*Morgen.*Flasche <i>füllen.*bis morgen, 08:00.*Nächste 7 Tage.*Schuhe putzen.*bis zum nächsten Training.*Ohne festen Tag.*(Schot besorgen.*noch keins geplant|Irgendwann)/); assert.ok(await wide(page)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/td-${name}.png`, fullPage: true });
    await db(page, `(s, d) => s.put('workouts', { ...s.S.workouts.get('w'), date: d })`, day(1)); await nav(page, 'heute'); assert.match(await tx(page, '#todoc'), /Meldung abgeben.*Flasche.*Schuhe putzen.*Alle 5 ansehen/); await page.check('#todoc .todo:nth-of-type(2) input'); await page.waitForFunction(() => /Alle 4 ansehen/.test(document.querySelector('#todoc').textContent)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/tdh-${name}.png` });
    await nav(page, 'todos'); await page.click('details summary'); await page.uncheck('details [data-c=todo]'); await page.waitForFunction(() => /5 offen/.test(document.querySelector('main').textContent)); await page.click('.wk[data-a=todo]'); await page.fill('[name=tt]', 'Meldung geändert'); await page.click('[data-save]'); await shut(page); assert.match(await tx(page, 'main'), /Meldung geändert/); await page.click('.wk[data-a=todo]'); await page.click('[data-del]'); await shut(page); assert.match(await tx(page, 'main'), /4 offen/);
    assert.deepEqual(errs, []); await ctx.close();
  }
});

test('Neue Version: beim Öffnen gleich neu laden, später nur ein Hinweis', { skip, timeout: 60000 }, async () => {
  const { page, ctx } = await open(); await ctx.addInitScript(() => { Object.defineProperty(navigator.serviceWorker, 'controller', { get: () => ({}) }); }); await page.reload(); await page.waitForSelector('.tape');
  const fire = () => page.evaluate(() => { window.alt = 1; navigator.serviceWorker.dispatchEvent(new Event('controllerchange')); }); await fire(); await page.waitForFunction(() => !window.alt); await page.waitForSelector('.tape'); assert.equal(await page.locator('[data-a=reload]').count(), 0);
  await page.click('[data-a=add]'); await fire(); assert.ok(await page.evaluate(() => window.alt && document.querySelector('dialog').open)); await page.keyboard.press('Escape'); await page.waitForSelector('[data-a=reload]'); await page.click('[data-a=reload]'); await page.waitForFunction(() => !window.alt); await ctx.close();
});

// Lauf mit 5,4 km: Kurven, Höhe, GPS-Runde, eine Pause ohne Messwerte
const runStreams = () => { const t = [], hr = [], v = [], m = [], alt = [], cad = [], la = [], lo = []; let d = 0; for (let i = 0; i <= 1800; i++) { if (i > 900 && i < 1000) continue; const q = i > 1500 ? 2 : 3 + Math.sin(i / 120) / 2; d += q; t.push(i); hr.push(i < 5 ? null : Math.round(140 + 20 * Math.sin(i / 200) + i / 100)); v.push(q); m.push(d); alt.push(20 + 15 * Math.sin(i / 300)); cad.push(85); la.push(54.3 + 0.006 * Math.sin(i / 1800 * 6.28)); lo.push(10.1 + 0.012 * Math.cos(i / 1800 * 6.28)); } return [['time', t], ['heartrate', hr], ['velocity_smooth', v], ['distance', m], ['altitude', alt], ['cadence', cad], ['latlng', la, lo]].map(([type, data, data2]) => ({ type, data, data2 })); };
test('Statistik einer Aktivität: laden, ablesen, offline, Fehler', { skip, timeout: 110000 }, async () => {
  for (const [name, o] of VIEWS2) {
    const { page, errs, calls, ctx } = await open(o), d = iso(Date.now()); await db(page, `async (s, d) => { await s.putMany('workouts', [{ id: 'r', date: d, time: '08:00', sport: 'run', title: 'Dauer<b>lauf', min: 30, rpe: 4, ext: 'i:i77', planned: false, done: { min: 30, hr: 150, src: 'Intervals.icu', hrz: [300, 900, 400, 100, 0] } }, { id: 'v', date: d, time: '12:00', sport: 'sail', title: 'Segeln', min: 60, rpe: 5, ext: 'f:1', done: { min: 60, iid: 'i88', src: 'Garmin' } }, { id: 'e', date: d, time: '17:00', sport: 'mob', title: 'Dehnen', min: 20, rpe: 2, done: { min: 20, rpe: 2 } }]); }`, d);
    const go = async (t) => { await nav(page, 'training'); await page.locator('.wk', { hasText: t }).first().click(); await page.waitForSelector('dialog[open]'); }, act = () => calls.filter((c) => c.url.includes('/activity/'));
    await page.reload(); await page.waitForSelector('.head'); await go('Dauer'); await page.waitForSelector('[data-sti]'); assert.match(await tx(page, '#wst'), /fehlt noch der Schlüssel/); await page.click('[data-x]'); assert.equal(act().length, 0);
    await db(page, `(s) => s.setKv('secrets', { icu: 'geheim' })`); await db(page, `(s) => s.setKv('icuLast', Date.now())`); await page.reload(); await page.waitForSelector('.head');
    let bad = true; ctx.mock = (q) => { const u = q.url(); return bad ? { status: 500, json: {} } : /i88/.test(u) ? (/streams/.test(u) ? { status: 404, json: {} } : /file/.test(u) ? { status: 404, json: {} } : { json: { _note: 'x', source: 'STRAVA' } }) : /streams/.test(u) ? { json: runStreams() } : /\/file$/.test(u) ? { body: gzipSync(readFileSync(file('watch'))) } : { json: { id: 'i77', distance: 5400, moving_time: 1700, elapsed_time: 1800, average_speed: 3.18, average_heartrate: 152, max_heartrate: 176, calories: 410, total_elevation_gain: 44, average_cadence: 85, icu_training_load: 38, average_stance_time: 244, icu_intervals: [{ type: 'WORK', moving_time: 900, distance: 2800, average_speed: 3.1, average_heartrate: 149 }, { type: 'RECOVERY', moving_time: 120, distance: 200, average_speed: 1.7, average_heartrate: 130 }] } }; };
    await go('Dauer'); await page.waitForSelector('[data-stn]'); assert.match(await tx(page, '#wst'), /Fehler 500/); bad = false; await page.click('[data-stn]'); await page.waitForSelector('.stt'); const t = await tx(page, '#wst');
    assert.match(t, /Strecke5,4 km.*Zeit in Bewegung28:20.*Zeit gesamt30:00.*Ø Tempo5:14 min\/km.*Ø Puls152.*Höchster Puls176.*410 kcal.*Bergauf44 m.*Ø Schritte170 pro min.*244 ms.*Belastung38.*aerob2,4 von 5/); assert.match(t, /Kilometer für Kilometer.*Abschnitte \(2\)/); assert.match(await tx(page, '#stp'), /Dauer<b>lauf.*Pulszonen/);
    assert.deepEqual(await page.$$eval('[data-cx]', (l) => l.map((x) => x.dataset.cx)), ['hr', 'v', 'alt', 'cad']); assert.ok(await page.$('.map path')); assert.ok(await wide(page)); assert.ok(!(await page.isVisible('[name=title]'))); assert.ok(!/NaN|undefined|Infinity/.test(await page.innerHTML('#wst')));
    assert.match(await tx(page, '[data-cv=hr]'), /Ø 152/); await page.locator('[data-cx=hr]').scrollIntoViewIfNeeded(); const b = await page.locator('[data-cx=hr]').boundingBox(); await page.mouse.move(b.x + b.width * 0.3, b.y + 40); assert.match(await tx(page, '[data-cv=hr]'), /^\d+:\d\d · \d{3}$/); assert.match(await tx(page, '[data-cv=v]'), /min\/km/); assert.equal(await page.getAttribute('.pos', 'visibility'), 'visible');
    if (SHOTS) { await page.screenshot({ path: `${SHOTS}/st-${name}.png` }); await page.evaluate(() => { const x = document.querySelector('dialog'); x.style.maxHeight = 'none'; x.style.overflow = 'visible'; }); const H = await page.evaluate(() => document.querySelector('dialog').scrollHeight); const vp = page.viewportSize(); await page.setViewportSize({ width: vp.width, height: H + 40 }); await page.locator('dialog').screenshot({ path: `${SHOTS}/stall-${name}.png` }); await page.setViewportSize(vp); await page.evaluate(() => { document.querySelector('dialog').style = ''; }); }
    await page.click('[data-tab="0"]'); assert.ok(await page.isVisible('[name=title]')); assert.ok(!(await page.isVisible('.stt'))); if (SHOTS) await page.screenshot({ path: `${SHOTS}/sted-${name}.png` }); await page.fill('[name=title]', 'Dauerlauf neu'); await page.click('[data-save]'); await shut(page);
    const n = act().length; ctx.mock = null; await page.reload(); await page.waitForSelector('.head'); await go('Dauerlauf neu'); await page.waitForSelector('.stt'); assert.equal(act().length, n, 'zweites Öffnen lädt nicht neu'); await page.click('[data-x]');
    assert.ok(await db(page, `async (s) => { const o = await s.outgoing(); return !JSON.stringify(o).includes('st:i') && !s.backup().includes('st:i:') && !!s.kv('st:i:i77'); }`));
    ctx.mock = (q) => (/streams|file/.test(q.url()) ? { status: 404, json: {} } : { json: { _note: 'x', source: 'STRAVA' } }); await go('Segeln'); await page.waitForSelector('[data-stn]'); assert.match(await tx(page, '#wst'), /kommt von Strava/); await page.click('[data-x]');
    await go('Dehnen'); assert.ok(!(await page.$('#wst'))); assert.match(await tx(page, 'dialog'), /die von der Uhr kommen/); assert.ok(await page.isVisible('[data-save]')); await page.click('[data-x]');
    await go('Dauerlauf neu'); await page.click('[data-del]'); await shut(page); assert.equal(await db(page, `(s) => s.kv('st:i:i77')`), null);
    assert.ok(errs.every((e) => /status of (500|404)/.test(e)), errs.join()); await ctx.close();
  }
});

test('Statistik aus der Garmin-Datei', { skip, timeout: 60000 }, async () => {
  const { page, errs, ctx } = await open({ width: 390, height: 800 }); await nav(page, 'training'); await page.click('[data-a=import]'); await page.setInputFiles('[data-fit]', file('watch')); await page.waitForFunction(() => /1 übernommen/.test(document.querySelector('#toast').textContent));
  await page.locator('.wk', { hasText: 'erledigt' }).first().click(); await page.waitForSelector('.stt'); assert.match(await tx(page, '#wst'), /Ø Puls\d+.*Trainingseffekt aerob2,4/); assert.ok(await page.$('[data-cx=hr]')); if (SHOTS) await page.screenshot({ path: `${SHOTS}/st-datei.png` }); assert.ok(!(await db(page, `(s) => JSON.stringify(s.all('workouts'))`)).includes('"ser"'));
  assert.deepEqual(errs, []); await ctx.close();
});

test('Kopieren: Einheit auf einen anderen Tag', { skip, timeout: 90000 }, async () => {
  const d = iso(Date.now());
  for (const [name, o] of VIEWS2) {
    const { page, errs, ctx } = await open(o), W = () => db(page, `(s) => s.all('workouts')`); await db(page, `async (s, d) => { await s.putMany('workouts', [{ id: 'a', date: d, time: '08:00', sport: 'run', title: 'Lauf', min: 40, rpe: 4, note: 'locker', ext: 'i:i5', planned: false, auto: 1, done: { min: 42, rpe: 5, hr: 150 } }, { id: 'b', date: d, time: '15:00', sport: 'boat', title: 'Boot', min: 30, rpe: 2, list: [{ t: 'Rumpf', ok: true }] }]); }`, d);
    await page.reload(); await page.waitForSelector('.head'); await nav(page, 'training'); await page.locator('.wk', { hasText: 'Lauf' }).first().click(); if (SHOTS) await page.screenshot({ path: `${SHOTS}/kp0-${name}.png` }); await page.click('[data-cp]'); assert.equal(await page.inputValue('[name=cdate]'), addDays(d, 1)); assert.ok(!(await page.isVisible('#cdn'))); if (SHOTS) await page.screenshot({ path: `${SHOTS}/kp-${name}.png` });
    await page.fill('[name=cdate]', ''); await page.click('[data-save]'); await page.waitForFunction(() => /Bitte einen Tag/.test(document.querySelector('#toast').textContent)); await page.fill('[name=cdate]', addDays(d, 9)); await page.fill('[name=ctime]', '18:30'); await page.click('[data-save]'); await shut(page); assert.match(await tx(page, 'main'), /Lauf.*18:30.*geplant/);
    let l = await W(), c = l.find((x) => x.date === addDays(d, 9)), a = l.find((x) => x.id === 'a'); assert.equal(l.length, 3); assert.deepEqual([c.sport, c.title, c.min, c.rpe, c.note, c.time, c.done, c.ext, c.auto, c.planned], ['run', 'Lauf', 40, 4, 'locker', '18:30', undefined, undefined, undefined, undefined]); assert.equal(a.done.hr, 150); assert.equal(a.date, d);
    await page.locator('.wk', { hasText: 'Lauf' }).first().click(); await page.click('[data-cp]'); await page.fill('[name=cdate]', addDays(d, -2)); await page.check('[name=cdone]'); await page.click('[data-save]'); await shut(page); c = (await W()).find((x) => x.date === addDays(d, -2)); assert.deepEqual([c.done.min, c.done.rpe], [40, 4]);
    await nav(page, 'heute'); await page.locator('[data-a=wk]', { hasText: 'Boot' }).first().click(); await page.click('[data-cp]'); await page.click('[data-save]'); await shut(page); l = (await W()).filter((x) => x.sport === 'boat'); assert.deepEqual(l.map((x) => x.list[0].ok).sort(), [false, true]);
    assert.ok(await wide(page)); assert.deepEqual(errs, []); await ctx.close();
  }
});
