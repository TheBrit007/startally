// Every Carnival Rewards rule constant the app uses lives here.
// When Carnival changes a rule, edit the value below and run `npm test`.
// Sources (read December 13, 2026): see RULES.md. Re-check them before each release.

import { PURCHASES, SHIPS } from './catalogue.js';

export const CONFIG = Object.freeze({
  rulesCheckedOn: '2026-12-13',
  pricesCheckedOn: '2026-12-13',

  // Where "Open my Carnival account" goes. Opens in the phone's browser, never inside the app.
  accountUrl: 'https://carnivalrewards.com',

  // Base earning: Points and Stars per $1 USD of Qualifying Purchases paid with Eligible Tender.
  base: Object.freeze({ pointsPerDollar: 3, starsPerDollar: 3 }),

  // Carnival's automatic service charge on drinks, specialty dining and spa (items with serviceCharge: true).
  // Not published whether it earns, so the app has a setting, off by default.
  serviceCharge: Object.freeze({ rate: 0.20, countsByDefault: false }),

  // Casino: Points = earned - redeemed for FunPlay; Stars = all earned.
  casino: Object.freeze({ pointsPerCasinoPointLeft: 1, starsPerCasinoPointEarned: 1 }),

  // Carnival Rewards Mastercard (primary cardholder only). These are the card's own
  // rates, on top of the program's base earning for eligible Carnival purchases.
  card: Object.freeze({
    carnivalEligible: Object.freeze({ points: 3, stars: 1 }),
    restaurantGrocery: Object.freeze({ points: 2, stars: 1 }),
    other: Object.freeze({ points: 1, stars: 1 }),
  }),

  // Milestones by lifetime days sailed.
  milestones: Object.freeze({
    first: Object.freeze({ days: 50, points: 5000 }),
    every: Object.freeze({ days: 100, points: 10000 }),
  }),

  // Status tiers by Stars earned in the current window, lowest first.
  tiers: Object.freeze([
    Object.freeze({ name: 'Red', stars: 0 }),
    Object.freeze({ name: 'Gold', stars: 10000 }),
    Object.freeze({ name: 'Platinum', stars: 50000 }),
    Object.freeze({ name: 'Diamond', stars: 100000 }),
  ]),

  // Earning windows. Stars reset to zero at the start of each window.
  // First window: Sep 1, 2026 to Dec 31, 2028. Then two-year windows from Jan 1, 2029.
  windows: Object.freeze({
    firstStart: '2026-09-01',
    firstEnd: '2028-12-31',
    lengthYears: 2,
    // A tier earned in a window is kept for the rest of it plus this many years.
    enjoymentYears: 2,
  }),

  // Ships and everything you can buy, generated from research/*.json by tools/build_catalogue.py
  // (see catalogue.js). Each item:
  //   when:   'pre' (bought before sailing), 'onboard', or both
  //   earns:  'yes' | 'no' (reason shown) | 'unclear' (not counted, reason shown)
  //   ships:  'all' or a list of ship ids that sell it
  //   serviceCharge: true when Carnival adds its service charge on top (see serviceCharge above)
  //   price:  typical price, prefilled and always editable: { amount, per: 'day'|'person'|'cruise'|'each',
  //           from, onboard (onboard price when it differs), prefill: false (hint only), unconfirmed
  //           (not from a Carnival site), includesServiceCharge, note, source }
  //   priceByShip: { shipId: overrides } where a ship's price differs.
  ships: SHIPS,
  purchases: PURCHASES,
});

/** Is a catalogue item sold on this ship? No ship chosen means everything is shown. */
export function soldOnShip(item, shipId) {
  return !shipId || !item.ships || item.ships === 'all' || item.ships.includes(shipId);
}

/** The item's typical price on a ship: a per-ship override if there is one, else the fleet price. */
export function priceFor(item, shipId) {
  if (!item || !item.price) return null;
  const o = shipId && item.priceByShip && item.priceByShip[shipId];
  return o ? { ...item.price, ...o } : item.price;
}

/** Look up a purchase item by id. */
export function purchaseItem(id, cfg = CONFIG) {
  for (const g of cfg.purchases) for (const it of g.items) if (it.id === id) return { ...it, group: g.group };
  return null;
}
