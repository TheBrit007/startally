// Admin dashboard: reads counts from api/admin.php. Only admin accounts get data; the server
// checks the sign-in on every request, so this page holds nothing secret itself.
const $ = (id) => document.getElementById(id);
const fmt = (x) => Math.round(Number(x) || 0).toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bytes = (b) => {
  if (b == null) return 'Unknown';
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let x = Number(b);
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${x.toFixed(i && x < 10 ? 1 : 0)} ${u[i]}`;
};
const day = (iso, long) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' });
const sum = (a) => a.reduce((t, x) => t + x, 0);

const PAGES = { '/': 'Calculator (home)', '/carnival-rewards-guide.html': 'Carnival Rewards guide', '/links.html': 'Suggested links', '/privacy.html': 'Privacy policy', '/other': 'Other pages' };
const EVENTS = {
  folio_read: 'Folio PDF read', folio_applied: 'Folio filled in a cruise', folio_fail: 'Folio could not be read',
  cruise_added: 'Cruise added to a plan', share_link: 'Share link copied', shared_open: 'Shared plan opened',
  summary_card: 'Summary card downloaded', install: 'App installed', start_over: 'Plan started over',
};
const ACCT = {
  signup: 'Accounts created', login: 'Sign-ins', login_fail: 'Failed sign-ins', save: 'Plan saves',
  password: 'Passwords changed', recover: 'Recovered with a code', recover_fail: 'Failed recovery attempts', delete: 'Accounts deleted',
};

let days = 30;
let last = null;

async function load() {
  $('admWhen').textContent = 'Loading…';
  let res; let data = {};
  try {
    res = await fetch('api/admin.php', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-SSC': '1' }, body: JSON.stringify({ action: 'stats', days }) });
    data = await res.json().catch(() => ({}));
  } catch {
    return message('Could not reach the server. Check your connection and try again.');
  }
  if (res.status === 401) return message('Sign in with your admin account first: open the calculator, click <b>Sign in</b>, then come back here.', true);
  if (res.status === 403) return message('This account is not an admin account.');
  if (!res.ok) return message(esc(data.error || `The server said ${res.status}.`));
  render(data);
}

function message(html, signin) {
  $('admWhen').textContent = '';
  $('admBody').innerHTML = `<div class="adm-msg"><p>${html}</p>${signin ? '<a class="btn red" href="./">Go to the calculator</a>' : ''}</div>`;
}

function tile(label, value, sub) {
  return `<div class="adm-tile"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
}

// One series of daily counts as thin bars with a hover tooltip. Sparse x labels; recessive grid.
function bars(id, title, dates, values, unit) {
  const W = Math.max(300, Math.round(($('admBody').clientWidth || 760) - 38)); const H = 220; const L = 36; const R = 8; const T = 10; const B = 26;
  const max = Math.max(1, ...values);
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const n = values.length;
  const bw = (W - L - R) / n;
  const gap = Math.min(2, bw * 0.25);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  let grid = '';
  for (let v = 0; v <= top; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const every = Math.ceil(n / Math.max(3, Math.min(8, Math.floor(W / 90))));
  let xl = '';
  dates.forEach((d, i) => { if ((i % every === 0 && n - 1 - i >= every * 0.6) || i === n - 1) xl += `<text x="${L + bw * i + bw / 2}" y="${H - 8}" text-anchor="middle">${day(d)}</text>`; });
  const marks = values.map((v, i) => {
    const x = L + bw * i + gap / 2; const w = Math.max(1, bw - gap); const h = Math.max(v ? 2 : 0, H - B - y(v));
    const r = Math.min(4, w / 2, h);
    const path = h ? `M${x},${H - B} V${H - B - h + r} Q${x},${H - B - h} ${x + r},${H - B - h} H${x + w - r} Q${x + w},${H - B - h} ${x + w},${H - B - h + r} V${H - B} Z` : '';
    return `<g class="bar" data-i="${i}"><rect class="hit" x="${L + bw * i}" y="${T}" width="${bw}" height="${H - T - B}"/>${path ? `<path d="${path}"/>` : ''}</g>`;
  }).join('');
  const rows = dates.map((d, i) => `<tr><td>${day(d, true)}</td><td class="num">${fmt(values[i])}</td></tr>`).reverse().join('');
  return `<section class="adm-card adm-chart" id="${id}">
    <h2>${title}</h2>
    <div class="chartbox"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(title)}: ${fmt(sum(values))} ${unit} over ${n} days">${grid}${xl}${marks}</svg><div class="adm-tip" hidden></div></div>
    <details class="amore"><summary>Show as a table</summary><table class="adm-t"><thead><tr><th>Day</th><th class="num">${esc(unit)}</th></tr></thead><tbody>${rows}</tbody></table></details>
  </section>`;
}
function niceStep(max) {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p);
}
function hover(sec, dates, values, unit) {
  const box = sec.querySelector('.chartbox'); const tip = sec.querySelector('.adm-tip');
  sec.querySelectorAll('.bar').forEach((g) => {
    const i = Number(g.dataset.i);
    const show = () => {
      sec.querySelectorAll('.bar.on').forEach((o) => o.classList.remove('on'));
      g.classList.add('on');
      tip.innerHTML = `<b>${fmt(values[i])}</b> ${esc(unit)}<br><span>${day(dates[i], true)}</span>`;
      tip.hidden = false;
      const br = box.getBoundingClientRect(); const rr = g.querySelector('.hit').getBoundingClientRect();
      const x = rr.left - br.left + rr.width / 2;
      tip.style.left = `${Math.min(Math.max(x, 60), br.width - 60)}px`;
    };
    g.addEventListener('mouseenter', show);
    g.addEventListener('mouseleave', () => { tip.hidden = true; g.classList.remove('on'); });
  });
}

// A ranked list as a table with a thin inline bar per row.
function list(title, rows, names, empty, note) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  const body = rows.length ? `<table class="adm-t"><tbody>${rows.map((r) => `<tr><td>${esc(names?.[r.key] || r.key)}<i class="lb" style="width:${(r.n / max) * 100}%"></i></td><td class="num">${fmt(r.n)}</td></tr>`).join('')}</tbody></table>` : `<p class="amute">${empty}</p>`;
  return `<section class="adm-card"><h2>${title}</h2>${note ? `<p class="amute">${note}</p>` : ''}${body}</section>`;
}

function render(d) {
  last = d;
  const t = d.traffic; const a = d.accounts; const s = d.server;
  const visits = sum(t.visits); const views = sum(t.views);
  const newAcc = sum(a.newByDay);
  const ev = Object.fromEntries(a.events.map((r) => [r.key, r.n]));
  $('admWhen').textContent = `${day(d.days[0], true)} to ${day(d.days[d.days.length - 1], true)} · updated ${new Date(s.time * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  $('admBody').innerHTML = `
  <div class="adm-tiles">
    ${tile('Visits', fmt(visits), `${fmt(visits / d.days.length)} a day on average`)}
    ${tile('Page views', fmt(views), visits ? `${(views / visits).toFixed(1)} pages per visit` : '')}
    ${tile('Accounts', fmt(a.total), `${fmt(newAcc)} new in this range`)}
    ${tile('Active accounts', fmt(a.active30), `${fmt(a.active7)} saved in the last 7 days`)}
    ${tile('Signed in now', fmt(a.signedIn), `${fmt(a.sessions)} device${a.sessions === 1 ? '' : 's'}`)}
    ${tile('Failed sign-ins', fmt(ev.login_fail || 0), a.lockedNow ? `${fmt(a.lockedNow)} name or address locked out right now` : 'No lock-outs right now')}
  </div>
  ${bars('cVisits', 'Visits per day', d.days, t.visits, 'visits')}
  <div class="adm-grid">
    ${list('Pages viewed', t.pages, PAGES, 'No page views yet.')}
    ${list('Where visits came from', t.referrers, { 'direct or unknown': 'Typed in, bookmarked or hidden' }, 'No visits yet.', 'The website a visitor clicked through from.')}
    ${list('Devices', t.devices, { mobile: 'Phone', tablet: 'Tablet', desktop: 'Computer' }, 'No visits yet.')}
    ${list('Browser or installed app', t.modes, { browser: 'In a browser', 'installed app': 'Installed app' }, 'No visits yet.')}
    ${list('What people did', t.events, EVENTS, 'Nothing yet.')}
    ${list('Account activity', a.events, ACCT, 'No account activity in this range.')}
  </div>
  ${bars('cAccounts', 'New accounts per day', d.days, a.newByDay, 'new accounts')}
  <section class="adm-card"><h2>Server</h2><table class="adm-t"><tbody>
    <tr><td>Saved plans (encrypted)</td><td class="num">${bytes(a.vaultBytes)}</td></tr>
    <tr><td>Accounts database</td><td class="num">${bytes(s.accountsDb)}</td></tr>
    <tr><td>Statistics database</td><td class="num">${bytes(s.statsDb)}</td></tr>
    <tr><td>Free disk space</td><td class="num">${bytes(s.diskFree)}</td></tr>
    <tr><td>PHP version</td><td class="num">${esc(s.php)}</td></tr>
  </tbody></table></section>`;
  hover($('cVisits'), d.days, t.visits, 'visits');
  hover($('cAccounts'), d.days, a.newByDay, 'new accounts');
}

document.querySelectorAll('.adm-range button').forEach((b) => b.addEventListener('click', () => {
  days = Number(b.dataset.days);
  document.querySelectorAll('.adm-range button').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  load();
}));
load();
let rt = 0;
window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (last) render(last); }, 200); });
