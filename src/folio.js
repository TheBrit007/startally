// Reads a Carnival final folio (the Sail & Sign statement PDF) from its text lines and sorts every
// charge into the boxes the planner already has. Pure logic, no DOM, no PDF code: the page turns the
// PDF into lines (folio-pdf.js) and tests feed lines directly. Nothing here is stored or sent anywhere;
// guest names are only shown in the review dialog so the member can pick whose folios are theirs.
//
// Rules (RULES.md): onboard purchases earn for the guest whose folio they are on; casino charges,
// taxes, medical, donations, fines and similar do not earn; credits (onboard credit, Cruise Cash) do
// not earn, so they come off the charges. Prices on the folio include Carnival's 20% service charge
// on drinks, specialty dining and similar, which the app counts only when its setting is on.

const MONEY = '\\(?-?\\$?[\\d,]+\\.\\d{2}\\)?';
const ROW = new RegExp(`^(\\d{1,2}/\\d{1,2}/\\d{4})\\s+(\\d{1,2}:\\d{2}\\s*[AP]M)\\s+(.+?)\\s+(\\d{4,7})\\s+((?:(?:CR)?${MONEY}\\s*){1,2})$`, 'i');
const ROW_NO_FOLIO = new RegExp(`^(\\d{1,2}/\\d{1,2}/\\d{4})\\s+(\\d{1,2}:\\d{2}\\s*[AP]M)\\s+(.+?)\\s+((?:(?:CR)?${MONEY}\\s*){1,2})$`, 'i');
const TOKEN = new RegExp(`(CR)?(${MONEY})`, 'gi');

const cents = (s) => {
  const neg = /^\(|-/.test(s);
  const v = Math.round(parseFloat(s.replace(/[^\d.]/g, '')) * 100);
  return Number.isFinite(v) ? (neg ? -v : v) : 0;
};
const isoFromUS = (s) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s || '');
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
};
const dayNumber = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;

/** "MR JOHN SAMPLE" -> "John Sample". */
export function tidyName(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/^(MR|MRS|MS|MISS|MSTR|MASTER|DR|MX)\.?\s+/i, '').trim().toLowerCase()
    .replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase());
}

/**
 * Parse the statement's text lines. Amount tokens may carry a "CR" prefix when the PDF reader knows
 * they sit in the Credits column; otherwise a row's second amount is its credit.
 */
export function parseFolio(lines) {
  const out = { ship: '', sailDate: '', guests: [], rows: [], totals: { charges: null, credits: null }, unread: [] };
  for (const raw of lines || []) {
    const line = String(raw).replace(/\s+/g, ' ').trim();
    if (!line) continue;
    let m;
    if (!out.ship && (m = /\bShip:\s*(.+?)(?:\s+(?:Sail Date|Cabin Section|Printed On):|$)/i.exec(line))) out.ship = m[1].trim();
    if (!out.sailDate && (m = /\bSail Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(line))) out.sailDate = isoFromUS(m[1]);
    if ((m = /^Folio\s+(\d{4,7})\s+(\*)?\s*(.+?)(?:\s+\$[\d,]+\.\d{2})?$/i.exec(line))) {
      if (!out.guests.some((g) => g.folio === m[1])) out.guests.push({ folio: m[1], name: tidyName(m[3]), responsible: !!m[2] });
      continue;
    }
    if ((m = /^TOTAL CHARGES\s+(?:CR)?(\S+)/i.exec(line))) { out.totals.charges = cents(m[1]); continue; }
    if ((m = /^TOTAL CREDITS\s+(?:CR)?(\S+)/i.exec(line))) { out.totals.credits = cents(m[1]); continue; }
    let folio = '';
    let desc;
    let date;
    let money;
    if ((m = ROW.exec(line))) [, date, , desc, folio, money] = m;
    else if ((m = ROW_NO_FOLIO.exec(line))) [, date, , desc, money] = m;
    else {
      if (/^\d{1,2}\/\d{1,2}\/\d{4}\s/.test(line)) out.unread.push(line);
      continue;
    }
    const toks = [...money.matchAll(TOKEN)].map((t) => ({ cr: !!t[1], v: cents(t[2]) }));
    let charge = 0;
    let credit = 0;
    if (toks.some((t) => t.cr)) toks.forEach((t) => { if (t.cr) credit += t.v; else charge += t.v; });
    else { charge = toks[0]?.v || 0; credit = toks[1]?.v || 0; }
    // A negative charge is a credit written the other way round.
    if (charge < 0) { credit += -charge; charge = 0; }
    out.rows.push({ date: isoFromUS(date), desc: desc.trim(), folio, charge, credit });
  }
  if (!out.guests.length) {
    const ids = [...new Set(out.rows.map((r) => r.folio).filter(Boolean))];
    out.guests = (ids.length ? ids : ['']).map((f, i) => ({ folio: f, name: '', responsible: i === 0 }));
  }
  if (!out.guests.some((g) => g.responsible)) out.guests[0].responsible = true;
  out.rows.forEach((r) => { if (!r.folio) r.folio = out.guests[0].folio; });
  const last = out.rows.reduce((d, r) => (r.date > d ? r.date : d), '');
  out.nights = out.sailDate && last > out.sailDate ? Math.min(60, dayNumber(last) - dayNumber(out.sailDate)) : 0;
  const sumC = out.rows.reduce((s, r) => s + r.charge, 0);
  const sumK = out.rows.reduce((s, r) => s + r.credit, 0);
  out.read = { charges: sumC, credits: sumK };
  out.totalsMatch = out.totals.charges !== null ? out.totals.charges === sumC && (out.totals.credits === null || out.totals.credits === sumK) : null;
  return out;
}

const SC_PLACES = /\b(BAR|BARS|LOUNGE|PUB|COFFEE|CAFE|ESPRESSO|BEVERAGE|DRINKS?|WINE|BREW\w*|STEAKHOUSE|BONSAI|TEPPANYAKI|SUSHI|CUCINA|CHEF'?S|SEAFOOD SHACK|PIG\s*(&|AND)?\s*ANCHOR|JI\s?JI|FAHRENHEIT|ROCKSALT|EMERIL'?S|SPA|SALON|SRVC)\b/i;

/** Kinds of folio line, in the order they are tested. */
export function classify(desc) {
  const d = String(desc || '').toUpperCase();
  if (/^ADDITIONAL\b.*GRATUIT/.test(d) || /\bTIP\b/.test(d)) return 'tip';
  if (/GRATUIT|HOTEL SERVICE CHARGE|CREW APPRECIATION/.test(d)) return 'gratuity';
  if (/PRE-?SALE|PRE-?PAID|PRE-?PURCHASE|PRE-?CRUISE|PRE-?BOOK/.test(d)) return 'presale';
  if (/ONBOARD CREDIT|SHIPBOARD CREDIT|SHIP BOARD CREDIT|\bOBC\b|CRUISE CASH|BONUS CREDIT|PROMO|COMPLIMENTARY|GIFT CARD|FUN ?CREDIT/.test(d)) return 'obc';
  if (/GAMING|CASINO|SLOT|POKER|BLACKJACK|TABLE GAME/.test(d)) return 'casino';
  if (/MEDICAL|INFIRMARY|DOCTOR|PHARMAC|DONATION|ST\.? JUDE|CHARITY|\bTAX|PORT FEE|GOVERNMENT|\bFINE\b|PENALTY|PARKING|SMOKING|CASH ADVANCE|\bATM\b|CURRENCY|BINGO|CUSTOMS/.test(d)) return 'noearn';
  if (/PAYMENT|DEPOSIT|SETTLE|CREDIT CARD|\bVISA\b|MASTERCARD|AMEX|AMERICAN EXPRESS|DISCOVER|REFUND CHECK/.test(d)) return 'payment';
  return 'onboard';
}

/** The part of a folio price that is Carnival's 20% service charge, or 0 when it does not look included. */
export function serviceChargePart(desc, charge, rate = 0.2) {
  if (charge <= 0 || !SC_PLACES.test(desc)) return 0;
  const base = charge / (1 + rate);
  // Menu prices are whole nickels, so a price with the charge added divides back to one exactly.
  if (Math.abs(base - Math.round(base)) > 1e-6 || Math.round(base) % 5 !== 0) return 0;
  return charge - Math.round(base);
}

const LABEL = {
  onboard: 'Onboard purchase', tip: 'Extra tip', gratuity: 'Gratuities', presale: 'Booked before sailing',
  obc: 'Onboard credit', casino: 'Casino', noearn: 'Does not earn', payment: 'Payment', refund: 'Refund or adjustment',
};

/**
 * Sort the chosen folios' lines into the planner's boxes. Amounts in dollars.
 * `folios` is a list of folio numbers whose purchases are the member's.
 */
export function summarizeFolio(parsed, folios, { serviceRate = 0.2 } = {}) {
  const mine = new Set(folios);
  const c = { onboard: 0, sc: 0, refunds: 0, obc: 0, gratuities: 0, casino: 0, noEarn: 0, presale: [] };
  const lines = [];
  for (const r of parsed.rows) {
    if (!mine.has(r.folio) || (!r.charge && !r.credit)) continue;
    let kind = classify(r.desc);
    let sc = 0;
    if (kind === 'onboard' || kind === 'tip') {
      c.onboard += r.charge;
      if (kind === 'onboard') { sc = serviceChargePart(r.desc, r.charge, serviceRate); c.sc += sc; }
      if (r.credit) { c.refunds += r.credit; if (!r.charge) kind = 'refund'; }
    } else if (kind === 'gratuity') {
      // Prepaid gratuities show as a charge and a matching credit: what was paid is the charge.
      c.gratuities += r.charge;
    } else if (kind === 'presale') {
      c.refunds += r.credit;
      c.onboard += r.charge;
      if (r.credit) c.presale.push({ item: /EXCURSION|TOUR/i.test(r.desc) ? 'excursion' : 'other', amount: r.credit / 100, desc: r.desc });
    } else if (kind === 'obc') {
      c.obc += r.credit;
      c.onboard += r.charge;
    } else if (kind === 'casino') {
      c.casino += r.charge - r.credit;
    } else if (kind === 'noearn') {
      c.noEarn += r.charge - r.credit;
    }
    lines.push({ ...r, kind, label: LABEL[kind], sc });
  }
  const onboardCents = Math.max(0, c.onboard - c.sc - c.refunds);
  const scCents = Math.max(0, Math.min(c.sc, c.onboard - c.refunds));
  const d = (v) => Math.round(Math.max(0, v)) / 100;
  return {
    onboard: d(onboardCents),
    onboardSC: d(scCents),
    onboardCredit: d(c.obc),
    gratuities: d(c.gratuities),
    casino: d(c.casino),
    noEarn: d(c.noEarn),
    presale: c.presale,
    lines,
  };
}

/** Match the folio's ship name ("CARNIVAL PANORAMA") to a catalogue ship id. */
export function matchShip(name, ships) {
  const key = (s) => String(s || '').toLowerCase().replace(/^carnival\s+/, '').replace(/[^a-z0-9]/g, '');
  const k = key(name);
  return k ? (ships || []).find((s) => key(s.name) === k)?.id || '' : '';
}

/**
 * One PDF page's text items (pdf.js getTextContent().items) -> text lines, top to bottom. Amounts
 * that sit under the "Credits" heading get a "CR" prefix, so a credit-only row cannot be read as a charge.
 */
export function pageLines(items) {
  const rows = [];
  for (const it of items || []) {
    if (!it || !String(it.str || '').trim()) continue;
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.items.push(it);
  }
  const head = (items || []).find((it) => /^credits$/i.test(String(it?.str || '').trim()));
  const creditsX = head ? head.transform[4] : null;
  return rows.sort((a, b) => b.y - a.y).map((r) => r.items.sort((a, b) => a.transform[4] - b.transform[4]).map((it) => {
    const s = String(it.str).trim();
    const right = it.transform[4] + (it.width || 0);
    return creditsX !== null && /^\(?-?\$[\d,]+\.\d{2}\)?$/.test(s) && right > creditsX ? `CR${s}` : s;
  }).join(' ').replace(/\s+/g, ' '));
}
