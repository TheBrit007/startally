// Sail Star Counter web app: trip and spend builder on the left, live dashboard on the right.
// All Carnival rules come from the shared config and calculator (www/src), the same ones the
// Android app uses. This file only handles the page.
import { CONFIG, purchaseItem, soldOnShip } from '../shared/config.js';
import { calculate, typicalPrice, windowFor } from '../shared/calc.js';
import { forgetProfile, loadProfile, saveProfile } from '../shared/profile.js';
import { WEB, blankTrip, monthsLeft, planWindow } from './planner.js';
import { decodeState, encodeState, normalizeState, normalizeTrip } from './share.js';
import { downloadSummaryCard } from './summary.js';
import { matchShip, pageLines, parseFolio, summarizeFolio, tidyName } from './folio.js';
import { initAccount } from './account.js';
import { pageView, track } from './stats.js';

const $ = (id) => document.getElementById(id);
const fmt = (x) => Math.round(x).toLocaleString('en-US');
const usd = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
const usd2 = (x) => `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => {
  const x = parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(x) && x > 0 ? x : 0;
};
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const TODAY = new Date().toISOString().slice(0, 10);
const WIN = windowFor(TODAY) || windowFor(CONFIG.windows.firstStart);
const GRATUITY_PER_DAY = 16; // Carnival's standard-cabin daily gratuity per guest, for the quick-add pill only.
const SCENARIO_KEY = 'startally.web.scenario.v1'; // old name kept so saved plans survive the rename
const store = (() => { try { return window.localStorage; } catch { return null; } })();

// ---------- state ----------
let S;
let sel = 0;
let viewingShared = false;
let acct = null;
let plan = null;
const filters = { pre: '', onboard: '' };

// New visitors start with one empty cruise (no example purchases to clear out first).
function emptyState(account) {
  return normalizeState({ account, trips: [normalizeTrip({}, 1)] });
}

function boot() {
  const profile = store ? loadProfile(store) : null;
  const account = profile ? { stars: profile.stars, points: profile.points, days: profile.days } : { stars: 0, points: 0, days: 0 };
  const linked = decodeState(new URLSearchParams(location.search).get('s'));
  if (linked) {
    S = linked.state;
    track('shared_open');
    if (linked.hasAccount) viewingShared = true;
    else S.account = account;
  } else {
    let saved = null;
    try { saved = store && JSON.parse(store.getItem(SCENARIO_KEY) || 'null'); } catch { saved = null; }
    S = saved ? normalizeState({ ...saved, account }) : emptyState(account);
  }
  $('sharedBanner').hidden = !viewingShared;
  if (profile?.starsReset) setProfileStatus('A new earning window has started, so your Stars were reset to 0.', true);
  else setProfileStatus(profile ? `Saved on this device${profile.updated ? `, last updated ${longDate(profile.updated)}` : ''}.` : 'Type your figures from your Carnival account. They are saved on this device only.');
  if (viewingShared) setProfileStatus('Shared figures. Editing them here does not change your saved figures.');
}

// ---------- persistence ----------
let saveTimer = 0;
function persist({ account = false } = {}) {
  if (account && store && !viewingShared) {
    saveProfile(store, S.account);
    setProfileStatus('Saved on this device.', true);
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (store && !viewingShared) {
      const { account: _, ...rest } = S;
      try { store.setItem(SCENARIO_KEY, JSON.stringify(rest)); } catch { /* storage full or blocked */ }
    }
    const url = `${location.pathname}?s=${encodeState(S, { includeAccount: viewingShared })}`;
    history.replaceState(null, '', url);
    if (!viewingShared) acct?.changed();
  }, 200);
}

function setProfileStatus(text, ok = false) {
  $('profStatus').textContent = text;
  $('profStatus').style.color = ok ? 'var(--good)' : '';
}

// ---------- small UI helpers ----------
function toast(msg, action) {
  const t = $('toast');
  t.innerHTML = esc(msg) + (action ? ` <button class="btn sm" type="button" style="margin-left:8px">${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { action.run(); t.classList.remove('show'); };
  t.style.pointerEvents = action ? 'auto' : 'none';
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2600);
}

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function animateNum(el, to, format = fmt) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = String(to);
  if (reduceMotion || from === to) { el.textContent = format(to); return; }
  const t0 = performance.now();
  cancelAnimationFrame(Number(el.dataset.raf || 0));
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 170);
    const e = 1 - (1 - k) ** 3;
    el.textContent = format(from + (to - from) * e);
    if (k < 1) el.dataset.raf = String(requestAnimationFrame(step));
  };
  el.dataset.raf = String(requestAnimationFrame(step));
}

function setRangeFill(r) {
  const min = Number(r.min) || 0;
  const max = Number(r.max) || 100;
  r.style.setProperty('--p', `${Math.min(100, Math.max(0, ((Number(r.value) - min) / (max - min)) * 100))}%`);
}

// Keep a range and its number box showing the same value.
function syncPair(scope, attr, key, value, except) {
  scope.querySelectorAll(`[${attr}="${key}"]`).forEach((el) => {
    if (el === except || el.type === 'checkbox') return;
    if (el.type === 'range') { el.value = String(value); setRangeFill(el); } else if (document.activeElement !== el) el.value = value ? String(value) : '';
  });
}

// ---------- tier badge (original design, not Carnival artwork) ----------
const TIER_COLOURS = { Red: ['#e0243f', '#8e0c21'], Gold: ['#f1c84b', '#a8780f'], Platinum: ['#dfe5ea', '#7d8a96'], Diamond: ['#8fe3f7', '#2a7fa3'] };
export function tierBadge(name, size = 64) {
  const [hi, lo] = TIER_COLOURS[name] || ['#9aa5b1', '#5d6b78'];
  tierBadge.n = (tierBadge.n || 0) + 1;
  const id = `tgw-${name}-${tierBadge.n}`; // unique: a gradient inside a hidden SVG with a shared id would blank the visible badge
  return `<svg viewBox="0 0 56 56" width="${size}" height="${size}" role="img" aria-label="${esc(name)} tier badge">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset="1" stop-color="${lo}"/></linearGradient></defs>
<path d="M28 2 L51 15 V41 L28 54 L5 41 V15 Z" fill="url(#${id})"/>
<path d="M28 7 L46.5 17.5 V38.5 L28 49 L9.5 38.5 V17.5 Z" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.5"/>
<path d="M28 15.5 l3.7 7.6 8.3 1.2 -6 5.9 1.4 8.3 -7.4 -3.9 -7.4 3.9 1.4 -8.3 -6 -5.9 8.3 -1.2 z" fill="#fff"/></svg>`;
}

// ---------- today and card panels ----------
function renderToday() {
  document.querySelectorAll('[data-a]').forEach((el) => {
    if (document.activeElement !== el) el.value = S.account[el.dataset.a] ? String(S.account[el.dataset.a]) : '';
  });
  $('countSC').checked = !!S.settings.countServiceCharge;
  $('windowNote').textContent = `Window: ${longDate(WIN.start)} to ${longDate(WIN.end)}`;
}

function renderCard() {
  const c = S.card;
  $('cardOn').checked = c.on;
  $('cardPanel').classList.toggle('on', c.on);
  if (c.restaurantGrocery || c.other || c.months) $('everydayDrawer').open = true;
  const panel = $('cardPanel');
  ['restaurantGrocery', 'other', 'months'].forEach((k) => syncPair(panel, 'data-c', k, c[k], null));
  panel.querySelector('[data-c="welcome"]').checked = c.welcome;
  $('monthsNote').textContent = c.months ? 'Set by you.' : `Leave blank for the rest of this window: ${monthsLeft(TODAY)} months.`;
  const w = WEB.welcomeOffer;
  $('welcomeNote').textContent = `${fmt(w.points)} Points after $${fmt(w.spend)} in ${w.days} days, as published when the rules were checked (limited time). Points only: it does not count toward tier.`;
}

// ---------- trips ----------
function shipOptions(selected) {
  const byClass = {};
  (CONFIG.ships || []).forEach((sh) => { (byClass[sh.class] = byClass[sh.class] || []).push(sh); });
  return `<option value="">Any ship</option>${Object.entries(byClass).map(([cls, list]) => `<optgroup label="${esc(cls)} class">${list
    .map((sh) => `<option value="${esc(sh.id)}"${sh.id === selected ? ' selected' : ''}>${esc(sh.name)}</option>`).join('')}</optgroup>`).join('')}`;
}

function rangeField(label, key, { min = 0, max, step = 1, money = true, help = '', tip = '', short = false } = {}) {
  const v = S.trips[sel][key];
  return `<div class="fld rng"><span>${esc(label)}${tip ? ` <span class="tip" tabindex="0" data-tip="${esc(tip)}">?</span>` : ''}</span>
<div class="pair${short ? ' short' : ''}"><input type="range" min="${min}" max="${max}" step="${step}" value="${Math.min(max, v)}" data-k="${key}" aria-label="${esc(label)}">`
    + `<span class="cur">${money ? '$' : ''}<input data-k="${key}" inputmode="${money ? 'decimal' : 'numeric'}" value="${v || ''}" aria-label="${esc(label)}${money ? ', dollars' : ''}"></span></div>`
    + `${help ? `<small>${esc(help)}</small>` : ''}</div>`;
}

function boxField(label, key, { money = true, help = '', tip = '' } = {}) {
  const v = S.trips[sel][key];
  return `<label class="fld"><span>${esc(label)}${tip ? ` <span class="tip" tabindex="0" data-tip="${esc(tip)}">?</span>` : ''}</span>`
    + `<span class="cur">${money ? '$' : ''}<input data-k="${key}" inputmode="${money ? 'decimal' : 'numeric'}" value="${v || ''}"></span>${help ? `<small>${esc(help)}</small>` : ''}</label>`;
}

const PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.5" r="3.6"/><path d="M4.5 20.5c.6-4.2 3.6-6.6 7.5-6.6s6.9 2.4 7.5 6.6z"/></svg>';
function seg(key, from, to, value) {
  let html = '';
  for (let n = from; n <= to; n += 1) html += `<button type="button" data-seg="${key}" data-n="${n}" aria-pressed="${n === value}" aria-label="${n}">${PERSON}<span>${n}</span></button>`;
  return `<div class="seg people" role="group">${html}</div>`;
}

const STATUS = { no: 'Earns nothing: ', unclear: 'Not counted: ' };
const matches = (it, g, q) => !q || q.split(/\s+/).every((w) => `${it.name} ${g.group}`.toLowerCase().includes(w));

function optionsHtml(when) {
  const t = S.trips[sel];
  const q = filters[when].trim().toLowerCase();
  let n = 0;
  const html = CONFIG.purchases.map((g) => {
    const list = g.items.filter((it) => it.when.includes(when) && soldOnShip(it, t.ship) && matches(it, g, q));
    n += list.length;
    const opts = list.map((it) => `<option value="${esc(it.id)}">${esc(it.name)}</option>`).join('');
    return opts ? `<optgroup label="${esc(g.group)}">${opts}</optgroup>` : '';
  }).join('');
  const label = when === 'pre' ? 'Add a pre-cruise purchase' : 'Add an onboard purchase';
  return `<option value="">+ ${label}${q ? ` (${n} match${n === 1 ? '' : 'es'})` : ''}</option>${html}`;
}

function linesHtml(when) {
  const t = S.trips[sel];
  const rows = t.items.map((p, i) => ({ p, i })).filter(({ p }) => p.when === when);
  const lines = rows.map(({ p, i }) => {
    const it = purchaseItem(p.item) || purchaseItem('other');
    const note = it.earns === 'yes' ? (it.note || '') : STATUS[it.earns] + it.reason;
    const name = p.label || it.name;
    const price = p.label ? 'From your final folio' : typicalPrice(it.id, t.days, t.ship, p.when).text;
    return `<li class="pl ${it.earns === 'yes' ? '' : it.earns}${p.label ? ' fromfolio' : ''}"><div><b>${esc(name)}</b>${note && !p.label ? `<small>${esc(note)}</small>` : ''}${price ? `<small>${esc(price)}</small>` : ''}</div>`
      + `<span class="cur">$<input data-item="${i}" inputmode="decimal" value="${p.amount || ''}" aria-label="${esc(name)} amount"></span>`
      + `<button type="button" class="rm" data-rm="${i}" aria-label="Remove ${esc(name)}">&times;</button></li>`;
  }).join('');
  return (lines ? `<ul class="plines">${lines}</ul>` : '<p class="empty">Nothing added yet.</p>')
    + `<div class="padd" data-when="${when}"><input class="psearch" type="search" placeholder="Search: massage, steakhouse, Wi-Fi…" aria-label="Search purchases" value="${esc(filters[when])}">`
    + `<select class="ppick" aria-label="${when === 'pre' ? 'Add a pre-cruise purchase' : 'Add an onboard purchase'}">${optionsHtml(when)}</select></div>`;
}

// Quick-add pills for the most common purchases, priced for this cruise and ship.
function pills() {
  const t = S.trips[sel];
  const list = [];
  const item = (id, label, when, fixed) => {
    const it = purchaseItem(id);
    if (!it || !soldOnShip(it, t.ship)) return;
    const amt = fixed ?? typicalPrice(id, t.days, t.ship, when).amount;
    if (!amt) return;
    list.push(`<button type="button" class="pill" data-pill="item" data-id="${id}" data-when="${when}" data-amt="${amt}">+ ${esc(label)} ${usd2(amt)}</button>`);
  };
  item('x-cheers', 'CHEERS! drink package', 'pre');
  item('excursion', 'Shore excursions', 'pre', 300);
  item('x-faster-to-the-fun', 'Faster to the Fun', 'pre');
  item('x-value-wi-fi-plan-pre-cruise', 'Wi-Fi', 'pre');
  const g = GRATUITY_PER_DAY * Math.max(1, t.days);
  list.push(`<button type="button" class="pill" data-pill="grat" data-amt="${g}">+ Prepaid gratuities ${usd2(g)}</button>`);
  return `<div class="pills" aria-label="Quick add">${list.join('')}</div>`;
}

// Progressive disclosure: secondary inputs sit in drawers, opened when they hold figures or the user opened them.
const drawerOpen = {};
function drawer(name, title, hint, filled, body) {
  const open = drawerOpen[name] ?? filled;
  return `<details class="drawer" data-drawer="${name}"${open ? ' open' : ''}><summary><span class="plus" aria-hidden="true"></span>${esc(title)}${hint ? `<small>${esc(hint)}</small>` : ''}</summary><div class="dbody">${body}</div></details>`;
}
$('folioDlg').addEventListener('close', () => { if ($('folioDlg').returnValue === 'apply' && folio) applyFolio(); folio = null; });
document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.drawer) drawerOpen[d.dataset.drawer] = d.open; }, true);

const PRICE_NOTE = '<p class="note pricenote" role="note"><b>Check the prices.</b> Amounts start at typical prices, but Carnival\'s prices vary by ship, length of cruise, sailing date and when you buy. Change each amount to what you actually paid or were quoted.</p>';
function sec(title, earn, body) {
  const tag = earn === 'no' ? '<span class="earn no">Earns 0×</span>' : earn ? `<span class="earn">${esc(earn)}</span>` : '';
  return `<section class="sec"><h3>${esc(title)} ${tag}</h3>${body}</section>`;
}

function renderEditor() {
  const t = S.trips[sel];
  const inWindow = !t.date || t.date <= WIN.end;
  const SHIP = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15l2.5 4.5h13L21 15H3z"/><path d="M6 15v-4h12v4M8.5 11V8h7v3M11 8V5.5h2V8"/></svg>';
  const shipName = (CONFIG.ships || []).find((x) => x.id === t.ship)?.name;
  $('editor').innerHTML = `
<div class="tripcard">
  <div class="tc-head">
    <span class="tc-ship">${SHIP}</span>
    <div class="tc-title">
      <small class="eyebrow">Sailing ${sel + 1} of ${S.trips.length}${shipName ? ` · ${esc(shipName)}` : ''}</small>
      <label class="tc-name"><span class="sr">Cruise name</span><input data-k="name" maxlength="40" placeholder="7-Day Mexican Riviera" value="${esc(t.name)}"></label>
    </div>
    <div class="tc-earn"><b id="tcStars">0</b><small>Stars from this sailing</small></div>
  </div>
  <div class="triphead">
    <label class="fld"><span>Sail date <small style="display:inline">(optional)</small></span><input type="date" data-k="date" value="${esc(t.date)}"></label>
    <label class="fld shipfld"><span>Ship</span><select data-k="ship">${shipOptions(t.ship)}</select></label>
    ${rangeField('Nights', 'days', { min: 1, max: 30, money: false, short: true })}
  </div>
  <div class="tc-folio"><span><b>Already sailed?</b> Upload your final folio (the Sail &amp; Sign statement PDF) and this cruise fills itself in.</span><button class="btn red sm" type="button" data-folio>Upload folio PDF</button></div>
</div>
${inWindow ? '' : `<p class="note warn">This cruise sails after ${longDate(WIN.end)}, so its Stars count toward the next window, not this one. Its Points still count.</p>`}
${sec('Cruise fare and cabin', 'Earns 3×, split by cabin', `
<div class="fields">${rangeField('Cruise fare for the whole cabin', 'fare', { max: 20000, step: 50, help: 'Before taxes and port fees. Its Stars and Points are split equally by everyone in the cabin.' })}</div>
<div class="fields two" style="margin-top:14px">
  <div class="fld"><span>Guests in the cabin</span>${seg('guestsTotal', 1, 5, t.guestsTotal)}<small>Everyone, including children and non-members.</small></div>
  <div class="fld"><span>Shares that are yours</span>${seg('guestsYours', 1, t.guestsTotal, t.guestsYours)}<small>You, plus children under 18 you are responsible for.</small></div>
</div>
${drawer('credits', 'Paid with credits, or a special fare?', 'Credits, Points and some group fares earn nothing', !!(t.fareCredit || t.excludedFareType), `
<div class="fields two">${boxField('Part of the fare paid with credits or Points', 'fareCredit', { help: 'Rewards Points, onboard credit or Carnival-funded Future Cruise Credit earn nothing.' })}
<label class="check" style="margin-top:24px"><input type="checkbox" data-k="excludedFareType"${t.excludedFareType ? ' checked' : ''}><span><b>Charter, giveaway, working-rate or casino group fare</b><small>These fares earn nothing.</small></span></label></div>`)}`)}
${sec('Gratuities and protection', 'Earns 3×, yours alone', `
<div class="fields">${rangeField('Gratuities for you', 'gratuities', { max: 1500, help: `Prepaid or onboard. About $${GRATUITY_PER_DAY} a day per guest in standard cabins. Gratuities earn, unlike taxes.` })}</div>
<div class="fields two" style="margin-top:14px">${boxField('Carnival Vacation Protection', 'protection', { help: "Carnival's own plan earns. Other insurance goes under taxes and fees." })}${boxField('Transfers booked through Carnival', 'transfers')}</div>`)}
${sec('Pre-cruise purchases', 'Earns 3×', `${PRICE_NOTE}${pills()}<div class="plist" data-when="pre">${linesHtml('pre')}</div>`)}
${sec('Onboard Sail & Sign charges', 'Earns 3×', `<p class="note pricenote" role="note"><b>Check the prices.</b> Onboard prices vary by ship and sailing too. Change each amount to what you paid or what your folio shows.</p><div class="plist" data-when="onboard">${linesHtml('onboard')}</div>
<div class="fields" style="margin-top:12px">${rangeField('Other onboard charges on your folio', 'onboard', { max: 5000, step: 10, help: 'Anything not itemised above. Leave out casino charges, medical and donations.' })}</div>
${t.onboardSC || t.folioNoEarn ? `<p class="note folionote">Also from your folio: ${[t.onboardSC && `${usd2(t.onboardSC)} of service charge inside the prices (${S.settings.countServiceCharge ? 'counted' : 'not counted while the setting is off'})`, t.folioNoEarn && `${usd2(t.folioNoEarn)} of casino and other charges that do not earn`].filter(Boolean).join(', and ')}. <button class="btn link" type="button" data-trip="clearfolio">Clear</button></p>` : ''}
${drawer('obc', 'Paid with onboard credit or Points?', 'Those parts earn nothing', !!(t.onboardCredit || t.onboardPointsPaid), `
<div class="fields two">${boxField('Covered by onboard credit', 'onboardCredit', { help: 'Credits do not earn, so this comes off your charges.' })}${boxField('Paid with Rewards Points', 'onboardPointsPaid', { help: 'Spending Points does not earn.' })}</div>`)}`)}
<div class="drawers">
${drawer('casino', 'Add casino play', 'Casino points count 1:1 as Stars', !!(t.casinoEarned || t.casinoRedeemed), `
<div class="fields">${rangeField('Casino points earned on this cruise', 'casinoEarned', { max: 20000, step: 50, money: false, help: 'Each one is 1 Star, even if you spend it.' })}</div>
<div class="fields two" style="margin-top:12px">${boxField('Redeemed onboard for FunPlay', 'casinoRedeemed', { money: false, help: 'Still counts for Stars, but only points left at the end become Rewards Points.' })}</div>`)}
${drawer('taxes', 'Add taxes & fees', 'Excluded: they earn 0×', !!(t.taxes || t.air || t.insurance), `
<div class="fields two">${boxField('Excluded taxes and port fees', 'taxes', { tip: 'Government taxes, port fees and required cruise fees and expenses earn 0×. Gratuities are different: they earn 3×.', help: 'For reference. Earns nothing.' })}
${boxField('Flights booked through Fly2Fun', 'air', { help: 'Earns nothing.' })}
${boxField('Other travel insurance', 'insurance', { help: "Third-party insurance earns nothing. Carnival's own Vacation Protection is above." })}</div>`)}
</div>
<details class="rows"><summary>What counts on this cruise</summary><div id="rowsTable"></div></details>
<div class="tripacts">
  <button class="btn outline sm" type="button" data-trip="dup"${S.trips.length >= WEB.maxTrips ? ' disabled' : ''}>Duplicate cruise</button>
  <button class="btn outline sm" type="button" data-trip="rm"${S.trips.length <= 1 ? ' disabled' : ''}>Remove cruise</button>
</div>`;
  $('editor').querySelectorAll('input[type=range]').forEach(setRangeFill);
}

function renderTabs() {
  const tabs = S.trips.map((t, i) => {
    const st = plan.steps.find((x) => x.index === i);
    const crossed = st?.crossed?.length ? ` <span class="x">→ ${esc(st.crossed[st.crossed.length - 1])}</span>` : '';
    const sub = st?.nextWindow ? 'next window' : `+${fmt(st?.stars || 0)} Stars`;
    return `<button type="button" class="tab" role="tab" aria-selected="${i === sel}" data-tab="${i}"><b>${esc(t.name || `Cruise ${i + 1}`)}${crossed}</b><small>${sub}</small></button>`;
  }).join('');
  $('tabs').innerHTML = tabs + (S.trips.length < WEB.maxTrips ? '<button type="button" class="tab add" data-tab="add">+ Add a cruise</button>' : '');
}

function renderRows() {
  const st = plan.steps.find((x) => x.index === sel);
  const el = $('rowsTable');
  const tc = $('tcStars');
  if (tc) tc.textContent = st?.nextWindow ? 'Next window' : `+${fmt(st?.stars || 0)}`;
  if (!st || !el) return;
  const rows = st.result.rows.map((r) => `<tr class="${r.excluded ? 'no' : ''}"><td>${esc(r.label)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</td>`
    + `<td>${r.spend === null ? '' : usd(r.spend)}</td><td>${fmt(r.points)}</td><td>${fmt(r.stars)}</td></tr>`).join('');
  const ins = S.trips[sel].insurance ? `<tr class="no"><td>Other travel insurance<small>Third-party insurance earns nothing</small></td><td>${usd(S.trips[sel].insurance)}</td><td>0</td><td>0</td></tr>` : '';
  el.innerHTML = `<table><thead><tr><th>Item</th><th>Amount</th><th>Points</th><th>Stars</th></tr></thead><tbody>${rows}${ins}`
    + `<tr><td><b>This cruise</b>${st.nextWindow ? '<small>Stars count toward the next window</small>' : ''}</td><td>${usd(st.result.spend)}</td><td><b>${fmt(st.points)}</b></td><td><b>${fmt(st.stars)}</b></td></tr></tbody></table>`;
}

// ---------- dashboard ----------
// The gauge is piecewise so Gold (10k) is not squeezed into the first 10% of a 100k bar.
const STOPS = [[0, 0], [10000, 25], [50000, 50], [100000, 75], [150000, 100]];
function gaugePos(stars) {
  for (let i = 1; i < STOPS.length; i += 1) {
    const [s0, p0] = STOPS[i - 1];
    const [s1, p1] = STOPS[i];
    if (stars <= s1) return p0 + ((stars - s0) / (s1 - s0)) * (p1 - p0);
  }
  return 100;
}

function renderDash() {
  const p = plan;
  const tier = p.tier.current.name;
  $('tierBadge').innerHTML = tierBadge(tier);
  $('tierCard').dataset.tier = tier;
  $('tierPill').textContent = tier.toUpperCase();
  document.body.dataset.tier = tier;
  const nameEl = $('tierName');
  if (nameEl.textContent !== tier) { nameEl.textContent = tier; nameEl.classList.remove('bump'); void nameEl.offsetWidth; nameEl.classList.add('bump'); }
  animateNum($('starsTotal'), p.starsTotal);
  $('starsPlus').textContent = p.starsEarned ? `+${fmt(p.starsEarned)} from this plan` : '';
  animateNum($('cardPoints'), p.pointsBalance);

  $('gFill').style.width = `${gaugePos(p.starsTotal)}%`;
  $('gEnd').style.left = `${gaugePos(p.starsTotal)}%`;
  $('gStart').style.left = `${gaugePos(p.starsStart)}%`;
  $('gauge').setAttribute('aria-label', `${fmt(p.starsStart)} Stars today, ${fmt(p.starsTotal)} after this plan: ${tier}`);

  const g = p.gap;
  $('nextPill').innerHTML = g ? `Next tier: <b>${esc(g.tier)}</b> · ${fmt(g.stars)} Stars to go` : 'Top tier reached: <b>Diamond</b>';
  const kept = p.tier.current.stars > 0 ? ` A tier reached in this window is kept through ${longDate(windowFor(WIN.end).statusKeptUntil)}.` : '';
  $('gap').innerHTML = g
    ? `You are <b>${fmt(g.stars)} Stars</b> away from <b>${esc(g.tier)}</b>. That is <b>${usd(g.dollars)}</b> in eligible Carnival spend at ${g.rate}×, or <b>${usd(g.dollarsWithCard)}</b> with the Carnival Mastercard at ${g.withCard}×.${esc(kept)}`
    : `You reach <b>Diamond</b>, the top tier.${esc(kept)}`;

  animateNum($('dStars'), p.starsTotal);
  animateNum($('dPoints'), p.pointsBalance);
  const b = p.by;
  const line = (label, v) => (Math.round(v) ? `<dt>${esc(label)}</dt><dd>${v > 0 ? '+' : ''}${fmt(v)}</dd>` : '');
  $('starsBy').innerHTML = `<dt>Today</dt><dd>${fmt(p.starsStart)}</dd>${line('Cruise spending, 3×', b.spendStars)}${line('Casino points', b.casinoStars)}`
    + `${line('Card on Carnival, +1×', b.cardStars)}${line('Everyday card', b.everydayStars)}<dt class="tot">End of plan</dt><dd class="tot">${fmt(p.starsTotal)}</dd>`;
  $('pointsBy').innerHTML = `<dt>Balance today</dt><dd>${fmt(S.account.points)}</dd>${line('Cruise spending, 3×', b.spendPoints)}${line('Casino, unredeemed', b.casinoPoints)}`
    + `${line('Card on Carnival, +3×', b.cardPoints)}${line('Everyday card', b.everydayPoints)}${line('Milestones', b.milestonePoints)}${line('Welcome offer', b.welcomePoints)}`
    + `<dt class="tot">Balance after</dt><dd class="tot">${fmt(p.pointsBalance)}</dd>`;

  const c = p.compare;
  const ds = c.with.stars - c.without.stars;
  const dp = c.with.points - c.without.points;
  $('compare').innerHTML = `<div class="${S.card.on ? '' : 'on'}"><span class="lbl">Without the card</span><b>${fmt(c.without.stars)} Stars</b><small>${fmt(c.without.points)} Points earned · ${esc(c.without.tier)}</small></div>`
    + `<div class="${S.card.on ? 'on' : ''}"><span class="lbl">With the Mastercard</span><b>${fmt(c.with.stars)} Stars</b><small>${fmt(c.with.points)} Points earned · ${esc(c.with.tier)}</small>`
    + `${ds || dp ? `<small class="diff">+${fmt(ds)} Stars, +${fmt(dp)} Points</small>` : ''}</div>`;

  const items = [`<li><span class="dot" style="background:var(--mute)"></span><span class="nm">Today</span><span class="st">${fmt(p.starsStart)}</span></li>`];
  p.steps.forEach((s) => {
    const colour = s.crossed.length ? `var(--${{ Gold: 'gold', Platinum: 'plat', Diamond: 'dia' }[s.crossed[s.crossed.length - 1]]})` : 'var(--sea)';
    const sub = s.everyday ? `${s.months} months` : [s.date ? longDate(s.date) : '', s.nextWindow ? 'counts next window' : ''].filter(Boolean).join(' · ');
    items.push(`<li><span class="dot" style="background:${s.nextWindow ? 'var(--line)' : colour}"></span><span class="nm">${esc(s.name)}${sub ? `<small>${esc(sub)}</small>` : ''}`
      + `${s.crossed.map((t) => `<span class="cross ${esc(t)}">Reaches ${esc(t)}</span>`).join('')}</span>`
      + `<span class="st">${s.nextWindow ? '—' : `+${fmt(s.stars)}`}<small>${s.nextWindow ? '' : `${fmt(s.starsAfter)} total`}</small></span></li>`);
  });
  $('timeline').innerHTML = items.join('');

  $('mini').innerHTML = `<span>${tierBadge(tier, 22).replace('<svg', '<svg style="vertical-align:-6px;margin-right:6px"')}<b>${esc(tier)}</b></span><span><b>${fmt(p.starsTotal)}</b> Stars · <b>${fmt(p.pointsBalance)}</b> Points</span>`;
}

function update({ editor = false } = {}) {
  plan = planWindow(S, TODAY);
  if (editor) renderEditor();
  renderTabs();
  renderRows();
  renderDash();
}

// ---------- events ----------
function tripChanged(key) {
  const t = S.trips[sel];
  if (key === 'days' || key === 'ship') {
    // Prefilled typical prices follow the cruise length and ship until the user types their own.
    t.items.forEach((p) => { if (p.auto) { const a = typicalPrice(p.item, t.days, t.ship, p.when).amount; if (a !== null) p.amount = a; } });
    refreshLists();
    const pl = document.querySelector('.pills');
    if (pl) pl.outerHTML = pills();
  }
}

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.a) {
    S.account[el.dataset.a] = Math.round(num(el.value));
    persist({ account: true });
    update();
    return;
  }
  if (el.dataset.c) {
    const k = el.dataset.c;
    S.card[k] = el.type === 'checkbox' ? el.checked : (k === 'months' ? Math.min(36, Math.floor(num(el.value))) : num(el.value));
    syncPair($('cardPanel'), 'data-c', k, S.card[k], el);
    if (el.type === 'range') setRangeFill(el);
    if (k === 'months') renderCard();
    persist();
    update();
    return;
  }
  if (el.dataset.k) {
    const t = S.trips[sel];
    const k = el.dataset.k;
    if (k === 'name') t.name = el.value.slice(0, 40);
    else if (k === 'date') t.date = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
    else if (k === 'ship') t.ship = el.value;
    else if (k === 'excludedFareType') t.excludedFareType = el.checked;
    else if (k === 'days') t.days = Math.min(120, Math.floor(num(el.value)));
    else t[k] = num(el.value);
    if (el.type === 'range') setRangeFill(el);
    if (!['name', 'date', 'ship', 'excludedFareType'].includes(k)) syncPair($('editor'), 'data-k', k, t[k], el);
    tripChanged(k);
    persist();
    update({ editor: k === 'date' && document.activeElement !== el });
    return;
  }
  if (el.dataset.item !== undefined) {
    const p = S.trips[sel].items[Number(el.dataset.item)];
    if (p) { p.amount = num(el.value); p.auto = false; persist(); update(); }
    return;
  }
  if (el.classList.contains('psearch')) {
    const when = el.closest('.padd').dataset.when;
    filters[when] = el.value;
    el.closest('.padd').querySelector('select').innerHTML = optionsHtml(when);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'countSC') { S.settings.countServiceCharge = el.checked; persist(); update(); return; }
  if (el.id === 'cardOn') { S.card.on = el.checked; renderCard(); persist(); update(); return; }
  if (el.dataset.k === 'date') { update({ editor: true }); return; }
  if (el.classList.contains('ppick') && el.value) {
    const when = el.closest('.padd').dataset.when;
    addItem(el.value, when);
  }
});

// The lines' buttons and amount boxes point at items by their index in the cruise's item list, so both
// lists are redrawn whenever an item is added or removed (redrawing one left the other pointing at the
// wrong items: its x removed a different purchase).
function refreshLists() {
  ['pre', 'onboard'].forEach((w) => { const box = document.querySelector(`.plist[data-when="${w}"]`); if (box) box.innerHTML = linesHtml(w); });
}

function addItem(id, when, amount) {
  const t = S.trips[sel];
  if (t.items.length >= WEB.maxItemsPerTrip) { toast('That is the most items one cruise can hold.'); return; }
  const typical = typicalPrice(id, t.days, t.ship, when).amount;
  const amt = amount ?? typical ?? 0;
  t.items.push({ item: id, when, amount: amt, auto: amount === undefined && typical !== null });
  refreshLists();
  const box = document.querySelector(`.plist[data-when="${when}"]`);
  const inputs = box?.querySelectorAll('.pl input');
  if (inputs?.length && !amt) inputs[inputs.length - 1].focus();
  persist();
  update();
}

// ---------- final folio import ----------
// The PDF is read on this device by pdf.js (vendor/, Apache-2.0), loaded only when first used.
// Nothing is uploaded or saved: only the sorted dollar amounts go into the cruise.
let folio = null; // { parsed, pick: Set of folio numbers }

async function readFolioLines(file) {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, enableXfa: false, verbosity: 0 }).promise;
  try {
    const lines = [];
    for (let p = 1; p <= Math.min(doc.numPages, 40); p++) lines.push(...pageLines((await (await doc.getPage(p)).getTextContent()).items));
    return lines;
  } finally { doc.cleanup?.(); doc.loadingTask?.destroy?.(); }
}

async function importFolio(file) {
  if (!file) return;
  if (file.size > 25e6) { toast('That file is too big to be a folio.'); return; }
  toast('Reading your folio…');
  let lines;
  try { lines = await readFolioLines(file); } catch (e) {
    console.warn('Folio not read:', e?.name, e?.message);
    track('folio_fail');
    toast(e?.name === 'PasswordException' ? 'That PDF is password protected. Save a copy without a password and try again.' : 'That file could not be read as a PDF.');
    return;
  }
  const parsed = parseFolio(lines);
  if (!parsed.rows.length) {
    track('folio_fail');
    toast(lines.length ? 'No charges found. Is this a Carnival final folio (Sail & Sign statement)?' : 'No text found. A scan or photo of a folio cannot be read: use the PDF Carnival sends.');
    return;
  }
  track('folio_read');
  folio = { parsed, pick: new Set(parsed.guests.filter((g) => g.responsible).map((g) => g.folio)), target: 'auto' };
  renderFolio();
  $('folioDlg').showModal();
}

const tripHasData = (t) => !!(t.fare || t.onboard || t.gratuities || t.items.length || t.casinoEarned);

function renderFolio() {
  const { parsed, pick } = folio;
  const s = summarizeFolio(parsed, [...pick], { serviceRate: CONFIG.serviceCharge.rate });
  const countSC = S.settings.countServiceCharge;
  const shipId = matchShip(parsed.ship, CONFIG.ships);
  const shipName = (CONFIG.ships || []).find((x) => x.id === shipId)?.name || tidyName(parsed.ship);
  const cur = S.trips[sel];
  if (folio.target === 'auto') folio.target = tripHasData(cur) && S.trips.length < WEB.maxTrips ? 'new' : 'this';
  const onboardItems = cur.items.filter((p) => p.when === 'onboard').length + (cur.onboard ? 1 : 0);
  const r = calculate({
    onboard: s.onboard + (countSC ? s.onboardSC : 0), onboardCredit: s.onboardCredit, gratuities: s.gratuities,
    purchases: s.presale.map((p) => ({ item: p.item, when: 'pre', amount: p.amount })), countServiceCharge: countSC,
  });
  const byFolio = (f) => parsed.rows.filter((x) => x.folio === f).reduce((t, x) => t + x.charge, 0) / 100;
  const row = (label, amount, where, cls = '') => `<tr class="${cls}"><td>${label}</td><td>${amount}</td><td>${where}</td></tr>`;
  const check = parsed.totalsMatch === true
    ? `<p class="fd-ok">Every line was read: the totals match the folio (${usd2(parsed.read.charges / 100)} in charges, ${usd2(parsed.read.credits / 100)} in credits).</p>`
    : parsed.totalsMatch === false
      ? `<p class="note warn">Some lines may not have been read: the folio's totals (${usd2((parsed.totals.charges || 0) / 100)}) differ from the lines read (${usd2(parsed.read.charges / 100)}). Check the figures before you fill them in.</p>`
      : '';
  const kinds = { onboard: 'Earns', tip: 'Earns', presale: 'Before sailing', gratuity: 'Gratuities', obc: 'Credit', casino: 'No', noearn: 'No', payment: 'Payment', refund: 'Refund' };
  $('folioDlg').innerHTML = `
<form method="dialog" class="fd">
  <header class="fd-head">
    <div><small class="eyebrow">Final folio</small><h2>${esc(shipName || 'Your cruise')}</h2>
    <p>${parsed.sailDate ? `Sailed ${longDate(parsed.sailDate)}` : 'Sail date not found'}${parsed.nights ? ` · ${parsed.nights} nights` : ''} · ${parsed.rows.length} lines read</p></div>
    <button class="fd-x" value="cancel" aria-label="Close">&times;</button>
  </header>
  ${check}
  <p class="note">Read on this device only. The PDF is not uploaded or kept.</p>
  ${parsed.guests.length > 1 ? `<fieldset class="fd-guests"><legend>Whose purchases are yours?</legend>
    <p class="note">Onboard purchases earn for the guest whose folio they are on, so tick only yours.</p>
    ${parsed.guests.map((g) => `<label class="check"><input type="checkbox" data-fg="${esc(g.folio)}"${pick.has(g.folio) ? ' checked' : ''}><span><b>${esc(g.name || `Folio ${g.folio}`)}</b><small>Folio ${esc(g.folio)}${g.responsible ? ' · responsible party' : ''} · ${usd2(byFolio(g.folio))} charged</small></span></label>`).join('')}
  </fieldset>` : ''}
  <table class="fd-tab"><thead><tr><th>From your folio</th><th>Amount</th><th>Goes to</th></tr></thead><tbody>
    ${row('Onboard purchases that earn', usd2(s.onboard), `${s.items.length} line${s.items.length === 1 ? '' : 's'} by place, under Onboard Sail &amp; Sign charges`)}
    ${s.onboardSC ? row(`${Math.round(CONFIG.serviceCharge.rate * 100)}% service charge inside those prices`, usd2(s.onboardSC), countSC ? 'Counted (your setting is on)' : 'Not counted (your setting is off)', countSC ? '' : 'no') : ''}
    ${s.onboardCredit + s.spareCredit ? row('Onboard credit and refunds', `−${usd2(s.onboardCredit + s.spareCredit)}`, 'Covered by onboard credit', 'no') : ''}
    ${s.gratuities ? row('Gratuities', usd2(s.gratuities), 'Gratuities for you') : ''}
    ${s.presale.map((p) => row(`Booked before sailing: ${esc(p.desc.replace(/\s*PRE-?SALE CREDIT/i, '').toLowerCase())}`, usd2(p.amount), 'Pre-cruise purchases')).join('')}
    ${s.casino ? row('Casino charges', usd2(s.casino), 'Do not earn. Add the casino points you earned under Casino play.', 'no') : ''}
    ${s.noEarn ? row('Other charges that do not earn', usd2(s.noEarn), 'Medical, donations, taxes and similar', 'no') : ''}
  </tbody></table>
  <p class="fd-stars">About <b>${fmt(r.stars)} Stars</b> from these, before your cruise fare and casino points.</p>
  <details class="fd-lines"><summary>Every line</summary><table><tbody>
    ${s.lines.map((l) => `<tr class="${['casino', 'noearn', 'payment'].includes(l.kind) ? 'no' : ''}"><td>${esc(l.date.slice(5).replace('-', '/'))}</td><td>${esc(l.desc)}${parsed.guests.length > 1 ? `<small>Folio ${esc(l.folio)}</small>` : ''}</td><td>${l.credit ? `−${usd2(l.credit / 100)}` : usd2(l.charge / 100)}</td><td>${kinds[l.kind] || ''}${l.sc ? '<small>incl. service charge</small>' : ''}</td></tr>`).join('')}
  </tbody></table></details>
  <fieldset class="fd-opts"><legend>Fill in</legend>
    <label class="check"><input type="radio" name="fdTarget" value="this"${folio.target === 'this' ? ' checked' : ''}><span><b>This cruise</b><small>${esc(cur.name)}</small></span></label>
    <label class="check"><input type="radio" name="fdTarget" value="new"${folio.target === 'new' ? ' checked' : ''}${S.trips.length >= WEB.maxTrips ? ' disabled' : ''}><span><b>A new cruise</b><small>Added to your plan</small></span></label>
    <label class="check"><input type="checkbox" id="fdDetails" checked><span><b>Set the ship, date, nights and guests</b><small>${esc([shipName, parsed.sailDate && longDate(parsed.sailDate), parsed.nights && `${parsed.nights} nights`, `${parsed.guests.length} in the cabin, ${pick.size || 1} yours`].filter(Boolean).join(' · '))}</small></span></label>
    ${onboardItems && folio.target === 'this' ? `<label class="check"><input type="checkbox" id="fdReplace" checked><span><b>Remove this cruise's estimated onboard items</b><small>${onboardItems} estimate${onboardItems > 1 ? 's' : ''} (onboard items and other onboard charges): the folio has the real charges</small></span></label>` : ''}
  </fieldset>
  <p class="note">The folio does not show your cruise fare. Type it in under Cruise fare and cabin.</p>
  <footer class="fd-foot"><button class="btn outline" value="cancel">Cancel</button><button class="btn red" value="apply" id="fdApply"${pick.size ? '' : ' disabled'}>Fill in from folio</button></footer>
</form>`;
  folio.summary = s;
  folio.shipId = shipId;
  folio.shipName = shipName;
}

function applyFolio() {
  track('folio_applied');
  const { parsed, pick, summary: s } = folio;
  const before = { trips: JSON.parse(JSON.stringify(S.trips)), sel };
  if (folio.target === 'new' && S.trips.length < WEB.maxTrips) {
    const mon = parsed.sailDate ? new Date(`${parsed.sailDate}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
    S.trips.push(normalizeTrip({ name: folio.shipName ? `${folio.shipName}${mon ? `, ${mon}` : ''}` : '' }, S.trips.length + 1));
    sel = S.trips.length - 1;
  }
  const t = S.trips[sel];
  if ($('fdDetails')?.checked) {
    if (folio.shipId) t.ship = folio.shipId;
    if (parsed.sailDate) t.date = parsed.sailDate;
    if (parsed.nights) t.days = parsed.nights;
    t.guestsTotal = Math.min(8, Math.max(1, parsed.guests.length));
    t.guestsYours = Math.min(t.guestsTotal, Math.max(1, pick.size));
  }
  // Lines from an earlier import of a folio are always replaced, so importing twice never doubles up.
  t.items = t.items.filter((p) => !p.label && !($('fdReplace')?.checked && p.when === 'onboard'));
  if ($('fdReplace')?.checked || folio.target === 'new') t.onboard = 0;
  s.items.forEach((x) => { if (t.items.length < WEB.maxItemsPerTrip) t.items.push({ item: 'other', when: 'onboard', amount: x.amount, label: x.label }); });
  t.onboardSC = s.onboardSC;
  t.onboardCredit = Math.round((s.onboardCredit + s.spareCredit) * 100) / 100;
  t.folioNoEarn = Math.round((s.casino + s.noEarn) * 100) / 100;
  if (s.gratuities) t.gratuities = s.gratuities;
  s.presale.forEach((p) => {
    if (t.items.length < WEB.maxItemsPerTrip && !t.items.some((x) => x.when === 'pre' && x.item === p.item && x.amount === p.amount)) t.items.push({ item: p.item, when: 'pre', amount: p.amount });
  });
  persist();
  update({ editor: true });
  const logged = acct?.logTrip();
  toast((s.casino ? 'Filled in from your folio. Add your casino points under Casino play.' : 'Filled in from your folio.') + (logged ? ' Saved to My cruises.' : ''), {
    label: 'Undo', run: () => { S.trips = before.trips; sel = before.sel; persist(); update({ editor: true }); },
  });
}

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'folioFile') { const f = el.files?.[0]; el.value = ''; importFolio(f); return; }
  if (!folio || !el.closest?.('#folioDlg')) return;
  if (el.dataset.fg !== undefined) { if (el.checked) folio.pick.add(el.dataset.fg); else folio.pick.delete(el.dataset.fg); }
  if (el.name === 'fdTarget') folio.target = el.value;
  if (el.dataset.fg !== undefined || el.name === 'fdTarget') {
    const keep = { details: $('fdDetails')?.checked, open: $('folioDlg').querySelector('.fd-lines')?.open };
    renderFolio();
    if (keep.details === false) $('fdDetails').checked = false;
    if (keep.open) $('folioDlg').querySelector('.fd-lines').open = true;
  }
});

document.addEventListener('click', (e) => {
  if (e.target.closest?.('[data-folio]')) { $('folioFile').click(); return; }
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.tab !== undefined) {
    if (el.dataset.tab === 'add') {
      const prev = S.trips[S.trips.length - 1];
      const t = blankTrip(S.trips.length + 1);
      t.guestsTotal = prev?.guestsTotal || 2;
      t.ship = prev?.ship || '';
      S.trips.push(t);
      track('cruise_added');
      sel = S.trips.length - 1;
    } else sel = Number(el.dataset.tab);
    filters.pre = ''; filters.onboard = '';
    persist();
    update({ editor: true });
    return;
  }
  if (el.dataset.seg) {
    const t = S.trips[sel];
    t[el.dataset.seg] = Number(el.dataset.n);
    if (t.guestsYours > t.guestsTotal) t.guestsYours = t.guestsTotal;
    persist();
    update({ editor: true });
    document.querySelector(`[data-seg="${el.dataset.seg}"][data-n="${el.dataset.n}"]`)?.focus();
    return;
  }
  if (el.dataset.pill === 'item') { addItem(el.dataset.id, el.dataset.when, el.dataset.id === 'excursion' ? Number(el.dataset.amt) : undefined); return; }
  if (el.dataset.pill === 'grat') {
    S.trips[sel].gratuities = Number(el.dataset.amt);
    syncPair($('editor'), 'data-k', 'gratuities', S.trips[sel].gratuities, null);
    persist(); update(); toast(`Gratuities set to ${usd2(Number(el.dataset.amt))}.`);
    return;
  }
  if (el.dataset.rm !== undefined) {
    const t = S.trips[sel];
    const i = Number(el.dataset.rm);
    if (!t.items[i]) return;
    t.items.splice(i, 1);
    refreshLists();
    persist(); update();
    return;
  }
  if (el.dataset.trip === 'clearfolio') {
    const t = S.trips[sel];
    t.onboardSC = 0; t.folioNoEarn = 0;
    persist(); update({ editor: true });
    return;
  }
  if (el.dataset.trip === 'dup') {
    const copy = JSON.parse(JSON.stringify(S.trips[sel]));
    copy.name = `${copy.name} (copy)`.slice(0, 40);
    S.trips.splice(sel + 1, 0, copy);
    sel += 1;
    persist(); update({ editor: true });
    return;
  }
  if (el.dataset.trip === 'rm') {
    const removed = S.trips.splice(sel, 1)[0];
    const at = sel;
    sel = Math.max(0, sel - 1);
    persist(); update({ editor: true });
    toast(`Removed ${removed.name}.`, { label: 'Undo', run: () => { S.trips.splice(at, 0, removed); sel = at; persist(); update({ editor: true }); } });
  }
});

// ---------- sharing ----------
async function copyLink() {
  const url = `${location.origin}${location.pathname}?s=${encodeState(S, { includeAccount: $('shareAccount').checked })}`;
  let ok = false;
  try { await navigator.clipboard.writeText(url); ok = true; } catch {
    const ta = document.createElement('textarea');
    ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  track('share_link');
  toast(ok ? 'Link copied. Paste it into Cruise Critic, Reddit or Facebook.' : 'Could not copy. The link is in your address bar.');
}
$('shareBtn').addEventListener('click', copyLink);
$('shareBtnTop').addEventListener('click', copyLink);
const card = async () => {
  try { await downloadSummaryCard(plan, S, tierBadge); track('summary_card'); toast('Summary card downloaded.'); } catch { toast('Could not make the picture in this browser.'); }
};
$('cardBtn').addEventListener('click', card);
$('cardBtnTop').addEventListener('click', card);

$('startOver').addEventListener('click', () => {
  track('start_over');
  const before = { trips: S.trips, sel };
  S.trips = [normalizeTrip({}, 1)];
  sel = 0;
  persist(); update({ editor: true });
  toast('Started a new plan.', { label: 'Undo', run: () => { S.trips = before.trips; sel = before.sel; persist(); update({ editor: true }); } });
});
$('forget').addEventListener('click', () => {
  if (store) { forgetProfile(store); store.removeItem(SCENARIO_KEY); }
  S.account = { stars: 0, points: 0, days: 0 };
  viewingShared = false;
  $('sharedBanner').hidden = true;
  setProfileStatus('Forgotten. Nothing is saved on this device now.');
  renderToday(); update(); persist();
  setTimeout(() => store?.removeItem(SCENARIO_KEY), 250);
});

$('useMine').addEventListener('click', () => {
  const profile = store ? loadProfile(store) : null;
  S.account = profile ? { stars: profile.stars, points: profile.points, days: profile.days } : { stars: 0, points: 0, days: 0 };
  viewingShared = false;
  $('sharedBanner').hidden = true;
  setProfileStatus(profile ? 'Using your saved figures.' : 'No saved figures yet. Type yours and they are saved on this device.', !!profile);
  renderToday(); persist(); update();
});

// ---------- install and offline ----------
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  // When an update's service worker takes over a page that was showing the old version, reload once.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('installApp').hidden = false; });
$('installApp').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null; $('installApp').hidden = true;
});
window.addEventListener('appinstalled', () => { $('installApp').hidden = true; track('install'); });

// ---------- start ----------
// Gauge labels at each tier threshold.
$('gTicks').innerHTML = CONFIG.tiers.map((t) => `<span style="left:${gaugePos(t.stars)}%"><b>${esc(t.name)}</b>${t.stars ? `${fmt(t.stars / 1000)}k` : '0'}</span>`).join('');
$('gTrack').innerHTML = CONFIG.tiers.map((t) => `<i style="background:var(--${{ Red: 'red', Gold: 'gold', Platinum: 'plat', Diamond: 'dia' }[t.name]})"></i>`).join('');
boot();
document.querySelectorAll('.rulesDate').forEach((el) => { el.textContent = longDate(CONFIG.rulesCheckedOn); });
renderToday();
renderCard();
update({ editor: true });
persist();

// Optional encrypted account (see account.js). The plan on screen is what gets saved.
acct = initAccount({
  getPlan: () => JSON.parse(JSON.stringify(S)),
  setPlan: (p) => {
    S = normalizeState(p);
    sel = 0; viewingShared = false;
    $('sharedBanner').hidden = true;
    if (store) saveProfile(store, S.account);
    renderToday(); update({ editor: true }); persist();
  },
  selected: () => sel,
  tripInfo: (i) => {
    const t = S.trips[i];
    if (!t) return null;
    const st = plan.steps.find((x) => x.index === i);
    return {
      trip: JSON.parse(JSON.stringify(t)), stars: st?.result?.stars ?? st?.stars ?? 0, points: st?.result?.points ?? st?.points ?? 0,
      shipName: (CONFIG.ships || []).find((x) => x.id === t.ship)?.name || '',
    };
  },
  addTrip: (t) => {
    if (S.trips.length >= WEB.maxTrips) { toast(`A plan holds up to ${WEB.maxTrips} cruises. Remove one first.`); return; }
    S.trips.push(normalizeTrip(t, S.trips.length + 1));
    sel = S.trips.length - 1;
    persist(); update({ editor: true });
  },
  toast,
});

pageView();
