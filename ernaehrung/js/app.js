// Oberfläche der Kombüse: Heute, Essen, Training, Wettkampf, Verlauf, Mehr. Alle Eingaben bleiben lokal (store.js).
import * as C from './calc.js';
import { BASE, search, matchAi, importTable, importXlsx } from './foods.js';
import * as Y from './sync.js';
import { S, all, kv, setKv, put, putMany, del, loadAll, onOtherTab, backup, restore, uid } from './store.js';
import { MODELS, OR_MODELS, isOr, shrink, recognize, ideas } from './ai.js';
import { checkEan, lookup, searchOff, scanCamera } from './barcode.js';
import * as X from './weather.js';
import * as L from './link.js';
import * as P from './plan.js';
import * as K from './kitchen.js';
import { racePlan, packList, packItems, packOff, packChange, packDays, FOODS, RACE, racePhase, raceWhen } from './race.js';
import * as G from './gym.js';
import * as N from './nutri.js';
import * as T from './todo.js';
import { readYearPlan, guessMain, moved } from './yearplan.js';
import { ALLERGENS, DIETS, mealTarget, suggest, scaled, webQuery, WEB, allergyCheck, allergensOf, isGo } from './recipes.js';
import { HELP } from './help.js';
import * as ST from './stats.js';
import { chart, resetCharts, wireCharts, formChart } from './charts.js';

const $ = (s, r = document) => r.querySelector(s), main = $('#main'), dlg = $('#sheet');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const de = (x, d = 0) => (Number.isFinite(x) ? x.toLocaleString('de-DE', { maximumFractionDigits: d }) : '–');
const r10 = (x) => Math.round(x / 10) * 10, r5 = (x) => Math.round(x / 5) * 5;
const today = () => C.iso(Date.now());
const nowT = () => new Date().toTimeString().slice(0, 5);
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const dShort = (s) => `${WD[C.fromIso(s).getDay()]} ${+s.slice(8)}.${+s.slice(5, 7)}.`;
const dLong = (s) => C.fromIso(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')} h` : `${Math.round(m)} min`);
const SLOTS = [['Frühstück', 4, 10], ['Vormittag', 10, 11.5], ['Mittag', 11.5, 14.5], ['Nachmittag', 14.5, 17.5], ['Abend', 17.5, 21.5], ['Spät', 21.5, 28]];
const hOf = (t) => { const [h, m] = (t || '12:00').split(':').map(Number); return h + m / 60; };
const slotOf = (t) => { const h = hOf(t) < 4 ? hOf(t) + 24 : hOf(t); return SLOTS.findIndex(([, a, b]) => h >= a && h < b); };
// Bereiche der Mahlzeitenliste. Ohne eigene Zuordnung (ältere Einträge) entscheidet die Uhrzeit; alles zwischen den Hauptmahlzeiten ist ein Snack.
const KINDS = ['Frühstück', 'Mittagessen', 'Abendessen', 'Snacks'];
const kindAt = (t) => [0, 3, 1, 3, 2, 3][slotOf(t)] ?? 3, kindOf = (m) => (KINDS[m.kind] ? m.kind : kindAt(m.time));
const st = { view: 'heute', date: today(), week: C.monday(today()), cal: 'week', range: 7, fit: 91, nut: 1, kw: C.monday(today()), kv: 'week', kd: today(), race: null };

let tt; const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3200); };
const fail = (e) => { console.warn(e); toast(e?.name === 'QuotaExceededError' ? 'Der Speicher des Geräts ist voll' : e?.message || 'Das hat nicht geklappt'); };

// ================= Daten =================
const prof = () => kv('profile'), sets = () => kv('settings', {}), secrets = () => kv('secrets', {});
const aiModel = () => sets().model || 'claude-opus-5-6', aiKey = () => secrets()[isOr(aiModel()) ? 'or' : 'ai'];
const body = (d) => S.body.get(d) || { id: d, date: d };
const onDay = (s, d) => all(s).filter((x) => x.date === d).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
function person(d) { // Profil mit Alter und Gewicht zum Tag
  const p = prof(), w = all('body').filter((b) => b.weight && b.date <= d).sort((a, b) => b.date.localeCompare(a.date))[0];
  return { ...p, age: C.ageOn(p.birth, d), weight: w?.weight || p.weight };
}
const phaseOf = (d) => { const r = racePhase(all('events'), d); return r && { ...r, sport: prof().sport }; };
const need = (d) => C.dayNeed(person(d), onDay('workouts', d), phaseOf(d));
const eaten = (d) => C.total(onDay('meals', d).flatMap((m) => m.items));
function dayInfo(d) {
  const p = person(d), ws = onDay('workouts', d), ex = ws.filter((w) => w.done).reduce((s, w) => s + C.exerciseEnergy(w, p), 0), e = eaten(d);
  return { date: d, complete: !!body(d).complete, ea: C.energyAvailability(e.kcal, ex, C.leanMass(p).kg), e, n: need(d), has: onDay('meals', d).length > 0 };
}
const range = (n, end = today()) => Array.from({ length: n }, (_, i) => C.addDays(end, i - n + 1));
const recipesF = () => all('recipes').map((r) => ({ ...C.recipeFood(r), own: true }));
const foodList = () => [...all('foods').map((f) => ({ ...f, own: true })), ...recipesF(), ...(kv('bls')?.foods || []), ...BASE];
let useCache = null; const uses = () => (useCache ??= all('meals').flatMap((m) => m.items).reduce((o, i) => { if (i.fid) o[i.fid] = (o[i.fid] || 0) + 1; return o; }, {}));
const foodItem = (f, g) => ({ name: f.name, g: g ?? f.portion ?? 100, n: { ...f.n }, fid: f.id, src: f.src, ...(f.al ? { al: f.al, tr: f.tr, alk: f.alk, no: allergyCheck(f, prefs()) } : {}) });
const hideK = () => !!sets().hideKcal;

// ================= Dialog =================
let sheetEnd = null, sheetGen = 0;
function sheet(title, html, foot = '', wire, onEnd) {
  sheetEnd?.(); sheetEnd = onEnd || null; sheetGen++;
  dlg.innerHTML = `<div class="sh"><h2>${esc(title)}</h2><button class="btn sq" data-x aria-label="Schließen">✕</button></div><div class="sb">${html}</div>${foot ? `<div class="sf">${foot}</div>` : ''}`;
  dlg.onclick = null; dlg.onchange = null; dlg.oninput = null;
  if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; wire?.(dlg);
}
const close = () => dlg.close();
dlg.addEventListener('close', () => { sheetEnd?.(); sheetEnd = null; sheetGen++; dlg.innerHTML = ''; });
dlg.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); });
const field = (label, input, hint = '') => `<label class="f"><span>${label}</span>${input}${hint ? `<small>${hint}</small>` : ''}</label>`;
const inp = (n, v, a = '') => `<input name="${n}" value="${esc(v ?? '')}" ${a}>`;
const numI = (n, v, a = '') => inp(n, v == null ? '' : String(v).replace('.', ','), `inputmode="decimal" autocomplete="off" ${a}`);
const sel = (n, v, o) => `<select name="${n}">${o.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const val = (n) => dlg.querySelector(`[name="${n}"]`)?.value.trim() ?? '';
const nval = (n) => { const s = val(n).replace(',', '.'); return s === '' || !Number.isFinite(+s) ? null : +s; };
const need1 = (ok, msg) => { if (!ok) throw new Error(msg); };
const on = (sel, fn) => dlg.querySelectorAll(sel).forEach((b) => { b.onclick = async (e) => { try { await fn(e, b); } catch (x) { fail(x); } }; });

// ================= Heute =================
function status(have, r) { return have < r[0] * 0.98 ? `noch ${de(r5(r[0] - have))} g` : have <= r[1] * 1.05 ? 'im Zielbereich' : 'über dem Bereich'; }
function meter(k, have, r) {
  const max = Math.max(r[1] * 1.15, have);
  return `<div class="meter"><div><span><b>${C.NUTR[k][0]}</b> ${de(have)} g</span><span class="muted">Ziel ${de(r5(r[0]))}–${de(r5(r[1]))} g · ${status(have, r)}</span></div><div class="bar"><b style="width:${have / max * 100}%"></b><u style="left:${r[0] / max * 100}%;width:${(r[1] - r[0]) / max * 100}%"></u></div></div>`;
}
function tape(d, ws, ms) {
  const x = (h) => Math.max(0, Math.min(100, (h - 5) / 19 * 100)), box = (a, b) => `left:${x(a)}%;width:${x(b) - x(a)}%`;
  let h = [6, 9, 12, 15, 18, 21].map((t) => `<hr style="left:${x(t)}%"><i style="left:${x(t)}%">${t}</i>`).join('');
  for (const w of ws.filter((w) => w.time)) { const a = hOf(w.time), b = a + C.minutes(w) / 60; h += `${C.isBoat(w) ? '' : `<span class="fu" style="${box(a - 3, a - 0.75)}"></span><span class="fu" style="${box(b, b + 1)}"></span>`}<button class="w${w.done ? '' : ' open'}" data-a="wk" data-id="${esc(w.id)}" style="${box(a, b)}">${C.SPORTS[w.sport][1]} ${esc(w.title)}</button>`; }
  h += ms.map((m) => `<span class="m" style="left:${x(hOf(m.time))}%"></span>`).join('');
  if (d === today()) h += `<span class="now" style="left:${x(hOf(nowT()))}%"></span>`;
  return `<div class="tape" role="group" aria-label="Tagesverlauf: Training oben, Mahlzeiten als Punkte, Essensfenster als Streifen">${h}</div>`;
}
const DOTS = '<svg viewBox="0 0 12 20" width="12" height="20" fill="currentColor" aria-hidden="true"><circle cx="3" cy="4" r="1.7"/><circle cx="9" cy="4" r="1.7"/><circle cx="3" cy="10" r="1.7"/><circle cx="9" cy="10" r="1.7"/><circle cx="3" cy="16" r="1.7"/><circle cx="9" cy="16" r="1.7"/></svg>';
const wlN = (w) => { const l = w.list || []; return l.length ? `${l.filter((x) => x.ok).length} von ${l.length} abgehakt` : ''; };
const wlHtml = (w) => (w.list || []).map((x, i) => `<label class="chk"><input type="checkbox" data-c="wl" data-id="${esc(w.id)}" data-n="${i}"${x.ok ? ' checked' : ''}><span>${esc(x.t)}</span></label>`).join('') || '<p class="muted small">Noch keine Punkte. Tippe auf die Einheit, um welche anzulegen.</p>';
const wkMeta = (w) => C.isBoat(w) ? `${dur(C.minutes(w))}${wlN(w) ? ` · ${wlN(w)}` : ''}${w.done ? ' · ✓ erledigt' : ' · geplant'}` : `${dur(C.minutes(w))} · ${C.INTENS[C.intensOf(C.rpeOf(w))].toLowerCase()}${w.done ? ' · ✓ erledigt' : ' · geplant'}`;
const sweatNow = (sport) => C.sweatBasis(all('sweat').sort((a, b) => a.date.localeCompare(b.date)), all('workouts'), sport), sweatSrc = (s) => (s.src === 'test' ? 'nach deinen Schweißtests' : `geschätzt aus ${s.n} Trainings mit deiner Uhr`);
function fuelHtml(w, p, d) {
  const next = all('workouts').filter((x) => x.id !== w.id && !C.isBoat(x) && (x.date > d || (x.date === d && (x.time || '') > (w.time || '')))).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))[0];
  const nextInH = next ? C.daysBetween(d, next.date) * 24 + hOf(next.time) - hOf(w.time) - C.minutes(w) / 60 : Infinity;
  const sw = sweatNow(w.sport), f = C.fuelPlan(w, p, { sweat: sw?.rate, nextInH });
  return `<dl class="fuel"><dt>Vorher</dt><dd>${f.before.c.join('–')} g Kohlenhydrate, ${f.before.text}</dd>
    <dt>Dabei</dt><dd>${f.during.perH[1] ? `${f.during.perH.join('–')} g Kohlenhydrate je Stunde (zusammen ${f.during.c.join('–')} g), ` : ''}${f.during.text}</dd>
    <dt>Trinken</dt><dd>ca. ${f.drink.ml.map((x) => de(x / 1000, 1)).join('–')} l ${sw ? sweatSrc(sw) : 'als Startwert; mit einem Schweißtest wird es genauer'}. Nicht mehr trinken, als du ausschwitzt.${w.done?.sweatMl ? ` Laut Uhr hast du etwa ${de(w.done.sweatMl / 1000, 1)} l geschwitzt. Was davon noch fehlt, trink in den nächsten Stunden nach und nach.` : ''}</dd>
    <dt>Danach</dt><dd>${f.after.c.join('–')} g Kohlenhydrate und ${f.after.p} g Protein, ${f.after.text}</dd></dl>`;
}
// Hinweis ab dem Packtag, bis es losgeht. Danach oder ohne Rest verschwindet er, am Packtag bleibt ein kurzes „Alles eingepackt“.
function packNote() {
  const t = today(); return packDays(evs()).filter((x) => x.date <= t && x.e.date >= t).map(({ date, e }) => {
    const n = packOf(e).filter((x) => !x.ok).length; if (!n && date !== t) return '';
    return `<button class="note packnote" data-a="pack" data-id="${esc(e.id)}"><b>🧳 ${n ? `${date === t ? 'Heute packen' : 'Noch einpacken'}: noch ${n} ${n === 1 ? 'Sache' : 'Sachen'}` : 'Alles eingepackt ✓'}</b><br><span class="small">${esc(evName(e))}, ${dShort(e.date)} · Packliste öffnen</span></button>`; }).join('');
}
function eaNote() {
  const s = C.eaStatus(range(7).map(dayInfo));
  if (s.level === 'low') return `<div class="note bad"><b>Du isst wahrscheinlich zu wenig für dein Training.</b> Das zeigt der Schnitt aus ${s.n} vollständig erfassten Tagen. Auf Dauer kann das Wachstum, Knochen, Zyklus und Leistung schaden. Iss an Trainingstagen mehr und sprich mit Eltern, Sportarzt oder Ernährungsberatung darüber.</div>`;
  if (s.level === 'watch') return `<div class="note"><b>Etwas mehr essen wäre gut.</b> In den letzten Tagen (${s.n} vollständig erfasst) war die Energie neben dem Training eher knapp.</div>`;
  return '';
}
// Morgen-Check: antippen genügt, wird sofort gespeichert
const CHECK = [['sleepQ', 'Schlaf', [[2, 'gut'], [1, 'mittel'], [0, 'schlecht']]], ['tired', 'Müde?', [[1, 'fit'], [3, 'etwas'], [5, 'sehr']]], ['sore', 'Muskelkater?', [[1, 'nein'], [3, 'etwas'], [5, 'stark']]], ['pain', 'Schmerzen?', [[0, 'nein'], [1, 'leicht'], [2, 'stark']]], ['sick', 'Krank?', [[0, 'nein'], [1, 'ja']]]];
const LEVEL = { ok: ['Alles gut', 'Du kannst trainieren wie geplant.'], watch: ['Achte heute auf dich', 'Trainiere wie geplant, aber hör früher auf, wenn es sich nicht gut anfühlt.'], easy: ['Heute besser leichter', 'Dein Körper braucht Erholung. Kürzer und locker bringt heute mehr als hart.'], rest: ['Heute Pause', 'Heute kein Training.'] };
function checkCard(b, ws) {
  const bucket = (k, v) => (v == null || v === '' ? null : k === 'tired' || k === 'sore' ? (v >= 4 ? 5 : v === 3 ? 3 : 1) : +v), done = C.checkDone(b), open = !done || st.check;
  const rows = CHECK.map(([k, t, o]) => { const v = bucket(k, b[k]); return `<div class="chkrow"><span>${t}</span><div class="seg" role="group" aria-label="${t}">${o.map(([n, l]) => `<button data-a="chk" data-k="${k}" data-n="${n}" aria-pressed="${v === n}">${l}</button>`).join('')}</div></div>`; }).join('');
  if (!done) return `<section class="card"><h2>Kurzer Check: Wie geht’s dir heute?</h2>${rows}</section>`;
  const r = C.readiness(b, range(28, C.addDays(today(), -1)).map((x) => S.body.get(x) || {})), [t, txt] = LEVEL[r.level], race = evOn(today()).some((e) => P.typeOf(e) === 'race'), todo = ws.filter((w) => !w.done && !C.isBoat(w)), soft = todo.filter((w) => w.was), act = todo.filter((w) => !w.was && w.min > 0), bad = range(4, today()).filter((x) => { const y = S.body.get(x); return y && C.checkDone(y) && ['easy', 'rest'].includes(C.readiness(y).level); }).length;
  const more = r.cause === 'sick' ? 'Mit Fieber keinen Sport machen. Wird es nicht besser, geh zum Arzt.' : r.cause === 'pain' ? (r.level === 'rest' ? 'Sag deinem Trainer und deinen Eltern Bescheid und lass es ärztlich anschauen, wenn es nicht schnell besser wird.' : 'Schone die Stelle und sag deinem Trainer Bescheid. Wird es beim Training schlimmer, hör auf.') : '';
  return `<section class="card"><div class="row"><h2 class="grow">${{ ok: '🟢', watch: '🟡', easy: '🟠', rest: '🔴' }[r.level]} ${t}</h2><button class="btn sm" data-a="chkopen">${open ? 'Fertig' : 'Ändern'}</button></div><p>${txt}${r.why.length ? ` <span class="muted">(${r.why.join(', ')})</span>` : ''}</p>${more ? `<p style="margin-top:6px">${more}</p>` : ''}
    ${race && r.level !== 'ok' ? '<p style="margin-top:6px">Heute ist Wettkampf. Besprich mit deinem Trainer, ob du startest.</p>' : ''}${bad >= 3 ? '<p class="note bad">Das geht schon mehrere Tage so. Sprich mit deinem Trainer oder deinen Eltern.</p>' : ''}
    <div class="row" style="margin-top:10px">${!race && act.length && ['easy', 'rest'].includes(r.level) ? `<button class="btn pri" data-a="soften" data-l="${r.level}">${r.level === 'rest' ? 'Training heute streichen' : 'Training heute leichter machen'}</button>` : ''}${soft.length ? '<button class="btn" data-a="unsoften">Training wieder wie geplant</button>' : ''}${r.cause === 'sick' && !evOn(today()).some((e) => P.typeOf(e) === 'sick') ? '<button class="btn" data-a="ev" data-t="sick">Krank eintragen</button>' : ''}</div>${open ? rows : ''}</section>`;
}
function vToday() {
  const d = st.date, p = person(d), n = need(d), e = eaten(d), ws = onDay('workouts', d), ms = onDay('meals', d), b = body(d);
  const portions = SLOTS.filter((_, i) => ms.filter((m) => slotOf(m.time) === i).reduce((s, m) => s + C.total(m.items).p, 0) >= 15).length;
  const next = all('events').filter((x) => x.date >= d && P.typeOf(x) === 'race').sort((a, z) => a.date.localeCompare(z.date))[0], days = next && C.daysBetween(d, next.date);
  const base = C.baseDrink(p.age);
  const pct = Math.round(e.kcal / n.kcal * 100), lo = r10(n.range[0]), hi = r10(n.range[1]);
  const wk = range(7, d).map(dayInfo).filter((x) => x.has), ref = C.microRef(p, n.kcal);
  return `<div class="head"><div><h1>${d === today() ? 'Heute' : dLong(d)}</h1><p class="muted">${d === today() ? dLong(d) + ' · ' : ''}${n.corridor.label}${next ? ` · ${days ? `noch ${days} ${days === 1 ? 'Tag' : 'Tage'} bis ${esc(next.name)}` : esc(next.name)}` : ''}</p></div>
    <div class="row${d === today() ? ' tight' : ''}"><button class="btn sq" data-a="day" data-n="-1" aria-label="Tag zurück">‹</button>${d !== today() ? '<button class="btn" data-a="day" data-n="0">Heute</button>' : ''}<button class="btn sq" data-a="day" data-n="1" aria-label="Tag vor">›</button></div></div>
  ${d === today() ? packNote() + eaNote() + checkCard(b, ws) + todoCard() : ''}${tape(d, ws, ms)}
  <div class="cols"><div>
    <section class="card"><div class="row nowrap"><div class="grow">${hideK() ? `<div class="big">${pct} %</div><p class="muted">deines Energiebedarfs gegessen</p>` : `<div class="big">${de(r10(e.kcal))} kcal</div><p class="muted">gegessen, Bedarf etwa ${de(lo)}–${de(hi)} kcal</p>`}</div><button class="btn pri" data-a="add">＋ Essen</button></div>
      ${meter('c', e.c, n.cRange)}${meter('p', e.p, n.pRange)}${meter('f', e.f, n.fRange)}
      <p class="muted small" style="margin-top:12px">Protein verteilt: ${portions} von ${n.portions} Portionen à ca. ${de(n.meal)} g · Kohlenhydrat-Ziel ${de(n.cPerKg, 1)} g je kg, Richtwert für heute ${n.corridor.range.join('–')} g je kg</p>
      ${hideK() ? '' : `<details><summary class="small">So kommt der Bedarf zustande</summary><table><tr><td>Grundumsatz${p.rmr ? ' (gemessen)' : ''}</td><td class="right">${de(r10(n.bmr))} kcal</td></tr><tr><td>Alltag</td><td class="right">+ ${de(r10(n.everyday - n.bmr))} kcal</td></tr>${n.growth ? `<tr><td>Wachstum</td><td class="right">+ ${n.growth} kcal</td></tr>` : ''}<tr><td>${n.est ? 'Wettkampf (geschätzt, 3 Stunden)' : `Training${ws.some((w) => !w.done) ? ' (auch geplantes)' : ''}`}</td><td class="right">+ ${de(r10(n.train))} kcal</td></tr>${n.extra > 5 ? `<tr><td>Mehr Kohlenhydrate rund um den Wettkampf</td><td class="right">+ ${de(r10(n.extra))} kcal</td></tr>` : ''}</table><p class="muted small">Schätzung nach Schofield, im Einzelfall leicht 10–15 % daneben. Hunger, Wachstum und Leistung zählen mehr als die Zahl.</p></details>`}</section>
    <section class="card"><div class="row"><h2 class="grow">Mahlzeiten</h2><button class="btn sm" data-a="ideas">Was kann ich essen?</button></div>${KINDS.map((name, i) => { const l = ms.filter((m) => kindOf(m) === i); return `<div class="meal" data-kind="${i}"><div><h3>${name}</h3><button class="btn sq" data-a="add" data-slot="${i}" aria-label="${name} hinzufügen">＋</button></div>${!l.length && menu()[d]?.[i] ? `<button class="entry" data-a="dish" data-d="${d}" data-k="${i}"><span><span class="muted small">Geplant</span><br>${esc(menu()[d][i].name)}</span><span class="small">Ansehen</span></button>` : ''}${l.map((m) => { const t = C.total(m.items), what = m.title || m.items.map((x) => x.name).join(', '); return `<div class="drag"><button class="grip" data-a="move" data-id="${esc(m.id)}" aria-label="${esc(what)} verschieben">${DOTS}</button><button class="entry" data-a="meal" data-id="${esc(m.id)}">${m.img ? `<img src="${esc(m.img)}" alt="">` : ''}<span>${esc(what)}<br><span class="muted small">${m.time} · ${de(t.c)} g KH · ${de(t.p)} g Protein</span></span><span>${hideK() ? '' : de(r5(t.kcal)) + ' kcal'}</span></button></div>`; }).join('')}</div>`; }).join('')}
      <label class="chk"><input type="checkbox" data-c="complete"${b.complete ? ' checked' : ''}> Alles eingetragen <span class="muted small">(nur solche Tage zählen für Auswertung und Warnungen)</span></label></section>
  </div><div>
    <section class="card"><div class="row"><h2 class="grow">Training</h2><button class="btn sm" data-a="newwk">＋ Einheit</button></div>${ws.length ? `<div class="list">${ws.map((w) => `<div><button class="wk" data-a="wk" data-id="${esc(w.id)}"><b>${C.SPORTS[w.sport][1]} ${esc(w.title)}</b><br><span class="muted small">${w.time ? w.time + ' · ' : ''}${wkMeta(w)}</span></button>${C.isBoat(w) ? wlHtml(w) : `<details${w.done ? '' : ' open'}><summary class="small">Essen und Trinken dazu</summary>${fuelHtml(w, p, d)}</details>`}</div>`).join('')}</div>` : '<p class="muted">Ruhetag. Trag Training ein, dann passt sich der Bedarf an.</p>'}</section>
    <section class="card"><h2>Trinken</h2><div class="row nowrap"><div class="grow"><b>${de((b.drink || 0) / 1000, 2)} l</b> <span class="muted">von etwa ${de(base / 1000, 1)} l, dazu das Trinken beim Training</span></div><button class="btn sm" data-a="drink" data-n="-250" aria-label="250 ml weniger">−</button><button class="btn sm" data-a="drink" data-n="250">+ 250 ml</button></div></section>
    <section class="card"><div class="row"><h2 class="grow">Wie geht’s dir?</h2><button class="btn sm" data-a="body">${b.sleep || b.tired || b.weight || b.hr ? 'Ändern' : 'Eintragen'}</button></div><p class="muted">${[b.sleep && `${de(b.sleep, 1)} h Schlaf`, b.tired && `Müdigkeit ${b.tired}/5`, b.sore && `Muskelkater ${b.sore}/5`, b.hr && `Ruhepuls ${b.hr}`, b.hrv && `HRV ${de(b.hrv)}`, b.weight && `${de(b.weight, 1)} kg`].filter(Boolean).join(' · ') || 'Schlaf, Müdigkeit und Ruhepuls zeigen früh, wenn es zu viel wird.'}</p></section>
    <section class="card"><h2>Mikronährstoffe, letzte 7 Tage</h2>${microTable(wk, ref, C.KEY_MICROS)}<button class="link small" data-a="go" data-v="verlauf">Alle Nährstoffe ansehen</button></section>
  </div></div>`;
}
function microTable(days, ref, keys) {
  if (!days.length) return '<p class="muted">Erscheint, sobald Mahlzeiten eingetragen sind.</p>';
  days = days.filter((x) => x.complete);
  if (!days.length) return '<p class="muted">Hake unter „Mahlzeiten“ ab, wenn an einem Tag alles eingetragen ist. Halbe Tage sähen sonst wie ein Mangel aus.</p>';
  const rows = keys.map((k) => {
    const l = days.filter((x) => x.e[k] != null), avg = l.reduce((s, x) => s + x.e[k], 0) / (l.length || 1), cov = l.reduce((s, x) => s + (x.e.cover[k] || 0), 0) / days.length, [name, u, dec] = C.NUTR[k];
    if (!l.length || cov < 0.5) return `<tr><td>${name}</td><td colspan="2" class="muted">zu wenige Daten (${Math.round(cov * 100)} % der Energie)</td></tr>`;
    const q = avg / ref[k]; return `<tr><td>${name}</td><td>${de(avg, dec)} ${u}</td><td>${Math.round(q * 100)} % ${q >= 0.9 ? '✓' : q >= 0.6 ? '– etwas wenig' : '– niedrig'}</td></tr>`;
  });
  return `<table><thead><tr><th>Nährstoff</th><th>Ø am Tag</th><th>vom Richtwert</th></tr></thead><tbody>${rows.join('')}</tbody></table><p class="muted small">Grober Trend, keine Diagnose. ${keys.includes('vd') ? 'Vitamin D entsteht vor allem durch Sonne auf der Haut; aus dem Essen allein ist der Wert fast immer niedrig. ' : ''}Ob ein Mangel vorliegt, zeigt nur ein Bluttest. Bitte keine Präparate ohne Rücksprache.</p>`;
}

// ================= Nährwerte als Kreise =================
const VITA = ['va', 'b1', 'b2', 'b6', 'b12', 'fol', 'vc', 'vd', 've'], MINER = ['ca', 'fe', 'mg', 'zn', 'k', 'iod', 'se'];
const donut = (parts, mid) => { const U = 2 * Math.PI * 38; let a = 0; return `<svg viewBox="0 0 100 100" class="pie" aria-hidden="true">${parts.filter(([, q]) => q > 0.005).map(([, q, c, k], _, l) => { const o = `<circle cx="50" cy="50" r="38" data-a="nutk" data-k="${k}" data-pie="1" stroke="var(${c})" stroke-width="15" stroke-dasharray="${Math.max(0.5, q * U - (l.length > 1 ? 1.6 : 0)).toFixed(2)} ${U.toFixed(2)}" transform="rotate(${(a * 360 - 90).toFixed(2)} 50 50)"/>`; a += q; return o; }).join('')}${mid}</svg>`; };
// Ring: voll = Ziel erreicht. col fehlt → Richtwert mit Urteil, sonst nur Fortschritt
function ring(name, q, text, { col, judge, k, box } = {}) {
  if (q != null) q = Math.round(q * 100) / 100; // Urteil passt immer zur angezeigten Zahl
  const U = 2 * Math.PI * 40, low = judge && q != null && q < 0.6, c = col || (low ? '--s2' : '--s1'), len = Math.min(1, q || 0) * U;
  return `<button class="ri" data-a="nutk" data-k="${k}" aria-expanded="${st.nutk === k && !st.nutp}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="40" stroke="var(--soft)" stroke-width="11"/>${len > 0.5 ? `<circle cx="50" cy="50" r="40" stroke="var(${c})" stroke-width="11"${q < 1 ? ' stroke-linecap="round"' : ''} stroke-dasharray="${len.toFixed(1)} ${U.toFixed(1)}" transform="rotate(-90 50 50)"/>` : ''}<text x="50" y="57" text-anchor="middle">${q == null ? '?' : `${Math.round(q * 100)} %`}</text></svg><b>${name}</b><span class="muted small">${text}</span>${judge && q != null ? `<span class="small">${q >= 0.9 ? '✓ gut' : low ? '▼ niedrig' : 'etwas wenig'}</span>` : ''}</button>${st.nutk === k && !st.nutp ? box() : ''}`;
}
// Unter dem angetippten Kreis: wie das Ziel zu schaffen ist und aus welchen Lebensmitteln der Nährstoff kam
const oder = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} oder ${l.at(-1)}` : l[0] || ''), und = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} und ${l.at(-1)}` : l[0] || '');
function nutBox(k, x, used, full) {
  const [name, u, dec] = C.NUTR[k], day = st.nut === 1, days = used.map((y) => onDay('meals', y.date).flatMap((m) => m.items)), src = N.sources(days, k), macro = ['c', 'p', 'f'].includes(k), E = k === 'kcal', hide = E && hideK(), pro = day ? '' : ' pro Tag', num = (v) => (hide ? '' : `${de(v, dec)} ${u}`), pr = prefs();
  const m = macro || E ? null : x.one(k), have = m ? m.v : x.e[k], [lo, hi] = m ? [m.ref, null] : x.goal[k], amt = (t) => `${de(t.g)} ${t.ml ? 'ml' : 'g'} ${esc(N.nice(t.name))}`, low = x.e.kcal < x.goal.kcal[0]; let tip = '';
  if (have == null) { const f = N.fill(k, 1, { prefs: pr }), l = [...f.take.map((t) => t.name), ...f.more].slice(0, 5).map((n) => esc(N.nice(n))); tip = `<p>Für ein Urteil fehlen Angaben bei deinen Lebensmitteln.${l.length ? ` Viel ${name} steckt zum Beispiel in: ${l.join(', ')}.` : ''}</p>`; }
  else if (have < lo * 0.98) {
    const gap = lo - have, f = N.fill(k, gap, { prefs: pr, uses: uses() }), l = f.take, to = Math.min(100, Math.round((lo - f.left) / lo * 100)), miss = hide ? `${full ? 'Es hat' : 'Es fehlt noch'} etwas Energie${full ? ' gefehlt' : ''}${pro}.` : `${full ? 'Bis zum Ziel haben' : 'Bis zum Ziel fehlen'}${full ? '' : ' noch'} etwa ${num(macro ? r5(gap) || gap : E ? r10(gap) : gap)}${full ? ' gefehlt' : ''}${pro}.`;
    tip = `<p><b>${miss}</b></p>${l.length ? `<p>${full ? (f.left > 0.02 * lo ? 'Näher dran wärst du mit' : 'Geschafft hättest du es zum Beispiel mit') : f.left > 0.02 * lo ? 'Näher ran kommst du mit' : 'Das schaffst du zum Beispiel mit'} <b>${und(l.map(amt))}</b> ${full ? 'mehr' : 'dazu'}${pro}${f.left > 0.02 * lo ? `, dann ${full ? 'wären es' : 'sind es'} etwa ${to} %` : ''}.</p>` : ''}${f.more.length ? `<p>${l.length ? 'Auch gut' : 'Viel davon steckt in'}: ${f.more.map((n) => esc(N.nice(n))).join(', ')}.</p>` : l.length ? '' : '<p>Zu deinen Vorlieben und Allergien habe ich dafür kein passendes Lebensmittel. Frag am besten eine Ernährungsberatung.</p>'}`;
    const o = macro && !low && ['f', 'c', 'p'].find((z) => z !== k && x.e[z] > x.goal[z][1] * 1.05), s = o && N.sources(days, o).list.slice(0, 2); if (s?.length) tip += `<p>Dafür kann es bei ${oder(s.map((y) => `<b>${esc(y.name)}</b>`))} etwas weniger sein, denn ${C.NUTR[o][0]} ${o === 'c' ? 'lagen' : 'lag'} über dem Bereich.</p>`;
  } else if (E) tip = `<p><b>Genug Energie gegessen ✓</b></p>${have > hi * 1.05 ? '<p>Es war mehr als geschätzt. Das ist an einzelnen Tagen normal, du musst nichts weglassen. Hunger, Wachstum und Training schwanken.</p>' : ''}`;
  else if (macro && have > hi * 1.05) {
    const c = N.less(src.list, have - hi), low2 = ['c', 'p', 'f'].filter((z) => z !== k && x.e[z] < x.goal[z][0] * 0.98), ins = low2[0] || (k === 'c' ? 'p' : 'c'), alt = N.fill(ins, 1, { prefs: pr, uses: uses() }), l = [...alt.take.map((t) => t.name), ...alt.more].slice(0, 3).map((n) => esc(N.nice(n)));
    tip = `<p><b>Das war etwa ${num(r5(have - hi) || have - hi)} über dem Bereich${pro}.</b></p>${c.length ? `<p>Weniger ginge am einfachsten hier: ${und(c.map((t) => `<b>${de(t.g)} g weniger ${esc(t.name)}</b>`))}${pro}.</p>` : ''}<p>${low ? 'Insgesamt hast du eher wenig gegessen. Lass deshalb nichts einfach weg, sondern tausche es' : 'Tausche es lieber, statt es nur wegzulassen'}${l.length ? `, zum Beispiel gegen ${oder(l)}` : ''}.${k === 'c' ? ' Vor und nach viel Training sind mehr Kohlenhydrate in Ordnung.' : ''}</p>`;
  } else tip = `<p><b>Ziel erreicht ✓</b></p>`;
  if (k === 'vd') tip += '<p>Über das Essen allein ist das Ziel kaum zu schaffen, das meiste macht die Sonne auf der Haut.</p>'; if (k === 'fe' && have < lo) tip += '<p>Vitamin C dazu, zum Beispiel Paprika oder Orange, hilft beim Aufnehmen. Eisenpräparate nur nach Bluttest und mit ärztlichem Rat.</p>'; if (k === 'b12' && pr.diet === 'vegan') tip += '<p>Bei veganer Ernährung kommt fast kein Vitamin B12 über das Essen. Besprich mit deinem Arzt, wie du es ergänzt.</p>';
  const row = (y) => `<tr><td>${esc(y.name)}<br><span class="muted small">${de(y.g)} g${pro}${day ? '' : `, an ${y.days} ${y.days === 1 ? 'Tag' : 'Tagen'}`}</span></td><td class="right">${num(y.v)}</td><td class="right"><b>${y.q < 0.01 ? '<1' : Math.round(y.q * 100)} %</b></td></tr>`, tab = (l) => `<table><tbody>${l.map(row).join('')}</tbody></table>`;
  return `<div class="nbox" id="nbox"><div class="row nowrap"><h3 class="grow">${name}</h3><button class="btn sq" data-a="nutk" data-k="${k}" aria-label="${name} schließen">✕</button></div><p class="muted small">Das war drin, das meiste zuerst:</p>${src.list.length ? `${tab(src.list.slice(0, 5))}${src.list.length > 5 ? `<details><summary class="small">Alle ${src.list.length} anzeigen</summary>${tab(src.list.slice(5))}</details>` : ''}<p class="muted small">Prozent: Anteil an allem, was du davon gegessen hast.</p>` : '<p class="muted">In deinen Lebensmitteln ist dazu nichts angegeben.</p>'}${src.none.length && src.list.length ? `<p class="muted small">Ohne Angabe: ${src.none.slice(0, 8).map(esc).join(', ')}${src.none.length > 8 ? ' …' : ''}</p>` : ''}<h3 style="margin-top:12px">${have == null ? 'Gute Quellen' : 'So passt es besser'}</h3>${tip}</div>`;
}
function vNutri() {
  const N = st.nut, d = st.date, day = N === 1, l = (day ? [d] : range(N)).map(dayInfo), used = l.filter((x) => (day ? x.has : x.complete && x.has)), full = !day || l[0].complete, seg = `<div class="seg">${[[1, 'Tag'], [7, '7 Tage'], [28, '28 Tage']].map(([k, t]) => `<button data-a="nut" data-n="${k}" aria-pressed="${k === N}">${t}</button>`).join('')}</div>`;
  const head = `<div class="head"><div><h1>Nährwerte</h1><p class="muted">${day ? `${d === today() ? 'Heute, ' : ''}${dLong(d)}` : `Schnitt pro Tag, aus ${used.length} ${used.length === 1 ? 'vollständigen Tag' : 'vollständigen Tagen'}`}</p></div><div class="row">${seg}${day ? `<span class="row nowrap"><button class="btn sq" data-a="day" data-n="-1" aria-label="Tag zurück">‹</button>${d !== today() ? '<button class="btn" data-a="day" data-n="0">Heute</button>' : ''}<button class="btn sq" data-a="day" data-n="1" aria-label="Tag vor">›</button></span>` : ''}</div></div>`;
  if (!used.length) return `${head}<section class="card">${day ? '<p>An diesem Tag ist noch nichts eingetragen.</p><button class="btn pri" data-a="add" style="margin-top:12px">＋ Essen</button>' : '<p>In diesem Zeitraum gibt es noch keinen vollständigen Tag. Hake unter „Heute“ bei den Mahlzeiten „Alles eingetragen“ an, wenn ein Tag komplett ist.</p>'}</section>`;
  const p = person(day ? d : today()), x = C.nutrients(used, C.microRef(p, used.reduce((s, y) => s + y.n.kcal, 0) / used.length)), g = (v) => de(Math.round(v)), goal = (k) => `${g(x.e[k])} von ${de(r5(x.goal[k][0]))}–${de(r5(x.goal[k][1]))} g`;
  const parts = x.share ? [['Kohlenhydrate', x.share.c, '--s1', 'c'], ['Fett', x.share.f, '--s2', 'f'], ['Protein', x.share.p, '--s3', 'p']] : [], one = (k) => { const m = x.one(k), [name, u, dec] = C.NUTR[k]; return ring(name, m.q, m.v == null ? 'zu wenige Daten' : `${de(m.v, dec)} von ${de(m.ref, dec)} ${u}`, { judge: full, k, box: () => box(k) }); }, box = (k) => nutBox(k, x, used, full);
  const more = ['sug', 'sat', 'na'].map((k) => [C.NUTR[k], x.one(k)]).map(([[name, u, dec], m]) => `<tr><td>${name}</td><td class="right">${m.v == null ? '<span class="muted">zu wenige Daten</span>' : `${de(m.v, dec)} ${u}`}</td></tr>`).join('');
  const fib = x.one('fib'), kcalMid = hideK() ? `<text x="50" y="54" class="sm" text-anchor="middle">Anteile</text>` : `<text x="50" y="50" class="kc" text-anchor="middle">${de(r10(x.e.kcal))}</text><text x="50" y="62" class="sm" text-anchor="middle">kcal</text>`;
  return `${head}${full ? '' : '<p class="note">Der Tag ist noch nicht als vollständig abgehakt. Die Kreise füllen sich mit jeder Mahlzeit, ein Urteil gibt es erst danach.</p>'}<p class="muted small" style="margin:0 4px 10px">Tippe auf einen Kreis: Du siehst, aus welchem Essen der Nährstoff kam und wie du das Ziel schaffst.</p>
  <div class="cols"><div>
    <section class="card"><h2>Woher die Energie kommt</h2>${parts.length ? `<div class="en"><button class="pieb" data-a="nutk" data-k="kcal" data-pie="1" aria-expanded="${st.nutk === 'kcal'}" aria-label="Energie: Lebensmittel und Tipps anzeigen">${donut(parts, kcalMid)}</button><div class="lg">${parts.map(([n, q, c, k]) => `<button class="lgb" data-a="nutk" data-k="${k}" data-pie="1" aria-expanded="${st.nutk === k && !!st.nutp}"><i style="background:var(${c})"></i><b>${n}</b> ${Math.round(q * 100)} %</button>`).join('')}${hideK() ? '' : `<p class="muted small">Bedarf etwa ${de(r10(x.goal.kcal[0]))}–${de(r10(x.goal.kcal[1]))} kcal</p>`}</div></div>${st.nutk && st.nutp ? box(st.nutk) : ''}` : '<p class="muted">Noch keine Energie eingetragen.</p>'}</section>
    <section class="card"><h2>Ziele${day ? ' für den Tag' : ' im Schnitt'}</h2><div class="rg four">${ring('Kohlenhydrate', x.e.c / x.goal.c[0], goal('c'), { col: '--s1', k: 'c', box: () => box('c') })}${ring('Protein', x.e.p / x.goal.p[0], goal('p'), { col: '--s3', k: 'p', box: () => box('p') })}${ring('Fett', x.e.f / x.goal.f[0], goal('f'), { col: '--s2', k: 'f', box: () => box('f') })}${ring('Ballaststoffe', fib.q, fib.v == null ? 'zu wenige Daten' : `${g(fib.v)} von ${g(fib.ref)} g`, { col: '--z3', k: 'fib', box: () => box('fib') })}</div><p class="muted small" style="margin-top:10px">100 % heißt: Der untere Wert vom Zielbereich ist erreicht.</p></section>
    <section class="card"><h2>Weitere Werte</h2><table><tbody>${more}</tbody></table></section>
  </div><div>
    ${[...VITA, ...MINER].some((k) => x.one(k).v == null) ? `<p class="note"><b>„?“ heißt:</b> Bei deinen Lebensmitteln fehlen dazu Angaben.${kv('bls') ? '' : ' Mit der kostenlosen Lebensmitteltabelle wird es bei neuen Einträgen genauer. <button class="link" data-a="bls">Tabelle laden</button>'}</p>` : ''}<section class="card"><h2>Vitamine</h2><div class="rg">${VITA.map(one).join('')}</div><p class="muted small" style="margin-top:10px">Vitamin D entsteht vor allem durch Sonne auf der Haut. Aus dem Essen allein ist der Wert fast immer niedrig.</p></section>
    <section class="card"><h2>Mineralstoffe</h2><div class="rg">${MINER.map(one).join('')}</div><p class="muted small" style="margin-top:10px">${day ? 'Ein einzelner Tag sagt wenig, schau eher auf 7 oder 28 Tage. ' : ''}Grober Trend, keine Diagnose. Ob ein Mangel vorliegt, zeigt nur ein Bluttest. Bitte keine Präparate ohne Rücksprache mit Arzt oder Ärztin.</p></section>
  </div></div>`;
}

// ================= Mahlzeit eintragen =================
let draft = null;
const defTime = (kind) => (st.date === today() && (kind == null || kind === 3 || kindAt(nowT()) === kind) ? nowT() : ['07:30', '12:30', '19:00', '16:00'][kind ?? 1]);
function openMeal(m, slot) { draft = m ? structuredClone(m) : { date: st.date, time: defTime(slot), title: '', items: [], ...(slot == null ? {} : { kind: slot }) }; draft.q = ''; mealSheet(); }
function openRecipe(r) { draft = r ? { ...structuredClone(r), title: r.name } : { items: [], title: '', portions: 4 }; draft.recipe = true; draft.q = ''; mealSheet(); }
function mealSheet() {
  const rec = draft.recipe, edit = draft.id;
  sheet(rec ? (edit ? 'Rezept' : 'Neues Rezept') : edit ? 'Mahlzeit' : 'Essen eintragen', `
    <div class="ways">${`<label class="btn"><span aria-hidden="true">📷</span>Foto<input type="file" accept="image/*" capture="environment" data-photo></label>
      <label class="btn"><span aria-hidden="true">🖼️</span>Bild<input type="file" accept="image/*" data-photo></label>`}
      <button class="btn" data-w="text"><span aria-hidden="true">🎙️</span>Text</button><button class="btn" data-w="code"><span aria-hidden="true">▮▯▮</span>Barcode</button></div>
    <div id="way"></div>
    <input type="search" id="q" placeholder="Lebensmittel suchen, z. B. Nudeln" autocomplete="off" aria-label="Lebensmittel suchen"><div id="hits" class="hits"></div>
    <div id="items"></div>
    ${rec ? `${field('Name des Rezepts', inp('title', draft.title))}<div class="g2">${field('Portionen', numI('portions', draft.portions))}${field('Fertiges Gewicht (g)', numI('cooked', draft.cooked), 'Leer = Summe der Zutaten')}</div>${field('Zubereitung', `<textarea name="steps" rows="4" placeholder="Ein Schritt je Zeile">${esc((draft.steps || []).join('\n'))}</textarea>`)}` : `${field('Gehört zu', sel('kind', kindOf(draft), KINDS.map((n, i) => [i, n])))}<div class="g2">${field('Uhrzeit', inp('time', draft.time, 'type="time" required'))}${field('Tag', inp('date', draft.date, 'type="date" required'))}</div>${field('Name (optional)', inp('title', draft.title, 'maxlength="80"'))}`}`,
  `<button class="btn pri" data-save>Speichern</button>${edit && !rec ? '<button class="btn" data-again>Heute nochmal</button>' : ''}${edit ? '<button class="btn bad" data-del>Löschen</button>' : ''}`,
  () => {
    drawItems(); drawHits();
    if (!rec) { // Bereich folgt der Uhrzeit, bis er von Hand gewählt wurde
      const k = dlg.querySelector('[name=kind]'); let own = draft.kind != null; k.onchange = () => { own = true; };
      dlg.querySelector('[name=time]').onchange = (e) => { if (!own && e.target.value) k.value = kindAt(e.target.value); };
    }
    $('#q').oninput = (e) => { draft.q = e.target.value; drawHits(); };
    dlg.querySelectorAll('[data-photo]').forEach((i) => { i.onchange = async () => { const f = i.files[0]; i.value = ''; if (!f) return; const g = sheetGen; try { const img = await shrink(f); if (g === sheetGen) wayAi(img); } catch (e) { fail(e); } }; });
    on('[data-w]', (_, b) => (b.dataset.w === 'text' ? wayAi(null) : wayCode()));
    on('[data-save]', saveDraft);
    on('[data-del]', async () => { if (!confirm(rec ? 'Rezept löschen?' : 'Mahlzeit löschen?')) return; await del(rec ? 'recipes' : 'meals', draft.id); useCache = null; close(); render(); });
    on('[data-again]', async () => { await put('meals', { date: today(), time: nowT(), kind: +val('kind'), title: val('title'), items: draft.items, img: draft.img }); useCache = null; close(); st.date = today(); render(); toast('Für heute eingetragen'); });
  }, () => { ctl?.abort(); });
}
async function saveDraft() {
  need1(draft.items.length, 'Noch kein Lebensmittel eingetragen'); need1(draft.items.every((i) => i.g > 0), 'Bei einem Lebensmittel fehlt die Menge');
  const { q, recipe, ...m } = draft; m.title = val('title');
  if (recipe) { need1(m.title, 'Bitte einen Namen eingeben'); m.name = m.title; delete m.title; m.portions = Math.max(1, nval('portions') || 1); m.cooked = nval('cooked') || null; m.steps = val('steps').split('\n').map((x) => x.trim()).filter(Boolean); m.allergens = allergensOf(m.items); await put('recipes', m); }
  else { need1(val('date') && val('time'), 'Bitte Tag und Uhrzeit angeben'); m.date = val('date'); m.time = val('time'); m.kind = +val('kind'); await put('meals', m); st.date = m.date; }
  useCache = null; close(); render(); toast('Gespeichert');
}
function drawItems() {
  const t = C.total(draft.items), el = $('#items'); if (!el) return;
  el.innerHTML = draft.items.length ? `<h3 style="margin:14px 0 4px">${draft.recipe ? 'Zutaten' : 'Auf dem Teller'}</h3>${draft.items.map((i, k) => `<div class="it"><span>${esc(i.name)}</span><input inputmode="decimal" value="${esc(i.g)}" data-g="${k}" aria-label="Menge ${esc(i.name)} in Gramm"><button class="btn sq" data-rm="${k}" aria-label="${esc(i.name)} entfernen">✕</button><span class="small muted">g · <span data-k="${k}">${itemInfo(i)}</span>${i.min && i.max > i.min ? ` · geschätzt ${i.min}–${i.max} g` : ''} · ${esc(i.src)}</span>${alLine(i)}</div>`).join('')}<p id="sum" style="padding:10px 0;border-top:1px solid var(--line)">${sumText(t)}</p>` : '';
  el.querySelectorAll('[data-g]').forEach((x) => { x.oninput = () => { const i = draft.items[+x.dataset.g]; i.g = Math.max(0, Math.min(5000, +x.value.replace(',', '.') || 0)); delete i.min; delete i.max; el.querySelector(`[data-k="${x.dataset.g}"]`).textContent = itemInfo(i); $('#sum').innerHTML = sumText(C.total(draft.items)); }; });
  el.querySelectorAll('[data-rm]').forEach((x) => { x.onclick = () => { draft.items.splice(+x.dataset.rm, 1); drawItems(); }; });
}
// Allergene aus der Barcode-Datenbank. Angaben können fehlen oder falsch sein, deshalb nie „frei von“ behaupten.
function alLine(i) {
  if (!i.al) return ''; const p = prefs(), a = { ...allergyCheck(i, { allergy: p.allergy }) }, hit = [...new Set([...a.hit, ...(i.no?.hit || [])])], trace = [...new Set([...a.trace, ...(i.no?.trace || [])])].filter((x) => !hit.includes(x)), care = p.allergy.length || p.dislike;
  if (hit.length) return `<span class="small al bad"><b>⚠️ Enthält ${esc(hit.join(', '))}</b></span>`; if (trace.length) return `<span class="small al"><b>⚠️ Kann Spuren enthalten: ${esc(trace.join(', '))}</b></span>`;
  if (!a.known) return care ? '<span class="small al"><b>Keine Angaben zu Allergenen.</b> Schau auf die Packung.</span>' : ''; return `<span class="small muted al">${a.has.length ? `Enthält laut Datenbank: ${esc(a.has.join(', '))}` : 'Keine Allergene angegeben'}${care ? '. Trotzdem Packung prüfen.' : ''}</span>`;
}
const itemInfo = (i) => `${hideK() ? '' : de(i.n.kcal * i.g / 100) + ' kcal, '}${de((i.n.c || 0) * i.g / 100)} g KH, ${de((i.n.p || 0) * i.g / 100)} g Protein`;
const sumText = (t) => `<b>${hideK() ? '' : de(r5(t.kcal)) + ' kcal · '}${de(t.c)} g Kohlenhydrate · ${de(t.p)} g Protein · ${de(t.f)} g Fett</b>`;
function addItem(f, g) { draft.items.push(foodItem(f, g)); draft.q = ''; const q = $('#q'); if (q) q.value = ''; drawItems(); drawHits(); }
let hitList = [];
function drawHits(extra) {
  const el = $('#hits'); if (!el) return; const q = draft.q.trim();
  if (!q && !extra) { const u = uses(); hitList = foodList().filter((f) => u[f.id]).sort((a, b) => u[b.id] - u[a.id]).slice(0, 5); }
  else hitList = extra || search(foodList(), q, { uses: uses() });
  el.innerHTML = (!q && hitList.length ? '<p class="muted small" style="padding-top:8px">Oft gegessen</p>' : '') + hitList.map((f, i) => `<button data-i="${i}"><span>${esc(f.name)}${f.al && allergyCheck(f, prefs()).hit.length ? `<br><span class="small">⚠️ enthält ${esc(allergyCheck(f, prefs()).hit.join(', '))}</span>` : ''}</span><span class="muted small">${hideK() ? '' : de(f.n.kcal) + ' kcal/100 g'}</span></button>`).join('')
    + (q ? `<div class="row" style="padding:8px 0">${hitList.length ? '' : '<span class="muted">Nichts gefunden.</span>'}${extra ? '' : '<button class="link" data-off>Markenprodukte online suchen</button>'}<button class="link" data-own>Selbst anlegen</button></div>` : '');
  el.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => addItem(hitList[+b.dataset.i]); });
  const off = $('[data-off]', el), own = $('[data-own]', el);
  if (off) off.onclick = async () => { off.textContent = 'Sucht …'; try { const l = await searchOff(q); if (draft && draft.q.trim() === q) { if (!l.length) toast('Online nichts gefunden'); drawHits(l); } } catch (e) { off.textContent = 'Markenprodukte online suchen'; fail(e); } };
  if (own) own.onclick = () => wayOwn({ name: q });
}
// Eigenes Lebensmittel (Nährwerttabelle abtippen)
const OWNF = ['kcal', 'p', 'c', 'f', 'fib', 'ca', 'fe', 'mg', 'vd'];
const ownForm = (f) => `${field('Name', inp('o_name', f.name))}<p class="muted small">Werte je 100 g von der Packung. Leere Felder gelten als unbekannt.</p><div class="g2">${OWNF.map((k) => field(`${C.NUTR[k][0]} (${C.NUTR[k][1]})`, numI('o_' + k, f.n?.[k]))).join('')}${field('Übliche Portion (g)', numI('o_portion', f.portion ?? 100))}</div>`;
async function readOwn(old = {}) {
  const n = { ...old.n }; for (const k of OWNF) { const x = nval('o_' + k); if (x == null) delete n[k]; else { need1(x >= 0 && x <= (k === 'kcal' ? 900 : k in { p: 1, c: 1, f: 1, fib: 1 } ? 100 : 10000), `${C.NUTR[k][0]}: Wert ist nicht möglich`); n[k] = x; } }
  need1(val('o_name'), 'Bitte einen Namen eingeben'); need1(n.kcal != null, 'Bitte die Kalorien je 100 g eingeben');
  return put('foods', { ...old, id: old.id || 'u:' + uid(), name: val('o_name'), n, portion: nval('o_portion') || 100, src: old.src || 'Eigenes' });
}
function wayOwn(f) { ctl?.abort(); $('#way').innerHTML = `<div class="note"><h3>Lebensmittel anlegen</h3>${ownForm(f)}<button class="btn pri" data-ok>Übernehmen</button></div>`; $('#way').scrollIntoView({ block: 'nearest' }); $('#way [data-ok]').onclick = async () => { try { const r = await readOwn(f); $('#way').innerHTML = ''; addItem(r); } catch (e) { fail(e); } }; }

// Foto oder Text mit KI
let ctl = null;
function wayAi(img) {
  ctl?.abort(); const w = $('#way'), key = aiKey();
  if (!key) { w.innerHTML = `${img ? `<img class="shot" src="${img}" alt="Dein Foto">` : ''}<div class="note"><b>Die Foto- und Texterkennung ist noch nicht eingerichtet.</b> Sie braucht einen eigenen API-Schlüssel. Suche und Barcode gehen auch ohne. <button class="link" data-set>Jetzt einrichten</button></div>`; $('[data-set]', w).onclick = () => aiSheet(); if (img) thumb(img); return; }
  w.innerHTML = `${img ? `<img class="shot" src="${img}" alt="Dein Foto">` : ''}${field(img ? 'Hinweis (optional)' : 'Was hast du gegessen?', `<textarea name="ai" rows="2" maxlength="600" placeholder="${img ? 'z. B. mit Öl gebraten, Teller 26 cm' : 'z. B. 250 g Nudeln mit Tomatensoße und ein Glas Milch'}"></textarea>`, img ? '' : 'Mit dem Mikrofon auf der Tastatur kannst du diktieren.')}<div id="ai-q"></div><button class="btn pri" data-go>Erkennen</button><div id="ai-s"></div>`;
  const go = $('[data-go]', w), s = $('#ai-s'); if (!img) $('[name=ai]', w).focus();
  let mine = []; // Einträge dieses Fotos; bei erneutem Erkennen ersetzt, von Hand Ergänztes bleibt
  go.onclick = async () => {
    const text = val('ai'); if (!img && !text) return toast('Bitte beschreiben, was du gegessen hast');
    const model = aiModel(), c = ctl = new AbortController(), t = setTimeout(() => c.abort('zeit'), 90000);
    go.disabled = true; s.innerHTML = '<div class="busy">Schaut sich dein Essen an …</div>';
    try {
      const r = await recognize({ key, model, image: img, text, signal: c.signal }); await addCost(r.cost);
      if (c.signal.aborted) return;
      if (!r.isFood) { s.innerHTML = '<p class="note">Darauf ist kein Essen zu erkennen. Versuch ein anderes Foto oder nutze die Suche.</p>'; return; }
      draft.items = draft.items.filter((i) => !mine.includes(i)); const list = foodList();
      mine = r.items.map((i) => { const f = matchAi(list, i.search, i.est); return { name: i.name, g: i.g, min: i.min, max: i.max, n: f ? { ...i.est, ...f.n } : i.est, fid: f?.id, src: f ? `Werte: ${f.name}` : 'Werte von der KI geschätzt' }; });
      draft.items.push(...mine); if (!val('title')) dlg.querySelector('[name=title]').value = r.title; if (img && !draft.recipe) await thumb(img); drawItems();
      s.innerHTML = '<p class="note"><b>Bitte Mengen prüfen.</b> Aus einem Foto lassen sie sich nur schätzen.</p>'; $('#ai-q').innerHTML = r.questions.length ? `<p class="note">Für ein genaueres Ergebnis oben ergänzen und nochmal erkennen:<br>${r.questions.map(esc).join('<br>')}</p>` : ''; go.textContent = 'Nochmal erkennen';
    } catch (e) { if (e.cost) await addCost(e.cost).catch(() => {}); if (c.signal.aborted && c.signal.reason !== 'zeit') return; s.innerHTML = `<p class="note bad"><b>${esc(c.signal.aborted ? 'Das dauert zu lange – bitte nochmal versuchen.' : e.message)}</b></p>`; }
    finally { clearTimeout(t); go.disabled = false; }
  };
}
async function thumb(img) { const d = draft; d.img = await shrink(dataBlob(img), 180, 0.7); }
function dataBlob(u) { const s = atob(u.split(',')[1]); return new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))], { type: 'image/jpeg' }); }
async function addCost(c) { const m = today().slice(0, 7), k = kv('cost', {}); await setKv('cost', { ...k, [m]: (k[m] || 0) + (c || 0) }); }

// Barcode
function wayCode() {
  ctl?.abort(); const c = ctl = new AbortController(), w = $('#way');
  w.innerHTML = `<div class="cam"><video playsinline muted></video></div><p class="muted small" id="cam-s">Halte den Strichcode in den Rahmen.</p><div class="row nowrap"><input name="ean" inputmode="numeric" placeholder="oder Nummer eintippen" aria-label="Barcode-Nummer" class="grow"><button class="btn" data-ean>Suchen</button></div>`;
  const offer = (f) => { // bei einem Treffer erst nachfragen
    const a = allergyCheck(f, prefs()); if (!a.hit.length) { w.innerHTML = ''; return addItem(f); }
    w.innerHTML = `<div class="note bad" role="alert"><b>⚠️ ${esc(f.name)} enthält ${esc(a.hit.join(', '))}.</b><p>Das hast du bei deinen Allergien und Vorlieben eingetragen.</p><div class="row" style="margin-top:8px"><button class="btn" data-no>Nicht eintragen</button><button class="btn" data-yes>Trotzdem eintragen</button></div></div>`;
    $('[data-no]', w).onclick = () => { w.innerHTML = ''; }; $('[data-yes]', w).onclick = () => { w.innerHTML = ''; addItem(f); };
  };
  const find = async (code) => {
    if (!checkEan(code)) return toast('Diese Nummer ist kein gültiger Barcode');
    c.abort(); const own = all('foods').find((f) => f.code === code); const old = own && !own.al && own.src === 'Open Food Facts'; if (own && !old) return offer(own); // ältere Produkte: Allergene einmal nachholen
    w.innerHTML = '<div class="busy">Sucht das Produkt …</div>';
    try {
      const f = await lookup(code); if (!w.isConnected) return;
      if (!f) return own ? offer(own) : wayOwn({ name: '', code });
      const r = own ? { ...own, al: f.al, tr: f.tr, alk: f.alk, ing: f.ing } : f; await put('foods', r); offer(r);
    } catch (e) { if (own && w.isConnected) { offer(own); if (prefs().allergy.length) toast('Allergene konnten nicht geprüft werden. Schau auf die Packung.'); return; } w.innerHTML = `<p class="note bad"><b>${esc(e.message)}</b></p>`; }
  };
  $('[data-ean]', w).onclick = () => find(val('ean'));
  if (!navigator.mediaDevices) { $('.cam', w).remove(); $('#cam-s').textContent = 'Hier ist keine Kamera verfügbar.'; return; }
  scanCamera($('video', w), c.signal).then((x) => x && find(x)).catch(() => { if (c.signal.aborted) return; $('.cam', w)?.remove(); const s = $('#cam-s'); if (s) s.textContent = 'Kein Zugriff auf die Kamera. In den Einstellungen des Geräts erlauben oder die Nummer eintippen.'; });
}

// ================= Rezeptideen =================
// Feste Sammlung ist kostenlos und offline. Die KI wird nur über den eigenen Knopf gefragt.
const idea = { kind: null, max: 0, have: '' };
const prefs = () => ({ diet: 'alles', allergy: [], dislike: '', ...kv('food', {}) });
function trainNear(kind, d = st.date, time = defTime(kind)) { // liegt die Mahlzeit kurz vor oder nach einem Training?
  const h = hOf(time), l = onDay('workouts', d).filter((w) => w.time && !C.isBoat(w) && C.minutes(w) >= 40).map((w) => [w, hOf(w.time), hOf(w.time) + C.minutes(w) / 60]);
  const a = l.find(([, , b]) => h >= b - 0.25 && h - b <= 2), v = l.find(([, s]) => s > h && s - h <= 3); return a ? ['after', a[0]] : v ? ['before', v[0]] : [null, null];
}
function ideaCtx() {
  const n = need(st.date), e = eaten(st.date), done = [...new Set(onDay('meals', st.date).map(kindOf))], [when, w] = trainNear(idea.kind);
  return { target: mealTarget(n, e, idea.kind, done), when, w, web: webQuery({ need: n, eaten: e, kind: idea.kind, when, have: idea.have, diet: prefs().diet }) };
}
const prefsHtml = (f) => `<details${kv('food') ? '' : ' open'}><summary>Allergien und Vorlieben${f.allergy.length ? `: ohne ${f.allergy.map((a) => ALLERGENS[a]).join(', ')}` : ''}</summary>${field('Ernährung', sel('idiet', f.diet, Object.entries(DIETS)))}<fieldset class="tags"><legend>Ich vertrage nicht</legend>${Object.entries(ALLERGENS).map(([k, t]) => `<label class="chk"><input type="checkbox" data-al="${k}"${f.allergy.includes(k) ? ' checked' : ''}> ${t}</label>`).join('')}</fieldset>${field('Mag ich nicht / weitere Allergien', inp('idis', f.dislike, 'maxlength="200" placeholder="z. B. Spinat, Pilze"'))}</details>`;
const readPrefs = () => ({ diet: val('idiet'), allergy: [...dlg.querySelectorAll('[data-al]:checked')].map((x) => x.dataset.al), dislike: val('idis') });
function ideaSheet(kind) {
  idea.kind = kind ?? idea.kind ?? kindAt(defTime()); const f = prefs();
  sheet('Was kann ich essen?', `<div class="g2">${field('Für', sel('ikind', idea.kind, KINDS.map((n, i) => [i, n])))}${field('Zeit', sel('imax', idea.max, [[0, 'egal'], [10, 'bis 10 min'], [20, 'bis 20 min'], [30, 'bis 30 min']]))}</div>
    ${field('Was hast du da? (optional)', inp('ihave', idea.have, 'maxlength="200" placeholder="z. B. Reis, Eier, Paprika"'))}
    ${prefsHtml(f)}
    <div id="ideas"></div><div class="note"><b>Rezepte im Internet</b> <span class="muted small">kostenlos</span><p id="web-why"></p>${field('Suchwort', inp('webq', '', 'maxlength="80"'))}<div class="row" style="margin-top:8px">${Object.entries(WEB).map(([k, [t]]) => `<a class="btn" data-web="${k}" target="_blank" rel="noopener noreferrer">${t}</a>`).join('')}</div><p class="small">Die Website kennt deine Allergien nicht. Bitte die Zutaten selbst prüfen.</p></div><div class="note"><b>Neue Ideen mit KI</b><p>Drei neue Rezepte, passend zu deinen Angaben. Das kostet etwas über deinen eigenen Schlüssel, meist rund 1 Cent, beim Modell „Genau“ mehrere Cent.</p><button class="btn" data-ki style="margin-top:8px">${aiKey() ? 'KI fragen (kostet etwas)' : 'KI einrichten'}</button><div id="ki-s"></div></div>`, '', () => {
    const upd = async () => {
      idea.kind = +val('ikind'); idea.max = +val('imax'); idea.have = val('ihave');
      const n = readPrefs(); if (JSON.stringify(n) !== JSON.stringify(prefs())) { ctl?.abort(); $('#ki-s').innerHTML = ''; await setKv('food', n); }
      drawIdeas();
    };
    dlg.querySelector('[name=webq]').oninput = (e) => { e.target.dataset.own = 1; webLinks(); };
    dlg.querySelectorAll('.sb select, .sb input:not([name=webq])').forEach((x) => { x.addEventListener(x.type === 'text' ? 'input' : 'change', () => upd().catch(fail)); });
    drawIdeas(); if (!kv('food')) setKv('food', f).catch(fail); // Allergien nur beim ersten Mal aufgeklappt
    on('[data-ki]', () => (aiKey() ? askIdeas() : aiSheet()));
  }, () => ctl?.abort());
}
const ideaCard = (r, k, sum, note = '') => `<button class="wk" data-r="${k}"><b>${esc(r.name)}</b><br><span class="muted small">${r.min} min · ${hideK() ? '' : `ca. ${de(r10(sum.kcal))} kcal · `}${de(r5(sum.c))} g KH · ${de(r5(sum.p))} g Protein${note}</span></button>`;
function drawIdeas() {
  const el = $('#ideas'); if (!el) return; const c = ideaCtx(), l = suggest({ kind: idea.kind, target: c.target, when: c.when, maxMin: idea.max, have: idea.have, prefs: prefs(), go: goOf(st.date, idea.kind) }).slice(0, 6);
  el.innerHTML = `<h3 style="margin:14px 0 4px">Passt gerade gut <span class="muted small">kostenlos</span></h3><p class="muted small">Ziel für diese Mahlzeit: etwa ${de(r5(c.target.c))} g Kohlenhydrate und ${de(r5(c.target.p))} g Protein.${c.when ? ` ${c.when === 'before' ? 'Vor' : 'Nach'} „${esc(c.w.title)}“ um ${c.w.time}: ${c.when === 'before' ? 'leicht und fettarm' : 'Kohlenhydrate und Protein zum Erholen'}.` : ''}</p>${l.length ? `<div class="list">${l.map((x, i) => ideaCard(x.r, i, x.sum, (x.hits ? ' · hast du teilweise da' : '') + goTag(st.date, x.r))).join('')}</div>` : '<p class="note">Dafür ist kein festes Rezept dabei. Ändere die Zeit oder die Angaben.</p>'}`;
  const q = dlg.querySelector('[name=webq]'); if (!q.dataset.own) q.value = c.web.q;
  $('#web-why').textContent = c.web.less ? `Dir ${c.web.less === 'p' ? 'hilft jetzt vor allem Protein' : 'helfen jetzt vor allem Kohlenhydrate'}. Das Suchwort ist schon ausgefüllt, du kannst es ändern.` : 'Das Suchwort ist schon ausgefüllt, du kannst es ändern.'; webLinks();
  el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { const x = l[+b.dataset.r]; ideaDetail({ ...x.r, items: scaled(x.r, x.scale) }); }; });
}
function webLinks() { const q = val('webq') || 'gesund'; dlg.querySelectorAll('[data-web]').forEach((a) => { a.href = WEB[a.dataset.web][1](q); }); }
async function askIdeas() {
  const s = $('#ki-s'), b = $('[data-ki]'), c = ctl = new AbortController(), t = setTimeout(() => c.abort('zeit'), 90000), x = ideaCtx(), f = prefs(); b.disabled = true; s.innerHTML = '<div class="busy">Denkt sich Rezepte aus …</div>';
  const text = [`Mahlzeit: ${KINDS[idea.kind]}`, `Ziel: etwa ${r10(x.target.kcal)} kcal, ${r5(x.target.c)} g Kohlenhydrate, ${r5(x.target.p)} g Protein`, x.when && `Zeitpunkt: ${x.when === 'before' ? 'vor' : 'nach'} dem Training`, idea.max && `Höchstens ${idea.max} Minuten`, `Ernährung: ${DIETS[f.diet]}`, f.allergy.length && `Allergien, strikt meiden: ${f.allergy.map((a) => ALLERGENS[a]).join(', ')}`, f.dislike && `Nicht verwenden: ${f.dislike}`, idea.have && `Vorhanden, gern nutzen: ${idea.have}`].filter(Boolean).join('\n');
  try {
    const r = await ideas({ key: aiKey(), model: aiModel(), text, signal: c.signal }); await addCost(r.cost); if (c.signal.aborted) return;
    const list = foodList(), l = r.list.map((q) => ({ ...q, ai: true, items: q.items.map((i) => { const m = matchAi(list, i.search, i.est); return { name: i.name, g: i.g, n: m ? { ...i.est, ...m.n } : i.est, fid: m?.id, src: m ? `Werte: ${m.name}` : 'Werte von der KI geschätzt' }; }) }));
    s.innerHTML = `<div class="list" style="margin-top:8px">${l.map((q, i) => ideaCard(q, i, C.total(q.items))).join('')}</div>${f.allergy.length || f.dislike ? '<p class="small"><b>Allergie?</b> Die KI kann sich irren. Bitte jede Zutat selbst prüfen.</p>' : ''}`; b.textContent = 'Nochmal fragen (kostet wieder)';
    s.querySelectorAll('[data-r]').forEach((e) => { e.onclick = () => ideaDetail(l[+e.dataset.r]); });
  } catch (e) { if (e.cost) await addCost(e.cost).catch(() => {}); if (c.signal.aborted && c.signal.reason !== 'zeit') return; s.innerHTML = `<p class="note bad"><b>${esc(c.signal.aborted ? 'Das dauert zu lange – bitte nochmal versuchen.' : e.message)}</b></p>`; } finally { clearTimeout(t); b.disabled = false; }
}
function ideaDetail(r) {
  const t = C.total(r.items), kind = idea.kind, al = r.ai ? [] : r.allergens;
  sheet(r.name, `<p class="muted">${r.min} min · 1 Portion · ${sumText(t)}</p><h3 style="margin:14px 0 4px">Zutaten</h3><table><tbody>${r.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="right">${de(i.g)} g</td></tr>`).join('')}</tbody></table>
    <h3 style="margin:14px 0 4px">So geht’s</h3><ol>${r.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol><p class="muted small">${al.length ? `Enthält: ${al.map((a) => ALLERGENS[a]).join(', ')}. ` : ''}Bei Allergien immer die Packungen prüfen. Mengen kannst du nach dem Eintragen ändern.</p>`,
  '<button class="btn pri" data-eat>Eintragen</button><button class="btn" data-keep>Rezept speichern</button><button class="btn" data-back>Zurück</button>', () => {
    on('[data-eat]', () => { draft = { date: st.date, time: defTime(kind), kind, title: r.name, items: structuredClone(r.items), q: '' }; mealSheet(); });
    on('[data-keep]', async (_, b) => { b.disabled = true; await put('recipes', { name: r.name, portions: 1, cooked: null, items: r.items, steps: r.steps, min: r.min, allergens: allergensOf(r.items) }); toast('Unter „Küche“ → „Meine Rezepte“ gespeichert'); });
    on('[data-back]', () => ideaSheet(kind));
  });
}

// Mahlzeit in einen anderen Bereich verschieben: am Griff ziehen (Finger oder Maus) oder Griff antippen und auswählen
async function moveMeal(id, kind) { const m = S.meals.get(id); if (!m || kindOf(m) === kind) return render(); await put('meals', { ...m, kind }); render(); toast(`Jetzt bei ${KINDS[kind]}`); }
function moveSheet(id) {
  const m = S.meals.get(id); if (!m) return;
  sheet('Verschieben nach', `<div class="list">${KINDS.map((n, i) => `<button class="wk" data-k="${i}"${i === kindOf(m) ? ' disabled' : ''}><b>${n}</b>${i === kindOf(m) ? ' <span class="muted">ist schon hier</span>' : ''}</button>`).join('')}</div>`, '', () => on('[data-k]', async (_, b) => { close(); await moveMeal(id, +b.dataset.k); }));
}
let drag = null, dragged = 0;
function dragTo() {
  const g = drag; g.row.style.transform = `translateY(${g.y - g.y0 + scrollY - g.s0}px)`;
  const t = document.elementFromPoint(g.x, g.y)?.closest(g.cell ? '[data-cell],[data-day]' : '[data-kind]') || null;
  if (t !== g.over) { g.over?.classList.remove('over'); t?.classList.add('over'); g.over = t; }
}
function dragEnd(ok) {
  const g = drag; drag = null; if (!g) return; cancelAnimationFrame(g.raf); if (!g.moved) return;
  dragged = Date.now(); const t = g.over; g.over?.classList.remove('over'); g.row.classList.remove('moving'); g.row.style.transform = '';
  if (ok && t) (g.cell ? dropDish(g.cell, t) : moveMeal(g.id, +t.dataset.kind)).catch(fail);
}
main.addEventListener('pointerdown', (e) => { const b = e.target.closest('.grip'); if (!b || e.button || drag) return; drag = { id: b.dataset.id, cell: b.dataset.from, row: b.closest('.drag'), pid: e.pointerId, x: e.clientX, y: e.clientY, y0: e.clientY, s0: scrollY }; b.setPointerCapture(e.pointerId); });
main.addEventListener('pointermove', (e) => {
  const g = drag; if (!g || e.pointerId !== g.pid) return; g.x = e.clientX; g.y = e.clientY;
  if (!g.moved) { if (Math.abs(g.y - g.y0) < 6) return; g.moved = true; g.row.classList.add('moving'); const roll = () => { if (drag !== g) return; const v = g.y < 90 ? -9 : g.y > innerHeight - 130 ? 9 : 0; if (v) { scrollBy(0, v); dragTo(); } g.raf = requestAnimationFrame(roll); }; roll(); }
  dragTo();
});
main.addEventListener('pointerup', (e) => { if (e.pointerId === drag?.pid) dragEnd(true); });
main.addEventListener('pointercancel', (e) => { if (e.pointerId === drag?.pid) dragEnd(false); });

// ================= Training =================
const plan = () => kv('plan'), planAge = () => person(today()).age;
const evs = () => all('events').sort((a, b) => a.date.localeCompare(b.date)), evOn = (d) => evs().filter((e) => P.covers(e, d));
const evIcon = (e) => P.EVENTS[P.typeOf(e)][1], evName = (e) => e.name || P.EVENTS[P.typeOf(e)][0];
const planWeeks = () => (plan() ? P.weeksOf(plan(), evs(), planAge()) : []);
const weekKind = (w) => (w.ease !== 100 ? `${w.ease < 100 ? 'leichter' : 'schwerer'} gestellt (${w.ease} %) · ` : '') + (w.camp ? 'Trainingslager' : w.light ? 'leichte Woche' : w.phase === 'peak' ? 'kürzer und schnell' : w.phase === 'taper' ? 'ausruhen und schärfen' : 'Belastungswoche');
// Plan neu rechnen: ersetzt nur künftige, unveränderte Plan-Einheiten. Erledigtes und von Hand Geändertes bleibt.
function planned(p) { // nur rechnen, nichts speichern
  const t = today(), from = p.start > t ? p.start : t, ws = all('workouts'); p = { ...p, adjust: P.adherence(p, ws, t) ?? (p.adjust && ws.some((w) => w.done && w.date >= C.addDays(t, -14)) ? null : p.adjust) };
  const keep = ws.filter((w) => !(w.auto && !w.done && w.date >= from)), r = P.build(p, { events: evs(), workouts: keep, age: planAge(), sport: p.sport, from });
  return { r, p, keep, ws, from, workouts: r.workouts };
}
async function replan(p0 = plan()) {
  if (!p0) return null; const { r, p, keep, ws, from } = planned(p0);
  need1(r.weeks.length, 'Der Hauptwettkampf muss 4 bis 60 Wochen nach dem Start liegen');
  // Feste Kennungen und nur echte Änderungen: So bleibt beim Abgleich erhalten, was am anderen Gerät schon erledigt ist
  const used = new Set(keep.map((w) => w.id)), nw = r.workouts.map((w) => (used.has(w.id) ? { ...w, id: uid() } : w)), np = r.mesos.map((m) => ({ ...m, plan: true, id: `p:${m.from}` })), ids = new Set([...nw, ...np].map((x) => x.id));
  for (const w of ws) if (w.auto && !w.done && w.date >= from && !ids.has(w.id)) await del('workouts', w.id);
  for (const x of all('phases')) if ((x.plan || (x.from <= p.target && x.to >= p.start)) && !ids.has(x.id)) await del('phases', x.id);
  await putMany('workouts', nw); await putMany('phases', np); await setKv('plan', p); return r;
}
const replanNote = async () => { if (!plan() || plan().target < today()) return ''; await replan(); return ' · Plan angepasst'; };
function vPlan() {
  const p = plan(), t = today();
  if (!p) return `<section class="card"><h2>Dein Trainingsplan</h2><p>Die App plant rückwärts vom Hauptwettkampf: Blöcke von 3 bis 4 Wochen, jede Woche mit konkreten Einheiten. Trainingslager, Trainingswettkämpfe und Ferien werden eingebaut.</p><button class="btn pri" data-a="planedit" style="margin-top:12px">Plan erstellen</button> <button class="btn" data-a="year" style="margin-top:12px">Jahresplan aus Excel laden</button></section>`;
  const ws = planWeeks(), mesos = P.mesosOf(ws), all_ = all('workouts'), stat = ws.map((w) => C.weekStats(all_, w.mon)), cur = ws.find((w) => w.mon === C.monday(t)), main = S.events.get(p.eventId);
  return `<section class="card"><div class="row"><h2 class="grow" style="min-width:220px">${main ? `Bis ${esc(main.name)}, ${dShort(p.target)}` : `Plan bis ${dShort(p.target)}`}</h2>${p.target >= t ? '<button class="btn sm" data-a="ease">Leichter / schwerer</button>' : ''}<button class="btn sm" data-a="planedit">Plan ändern</button></div>
    <p class="muted">${cur ? `Woche ${cur.no} von ${cur.of} · Block ${cur.meso}: ${C.PHASES[cur.phase][0]} · ${weekKind(cur)}` : p.start > t ? `Beginnt am ${dShort(p.start)}` : 'Der Plan ist abgelaufen.'}</p>
    <div class="season">${mesos.map((m) => `<button data-a="pick" data-d="${m.from > t ? m.from : m.to < t ? m.from : t}" class="${m.from <= t && m.to >= t ? 'cur' : ''}" style="flex:${C.daysBetween(m.from, m.to) + 1};--c:var(${C.PHASES[m.phase][1]})" title="${C.PHASES[m.phase][0]} ${dShort(m.from)}–${dShort(m.to)}">${C.PHASES[m.phase][0]}</button>`).join('')}</div>
    ${p.adjust ? '<p class="note">Zuletzt war weniger Training möglich als geplant. Der Plan startet deshalb etwas niedriger.</p>' : ''}
    ${chart({ title: 'Trainingsstunden je Woche', dates: ws.map((w) => w.mon), unit: 'h', dec: 1, series: [{ name: 'Geplant', color: '--s1', type: 'bar', v: stat.map((x) => x.planMin / 60) }, { name: 'Erledigt', color: '--s2', type: 'line', join: true, v: stat.map((x, i) => (ws[i].mon <= t && x.doneMin ? x.doneMin / 60 : null)) }] })}
    <div class="row"><button class="btn" data-a="ev" data-t="camp">＋ Trainingslager</button><button class="btn" data-a="ev" data-t="race">＋ Wettkampf</button><button class="btn" data-a="ev" data-t="off">＋ Frei / Ferien</button><button class="btn" data-a="ev" data-t="sick">Ich bin krank</button></div></section>
  ${mesos.map((m, k) => `<section class="card"><h2>Block ${k + 1}: ${C.PHASES[m.phase][0]}</h2><p class="muted" style="margin:-6px 0 6px">${P.FOCUS[m.phase]}</p><div class="list">${ws.filter((w) => w.meso === k + 1).map((w) => `<button class="wk" data-a="pick" data-d="${w.mon}"${w === cur ? ' aria-current="true"' : ''}><b>Woche ${w.no}</b> <span class="muted">ab ${dShort(w.mon)}</span>${w === cur ? ' <b>· jetzt</b>' : ''}<br><span class="muted small">${weekKind(w)} · ${dur(stat[w.no - 1].planMin)}${w.events.length ? ` · ${w.events.map((e) => `${evIcon(e)} ${esc(evName(e))}`).join(', ')}` : ''}</span></button>`).join('')}</div></section>`).join('')}
  <p class="muted small" style="margin:12px 4px">Der Plan ist ein Vorschlag. Sprich ihn mit deinem Trainer ab. Bei Schmerzen, Fieber oder starker Müdigkeit geht Pause vor.</p>`;
}
// ---- Wetter in der Woche: Heimatrevier, bei Trainingslager und Wettkampf der Ort des Termins ----
const OUT = ['sail', 'run', 'bike', 'row', 'ball', 'hiit', 'other'];
const awayOn = (d) => evOn(d).find((e) => ['camp', 'race'].includes(P.typeOf(e))), placeOn = (d) => (awayOn(d) ? awayOn(d).place : kv('wxHome'));
const wxOn = (d) => { const p = placeOn(d), f = p && kv('wx', {})[X.keyOf(p)]; return f && Date.now() - f.at < 48 * 36e5 && f.days[d] ? { p, at: f.at, rows: f.days[d] } : null; };
const windTxt = (s) => (s.wmax == null ? '' : `${s.wmin === s.wmax ? s.wmax : `${s.wmin}–${s.wmax}`} kn ${s.dir}${s.gust > s.wmax ? `, Böen ${s.gust}` : ''}`);
function wxDay(d) {
  const t = today(); if (d < t || d > C.addDays(t, 15) || (!kv('wxHome') && !awayOn(d)?.place && st.view !== 'wettkampf')) return ''; const a = awayOn(d); if (a && !a.place) return `<button class="link small" data-a="ev" data-id="${esc(a.id)}">Ort für Wetter eintragen</button>`;
  const w = wxOn(d), s = w && X.sum(w.rows); if (!s) return ''; const y = X.sky(s.code);
  return `<button class="wx" data-a="wx" data-d="${d}" aria-label="Wetter am ${dLong(d)}: ${y[2]}, ${s.tmax} Grad, Wind ${windTxt(s)}"><span aria-hidden="true">${y[1]}</span> ${s.tmax}° · ${windTxt(s)}${d > C.addDays(t, 6) ? ' <span class="muted">(unsicher)</span>' : ''}</button>`;
}
const wxHint = (x) => { if (x.done || !(x.min > 0) || !x.time || !OUT.includes(x.sport) || x.date < today()) return ''; const w = wxOn(x.date), h = w ? X.hints(X.sum(w.rows, hOf(x.time), hOf(x.time) + x.min / 60), x.sport) : []; return h.length ? `<br><span class="small">⚠️ ${h.join(', ')}</span>` : ''; };
let wxBusy = false;
async function wxAuto() { // Vorhersage auffrischen, wenn sie älter als drei Stunden ist
  const home = kv('wxHome'); if (wxBusy || !navigator.onLine) return; wxBusy = true; const old = kv('wx', {}), out = {}; let neu = false;
  try {
    const days = Array.from({ length: 16 }, (_, i) => C.addDays(today(), i)), ps = new Map([home, ...days.map(placeOn)].filter(Boolean).map((p) => [X.keyOf(p), p]));
    for (const [k, p] of ps) { if (old[k]) out[k] = old[k]; if (!old[k] || Date.now() - old[k].at > 3 * 36e5) try { out[k] = await X.forecast(p); neu = true; } catch (e) { console.warn(e); } }
    if (neu) { await setKv('wx', out); if (['training', 'wettkampf'].includes(st.view)) syncShow(); }
  } finally { wxBusy = false; }
}
// Ort suchen und antippen; get() liefert den gewählten Ort
const placeHtml = (label, hint) => `<div class="field"><span>${label}</span><div class="row nowrap"><input name="place" class="grow" autocomplete="off" aria-label="${label}" placeholder="z. B. Kiel"><button class="btn" data-find>Suchen</button></div><div id="plist"></div>${hint ? `<span class="muted small">${hint}</span>` : ''}</div>`;
function wirePlace(cur) {
  let p = cur || null; const el = $('#plist'), show = () => { el.innerHTML = p ? `<p class="small" style="margin-top:6px">📍 <b>${esc(p.name)}</b> <span class="muted">${esc(p.region)}</span> <button class="link" data-noplace>Entfernen</button></p>` : ''; }; show();
  on('[data-find]', async (_, b) => { const q = val('place'); need1(q.length > 1, 'Bitte einen Ort eingeben'); b.disabled = true; try { const l = await X.findPlace(q); el.innerHTML = l.length ? `<div class="list">${l.map((x, i) => `<button class="wk" data-pl="${i}"><b>${esc(x.name)}</b> <span class="muted small">${esc(x.region)}</span></button>`).join('')}</div>` : '<p class="small">Kein Ort gefunden. Versuche den nächsten größeren Ort am Wasser.</p>'; el.l = l; } finally { b.disabled = false; } });
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-pl]'); if (b) { p = el.l[+b.dataset.pl]; dlg.querySelector('[name=place]').value = ''; show(); } if (e.target.closest('[data-noplace]')) { p = null; show(); } });
  dlg.querySelector('[name=place]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('[data-find]').click(); } });
  return () => { need1(!val('place'), 'Bitte auf „Suchen“ tippen und den Ort auswählen'); return p; };
}
function wxSetup() {
  sheet('Wetter im Wochenplan', `<p>Wo trainierst du meistens? Für Trainingslager und Wettkämpfe trägst du den Ort beim Termin ein.</p>${placeHtml('Dein Trainingsort')}<p class="muted small">Die Vorhersage kommt von Open-Meteo. Dorthin gehen nur der Ort und wie bei jeder Internetseite deine Internet-Adresse, sonst nichts.</p>`, '<button class="btn pri" data-save>Speichern</button>', () => { const get = wirePlace(kv('wxHome')); on('[data-save]', async () => { await setKv('wxHome', get()); close(); render(); await wxAuto(); if (kv('wxHome') && !kv('wx', {})[X.keyOf(kv('wxHome'))]) toast('Das Wetter ist gerade nicht abrufbar'); }); });
}
function wxSheet(b) {
  const d = b.dataset.d, w = wxOn(d); if (!w) return; const away = awayOn(d);
  sheet(`Wetter, ${dShort(d)}`, `<p>📍 <b>${esc(w.p.name)}</b> <span class="muted">${esc(w.p.region)}</span></p>${d > C.addDays(today(), 6) ? '<p class="note">So weit voraus ist die Vorhersage unsicher. Schau kurz vorher noch mal.</p>' : ''}<div class="scroll"><table><thead><tr><th>Uhr</th><th>Wetter</th><th>°C</th><th>Regen</th><th>Wind</th><th>Böen</th></tr></thead><tbody>${w.rows.filter(([h]) => h >= 7 && h <= 21).map(([h, t, c, r, v, g, dir]) => `<tr><td>${h}</td><td><span aria-hidden="true">${X.sky(c)[1]}</span> <span class="small">${X.sky(c)[2]}</span></td><td>${t}</td><td>${r == null ? '–' : `${r} %`}</td><td>${v == null ? '–' : `${v} kn ${X.compass(dir || 0)}`}</td><td>${g ?? '–'}</td></tr>`).join('')}</tbody></table></div><p class="muted small">Stand ${new Date(w.at).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })} Uhr. Wetterdaten: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0). Am Wasser kann es anders sein. Vor dem Auslaufen den aktuellen Seewetterbericht und Warnungen prüfen, entscheiden sollte dein Trainer.</p>`, `<button class="btn" data-pl2>Ort ändern</button>`, () => on('[data-pl2]', () => (away ? openEv(away) : wxSetup())));
}
function vTraining() {
  const all_ = all('workouts'), mon = st.week, w = C.weekStats(all_, mon), ramp = C.rampWarning(all_, mon), t = today(), week = Array.from({ length: 7 }, (_, i) => C.addDays(mon, i));
  const pw = planWeeks().find((x) => x.mon === mon), ph = all('phases').find((p) => p.from <= week[6] && p.to >= mon), ev = evs().filter((e) => P.endOf(e) >= t);
  const evBtn = (e) => `<button class="wk" data-a="ev" data-id="${esc(e.id)}"><b>${evIcon(e)} ${esc(evName(e))}</b></button>`;
  const packs = packDays(evs()), packOn = (d) => packs.filter((x) => x.date === d), packBtn = ({ e }) => `<button class="wk" data-a="pack" data-id="${esc(e.id)}"><b>🧳 Packen: ${esc(evName(e))}</b><br><span class="muted small">${packN(e)}</span></button>`;
  const evRow = (e) => { const n = C.daysBetween(t, e.date); return `<button class="wk" data-a="ev" data-id="${esc(e.id)}"><b>${evIcon(e)} ${esc(evName(e))}</b> <span class="muted">${dShort(e.date)}${e.days > 1 ? `, ${e.days} Tage` : ''}${P.typeOf(e) === 'race' ? ` · Priorität ${e.prio}` : ''} · ${n > 0 ? `in ${n} ${n === 1 ? 'Tag' : 'Tagen'}` : 'läuft'}</span></button>`; };
  let cal;
  if (st.cal === 'plan') cal = vPlan();
  else if (st.cal === 'week') cal = `<div class="week">${week.map((d) => `<section class="day${d === t ? ' today' : ''}"><div><b>${dShort(d)}</b><button class="btn sq" data-a="newwk" data-d="${d}" aria-label="Einheit am ${dShort(d)} hinzufügen">＋</button></div>${wxDay(d)}${evOn(d).map(evBtn).join('')}${packOn(d).map(packBtn).join('')}<div class="list">${onDay('workouts', d).map((x) => `<button class="wk" data-a="wk" data-id="${esc(x.id)}"><b>${C.SPORTS[x.sport][1]} ${esc(x.title)}</b><br><span class="muted small">${x.time ? x.time + ' · ' : ''}${wkMeta(x)}</span>${wxHint(x)}</button>`).join('')}</div></section>`).join('')}</div>`;
  else {
    const m0 = C.addDays(mon, 3).slice(0, 7), start = C.monday(m0 + '-01'), days = Array.from({ length: 42 }, (_, i) => C.addDays(start, i)).filter((d, i) => i < 35 || C.addDays(start, 35).slice(0, 7) === m0);
    cal = `<div class="month">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((x) => `<span class="muted small">${x}</span>`).join('')}${days.map((d) => { const l = onDay('workouts', d); return `<button data-a="pick" data-d="${d}" class="${d.slice(0, 7) === m0 ? '' : 'off'}${d === t ? ' today' : ''}" aria-label="${dLong(d)}, ${l.length} Einheiten${packOn(d).length ? ', Packliste' : ''}"><b>${+d.slice(8)}</b><span>${evOn(d).map(evIcon).join('')}${packOn(d).length ? '🧳' : ''}${l.map((x) => C.SPORTS[x.sport][1]).join('')}</span>${l.length ? `<span class="muted">${dur(l.reduce((s, x) => s + C.minutes(x), 0))}</span>` : ''}</button>`; }).join('')}</div>`;
  }
  const isPlan = st.cal === 'plan', title = isPlan ? 'Trainingsplan' : st.cal === 'week' ? `${dShort(mon)} – ${dShort(week[6])}` : C.fromIso(C.addDays(mon, 3)).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  return `<div class="head"><div><h1>${title}</h1>${isPlan ? '' : `<p class="muted">${ph && !pw ? `Phase: ${C.PHASES[ph.phase][0]} · ` : ''}${dur(w.doneMin)} von ${dur(w.planMin)} trainiert · Belastung ${de(w.doneLoad)}${w.planLoad ? ` von ${de(w.planLoad)} geplant` : ''}</p>`}</div>
    <div class="row"><div class="seg">${[['week', 'Woche'], ['month', 'Monat'], ['plan', 'Plan']].map(([k, n]) => `<button data-a="cal" data-v="${k}" aria-pressed="${st.cal === k}">${n}</button>`).join('')}</div>${isPlan ? '' : '<span class="row nowrap"><button class="btn sq" data-a="wknav" data-n="-1" aria-label="Zurück">‹</button><button class="btn" data-a="wknav" data-n="0">Heute</button><button class="btn sq" data-a="wknav" data-n="1" aria-label="Weiter">›</button></span>'}</div></div>
  ${!isPlan && ramp ? `<div class="note bad"><b>Großer Sprung:</b> Diese Woche ist ${Math.round((ramp.ratio - 1) * 100)} % belastender als der Schnitt der letzten Wochen. Langsamer steigern senkt das Risiko für Überlastung.</div>` : ''}
  ${!isPlan && vakMissing.length ? `<div class="note"><b>In der Vakaros Analyse</b> ${vakMissing.length === 1 ? 'gibt es eine Session' : `gibt es Sessions von ${vakMissing.length} Tagen`}, die hier noch fehlen. <button class="link" data-a="import">Übernehmen</button></div>` : ''}
  ${secrets().icu && icuPlan().changed ? '<div class="note"><b>Dein Plan hat sich geändert,</b> bei Intervals.icu steht noch der alte Stand. <button class="link" data-a="icusend">Neu senden</button></div>' : ''}
  ${st.cal === 'week' && pw ? `<div class="note"><b>Woche ${pw.no} von ${pw.of} · ${C.PHASES[pw.phase][0]} · ${weekKind(pw)}</b><br>${P.FOCUS[pw.phase]}${week[6] >= t && plan().target >= t ? `<br><button class="link" data-a="ease" data-d="${mon}">Leichter oder schwerer machen</button>` : ''}</div>` : ''}
  ${cal}
  ${isPlan ? '' : `<div class="row" style="margin:12px 0"><button class="btn pri" data-a="newwk" data-d="${week.includes(t) ? t : mon}">＋ Einheit</button><button class="btn" data-a="copyweek">Woche in die nächste kopieren</button><button class="btn" data-a="import">Training holen</button>${kv('wxHome') ? '' : '<button class="btn" data-a="wxset">Wetter anzeigen</button>'}</div>`}
  ${secrets().icu && all_.some((x) => !x.done && x.date >= t) ? '<div class="row" style="margin:12px 0"><button class="btn" data-a="icusend">Geplantes an Intervals.icu senden</button></div>' : ''}
  <section class="card" style="margin-top:12px"><div class="row"><h2 class="grow" style="min-width:90px">Termine</h2><button class="btn sm" data-a="ev">＋ Termin</button><button class="btn sm" data-a="year">Jahresplan laden</button>${isPlan ? '' : `<button class="btn sm" data-a="${plan() ? 'toplan' : 'planedit'}">${plan() ? 'Zum Plan' : 'Plan erstellen'}</button>`}</div>
    ${ev.length ? `<div class="list">${ev.slice(0, 8).map(evRow).join('')}</div>${ev.length > 8 ? `<details><summary>Alle ${ev.length} Termine</summary><div class="list">${ev.slice(8).map(evRow).join('')}</div></details>` : ''}` : '<p class="muted">Trag deinen Hauptwettkampf mit Priorität A ein oder lade euren Jahresplan. Dann kann die App einen Plan bis dahin erstellen.</p>'}</section>${gymCard()}`;
}
// Belastung des Plans leichter oder schwerer stellen: eine Woche oder alles ab dieser Woche, mit Vorschau. Lässt sich jederzeit zurückstellen.
function easeSheet(b) {
  const p = plan(), now = C.monday(today()), ws = planWeeks(), mon = b.dataset.d && b.dataset.d > now ? b.dataset.d : now, w = ws.find((x) => x.mon === mon) || ws.find((x) => x.mon > now); need1(p && w && p.target >= today(), 'Der Plan ist abgelaufen');
  const all_ = all('workouts').filter((x) => x.date >= today() && !x.done), sum = (l, ms) => l.filter((x) => ms.has(C.monday(x.date))).reduce((s, x) => s + (x.min || 0), 0), own = all_.filter((x) => !x.auto), later = ws.filter((x) => x.mon >= w.mon);
  const pct = () => +val('epct'), whole = () => val('escope') === 'all', next = () => P.setEase(p, w.mon, pct(), whole());
  sheet('Leichter oder schwerer', `${field('Was willst du ändern?', sel('escope', 'week', [['week', `Nur ${w.mon === now ? 'diese Woche' : `die Woche ab ${dShort(w.mon)}`}`], ['all', w.mon === now ? 'Der ganze Plan ab dieser Woche' : `Der ganze Plan ab ${dShort(w.mon)}`]]))}
    ${field('Belastung', `<input type="range" name="epct" min="${P.EASE.min}" max="${P.EASE.max}" step="${P.EASE.step}" value="${w.ease}">`)}<div class="row small muted"><span class="grow">leichter</span><button class="link" data-zero>Wie berechnet</button><span class="grow right">schwerer</span></div><div class="note" id="eprev" aria-live="polite"></div>
    <p class="muted small">Was du selbst eingetragen, geändert oder erledigt hast, bleibt. Auch Wettkämpfe und Stützpunkttraining ändern sich nicht. Bei Schmerzen, Krankheit oder starker Müdigkeit bitte nicht schwerer stellen, sondern mit deinem Trainer oder deinen Eltern reden.</p>`, '<button class="btn pri" data-save>Übernehmen</button>', () => {
    const el = dlg.querySelector('[name=epct]'), prev = () => {
      const weeks = whole() ? later : [w], k = weeks.length, ms = new Set(weeks.map((x) => x.mon)), a = sum(all_, ms), r = sum(planned(next()).workouts, ms) + sum(own, ms), n = pct(), was = weeks.every((x) => x.ease === n);
      const how = n === 100 ? 'Wie die App es berechnet hat.' : n > 100 ? (r <= a && !was ? (k === 1 && (w.light || ['peak', 'taper'].includes(w.phase)) ? 'Diese Woche ist zum Erholen da und bleibt deshalb leicht.' : 'Mehr geht hier gerade nicht: Deine eingetragene Zeit ist voll, oder die Belastung würde zu schnell steigen. Mehr Zeit gibst du unter „Plan ändern“ an.') : 'Längere Einheiten, aber nicht härter. Leichte Wochen und die Zeit vor dem Wettkampf bleiben zum Erholen.') : n <= 70 ? 'Viel kürzer, weniger Trainingstage, nichts Hartes.' : 'Kürzer und etwas lockerer.';
      el.setAttribute('aria-valuetext', `${n} Prozent`); $('#eprev').innerHTML = `<b>${n} %: ${k > 1 ? `im Schnitt ${dur(Math.round(r / k))} pro Woche` : `noch ${dur(r)} geplant`}</b>${r === a ? '' : `, jetzt ${dur(Math.round(a / k))}`}<br>${how}`; };
    el.oninput = prev; dlg.querySelector('[name=escope]').onchange = prev; prev();
    on('[data-zero]', () => { el.value = 100; prev(); });
    on('[data-save]', async () => { const n = pct(); await replan(next()); close(); render(); toast(n === 100 ? 'Der Plan ist wieder wie berechnet' : `Belastung auf ${n} % gestellt`); });
  });
}
function planSheet() {
  const p = plan(), races = evs().filter((e) => P.typeOf(e) === 'race' && ((e.id === p?.eventId && p.target >= today()) || (e.prio === 'A' && C.daysBetween(C.monday(today()), C.monday(e.date)) >= 21))); // der laufende Plan bleibt auch kurz vor dem Ziel änderbar
  if (!races.length) { toast('Zuerst den Hauptwettkampf eintragen, mindestens 4 Wochen entfernt'); return openEv(null, 'race'); }
  const week0 = C.monday(today()), hist = [1, 2, 3, 4].map((k) => C.weekStats(all('workouts'), C.addDays(week0, -7 * k)).doneMin).filter(Boolean), sport = p?.sport || prof().sport || 'sail';
  const n = { hours: hist.length ? Math.round(hist.reduce((s, x) => s + x, 0) / hist.length / 30) / 2 : 5, days: [{ min: 0 }, { min: 60 }, { min: 120, water: true }, { min: 45 }, { min: 0 }, { min: 150, water: true }, { min: 120, water: true }], ...p };
  sheet(p ? 'Plan ändern' : 'Plan erstellen', `${field('Hauptwettkampf', sel('pev', n.eventId, races.map((e) => [e.id, `${e.name}, ${dShort(e.date)}`])))}<div class="g2">${field('Hauptsportart', sel('psport', sport, Object.entries(C.SPORTS).filter(([k]) => !['gym', 'mob', 'boat'].includes(k)).map(([k, v]) => [k, v[0]])))}${field('Training zur Zeit (Stunden pro Woche)', numI('phours', n.hours), 'Ehrlich schätzen. Der Plan steigert von hier langsam.')}</div>
    <h3 style="margin-top:14px">Wann hast du Zeit?</h3><p class="muted small">Minuten pro Tag, 0 = frei. Mindestens ein freier Tag pro Woche muss sein.</p>
    <div class="avail">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d, i) => `<div><b>${d}</b>${numI(`pd${i}`, n.days[i].min || 0, `aria-label="${d}: Minuten"`)}<input type="time" name="pt${i}" value="${n.days[i].time || (i > 4 ? '10:00' : '16:30')}" aria-label="${d}: Beginn"><label class="chk" data-wasser><input type="checkbox" name="pw${i}"${n.days[i].water ? ' checked' : ''}> Boot</label></div>`).join('')}</div>
    <label class="chk" data-wasser><input type="checkbox" name="popen"${(p ? p.open : true) ? ' checked' : ''}> Inhalt vom Wassertraining kommt vom Trainer, die App schlägt dafür nichts vor</label>
    <div class="note">Trainingslager, Trainingswettkämpfe (Priorität B oder C) und Ferien trägst du als <b>Termin</b> ein. Der Plan passt sich dann an. Einheiten, die du selbst eingetragen, geändert oder erledigt hast, bleiben erhalten.</div>`, `<button class="btn pri" data-save>${p ? 'Neu berechnen' : 'Plan erstellen'}</button>${p ? '<button class="btn bad" data-del>Plan löschen</button>' : ''}`, () => {
    const boat = () => dlg.querySelectorAll('[data-wasser]').forEach((x) => { x.hidden = val('psport') !== 'sail'; }); boat(); dlg.querySelector('[name=psport]').onchange = boat;
    on('[data-save]', async () => {
      const e = S.events.get(val('pev')), days = Array.from({ length: 7 }, (_, i) => ({ min: nval(`pd${i}`) || 0, time: val(`pt${i}`), water: dlg.querySelector(`[name=pw${i}]`).checked })), hours = nval('phours');
      need1(days.every((d) => d.min >= 0 && d.min <= 300), 'Höchstens 300 Minuten pro Tag'); need1(days.filter((d) => d.min >= 20).length >= 2, 'Bitte mindestens zwei Tage mit Zeit angeben'); need1(days.some((d) => !d.min), 'Bitte mindestens einen Tag pro Woche frei lassen'); need1(hours > 0 && hours <= 30, 'Bitte die Stunden pro Woche angeben');
      const same = p && p.eventId === e.id && p.target >= today(), other = all('phases').some((x) => !x.plan && x.from <= e.date && x.to >= week0); if (other && !confirm('Deine eigenen Phasen in diesem Zeitraum werden durch den Plan ersetzt. Weiter?')) return;
      const r = await replan({ start: same ? p.start : week0, target: e.date, eventId: e.id, sport: val('psport'), open: dlg.querySelector('[name=popen]').checked, hours, days, skip: same ? p.skip || {} : {}, ...(same && p.ease ? { ease: p.ease } : {}) }); close(); st.cal = 'plan'; render(); toast(`${r.workouts.length} Einheiten geplant`);
    });
    on('[data-del]', async () => { if (!confirm('Plan und alle künftigen, noch unveränderten Plan-Einheiten löschen?')) return; for (const w of all('workouts')) if (w.auto && !w.done && w.date >= today()) await del('workouts', w.id); for (const x of all('phases')) if (x.plan) await del('phases', x.id); await setKv('plan', null); close(); render(); });
  });
}
// ---- Jahresplan aus Excel ----
function yearSheet(err = '') {
  sheet('Jahresplan laden', `<p>Wähle die Excel-Datei eurer Jahresplanung (.xlsx). Erkannt wird ein Kalender mit einer Zeile Tage pro Monat, farbigen Balken und einer Farblegende.</p>${err ? `<p class="note bad"><b>${esc(err)}</b></p>` : ''}<label class="btn pri" style="margin:12px 0">Datei wählen<input type="file" accept=".xlsx" data-year></label><p class="muted small">Die Datei wird nur auf diesem Gerät gelesen und nirgends hochgeladen. Du siehst zuerst, was erkannt wurde.</p>`, '', () => {
    dlg.querySelector('[data-year]').onchange = async (e) => { const f = e.target.files[0], g = sheetGen; if (!f) return; let r; try { r = await readYearPlan(await f.arrayBuffer()); } catch (x) { console.warn(x); if (g === sheetGen) yearSheet(x.message); return; } if (g === sheetGen) yearPick(r); };
  });
}
function yearPick(r) {
  const t = today(), id = (e) => `jp:${e.kind}:${e.date}`, l = r.events.filter((e) => P.endOf(e) >= t), old = r.events.length - l.length; if (!l.length) return yearSheet('In diesem Plan liegen alle Termine in der Vergangenheit');
  const mine = evs().filter((e) => !e.src), dup = (e) => mine.some((x) => P.typeOf(x) === e.kind && x.date <= P.endOf(e) && P.endOf(x) >= e.date), main = guessMain(l.filter((e) => e.kind === 'race' && C.daysBetween(C.monday(t), C.monday(e.date)) >= 21)), cur = S.events.get(plan()?.eventId);
  const races = l.filter((e) => e.kind === 'race'), big = l.filter((e) => ['camp', 'race'].includes(e.kind)), rest = Object.keys(P.EVENTS).filter((k) => !['camp', 'race', 'hol'].includes(k)).map((k) => [k, l.filter((e) => e.kind === k)]).filter(([, x]) => x.length);
  const span = (e) => (e.days > 1 ? `${dShort(e.date)} – ${dShort(P.endOf(e))}` : dShort(e.date));
  sheet('Das habe ich erkannt', `<p class="muted">${l.length} kommende Termine${old ? `, ${old} vergangene werden weggelassen` : ''}. Hake ab, was nicht für dich gilt.</p>
    ${r.groups.length ? field('Zu welcher Gruppe gehörst du?', sel('ygrp', kv('yearGroup', ''), [['', 'Bitte wählen'], ...r.groups.map((g) => [g.code, g.code || g.label])]), 'Danach richten sich Schulferien und Termine „nur für …“.') : ''}
    ${races.length ? field('Hauptwettkampf', sel('ymain', cur && races.some((e) => id(e) === cur.id) ? cur.id : main ? id(main) : '', [['', 'Keiner'], ...races.map((e) => [id(e), `${e.name}, ${dShort(e.date)}`])]), 'Nur ein Vorschlag. Frag im Zweifel deinen Trainer.') : ''}
    <h3 style="margin:14px 0 4px">Trainingslager und Regatten</h3>${big.map((e) => `<label class="chk"><input type="checkbox" data-y="${l.indexOf(e)}"${dup(e) ? '' : ' checked'}><span>${P.EVENTS[e.kind][1]} <b>${esc(e.name)}</b> <span class="muted small">${span(e)}${dup(e) ? ' · schon eingetragen' : ''}${e.unsure ? ' · <b>noch unsicher</b>' : ''}${e.note ? `<br>${esc(e.note)}` : ''}</span></span></label>`).join('')}
    ${rest.length ? `<h3 style="margin:14px 0 4px">Weitere Tage</h3>${rest.map(([k, x]) => `<label class="chk"><input type="checkbox" data-k="${k}" checked><span>${P.EVENTS[k][1]} <b>${k === 'off' ? 'Layday / frei' : P.EVENTS[k][0]}</b> <span class="muted small">${x.length} × · ${x.slice(0, 12).map(span).join(', ')}${x.length > 12 ? ' …' : ''}</span></span></label>`).join('')}` : ''}
    <div class="note">Lädst du später eine neue Version, ersetzt sie die kommenden Termine aus der alten. Was du selbst eingetragen oder geändert hast, bleibt.</div>`, '<button class="btn pri" data-save>Übernehmen</button><button class="btn" data-back>Andere Datei</button>', () => {
    const g = dlg.querySelector('[name=ygrp]'), only = () => { for (const c of dlg.querySelectorAll('[data-y]')) { const e = l[+c.dataset.y]; if (e.only.length && g?.value) c.checked = e.only.includes(g.value) && !dup(e); } }; if (g) { g.onchange = only; only(); }
    on('[data-back]', () => yearSheet());
    on('[data-save]', async (_, b) => {
      need1(!g || g.value || !r.groups.some((x) => x.code), 'Bitte zuerst deine Gruppe wählen'); const m = races.length ? val('ymain') : '', pick = new Set([...dlg.querySelectorAll('[data-y]:checked')].map((c) => l[+c.dataset.y])), ks = new Set([...dlg.querySelectorAll('[data-k]:checked')].map((c) => c.dataset.k));
      const take = l.filter((e) => pick.has(e) || ks.has(e.kind) || (e.kind === 'hol' && r.groups.some((x) => x.label === e.label && x.code === g?.value))); need1(take.length, 'Noch nichts ausgewählt'); need1(!m || take.some((e) => id(e) === m), 'Der Hauptwettkampf ist nicht angehakt'); b.disabled = true;
      const recs = new Map(); for (const e of take) recs.set(id(e), { id: id(e), src: 'jp', type: e.kind, name: ['camp', 'race', 'off', 'hol'].includes(e.kind) ? e.name : P.EVENTS[e.kind][0], date: e.date, days: e.days, note: [e.unsure && 'Noch unsicher', e.note].filter(Boolean).join(' · '), prio: e.kind === 'race' ? (id(e) === m ? 'A' : 'C') : null });
      const p = plan(), was = S.events.get(p?.eventId); const gone = evs().filter((e) => e.src === 'jp' && P.endOf(e) >= t && !recs.has(e.id)), race = { ...kv('race', {}) }, mv = moved(gone, [...recs.values()].filter((x) => !S.events.has(x.id))).filter(([a, z]) => race[a] && !race[z]);
      for (const e of gone) await del('events', e.id); if (mv.length) { for (const [a, z] of mv) { race[z] = race[a]; delete race[a]; } await setKv('race', race); } // Packliste und Startzeit ziehen mit um
      await putMany('events', [...recs.values()].filter((x) => !S.events.get(x.id) || S.events.get(x.id).src === 'jp')); if (g) await setKv('yearGroup', g.value);
      let msg = ''; if (p) { const a = recs.get(m); if (a && (!was || was.src === 'jp' || !S.events.has(p.eventId))) await setKv('plan', { ...p, eventId: a.id, target: a.date }); try { msg = await replanNote(); } catch (x) { msg = ` · ${x.message}`; } }
      close(); st.cal = 'plan'; render(); scrollTo(0, 0); toast(`${recs.size} Termine übernommen${msg}`);
    });
  });
}
const skipDay = async (d) => { const p = plan(); if (p) await setKv('plan', { ...p, skip: { ...p.skip, [d]: 1 } }); };
// Zeit in Pulszonen: locker / mittel / hart
const HRP = [['easy', 'locker'], ['mid', 'mittel'], ['hard', 'hart']];
const hrBar = (s) => `<div class="hrb" role="img" aria-label="${HRP.map(([k, t]) => `${t} ${Math.round(s[k] * 100)} Prozent`).join(', ')}">${HRP.map(([k]) => `<i class="${k}" style="width:${s[k] * 100}%"></i>`).join('')}</div><p class="small hrl">${HRP.map(([k, t]) => `<span><i class="${k}"></i>${t} <b>${Math.round(s[k] * 100)} %</b></span>`).join('')}</p>`;
function hrBox(w) {
  const d = w.done, s = C.hrSplit(d?.hrz); if (!s) return ''; const b = d.hrb || [];
  return `<div class="note"><b>Pulszonen</b>${hrBar(s)}${C.hrTooHard(w) ? '<p><b>Geplant war locker.</b> Ein Teil war aber deutlich anstrengender. Lauf oder fahr beim nächsten Mal ruhig langsamer.</p>' : ''}<details><summary class="small">Genaue Zonen</summary><table><tbody>${d.hrz.map((x, i) => `<tr><td>Zone ${i + 1}${b[i] ? ` <span class="muted small">${i === d.hrz.length - 1 && b[i - 1] ? `ab ${b[i - 1] + 1}` : `bis ${b[i]}`}</span>` : ''}</td><td class="right">${dur(Math.round((x || 0) / 60))}</td></tr>`).join('')}</tbody></table></details><p class="muted small">${d.hrMax ? `Höchster Puls ${d.hrMax}. ` : ''}Die Zonen stellst du bei Intervals.icu ein.</p></div>`;
}
function hrCard(days) {
  const l = all('workouts').filter((w) => w.date >= days[0] && w.date <= days.at(-1)), s = C.hrTotal(l), hard = l.filter(C.hrTooHard).length;
  return `<section class="card" id="hrz"><h2>Pulszonen im Training</h2>${s ? `${hrBar(s)}<p class="muted small">Aus ${s.n} ${s.n === 1 ? 'Training' : 'Trainings'} mit Puls, zusammen ${dur(Math.round(s.sec / 60))}. Im Ausdauertraining ist meist der größte Teil locker. Beim Segeln und Krafttraining sagt der Puls weniger aus.</p>${hard ? `<p class="note">${hard === 1 ? 'Eine locker geplante Einheit war' : `${hard} locker geplante Einheiten waren`} zum Teil deutlich anstrengender. Locker trainieren hilft dir, dich zu erholen.</p>` : ''}` : `<p class="muted">${secrets().icu ? 'In diesem Zeitraum gibt es keine Trainings mit Pulszonen.' : 'Die Pulszonen kommen von Intervals.icu. Verbinden kannst du es unter „Mehr“.'}</p>`}</section>`;
}
// ---- Kraftprogramme ----
const progs = () => kv('gymP', []);
function gymBox(w) {
  if (w.sport !== 'gym' && !w.gym) return ''; const g = w.gym, l = progs();
  if (g) return `<div class="note"><b>${esc(g.name)}: ${G.doneSets(g)} von ${G.allSets(g)} Sätzen</b>${g.ex.map((e) => { const s = e.sets.filter((x) => x.ok); return s.length ? `<br><span class="small">${esc(e.name)}: ${G.setsText(s, e.unit)}</span>` : ''; }).join('')}<br><button class="btn sm" data-gy style="margin-top:8px">${w.done ? 'Sätze ansehen' : 'Weitermachen'}</button></div>`;
  if (w.date > today()) return l.length ? '<p class="note">Am Trainingstag kannst du hier eins deiner Kraftprogramme starten und abhaken.</p>' : '';
  return `<div class="note"><b>Mit Kraftprogramm trainieren</b><div class="row" style="margin-top:8px">${l.map((p) => `<button class="btn sm" data-gp="${esc(p.id)}">${esc(p.name)}</button>`).join('')}${l.length ? '' : '<button class="btn sm" data-gn>Programm anlegen</button>'}</div></div>`;
}
const gymCard = () => { const l = progs(), ws = all('workouts'); return `<section class="card" id="gymp"><div class="row"><h2 class="grow">Kraftprogramme</h2><button class="btn sm" data-a="prognew">＋ Programm</button></div>${l.length ? `<div class="list">${l.map((p) => { const w = ws.filter((x) => x.gym?.pid === p.id && G.doneSets(x.gym)).map((x) => x.date).sort().at(-1); return `<button class="wk" data-a="prog" data-id="${esc(p.id)}"><b>🏋️ ${esc(p.name)}</b><br><span class="muted small">${p.ex.length} ${p.ex.length === 1 ? 'Übung' : 'Übungen'} · ${w ? `zuletzt ${dShort(w)}` : 'noch nicht trainiert'}</span></button>`; }).join('')}</div>` : '<p class="muted">Leg deine Übungen mit Sätzen, Wiederholungen und Gewicht an. Beim Training hakst du ab und siehst, was du letztes Mal geschafft hast.</p>'}</section>`; };
const lastTxt = (e, id) => { const l = G.lastOf(all('workouts'), e, id); return l ? `Letztes Mal (${dShort(l.date)}): ${G.setsText(l.sets, e.unit)}` : ''; };
function progView(p) {
  sheet(p.name, `<div class="list">${p.ex.map((e) => `<div class="wk"><b>${esc(e.name)}</b> <span class="muted">${G.planText(e)}</span>${lastTxt(e) ? `<br><span class="muted small">${lastTxt(e)}</span>` : ''}</div>`).join('')}</div><p class="muted small" style="margin-top:10px">Saubere Technik geht vor. Neue Übungen und mehr Gewicht lässt du dir am besten vom Trainer zeigen. Bei Schmerzen aufhören.</p>`, '<button class="btn pri" data-run>Jetzt trainieren</button><button class="btn" data-ed>Ändern</button>', () => {
    on('[data-run]', () => { const l = onDay('workouts', today()).filter((w) => w.sport === 'gym' && !w.done); gymRun(p, l.find((w) => w.gym?.pid === p.id) || l.find((w) => !w.gym) || null); }); on('[data-ed]', () => progEdit(p));
  });
}
function progEdit(p) {
  const x = structuredClone(p || { name: '', ex: [] }), blank = () => ({ name: '', sets: 3, n: 10, unit: 'x', kg: null }); if (!x.ex.length) x.ex.push(blank());
  const rows = () => x.ex.map((e, i) => `<fieldset class="gx"><legend>Übung ${i + 1}</legend><div class="row nowrap"><input class="grow" name="en${i}" maxlength="60" list="exl" aria-label="Name der Übung ${i + 1}" placeholder="z. B. Kniebeugen" value="${esc(e.name)}"><button class="btn sq" data-rm="${i}" aria-label="Übung ${i + 1} löschen">✕</button></div><div class="g4">${field('Sätze', numI(`es${i}`, e.sets))}${field('Anzahl', numI(`ec${i}`, e.n))}${field('Einheit', sel(`eu${i}`, e.unit, Object.entries(G.GUNITS)))}${field('kg', numI(`ek${i}`, e.kg, 'placeholder="–"'))}</div></fieldset>`).join('');
  const read = () => { x.name = val('pname'); x.ex = x.ex.map((_, i) => ({ name: val(`en${i}`), sets: nval(`es${i}`), n: nval(`ec${i}`), unit: val(`eu${i}`), kg: nval(`ek${i}`) })); };
  const draw = () => { $('#exs').innerHTML = rows(); on('[data-rm]', (_, b) => { read(); x.ex.splice(+b.dataset.rm, 1); if (!x.ex.length) x.ex.push(blank()); draw(); }); };
  sheet(p ? 'Programm ändern' : 'Neues Kraftprogramm', `${field('Name', inp('pname', x.name, 'maxlength="60" placeholder="z. B. Ganzkörper A"'))}${p ? '' : '<button class="link small" data-exa>Beispiel „Beine und Rumpf“ einsetzen</button>'}<div id="exs"></div><datalist id="exl">${['Kniebeugen', 'Ausfallschritte', 'Kreuzheben', 'Hüftheben', 'Liegestütze', 'Bankdrücken', 'Klimmzüge', 'Rudern', 'Schulterdrücken', 'Unterarmstütz', 'Seitstütz', 'Wadenheben'].map((n) => `<option>${n}`).join('')}</datalist><button class="btn" data-more>＋ Übung</button><p class="muted small" style="margin-top:10px">Das Feld kg bleibt leer, wenn du ohne Gewicht trainierst.</p>`, `<button class="btn pri" data-save>Speichern</button>${p ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    draw(); on('[data-more]', () => { read(); need1(x.ex.length < G.LIM.ex, `Höchstens ${G.LIM.ex} Übungen`); x.ex.push(blank()); draw(); $(`[name=en${x.ex.length - 1}]`).focus(); });
    on('[data-exa]', () => { read(); need1(!x.ex.some((e) => e.name) || confirm('Deine Eingaben durch das Beispiel ersetzen?'), 'Nichts geändert'); Object.assign(x, structuredClone(G.EXAMPLE)); dlg.querySelector('[name=pname]').value = x.name; draw(); });
    on('[data-save]', async () => {
      read(); const ex = x.ex.filter((e) => e.name), int = (v, max) => Number.isInteger(v) && v >= 1 && v <= max; need1(x.name, 'Bitte einen Namen eingeben'); need1(ex.length, 'Bitte mindestens eine Übung eingeben');
      for (const e of ex) { need1(int(e.sets, G.LIM.sets), `${e.name}: 1 bis ${G.LIM.sets} Sätze`); need1(int(e.n, G.LIM.n), `${e.name}: Bitte eine ganze Anzahl eingeben`); need1(e.kg == null || (e.kg >= 0 && e.kg <= G.LIM.kg), `${e.name}: Das Gewicht stimmt nicht`); e.kg = e.kg || null; }
      const y = { id: p?.id || uid(), name: x.name, ex }, l = progs(); await setKv('gymP', l.some((z) => z.id === y.id) ? l.map((z) => (z.id === y.id ? y : z)) : [...l, y]); close(); render(); toast('Gespeichert');
    });
    on('[data-del]', async () => { if (!confirm('Programm löschen? Deine Trainings bleiben erhalten.')) return; await setKv('gymP', progs().filter((z) => z.id !== p.id)); close(); render(); });
  });
}
// Abhaken beim Training. Jeder Tipp wird sofort gespeichert, damit nichts verloren geht, wenn das Handy ausgeht.
function gymRun(p, w) {
  const g = structuredClone(w?.gym || G.start(p, all('workouts'), w?.id)); let id = w?.id, q = Promise.resolve();
  const save = (x = {}) => { const s = structuredClone(g); q = q.catch(() => {}).then(async () => { const { auto, was, ...b } = (id && S.workouts.get(id)) || w || { date: today(), time: nowT(), sport: 'gym', title: g.name, min: 60, rpe: 6, note: '' }; id = (await put('workouts', { ...b, id: id || uid(), gym: s, ...x })).id; }); return q; };
  const cnt = () => `${G.doneSets(g)} von ${G.allSets(g)} Sätzen geschafft`;
  sheet(g.name, `<p class="muted small" id="gcnt" aria-live="polite">${cnt()}</p>${g.ex.map((e, i) => `<section class="gx"><h3>${esc(e.name)}</h3>${lastTxt(e, id) ? `<p class="muted small">${lastTxt(e, id)}</p>` : ''}${e.sets.map((s, j) => { const a = `${esc(e.name)}, Satz ${j + 1}`; return `<div class="gs"><b>${j + 1}</b><label><input data-g="${i},${j},n" inputmode="numeric" autocomplete="off" value="${s.n}" aria-label="${a}: ${G.GUNITS[e.unit]}"> ${G.GUNITS[e.unit]}</label><label><input data-g="${i},${j},kg" inputmode="decimal" autocomplete="off" value="${s.kg == null ? '' : String(s.kg).replace('.', ',')}" placeholder="–" aria-label="${a}: Gewicht"> kg</label><input type="checkbox" data-g="${i},${j},ok" aria-label="${a} geschafft"${s.ok ? ' checked' : ''}></div>`; }).join('')}</section>`).join('')}<p class="muted small">Wird bei jedem Haken gespeichert. Du kannst jederzeit unterbrechen. Bei Schmerzen aufhören.</p>`, `<button class="btn pri" data-end>${w?.done ? 'Schließen' : 'Training beenden'}</button>`, () => {
    dlg.onchange = async (ev) => {
      const el = ev.target, k = el.dataset.g?.split(','); if (!k) return; const s = g.ex[k[0]].sets[k[1]], f = k[2];
      try {
        if (f === 'ok') { s.ok = el.checked; g.at ??= Date.now(); $('#gcnt').textContent = cnt(); }
        else { const t = el.value.trim().replace(',', '.'), v = t === '' ? null : +t, ok = f === 'n' ? Number.isInteger(v) && v >= 1 && v <= G.LIM.n : v == null || (v >= 0 && v <= G.LIM.kg); if (!ok) { el.value = s[f] == null ? '' : String(s[f]).replace('.', ','); need1(false, 'Diese Zahl stimmt nicht'); } s[f] = f === 'kg' ? v || null : v; if (!id && !s.ok) return; }
        await save();
      } catch (x) { fail(x); }
    };
    on('[data-end]', async () => { await q; if (w?.done) return close(); need1(G.doneSets(g), 'Hake zuerst mindestens einen Satz ab'); gymEnd(g, id, save); });
  }, () => render());
}
function gymEnd(g, id, save) {
  const b = S.workouts.get(id), m = Math.round((Date.now() - (g.at || 0)) / 60000);
  sheet('Training beenden', `<p><b>${G.doneSets(g)} von ${G.allSets(g)} Sätzen geschafft</b></p><div class="g2">${field('Dauer (min)', numI('gmin', b?.done?.min || (m >= 10 && m <= 180 ? m : b?.min || 60)))}${field('Wie anstrengend war es?', sel('grpe', b?.rpe || 6, [[2, '2 – leicht'], [3, '3 – locker'], [4, '4 – etwas anstrengend'], [5, '5 – mittel'], [6, '6 – anstrengend'], [7, '7 – hart'], [8, '8 – sehr hart'], [9, '9 – extrem'], [10, '10 – maximal']]))}</div><p class="muted small">Hast du auch mit der Uhr aufgezeichnet, übernimmt die App später Dauer und Puls von dort.</p>`, '<button class="btn pri" data-save>Speichern</button>', () => on('[data-save]', async () => { const min = nval('gmin'); need1(min > 0 && min <= 600, 'Bitte die Dauer in Minuten eingeben'); await save({ done: { kcal: null, note: '', ...S.workouts.get(id)?.done, min, rpe: +val('grpe') } }); await joinGym(); close(); render(); toast('Stark, Training gespeichert 💪'); }), () => render());
}
// Messkurven einer Aktivität: einmal geladen bleiben sie auf diesem Gerät. Nur die letzten 80 von Intervals.icu, Dateien alle.
const icuId = (w) => (w.ext?.startsWith('i:') ? w.ext.slice(2) : w.done?.iid), stKey = (w) => 'st:' + (icuId(w) ? 'i:' + icuId(w) : w.ext);
async function stKeep(k, v) { await setKv(k, { ...v, at: Date.now() }); const l = all('kv').filter((r) => r.id.startsWith('st:i:')).sort((a, b) => b.v.at - a.v.at); for (const r of l.slice(80)) await del('kv', r.id); }
async function stLoad(w, fresh) {
  const box = $('#wst'), g = sheetGen, id = icuId(w), key = secrets().icu, k = stKey(w), say = (t, b = '') => { box.innerHTML = `<p class="note">${t}</p>${b}`; on('[data-stn]', () => stLoad(w, true)); on('[data-sti]', icuSheet); }, again = '<button class="btn sm" data-stn>Noch einmal versuchen</button>';
  let d = fresh ? null : kv(k) || kv('st:' + w.ext);
  if (!d && id && key) {
    box.innerHTML = '<p class="muted" role="status">Lädt die Messwerte …</p>'; let r;
    try { r = await L.icuDetail(key, id, w.sport); } catch (e) { if (g === sheetGen) say(esc(e.name === 'TimeoutError' ? 'Intervals.icu antwortet gerade nicht' : e.message), again); return; }
    if (ST.hasData(r.data)) { d = r.data; await stKeep(k, d); } else { if (g === sheetGen) say(r.strava ? 'Diese Aktivität kommt von Strava. Intervals.icu gibt solche Daten nicht weiter.' : 'Zu dieser Aktivität gibt es bei Intervals.icu keine Messwerte.', again); return; }
    if (g !== sheetGen) return;
  }
  if (!d) return id ? say('Die Messwerte liegen bei Intervals.icu. Auf diesem Gerät fehlt noch der Schlüssel dafür.', '<button class="btn sm" data-sti>Schlüssel eintragen</button>') : say(w.ext?.startsWith('v:') ? 'Alle Kurven dieser Session findest du in der Vakaros Analyse.' : 'Die Kurven sind auf diesem Gerät nicht gespeichert. Hol die Datei hier noch einmal unter „Training“ → „Training holen“, dann erscheinen sie.');
  box.innerHTML = ST.view(d, w.sport, innerWidth < 700) + (id && key ? '<button class="link small" data-stn>Messwerte neu laden</button>' : ''); ST.wire(box, d, w.sport); on('[data-stn]', () => stLoad(w, true));
}
// Einheit auf einen anderen Tag kopieren: neu geplant, ohne Messwerte und ohne Haken
function copyWk(w0) {
  const { done, ext, auto, gym, u, k, planned, ...w } = C.unsoften(w0), t = today(), nx = C.addDays(w0.date, 1);
  sheet('Auf anderen Tag kopieren', `<p><b>${C.SPORTS[w.sport][1]} ${esc(w.title)}</b> <span class="muted">vom ${dShort(w0.date)}</span></p><div class="g2">${field('Neuer Tag', inp('cdate', nx < t ? t : nx, 'type="date"'))}${field('Beginn', inp('ctime', w.time, 'type="time"'))}</div><label class="chk" id="cdn" hidden><input type="checkbox" name="cdone"> Habe ich schon gemacht</label><p class="muted small">Die Einheit vom ${dShort(w0.date)} bleibt, wie sie ist. Messwerte der Uhr werden nicht mitkopiert.</p>`, '<button class="btn pri" data-save>Kopieren</button>', () => {
    const i = dlg.querySelector('[name=cdate]'), see = () => { $('#cdn').hidden = !(i.value && i.value <= today()) || w.sport === 'boat'; }; i.onchange = i.oninput = see; see();
    on('[data-save]', async () => {
      const date = val('cdate'); need1(/^\d{4}-\d\d-\d\d$/.test(date), 'Bitte einen Tag wählen'); const did = !$('#cdn').hidden && dlg.querySelector('[name=cdone]').checked, min = w.min || done?.min || 60;
      await put('workouts', { ...w, id: uid(), date, time: val('ctime'), min, ...(w.list ? { list: w.list.map((x) => ({ t: x.t, ok: false })) } : {}), ...(did ? { done: { min, rpe: w.rpe, kcal: null, note: '' } } : {}) });
      if (st.view === 'training') st.week = C.monday(date); close(); render(); toast(`Kopiert auf ${dShort(date)}`);
    });
  });
}
function openWk(w, d) {
  const n = w || { date: d || st.date, sport: prof().sport || 'sail', min: 90, rpe: 5, time: '16:00', title: '' }, dn = n.done, list = structuredClone(n.list || []); let wq = Promise.resolve();
  const rpe = (name, v) => `<select name="${name}">${['', 'sehr leicht', 'leicht', 'locker', 'etwas anstrengend', 'mittel', 'anstrengend', 'hart', 'sehr hart', 'extrem', 'maximal'].map((t, i) => (i ? `<option value="${i}"${i === Math.round(v) ? ' selected' : ''}>${i} – ${t}</option>` : '')).join('')}</select>`;
  const stat = !!(w && dn && w.ext);
  sheet(w ? 'Einheit' : 'Neue Einheit', `${stat ? `<div class="seg stseg"><button data-tab="1" aria-pressed="true">Statistik</button><button data-tab="0" aria-pressed="false">Bearbeiten</button></div><div id="stp"><p class="sth"><b>${C.SPORTS[w.sport][1]} ${esc(w.title)}</b><br><span class="muted small">${dShort(w.date)}${w.time ? `, ${esc(w.time)} Uhr` : ''}${dn.src ? ` · ${esc(dn.src)}` : ''}</span></p><div id="wst"></div>` : ''}${dn?.sail ? sailBox(dn.sail) : ''}${w ? hrBox(w) + gymBox(w) : ''}${stat ? '</div><div id="edp" hidden>' : ''}${dn && !stat && !dn.sail && !w.gym && !C.isBoat(w) ? '<p class="muted small">Statistik und Diagramme gibt es bei Trainings, die von der Uhr kommen.</p>' : ''}<div class="g2">${field('Sportart', sel('sport', n.sport, Object.entries(C.SPORTS).map(([k, v]) => [k, v[0]])))}${field('Titel', inp('title', n.title, 'maxlength="80"'))}</div>
    <div class="g2">${field('Tag', inp('date', n.date, 'type="date"'))}${field('Beginn', inp('time', n.time, 'type="time"'))}</div>
    <div class="g2">${field('Geplante Dauer (min)', numI('min', n.min))}<div data-nb>${field('Geplante Anstrengung', rpe('rpe', n.rpe))}</div></div>
    <div id="wl" hidden><h3>Inhalt zum Abhaken</h3><p class="muted small" id="wln" aria-live="polite"></p><div id="wli"></div><div class="row nowrap"><input class="grow" id="wlt" maxlength="120" list="wll" autocomplete="off" enterkeyhint="done" aria-label="Neuer Punkt" placeholder="z. B. Schoten prüfen"><button class="btn" data-wa>Hinzufügen</button></div><datalist id="wll">${['Rumpf putzen', 'Schoten und Leinen prüfen', 'Blöcke mit Süßwasser spülen', 'Segel auf Risse prüfen', 'Segel trocknen', 'Ruder und Schwert prüfen', 'Schrauben und Schäkel nachziehen', 'Mast und Wanten prüfen', 'Kaputte Teile aufschreiben'].map((t) => `<option>${t}`).join('')}</datalist></div>
    ${field('Inhalt', `<textarea name="note" rows="${n.note ? 7 : 3}" placeholder="z. B. 15 min einfahren, 3 Startübungen, 4 kurze Kreuzen">${esc(n.note)}</textarea>`)}
    ${w ? '' : field('Wiederholen', sel('rep', 1, [[1, 'Einmalig'], [4, 'Jede Woche, 4 Wochen'], [8, 'Jede Woche, 8 Wochen'], [12, 'Jede Woche, 12 Wochen']]))}
    <label class="chk"><input type="checkbox" name="done"${dn ? ' checked' : ''}> Erledigt</label>
    <div id="dn"${dn ? '' : ' hidden'}><div class="g2">${field('Tatsächliche Dauer (min)', numI('dmin', dn?.min ?? n.min))}<div data-nb>${field('Wie anstrengend war es?', rpe('drpe', dn?.rpe ?? n.rpe))}</div>${field('Kalorien laut Uhr', numI('dkcal', dn?.kcal), 'Leer = Schätzung')}</div>${field('Notiz danach', `<textarea name="dnote" rows="2">${esc(dn?.note)}</textarea>`)}${dn?.src ? `<p class="muted small">Quelle: ${esc(dn.src)}${dn.hr ? ` · Ø Puls ${dn.hr}` : ''}${dn.sweatMl ? ` · Schweißverlust ${de(dn.sweatMl / 1000, 1)} l` : ''}</p>` : ''}</div>${stat ? '</div>' : ''}`,
  `<button class="btn pri" data-save${stat ? ' hidden' : ''}>Speichern</button>${w ? '<button class="btn" data-cp>Kopieren</button><button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    on('[data-gp]', (_, b) => gymRun(progs().find((p) => p.id === b.dataset.gp), S.workouts.get(w.id) || w)); on('[data-gy]', () => gymRun(null, S.workouts.get(w.id) || w)); on('[data-gn]', () => progEdit());
    on('[data-tab]', (_, b) => { const s = b.dataset.tab === '1'; dlg.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-pressed', x === b)); $('#stp').hidden = !s; $('#edp').hidden = s; dlg.querySelector('[data-save]').hidden = s; dlg.scrollTop = 0; }); if (stat) stLoad(w).catch(fail);
    on('[data-cp]', async () => { await wq; copyWk(S.workouts.get(w.id) || w); });
    dlg.querySelector('[name=done]').onchange = (e) => { $('#dn').hidden = !e.target.checked; };
    // Boatwork: Liste statt Freitext. Haken an einer gespeicherten Einheit gelten sofort.
    const sp = dlg.querySelector('[name=sport]'), area = dlg.querySelector('[name=note]'), wlNow = () => { const l = structuredClone(list); return (wq = wq.catch(() => {}).then(async () => { const o = w && S.workouts.get(w.id); if (o && C.isBoat(o)) await put('workouts', { ...o, list: l }); })); };
    const wlDraw = () => { $('#wln').textContent = wlN({ list }); $('#wli').innerHTML = list.map((x, i) => `<div class="row nowrap"><label class="chk grow"><input type="checkbox" data-wo="${i}"${x.ok ? ' checked' : ''}><span>${esc(x.t)}</span></label><button class="btn sq" data-wd="${i}" aria-label="${esc(x.t)} löschen">✕</button></div>`).join(''); };
    const wlAdd = () => { const t = $('#wlt').value.trim(); if (!t) return; list.push({ t, ok: false }); $('#wlt').value = ''; wlDraw(); return wlNow(); };
    const kind = () => { const b = sp.value === 'boat'; $('#wl').hidden = !b; area.closest('label, .field, div').hidden = b && !area.value; dlg.querySelectorAll('[data-nb]').forEach((x) => { x.hidden = b; }); }; sp.addEventListener('change', kind); kind(); wlDraw();
    on('[data-wa]', async () => { await wlAdd(); $('#wlt').focus(); }); $('#wlt').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); Promise.resolve(wlAdd()).catch(fail); } };
    $('#wli').onclick = (e) => { const b = e.target.closest('[data-wd]'); if (b) { list.splice(+b.dataset.wd, 1); wlDraw(); wlNow().catch(fail); } }; $('#wli').onchange = (e) => { const i = e.target.dataset.wo; if (i != null) { list[i].ok = e.target.checked; $('#wln').textContent = wlN({ list }); wlNow().catch(fail); } };
    on('[data-save]', async () => {
      const sport = val('sport'), boat = sport === 'boat', extra = boat && $('#wlt').value.trim(); await wq; if (extra) list.push({ t: extra, ok: false });
      const r = { ...n, list: boat ? list : undefined, sport, title: val('title') || C.SPORTS[sport][0], date: val('date'), time: val('time'), min: nval('min') || 0, rpe: boat ? 2 : +val('rpe'), note: val('note') };
      const dd = dlg.querySelector('[name=done]').checked; need1(r.date, 'Bitte einen Tag wählen'); need1(dd || (r.min > 0 && r.min <= 1440), 'Bitte die Dauer in Minuten eingeben');
      if (dd) { r.done = { ...dn, min: nval('dmin') || r.min, rpe: boat ? 2 : +val('drpe'), kcal: nval('dkcal'), note: val('dnote') }; need1(r.done.min > 0 && r.done.min <= 1440, 'Bitte die tatsächliche Dauer eingeben'); } else delete r.done;
      delete r.was; if (r.auto) { delete r.auto; if (r.date !== n.date) await skipDay(n.date); }
      const rep = +val('rep') || 1; await putMany('workouts', Array.from({ length: rep }, (_, i) => ({ ...r, id: i || !r.id ? uid() : r.id, date: C.addDays(r.date, 7 * i), ...(i ? { done: undefined, gym: undefined, list: r.list?.map((x) => ({ t: x.t, ok: false })) } : {}) })));
      close(); render(); toast('Gespeichert');
    });
    on('[data-del]', async () => { if (!confirm('Einheit löschen?')) return; if (n.auto) await skipDay(n.date); if (L.skipKey(n)) await setKv('icuSkip', [...kv('icuSkip', []), L.skipKey(n)].slice(-500)); await del('workouts', n.id); if (n.ext) for (const k of new Set([stKey(n), 'st:' + n.ext])) if (kv(k)) await del('kv', k); close(); render(); });
  }, w && C.isBoat(w) ? () => wq.catch(() => {}).then(render) : undefined);
}
function openEv(e, type = 'race') {
  const n = e || { type, prio: evs().some((x) => x.prio === 'A' && x.date >= today()) ? 'C' : 'A', days: { camp: 5, off: 7, sick: 3 }[type] || 1, date: type === 'sick' ? today() : C.addDays(today(), type === 'race' ? 56 : 14) };
  sheet(e ? 'Termin' : 'Neuer Termin', `${field('Art', sel('etype', P.typeOf(n), Object.entries(P.EVENTS).map(([k, v]) => [k, `${v[1]} ${v[0]}`])))}${field('Name', inp('name', n.name, 'maxlength="80"'))}<div class="g2">${field('Erster Tag', inp('date', n.date, 'type="date"'))}${field('Anzahl Tage', numI('days', n.days))}<div data-for="race">${field('Priorität', sel('prio', n.prio || 'C', [['A', 'A – Hauptziel'], ['B', 'B – wichtig'], ['C', 'C – Trainingswettkampf']]))}</div></div>
    <div id="evpl">${placeHtml('Ort für die Wettervorhersage', 'Freiwillig, für Trainingslager und Wettkämpfe')}</div>${field('Notiz', `<textarea name="enote" rows="2">${esc(n.note)}</textarea>`)}
    <div class="note" data-for="hol">Schulferien sind nur ein Hinweis, das Training läuft weiter. Für trainingsfreie Tage nimm „Frei / Ferien“.</div>
    <div class="note" data-for="race"><b>Essen am Wettkampftag:</b> nur Bekanntes, 2–3 h vor dem Start kohlenhydratreich frühstücken, für jede Stunde 30–60 g Kohlenhydrate und genug zu trinken einpacken, direkt danach essen.</div>
    <div class="note" data-for="camp">Im Trainingslager plant die App meist zwei Einheiten am Tag, jeden vierten Tag nur eine kurze. Danach sind zwei Tage frei. Kläre das echte Programm mit deinem Trainer.</div>
    <div class="note" data-for="sick"><b>Gute Besserung!</b> In dieser Zeit steht kein Training im Plan, danach geht es langsam los. Mit Fieber keinen Sport machen. Nach Fieber, bei Brustschmerzen oder wenn es nicht besser wird, vorher ärztlich abklären.</div>`, `<button class="btn pri" data-save>Speichern</button>${e ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    const place = wirePlace(n.place), t = dlg.querySelector('[name=etype]'), show = () => { dlg.querySelectorAll('[data-for]').forEach((x) => { x.hidden = x.dataset.for !== t.value; }); $('#evpl').hidden = !['camp', 'race'].includes(t.value); }; t.onchange = show; show();
    on('[data-save]', async () => {
      const type = val('etype'), days = Math.round(nval('days') || 1); need1(val('date') && (val('name') || type !== 'race'), 'Bitte Name und Tag eingeben'); need1(days >= 1 && days <= 60, 'Bitte 1 bis 60 Tage angeben');
      const r = { ...n, type, src: undefined, place: ['camp', 'race'].includes(type) ? place() || undefined : undefined, note: val('enote'), name: val('name') || P.EVENTS[type][0], date: val('date'), days, prio: type === 'race' ? val('prio') : null }; await put('events', r); const p = plan();
      if (p?.eventId === r.id) await setKv('plan', { ...p, target: r.date });
      let m = ''; try { m = await replanNote(); } catch (x) { m = ` · ${x.message}`; } close(); render(); toast('Gespeichert' + m); wxAuto();
    });
    on('[data-del]', async () => { if (!confirm('Termin löschen?')) return; await del('events', n.id); let m = ''; try { m = await replanNote(); } catch { /* Plan bleibt */ } close(); render(); toast('Gelöscht' + m); });
  });
}
async function joinGym() { for (const { rec, gone } of L.gymPairs(all('workouts'))) { await put('workouts', rec); await del('workouts', gone); } }
async function takeIn(list, since = '') { // Trainings übernehmen; ältere als „since“ ergänzen nur schon vorhandene
  let added = 0, dup = 0;
  for (const { ser, ...w } of list) { const r = L.assign(w, all('workouts')), sk = stKey(r.dup || w); if (ser && (r.dup || w.date >= since) && !kv(sk)) await stKeep(sk, ser); if (r.dup) { dup++; const d = r.dup.done, neu = d && { ...d, ...(w.ext?.startsWith('i:') && r.dup.ext !== w.ext ? { iid: w.ext.slice(2) } : {}), ...(w.done.tl ? { tl: w.done.tl } : {}), ...(w.done.hrz ? { hrz: w.done.hrz, hrb: w.done.hrb } : {}), ...Object.fromEntries(['sweatMl', 'hrMax', 'hr'].filter((k) => d[k] == null && w.done[k] != null).map((k) => [k, w.done[k]])) }; if (d && JSON.stringify(neu) !== JSON.stringify(d)) await put('workouts', { ...r.dup, done: neu }); continue; } if (w.date < since) continue; await put('workouts', r.rec); added++; }
  await joinGym(); return `${added} übernommen${dup ? `, ${dup} schon vorhanden` : ''}`;
}
// ---- Intervals.icu: holen (auf Knopfdruck beliebig weit zurück, sonst still beim Öffnen) ----
const icuRange = () => sel('icudays', 365, [[28, 'Letzte 4 Wochen'], [90, 'Letzte 3 Monate'], [365, 'Letztes Jahr'], [1095, 'Letzte 3 Jahre']]);
let icuBusy = false;
async function icuSync(days, auto = false) { // einmalig ein Jahr zurück, um die Belastungswerte schon geholter Trainings zu ergänzen
  const old = auto && !(kv('icuTl') && kv('icuHr')), since = old ? C.addDays(today(), -days) : ''; const wd = days; if (old) days = 365;
  const key = secrets().icu, t = today(), skip = auto ? kv('icuSkip', []) : [], r = await L.icuActivities(key, t, days), w = await L.icuWellness(key, t, wd), list = r.list.filter((x) => !L.skipped(x, skip));
  const n0 = all('workouts').filter((x) => x.done).length, msg = await takeIn(list, since), full = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));
  if (w.length) await putMany('body', w.map((x) => ({ ...full(x), ...full(body(x.id)), id: x.id, date: x.id }))); // selbst Eingetragenes geht vor
  if (days >= 365) { await setKv('icuTl', 1); await setKv('icuHr', 1); } await setKv('icuLast', Date.now()); return { msg, n: list.length, added: all('workouts').filter((x) => x.done).length - n0, hidden: r.hidden, last: list.map((x) => x.date).sort().at(-1) };
}
async function icuFetch(b) {
  if (icuBusy) return toast('Holt gerade schon Daten'); const days = +val('icudays'), g = sheetGen, name = b.textContent; icuBusy = b.disabled = true; b.textContent = 'Holt Daten …'; let r;
  try { r = await icuSync(days); } finally { icuBusy = b.disabled = false; b.textContent = name; }
  render(); if (g !== sheetGen) return toast(r.msg);
  sheet('Intervals.icu', `${r.n ? `<p><b>${r.msg}.</b> Die neueste Aktivität ist vom ${dLong(r.last)}.</p>` : `<p><b>In diesem Zeitraum kam keine Aktivität an.</b></p>${r.hidden ? '' : '<p style="margin-top:8px">Prüfe, ob du sie auf intervals.icu im selben Konto siehst, oder wähle einen längeren Zeitraum.</p>'}`}${r.hidden ? `<p class="note">${r.hidden} ${r.hidden === 1 ? 'Eintrag kam' : 'Einträge kamen'} ohne Daten an. Das passiert bei Aktivitäten, die über Strava zu Intervals.icu gekommen sind. Verbinde dort Garmin direkt und lade die alten Aktivitäten von Garmin.</p>` : ''}`, `${r.n ? '<button class="btn pri" data-show>Im Kalender ansehen</button>' : ''}<button class="btn" data-again>${r.n ? 'Fertig' : 'Nochmal versuchen'}</button>`, () => {
    on('[data-show]', () => { st.week = C.monday(r.last); st.cal = 'month'; close(); if (st.view === 'training') render(); else location.hash = 'training'; }); on('[data-again]', () => (r.n ? close() : openImport()));
  });
}
// Geplante Einheiten der nächsten 14 Tage in den Kalender von Intervals.icu; von dort weiter zu Garmin
const icuPlan = () => L.icuDiff(all('workouts'), kv('icuSent', {}), today());
let sendBusy = false;
async function icuSend(b) {
  const key = secrets().icu; if (!key) return icuSheet(); if (sendBusy) return;
  const x = icuPlan(); need1(x.events.length || x.gone.length, 'Keine geplanten Einheiten in den nächsten 14 Tagen'); const name = b.textContent; sendBusy = b.disabled = true; b.textContent = 'Sendet …';
  try {
    if (x.events.length) { await L.icuPush(key, x.events); await setKv('icuSent', { ...kv('icuSent', {}), ...x.now }); }
    if (x.gone.length) await L.icuDelete(key, x.gone);
    await setKv('icuSent', x.now); // erst wenn beides geklappt hat; sonst wird das Löschen beim nächsten Mal nachgeholt
  } finally { sendBusy = b.disabled = false; b.textContent = name; }
  render(); sheet('An Intervals.icu gesendet', `<p><b>${x.events.length} ${x.events.length === 1 ? 'Einheit steht' : 'Einheiten stehen'} jetzt dort im Kalender</b> (nächste 14 Tage).${x.gone.length ? ` ${x.gone.length} gestrichene ${x.gone.length === 1 ? 'wurde' : 'wurden'} dort gelöscht.` : ''}</p><p style="margin-top:8px">Änderst du etwas am Plan, sende ihn einfach noch mal. Doppelt wird nichts.</p><div class="note"><b>Auf die Garmin-Uhr</b><p>Auf intervals.icu in den Einstellungen bei Garmin „Upload planned workouts“ einschalten, danach Garmin Connect mit der Uhr abgleichen. Nicht jede Sportart kommt dort an.</p></div>`, '<button class="btn pri" data-ok>Fertig</button>', () => on('[data-ok]', close));
}
async function icuAuto() { // höchstens einmal pro Stunde, Fehler stören nicht
  if (!secrets().icu || icuBusy || !navigator.onLine || Date.now() - kv('icuLast', 0) < 36e5) return; icuBusy = true;
  try { const r = await icuSync(14, true); syncShow(); if (r.added) toast(`${r.added} neue ${r.added === 1 ? 'Aktivität' : 'Aktivitäten'} von Intervals.icu`); } catch (e) { console.warn(e); } finally { icuBusy = false; }
}
// ---- Vakaros Analyse: Kennzahlen zu Segel-Einheiten dazuholen (still, höchstens stündlich) ----
const kn = (v) => `${de(v, 1)} kn`;
let vakMissing = [], vakAt = 0;
async function vakAuto(force) {
  if (!prof() || (!force && Date.now() - vakAt < 36e5)) return; vakAt = Date.now();
  try { const l = await L.vakarosSessions(120); if (!l?.length) return; const m = L.matchSail(all('workouts').filter((w) => w.date >= C.addDays(today(), -121)), l, kv('myBoats', [])); if (m.changed.length) await putMany('workouts', m.changed); vakMissing = m.missing.filter((d) => d >= C.addDays(today(), -14)); if (m.changed.length || vakMissing.length) syncShow(); } catch (e) { console.warn(e); }
}
const sailRows = (s) => [['Strecke', s.distance && `${de(s.distance / 1852, 1)} sm`], ['Höchstes Tempo', s.maxSpeed && kn(s.maxSpeed)], ['Wenden / Halsen', s.nTacks != null && `${s.nTacks} / ${s.nGybes ?? 0}`], ['Verlust je Wende', s.tackLoss != null && `${de(s.tackLoss, 1)} m`], ['Höhe machen (VMG)', s.vmgUp && kn(Math.abs(s.vmgUp))], ['Vor dem Wind (VMG)', s.vmgDown && kn(Math.abs(s.vmgDown))], ['Wind gemessen', s.wind && s.tws && kn(s.tws)]].filter(([, v]) => v);
const sailBox = (s) => `<div class="note"><b>Aus der Vakaros Analyse</b><table><tbody>${sailRows(s).map(([k, v]) => `<tr><td>${k}</td><td class="right">${v}</td></tr>`).join('')}</tbody></table>${s.issues ? '<p class="small">Die Analyse meldet Hinweise zur Datenqualität. Schau dort nach.</p>' : ''}<a class="btn sm" style="margin-top:8px" href="../#s=${encodeURIComponent(s.id)}">In der Analyse öffnen</a></div>`;
// ---- Wassertage ----
const water = () => ({ start: '08-01', goal: 140, extra: 0, ...kv('water', {}) });
function waterCard() {
  const w = water(), sea = C.waterSeason(today(), w.start), r = C.waterDays(all('workouts'), all('events'), sea, today()), n = r.done + (w.extra?.[sea.from] || 0), pct = Math.min(100, n / w.goal * 100), ms = Object.entries(r.months).sort();
  return `<section class="card" id="water"><div class="row"><h2 class="grow">Wassertage</h2><button class="btn sm" data-a="water">Ändern</button></div><p><b class="big">${n}</b> <span class="muted">von ${w.goal} seit ${C.fromIso(sea.from).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}</span></p><div class="wbar" role="img" aria-label="${n} von ${w.goal} Wassertagen"><i style="width:${pct}%"></i><i class="p" style="width:${Math.min(100 - pct, r.plan / w.goal * 100)}%"></i></div>
    <p class="muted small">Bis zum Ende der Saison noch ${r.plan} geplant, zusammen etwa ${n + r.plan}.${ms.length ? ` ${ms.map(([m, x]) => `${C.fromIso(m + '-01').toLocaleDateString('de-DE', { month: 'short' })} ${x}`).join(' · ')}` : ''}</p></section>`;
}
function waterSheet() {
  const w = water(), sea = C.waterSeason(today(), w.start);
  sheet('Wassertage', `<p>Gezählt wird jeder Tag mit einer erledigten Segel-Einheit, auch aus Garmin oder der Analyse. Geplant sind Trainingslager, Regatten und Segel-Einheiten aus dem Kalender.</p><div class="g2">${field('Ziel pro Saison', numI('wgoal', w.goal))}${field('Saison beginnt im', sel('wstart', w.start, Array.from({ length: 12 }, (_, i) => [`${String(i + 1).padStart(2, '0')}-01`, new Date(2026, i, 1).toLocaleDateString('de-DE', { month: 'long' })])))}${field('Tage nachtragen', numI('wextra', w.extra?.[sea.from] || 0), 'Tage dieser Saison, die nicht in der App stehen')}</div><p class="muted small">Das Ziel ist eine Orientierung. Bei Schmerzen oder Krankheit zählt Erholung mehr als ein Wassertag.</p>`, '<button class="btn pri" data-save>Speichern</button>', () => on('[data-save]', async () => {
    const goal = Math.round(nval('wgoal') || 0), x = Math.round(nval('wextra') || 0), start = val('wstart'); need1(goal >= 1 && goal <= 365, 'Das Ziel muss zwischen 1 und 365 liegen'); need1(x >= 0 && x <= 365, 'Bitte 0 bis 365 Tage nachtragen');
    await setKv('water', { goal, start, extra: { ...(w.extra || {}), [C.waterSeason(today(), start).from]: x } }); close(); render();
  }));
}
async function openImport() {
  const key = secrets().icu;
  sheet('Training holen', `<div class="note"><b>Garmin-Datei</b><p>In Garmin Connect die Aktivität öffnen und „Original exportieren“ wählen. Auch .tcx und .gpx gehen.</p><label class="btn" style="margin-top:8px">Datei wählen<input type="file" multiple accept=".fit,.zip,.tcx,.gpx,application/octet-stream,application/zip" data-fit></label></div>
    <div class="note"><b>Vakaros Analyse</b><div id="vak">Sucht Sessions …</div></div>
    <div class="note"><b>Intervals.icu</b>${key ? `<p>Neue Aktivitäten kommen beim Öffnen der App von selbst. Hier holst du ältere oder sendest die geplanten Einheiten der nächsten 14 Tage.</p>${field('Zeitraum', icuRange())}<div class="row" style="margin-top:8px"><button class="btn" data-get>Holen</button><button class="btn" data-push>Geplantes senden</button></div>` : '<p>Verbindet Garmin automatisch. <button class="link" data-set>Schlüssel eintragen</button></p>'}</div>`, '', () => {
    dlg.querySelector('[data-fit]').onchange = async (e) => { const fs = [...e.target.files], l = [], bad = []; for (const f of fs) { try { l.push(...await L.fromFitness(f)); } catch (x) { console.warn(x); bad.push(f.name); } } const m = l.length ? await takeIn(l).catch((x) => x.message) : ''; if (l.length) { st.week = C.monday(l[0].date); close(); render(); } toast([m, bad.length && `Nicht lesbar: ${bad.join(', ')}`].filter(Boolean).join(' · ')); };
    on('[data-set]', icuSheet);
    on('[data-get]', (_, b) => icuFetch(b));
    on('[data-push]', (_, b) => icuSend(b));
  });
  const g = sheetGen, l = await L.vakarosSessions(); if (g !== sheetGen) return; const el = $('#vak');
  if (!l?.length) { el.innerHTML = `<p>${l ? 'In diesem Browser sind keine Sessions der letzten 60 Tage.' : 'Die Sessions sind gerade nicht lesbar.'} Liegen beide Apps einzeln auf dem Home-Bildschirm, nimm stattdessen die Garmin-Datei.</p>`; return; }
  const have = new Set(all('workouts').map((w) => w.ext));
  el.innerHTML = `<p>Nur deine eigenen Sessions anhaken, nicht die anderer Boote.</p>${l.map((v, i) => `<label class="chk"><input type="checkbox" data-v="${i}"${have.has(v.ext) ? ' disabled checked' : ''}><span>${esc(v.name)} <span class="muted small">${dShort(C.iso(v.start))} · ${dur(v.min)}${v.kcal ? ` · ${v.kcal} kcal` : ''}${v.boat ? ` · ${esc(v.boat)}` : ''}</span></span></label>`).join('')}<button class="btn" data-tv>Übernehmen</button>`;
  on('[data-tv]', async () => { const v = [...el.querySelectorAll('[data-v]:checked:not(:disabled)')].map((c) => l[+c.dataset.v]), p = v.map(L.fromVakaros); need1(p.length, 'Noch nichts angehakt'); const m = await takeIn(p); await setKv('myBoats', [...new Set([...kv('myBoats', []), ...v.map((x) => x.boat).filter(Boolean)])]); await vakAuto(true); close(); render(); toast(m); });
}

// ================= Verlauf =================
// Fitness-Kurve wie bei Intervals.icu, mit Blick auf die nächsten zwei Wochen
const fitRead = (p) => { const z = C.zoneOf(Math.round(p.form)); return `<div class="fitr"><span class="muted">${p.date === today() ? 'Heute' : dShort(p.date)}${p.date > today() ? '<br><span class="small">nach Plan</span>' : ''}</span>${[['Fitness', p.fit, '--s1'], ['Ermüdung', p.fat, '--s2'], ['Form', p.form, '--fg']].map(([n, v, c]) => `<span><i style="background:var(${c})"></i>${n}<br><b>${de(Math.round(v) || 0)}</b></span>`).join('')}</div><p class="small"><i class="zdot" style="background:var(${z[2]})"></i><b>${z[1]}:</b> ${z[3]}</p>`; };
function fitCard() {
  const n = st.fit, t = today(), all_ = all('workouts'), done = all_.filter(C.isDone).map((w) => w.date).sort(); if (!done.length) return '<section class="card"><h2>Fitness und Form</h2><p class="muted">Erscheint, sobald Trainings erledigt sind. Alte Trainings holst du unter „Training“ → „Training holen“.</p></section>';
  const pts = C.formCurve(all_, C.addDays(t, 1 - n), C.addDays(t, 14)), now = pts.find((p) => p.date === t), own = all_.filter((w) => w.done && !(w.done.tl > 0) && w.date >= pts[0].date).length;
  return `<section class="card fitc"><div class="row"><h2 class="grow" style="min-width:150px">Fitness und Form</h2><div class="seg">${[[42, '6 Wo.'], [91, '3 Mon.'], [182, '6 Mon.'], [365, '1 Jahr']].map(([k, l]) => `<button data-a="fitrng" data-n="${k}" aria-pressed="${k === n}">${l}</button>`).join('')}</div></div>
    <div id="fitr" aria-live="polite">${fitRead(now)}</div>${formChart({ pts, today: t, zones: C.ZONES, narrow: innerWidth < 700 })}
    <details><summary class="small muted">Was bedeutet das?</summary><p class="small"><b>Fitness</b> ist dein Training der letzten sechs Wochen, <b>Ermüdung</b> das der letzten Woche. <b>Form</b> ist der Unterschied. Tippe in die Kurve, um einen Tag abzulesen. Gestrichelt ist die Vorschau aus deinem Plan.</p><p class="small" style="margin-top:6px">${own ? `Bei ${own} ${own === 1 ? 'Training' : 'Trainings'} im Zeitraum ist die Belastung aus Dauer und Anstrengung geschätzt, der Rest kommt von Intervals.icu. ` : ''}Die Zahlen können deshalb leicht von Intervals.icu abweichen. Die Kurve kennt weder Schlaf noch Schule oder Stress. Wie du dich fühlst, zählt mehr.${C.daysBetween(done[0], t) < 42 ? ' Aussagekräftig wird sie nach etwa sechs Wochen mit Training.' : ''}</p></details>
    <details><summary class="small muted">Zahlen anzeigen</summary><div class="scroll"><table><thead><tr><th>Tag</th><th>Fitness</th><th>Ermüdung</th><th>Form</th><th>Bereich</th></tr></thead><tbody>${pts.filter((p, i) => n <= 42 || (pts.length - 1 - i) % 7 === 0).map((p) => `<tr><td>${dShort(p.date)}</td><td>${de(Math.round(p.fit))}</td><td>${de(Math.round(p.fat))}</td><td>${de(Math.round(p.form) || 0)}</td><td>${C.zoneOf(Math.round(p.form))[1]}</td></tr>`).join('')}</tbody></table></div></details></section>`;
}
function sailHist(days) { // Werte aus der Analyse, ohne Trainingsvorschlag
  const l = all('workouts').filter((w) => w.done?.sail && w.date >= days[0] && w.date <= days.at(-1)); if (!l.length) return '';
  const v = (k, f = (x) => x) => days.map((d) => { const x = l.filter((w) => w.date === d && Number.isFinite(w.done.sail[k])).map((w) => f(w.done.sail[k])); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; }), loss = v('tackLoss'), up = v('vmgUp', (x) => Math.abs(x));
  return `<section class="card"><h2>Segeln, aus der Analyse</h2>${loss.some((x) => x != null) ? `<h3>Verlust je Wende</h3>${chart({ title: 'Verlust je Wende', dates: days, unit: 'm', dec: 1, series: [{ name: 'Verlust je Wende', color: '--s1', type: 'line', join: true, v: loss }] })}` : ''}${up.some((x) => x != null) ? `<h3 style="margin-top:10px">Höhe machen (VMG)</h3>${chart({ title: 'VMG am Wind', dates: days, unit: 'kn', dec: 1, zero: false, series: [{ name: 'VMG am Wind', color: '--s2', type: 'line', join: true, v: up }] })}` : ''}<p class="muted small">Wind und Welle ändern die Werte stark. Vergleiche nur ähnliche Tage. <a href="../">Analyse öffnen</a></p></section>`;
}
function vHistory() {
  const n = st.range, days = range(n), inf = days.map(dayInfo), ok = inf.filter((x) => x.complete), p = person(today()), logged = inf.filter((x) => x.has), src = ok.length ? ok : logged;
  const avg = (f) => src.reduce((s, x) => s + f(x), 0) / (src.length || 1), ref = C.microRef(p, src.length ? avg((x) => x.n.kcal) : 2500), ea = C.eaStatus(inf.slice(-7));
  const form = C.formCurve(all('workouts'), days[0], days[n - 1]), F = (k) => days.map((d) => form.find((x) => x.date === d)?.[k] ?? null), B = (k) => days.map((d) => S.body.get(d)?.[k] ?? null);
  const labs = all('labs').sort((a, b) => b.date.localeCompare(a.date));
  const EA = { low: 'zu niedrig', watch: 'eher knapp', ok: 'in Ordnung', unknown: `noch offen, ${ea.n} von 4 nötigen vollständigen Tagen` }[ea.level];
  return `<div class="head"><div><h1>Verlauf</h1></div><div class="row"><div class="seg">${[7, 28, 90].map((x) => `<button data-a="rng" data-n="${x}" aria-pressed="${x === n}">${x} Tage</button>`).join('')}</div><button class="btn" data-a="csv">CSV</button></div></div>${eaNote()}
  ${fitCard()}
  <p class="muted small" style="margin:10px 4px">Schlaf, Müdigkeit und Ruhepuls stehen unter <button class="link" data-a="go" data-v="erholung">Erholung</button>.</p>
  <div class="cols"><div>
    <section class="card"><h2>${hideK() ? 'Kohlenhydrate' : 'Energie'}</h2>${hideK() ? chart({ title: 'Kohlenhydrate je Tag', dates: days, unit: 'g', series: [{ name: 'Gegessen', color: '--s1', type: 'bar', v: inf.map((x) => (x.has ? x.e.c : null)) }], band: inf.map((x) => x.n.cRange) }) : chart({ title: 'Energie je Tag', dates: days, unit: 'kcal', series: [{ name: 'Gegessen', color: '--s1', type: 'bar', v: inf.map((x) => (x.has ? x.e.kcal : null)) }], band: inf.map((x) => x.n.range) })}</section>
    <section class="card"><h2>Trainingsbelastung</h2>${chart({ title: 'Belastung je Tag', dates: days, series: [{ name: 'Belastung (Minuten × Anstrengung)', color: '--s2', type: 'bar', v: F('load') }] })}</section>
    ${sailHist(days)}
    ${B('weight').some(Boolean) ? `<section class="card"><h2>Gewicht</h2>${chart({ title: 'Gewicht', dates: days, unit: 'kg', dec: 1, zero: false, series: [{ name: 'Gewicht', color: '--s1', type: 'line', join: true, v: B('weight') }] })}${p.age < 18 ? '<p class="muted small">Im Wachstum ist Zunehmen normal und richtig.</p>' : ''}</section>` : ''}
  </div><div>
    <section class="card"><h2>Durchschnitt am Tag</h2>${src.length ? `<p class="muted small">Aus ${src.length} ${ok.length ? 'vollständig erfassten' : 'teilweise erfassten'} Tagen</p><table><tbody>${hideK() ? '' : `<tr><td>Energie</td><td>${de(r10(avg((x) => x.e.kcal)))} kcal</td><td class="muted">Bedarf ${de(r10(avg((x) => x.n.kcal)))}</td></tr>`}${['c', 'p', 'f'].map((k) => `<tr><td>${C.NUTR[k][0]}</td><td>${de(avg((x) => x.e[k]))} g</td><td class="muted">${de(avg((x) => x.e[k]) / p.weight, 1)} g je kg</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Noch keine Mahlzeiten in diesem Zeitraum.</p>'}
      <p style="margin-top:10px"><b>Energie neben dem Training:</b> ${EA}</p>${ea.mean && !hideK() ? `<p class="muted small">Energieverfügbarkeit etwa ${de(ea.mean)} kcal je kg fettfreie Masse (7 Tage). Unter 30 gilt bei Erwachsenen als kritisch, ab 45 als gut; bei Jugendlichen eher höher ansetzen.${C.leanMass(p).measured ? '' : ' Die fettfreie Masse ist geschätzt.'}</p>` : ''}</section>
    <section class="card"><h2>Alle Nährstoffe</h2>${microTable(src, ref, ['fib', ...C.MICROS])}</section>
    <section class="card"><div class="row"><h2 class="grow">Blutwerte</h2><button class="btn sm" data-a="lab">＋ Wert</button></div>${labs.length ? `<table><tbody>${labs.map((l) => `<tr><td>${esc(l.name)}<br><span class="muted small">${l.date.split('-').reverse().join('.')}</span></td><td>${de(l.value, 2)} ${esc(l.unit)}${l.lo != null || l.hi != null ? `<br><span class="muted small">Labor: ${l.lo != null ? de(l.lo, 2) : ''}–${l.hi != null ? de(l.hi, 2) : ''}</span>` : ''}</td><td>${(l.lo != null && l.value < l.lo) ? '↓ unter' : (l.hi != null && l.value > l.hi) ? '↑ über' : ''}</td><td><button class="btn sq" data-a="lab" data-id="${esc(l.id)}" aria-label="${esc(l.name)} bearbeiten">✎</button></td></tr>`).join('')}</tbody></table><p class="muted small">Beurteilen sollte das die Ärztin oder der Arzt.</p>` : '<p class="muted">Zum Beispiel Ferritin, Hämoglobin oder Vitamin D vom Arzt.</p>'}</section>
  </div></div>`;
}
function openLab(l) {
  const n = l || { date: today() };
  sheet('Blutwert', `${field('Wert', inp('name', n.name, 'list="lab-l"'))}<datalist id="lab-l"><option>Ferritin<option>Hämoglobin<option>Vitamin D (25-OH)<option>Vitamin B12<option>Transferrinsättigung<option>CRP</datalist><div class="g2">${field('Ergebnis', numI('value', n.value))}${field('Einheit', inp('unit', n.unit, 'placeholder="z. B. µg/l"'))}${field('Labor-Bereich von', numI('lo', n.lo))}${field('bis', numI('hi', n.hi))}${field('Datum', inp('date', n.date, 'type="date"'))}</div>`, `<button class="btn pri" data-save>Speichern</button>${l ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    on('[data-save]', async () => { need1(val('name') && nval('value') != null && val('date'), 'Bitte Name, Ergebnis und Datum eingeben'); await put('labs', { ...n, name: val('name'), value: nval('value'), unit: val('unit'), lo: nval('lo'), hi: nval('hi'), date: val('date') }); close(); render(); });
    on('[data-del]', async () => { await del('labs', n.id); close(); render(); });
  });
}
function openBody() {
  const b = body(st.date), five = (n, v, a, z) => sel(n, v || '', [['', '–'], [1, `1 – ${a}`], [2, '2'], [3, '3'], [4, '4'], [5, `5 – ${z}`]]);
  sheet(`Befinden, ${dShort(st.date)}`, `<div class="g2">${field('Schlaf (h)', numI('sleep', b.sleep))}${field('Müdigkeit', five('tired', b.tired, 'fit', 'sehr müde'))}${field('Muskelkater', five('sore', b.sore, 'keiner', 'stark'))}${field('Ruhepuls', numI('hr', b.hr))}${field('HRV (ms)', numI('hrv', b.hrv))}${field('Gewicht (kg)', numI('weight', b.weight), 'Freiwillig, einmal im Monat reicht')}</div>`, '<button class="btn pri" data-save>Speichern</button>', () => on('[data-save]', async () => {
    const w = nval('weight'), s = nval('sleep'); need1(w == null || (w > 15 && w < 250), 'Das Gewicht ist nicht möglich'); need1(s == null || (s >= 0 && s <= 24), 'Die Schlafdauer ist nicht möglich');
    await put('body', { ...b, sleep: s, tired: nval('tired'), sore: nval('sore'), hr: nval('hr'), hrv: nval('hrv'), weight: w }); close(); render();
  }));
}

// ================= Küche =================
const menu = () => kv('menu', {}), menuSet = () => ({ kinds: [2], persons: 1, ...kv('menuSet', {}) }), shop = () => ({ ok: [], own: [], ...kv('shop', {}) });
const MT = ['07:30', '12:30', '19:00', '16:00'], ORDER = [0, 1, 3, 2]; // Reihenfolge am Tag
const kwDays = () => (st.kv === 'day' ? [st.kd] : Array.from({ length: 7 }, (_, i) => C.addDays(st.kw, i)));
function vKitchen() {
  const t = today(), s = menuSet(), m = menu(), days = kwDays(), open = days.filter((d) => d >= t), show = days.filter((d) => d >= t || m[d]), one = st.kv === 'day', kinds = ORDER.filter((k) => s.kinds.includes(k)), f = prefs(), list = K.shopping(m, open, s.persons), sh = shop(), spans = shopSpans(), fitN = K.resize(m, open, need).n;
  const free = open.some((d) => kinds.some((k) => !m[d]?.[k])), row = (d, k) => { const x = m[d]?.[k], mv = x && d >= t; return `<div class="drag slot"${d >= t ? ` data-cell="${d}|${k}"` : ''}>${mv ? `<button class="grip" data-a="dishmove" data-from="${d}|${k}" aria-label="${esc(x.name)} tauschen">${DOTS}</button>` : '<span class="gap"></span>'}<button class="wk" data-a="dish" data-d="${d}" data-k="${k}"><span class="muted small">${KINDS[k]}</span><br>${x ? `<b>${esc(x.name)}</b> <span class="muted small">${x.min ? `${x.min} min` : ''}</span>${K.fits(x, f) ? '' : '<br><span class="small">⚠️ passt nicht zu deinen Allergien oder Vorlieben</span>'}` : `<span class="muted">Gericht wählen</span>`}</button></div>`; };
  const items = K.GROUPS.map((g, i) => [g, list.filter((x) => x.group === i)]).filter(([, l]) => l.length);
  return `<div class="head"><div><h1>Küche</h1><p class="muted">${one ? dLong(st.kd) : `Essensplan ${dShort(days[0])} – ${dShort(days[6])}`}</p></div><div class="row"><div class="seg">${[['day', 'Tag'], ['week', 'Woche']].map(([k, n]) => `<button data-a="kview" data-n="${k}" aria-pressed="${st.kv === k}">${n}</button>`).join('')}</div><span class="row nowrap"><button class="btn sq" data-a="kw" data-n="-1" aria-label="${one ? 'Tag' : 'Woche'} zurück">‹</button><button class="btn" data-a="kw" data-n="0">${one ? 'Heute' : 'Diese Woche'}</button><button class="btn sq" data-a="kw" data-n="1" aria-label="${one ? 'Tag' : 'Woche'} vor">›</button></span></div></div>
  <div class="cols"><div>
    <section class="card"><div class="row"><h2 class="grow">Essensplan</h2><button class="btn sm" data-a="menuset">Einstellen</button></div><p class="muted small">Die Gerichte passen zu deinem Training: an harten Tagen und rund um Wettkämpfe gibt es mehr Kohlenhydrate.${Object.keys(m).some((d) => d >= t) ? ' Zum Tauschen ein Gericht an den Punkten auf einen anderen Tag ziehen oder die Punkte antippen.' : ''}</p>
      ${open.length && free ? '<button class="btn pri" data-a="menufill" style="margin:10px 0">' + (one ? 'Diesen Tag füllen' : 'Freie Tage füllen') + '</button>' : ''}
      ${fitN ? `<div class="note"><p>Training oder Wettkämpfe haben sich geändert. ${fitN === 1 ? 'Eine Portion passt' : `${fitN} Portionen passen`} nicht mehr zum Tag.</p><button class="btn sm" data-a="menufit" style="margin-top:8px">Portionen anpassen</button></div>` : ''}
      ${show.length ? '' : `<p class="muted">${one ? 'An diesem Tag' : 'In dieser Woche'} war nichts geplant.</p>`}<div class="list">${show.map((d) => `<div class="mday${d === t ? ' today' : ''}"${d >= t ? ` data-day="${d}"` : ''}>${one ? `<p class="muted small">${need(d).corridor.label}</p>` : `<button class="dayb" data-a="kday" data-d="${d}" aria-label="${dLong(d)} planen"><b>${dShort(d)}</b> <span class="muted small">${need(d).corridor.label}</span><span aria-hidden="true">›</span></button>`}${d >= t ? rtip(d) : ''}${[...new Set([...(one ? ORDER : kinds), ...ORDER.filter((k) => m[d]?.[k])])].filter((k) => d >= t || m[d][k]).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map((k) => row(d, k)).join('')}</div>`).join('')}</div></section>
  </div><div>
    <section class="card" id="shop"><div class="row"><h2 class="grow">Einkaufsliste</h2>${list.length || sh.own.length ? '<button class="btn sm" data-a="shopshare">Teilen</button>' : ''}</div>
      ${list.length ? `<p class="muted small">Aus dem Essensplan${one ? ` für ${st.kd === t ? 'heute' : dShort(st.kd)}` : open.length < 7 ? ' ab heute' : ''}, für ${s.persons} ${s.persons === 1 ? 'Person' : 'Personen'}. Schau zuerst, was du noch da hast.</p>${items.map(([g, l]) => `<h3 style="margin-top:12px">${g}</h3>${l.map((x) => `<label class="chk"><input type="checkbox" data-c="shop" data-k="${esc(x.key)}"${K.bought(sh.ok, spans, x) ? ' checked' : ''}><span class="grow">${esc(x.name)}</span><span class="muted">${x.how}</span></label>`).join('')}`).join('')}` : `<p class="muted">${open.length ? 'Füllt sich, sobald Gerichte im Plan stehen.' : one ? 'Dieser Tag ist vorbei.' : 'Diese Woche ist vorbei.'}</p>`}
      ${sh.own.length ? `<h3 style="margin-top:12px">Selbst dazugeschrieben</h3>${sh.own.map((x) => `<div class="row nowrap"><label class="chk grow"><input type="checkbox" data-c="shopown" data-id="${esc(x.id)}"${x.ok ? ' checked' : ''}><span>${esc(x.t)}</span></label><button class="btn sq" data-a="shopdel" data-id="${esc(x.id)}" aria-label="${esc(x.t)} löschen">✕</button></div>`).join('')}` : ''}
      <div class="row nowrap" style="margin-top:10px"><input id="shopin" class="grow" maxlength="80" aria-label="Etwas dazuschreiben" placeholder="Etwas dazuschreiben"><button class="btn" data-a="shopadd">＋</button></div></section>
    <section class="card"><h2>Rezepte</h2><div class="list"><button class="wk" data-a="ideasnow"><b>Was kann ich jetzt essen?</b><br><span class="muted small">Ideen passend zu heute</span></button><button class="wk" data-a="recipes"><b>Meine Rezepte</b><br><span class="muted small">${S.recipes.size} gespeichert</span></button></div></section>
  </div></div>`;
}
const whenOf = (d, k) => raceWhen(phaseOf(d)?.phase, k) || trainNear(k, d, MT[k])[0];
const goOf = (d, k) => (k === 1 || k === 3) && evOn(d).some((e) => P.typeOf(e) === 'travel'), goTag = (d, r) => (r.go && evOn(d).some((e) => P.typeOf(e) === 'travel') ? ' · 🥪 zum Mitnehmen' : '');
const RTIP = { eve: '🍝 Viele Kohlenhydrate, abends leicht und fettarm. Nichts Neues ausprobieren.', race: '🏁 Essen für zwischen den Rennen steht unter „Wettkampf“.', after: '😌 Auffüllen und erholen.' };
const rtip = (d) => { const x = phaseOf(d); return `${x ? `<p class="small">${RTIP[x.phase]}</p>` : ''}${goOf(d, 1) ? '<p class="small">🚐 Reisetag: Mittagessen und Snacks am besten zum Mitnehmen. Trinkflasche einpacken.</p>' : ''}`; };
async function menuFit() { const r = K.resize(menu(), kwDays().filter((d) => d >= today()), need); await setKv('menu', r.menu); render(); toast(`${r.n} ${r.n === 1 ? 'Portion' : 'Portionen'} angepasst`); }
async function menuFill() {
  const t = today(), r = K.fillMenu({ menu: K.prune(menu(), t), days: kwDays().filter((d) => d >= t), kinds: menuSet().kinds, needOf: need, whenOf, goOf, prefs: prefs() });
  need1(r.n, 'Dafür passt kein festes Rezept. Ändere die Vorlieben oder wähle selbst.'); await setKv('menu', r.menu); render(); toast(`${r.n} ${r.n === 1 ? 'Gericht' : 'Gerichte'} geplant`);
}
function menuSetup(then) {
  const s = menuSet();
  sheet('Essensplan einstellen', `<fieldset class="tags"><legend>Welche Mahlzeiten planen?</legend>${ORDER.map((k) => `<label class="chk"><input type="checkbox" data-mk="${k}"${s.kinds.includes(k) ? ' checked' : ''}> ${KINDS[k]}</label>`).join('')}</fieldset>${field('Einkaufen für wie viele Personen?', numI('persons', s.persons), 'Gerechnet wird für alle mit deiner Portion. Wer weniger trainiert, braucht oft weniger.')}${prefsHtml(prefs())}`, `<button class="btn pri" data-save>${then ? 'Speichern und planen' : 'Speichern'}</button>`, () => on('[data-save]', async () => {
    const kinds = [...dlg.querySelectorAll('[data-mk]:checked')].map((x) => +x.dataset.mk), persons = Math.round(nval('persons') || 0); need1(kinds.length, 'Bitte mindestens eine Mahlzeit wählen'); need1(persons >= 1 && persons <= 20, 'Bitte 1 bis 20 Personen angeben');
    await setKv('food', readPrefs()); await setKv('menuSet', { kinds, persons }); close(); if (then) await menuFill(); else render();
  }));
}
async function swapDish(a, b) { const m = menu(), had = m[b[0]]?.[b[1]]; await setKv('menu', K.swap(m, a, b, need)); render(); toast(had ? 'Getauscht' : `Verschoben auf ${dShort(b[0])}`); }
const cellOf = (s) => { const [d, k] = s.split('|'); return [d, +k]; };
async function dropDish(from, t) { const a = cellOf(from), b = t.dataset.cell ? cellOf(t.dataset.cell) : [t.dataset.day], to = K.dropAt(a, ...b); if (to) await swapDish(a, to); }
function dishMove(btn) {
  if (Date.now() - dragged < 400) return; const a = cellOf(btn.dataset.from), m = menu(), t = today(), days = [...new Set([...Array.from({ length: 7 }, (_, i) => C.addDays(t, i)), ...kwDays()])].filter((d) => d >= t).sort();
  const to = [...([1, 2].includes(a[1]) ? [[a[0], 3 - a[1]]] : []), ...days.filter((d) => d !== a[0]).map((d) => [d, a[1]])];
  sheet('Tauschen mit', `<p class="muted">${esc(m[a[0]]?.[a[1]]?.name)}, ${dShort(a[0])}</p><div class="list">${to.map(([d, k], i) => `<button class="wk" data-to="${i}"><b>${dShort(d)}, ${KINDS[k]}</b><br><span class="muted small">${m[d]?.[k] ? esc(m[d][k].name) : 'noch frei'}</span></button>`).join('')}</div>`, '', () => on('[data-to]', async (_, b) => { close(); await swapDish(a, to[+b.dataset.to]); }));
}
async function setDish(d, k, x) { const m = K.prune(menu(), today()); m[d] = { ...m[d] }; if (x) m[d][k] = x; else delete m[d][k]; if (!Object.keys(m[d]).length) delete m[d]; await setKv('menu', m); }
function dishSheet(b) {
  const d = b.dataset.d, k = +b.dataset.k, x = menu()[d]?.[k]; if (!x) return dishPick(d, k);
  const t = C.total(x.items), ok = K.fits(x, prefs()), kept = all('recipes').some((r) => r.name === x.name);
  sheet(x.name, `<p class="muted">${KINDS[k]}, ${dShort(d)}${x.min ? ` · ${x.min} min` : ''} · 1 Portion · ${sumText(t)}</p>${ok ? '' : '<p class="note bad"><b>Passt nicht zu deinen Allergien oder Vorlieben.</b> Wähle lieber ein anderes Gericht.</p>'}${goOf(d, 1) && isGo(x.name) ? '<p class="note"><b>Zum Mitnehmen:</b> am besten in einer Kühltasche. Was mit Fleisch, Fisch, Ei oder Milchprodukten mehrere Stunden warm lag, nicht mehr essen.</p>' : ''}<h3 style="margin:14px 0 4px">Zutaten</h3><table><tbody>${x.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="right">${de(i.g)} g</td></tr>`).join('')}</tbody></table>${x.steps?.length ? `<h3 style="margin:14px 0 4px">So geht’s</h3><ol>${x.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}<p class="muted small">${x.allergens?.length ? `Enthält: ${x.allergens.map((a) => ALLERGENS[a]).join(', ')}. ` : ''}Bei Allergien immer die Packungen prüfen.</p>`,
    `${d <= today() ? '<button class="btn pri" data-eat>Gegessen, eintragen</button>' : ''}<button class="btn" data-keep${kept ? ' disabled' : ''}>${kept ? '✓ Gespeichert' : 'Gericht speichern'}</button><button class="btn" data-other>Anderes Gericht</button><button class="btn bad" data-del>Entfernen</button>`, () => {
      on('[data-eat]', () => { draft = { date: d, time: d === today() ? defTime(k) : MT[k], kind: k, title: x.name, items: structuredClone(x.items), q: '' }; mealSheet(); });
      on('[data-keep]', async (_, b) => { b.disabled = true; await put('recipes', { name: x.name, portions: 1, cooked: null, items: structuredClone(x.items), steps: x.steps || [], min: x.min, allergens: x.allergens }); b.textContent = '✓ Gespeichert'; render(); toast('Unter „Meine Rezepte“ gespeichert'); });
      on('[data-other]', () => dishPick(d, k)); on('[data-del]', async () => { await setDish(d, k, null); close(); render(); });
    });
}
function dishPick(d, k) {
  const n = need(d), l = suggest({ kind: k, target: mealTarget(n, { kcal: 0, p: 0, c: 0, f: 0 }, k), when: whenOf(d, k), prefs: prefs(), go: goOf(d, k) }), own = all('recipes').sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const mine = own.map((r) => { const f = Math.max(1, r.portions || 1); return { own: true, name: r.name, min: r.min, steps: r.steps, allergens: r.allergens, items: r.items.map((i) => ({ ...i, g: Math.max(1, Math.round(i.g / f)) })) }; });
  sheet(`${KINDS[k]}, ${dShort(d)}`, `${kv('food') ? '' : '<p class="note">Du hast noch keine Allergien und Vorlieben eingetragen. Das geht unter „Einstellen“.</p>'}${mine.length ? `<h3>Meine Rezepte</h3><p class="muted small">Bitte bei Allergien selbst prüfen, vor allem wenn du ein Rezept geändert hast.</p><div class="list">${mine.map((r, i) => `<button class="wk" data-own="${i}"><b>${esc(r.name)}</b>${K.fits(r, prefs()) ? '' : '<br><span class="small">⚠️ passt nicht zu deinen Allergien</span>'}</button>`).join('')}</div>` : ''}<h3 style="margin-top:14px">Passt zum Tag <span class="muted small">${n.corridor.label}</span></h3>${l.length ? `<div class="list">${l.map((x, i) => ideaCard(x.r, i, x.sum, goTag(d, x.r))).join('')}</div>` : '<p class="note">Dafür passt kein festes Rezept.</p>'}`, '', () => {
    const take = async (x) => { await setDish(d, k, x); close(); render(); }; on('[data-r]', (_, b) => { const x = l[+b.dataset.r]; return take(K.entry(x.r, x.scale)); }); on('[data-own]', (_, b) => take(mine[+b.dataset.own]));
  });
}
async function shopAdd() { const t = $('#shopin').value.trim(); if (!t) return; const s = shop(); await setKv('shop', { ...s, own: [...s.own, { id: uid(), t }].slice(-100) }); render(); $('#shopin').focus(); }
const shopSpans = () => (st.kv === 'day' ? [`t${st.kd}`, `w${C.monday(st.kd)}`] : [`w${st.kw}`]), shopList = () => K.shopping(menu(), kwDays().filter((d) => d >= today()), menuSet().persons); // Haken aus der Wochenansicht gelten auch am Tag
async function shopShare() { // nur, was noch fehlt
  const s = shop(), l = [...shopList().filter((x) => !K.bought(s.ok, shopSpans(), x)).map((x) => `- ${x.name}: ${x.how}`), ...s.own.filter((x) => !x.ok).map((x) => `- ${x.t}`)]; need1(l.length, 'Alles ist schon abgehakt');
  const text = `Einkaufsliste\n${l.join('\n')}`; if (navigator.share) { try { await navigator.share({ text }); } catch (e) { if (e.name !== 'AbortError') throw e; } return; } await navigator.clipboard.writeText(text); toast('Einkaufsliste kopiert');
}

// ================= To-dos =================
const todos = () => kv('todos', []), nowIso = () => `${today()}T${nowT()}`, todoList = () => T.sorted(todos(), all('workouts'), nowIso());
const setTodo = (id, x) => setKv('todos', todos().map((t) => (t.id === id ? { ...t, ...x } : t)));
function dueText({ x, d }) {
  const day = d && (d.date === today() ? 'heute' : d.date === C.addDays(today(), 1) ? 'morgen' : dShort(d.date)), at = d ? `${day}${d.time ? `, ${d.time}` : ''}` : '';
  return !x.by ? 'ohne Frist' : x.by.train != null ? `bis ${T.trainName(x)}${d ? ` (${at})` : ', noch keins geplant'}` : `bis ${at}`;
}
const todoRow = (o) => `<div class="row nowrap todo${o.g === 'over' ? ' over' : ''}"><input type="checkbox" data-c="todo" data-id="${esc(o.x.id)}" aria-label="${esc(o.x.t)} erledigt"><button class="wk grow" data-a="todo" data-id="${esc(o.x.id)}"><b>${esc(o.x.t)}</b><br><span class="muted small">${o.g === 'over' ? '<b>überfällig</b> · ' : ''}${esc(dueText(o))}</span></button></div>`;
function todoCard() {
  const l = todoList(), soon = l.filter((o) => ['over', 'today', 'tom'].includes(o.g)), show = soon.slice(0, 5); if (!show.length) return '';
  return `<section class="card" id="todoc"><div class="row"><h2 class="grow">To-dos</h2><button class="btn sm" data-a="todo">＋ To-do</button></div>${show.map(todoRow).join('')}${l.length > show.length ? `<button class="link small" data-a="go" data-v="todos">Alle ${l.length} ansehen</button>` : ''}</section>`;
}
function vTodos() {
  const l = todoList(), done = todos().filter((x) => x.done).sort((a, b) => (a.done < b.done ? 1 : -1));
  return `<div class="head"><div><h1>To-dos</h1><p class="muted">${l.length ? `${l.length} offen` : 'Alles erledigt'}</p></div><button class="btn pri" data-a="todo">＋ To-do</button></div>
  ${l.length ? Object.entries(T.GROUPS).map(([g, t]) => { const r = l.filter((o) => o.g === g); return r.length ? `<section class="card"><h2>${t}</h2>${r.map(todoRow).join('')}</section>` : ''; }).join('') : `<section class="card"><p>${done.length ? 'Gerade ist nichts offen. 👍' : 'Schreib auf, was du noch erledigen willst, und bis wann. Zum Beispiel „Trinkflasche füllen“ bis morgen früh oder „Neue Schot besorgen“ bis zum nächsten Segeln.'}</p></section>`}
  ${done.length ? `<section class="card"><details><summary>Erledigt (${done.length})</summary>${done.slice(0, 30).map((x) => `<label class="chk"><input type="checkbox" data-c="todo" data-id="${esc(x.id)}" checked><span class="muted"><s>${esc(x.t)}</s></span></label>`).join('')}<button class="btn sm" data-a="todoclear">Erledigte löschen</button></details></section>` : ''}
  <p class="muted small" style="margin:10px 4px">Die App schickt keine Erinnerung aufs Handy. Was bald fällig ist, steht auch unter „Heute“.</p>`;
}
function todoSheet(x) {
  const by = x?.by, w = !x ? 'morn' : !by ? 'none' : by.train != null ? (by.train ? 'sail' : 'train') : 'pick', sails = prof().sport === 'sail' || w === 'sail' || all('workouts').some((y) => y.sport === 'sail');
  sheet(x ? 'To-do ändern' : 'Neues To-do', `${field('Was?', inp('tt', x?.t, 'maxlength="160" autocomplete="off" placeholder="z. B. Trinkflasche füllen"'))}${field('Bis wann?', sel('tw', w, T.WHEN.filter(([k]) => k !== 'sail' || sails)))}<div class="g2" id="tpick">${field('Tag', inp('td', by?.date || today(), 'type="date"'))}${field('Uhrzeit (freiwillig)', inp('th', by?.time, 'type="time"'))}</div><p class="muted small" id="tinfo"></p>`, `<button class="btn pri" data-save>Speichern</button>${x ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    const s = dlg.querySelector('[name=tw]'), at = (k) => (x && x.by?.train != null && k === w ? x.at : nowIso()), show = () => { const k = s.value; $('#tpick').hidden = k !== 'pick'; if (!['train', 'sail'].includes(k)) { $('#tinfo').textContent = ''; return; } const n = T.nextTrain(at(k), all('workouts'), k === 'sail' ? 'sail' : ''); $('#tinfo').textContent = n ? `Das ist gerade: ${n.title || C.SPORTS[n.sport][0]}, ${dShort(n.date)}${n.time ? `, ${n.time}` : ''}. Verschiebt es sich, wandert die Frist mit.` : 'Dafür ist noch nichts geplant. Sobald ein Training im Plan steht, gilt dessen Tag.'; }; s.onchange = show; show();
    on('[data-save]', async () => {
      const t = val('tt'), k = val('tw'); need1(t, 'Bitte schreib auf, was du erledigen willst'); need1(k !== 'pick' || val('td'), 'Bitte einen Tag wählen');
      const y = { id: x?.id || uid(), t, at: at(k), by: T.byOf(k, today(), val('td'), val('th')), ...(x?.done ? { done: x.done } : {}) }; await setKv('todos', x ? todos().map((z) => (z.id === y.id ? y : z)) : [...todos(), y]); close(); render(); toast('Gespeichert');
    });
    on('[data-del]', async () => { if (!confirm('To-do löschen?')) return; await setKv('todos', todos().filter((z) => z.id !== x.id)); close(); render(); });
  });
}

// ================= Wettkampf =================
const races = () => evs().filter((e) => P.typeOf(e) === 'race' && P.endOf(e) >= today()), curRace = () => races().find((e) => e.id === st.race) || races()[0];
const raceSet = (e) => ({ ...RACE, ...kv('race', {})[e.id] }), saveRace = (e, x) => setKv('race', { ...kv('race', {}), [e.id]: { ...kv('race', {})[e.id], ...x, at: { ...kv('race', {})[e.id]?.at, ...Object.fromEntries(Object.keys(x).map((k) => [k, Date.now()])) } } });
// Packliste: eine gemeinsame für alle Termine, dazu je Termin Haken und Abweichungen. Steht im Reiter Wettkampf und im Kalender am Packtag.
const packAll = () => kv('packList') || packList(prof().sport || 'sail'), packOf = (e) => packItems(packAll(), kv('race', {})[e.id]), packN = (e) => { const l = packOf(e); return `${l.filter((x) => x.ok).length} von ${l.length} eingepackt`; };
let packQ = Promise.resolve();
const packDo = (id, op, t, here) => { const p = packQ.then(async () => { const was = packAll(), r = packChange(was, kv('race', {}), id, op, t, here); if (r.list === was) return setKv('race', r.race); await setKv('packList', r.list); await setKv('race', r.race); }); packQ = p.catch(() => {}); return p; };
function packHtml(e) {
  const off = packOff(packAll(), kv('race', {})[e.id]);
  return `<div class="row"><p class="muted small grow" id="packn" aria-live="polite">${packN(e)}</p><button class="btn sm" data-p="edit">${st.pack ? 'Fertig' : 'Bearbeiten'}</button></div>
    ${packOf(e).map((x) => `<div class="row nowrap"><label class="chk grow"><input type="checkbox" data-p="tick" data-t="${esc(x.t)}"${x.ok ? ' checked' : ''}><span>${esc(x.t)}${x.own ? ' <span class="muted small">· nur hier</span>' : ''}</span></label>${st.pack ? `<button class="btn sq" data-p="del" data-t="${esc(x.t)}" aria-label="${esc(x.t)} löschen">✕</button>` : ''}</div>`).join('')}
    ${st.pack && off.length ? `<p class="muted small" style="margin-top:8px">Hier weggelassen:</p>${off.map((t) => `<div class="row nowrap"><span class="grow muted">${esc(t)}</span><button class="btn sq" data-p="back" data-t="${esc(t)}" aria-label="${esc(t)} wieder dazunehmen">＋</button></div>`).join('')}` : ''}
    <div class="row" style="margin-top:12px"><span class="small">Hinzufügen und Löschen gilt</span><div class="seg" role="group" aria-label="Wo gilt die Änderung?"><button data-p="all" aria-pressed="${!st.here}">für alle Listen</button><button data-p="here" aria-pressed="${!!st.here}">nur hier</button></div></div>
    <div class="row nowrap" style="margin-top:10px"><input id="packin" class="grow" maxlength="80" aria-label="Etwas dazuschreiben" placeholder="Etwas dazuschreiben"><button class="btn" data-p="add" aria-label="Hinzufügen">＋</button></div><p class="muted small" style="margin-top:8px">Haken gelten immer nur für diesen Termin.</p>`;
}
const packBox = (e) => `<div id="pack" data-pk="${esc(e.id)}">${packHtml(e)}</div>`;
async function packAct(b, op) {
  const box = b.closest('[data-pk]'), e = S.events.get(box.dataset.pk), t = b.dataset.t, draw = () => { const v = $('#packin', box).value; box.innerHTML = packHtml(e); $('#packin', box).value = v; }; if (!e) return;
  if (op === 'tick') { await packDo(e.id, op, t); $('#packn', box).textContent = packN(e); return; }
  if (op === 'edit') st.pack = !st.pack; else if (op === 'all' || op === 'here') st.here = op === 'here';
  else if (op === 'add') {
    const inp = $('#packin', box), x = inp.value.trim().replace(/\s+/g, ' '), low = (y) => y.toLowerCase(); if (!x) return inp.focus();
    const old = packOf(e).find((y) => low(y.t) === low(x)), off = packOff(packAll(), kv('race', {})[e.id]).find((y) => low(y) === low(x)); need1(!old || (old.own && !st.here), 'Das steht schon auf der Liste');
    await packDo(e.id, off ? 'back' : 'add', off || old?.t || x, st.here); inp.value = ''; draw(); return $('#packin', box).focus();
  } else await packDo(e.id, op, t, st.here);
  draw(); const f = op === 'del' || op === 'back' ? 'edit' : op; $(`[data-p=${f}]`, box)?.focus({ preventScroll: true });
}
const packHear = (el) => { el.addEventListener('click', async (ev) => { const b = ev.target.closest('button[data-p]'); if (b) try { await packAct(b, b.dataset.p); } catch (x) { fail(x); } }); el.addEventListener('change', async (ev) => { if (ev.target.dataset?.p === 'tick') try { await packAct(ev.target, 'tick'); } catch (x) { fail(x); } }); el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'packin') { ev.preventDefault(); $('[data-p=add]', ev.target.closest('[data-pk]')).click(); } }); };
packHear(main); packHear(dlg);
function packSheet(b) { const e = S.events.get(b.dataset.id); if (!e) return; st.pack = st.here = false; sheet('Packliste', `<p><b>${evIcon(e)} ${esc(evName(e))}</b> <span class="muted">ab ${dLong(e.date)}</span></p>${packBox(e)}`, '', null, () => render()); }
function raceTimes() {
  const e = curRace(), s = raceSet(e);
  sheet('Zeiten am Wettkampftag', `<div class="g2">${field('Erster Start', inp('rstart', s.start, 'type="time"'))}${field('Stunden vom ersten Start bis zurück', numI('rhours', s.hours))}</div><p class="muted small">Die Zeiten stehen meist in der Ausschreibung oder am Schwarzen Brett. Danach richten sich Frühstück und Verpflegung.</p>`, '<button class="btn pri" data-save>Speichern</button>', () => on('[data-save]', async () => { const start = val('rstart'), hours = nval('rhours'); need1(start, 'Bitte die Startzeit eingeben'); need1(hours > 0 && hours <= 14, 'Bitte 1 bis 14 Stunden angeben'); await saveRace(e, { start, hours }); close(); render(); }));
}
function vRace() {
  const l = races(), e = curRace(), t = today(); if (!e) return `<div class="head"><div><h1>Wettkampf</h1></div></div><section class="card"><p>Trag deinen nächsten Wettkampf ein. Dann siehst du hier Countdown, Wetter, einen Plan für Essen und Trinken und deine Packliste.</p><button class="btn pri" data-a="ev" data-t="race" style="margin-top:12px">＋ Wettkampf</button></section>`;
  const n = C.daysBetween(t, e.date), s = raceSet(e), sw = sweatNow(prof().sport), r = racePlan(person(e.date), { start: s.start, hours: s.hours, sweat: sw?.rate, prio: e.prio || 'C' }), g = (x) => `${x.join('–')} g`, days = Array.from({ length: Math.max(1, e.days || 1) }, (_, i) => C.addDays(e.date, i)), wx = days.map((d) => [d, wxDay(d)]).filter(([, x]) => x), eve = C.addDays(e.date, -1);
  const lit = (x) => x.map((v) => de(v / 1000, 1)).join('–') + ' l';
  return `<div class="head"><div><h1>Wettkampf</h1></div><div class="row">${l.length > 1 ? `<select data-c="race" aria-label="Wettkampf wählen" style="width:auto;max-width:260px">${l.slice(0, 20).map((x) => `<option value="${esc(x.id)}"${x === e ? ' selected' : ''}>${esc(evName(x))}, ${dShort(x.date)}</option>`).join('')}</select>` : ''}<button class="btn" data-a="ev" data-t="race">＋ Wettkampf</button></div></div>
  <div class="cols"><div>
    <section class="card"><div class="row"><h2 class="grow">🏁 ${esc(evName(e))}</h2><button class="btn sm" data-a="ev" data-id="${esc(e.id)}">Ändern</button></div><p><b class="big">${n > 1 ? `noch ${n} Tage` : n === 1 ? 'Morgen' : n === 0 ? 'Heute' : `Tag ${1 - n} von ${days.length}`}</b></p><p class="muted">${dLong(e.date)}${days.length > 1 ? ` bis ${dLong(P.endOf(e))}` : ''}${e.place ? ` · 📍 ${esc(e.place.name)}` : ''}</p>
      ${wx.length && e.place ? wx.map(([d, x]) => `<div class="row nowrap"><b class="small" style="min-width:74px">${dShort(d)}</b><div class="grow">${x}</div></div>`).join('') : `<p class="small" style="margin-top:8px">${e.place ? (n > 15 ? 'Das Wetter erscheint etwa zwei Wochen vorher.' : 'Das Wetter ist gerade nicht abrufbar.') : `<button class="link" data-a="ev" data-id="${esc(e.id)}">Ort für Wetter eintragen</button>`}</p>`}</section>
    <section class="card"><div class="row"><h2 class="grow">Essen und Trinken</h2><button class="btn sm" data-a="racetime">Zeiten ändern</button></div><p class="muted small">Erster Start ${s.start} Uhr, etwa ${de(s.hours, 1)} Stunden unterwegs</p>
      <dl class="fuel rf"><dt>Tag davor<br><span class="muted small">${dShort(eve)}</span></dt><dd>Über den Tag verteilt ${g(r.eve.c)} Kohlenhydrate: Nudeln, Reis, Kartoffeln, Brot. Nichts Neues ausprobieren, genug trinken, früh schlafen.</dd>
        <dt>Frühstück<br><span class="muted small">gegen ${r.morning.at}</span></dt><dd>${g(r.morning.c)} Kohlenhydrate, wenig Fett und Ballaststoffe, zum Beispiel Porridge mit Banane oder Brötchen mit Honig. Dazu ${r.morning.ml.join('–')} ml trinken.</dd>
        <dt>Kurz vorher<br><span class="muted small">gegen ${r.snack.at}</span></dt><dd>Kleiner Snack, wenn du magst: Banane oder ein paar Reiswaffeln.</dd>
        <dt>Zwischen den Rennen</dt><dd>${g(r.during.perH)} Kohlenhydrate je Stunde, zusammen ${g(r.during.c)}. Lieber oft kleine Mengen. Zu trinken etwa ${lit(r.during.ml)} einpacken${sw ? `, ${sweatSrc(sw)}` : ', bei Hitze eher mehr'}. Nicht mehr trinken, als du ausschwitzt.<br><span class="muted small">${FOODS.map(([f, c]) => `${f} ≈ ${c} g`).join(' · ')}</span></dd>
        <dt>Danach<br><span class="muted small">gegen ${r.after.at}</span></dt><dd>In der ersten Stunde ${g(r.after.c)} Kohlenhydrate und ${r.after.p} g Protein, später normal warm essen.${days.length > 1 ? ' Das ist wichtig, weil es am nächsten Tag weitergeht.' : ''}</dd></dl>
      <p class="muted small">Startwerte zum Ausprobieren im Training. Iss nur, was du kennst und verträgst.</p></section>
  </div><div>
    <section class="card"><h2>Packliste</h2><p class="small">🧳 Im Kalender am ${dShort(packDays(evs()).find((x) => x.e.id === e.id).date)}</p>${packBox(e)}</section>
  </div></div>`;
}

// ================= Erholung =================
function vRecovery() {
  const n = st.range, t = today(), days = range(n), B = (k) => days.map((d) => S.body.get(d)?.[k] ?? null), form = C.formCurve(all('workouts'), C.addDays(t, -89), t), ld = (d) => form.find((x) => x.date === d)?.load ?? null;
  const r = C.recovery(range(28).map((d) => ({ date: d, b: S.body.get(d), load: ld(d) })), person(t).age), lv = (d) => { const b = S.body.get(d); return b && C.checkDone(b) ? C.readiness(b).level : null; }, SY = { ok: '🟢', watch: '🟡', easy: '🟠', rest: '🔴' }, TX = { ok: 'alles gut', watch: 'achtgeben', easy: 'leichter', rest: 'Pause' }, cnt = days.map(lv).filter(Boolean);
  const tile = (name, x, f) => `<div><span class="muted small">${name}</span><br><b class="mid">${x.now == null ? '–' : f(x.now)}</b><br><span class="muted small">${x.now == null ? 'zu wenige Werte' : x.was == null ? 'letzte 7 Tage' : `davor ${f(x.was)}`}</span></div>`;
  return `<div class="head"><div><h1>Erholung</h1></div><div class="row"><div class="seg">${[7, 28, 90].map((x) => `<button data-a="rng" data-n="${x}" aria-pressed="${x === n}">${x} Tage</button>`).join('')}</div><button class="btn" data-a="bodynow">Heute eintragen</button></div></div>
  <section class="card"><h2>Die letzten 7 Tage</h2><div class="tiles">${tile('Schlaf', r.sleep, (v) => `${de(v, 1)} h`)}${tile('Müdigkeit', r.tired, (v) => `${de(v, 1)} von 5`)}${tile('Muskelkater', r.sore, (v) => `${de(v, 1)} von 5`)}${tile('Ruhepuls', r.hr, (v) => de(v))}</div>
    ${r.notes.map(([, x]) => `<p class="note" style="margin:10px 0 0">${x}</p>`).join('')}${r.notes.length > 1 ? '<p class="small" style="margin-top:8px">Mehrere Zeichen zusammen: Sprich mit deinem Trainer oder deinen Eltern darüber.</p>' : ''}<p class="muted small" style="margin-top:10px">„Davor“ ist der Schnitt der drei Wochen davor. Das ist ein Hinweis, keine Diagnose. Bei Schmerzen, Fieber oder wenn es nicht besser wird, geh zum Arzt.</p></section>
  <div class="cols" style="margin-top:12px"><div>
    <section class="card"><h2>Morgen-Check</h2>${cnt.length ? `${n <= 28 ? `<div class="amp">${days.map((d) => { const l = lv(d); return `<span role="img" aria-label="${dShort(d)}: ${l ? TX[l] : 'kein Check'}" title="${dShort(d)}: ${l ? TX[l] : 'kein Check'}">${l ? SY[l] : '<i>·</i>'}<small>${+d.slice(8)}.</small></span>`; }).join('')}</div>` : ''}<p class="small" style="margin-top:8px">${Object.keys(SY).map((k) => `${SY[k]} ${TX[k]} ${cnt.filter((x) => x === k).length}×`).join(' · ')}</p>` : '<p class="muted">Erscheint, sobald du unter „Heute“ den kurzen Check machst.</p>'}</section>
    <section class="card"><h2>Müdigkeit und Muskelkater</h2>${chart({ title: 'Müdigkeit und Muskelkater, 1 bis 5', dates: days, series: [{ name: 'Müdigkeit', color: '--s3', type: 'line', join: true, v: B('tired') }, { name: 'Muskelkater', color: '--s2', type: 'line', join: true, v: B('sore') }] })}<p class="muted small">1 ist gut, 5 ist viel.</p></section>
    ${hrCard(days)}
    <section class="card"><h2>Trainingsbelastung dazu</h2>${chart({ title: 'Belastung je Tag', dates: days, series: [{ name: 'Belastung', color: '--s1', type: 'bar', v: days.map(ld) }] })}</section>
  </div><div>
    <section class="card"><h2>Schlaf</h2>${chart({ title: 'Schlaf je Tag', dates: days, unit: 'h', dec: 1, series: [{ name: 'Schlaf', color: '--s3', type: 'bar', v: B('sleep') }] })}${B('sleep').some(Boolean) ? '' : '<p class="muted small">Die Stunden kommen von Intervals.icu oder du trägst sie mit „Heute eintragen“ ein.</p>'}</section>
    <section class="card"><h2>Ruhepuls</h2>${chart({ title: 'Ruhepuls', dates: days, unit: '/min', zero: false, series: [{ name: 'Ruhepuls', color: '--s4', type: 'line', join: true, v: B('hr') }] })}</section>
    ${B('hrv').some(Boolean) ? `<section class="card"><h2>Herzfrequenz-Variabilität (HRV)</h2>${chart({ title: 'HRV', dates: days, unit: 'ms', zero: false, series: [{ name: 'HRV', color: '--s1', type: 'line', join: true, v: B('hrv') }] })}</section>` : ''}
  </div></div>`;
}

// ================= Ziele =================
const bVal = (x) => `${de(x.value, 1)} ${C.UNITS[x.unit][0].split(',')[0]}`, dNum = (d) => d.split('-').reverse().map(Number).join('.');
function weekLook(mon) { // nur Fakten aus der Woche
  const t = today(), ws = all('workouts').filter((w) => w.date >= mon && w.date <= C.addDays(mon, 6)), s = C.weekStats(ws, mon), days = Array.from({ length: 7 }, (_, i) => C.addDays(mon, i)), b = days.map((d) => S.body.get(d)).filter(Boolean), sl = b.map((x) => x.sleep).filter(Boolean);
  return { s, water: new Set(ws.filter((w) => w.sport === 'sail' && w.done).map((w) => w.date)).size, sleep: sl.length >= 3 ? sl.reduce((a, x) => a + x, 0) / sl.length : null, full: b.filter((x) => x.complete).length, left: days.filter((d) => d >= t).length };
}
function vGoals() {
  const t = today(), mon = C.monday(t), gs = kv('goals', []), open = gs.filter((g) => !g.done).sort((a, b) => (a.by || '9').localeCompare(b.by || '9')), done = gs.filter((g) => g.done).sort((a, b) => b.done.localeCompare(a.done)), bl = C.bests(kv('best', [])), a = weekLook(C.addDays(mon, -7)), b = weekLook(mon), sails = prof().sport === 'sail' || all('workouts').some((x) => x.sport === 'sail');
  const cmp = [['Trainiert', dur(a.s.doneMin), dur(b.s.doneMin)], ['Geplant', dur(a.s.planMin), dur(b.s.planMin)], ['Einheiten erledigt', `${a.s.nDone} von ${a.s.n}`, `${b.s.nDone} von ${b.s.n}`], ...(sails ? [['Wassertage', a.water, b.water]] : []), ['Schlaf im Schnitt', a.sleep ? `${de(a.sleep, 1)} h` : '–', b.sleep ? `${de(b.sleep, 1)} h` : '–'], ['Essen ganz eingetragen', `${a.full} Tage`, `${b.full} Tage`]];
  return `<div class="head"><div><h1>Ziele</h1></div></div><div class="cols"><div>
    <section class="card"><div class="row"><h2 class="grow">Meine Ziele</h2><button class="btn sm" data-a="goal">＋ Ziel</button></div>${done.length ? `<p class="medal">${'🏅'.repeat(Math.min(10, done.length))} <span class="small">${done.length} ${done.length === 1 ? 'Ziel' : 'Ziele'} geschafft</span></p>` : ''}${open.map(goalCard).join('') || '<p class="muted">Was willst du in dieser Saison schaffen? Am besten etwas, das du selbst in der Hand hast, zum Beispiel „zweimal pro Woche Krafttraining“.</p>'}${done.length ? `<details><summary>Geschafft: ${done.length}</summary>${done.map(goalDone).join('')}</details>` : ''}</section>
    ${sails ? waterCard() : ''}
  </div><div>
    <section class="card"><h2>Wochenrückblick</h2><table><thead><tr><th></th><th>Letzte Woche</th><th>Diese Woche</th></tr></thead><tbody>${cmp.map((x) => `<tr><td>${x[0]}</td><td>${x[1]}</td><td>${x[2]}</td></tr>`).join('')}</tbody></table><p class="muted small">Mehr ist nicht immer besser. Leichte Wochen gehören dazu.</p></section>
    <section class="card" id="best"><div class="row"><h2 class="grow">Bestwerte</h2><button class="btn sm" data-a="best">＋ Wert</button></div>${bl.length ? `<div class="list">${bl.map((x) => `<button class="wk" data-a="bestlist" data-name="${esc(x.name)}" data-unit="${x.unit}"><b>${esc(x.name)}: ${bVal(x.best)}</b><br><span class="muted small">${dNum(x.best.date)}${x.best.note ? ` · ${esc(x.best.note)}` : ''}${x.list.length > 1 ? ` · Start ${bVal(x.first)}` : ''}</span></button>`).join('')}</div>` : '<p class="muted">Zum Beispiel Klimmzüge, Kniebeuge oder Unterarmstütz.</p>'}<p class="muted small" style="margin-top:8px">Saubere Technik geht vor. Schwere Versuche nur mit Trainer.</p></section>
  </div></div>`;
}
// Ein Ziel mit Fortschritt: das Boot segelt zur Zielflagge
const gState = (g) => C.goalState(g, { workouts: all('workouts'), events: all('events'), best: kv('best', []), today: today() });
const MOOD = {
  week: { done: ['🏆', 'Diese Woche geschafft!'], ahead: ['🚀', 'Stark, du bist fast immer dabei.'], track: ['👍', 'Gut dabei, bleib dran.'], behind: ['🌱', 'Ein kleineres Ziel passt vielleicht besser. Lieber wenig und regelmäßig.'], start: ['⛵', 'Los geht’s.'] },
  any: { done: ['🏆', 'Ziel erreicht!'], ahead: ['🚀', 'Du bist weiter als gedacht.'], track: ['👍', 'Guter Kurs, weiter so.'], behind: ['💪', 'Da geht noch was. Was wäre der nächste kleine Schritt?'], late: ['🧭', 'Der Termin ist vorbei. Setz dir einen neuen oder teil das Ziel auf.'], start: ['⛵', 'Leinen los, der erste Schritt zählt.'] },
};
function goalCard(g) {
  const t = today(), x = gState(g), week = g.kind === 'week', [ico, msg] = week && x.free && x.mood !== 'done' ? ['😌', 'Diese Woche ist Pause, sie zählt nicht.'] : MOOD[week ? 'week' : 'any'][x.mood], pct = Math.round(x.q * 100), unit = g.unit && C.UNITS[g.unit][0].split(',')[0];
  const info = week ? `${x.now} von ${g.n} in dieser Woche` : g.kind === 'best' ? (x.cur == null ? 'Noch kein Wert eingetragen' : `${de(x.cur, 1)} von ${de(g.target, 1)} ${unit}, Start ${de(x.start, 1)}`) : `${pct} % geschafft`;
  return `<article class="goal"><div class="row nowrap"><label class="chk grow"><input type="checkbox" data-c="goal" data-id="${esc(g.id)}"><span><b>${esc(g.text)}</b>${g.by ? `<br><span class="muted small">bis ${dNum(g.by)}${g.by >= t ? `, noch ${C.daysBetween(t, g.by)} Tage` : ''}</span>` : ''}</span></label><button class="btn sq" data-a="goal" data-id="${esc(g.id)}" aria-label="${esc(g.text)} bearbeiten">✎</button></div>
    <div class="voy" role="img" aria-label="${pct} Prozent"><div><i style="width:${pct}%"></i><span class="boat" style="left:${pct}%"><span>⛵</span></span></div><span aria-hidden="true">🏁</span></div>
    <p class="small"><b>${info}</b></p><p class="small">${ico} ${msg}</p>
    ${week ? (x.weeks.length ? `<div class="wks" role="img" aria-label="Geschafft in ${x.hits} von ${x.counted} Wochen">${x.weeks.map((w) => `<span title="Woche ab ${dShort(w.mon)}: ${w.n}×">${w.free ? '😌' : w.ok ? '⭐' : '·'}</span>`).join('')}</div><p class="muted small">Geschafft in ${x.hits} von ${x.counted} Wochen. Krankheit und Ferien zählen nicht.</p>` : '') : g.kind === 'best' ? `<button class="link small" data-a="best" data-name="${esc(g.name)}" data-unit="${g.unit}">Neuen Wert eintragen</button>` : `<div class="seg pcts" role="group" aria-label="Wie weit bist du?">${[0, 25, 50, 75, 100].map((n) => `<button data-a="gpct" data-id="${esc(g.id)}" data-n="${n}" aria-pressed="${pct === n}">${n} %</button>`).join('')}</div>`}</article>`;
}
const goalDone = (g) => `<div class="row nowrap"><label class="chk grow"><input type="checkbox" data-c="goal" data-id="${esc(g.id)}" checked><span>🏅 ${esc(g.text)}<br><span class="muted small">geschafft am ${dNum(g.done)}</span></span></label><button class="btn sq" data-a="goal" data-id="${esc(g.id)}" aria-label="${esc(g.text)} bearbeiten">✎</button></div>`;
async function setGoal(id, x) { await setKv('goals', kv('goals', []).map((g) => (g.id === id ? { ...g, ...x } : g))); render(); if (x.done) party('🏆', 'Ziel geschafft!'); }
// Kleine Feier; bei „Bewegung reduzieren“ ohne Konfetti
function party(ico, text) {
  document.querySelector('.party')?.remove(); const el = document.createElement('div'); el.className = 'party'; el.setAttribute('role', 'status');
  el.innerHTML = `${Array.from({ length: 28 }, (_, i) => `<i style="left:${(i * 37) % 100}%;background:var(--s${i % 4 + 1});animation-delay:${(i % 7) * 0.09}s;--x:${(i * 53) % 90 - 45}px"></i>`).join('')}<p><span>${ico}</span>${esc(text)}</p>`; document.body.append(el); setTimeout(() => el.remove(), 2600);
}
async function cheer() { // Wochenziel oder Bestwert erreicht: einmal feiern
  const c = kv('cheer', {}), mon = C.monday(today()), hit = kv('goals', []).filter((g) => !g.done && ['week', 'best'].includes(g.kind) && c[g.id] !== (g.kind === 'week' ? mon : 'x') && gState(g).q >= 1); if (!hit.length) return;
  await setKv('cheer', { ...c, ...Object.fromEntries(hit.map((g) => [g.id, g.kind === 'week' ? mon : 'x'])) }); party(hit[0].kind === 'week' ? '⭐' : '🏆', hit[0].kind === 'week' ? 'Wochenziel geschafft!' : 'Ziel erreicht!');
}
const NOLOSS = /abnehm|abspeck|diät|körpergewicht|^gewicht$|gewicht (verlieren|reduzieren|runter)|(kilo|kg) (weniger|verlieren|runter|abnehm)/i;
function goalSheet(g) {
  const kind = g?.kind || 'free';
  sheet(g ? 'Ziel' : 'Neues Ziel', `${field('Was für ein Ziel?', sel('gkind', kind, [['free', 'Eigenes Ziel'], ['week', 'Regelmäßig trainieren'], ['best', 'Bestwert erreichen']]))}
    <div data-for="free">${field('Was willst du schaffen?', inp('gtext', g?.text, 'maxlength="160"'), 'Am besten etwas, das du selbst in der Hand hast.')}</div>
    <div data-for="week"><div class="g2">${field('Wie oft pro Woche?', numI('gn', g?.n || 2))}${field('Was?', sel('gsport', g ? g.sport || '' : 'gym', [['', 'Jedes Training'], ...Object.entries(C.SPORTS).map(([k, v]) => [k, v[0]])]))}</div><p class="muted small">Zählt erledigte Einheiten von allein. Mehr als geplant ist nicht besser: Sprich die Zahl mit deinem Trainer ab.</p></div>
    <div data-for="best"><div class="g2">${field('Übung', inp('gname', g?.name, 'maxlength="60" list="gbest"'))}${field('Ziel', numI('gtarget', g?.target))}${field('Einheit', sel('gunit', g?.unit || 'x', Object.entries(C.UNITS).map(([k, v]) => [k, v[0]])))}</div><datalist id="gbest">${[...new Set(C.bests(kv('best', [])).map((b) => b.name))].map((n) => `<option>${esc(n)}`).join('')}</datalist><p class="muted small">Der Fortschritt kommt aus deinen Bestwerten.</p></div>
    ${field('Bis wann? (optional)', inp('gby', g?.by, 'type="date"'))}`, `<button class="btn pri" data-save>Speichern</button>${g ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    const k = dlg.querySelector('[name=gkind]'), show = () => dlg.querySelectorAll('[data-for]').forEach((x) => { x.hidden = x.dataset.for !== k.value; }); k.onchange = show; show();
    on('[data-save]', async () => {
      const l = kv('goals', []), x = { ...(g || { id: uid(), from: today() }), by: val('gby') || null, kind: k.value };
      if (x.kind === 'week') { x.n = Math.round(nval('gn') || 0); x.sport = val('gsport'); need1(x.n >= 1 && x.n <= 14, 'Bitte 1 bis 14 Mal pro Woche angeben'); x.text = `${x.n}× pro Woche ${x.sport ? C.SPORTS[x.sport][0] : 'Training'}`; }
      else if (x.kind === 'best') { x.name = val('gname'); x.target = nval('gtarget'); x.unit = val('gunit'); need1(x.name && x.target > 0, 'Bitte Übung und Ziel eingeben'); x.text = `${x.name}: ${de(x.target, 1)} ${C.UNITS[x.unit][0].split(',')[0]}`; if (!g || g.name !== x.name || g.unit !== x.unit) x.start = C.bests(kv('best', [])).find((b) => b.name.toLowerCase() === x.name.toLowerCase() && b.unit === x.unit)?.best.value; }
      else { x.text = val('gtext'); need1(x.text, 'Bitte ein Ziel eingeben'); }
      need1(!NOLOSS.test(x.text) && !NOLOSS.test(x.kind === 'best' ? x.name : ''), 'Abnehmen ist hier kein Ziel. Sprich darüber bitte mit Sportarzt oder Ernährungsberatung.');
      await setKv('goals', g ? l.map((y) => (y.id === g.id ? x : y)) : [...l, x]); close(); render();
    });
    on('[data-del]', async () => { if (!confirm('Ziel löschen?')) return; await setKv('goals', kv('goals', []).filter((x) => x.id !== g.id)); close(); render(); });
  });
}
function bestSheet(x, name, unit) {
  sheet(x ? 'Wert ändern' : 'Neuer Wert', `${field('Übung', inp('bname', x?.name || name, 'maxlength="60" list="best-l"'))}<datalist id="best-l">${[...new Set([...C.bests(kv('best', [])).map((b) => b.name), 'Klimmzüge', 'Liegestütze', 'Kniebeuge', 'Kreuzheben', 'Bankdrücken', 'Unterarmstütz', 'Wandsitzen'])].map((n) => `<option>${esc(n)}`).join('')}</datalist><div class="g2">${field('Ergebnis', numI('bval', x?.value))}${field('Einheit', sel('bunit', x?.unit || unit || 'kg', Object.entries(C.UNITS).map(([k, v]) => [k, v[0]])))}${field('Tag', inp('bdate', x?.date || today(), 'type="date"'))}</div>${field('Notiz (optional)', inp('bnote', x?.note, 'maxlength="80" placeholder="z. B. 5 Wiederholungen"'))}`, `<button class="btn pri" data-save>Speichern</button>${x ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    on('[data-save]', async () => { const l = kv('best', []), y = { ...(x || { id: uid() }), name: val('bname'), value: nval('bval'), unit: val('bunit'), date: val('bdate'), note: val('bnote') }; need1(y.name && y.value > 0 && y.date, 'Bitte Übung, Ergebnis und Tag eingeben'); const was = C.bests(l).find((b) => b.name.toLowerCase() === y.name.toLowerCase() && b.unit === y.unit)?.best; await setKv('best', x ? l.map((z) => (z.id === x.id ? y : z)) : [...l, y]); close(); render(); toast(!x && was && (C.UNITS[y.unit][1] ? y.value < was.value : y.value > was.value) ? 'Neuer Bestwert! 🎉' : 'Gespeichert'); });
    on('[data-del]', async () => { if (!confirm('Wert löschen?')) return; await setKv('best', kv('best', []).filter((z) => z.id !== x.id)); close(); render(); });
  });
}
function bestList(b) {
  const x = C.bests(kv('best', [])).find((y) => y.name === b.dataset.name && y.unit === b.dataset.unit); if (!x) return;
  sheet(x.name, `<p>Bestwert: <b>${bVal(x.best)}</b> am ${dNum(x.best.date)}</p><div class="list">${[...x.list].reverse().map((y) => `<button class="wk" data-b="${esc(y.id)}"><b>${bVal(y)}</b> <span class="muted small">${dNum(y.date)}${y.note ? ` · ${esc(y.note)}` : ''}</span></button>`).join('')}</div>`, '<button class="btn pri" data-new>＋ Wert</button>', () => { on('[data-b]', (_, e) => bestSheet(x.list.find((y) => y.id === e.dataset.b))); on('[data-new]', () => bestSheet(null, x.name, x.unit)); });
}

// ================= Mehr =================
function vMore() {
  const p = prof(), s = sets(), cost = kv('cost', {})[today().slice(0, 7)] || 0, bls = kv('bls'), sw = sweatNow(p.sport);
  const item = (a, t, d) => `<button class="wk" data-a="${a}"><b>${t}</b><br><span class="muted small">${d}</span></button>`;
  return `<div class="head"><div><h1>Mehr</h1></div></div><div class="cols"><div>
    <section class="card"><a class="wk" href="#anleitung" style="color:inherit;text-decoration:none"><b>📖 Anleitung</b><br><span class="muted small">Alle Bereiche kurz erklärt</span></a></section>
    <section class="card"><h2>Du</h2><div class="list">${item('profile', 'Profil', `${person(today()).age} Jahre, ${p.height ? de(p.height) + ' cm, ' : ''}${de(person(today()).weight, 1)} kg, ${C.SPORTS[p.sport]?.[0] || ''}`)}${item('sweat', 'Schweißtest', sw ? `Du verlierst etwa ${de(sw.rate / 1000, 1)} l je Stunde, ${sweatSrc(sw)}` : 'Wiegen vor und nach dem Training zeigt, wie viel du trinken solltest')}</div>
      <label class="chk"><input type="checkbox" data-c="hideKcal"${s.hideKcal ? ' checked' : ''}> Ohne Kalorienzahlen anzeigen</label><label class="chk"><input type="checkbox" data-c="greet"${s.noGreet ? '' : ' checked'}> Beim Öffnen Countdown zum Wettkampf zeigen</label>${field('Darstellung', `<select data-c="theme">${[['', 'Wie das Gerät'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, t]) => `<option value="${k}"${(s.theme || '') === k ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}</section>
    <section class="card"><h2>Verbindungen</h2><div class="list">${item('ai', 'KI-Erkennung', aiKey() ? `${isOr(aiModel()) ? 'OpenRouter' : 'Claude'} eingerichtet · diesen Monat etwa ${de(cost, 2)} $ verbraucht` : 'Noch nicht eingerichtet, für Foto und Text nötig')}${item('wxset', 'Wetter', kv('wxHome') ? `Vorhersage für ${esc(kv('wxHome').name)} im Wochenplan` : 'Noch kein Ort gewählt')}${item('icu', 'Intervals.icu / Garmin', secrets().icu ? `Verbunden${kv('icuLast') ? ` · zuletzt geholt ${new Date(kv('icuLast')).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ', noch nichts geholt'}` : 'Noch nicht eingerichtet')}<a class="wk" href="../" style="color:inherit;text-decoration:none"><b>Vakaros Analyse öffnen</b><br><span class="muted small">Segel-Sessions auswerten</span></a></div></section>
  </div><div>
    <section class="card"><h2>Lebensmittel</h2><div class="list">${item('recipes', 'Rezepte', `${S.recipes.size} gespeichert`)}${item('foods', 'Eigene Lebensmittel', `${S.foods.size} gespeichert`)}${item('bls', 'Lebensmitteltabelle laden', bls ? `${de(bls.foods.length)} Lebensmittel aus ${esc(bls.name)}` : `Eingebaut sind ${BASE.length} Grundlebensmittel; mit der BLS-Tabelle werden es über 7000`)}</div></section>
    <section class="card"><h2>Daten</h2><div class="list">${item('sync', 'Handy und iPad abgleichen', syncLine())}</div><p class="muted small" style="margin-top:10px">${kv('sync') ? 'Der Abgleich ersetzt kein Backup: Löschst du etwas, ist es auf allen Geräten weg.' : 'Alles liegt nur auf diesem Gerät. Bitte regelmäßig sichern.'}</p><div class="row" style="margin-top:10px"><button class="btn" data-a="backup">Backup sichern</button><label class="btn">Backup laden<input type="file" accept=".json,application/json" data-c="restore"></label></div></section>
    <section class="card"><h2>Grundlagen und Grenzen</h2><p class="small">Protein, Fett und Kohlenhydrate im Training nach Reber, Paediatrica 2022. Grundumsatz nach Schofield 1985. Kohlenhydrate je Trainingstag nach Burke 2011, für Jugendliche nur ein Anhaltspunkt. Der Trainingsplan folgt der üblichen Einteilung in Blöcke mit leichten Wochen und ist ein Vorschlag, kein Trainerersatz. Energieverfügbarkeit nach IOC 2023. Protein und Energieverfügbarkeit abgeglichen mit der Übersicht von Everett, Nutrients 2025. Nährstoff-Richtwerte nach EFSA 2017, dazu nach DGE: Eisen (2023), Jod (2025), Vitamin D und Kalzium für Jugendliche. Die 16 mg Eisen für Mädchen und Frauen gelten mit Periode, ohne sind es 11 mg. Eisenpräparate nur nach Bluttest und mit ärztlichem Rat. Die eingebauten Nährwerte sind gerundete Richtwerte. Ladbare Tabelle: Bundeslebensmittelschlüssel 4.0, Max Rubner-Institut, CC BY 4.0.</p><p class="small" style="margin-top:8px">Die App ersetzt keine Ernährungsberatung und keinen Arzt. Wenn Essen Stress macht, die Periode ausbleibt oder du ständig müde bist, sprich mit jemandem, dem du vertraust. Hilfe zu Essstörungen: bzga-essstoerungen.de</p><p style="margin-top:12px"><a class="btn" href="quellen.html">Alle Quellen mit Links</a></p></section>
  </div></div>`;
}
// ---- Abgleich zwischen Geräten ----
const syncAt = () => { const t = Y.state.at || kv('sync')?.at; return t ? new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : null; };
const syncLine = () => (!kv('sync') ? 'Noch nicht eingerichtet' : Y.state.error && Y.state.error.code !== 'net' ? `⚠️ ${esc(Y.state.error.message)}` : syncAt() ? `Verbunden · zuletzt ${syncAt()}` : 'Verbunden');
let syncTodo = false; // andere Geräte haben etwas geändert, aber gerade wird getippt
function syncShow() { useCache = null; const a = document.activeElement; if (dlg.open || drag || (main.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !['checkbox', 'radio'].includes(a.type))) { syncTodo = true; return; } syncTodo = false; render(); }
const syncLater = () => setTimeout(() => { if (syncTodo) syncShow(); }, 50); main.addEventListener('focusout', syncLater); dlg.addEventListener('close', syncLater);
function syncSheet(old = {}) {
  const c = kv('sync');
  if (c) return sheet('Handy und iPad abgleichen', `<p><b>${Y.state.error ? esc(Y.state.error.message) : 'Dieses Gerät ist verbunden.'}</b></p><p class="muted small">Speicher: ${esc(c.repo)}${syncAt() ? ` · zuletzt abgeglichen ${syncAt()}` : ''}</p><p style="margin-top:8px">Die App gleicht beim Öffnen und kurz nach Änderungen ab. Ohne Internet holt sie es später nach.</p><p class="muted small">Nicht übertragen werden die Schlüssel für KI und Intervals.icu, die geladene Lebensmitteltabelle und die Darstellung hell/dunkel.</p>`, '<button class="btn pri" data-now>Jetzt abgleichen</button><button class="btn bad" data-off>Gerät trennen</button>', () => {
    on('[data-now]', async (_, b) => { b.disabled = true; b.textContent = 'Gleicht ab …'; const g = sheetGen; try { const r = await Y.syncNow(); toast(!r ? 'Der Abgleich läuft gerade schon' : r.n ? `Fertig, ${r.n} ${r.n === 1 ? 'Änderung' : 'Änderungen'} geholt` : 'Alles ist aktuell'); } finally { if (g === sheetGen) syncSheet(); } });
    on('[data-off]', async () => { if (!confirm('Dieses Gerät trennen? Deine Einträge bleiben hier. Der Stand im Speicher bleibt auch.')) return; await Y.disconnect(); close(); render(); });
  });
  sheet('Handy und iPad abgleichen', `<p>Deine Daten werden auf dem Gerät verschlüsselt und in deinem privaten GitHub-Speicher abgelegt. Lesen kann sie nur, wer dein Passwort hat.</p>
    <ol><li><a href="https://github.com/new?name=kombuese-daten&visibility=private" target="_blank" rel="noopener">Privaten Speicher anlegen</a>: Name <b>kombuese-daten</b>, <b>Private</b> wählen, unten bestätigen.</li><li><a href="https://github.com/settings/personal-access-tokens/new?name=Kombuese&contents=write" target="_blank" rel="noopener">Zugangsschlüssel anlegen</a>: bei „Repository access“ <b>„Only select repositories“</b> und nur kombuese-daten wählen. Bei „Permissions“ <b>Contents: Read and write</b>. Dann den Schlüssel kopieren.</li><li>Hier alles eintragen. Auf dem zweiten Gerät <b>dieselben drei Angaben</b> eintragen.</li></ol>
    ${field('Speicher', inp('repo', old.repo, 'autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="dein-name/kombuese-daten"'))}${field('Zugangsschlüssel', `<input name="token" type="password" autocomplete="off" value="${esc(old.token || '')}" placeholder="github_pat_…">`)}${field('Passwort für deine Daten', `<input name="pass" type="password" autocomplete="off" value="${esc(old.pass || '')}">`, 'Mindestens 12 Zeichen, am besten mehrere Wörter. Nicht dein GitHub-Passwort.')}
    <label class="chk"><input type="checkbox" data-see> Schlüssel und Passwort anzeigen</label><p class="note"><b>Schreib das Passwort auf.</b> Niemand kann es zurücksetzen. Ohne Passwort ist der Stand im Speicher nicht mehr lesbar.</p>`, '<button class="btn pri" data-go>Verbinden</button>', () => {
    dlg.querySelector('[data-see]').onchange = (e) => ['token', 'pass'].forEach((n) => { dlg.querySelector(`[name=${n}]`).type = e.target.checked ? 'text' : 'password'; });
    on('[data-go]', async (_, b) => {
      const repo = Y.repoName(val('repo')), token = val('token'), pass = val('pass'); need1(repo, 'Der Speicher heißt so: dein-name/kombuese-daten'); need1(/^github_pat_\w+$/.test(token), 'Der Zugangsschlüssel beginnt mit „github_pat_“'); need1(pass.length >= 12, 'Das Passwort braucht mindestens 12 Zeichen');
      b.disabled = true; b.textContent = 'Prüft …'; const g = sheetGen; let r; try { r = await Y.check({ repo, token, pass }); } finally { b.disabled = false; b.textContent = 'Verbinden'; } if (g === sheetGen) syncChoose(r, { repo, token, pass });
    });
  });
}
function syncChoose(r, x) {
  const go = async (b, replace) => { dlg.querySelectorAll('.sf button').forEach((y) => { y.disabled = true; }); b.textContent = 'Gleicht ab …'; const g = sheetGen; let e; try { await Y.connect(r, replace); if (r.others && !replace) await replanNote().catch(() => ''); } catch (z) { e = z; } useCache = null; if (g === sheetGen) close(); render(); if (e) throw e; toast(r.others ? 'Verbunden. Beide Geräte haben jetzt denselben Stand.' : 'Verbunden. Richte jetzt das zweite Gerät ein.'); };
  if (!r.others) return sheet('Erstes Gerät', `<p>Im Speicher liegt noch nichts. Der Stand von <b>diesem Gerät</b> wird hochgeladen.</p>${field('Passwort noch einmal eingeben', '<input name="pass2" type="password" autocomplete="off">')}`, '<button class="btn pri" data-go>Hochladen</button><button class="btn" data-back>Zurück</button>', () => { on('[data-go]', async (_, b) => { need1(val('pass2') === x.pass, 'Die Passwörter sind nicht gleich'); await go(b, false); }); on('[data-back]', () => syncSheet(x)); });
  if (!Y.hasData()) return sheet('Zweites Gerät', '<p>Das Passwort stimmt. Der Stand aus dem Speicher wird jetzt geholt.</p>', '<button class="btn pri" data-go>Daten holen</button>', () => on('[data-go]', (_, b) => go(b, true)));
  sheet('Welcher Stand soll gelten?', '<p>Im Speicher liegen schon Daten, und auf diesem Gerät auch.</p><div class="note"><b>Stand aus dem Speicher übernehmen</b><p>Richtig, wenn du hier nur etwas ausprobiert hast. Die Einträge auf <b>diesem Gerät</b> werden ersetzt.</p></div><div class="note"><b>Beides zusammenführen</b><p>Richtig, wenn du auf beiden Geräten echte Einträge hast. Bei demselben Eintrag gilt der neuere. Was du auf beiden Geräten von Hand eingetragen hast, steht danach doppelt da.</p></div>', '<button class="btn pri" data-take>Speicher übernehmen</button><button class="btn" data-both>Zusammenführen</button>', () => {
    on('[data-take]', async (_, b) => { if (confirm('Die Einträge auf diesem Gerät werden ersetzt. Fortfahren?')) await go(b, true); }); on('[data-both]', (_, b) => go(b, false));
  });
}
function profileSheet(first) {
  const p = prof() || { pal: 1.5, sport: 'sail' };
  sheet(first ? 'Willkommen an Bord' : 'Profil', `${first ? '<p>Mit diesen Angaben berechnet die App deinen Bedarf. Sie bleiben auf diesem Gerät.</p>' : ''}<div class="g2">${field('Geburtsdatum', inp('birth', p.birth, 'type="date"'))}${field('Geschlecht', sel('sex', p.sex || '', [['', 'Bitte wählen'], ['w', 'weiblich'], ['m', 'männlich'], ['x', 'divers / keine Angabe']]), 'Für die Formel zum Grundumsatz')}${field('Größe (cm)', numI('height', p.height))}${field('Gewicht (kg)', numI('weight', first ? p.weight : person(today()).weight))}</div>
    ${field('Hauptsportart', sel('sport', p.sport, Object.entries(C.SPORTS).filter(([k]) => k !== 'boat').map(([k, v]) => [k, v[0]])))}${field('Alltag ohne Training', sel('pal', p.pal, Object.entries(C.PAL)))}
    <details><summary>Messwerte aus dem Labor (freiwillig)</summary><div class="g2">${field('Ruheumsatz (kcal/Tag)', numI('rmr', p.rmr))}${field('Fettfreie Masse (kg)', numI('ffm', p.ffm))}</div></details>`, '<button class="btn pri" data-save>Speichern</button>', () => on('[data-save]', async () => {
    const birth = val('birth'), w = nval('weight'); need1(birth && val('sex'), 'Bitte Geburtsdatum und Geschlecht angeben'); const age = C.ageOn(birth, today()); need1(age >= 7 && age < 100, 'Die App ist für Menschen ab 7 Jahren gedacht'); need1(w > 15 && w < 250, 'Bitte das Gewicht in kg eingeben');
    const old = !first && person(today()).weight; await setKv('profile', { ...p, birth, sex: val('sex'), height: nval('height'), weight: first ? w : p.weight, sport: val('sport'), pal: +val('pal'), rmr: nval('rmr'), ffm: nval('ffm') });
    if (!first && w !== old) await put('body', { ...body(today()), weight: w });
    close(); render(); navigator.storage?.persist?.().catch(() => {});
  }));
}
const DIENST = {
  ai: { name: 'Claude (Anthropic)', prefix: 'sk-ant-', models: Object.fromEntries(Object.entries(MODELS).map(([k, v]) => [k, v[0]])),
    steps: '<li>Auf <b>platform.claude.com</b> ein Konto anlegen (ab 18, sonst ein Elternteil).</li><li>Guthaben aufladen, z. B. 5 $, automatisches Nachladen auslassen.</li><li>API-Schlüssel erstellen und hier einfügen.</li>',
    note: 'Anthropic kann die Anfragen beim Modell „Genau“ 30 Tage speichern.' },
  or: { name: 'OpenRouter (Gemini)', prefix: 'sk-or-', models: OR_MODELS,
    steps: '<li>Auf <b>openrouter.ai</b> ein Konto anlegen (ab 18, sonst ein Elternteil).</li><li>In den Einstellungen unter „Privacy“ für Google „ZDR only“ wählen.</li><li>Unter „Credits“ Guthaben aufladen, z. B. 5 $, automatisches Nachladen auslassen.</li><li>Unter „Keys“ einen Schlüssel erstellen, am besten mit Limit, und hier einfügen.</li>',
    note: 'Die App lässt nur Anbieter zu, die Anfragen laut OpenRouter nicht dauerhaft speichern (Ausnahme: Verdacht auf Straftaten). Die Anfrage läuft über OpenRouter und den Anbieter des Modells.' },
};
function aiSheet(_, d = isOr(aiModel()) ? 'or' : 'ai') {
  const D = DIENST[d], k = secrets()[d], cur = aiModel(), mine = isOr(cur) === (d === 'or');
  sheet('KI-Erkennung', `${field('Dienst', sel('dienst', d, Object.entries(DIENST).map(([a, b]) => [a, b.name])))}<p>Das kostet je Foto höchstens wenige Cent und wird über dein eigenes Konto abgerechnet.</p><ol>${D.steps}</ol>
    ${field('API-Schlüssel', `<input name="key" type="password" autocomplete="off" placeholder="${k ? 'Gespeichert – zum Ändern neu einfügen' : D.prefix + '…'}">`)}${field('Modell', sel('model', mine ? cur : '', Object.entries(D.models)), 'Sparsam kostet weniger, erkennt aber eventuell schlechter.')}
    <div class="note">Gesendet werden nur das verkleinerte Foto ohne Ortsdaten und dein Hinweis, nicht Name, Profil oder Tagebuch. ${D.note} Der Schlüssel liegt nur auf diesem Gerät und nicht im Backup. Wer das Gerät benutzt, kann ihn auslesen.</div>`, `<button class="btn pri" data-save>Speichern</button>${k ? '<button class="btn bad" data-del>Schlüssel löschen</button>' : ''}`, () => {
    dlg.querySelector('[name=dienst]').onchange = (e) => aiSheet(null, e.target.value);
    on('[data-save]', async () => { const v = val('key'); need1(v || k, 'Bitte den Schlüssel einfügen'); need1(!v || (v.startsWith(D.prefix) && !/\s/.test(v)), `Der Schlüssel beginnt mit „${D.prefix}“`); if (v) await setKv('secrets', { ...secrets(), [d]: v }); await setKv('settings', { ...sets(), model: val('model') }); close(); render(); toast('Gespeichert'); });
    on('[data-del]', async () => { const r = { ...secrets() }; delete r[d]; await setKv('secrets', r); close(); render(); });
  });
}
function icuSheet() {
  const k = secrets().icu;
  sheet('Intervals.icu / Garmin', `<ol><li>Auf <b>intervals.icu</b> anmelden und in den Einstellungen Garmin verbinden.</li><li>Dort „Upload planned workouts“ einschalten, damit geplante Einheiten auf die Uhr kommen.</li><li>Ganz unten unter „Developer Settings“ den API-Schlüssel kopieren und hier einfügen.</li></ol>${field('API-Schlüssel', `<input name="key" type="password" autocomplete="off" placeholder="${k ? 'Gespeichert – zum Ändern neu einfügen' : ''}">`)}<p class="muted small">Der Schlüssel bleibt auf diesem Gerät und kommt nicht ins Backup.</p>${field('Alte Aktivitäten holen', icuRange())}`, `<button class="btn pri" data-save>Speichern und holen</button>${k ? '<button class="btn bad" data-del>Schlüssel löschen</button>' : ''}`, () => {
    on('[data-save]', async (_, b) => { need1(val('key') || k, 'Bitte den Schlüssel einfügen'); if (val('key') && val('key') !== k) { await setKv('secrets', { ...secrets(), icu: val('key') }); if (k) await setKv('icuSent', {}); } await icuFetch(b); });
    on('[data-del]', async () => { const { icu, ...r } = secrets(); await setKv('secrets', r); await setKv('icuSent', {}); close(); render(); });
  });
}
function sweatSheet() {
  const l = all('sweat').sort((a, b) => b.date.localeCompare(a.date));
  sheet('Schweißtest', `<p>Vor und nach dem Training mit wenig, trockener Kleidung wiegen. Wer dabei zur Toilette geht, verfälscht den Test.</p>${!l.length && sweatNow(prof().sport) ? `<p class="note">Bis zum ersten Test rechnet die App mit der Schätzung deiner Uhr: etwa ${de(sweatNow(prof().sport).rate / 1000, 1)} l je Stunde. Ein eigener Test ist genauer und geht dann vor.</p>` : ''}<div class="g2">${field('Vorher (kg)', numI('before'))}${field('Nachher (kg)', numI('after'))}${field('Getrunken (ml)', numI('drank', 500))}${field('Dauer (min)', numI('min', 90))}${field('Temperatur (°C)', numI('temp'))}${field('Tag', inp('date', today(), 'type="date"'))}</div>
    ${l.map((x) => `<div class="row nowrap" style="border-top:1px solid var(--line);padding:6px 0"><span class="grow">${dShort(x.date)}: ${de(x.perHour / 1000, 2)} l je Stunde${x.temp != null ? ` bei ${de(x.temp)} °C` : ''}</span><button class="btn sq" data-del="${esc(x.id)}" aria-label="Test löschen">✕</button></div>`).join('')}`, '<button class="btn pri" data-save>Speichern</button>', () => {
    on('[data-save]', async () => { const t = { before: nval('before'), after: nval('after'), drank: nval('drank') || 0, min: nval('min') }; need1(t.before > 15 && t.after > 15 && t.min >= 20 && val('date'), 'Bitte beide Gewichte und mindestens 20 Minuten eingeben'); const r = C.sweatRate(t); need1(r.perHour > 50 && r.perHour < 3500, 'Das Ergebnis ist nicht plausibel – bitte Werte prüfen'); await put('sweat', { ...t, ...r, temp: nval('temp'), date: val('date') }); render(); sweatSheet(); toast(`${de(r.perHour / 1000, 2)} l je Stunde${r.pct > 2 ? '. Du hast über 2 % Gewicht verloren – nächstes Mal mehr trinken' : r.pct < -0.5 ? '. Du hast mehr getrunken als geschwitzt – nächstes Mal weniger' : ''}`); });
    on('[data-del]', async (_, b) => { await del('sweat', b.dataset.del); render(); sweatSheet(); });
  });
}
function listSheet(kind) {
  const l = all(kind).sort((a, b) => a.name.localeCompare(b.name, 'de')), rec = kind === 'recipes';
  sheet(rec ? 'Rezepte' : 'Eigene Lebensmittel', `${l.length ? `<div class="list">${l.map((x) => `<button class="wk" data-o="${esc(x.id)}"><b>${esc(x.name)}</b><br><span class="muted small">${rec ? `${x.items.length} Zutaten, ${x.portions} Portionen` : esc(x.src)}</span></button>`).join('')}</div>` : `<p class="muted">${rec ? 'Einmal anlegen, danach mit einem Tipp eintragen.' : 'Hier landen gescannte und selbst angelegte Produkte.'}</p>`}`, `<button class="btn pri" data-new>＋ ${rec ? 'Rezept' : 'Lebensmittel'}</button>`, () => {
    on('[data-o]', (_, b) => (rec ? openRecipe(S.recipes.get(b.dataset.o)) : foodSheet(S.foods.get(b.dataset.o)))); on('[data-new]', () => (rec ? openRecipe() : foodSheet()));
  });
}
function foodSheet(f) {
  sheet(f ? 'Lebensmittel' : 'Neues Lebensmittel', ownForm(f || {}), `<button class="btn pri" data-save>Speichern</button>${f ? '<button class="btn bad" data-del>Löschen</button>' : ''}`, () => {
    on('[data-save]', async () => { await readOwn(f); render(); listSheet('foods'); }); on('[data-del]', async () => { await del('foods', f.id); render(); listSheet('foods'); });
  });
}
function blsSheet() {
  sheet('Lebensmitteltabelle laden', `<p>Der Bundeslebensmittelschlüssel (BLS) enthält Nährwerte für über 7000 Lebensmittel und ist kostenlos.</p><ol><li>Auf <b>blsdb.de</b> die Tabelle herunterladen.</li><li>Die ZIP-Datei hier wählen, Entpacken ist nicht nötig.</li></ol><label class="btn pri">Datei wählen<input type="file" accept=".zip,.xlsx,.csv,.txt,.tsv,text/csv,application/zip" data-csv></label><p id="bls-s" class="note" hidden></p>`, kv('bls') ? '<button class="btn bad" data-del>Tabelle entfernen</button>' : '', () => {
    dlg.querySelector('[data-csv]').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const s = $('#bls-s'); s.hidden = false; s.textContent = 'Liest … Das dauert bei der ganzen Tabelle bis zu einer Minute.'; try { const buf = await f.arrayBuffer(), zip = new Uint8Array(buf, 0, 2).join() === '80,75'; let t; if (!zip) try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); } const r = zip ? await importXlsx(buf) : importTable(t); await setKv('bls', { name: f.name, foods: r.foods }); s.textContent = `${de(r.foods.length)} Lebensmittel geladen. Erkannt: ${r.found.map((k) => C.NUTR[k][0]).join(', ')}.`; render(); } catch (x) { s.textContent = `Das hat nicht geklappt: ${x.message}.`; } };
    on('[data-del]', async () => { await del('kv', 'bls'); close(); render(); });
  });
}
async function save(name, text, type) {
  const f = new File([text], name, { type });
  if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function csv() {
  const K = [...C.MACROS, 'fib', ...C.MICROS], rows = [['Datum', 'Uhrzeit', 'Mahlzeit', 'Lebensmittel', 'Menge (g)', ...K.map((k) => `${C.NUTR[k][0]} (${C.NUTR[k][1]})`), 'Tag vollständig']];
  for (const m of all('meals').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))) for (const i of m.items) rows.push([m.date, m.time, m.title || KINDS[kindOf(m)], i.name, i.g, ...K.map((k) => (i.n[k] == null ? null : i.n[k] * i.g / 100)), body(m.date).complete ? 'ja' : 'nein']);
  return save(`ernaehrung-${today()}.csv`, C.toCsv(rows), 'text/csv');
}

// ================= Ablauf =================
// Am Handy teilen sich verwandte Bereiche einen Platz unten; oben wird umgeschaltet. Ab 900 px steht alles in der Leiste links.
const VIEWS = { heute: vToday, todos: vTodos, naehrwerte: vNutri, kueche: vKitchen, training: vTraining, ziele: vGoals, wettkampf: vRace, verlauf: vHistory, erholung: vRecovery, mehr: vMore, anleitung: () => HELP };
const SUBS = [[['heute', 'Heute'], ['todos', 'To-dos']], [['naehrwerte', 'Nährwerte'], ['kueche', 'Küche']], [['training', 'Plan'], ['ziele', 'Ziele']], [['verlauf', 'Kurven'], ['erholung', 'Erholung']]];
const GEAR = '<a class="gear" href="#mehr" aria-label="Mehr: Einstellungen und Daten"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg></a>';
let upd = false; // neue Version geladen, diese Seite läuft noch mit der alten
function render() {
  const th = sets().theme; if (th) document.documentElement.dataset.theme = th; else delete document.documentElement.dataset.theme;
  document.querySelectorAll('.nav a:not(.brand)').forEach((a) => (a.hash === '#' + st.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const sub = SUBS.find((l) => l.some(([k]) => k === st.view)); document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('in', !!sub && a.hash === '#' + sub[0][0]));
  if (!prof() && st.view !== 'anleitung') { main.innerHTML = '<div class="card" style="max-width:560px;margin:8vh auto"><h1>Kombüse</h1><p style="margin:10px 0 16px">Essen, Trinken und Training für den Leistungssport an einem Ort. Zuerst brauchst du ein Profil.</p><div class="row"><button class="btn pri" data-a="first">Profil anlegen</button><button class="btn" data-a="sync">Mit anderem Gerät abgleichen</button><label class="btn">Backup laden<input type="file" accept=".json,application/json" data-c="restore"></label></div><p style="margin-top:14px"><a href="#anleitung" style="color:var(--accent)">Erst die Anleitung lesen</a></p></div>'; return; }
  resetCharts(); main.innerHTML = (sub ? `<div class="subnav"><nav class="seg" aria-label="Unterbereiche">${sub.map(([k, t]) => `<a href="#${k}"${k === st.view ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>${GEAR}</div>` : '') + VIEWS[st.view]();
  if (!sub && st.view !== 'mehr') { const h = $('.head', main); (h.querySelector('.tight') || h.firstElementChild).insertAdjacentHTML('afterend', GEAR); }
  if (upd) main.insertAdjacentHTML('afterbegin', '<button class="note packnote" data-a="reload"><b>Neue Version ist da.</b> Tippe hier, um sie zu laden.</button>');
  if (st.view === 'ziele') cheer().catch(fail);
}
const ACT = {
  icusend: icuSend, wx: wxSheet, wxset: wxSetup, first: () => profileSheet(true), profile: () => profileSheet(false), ai: aiSheet, icu: icuSheet, sweat: sweatSheet, recipes: () => listSheet('recipes'), foods: () => listSheet('foods'), bls: blsSheet, sync: () => syncSheet(), body: openBody, import: openImport, csv,
  go: (b) => { location.hash = b.dataset.v; }, day: (b) => { const n = +b.dataset.n; st.date = n ? C.addDays(st.date, n) : today(); render(); },
  add: (b) => openMeal(null, b.dataset.slot == null ? undefined : +b.dataset.slot), meal: (b) => openMeal(S.meals.get(b.dataset.id)), move: (b) => { if (Date.now() - dragged > 400) moveSheet(b.dataset.id); },
  wk: (b) => openWk(S.workouts.get(b.dataset.id)), newwk: (b) => openWk(null, b.dataset.d), ev: (b) => openEv(S.events.get(b.dataset.id), b.dataset.t), planedit: planSheet, ease: easeSheet, year: () => yearSheet(), toplan: () => { st.cal = 'plan'; render(); scrollTo(0, 0); }, ideas: () => ideaSheet(), lab: (b) => openLab(S.labs.get(b.dataset.id)),
  chk: async (b) => { await put('body', { ...body(today()), [b.dataset.k]: +b.dataset.n }); render(); }, chkopen: () => { st.check = !st.check; render(); },
  soften: async (b) => { await putMany('workouts', onDay('workouts', today()).filter((w) => !w.done && !C.isBoat(w) && !w.was && w.min > 0).map((w) => C.soften(w, b.dataset.l))); render(); toast(b.dataset.l === 'rest' ? 'Training gestrichen. Gute Erholung!' : 'Training gekürzt und lockerer'); },
  unsoften: async () => { await putMany('workouts', onDay('workouts', today()).filter((w) => w.was).map(C.unsoften)); render(); }, water: waterSheet,
  drink: async (b) => { const x = body(st.date); await put('body', { ...x, drink: Math.max(0, (x.drink || 0) + +b.dataset.n) }); render(); },
  cal: (b) => { st.cal = b.dataset.v; render(); }, todo: (b) => todoSheet(todos().find((x) => x.id === b.dataset.id)), todoclear: async () => { if (!confirm('Alle erledigten To-dos löschen?')) return; await setKv('todos', todos().filter((x) => !x.done)); render(); }, reload: () => location.reload(),
  nut: (b) => { st.nut = +b.dataset.n; render(); }, nutk: (b) => { const k = b.dataset.k, p = !!b.dataset.pie, shut = !!b.closest('.nbox') || (st.nutk === k && !!st.nutp === p); st.nutk = shut ? null : k; if (!shut) st.nutp = p; render(); const el = $(st.nutp ? `.lgb[data-k=${k}], .pieb[data-k=${k}]` : `.ri[data-k=${k}]`); el?.focus({ preventScroll: true }); if (shut) return;
    // Kreis und Anfang der Liste bleiben beide im Bild, auch über der Leiste unten am Handy
    const n = $('.nav').getBoundingClientRect(), free = innerWidth < 900 ? n.top : innerHeight, top = (st.nutp ? $('.pieb') : el).getBoundingClientRect().top, end = $('#nbox').getBoundingClientRect().bottom; if (top < 8 || end > free - 8) scrollBy(0, top < 8 ? top - 8 : Math.min(end - free + 8, top - 8)); }, fitrng: (b) => { st.fit = +b.dataset.n; render(); }, rng: (b) => { st.range = +b.dataset.n; render(); }, pick: (b) => { st.week = C.monday(b.dataset.d); st.cal = 'week'; render(); scrollTo(0, 0); },
  wknav: (b) => { const n = +b.dataset.n; if (!n) st.week = C.monday(today()); else if (st.cal === 'week') st.week = C.addDays(st.week, 7 * n); else { const m = C.fromIso(C.addDays(st.week, 3)); st.week = C.monday(C.iso(new Date(m.getFullYear(), m.getMonth() + n, 4, 12))); } render(); },
  copyweek: async () => { const l = all('workouts').map(C.unsoften).filter((w) => w.date >= st.week && w.date <= C.addDays(st.week, 6) && (w.min || 0) > 0); need1(l.length, 'In dieser Woche ist nichts geplant'); const nx = C.addDays(st.week, 7); if (all('workouts').some((w) => w.date >= nx && w.date <= C.addDays(nx, 6)) && !confirm('In der nächsten Woche steht schon Training. Trotzdem dazu kopieren?')) return; await putMany('workouts', l.map(({ done, ext, auto, gym, ...w }) => ({ ...w, ...(w.list ? { list: w.list.map((x) => ({ t: x.t, ok: false })) } : {}), id: uid(), date: C.addDays(w.date, 7) }))); st.week = nx; render(); toast(`${l.length} Einheiten kopiert`); },
  kview: (b) => { if (b.dataset.n === st.kv) return; st.kv = b.dataset.n; if (st.kv === 'day') st.kd = today() >= st.kw && today() <= C.addDays(st.kw, 6) ? today() : st.kw; else st.kw = C.monday(st.kd); render(); }, kday: (b) => { st.kv = 'day'; st.kd = b.dataset.d; render(); scrollTo(0, 0); }, dishmove: dishMove,
  kw: (b) => { const n = +b.dataset.n; if (st.kv === 'day') st.kd = n ? C.addDays(st.kd, n) : today(); else st.kw = n ? C.addDays(st.kw, 7 * n) : C.monday(today()); render(); }, menufill: () => (kv('food') && kv('menuSet') ? menuFill() : menuSetup(true)), menufit: menuFit, menuset: () => menuSetup(), dish: dishSheet, shopadd: shopAdd, shopshare: shopShare, shopdel: async (b) => { await setKv('shop', { ...shop(), own: shop().own.filter((x) => x.id !== b.dataset.id) }); render(); }, ideasnow: () => { st.date = today(); ideaSheet(); },
  racetime: raceTimes, pack: packSheet, prognew: () => progEdit(), prog: (b) => { const p = progs().find((x) => x.id === b.dataset.id); if (p) progView(p); },
  bodynow: () => { st.date = today(); openBody(); }, gpct: (b) => setGoal(b.dataset.id, +b.dataset.n === 100 ? { pct: 100, done: today() } : { pct: +b.dataset.n }), jump: (b) => $('#' + b.dataset.id).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), goal: (b) => goalSheet((kv('goals', [])).find((x) => x.id === b.dataset.id)), best: (b) => bestSheet((kv('best', [])).find((x) => x.id === b.dataset.id), b.dataset.name, b.dataset.unit), bestlist: bestList,
  backup: () => save(`kombuese-backup-${today()}.json`, backup(), 'application/json'),
};
main.addEventListener('click', async (e) => { const b = e.target.closest('[data-a]'); if (!b) return; try { await ACT[b.dataset.a](b); } catch (x) { fail(x); } });
main.addEventListener('change', async (e) => {
  const c = e.target.dataset?.c; if (!c) return;
  try {
    if (c === 'complete') { await put('body', { ...body(st.date), complete: e.target.checked }); render(); }
    if (c === 'hideKcal') { await setKv('settings', { ...sets(), hideKcal: e.target.checked }); render(); }
    if (c === 'shop') { const s = shop(), x = shopList().find((y) => y.key === e.target.dataset.k); if (x) await setKv('shop', { ...s, ok: K.buy(s.ok, shopSpans(), x, e.target.checked) }); }
    if (c === 'shopown') { const s = shop(); await setKv('shop', { ...s, own: s.own.map((x) => (x.id === e.target.dataset.id ? { ...x, ok: e.target.checked } : x)) }); }
    if (c === 'race') { st.race = e.target.value; st.pack = st.here = false; render(); }
    if (c === 'wl') { const w = S.workouts.get(e.target.dataset.id), i = +e.target.dataset.n; await put('workouts', { ...w, list: w.list.map((x, j) => (j === i ? { ...x, ok: e.target.checked } : x)) }); render(); }
    if (c === 'todo') { await setTodo(e.target.dataset.id, { done: e.target.checked ? nowIso() : null }); render(); if (e.target.checked) toast('Erledigt 👍'); }
    if (c === 'goal') await setGoal(e.target.dataset.id, e.target.checked ? { done: today() } : { done: null, pct: 75 });
    if (c === 'greet') await setKv('settings', { ...sets(), noGreet: !e.target.checked });
    if (c === 'theme') { await setKv('settings', { ...sets(), theme: e.target.value }); render(); }
    if (c === 'restore' && e.target.files[0]) { const n = await restore(await e.target.files[0].text()); useCache = null; render(); toast(`${n} Einträge geladen`); }
  } catch (x) { fail(x); }
});
// Begrüßung beim Öffnen: Countdown zum nächsten Wettkampf und zum Hauptziel. Der nächste Klick schließt sie.
function greet() {
  const l = races(), next = l[0], goal = l.find((e) => e.prio === 'A') || l.find((e) => e.id === kv('plan')?.eventId); if (!prof() || !next || sets().noGreet || st.view !== 'heute' || sessionStorage.getItem('greet') === today()) return;
  sessionStorage.setItem('greet', today()); const h = +nowT().slice(0, 2), el = document.createElement('dialog'); el.id = 'greet'; el.setAttribute('aria-label', 'Countdown');
  const box = (e, label, c) => { const n = C.daysBetween(today(), e.date); return `<div class="cd ${c}"><span>${label}</span>${n > 0 ? `<b>${n}</b><span>${n === 1 ? 'Tag' : 'Tage'}</span>` : `<b class="now">${n === 0 ? 'Heute!' : 'Läuft!'}</b>`}<strong>${esc(evName(e))}</strong><small>${dLong(e.date)}</small></div>`; };
  el.innerHTML = `<h1>${h < 11 ? 'Guten Morgen' : h < 18 ? 'Moin' : 'Guten Abend'}! 👋</h1><div class="cds">${goal && goal !== next ? box(next, '🏁 Nächster Wettkampf', 'a') + box(goal, '🏆 Dein Hauptziel', 'b') : box(next, goal === next ? '🏆 Dein Hauptziel' : '🏁 Nächster Wettkampf', goal === next ? 'b' : 'a')}</div><button class="btn">Los geht’s</button><div class="sea" aria-hidden="true"><span>⛵</span></div>`;
  el.onclick = () => el.close(); el.onclose = () => el.remove(); document.body.append(el); el.showModal();
}
function route() { const v = location.hash.slice(1); st.view = VIEWS[v] ? v : 'heute'; st.pack = st.here = false; if (dlg.open) close(); render(); scrollTo(0, 0); }
addEventListener('hashchange', route);
let lastDay = today(); document.addEventListener('visibilitychange', () => { if (!document.hidden) { icuAuto(); vakAuto(); wxAuto(); } if (!document.hidden && today() !== lastDay) { if (st.date === lastDay) st.date = today(); lastDay = today(); syncShow(); if (!dlg.open && !$('#greet')) greet(); } });
wireCharts(main, $('#tip'), (p) => { $('#fitr').innerHTML = fitRead(p); });
onOtherTab(async () => { await loadAll().catch(() => {}); syncShow(); });
try { await loadAll(); route(); greet(); icuAuto(); wxAuto(); setTimeout(vakAuto, 800); Y.startSync({ data: async () => { await joinGym().catch(console.warn); syncShow(); }, state: () => { if (st.view === 'mehr' && prof()) syncShow(); } }); } catch (e) { console.error(e); main.innerHTML = '<div class="note bad"><b>Die Daten lassen sich nicht öffnen.</b> Im privaten Modus des Browsers kann die App nichts speichern. Sonst die App schließen und neu öffnen.</div>'; }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').then((r) => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); })).catch((e) => console.warn(e));
// Kommt beim Öffnen eine neue Version, gleich neu laden. Später nur einen Hinweis zeigen, damit keine Eingabe verloren geht.
if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { const typed = [...main.querySelectorAll('input:not([type=checkbox]):not([type=radio]), textarea')].some((x) => x.value !== x.defaultValue); if (performance.now() < 15000 && !dlg.open && !typed) return location.reload(); upd = true; syncShow(); });
