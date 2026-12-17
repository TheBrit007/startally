// Optional accounts: sign in to keep your plan and a log of your past cruises, encrypted, on any device.
// The password, the recovery code and the plan never leave the browser unencrypted (see vault.js).
import {
  cleanRecoveryCode, dataKey, decryptJSON, encryptJSON, newDataKey, newRecoveryCode, normUser,
  passwordKeys, recoveryKeys, unwrapDataKey, validUser, wrapDataKey,
} from './vault.js';

const API = '/api/account.php';
const MIN_PASSWORD = 10;
const SYNCED_KEY = 'sailstarcounter.synced';

let isAdmin = false; // set from the server's reply; only unlocks a link, the server checks every request
async function api(action, body = {}) {
  let res;
  try {
    res = await fetch(API, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-SSC': '1' },
      body: JSON.stringify({ action, ...body }),
    });
  } catch {
    throw Object.assign(new Error('Could not reach the server. Check your connection.'), { status: 0 });
  }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON: a proxy or challenge page */ }
  if (!res.ok) throw Object.assign(new Error(data.error || `The server said ${res.status}. Try again in a minute.`), { status: res.status, data });
  if (data && typeof data.username === 'string') isAdmin = data.admin === true;
  return data;
}

// The data key stays on this device in IndexedDB as a key scripts cannot read back.
const IDB = { name: 'sailstarcounter', store: 'keys' };
function idb(mode, fn) {
  return new Promise((resolve) => {
    if (!globalThis.indexedDB) { resolve(null); return; }
    const req = indexedDB.open(IDB.name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB.store);
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const tx = req.result.transaction(IDB.store, mode);
      const r = fn(tx.objectStore(IDB.store));
      tx.oncomplete = () => resolve(r?.result ?? null);
      tx.onerror = () => resolve(null);
    };
  });
}
const keepKey = (v) => idb('readwrite', (s) => s.put(v, 'session'));
const loadKey = () => idb('readonly', (s) => s.get('session'));
const dropKey = () => idb('readwrite', (s) => s.delete('session'));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
// Sail dates are calendar dates (YYYY-MM-DD): read them as UTC so no time zone moves them a day.
const when = (t) => (t ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T12:00:00Z` : t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

/**
 * hooks: getPlan() -> plan object, setPlan(plan), tripInfo(i) -> {trip, stars, points} | null,
 * selected() -> index of the cruise on screen, addTrip(trip), toast(msg, action?)
 */
export function initAccount(hooks) {
  const A = { user: '', ver: 0, key: null, history: [], updated: 0, status: '', quietUntil: 0 };
  // Showing a plan that came from the account must not send it straight back.
  const load = (plan) => { A.quietUntil = Date.now() + 1200; hooks.setPlan(plan); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const dlg = document.getElementById('acctDlg');
  const btn = document.getElementById('acctBtn');
  let view = 'signin';
  let pendingCode = '';
  let saveTimer = 0;
  let saving = Promise.resolve();

  function label() {
    btn.textContent = A.user ? A.user : 'Sign in';
    btn.title = A.user ? 'Your account and saved cruises' : 'Optional: save your plan and past cruises, encrypted';
    btn.classList.toggle('signed', !!A.user);
  }

  async function snapshot() {
    return encryptJSON(A.key, { v: 1, plan: hooks.getPlan(), history: A.history, savedAt: Date.now() });
  }
  async function openVault(sealed) {
    const v = await decryptJSON(A.key, sealed);
    A.history = Array.isArray(v.history) ? v.history : [];
    return v;
  }
  function markSynced() {
    try { localStorage.setItem(SYNCED_KEY, String(Date.now())); } catch { /* private mode */ }
  }

  async function save() {
    if (!A.key) return;
    try {
      const r = await api('save', { vault: await snapshot(), ver: A.ver });
      A.ver = r.ver;
      A.updated = Date.now();
      A.status = 'Saved';
      markSynced();
    } catch (e) {
      if (e.status === 409 && e.data?.vault) {
        // Another device saved first: its plan wins, and this device's edit is offered back.
        const mine = hooks.getPlan();
        const mineHistory = A.history;
        const v = await openVault(e.data.vault);
        A.ver = e.data.ver;
        if (v.plan && !same(v.plan, mine)) {
          load(v.plan);
          hooks.toast('Your plan was changed on another device, so that version is loaded.', { label: 'Keep mine', run: () => { hooks.setPlan(mine); A.history = mineHistory; changed(); } });
        } else if (!same(v.history, mineHistory)) {
          saving = saving.then(save); // same plan, but this device's log is newer: save it again on top
        }
      } else if (e.status === 401) {
        await signedOut('You were signed out. Sign in again to keep saving.');
      } else {
        A.status = 'Not saved yet: ' + e.message;
      }
    }
    if (dlg.open && view === 'home') render();
  }
  function changed() {
    if (!A.key || Date.now() < A.quietUntil) return;
    clearTimeout(saveTimer);
    A.status = 'Saving…';
    saveTimer = setTimeout(() => { saving = saving.then(save); }, 1500);
  }

  async function signedIn(user, ver, sealed, keyRaw, keep, { fresh = false } = {}) {
    A.user = user; A.ver = ver; A.key = await dataKey(keyRaw); A.status = 'Saved';
    if (keep) await keepKey({ user, key: A.key }); else await dropKey();
    if (!fresh && sealed) {
      const mine = hooks.getPlan();
      const v = await openVault(sealed);
      if (v.plan && !same(v.plan, mine)) {
        load(v.plan);
        hooks.toast('Loaded the plan saved in your account.', { label: 'Use this screen\'s plan', run: () => { hooks.setPlan(mine); changed(); } });
      }
    }
    markSynced();
    label();
  }
  async function signedOut(msg) {
    A.user = ''; A.key = null; A.ver = 0; A.history = []; isAdmin = false;
    await dropKey();
    label();
    if (msg) hooks.toast(msg);
    if (dlg.open) { view = 'signin'; render(); }
  }

  // ---------- the cruise log ----------
  function addSelected() {
    const info = hooks.tripInfo(hooks.selected());
    if (!info) return;
    const t = info.trip;
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: t.name, ship: info.shipName || '', date: t.date || '', days: t.days, stars: info.stars, points: info.points,
      onboard: info.onboard || 0, savedAt: Date.now(), trip: t,
    };
    // Saving the same cruise again replaces the earlier entry.
    A.history = A.history.filter((h) => !(h.name === entry.name && h.date === entry.date));
    A.history.push(entry);
    A.history.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    changed();
    return entry;
  }

  // ---------- the dialog ----------
  const field = (id, labelText, type = 'text', extra = '') => `<label class="af"><span>${labelText}</span><input id="${id}" type="${type}" ${extra}></label>`;
  const err = '<p class="aerr" id="aErr" role="alert"></p>';
  function views() {
    switch (view) {
      case 'signin': return `
        <h2>Sign in</h2>
        <p class="amute">Accounts are optional. The calculator works the same without one.</p>
        ${field('aUser', 'Username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false"')}
        ${field('aPass', 'Password', 'password', 'autocomplete="current-password"')}
        <label class="check"><input type="checkbox" id="aKeep" checked><span>Stay signed in on this device</span></label>
        ${err}
        <div class="aact"><button class="btn red" data-a="signin">Sign in</button><button class="btn link" data-v="signup">Create an account</button><button class="btn link" data-v="recover">Forgot your password?</button></div>`;
      case 'signup': return `
        <h2>Create an account</h2>
        <p>Save your plan and a log of the cruises you've taken, and open them on any device.</p>
        <ul class="apoints">
          <li>Your plan is locked with AES-256 encryption in your browser before it's sent. We only store the locked copy, so we can't read it.</li>
          <li>No email address. Just a username and password.</li>
          <li>Folio PDFs are read on your device and never uploaded or stored.</li>
        </ul>
        ${field('aUser', 'Username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32"')}
        ${field('aPass', `Password (at least ${MIN_PASSWORD} characters)`, 'password', 'autocomplete="new-password"')}
        ${field('aPass2', 'Password again', 'password', 'autocomplete="new-password"')}
        <label class="check"><input type="checkbox" id="aKeep" checked><span>Stay signed in on this device</span></label>
        ${err}
        <div class="aact"><button class="btn red" data-a="signup">Create account</button><button class="btn link" data-v="signin">I already have one</button></div>`;
      case 'code': return `
        <h2>Save your recovery code</h2>
        <p>Because we can't read your data, we can't reset your password for you either. This code is the only way back in if you forget it. Keep it somewhere safe, like a password manager.</p>
        <p class="acode" id="aCode">${esc(pendingCode)}</p>
        <div class="aact"><button class="btn outline sm" data-a="copycode">Copy</button><button class="btn outline sm" data-a="savecode">Download as a text file</button></div>
        <label class="check"><input type="checkbox" id="aSaved"><span>I've saved my recovery code</span></label>
        ${err}
        <div class="aact"><button class="btn red" data-a="codedone">Done</button></div>`;
      case 'recover': return `
        <h2>Reset your password</h2>
        <p class="amute">Use the recovery code you saved when you made the account.</p>
        ${field('aUser', 'Username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false"')}
        ${field('aCodeIn', 'Recovery code', 'text', 'autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-…"')}
        ${field('aPass', `New password (at least ${MIN_PASSWORD} characters)`, 'password', 'autocomplete="new-password"')}
        ${field('aPass2', 'New password again', 'password', 'autocomplete="new-password"')}
        ${err}
        <div class="aact"><button class="btn red" data-a="recover">Set new password</button><button class="btn link" data-v="signin">Back to sign in</button></div>`;
      default: {
        const rows = A.history.map((h) => `<tr><td><b>${esc(h.name)}</b><small>${esc([h.ship, when(h.date), h.days ? `${h.days} nights` : ''].filter(Boolean).join(' · '))}</small></td>
          <td class="num">${fmt(h.stars)}</td><td class="acts2"><button class="btn link sm" data-open="${esc(h.id)}">Open</button><button class="btn link sm" data-del="${esc(h.id)}">Remove</button></td></tr>`).join('');
        const total = A.history.reduce((t, h) => t + (Number(h.stars) || 0), 0);
        const cur = hooks.tripInfo(hooks.selected());
        return `
        <h2>${esc(A.user)}</h2>
        <p class="amute">${esc(A.status || 'Saved')} · encrypted with AES-256 before it leaves this device.</p>
        ${isAdmin ? '<p class="aadmin"><a class="btn outline sm" href="admin.html">Open the admin dashboard</a></p>' : ''}
        <h3>My cruises</h3>
        ${rows ? `<table class="alog"><thead><tr><th>Cruise</th><th class="num">Stars</th><th></th></tr></thead><tbody>${rows}</tbody>
          <tfoot><tr><td>${A.history.length} cruise${A.history.length === 1 ? '' : 's'} logged</td><td class="num">${fmt(total)}</td><td></td></tr></tfoot></table>`
          : '<p class="amute">Nothing logged yet. Add a cruise you\'ve taken (uploading its folio does this for you) to keep a record over the years.</p>'}
        ${cur ? `<div class="aact"><button class="btn outline sm" data-a="log">Add “${esc(cur.trip.name)}” to My cruises</button></div>` : ''}
        <details class="amore"><summary>Change password</summary>
          ${field('aOld', 'Current password', 'password', 'autocomplete="current-password"')}
          ${field('aPass', `New password (at least ${MIN_PASSWORD} characters)`, 'password', 'autocomplete="new-password"')}
          ${field('aPass2', 'New password again', 'password', 'autocomplete="new-password"')}
          <div class="aact"><button class="btn outline sm" data-a="password">Change password</button></div>
        </details>
        <details class="amore"><summary>Delete my account</summary>
          <p>This deletes your account and everything saved in it from our server. The plan on this screen stays on this device.</p>
          ${field('aDelPass', 'Password', 'password', 'autocomplete="current-password"')}
          <div class="aact"><button class="btn outline sm danger" data-a="delete">Delete my account</button></div>
        </details>
        ${err}
        <div class="aact"><button class="btn outline" data-a="signout">Sign out</button><button class="btn link" data-a="close">Close</button></div>`;
      }
    }
  }
  function render() {
    dlg.innerHTML = `<form method="dialog" class="acct" novalidate><button class="x" value="x" aria-label="Close">×</button>${views()}</form>`;
    dlg.querySelector('input')?.focus();
  }
  function show(v) {
    view = v || (A.user ? 'home' : 'signin');
    render();
    if (!dlg.open) dlg.showModal();
  }
  const val = (id) => dlg.querySelector('#' + id)?.value ?? '';
  const checked = (id) => !!dlg.querySelector('#' + id)?.checked;
  function problem(msg) {
    const p = dlg.querySelector('#aErr');
    if (p) p.textContent = msg;
  }
  function newPassword() {
    const p = val('aPass');
    if (p.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters. A short phrase is easiest to remember.`);
    if (p !== val('aPass2')) throw new Error('The two passwords are different.');
    return p;
  }

  const actions = {
    async signin() {
      const user = normUser(val('aUser'));
      if (!validUser(user)) throw new Error('Check your username.');
      const k = await passwordKeys(user, val('aPass'));
      const r = await api('login', { username: user, auth: k.auth });
      await signedIn(r.username, r.ver, r.vault, await unwrapDataKey(k.wrap, r.wrapPw), checked('aKeep'));
      show('home');
    },
    async signup() {
      const user = normUser(val('aUser'));
      if (!validUser(user)) throw new Error('Usernames are 3 to 32 letters, numbers, dots, dashes or underscores, starting with a letter or number.');
      const pass = newPassword();
      const code = newRecoveryCode();
      const raw = newDataKey();
      const [k, rk] = [await passwordKeys(user, pass), await recoveryKeys(code)];
      A.key = await dataKey(raw);
      A.history = [];
      const r = await api('signup', {
        username: user, auth: k.auth, recAuth: rk.auth,
        wrapPw: await wrapDataKey(k.wrap, raw), wrapRec: await wrapDataKey(rk.wrap, raw), vault: await snapshot(),
      });
      await signedIn(user, r.ver, null, raw, checked('aKeep'), { fresh: true });
      pendingCode = code;
      show('code');
    },
    async copycode() {
      await navigator.clipboard.writeText(pendingCode);
      problem('');
      hooks.toast('Recovery code copied.');
    },
    savecode() {
      const text = `Sail Star Counter recovery code\nUsername: ${A.user}\nCode: ${pendingCode}\n\nKeep this private. With your username it can reset your password.\nhttps://sailstarcounter.com/\n`;
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'sail-star-counter-recovery-code.txt' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    codedone() {
      if (!checked('aSaved')) throw new Error('Tick the box once you have saved the code. You will not see it again.');
      pendingCode = '';
      show('home');
    },
    async recover() {
      const user = normUser(val('aUser'));
      if (!validUser(user)) throw new Error('Check your username.');
      if (cleanRecoveryCode(val('aCodeIn')).length !== 52) throw new Error('A recovery code has 52 letters and numbers.');
      const pass = newPassword();
      const rk = await recoveryKeys(val('aCodeIn'));
      const first = await api('recover', { username: user, recAuth: rk.auth });
      const raw = await unwrapDataKey(rk.wrap, first.wrapRec);
      const k = await passwordKeys(user, pass);
      const r = await api('recover', { username: user, recAuth: rk.auth, newAuth: k.auth, newWrapPw: await wrapDataKey(k.wrap, raw) });
      await signedIn(r.username, r.ver, r.vault, raw, true);
      hooks.toast('Password changed. You are signed in.');
      show('home');
    },
    log() {
      const e = addSelected();
      if (e) hooks.toast(`Added “${e.name}” to My cruises.`);
      render();
    },
    async password() {
      const old = await passwordKeys(A.user, val('aOld'));
      const pass = newPassword();
      const me = await api('me');
      const raw = await unwrapDataKey(old.wrap, me.wrapPw).catch(() => { throw new Error('Your current password is wrong.'); });
      const k = await passwordKeys(A.user, pass);
      await api('password', { auth: old.auth, newAuth: k.auth, newWrapPw: await wrapDataKey(k.wrap, raw) });
      hooks.toast('Password changed. Other devices are signed out.');
      render();
    },
    async delete() {
      const k = await passwordKeys(A.user, val('aDelPass'));
      await api('delete', { auth: k.auth });
      await signedOut('Your account and everything in it was deleted.');
      dlg.close();
    },
    async signout() {
      await saving;
      await api('logout').catch(() => {});
      await signedOut('Signed out. Your plan stays on this device.');
      dlg.close();
    },
    close() { dlg.close(); },
  };

  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !dlg.contains(b)) return;
    if (b.value === 'x') return; // the form closes the dialog
    e.preventDefault();
    if (b.dataset.v) { show(b.dataset.v); return; }
    if (b.dataset.open) {
      const h = A.history.find((x) => x.id === b.dataset.open);
      if (h) { hooks.addTrip(h.trip); dlg.close(); hooks.toast(`Opened “${h.name}” in the planner.`); }
      return;
    }
    if (b.dataset.del) {
      const h = A.history.find((x) => x.id === b.dataset.del);
      A.history = A.history.filter((x) => x !== h);
      changed(); render();
      hooks.toast(`Removed “${h?.name}” from My cruises.`, { label: 'Undo', run: () => { A.history.push(h); A.history.sort((a, c) => String(c.date).localeCompare(String(a.date))); changed(); if (dlg.open) render(); } });
      return;
    }
    const run = actions[b.dataset.a];
    if (!run) return;
    const text = b.textContent;
    b.disabled = true;
    b.textContent = 'Working…';
    problem('');
    try { await run(); } catch (x) {
      problem(x.status === 401 && b.dataset.a === 'delete' ? 'Wrong password.' : x.message || 'Something went wrong.');
      if (document.body.contains(b)) { b.disabled = false; b.textContent = text; }
    }
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    dlg.querySelector('.aact .btn.red, .amore[open] .aact .btn')?.click();
  });
  btn.addEventListener('click', () => show());

  // Signed in on this device before: check the session and pick up changes made elsewhere.
  (async () => {
    label();
    const kept = await loadKey();
    if (!kept?.key) return;
    try {
      const me = await api('me');
      if (normUser(me.username) !== kept.user) { await dropKey(); return; }
      A.user = me.username; A.ver = me.ver; A.key = kept.key; A.status = 'Saved';
      const v = await openVault(me.vault);
      let synced = 0;
      try { synced = Number(localStorage.getItem(SYNCED_KEY) || 0); } catch { /* ignore */ }
      if (v.plan && (v.savedAt || 0) > synced + 2000 && !same(v.plan, hooks.getPlan())) { load(v.plan); hooks.toast('Loaded your latest plan from your account.'); }
      markSynced();
      label();
    } catch (e) {
      if (e.status === 401) await dropKey();
    }
  })();

  return {
    changed,
    signedIn: () => !!A.key,
    logTrip: () => { if (A.key) return addSelected(); return null; },
  };
}
