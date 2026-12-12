// Run-mode meta progression: cheese banked across runs (localStorage via core/storage.js),
// spent between runs on locked mutations and starting perks. A failed run still pays out.
import { storage } from '../core/storage.js';
import { TUNE } from '../tuning.js';
import { MUTATIONS } from '../data/mutations.js';

const KEY = 'scurry.runMeta.v1';

/** Starting perks: bought once, always on. Numbers in TUNE.runMode.meta.perks. */
export const PERKS = [
  { id: 'thickHide', name: 'Thick Hide', desc: 'Start every run with +25 max HP.' },
  { id: 'hungry', name: 'Hungry Start', desc: 'Start every run with a half-full Frenzy meter.' },
  { id: 'mutantBlood', name: 'Mutant Blood', desc: 'Start every run with a random common mutation.' },
  { id: 'twinDodge', name: 'Twin Dodge', desc: 'Two dodge charges instead of one.' },
];

const blank = () => ({ cheese: 0, earned: 0, runs: 0, wins: 0, bestRoom: 0, bestCombo: 0, unlocked: [], perks: [] });
let cache = null;

export function loadMeta() {
  if (cache) return cache;
  let m = null;
  try { m = JSON.parse(storage.get(KEY) || 'null'); } catch (_) { m = null; }
  cache = { ...blank(), ...(m && typeof m === 'object' ? m : {}) };
  if (!Array.isArray(cache.unlocked)) cache.unlocked = [];
  if (!Array.isArray(cache.perks)) cache.perks = [];
  return cache;
}
export function saveMeta() { if (cache) storage.set(KEY, JSON.stringify(cache)); }
/** Tests: wipe progress. */
export function resetMeta() { cache = blank(); saveMeta(); return cache; }

export const perkCost = id => TUNE.runMode.meta.perks[id] ?? 999;
export const hasPerk = id => loadMeta().perks.includes(id);

/** Mutations in the pick pool: unlock cost 0, or bought. */
export function poolIds() {
  const m = loadMeta();
  return MUTATIONS.filter(x => !x.unlock || m.unlocked.includes(x.id)).map(x => x.id);
}

/** Everything the summary's shop can sell right now, cheapest first. */
export function shopItems() {
  const m = loadMeta();
  const muts = MUTATIONS.filter(x => x.unlock && !m.unlocked.includes(x.id)).map(x => ({ kind: 'mut', id: x.id, name: x.name, desc: x.desc, cost: x.unlock, strain: x.strain }));
  const perks = PERKS.filter(p => !m.perks.includes(p.id)).map(p => ({ kind: 'perk', id: p.id, name: p.name, desc: p.desc, cost: perkCost(p.id) }));
  return [...muts, ...perks].sort((a, b) => a.cost - b.cost);
}

export function buy(kind, id) {
  const m = loadMeta();
  const item = shopItems().find(i => i.kind === kind && i.id === id);
  if (!item || m.cheese < item.cost) return false;
  m.cheese -= item.cost;
  (kind === 'mut' ? m.unlocked : m.perks).push(id);
  saveMeta();
  return true;
}

/** Bank a finished run. Returns the cheese it paid. */
export function bankRun(r) {
  const m = loadMeta();
  const pay = Math.max(0, Math.round(r.cheese || 0));
  m.cheese += pay;
  m.earned += pay;
  m.runs++;
  if (r.won) m.wins++;
  m.bestRoom = Math.max(m.bestRoom, r.room || 0);
  m.bestCombo = Math.max(m.bestCombo, r.bestCombo || 0);
  saveMeta();
  return pay;
}
