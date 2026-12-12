// Act 1 for the Bite, Mutate, Escape slice: Rat 3's six rooms (ACT1_ROOMS.md) plus the boss,
// built from the existing roster. Each room is 3 waves; the next wave lands while the last
// one is still mopping up (TUNE.runMode.waveCarry). HP / damage ramp per room in TUNE.runMode.ramp.
import { TUNE } from '../tuning.js';

const p = (type, n) => ({ type, n });

export const ROOMS = [
  { name: 'Drain Mouth', sub: 'Dodge, bite, gorge', trim: 'plain',
    waves: [[p('roach', 4)], [p('mawling', 3)], [p('brute', 1), p('roach', 2)]], elites: [] },
  { name: 'Pipe Junction', sub: 'Spitters wind up before they spit', trim: 'grass',
    waves: [[p('roach', 3), p('mawling', 2)], [p('spitter', 2), p('mawling', 2)], [p('spitter', 1), p('mawling', 3), p('roach', 3)]], elites: [] },
  { name: 'Gnaw Den', sub: 'Feed the Frenzy, then spend it', trim: 'pillars',
    waves: [[p('roach', 6)], [p('roach', 6), p('mawling', 2)], [p('roach', 4), p('mawling', 2)]], elites: [{ wave: 2, type: 'brute' }] },
  { name: 'Sluice Gate', sub: 'Bloats lob, crows dive', trim: 'plain', haz: 'sluice',
    waves: [[p('roach', 4), p('mawling', 2)], [p('bloat', 2), p('mawling', 3)], [p('crow', 3), p('bloat', 1), p('roach', 4)]], elites: [{ wave: 2, type: 'mawling' }] },
  { name: 'Cistern Ring', sub: 'Wade the rot-water, fight from the islands', trim: 'plain', haz: 'cistern',
    waves: [[p('spitter', 1), p('shieldrat', 1), p('mawling', 3)], [p('bloat', 2), p('shieldrat', 1), p('mawling', 3)], [p('spitter', 1), p('shieldrat', 1), p('roach', 5)]], elites: [{ wave: 2, type: 'brute' }] },
  { name: 'Overflow', sub: 'Kill the priests first', trim: 'cross', haz: 'overflow',
    waves: [[p('mawling', 4), p('spitter', 2)], [p('priest', 1), p('shieldrat', 1), p('bloat', 1), p('roach', 5)], [p('priest', 1), p('mawling', 4), p('spitter', 2)]], elites: [{ wave: 2, type: 'brute' }] },
];
export const BOSS_ROOM = { name: "Rat King's Court", sub: 'The boss is in this room', trim: 'plain' };
export const roomCount = () => ROOMS.length;
export const roomDef = i => (i >= ROOMS.length ? BOSS_ROOM : ROOMS[Math.max(0, i)]);
export const TRIMS = [...ROOMS.map(r => r.trim), BOSS_ROOM.trim];

/** Elite modifiers: all read on a PAL.bone status ring (e.champion). */
export const ELITE_MODS = {
  shielded: { name: 'Shielded', desc: 'A bone shield soaks the first hits' },
  swift: { name: 'Swift', desc: 'Fast and relentless' },
  splitting: { name: 'Splitting', desc: 'Bursts into two when it dies' },
};
export const ELITE_KEYS = Object.keys(ELITE_MODS);
export const ELITE_EXTRA = ['brute', 'shieldrat', 'bloat', 'mawling'];

/** Door rewards (what the NEXT room pays when it is cleared). */
export const REWARDS = {
  mutation: { name: 'Mutation', icon: 'M', desc: 'Pick 1 of 3 mutations.' },
  heal: { name: 'Fresh Meat', icon: '+', desc: 'Heal 50% and +10 max HP.' },
  frenzy: { name: 'Frenzy Gland', icon: 'F', desc: 'Frenzy lasts longer and hits harder.' },
  cheese: { name: 'Cheese Hoard', icon: 'C', desc: 'A pile of cheese to spend between runs.' },
  elite: { name: 'Elite Lair', icon: '!', desc: 'An extra elite. Pays a rare-or-better mutation and cheese.' },
};

/** Two different doors for the room after `room`; low HP makes a heal door likelier. */
export function rollDoors(room, hpFrac, rnd = Math.random) {
  const W = { ...TUNE.runMode.doors.weights };
  if (hpFrac < 0.5) W.heal *= 2.5;
  if (room >= ROOMS.length - 1) return [];
  const draw = (skip) => {
    const keys = Object.keys(W).filter(k => k !== skip);
    const tot = keys.reduce((a, k) => a + W[k], 0);
    let r = rnd() * tot;
    for (const k of keys) { r -= W[k]; if (r <= 0) return k; }
    return keys[keys.length - 1];
  };
  const a = draw(null);
  let b = draw(a);
  // Keep a build choice on the table: one door should usually grow the build.
  if (a !== 'mutation' && a !== 'elite' && b !== 'mutation' && b !== 'elite') b = 'mutation';
  return [{ reward: a }, { reward: b }];
}
