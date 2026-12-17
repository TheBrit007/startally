// Anonymous visit counting for the website. Sends a page name, the referring site's name, a rough
// device size and whether the app is installed. No cookies, no ids, nothing you type.
// Skipped for automated browsers and for visitors with Global Privacy Control turned on.
const API = 'api/hit.php';
const off = () => {
  try {
    if (navigator.webdriver || navigator.globalPrivacyControl) return true;
    return location.protocol !== 'https:' && location.hostname !== '127.0.0.1';
  } catch { return true; }
};

function send(body) {
  if (off()) return;
  try {
    fetch(API, { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json', 'X-SSC': '1' }, body: JSON.stringify(body) }).catch(() => {});
  } catch { /* counting never gets in the way */ }
}

export function track(e) { send({ t: 'ev', e }); }

export function pageView() {
  let nv = 0;
  try { if (!sessionStorage.getItem('ssc.visit')) { sessionStorage.setItem('ssc.visit', '1'); nv = 1; } } catch { nv = 1; }
  let r = '';
  try { const u = new URL(document.referrer); if (u.host !== location.host) r = u.hostname.replace(/^www\./, ''); } catch { /* no referrer */ }
  const w = window.innerWidth;
  let s = 0;
  try { s = matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 1 : 0; } catch { /* old browser */ }
  send({ t: 'view', p: location.pathname, r: nv ? r : '', d: w < 760 ? 'mobile' : w < 1100 ? 'tablet' : 'desktop', s, nv });
}
