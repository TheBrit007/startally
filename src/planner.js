// Multi-cruise planner for the web app. Pure logic, no DOM: runs the same in the page and in tests.
// Each cruise goes through the shared single-cruise calculator (www/src/calc.js), in order, so the
// Stars already earned this window and the days sailed carry forward from one cruise to the next.
// The build step rewrites these imports to ../shared/ (see tools/build_web.mjs).
import { CONFIG, purchaseItem } from '../shared/config.js';
import { calculate, tierFor, windowFor } from '../shared/calc.js';

const num = (v) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(x) && x > 0 ? x : 0;
};

// Web-only settings that are not Carnival rules but app choices.
export const WEB = Object.freeze({
  // Card welcome offer, as published when rules were checked (RULES.md): Points only, limited time.
  // It never counts toward tier, because Carnival pays it in Points, not Stars.
  welcomeOffer: Object.freeze({ points: 50000, spend: 1000, days: 90 }),
  maxTrips: 12,
  maxItemsPerTrip: 80,
});

/** A blank cruise. Amounts in dollars, casino in casino points. */
export function blankTrip(n = 1) {
  return {
    name: `Cruise ${n}`, date: '', ship: '', days: 7,
    fare: 0, fareCredit: 0, guestsTotal: 2, guestsYours: 1, excludedFareType: false,
    taxes: 0, air: 0, insurance: 0,
    gratuities: 0, protection: 0, transfers: 0,
    onboard: 0, onboardCredit: 0, onboardPointsPaid: 0,
    // From a final folio: the 20% service charge inside its prices (counted only with the setting on),
    // and folio charges that never earn (casino, medical, donations), shown as excluded.
    onboardSC: 0, folioNoEarn: 0,
    casinoEarned: 0, casinoRedeemed: 0,
    items: [], // [{ item, when: 'pre'|'onboard', amount }]
  };
}

/** A blank scenario. `account` is where the member stands today. */
export function blankState() {
  return {
    account: { stars: 0, points: 0, days: 0 },
    settings: { countServiceCharge: CONFIG.serviceCharge.countsByDefault },
    card: { on: false, restaurantGrocery: 0, other: 0, months: 0, welcome: false },
    trips: [blankTrip(1)],
  };
}

/** Whole months from `today` to the end of the window, at least 1. Used for monthly card spending. */
export function monthsLeft(today, cfg = CONFIG) {
  const w = windowFor(today, cfg) || windowFor(cfg.windows.firstStart, cfg);
  const [y1, m1] = today.slice(0, 7).split('-').map(Number);
  const [y2, m2] = w.end.slice(0, 7).split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1) + 1);
}

function tripInput(t, extra) {
  const sc = extra.countServiceCharge ? num(t.onboardSC) : 0;
  return {
    fare: t.fare, fareCredit: t.fareCredit, guestsTotal: t.guestsTotal, guestsYours: t.guestsYours,
    excludedFareType: !!t.excludedFareType, taxes: t.taxes, air: t.air,
    gratuities: t.gratuities, protection: t.protection, transfers: t.transfers,
    onboard: num(t.onboard) + sc, onboardCredit: t.onboardCredit, onboardPointsPaid: t.onboardPointsPaid,
    casinoEarned: t.casinoEarned, casinoRedeemed: t.casinoRedeemed,
    daysThis: t.days,
    purchases: (t.items || []).map((p) => ({ item: p.item, when: p.when, amount: p.amount })),
    ...extra,
  };
}

// Lines read from a folio are 'Something not listed' to the calculator; show them by their own name.
function labelRows(t, r) {
  const used = new Set();
  (t.items || []).forEach((p) => {
    if (!p.label) return;
    const i = r.rows.findIndex((row, k) => !used.has(k) && row.spend !== null && Math.abs(row.spend - num(p.amount)) < 0.005
      && row.label === (purchaseItem(p.item)?.name || ''));
    if (i >= 0) { used.add(i); r.rows[i] = { ...r.rows[i], label: p.label, note: 'From your final folio' }; }
  });
}

// Folio amounts the calculator has no input for, shown in the breakdown as not counted.
function folioRows(t, r, countSC, cfg) {
  const sc = num(t.onboardSC);
  if (sc > 0 && !countSC) {
    r.rows.push({ label: `${Math.round(cfg.serviceCharge.rate * 100)}% service charge in folio prices`, spend: sc, points: 0, stars: 0, excluded: true,
      note: 'Not counted: Carnival has not said whether it earns. You can change this in the settings' });
  }
  const ne = num(t.folioNoEarn);
  if (ne > 0) r.rows.push({ label: 'Folio charges that do not earn', note: 'Casino, medical, donations and similar', spend: ne, points: 0, stars: 0, excluded: true });
}

const crossedBetween = (before, after, cfg) =>
  cfg.tiers.filter((t) => t.stars > 0 && t.stars > before && t.stars <= after).map((t) => t.name);

/** One pass over the scenario, with the card on or off. */
function run(state, cardOn, today, cfg) {
  const win = windowFor(today, cfg) || windowFor(cfg.windows.firstStart, cfg);
  let stars = num(state.account.stars);
  let days = num(state.account.days);
  const steps = [];
  const by = { spendStars: 0, casinoStars: 0, cardStars: 0, everydayStars: 0,
    spendPoints: 0, casinoPoints: 0, cardPoints: 0, everydayPoints: 0, milestonePoints: 0, welcomePoints: 0 };
  let points = 0;
  let spend = 0;

  (state.trips || []).forEach((t, index) => {
    const nextWindow = !!(t.date && t.date > win.end);
    const r = calculate(tripInput(t, {
      starsThisWindow: nextWindow ? 0 : stars,
      daysBefore: days,
      // With the card, every eligible Carnival dollar is assumed to go on it (the calculator caps it at eligible spend).
      cardCarnival: cardOn ? 1e12 : 0,
      countServiceCharge: !!state.settings?.countServiceCharge,
    }), cfg);
    folioRows(t, r, !!state.settings?.countServiceCharge, cfg);
    labelRows(t, r);
    const spendStars = r.spend * cfg.base.starsPerDollar;
    const spendPoints = r.spend * cfg.base.pointsPerDollar;
    const cardStars = cardOn ? r.spend * cfg.card.carnivalEligible.stars : 0;
    const cardPoints = cardOn ? r.spend * cfg.card.carnivalEligible.points : 0;
    const excluded = r.rows.filter((row) => row.excluded && row.spend > 0).reduce((s, row) => s + row.spend, 0) + num(t.insurance);
    const step = { index, name: t.name || `Cruise ${index + 1}`, date: t.date || '', result: r, excluded,
      stars: r.stars, points: r.points, nextWindow, starsBefore: stars, starsAfter: stars, crossed: [] };
    days += num(t.days);
    points += r.points;
    if (!nextWindow) {
      step.starsAfter = stars + r.stars;
      step.crossed = crossedBetween(stars, step.starsAfter, cfg);
      stars = step.starsAfter;
      spend += r.spend;
      by.spendStars += spendStars;
      by.casinoStars += r.casino.stars;
      by.cardStars += cardStars;
    }
    by.spendPoints += spendPoints;
    by.casinoPoints += r.casino.points;
    by.cardPoints += cardPoints;
    by.milestonePoints += r.milestones.points;
    steps.push(step);
  });

  // Everyday card spending, spread over the rest of the window: Stars count toward tier, after the cruises.
  if (cardOn) {
    const c = state.card || {};
    const months = num(c.months) || monthsLeft(today, cfg);
    const rg = num(c.restaurantGrocery) * months;
    const other = num(c.other) * months;
    const K = cfg.card;
    const eStars = rg * K.restaurantGrocery.stars + other * K.other.stars;
    const ePoints = rg * K.restaurantGrocery.points + other * K.other.points;
    if (eStars > 0) {
      const before = stars;
      stars += eStars;
      steps.push({ index: -1, name: 'Everyday card spending', everyday: true, months, stars: Math.round(eStars), points: Math.round(ePoints),
        starsBefore: before, starsAfter: stars, crossed: crossedBetween(before, stars, cfg), excluded: 0, nextWindow: false });
    }
    by.everydayStars = eStars;
    by.everydayPoints = ePoints;
    points += ePoints;
    if (c.welcome) { by.welcomePoints = WEB.welcomeOffer.points; points += WEB.welcomeOffer.points; }
  }

  const starsEarned = stars - num(state.account.stars);
  const tier = tierFor(stars, cfg);
  return {
    steps,
    window: win,
    spend,
    starsStart: Math.round(num(state.account.stars)),
    starsEarned: Math.round(starsEarned),
    starsTotal: Math.round(stars),
    pointsEarned: Math.round(points),
    pointsBalance: Math.round(num(state.account.points) + points),
    tier,
    by,
    gap: gapTo(tier, stars, cfg),
  };
}

/** Stars still needed for the next tier, and the eligible Carnival spend that would earn them. */
export function gapTo(tier, stars, cfg = CONFIG) {
  if (!tier.next) return null;
  const need = Math.max(0, Math.ceil(tier.next.stars - stars));
  const rate = cfg.base.starsPerDollar;
  const withCard = rate + cfg.card.carnivalEligible.stars;
  return { tier: tier.next.name, stars: need, dollars: Math.ceil(need / rate), dollarsWithCard: Math.ceil(need / withCard), rate, withCard };
}

/**
 * The whole two-year plan: every cruise in order, running Stars, which cruise crosses each tier,
 * totals, and the same plan with and without the Carnival Rewards Mastercard.
 */
export function planWindow(state, today = new Date().toISOString().slice(0, 10), cfg = CONFIG) {
  const s = state || blankState();
  const cardOn = !!s.card?.on;
  const main = run(s, cardOn, today, cfg);
  const withCard = cardOn ? main : run(s, true, today, cfg);
  const without = cardOn ? run(s, false, today, cfg) : main;
  return {
    ...main,
    compare: {
      without: { stars: without.starsTotal, points: without.pointsEarned, tier: without.tier.current.name },
      with: { stars: withCard.starsTotal, points: withCard.pointsEarned, tier: withCard.tier.current.name },
    },
  };
}
