// Scenario <-> URL. The whole scenario is a compact JSON object, base64url-encoded into ?s=.
// Everything read back from a link or from storage goes through normalizeState, so a broken or
// hand-edited link can never put bad values into the calculator.
import { purchaseItem } from '../shared/config.js';
import { WEB, blankState, blankTrip } from './planner.js';

const VERSION = 1;

const amount = (v, max = 1e7) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(x) && x > 0 ? Math.min(max, Math.round(x * 100) / 100) : 0;
};
const count = (v, min, max, dflt) => {
  const x = Math.floor(Number(v));
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : dflt;
};
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').slice(0, max);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

// Short keys keep links short enough for forum posts.
const TRIP_KEYS = {
  n: 'name', d: 'date', s: 'ship', dy: 'days', f: 'fare', fc: 'fareCredit', gt: 'guestsTotal', gy: 'guestsYours',
  x: 'excludedFareType', tx: 'taxes', a: 'air', in: 'insurance', g: 'gratuities', p: 'protection', t: 'transfers',
  o: 'onboard', oc: 'onboardCredit', op: 'onboardPointsPaid', ce: 'casinoEarned', cr: 'casinoRedeemed', os: 'onboardSC', ne: 'folioNoEarn',
};
const LONG = Object.fromEntries(Object.entries(TRIP_KEYS).map(([k, v]) => [v, k]));

/** Clean one cruise, filling anything missing with the defaults. */
export function normalizeTrip(raw, n = 1) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const t = blankTrip(n);
  const gt = count(r.guestsTotal, 1, 8, 2);
  return {
    name: text(r.name, 40) || t.name,
    date: isoDate(r.date),
    ship: text(r.ship, 40).replace(/[^a-z0-9-]/g, ''),
    days: count(r.days, 0, 120, 7),
    fare: amount(r.fare),
    fareCredit: amount(r.fareCredit),
    guestsTotal: gt,
    guestsYours: count(r.guestsYours, 1, gt, 1),
    excludedFareType: !!r.excludedFareType,
    taxes: amount(r.taxes), air: amount(r.air), insurance: amount(r.insurance),
    gratuities: amount(r.gratuities), protection: amount(r.protection), transfers: amount(r.transfers),
    onboard: amount(r.onboard), onboardCredit: amount(r.onboardCredit), onboardPointsPaid: amount(r.onboardPointsPaid),
    onboardSC: amount(r.onboardSC), folioNoEarn: amount(r.folioNoEarn),
    casinoEarned: amount(r.casinoEarned, 1e7), casinoRedeemed: amount(r.casinoRedeemed, 1e7),
    items: (Array.isArray(r.items) ? r.items : []).slice(0, WEB.maxItemsPerTrip)
      .map((p) => {
        const o = { item: purchaseItem(p?.item) ? p.item : 'other', when: p?.when === 'pre' ? 'pre' : 'onboard', amount: amount(p?.amount) };
        const label = text(p?.label, 40).trim();
        if (label) o.label = label; // a line read from a final folio, named after the place on it
        return o;
      }),
  };
}

/** Clean a whole scenario. */
export function normalizeState(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = blankState();
  const trips = (Array.isArray(r.trips) ? r.trips : []).slice(0, WEB.maxTrips).map((t, i) => normalizeTrip(t, i + 1));
  return {
    account: {
      stars: Math.round(amount(r.account?.stars, 1e8)),
      points: Math.round(amount(r.account?.points, 1e9)),
      days: count(r.account?.days, 0, 20000, 0),
    },
    settings: { countServiceCharge: r.settings?.countServiceCharge === undefined ? b.settings.countServiceCharge : !!r.settings.countServiceCharge },
    card: {
      on: !!r.card?.on,
      restaurantGrocery: amount(r.card?.restaurantGrocery, 1e6),
      other: amount(r.card?.other, 1e6),
      months: count(r.card?.months, 0, 36, 0),
      welcome: !!r.card?.welcome,
    },
    trips: trips.length ? trips : b.trips,
  };
}

// --- compact form: drop defaults and zeros ---
function compactTrip(t, i) {
  const blank = blankTrip(i + 1);
  const o = {};
  for (const [long, short] of Object.entries(LONG)) {
    const v = t[long];
    if (v === blank[long]) continue; // defaults are filled back in on decode
    o[short] = v === true ? 1 : v;
  }
  if (t.items?.length) o.i = t.items.map((p) => (p.label ? [p.item, p.when === 'pre' ? 'p' : 'o', p.amount, p.label] : [p.item, p.when === 'pre' ? 'p' : 'o', p.amount]));
  return o;
}

function expandTrip(o) {
  const t = {};
  for (const [short, long] of Object.entries(TRIP_KEYS)) if (o && short in o) t[long] = o[short];
  if (Array.isArray(o?.i)) t.items = o.i.map((p) => (Array.isArray(p) ? { item: p[0], when: p[1] === 'p' ? 'pre' : 'onboard', amount: p[2], label: p[3] } : null)).filter(Boolean);
  return t;
}

/** The scenario as a compact object. Account figures only when asked. */
export function compactState(state, { includeAccount = false } = {}) {
  const s = normalizeState(state);
  const o = { v: VERSION, t: s.trips.map(compactTrip) };
  if (includeAccount && (s.account.stars || s.account.points || s.account.days)) o.a = [s.account.stars, s.account.points, s.account.days];
  if (s.settings.countServiceCharge) o.sc = 1;
  const c = s.card;
  if (c.on || c.restaurantGrocery || c.other || c.welcome) o.c = [c.on ? 1 : 0, c.restaurantGrocery, c.other, c.months, c.welcome ? 1 : 0];
  return o;
}

export function expandState(o) {
  if (!o || typeof o !== 'object' || o.v !== VERSION) return null;
  const raw = { trips: Array.isArray(o.t) ? o.t.map(expandTrip) : [] };
  if (Array.isArray(o.a)) raw.account = { stars: o.a[0], points: o.a[1], days: o.a[2] };
  raw.settings = { countServiceCharge: !!o.sc };
  if (Array.isArray(o.c)) raw.card = { on: !!o.c[0], restaurantGrocery: o.c[1], other: o.c[2], months: o.c[3], welcome: !!o.c[4] };
  return { state: normalizeState(raw), hasAccount: Array.isArray(o.a) };
}

// --- base64url, UTF-8 safe (cruise names can hold any character) ---
function toB64url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** The ?s= value for a scenario. */
export function encodeState(state, opts) {
  return toB64url(JSON.stringify(compactState(state, opts)));
}

/** Read a ?s= value. Returns { state, hasAccount } or null if it is not a valid Sail Star Counter link. */
export function decodeState(param) {
  if (!param || typeof param !== 'string' || param.length > 20000) return null;
  try { return expandState(JSON.parse(fromB64url(param))); } catch { return null; }
}
