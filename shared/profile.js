// The member's saved account figures. Stored only on this device (localStorage), never sent anywhere.
import { windowFor } from './calc.js';

export const STORAGE_KEY = 'startally.profile.v1';

const whole = (v) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(x) && x > 0 ? Math.round(x) : 0;
};
const isoDay = (d) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/** A clean profile for the window containing `today`. */
export function emptyProfile(today = new Date()) {
  const w = windowFor(isoDay(today));
  return { points: 0, stars: 0, days: 0, windowStart: w ? w.start : null, updated: null };
}

/**
 * Read the saved profile, or null if there is none. If the earning window has changed since it was
 * saved, Stars are reset to zero (the program resets them each window) and `starsReset` is set.
 */
export function loadProfile(storage, today = new Date()) {
  let raw;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return null; }
  if (!raw) return null;
  let p;
  try { p = JSON.parse(raw); } catch { return null; }
  const profile = { points: whole(p.points), stars: whole(p.stars), days: whole(p.days), windowStart: p.windowStart || null, updated: p.updated || null };
  const w = windowFor(isoDay(today));
  if (w && profile.windowStart && profile.windowStart !== w.start) {
    return { ...profile, stars: 0, windowStart: w.start, starsReset: true };
  }
  if (w && !profile.windowStart) profile.windowStart = w.start;
  return profile;
}

export function saveProfile(storage, profile, today = new Date()) {
  const w = windowFor(isoDay(today));
  const clean = {
    points: whole(profile.points), stars: whole(profile.stars), days: whole(profile.days),
    windowStart: w ? w.start : profile.windowStart || null, updated: isoDay(today),
  };
  try { storage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch { /* storage full or blocked */ }
  return clean;
}

export function forgetProfile(storage) {
  try { storage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

/** The profile after adding one cruise's estimate (Points, Stars and days sailed). */
export function addCruise(profile, result, daysThis) {
  return {
    ...profile,
    points: whole(profile.points) + whole(result.points),
    stars: whole(profile.stars) + whole(result.stars),
    days: whole(profile.days) + whole(daysThis),
  };
}
