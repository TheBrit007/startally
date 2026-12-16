// Pure calculation logic. No DOM access, so it runs the same in the app and in tests.
import { CONFIG, priceFor, purchaseItem } from './config.js';

const num = (v) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(x) && x > 0 ? x : 0;
};
const whole = (v) => Math.floor(num(v));

/** Fare Points/Stars are split equally across everyone in the stateroom; only your share counts. */
export function fareShare({ fare, fareCredit = 0, guestsTotal = 1, guestsYours = 1, excludedFareType = false }) {
  const total = Math.max(1, whole(guestsTotal));
  const yours = Math.min(total, Math.max(1, whole(guestsYours)));
  const cash = excludedFareType ? 0 : Math.max(0, num(fare) - num(fareCredit));
  return { cash, share: (cash * yours) / total, guestsTotal: total, guestsYours: yours };
}

/**
 * Resolve itemised purchases ({ item, amount, when }) against the catalogue in config.
 * Unknown item ids are treated as "Something not listed". Zero amounts are dropped.
 */
export function purchaseLines(list, cfg = CONFIG) {
  return (Array.isArray(list) ? list : []).map((p) => {
    const it = purchaseItem(p.item, cfg) || purchaseItem('other', cfg);
    const amount = num(p.amount);
    const when = p.when === 'pre' ? 'pre' : 'onboard';
    let note = it.note || '';
    if (it.earns === 'no') note = it.reason;
    if (it.earns === 'unclear') note = `Not counted: ${it.reason}`;
    return { id: it.id, label: it.name, group: it.group, amount, when, counts: it.earns === 'yes', earns: it.earns, note,
      serviceCharge: !!it.serviceCharge && it.earns === 'yes' };
  }).filter((p) => p.amount > 0);
}

/** Casino: Points for what is left after FunPlay redemptions, Stars for everything earned. */
export function casino(earned, redeemed, cfg = CONFIG) {
  const e = num(earned);
  const r = Math.min(num(redeemed), e);
  return {
    earned: e,
    redeemed: r,
    points: (e - r) * cfg.casino.pointsPerCasinoPointLeft,
    stars: e * cfg.casino.starsPerCasinoPointEarned,
  };
}

/** Milestones crossed on this cruise (passing a day count, not already past it before). */
export function milestones(daysBefore, daysThis, cfg = CONFIG) {
  const before = num(daysBefore);
  const after = before + num(daysThis);
  const { first, every } = cfg.milestones;
  const hit = [];
  if (first.days > before && first.days <= after) hit.push({ days: first.days, points: first.points });
  for (let d = every.days; d <= after; d += every.days) {
    if (d > before) hit.push({ days: d, points: every.points });
  }
  return { hit, points: hit.reduce((s, m) => s + m.points, 0) };
}

/** Highest tier reached for a Stars total, plus the next tier (or null at the top). */
export function tierFor(stars, cfg = CONFIG) {
  const total = num(stars);
  let index = 0;
  cfg.tiers.forEach((t, i) => { if (total >= t.stars) index = i; });
  return { current: cfg.tiers[index], next: cfg.tiers[index + 1] || null, stars: total };
}

const addYears = (iso, years) => `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;

/**
 * The earning window containing a date ('YYYY-MM-DD' or Date). Returns null before the program
 * launched. `statusKeptUntil` is the last day a tier earned in this window is kept.
 */
export function windowFor(date, cfg = CONFIG) {
  const iso = typeof date === 'string' ? date.slice(0, 10) : date.toISOString().slice(0, 10);
  const w = cfg.windows;
  let start;
  let end;
  if (iso < w.firstStart) return null;
  if (iso <= w.firstEnd) {
    start = w.firstStart;
    end = w.firstEnd;
  } else {
    const firstYear = Number(w.firstEnd.slice(0, 4)) + 1; // windows after the first start Jan 1
    const n = Math.floor((Number(iso.slice(0, 4)) - firstYear) / w.lengthYears);
    const y = firstYear + n * w.lengthYears;
    start = `${y}-01-01`;
    end = `${y + w.lengthYears - 1}-12-31`;
  }
  return { start, end, statusKeptUntil: addYears(end, w.enjoymentYears) };
}

/**
 * Full estimate for one cruise. Inputs are dollar amounts, counts and casino points; anything
 * missing, negative or non-numeric counts as 0. Rows are unrounded; totals are rounded.
 */
export function calculate(input = {}, cfg = CONFIG) {
  const i = input;
  const B = cfg.base;
  const rows = [];
  const add = (label, note, spend, points, stars, excluded = false) =>
    rows.push({ label, note, spend, points, stars, excluded });

  let spend = 0;
  let points = 0;
  let stars = 0;

  // 1. Fare
  const f = fareShare({
    fare: i.fare, fareCredit: i.fareCredit, guestsTotal: i.guestsTotal, guestsYours: i.guestsYours,
    excludedFareType: !!i.excludedFareType,
  });
  add('Cruise fare, your share',
    `Paid in cash, split ${f.guestsYours} of ${f.guestsTotal} guests${num(i.fareCredit) > 0 ? '. Credit-funded part removed.' : ''}`,
    f.share, f.share * B.pointsPerDollar, f.share * B.starsPerDollar);
  spend += f.share;
  if (i.excludedFareType && num(i.fare) > 0) {
    add('Cruise fare', 'Charter, giveaway, working-rate and casino group fares do not earn', num(i.fare), 0, 0, true);
  }

  // 2. Other pre-cruise purchases
  [['Gratuities', i.gratuities], ['Vacation Protection', i.protection], ['Transfers', i.transfers],
    ['Pre-cruise extras', i.preCruise]].forEach(([label, v]) => {
    const x = num(v);
    if (x > 0) { add(label, '', x, x * B.pointsPerDollar, x * B.starsPerDollar); spend += x; }
  });
  const items = purchaseLines(i.purchases, cfg);
  items.filter((p) => p.when === 'pre').forEach((p) => {
    if (p.counts) { add(p.label, p.note, p.amount, p.amount * B.pointsPerDollar, p.amount * B.starsPerDollar); spend += p.amount; }
    else add(p.label, p.note, p.amount, 0, 0, true);
  });
  // Carnival adds a service charge to drinks, specialty dining and spa. Whether it earns is not
  // published, so it is counted only when the user turns the setting on.
  const SC = cfg.serviceCharge;
  const countSC = i.countServiceCharge === undefined ? SC.countsByDefault : !!i.countServiceCharge;
  const scRow = (when) => {
    const base = items.filter((p) => p.when === when && p.serviceCharge).reduce((t, p) => t + p.amount, 0);
    const amt = Math.round(base * SC.rate * 100) / 100;
    if (amt <= 0) return 0;
    const label = `${Math.round(SC.rate * 100)}% service charge${when === 'pre' ? ' (pre-cruise)' : ' (onboard)'}`;
    if (countSC) { add(label, 'On drinks, specialty dining and spa. Counted because the setting is on', amt, amt * B.pointsPerDollar, amt * B.starsPerDollar); return amt; }
    add(label, 'Not counted: Carnival has not said whether it earns. You can change this in the settings', amt, 0, 0, true);
    return 0;
  };
  spend += scRow('pre');

  // 3. Onboard: everything charged, then credits and points used come off the top.
  let obGross = num(i.onboard);
  if (obGross > 0) add('Onboard charges', '', obGross, obGross * B.pointsPerDollar, obGross * B.starsPerDollar);
  items.filter((p) => p.when === 'onboard').forEach((p) => {
    if (p.counts) { add(p.label, p.note, p.amount, p.amount * B.pointsPerDollar, p.amount * B.starsPerDollar); obGross += p.amount; }
    else add(p.label, p.note, p.amount, 0, 0, true);
  });
  obGross += scRow('onboard');
  const obc = Math.min(num(i.onboardCredit), obGross);
  const obPts = Math.min(num(i.onboardPointsPaid), obGross - obc);
  if (num(i.onboardCredit) > 0) add('Onboard credit used', 'Credits do not earn, so this comes off the charges above', -obc, -obc * B.pointsPerDollar, -obc * B.starsPerDollar, true);
  if (num(i.onboardPointsPaid) > 0) add('Paid with Rewards Points', 'Spending points does not earn, so this comes off the charges above', -obPts, -obPts * B.pointsPerDollar, -obPts * B.starsPerDollar, true);
  spend += obGross - obc - obPts;
  if (num(i.onboardExcluded) > 0) add('Excluded onboard charges', 'Medical, sales tax, donations, parking, penalties and fees', num(i.onboardExcluded), 0, 0, true);
  if (num(i.fareCredit) > 0) add('Fare paid with credits or points', 'Not funded by your own spending', num(i.fareCredit), 0, 0, true);
  if (num(i.taxes) > 0) add('Taxes, port fees, required fees', 'Excluded by the program', num(i.taxes), 0, 0, true);
  if (num(i.air) > 0) add('Fly2Fun flights', 'Excluded by the program', num(i.air), 0, 0, true);

  // 4. Casino
  const c = casino(i.casinoEarned, i.casinoRedeemed, cfg);
  if (c.earned > 0) {
    add('Casino', `Points: ${c.earned} earned minus ${c.redeemed} redeemed. Stars: all ${c.earned} earned`, null, c.points, c.stars);
    points += c.points;
    stars += c.stars;
  }

  // 5. Mastercard. Carnival card spending can't exceed the eligible spending above.
  const K = cfg.card;
  const ccEligible = Math.min(num(i.cardCarnival), spend);
  if (ccEligible > 0) {
    add('Mastercard on Carnival spending',
      `Extra ${K.carnivalEligible.points} points and ${K.carnivalEligible.stars} Star per $1${num(i.cardCarnival) > spend ? ' (capped at your eligible spend)' : ''}`,
      ccEligible, ccEligible * K.carnivalEligible.points, ccEligible * K.carnivalEligible.stars);
    points += ccEligible * K.carnivalEligible.points;
    stars += ccEligible * K.carnivalEligible.stars;
  }
  const cr = num(i.cardRestaurantGrocery);
  if (cr > 0) {
    add('Mastercard at restaurants and grocery', `${K.restaurantGrocery.points} points and ${K.restaurantGrocery.stars} Star per $1`, cr, cr * K.restaurantGrocery.points, cr * K.restaurantGrocery.stars);
    points += cr * K.restaurantGrocery.points;
    stars += cr * K.restaurantGrocery.stars;
  }
  const co = num(i.cardOther);
  if (co > 0) {
    add('Mastercard everything else', `${K.other.points} point and ${K.other.stars} Star per $1`, co, co * K.other.points, co * K.other.stars);
    points += co * K.other.points;
    stars += co * K.other.stars;
  }

  points += spend * B.pointsPerDollar;
  stars += spend * B.starsPerDollar;

  // 6. Milestones
  const m = milestones(i.daysBefore, i.daysThis, cfg);
  if (m.points > 0) {
    add('Milestone bonus', `Reaching ${m.hit.map((h) => h.days).join(' and ')} days sailed. You must be enrolled`, null, m.points, 0);
    points += m.points;
  }

  const starsAfter = num(i.starsThisWindow) + stars;
  return {
    rows,
    spend,
    points: Math.round(points),
    stars: Math.round(stars),
    starsAfter: Math.round(starsAfter),
    tier: tierFor(starsAfter, cfg),
    milestones: m,
    casino: c,
    fare: f,
  };
}

const money = (x) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;
const PER = { day: 'per day', person: 'per person', cruise: 'per cruise', each: 'each' };

/**
 * Typical price for a catalogue item on a ship, for buying it pre-cruise or onboard. `amount` is what
 * to prefill (per-day prices times the days on this cruise, rounded to cents), or null when there is
 * no price or it is a hint only. `text` describes it, e.g. "Typical: from $59.99 per day x 7 days".
 */
export function typicalPrice(itemId, daysThis, shipId = '', when = 'pre', cfg = CONFIG) {
  const it = purchaseItem(itemId, cfg);
  const pr = priceFor(it, shipId);
  if (!pr) return { amount: null, text: '' };
  const unit = when === 'onboard' && pr.onboard ? pr.onboard : pr.amount;
  const days = Math.max(1, Math.floor(num(daysThis)));
  const bits = [pr.note, when === 'onboard' && pr.onboard ? 'onboard price, estimated' : '',
    pr.includesServiceCharge ? 'service charge included' : '', pr.unconfirmed ? 'not from Carnival' : '']
    .filter(Boolean).join('; ');
  const base = `Typical: ${pr.from ? 'from ' : ''}${money(unit)} ${PER[pr.per] || ''}${bits ? ` (${bits})` : ''}`;
  if (pr.prefill === false) return { amount: null, text: base };
  if (pr.per === 'day') {
    return { amount: Math.round(unit * days * 100) / 100, text: `${base} x ${days} day${days === 1 ? '' : 's'}` };
  }
  return { amount: unit, text: base };
}
