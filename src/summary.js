// "Download summary card": a 1200x630 PNG drawn on a canvas in the browser. Nothing is uploaded.
// Bright style matching the web app: daylight background, a tier-skinned "Sail Star Counter card" on the left
// (same skins as the page's summary card) and a cruise-by-cruise list on the right.
// The badge is drawn with canvas paths (an original design, not Carnival artwork).
const W = 1200;
const H = 630;
const NAVY = '#003B70';
const RED = '#E31837';
const TURQ = '#00A3E0';
const MUTE = '#5E6E80';
const BADGE = { Red: ['#e0243f', '#8e0c21'], Gold: ['#f1c84b', '#a8780f'], Platinum: ['#dfe5ea', '#7d8a96'], Diamond: ['#8fe3f7', '#2a7fa3'] };
// Card skins, as in web.css (.loyal[data-tier=...]).
const SKIN = {
  Red: { stops: ['#E31837', '#C8102E'], ink: '#fff', sub: 'rgba(255,255,255,.85)', track: 'rgba(255,255,255,.3)', fill: ['#fff', '#FFD166'], wave: 'rgba(255,255,255,.14)' },
  Gold: { stops: ['#E9BC34', '#D4A017', '#B8860B'], sheen: true, ink: NAVY, sub: '#2F4A66', track: 'rgba(0,59,112,.16)', fill: [NAVY, NAVY], wave: 'rgba(255,255,255,.28)' },
  Platinum: { stops: ['#F1F5F9', '#E2E8F0', '#CBD5E1'], brushed: true, ink: NAVY, sub: '#3A516A', track: 'rgba(0,59,112,.14)', fill: [NAVY, NAVY], wave: 'rgba(255,255,255,.6)' },
  Diamond: { stops: ['#F8FAFC', '#F8FAFC'], border: '#0284C7', glow: '#E0F2FE', ink: NAVY, sub: '#3A516A', track: 'rgba(2,132,199,.16)', fill: ['#0284C7', '#0284C7'], wave: 'rgba(2,132,199,.08)' },
};
const HEAD = "'Plus Jakarta Sans', 'Inter', system-ui, 'Segoe UI', sans-serif";
const BODY = "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const fmt = (x) => Math.round(x).toLocaleString('en-US');
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// The same piecewise scale as the page's progress bar, so Gold (10k) is not squeezed into 10%.
const STOPS = [[0, 0], [10000, 25], [50000, 50], [100000, 75], [150000, 100]];
function gaugePos(stars) {
  for (let i = 1; i < STOPS.length; i += 1) {
    const [s0, p0] = STOPS[i - 1];
    const [s1, p1] = STOPS[i];
    if (stars <= s1) return p0 + ((stars - s0) / (s1 - s0)) * (p1 - p0);
  }
  return 100;
}

function badge(ctx, cx, cy, r, tier) {
  const [hi, lo] = BADGE[tier] || ['#9aa5b1', '#5d6b78'];
  const hex = (rad) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      ctx[i ? 'lineTo' : 'moveTo'](cx + rad * Math.cos(a), cy + rad * Math.sin(a));
    }
    ctx.closePath();
  };
  ctx.beginPath(); ctx.arc(cx, cy, r * 1.18, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fill();
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, hi); g.addColorStop(1, lo);
  hex(r); ctx.fillStyle = g; ctx.fill();
  hex(r * 0.84); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = r * 0.05; ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r * 0.21 : r * 0.5;
    ctx[i ? 'lineTo' : 'moveTo'](cx + rad * Math.cos(a), cy + r * 0.03 + rad * Math.sin(a));
  }
  ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill();
}

function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

function pill(ctx, x, y, text, { bg, ink, border, font, padX = 14, h = 32 }) {
  ctx.font = font;
  const w = ctx.measureText(text).width + padX * 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2);
  if (bg) { ctx.fillStyle = bg; ctx.fill(); }
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.fillStyle = ink; ctx.textBaseline = 'middle'; ctx.fillText(text, x + padX, y + h / 2 + 1); ctx.textBaseline = 'alphabetic';
  return w;
}

function shadowed(ctx, draw, colour = 'rgba(0,59,112,.14)') {
  ctx.save(); ctx.shadowColor = colour; ctx.shadowBlur = 36; ctx.shadowOffsetY = 14; draw(); ctx.restore();
}

function loyaltyCard(ctx, plan, x, y, w, h) {
  const tier = plan.tier.current.name;
  const k = SKIN[tier] || SKIN.Red;
  const r = 24;
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  k.stops.forEach((c, i) => g.addColorStop(i / (k.stops.length - 1), c));
  shadowed(ctx, () => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = g; ctx.fill(); },
    tier === 'Red' ? 'rgba(200,16,46,.35)' : tier === 'Gold' ? 'rgba(184,134,11,.35)' : 'rgba(0,59,112,.18)');

  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  if (k.sheen) {
    const s = ctx.createLinearGradient(x, y, x + w, y + h);
    s.addColorStop(0.3, 'rgba(255,255,255,0)'); s.addColorStop(0.45, 'rgba(255,255,255,.35)'); s.addColorStop(0.6, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.fillRect(x, y, w, h);
  }
  if (k.brushed) {
    ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1;
    for (let i = -h; i < w; i += 5) { ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h * 0.18, y); ctx.stroke(); }
  }
  if (k.glow) {
    const rg = ctx.createRadialGradient(x + w, y, 0, x + w, y, 320);
    rg.addColorStop(0, k.glow); rg.addColorStop(1, 'rgba(224,242,254,0)');
    ctx.fillStyle = rg; ctx.fillRect(x, y, w, h);
  }
  // wave across the bottom of the card
  ctx.fillStyle = k.wave;
  ctx.beginPath(); ctx.moveTo(x, y + h - 70);
  ctx.bezierCurveTo(x + w * 0.2, y + h - 110, x + w * 0.4, y + h - 20, x + w * 0.62, y + h - 64);
  ctx.bezierCurveTo(x + w * 0.78, y + h - 94, x + w * 0.9, y + h - 84, x + w, y + h - 100);
  ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (k.border) { ctx.beginPath(); ctx.roundRect(x + 2, y + 2, w - 4, h - 4, r - 2); ctx.strokeStyle = k.border; ctx.lineWidth = 4; ctx.stroke(); }

  const px = x + 32;
  ctx.fillStyle = k.sub; ctx.font = `800 15px ${HEAD}`;
  ctx.fillText('STAR COUNTER CARD', px, y + 46);
  ctx.font = `800 15px ${HEAD}`;
  const tw = ctx.measureText(tier.toUpperCase()).width + 32;
  pill(ctx, x + w - 32 - tw, y + 24, tier.toUpperCase(), { ink: k.ink, border: k.ink, font: `800 15px ${HEAD}`, padX: 16, h: 34 });

  badge(ctx, px + 44, y + 122, 40, tier);
  ctx.fillStyle = k.sub; ctx.font = `800 13px ${HEAD}`; ctx.fillText('PROJECTED TIER', px + 106, y + 106);
  ctx.fillStyle = k.ink; ctx.font = `800 52px ${HEAD}`; ctx.fillText(tier, px + 104, y + 152);

  const stat = (sx, label, value, sub) => {
    ctx.fillStyle = k.sub; ctx.font = `700 13px ${BODY}`; ctx.fillText(label, sx, y + 214);
    ctx.fillStyle = k.ink; ctx.font = `800 46px ${HEAD}`; ctx.fillText(value, sx, y + 262);
    if (sub) { ctx.fillStyle = k.sub; ctx.font = `700 14px ${BODY}`; ctx.fillText(sub, sx, y + 286); }
  };
  stat(px, 'STATUS STARS', fmt(plan.starsTotal), plan.starsEarned ? `+${fmt(plan.starsEarned)} from this plan` : '');
  stat(px + (w - 64) / 2 + 12, 'REDEEMABLE POINTS', fmt(plan.pointsBalance), '');

  // tier progress bar
  const bx = px; const bw = w - 64; const by = y + 306;
  ctx.beginPath(); ctx.roundRect(bx, by, bw, 12, 6); ctx.fillStyle = k.track; ctx.fill();
  const fx = bw * (gaugePos(plan.starsTotal) / 100);
  if (fx > 0) {
    const fg = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    fg.addColorStop(0, k.fill[0]); fg.addColorStop(1, k.fill[1]);
    ctx.beginPath(); ctx.roundRect(bx, by, Math.max(12, fx), 12, 6); ctx.fillStyle = fg; ctx.fill();
  }
  ctx.beginPath(); ctx.arc(bx + Math.max(6, Math.min(bw - 6, fx)), by + 6, 12, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = k.fill[1]; ctx.stroke();
  [['Red', 0], ['Gold', 10000], ['Platinum', 50000], ['Diamond', 100000]].forEach(([n, s], i) => {
    const tx = bx + bw * (gaugePos(s) / 100);
    ctx.textAlign = i ? 'center' : 'left';
    ctx.fillStyle = k.ink; ctx.font = `800 13px ${HEAD}`; ctx.fillText(n, tx, by + 36);
    ctx.fillStyle = k.sub; ctx.font = `600 12px ${BODY}`; ctx.fillText(s ? `${s / 1000}k` : '0', tx, by + 52);
  });
  ctx.textAlign = 'left';

  // next tier pill
  const next = plan.gap ? [`Next tier: `, plan.gap.tier, ` · ${fmt(plan.gap.stars)} Stars to go`] : ['Top tier reached: ', 'Diamond', ''];
  const diamond = tier === 'Diamond';
  ctx.font = `600 16px ${BODY}`;
  const a = ctx.measureText(next[0]).width;
  ctx.font = `800 16px ${HEAD}`;
  const b = ctx.measureText(next[1]).width;
  ctx.font = `600 16px ${BODY}`;
  const c = ctx.measureText(next[2]).width;
  const pw = a + b + c + 36; const py = y + h - 62;
  shadowed(ctx, () => { ctx.beginPath(); ctx.roundRect(px, py, pw, 40, 20); ctx.fillStyle = diamond ? '#0284C7' : '#fff'; ctx.fill(); }, 'rgba(0,0,0,.12)');
  ctx.textBaseline = 'middle';
  ctx.fillStyle = diamond ? '#fff' : NAVY; ctx.font = `600 16px ${BODY}`; ctx.fillText(next[0], px + 18, py + 21);
  ctx.fillStyle = diamond ? '#fff' : RED; ctx.font = `800 16px ${HEAD}`; ctx.fillText(next[1], px + 18 + a, py + 21);
  ctx.fillStyle = diamond ? '#fff' : NAVY; ctx.font = `600 16px ${BODY}`; ctx.fillText(next[2], px + 18 + a + b, py + 21);
  ctx.textBaseline = 'alphabetic';
}

export function drawSummary(plan, state, canvas = document.createElement('canvas')) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  // daylight sky
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#E6F6FD'); bg.addColorStop(0.6, '#F2FAFE'); bg.addColorStop(1, '#F4F6F9');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const sun = ctx.createRadialGradient(W - 90, 40, 0, W - 90, 40, 300);
  sun.addColorStop(0, 'rgba(255,209,102,.55)'); sun.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = sun; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(0,163,224,.16)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (const [y0, off] of [[H - 34, 0], [H - 16, 30]]) {
    ctx.beginPath();
    for (let x = -off; x <= W; x += 4) ctx.lineTo(x, y0 + Math.sin((x + off) / 22) * 4);
    ctx.stroke();
  }
  ctx.fillStyle = RED; ctx.fillRect(0, 0, W, 8);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = NAVY; ctx.font = `800 30px ${HEAD}`; ctx.fillText('Sail Star Counter', 56, 66);
  ctx.fillStyle = TURQ; ctx.font = `800 14px ${HEAD}`;
  ctx.fillText(`CARNIVAL REWARDS PLAN · ${longDate(plan.window.start).toUpperCase()} – ${longDate(plan.window.end).toUpperCase()}`, 56, 94);

  loyaltyCard(ctx, plan, 56, 122, 560, 430);

  // cruise by cruise, on a white card
  const cx = 648; const cy = 122; const cw = W - cx - 56; const ch = 430;
  shadowed(ctx, () => { ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, 20); ctx.fillStyle = '#fff'; ctx.fill(); });
  const x0 = cx + 28; const right = cx + cw - 28;
  ctx.fillStyle = NAVY; ctx.font = `800 20px ${HEAD}`; ctx.fillText('Sailing by sailing', x0, cy + 46);
  ctx.fillStyle = MUTE; ctx.font = `500 14px ${BODY}`;
  ctx.fillText(state.card.on ? `${fmt(plan.pointsEarned)} Points earned, paying with the Carnival Mastercard` : `${fmt(plan.pointsEarned)} Points earned in this plan`, x0, cy + 70);
  const steps = plan.steps.slice(0, plan.steps.length > 5 ? 4 : 5);
  const rowH = 50;
  // dotted route line
  ctx.strokeStyle = '#C9D3DF'; ctx.lineWidth = 2; ctx.setLineDash([2, 5]);
  ctx.beginPath(); ctx.moveTo(x0 + 7, cy + 108); ctx.lineTo(x0 + 7, cy + 102 + Math.max(0, steps.length - 1) * rowH); ctx.stroke();
  ctx.setLineDash([]);
  steps.forEach((s, i) => {
    const y = cy + 110 + i * rowH;
    const last = s.crossed[s.crossed.length - 1];
    ctx.beginPath(); ctx.arc(x0 + 7, y - 6, 7, 0, Math.PI * 2);
    ctx.fillStyle = s.nextWindow ? '#E3E8EF' : last ? { Gold: '#D4A017', Platinum: '#94A3B8', Diamond: '#0284C7' }[last] : TURQ; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = NAVY; ctx.font = `700 18px ${HEAD}`;
    let tx = x0 + 26;
    const name = fit(ctx, s.name, last ? 220 : 330);
    ctx.fillText(name, tx, y);
    tx += ctx.measureText(name).width + 10;
    if (last) {
      const pal = { Gold: ['#D4A017', '#1d2a3a'], Platinum: ['#CBD5E1', NAVY], Diamond: ['#0284C7', '#fff'] }[last];
      pill(ctx, tx, y - 21, `REACHES ${last.toUpperCase()}`, { bg: pal[0], ink: pal[1], font: `800 11px ${HEAD}`, padX: 10, h: 24 });
    }
    const sub = s.everyday ? `${s.months} months` : [s.date ? longDate(s.date) : '', s.nextWindow ? 'counts next window' : ''].filter(Boolean).join(' · ');
    if (sub) { ctx.fillStyle = MUTE; ctx.font = `500 13px ${BODY}`; ctx.fillText(sub, x0 + 26, y + 19); }
    ctx.textAlign = 'right';
    ctx.fillStyle = s.nextWindow ? MUTE : NAVY; ctx.font = `800 18px ${HEAD}`;
    ctx.fillText(s.nextWindow ? 'next window' : `+${fmt(s.stars)}`, right, y);
    if (!s.nextWindow) { ctx.fillStyle = MUTE; ctx.font = `500 13px ${BODY}`; ctx.fillText(`${fmt(s.starsAfter)} total`, right, y + 19); }
    ctx.textAlign = 'left';
  });
  if (plan.steps.length > steps.length) {
    ctx.fillStyle = MUTE; ctx.font = `500 15px ${BODY}`;
    ctx.fillText(`and ${plan.steps.length - steps.length} more`, x0 + 26, cy + 110 + steps.length * rowH);
  }

  // with and without the card
  const cmp = plan.compare;
  const boxY = cy + ch - 104; const boxW = (cw - 56 - 12) / 2;
  [['WITHOUT THE CARD', cmp.without, !state.card.on], ['WITH THE MASTERCARD', cmp.with, state.card.on]].forEach(([label, v, on], i) => {
    const bx = x0 + i * (boxW + 12);
    ctx.beginPath(); ctx.roundRect(bx, boxY, boxW, 78, 14); ctx.fillStyle = on ? '#FFF5F6' : '#F8FAFC'; ctx.fill();
    if (on) { ctx.save(); ctx.clip(); ctx.fillStyle = RED; ctx.fillRect(bx, boxY, boxW, 4); ctx.restore(); }
    ctx.fillStyle = MUTE; ctx.font = `800 11px ${HEAD}`; ctx.fillText(label, bx + 16, boxY + 26);
    ctx.fillStyle = NAVY; ctx.font = `800 20px ${HEAD}`; ctx.fillText(`${fmt(v.stars)} Stars`, bx + 16, boxY + 50);
    ctx.fillStyle = MUTE; ctx.font = `500 12px ${BODY}`; ctx.fillText(`${fmt(v.points)} Points earned · ${v.tier}`, bx + 16, boxY + 68);
  });

  ctx.fillStyle = MUTE; ctx.font = `500 14px ${BODY}`;
  ctx.fillText(`Unofficial estimate from Sail Star Counter, ${location.host}. Not affiliated with Carnival Cruise Line. Posted totals may differ.`, 56, H - 50);
  return canvas;
}

// Canvas only uses a web font once it has loaded, so wait for the two the card uses.
async function fontsReady() {
  if (!document.fonts?.load) return;
  try {
    await Promise.all(['800 40px "Plus Jakarta Sans"', '700 18px "Plus Jakarta Sans"', '500 14px "Inter"', '700 14px "Inter"']
      .map((f) => document.fonts.load(f)));
  } catch { /* fall back to system fonts */ }
}

export async function downloadSummaryCard(plan, state) {
  await fontsReady();
  const canvas = drawSummary(plan, state);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('no image')); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `sailstarcounter-${plan.tier.current.name.toLowerCase()}-${plan.starsTotal}-stars.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      resolve();
    }, 'image/png');
  });
}
