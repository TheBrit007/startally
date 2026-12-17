// Encryption for optional accounts. Everything here runs in the browser (and in Node for tests):
// the server never sees a password, a recovery code or an unencrypted plan.
//
// password --PBKDF2-SHA256, 600,000 rounds, salt from the username--> 256-bit master key
//   --HKDF--> "auth" (sent to the server, which stores only an Argon2id hash of it)
//   --HKDF--> "wrap" (AES-256-GCM key that encrypts the data key; never leaves the browser)
// recovery code (256 random bits) --HKDF--> "auth" and "wrap" in the same way.
// data key (random AES-256-GCM key) encrypts the saved plan and cruise history.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
export const ROUNDS = 600000;
const SITE = 'sailstarcounter.com';

export const b64 = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function normUser(u) {
  return String(u || '').trim().toLowerCase();
}
export function validUser(u) {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(normUser(u));
}

async function hkdfBits(base, info, bits = 256) {
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(SITE), info: enc.encode(info) }, base, bits));
}
async function aesKey(raw, usages, extractable = false) {
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, usages);
}

/** Keys from a username and password: the value sent to sign in, and the key that unlocks the data key. */
export async function passwordKeys(username, password, rounds = ROUNDS) {
  const salt = new Uint8Array(await subtle.digest('SHA-256', enc.encode(`${SITE}:v1:${normUser(username)}`)));
  const pw = await subtle.importKey('raw', enc.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const master = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, pw, 256);
  const base = await subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  return { auth: b64(await hkdfBits(base, 'auth')), wrap: await aesKey(await hkdfBits(base, 'wrap'), ['encrypt', 'decrypt']) };
}

// Recovery codes: 256 random bits in Crockford base32 (no I, L, O or U), in groups of four.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newRecoveryCode() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out.match(/.{1,4}/g).join('-');
}
export function cleanRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
}
export async function recoveryKeys(code) {
  const clean = cleanRecoveryCode(code);
  if (clean.length !== 52) throw new Error('A recovery code has 52 letters and numbers.');
  const base = await subtle.importKey('raw', enc.encode(`${SITE}:recovery:${clean}`), 'HKDF', false, ['deriveBits']);
  return { auth: b64(await hkdfBits(base, 'recovery-auth')), wrap: await aesKey(await hkdfBits(base, 'recovery-wrap'), ['encrypt', 'decrypt']) };
}

async function seal(key, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return `v1.${b64(iv)}.${b64(ct)}`;
}
async function open(key, sealed) {
  const [v, iv, ct] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !ct) throw new Error('Unknown format');
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct)));
}

/** A new random data key (raw bytes, so it can be wrapped under the password and the recovery code). */
export function newDataKey() {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}
export const wrapDataKey = (wrapKey, raw) => seal(wrapKey, raw);
export const unwrapDataKey = (wrapKey, sealed) => open(wrapKey, sealed);
/** The data key as a CryptoKey that scripts cannot read back (safe to keep in IndexedDB). */
export const dataKey = (raw) => aesKey(raw, ['encrypt', 'decrypt'], false);

export const encryptJSON = (key, obj) => seal(key, enc.encode(JSON.stringify(obj)));
export async function decryptJSON(key, sealed) {
  return JSON.parse(dec.decode(await open(key, sealed)));
}
