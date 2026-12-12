// Bite, Mutate, Escape: the Act 1 mutation pool (Rat 3, ACT1_ROOMS.md): 3 strains × 4, each
// changing one verb (primary, dodge, gnaw, Frenzy, special). apply() only sets flags / multipliers;
// combat.js, runMode.js and the dodge read run.mut. Numbers live in TUNE.runMode.mut.
// rarity: 'common' | 'rare' | 'epic' (pick weights in TUNE.runMode.rarity).
// unlock: cheese cost to add it to the pool between runs (runMeta.js); 0 = in the pool from the start.

export const STRAINS = {
  rot: { name: 'Rot', col: 0xb6ff3b }, // PAL.lime
  blood: { name: 'Blood', col: 0xff3b30 }, // PAL.red
  frost: { name: 'Frost', col: 0x3bf2ff }, // PAL.cyan
};

export const RARITY = {
  common: { name: 'Common', col: 0xe8e4da }, // PAL.bone
  rare: { name: 'Rare', col: 0x2f8cff }, // PAL.blue
  epic: { name: 'Epic', col: 0x7a3cff }, // PAL.purple
  evolved: { name: 'Evolved', col: 0xffd21f }, // PAL.yellow (gold)
};

const M = (id, name, strain, slot, rarity, desc, apply, unlock = 0) => ({ id, name, strain, slot, rarity, desc, apply, unlock });

export const MUTATIONS = [
  // ---- Rot: area denial, damage over time
  M('acidBolt', 'Acid Bolt', 'rot', 'primary', 'common', 'Primary hits leave a small acid pool for 2 s.',
    (_st, run) => { mut(run).acidBolt = true; }),
  M('rottenFeast', 'Rotten Feast', 'rot', 'gnaw', 'common', 'Every chomp bursts a poison cloud that eats nearby enemies.',
    (_st, run) => { mut(run).rottenFeast = true; }),
  M('corrosiveBlink', 'Corrosive Blink', 'rot', 'dodge', 'rare', 'Your dodge leaves a trail of acid. Dodge through crowds.',
    (_st, run) => { mut(run).corrosiveBlink = true; }, 120),
  M('bloatBurst', 'Bloat Burst', 'rot', 'frenzy', 'epic', 'Enemies killed during Frenzy explode, chaining through the pack.',
    (_st, run) => { mut(run).bloatBurst = true; }),
  // ---- Blood: sustain, aggression
  M('bloodthirst', 'Bloodthirst', 'blood', 'gnaw', 'common', 'Gnawing heals 50% more.',
    (_st, run) => { run.mutBiteHeal = (run.mutBiteHeal || 1) * 1.5; mut(run).bloodthirst = true; }),
  M('redRush', 'Red Rush', 'blood', 'dodge', 'common', 'Dodging through an enemy makes it bleed.',
    (_st, run) => { mut(run).redRush = true; }),
  M('frenziedFangs', 'Frenzied Fangs', 'blood', 'frenzy', 'rare', 'Frenzy lasts 3 s longer, and every kill in Frenzy adds 0.5 s.',
    (_st, run) => { mut(run).frenziedFangs = true; }, 150),
  M('hemorrhage', 'Hemorrhage', 'blood', 'primary', 'epic', 'Every 4th primary hit opens a wound: big bleed and a sip of health.',
    (_st, run) => { mut(run).hemorrhage = true; }, 250),
  // ---- Frost: control, burst
  M('coldSnap', 'Cold Snap', 'frost', 'special', 'common', 'Your special freezes enemies it hits for 1.5 s.',
    (_st, run) => { mut(run).coldSnap = true; }),
  M('iceSkid', 'Ice Skid', 'frost', 'dodge', 'rare', 'Dodge travels 40% farther and chills everything you pass.',
    (_st, run) => { mut(run).iceSkid = true; }),
  M('frozenFeast', 'Frozen Feast', 'frost', 'gnaw', 'rare', 'Starting a gnaw freezes enemies around you for 1 s. Eat in peace.',
    (_st, run) => { mut(run).frozenFeast = true; }, 180),
  M('shatter', 'Shatter', 'frost', 'primary', 'epic', 'Hits on frozen enemies deal double damage; frozen kills shatter into shards.',
    (_st, run) => { mut(run).shatter = true; }),
];

/**
 * Evolutions: when you already own a mutation, a later pick can offer its evolution instead of a repeat.
 * Each one is a visible upgrade on the same verb. Flags live on run.evo; numbers in TUNE.runMode.evo.
 */
const E = (base, name, desc, apply) => {
  const b = MUTATIONS.find(m => m.id === base);
  return { id: base + 'Evo', base, name, strain: b.strain, slot: b.slot, rarity: 'evolved', desc, unlock: 0,
    apply: (st, run) => { if (!run.evo) run.evo = {}; run.evo[base] = true; if (apply) apply(st, run); } };
};
export const EVOLUTIONS = [
  E('acidBolt', 'Acid Torrent', 'Acid pools are 60% wider and last 50% longer.'),
  E('rottenFeast', 'Plague Feast', 'Poison clouds are 50% wider and hit twice as hard.'),
  E('corrosiveBlink', 'Acid Wake', 'Every dodge starts with an acid blast where you stood. Wider trail.'),
  E('bloatBurst', 'Chain Bloat', 'Kills explode even outside Frenzy (half damage). Bigger blasts that chain 6 deep.'),
  E('bloodthirst', 'Blood Glutton', 'Gnawing heals another 50%, and every chomp adds +2 max HP (up to +20).',
    (_st, run) => { run.mutBiteHeal = (run.mutBiteHeal || 1) * 1.5; }),
  E('redRush', 'Crimson Rush', 'Dodge-through bleeds twice as hard, reaches twice as wide, and heals 2 per enemy.'),
  E('frenziedFangs', 'Endless Frenzy', 'Frenzy kills add 1 s, and Frenzy hits 25% harder.'),
  E('hemorrhage', 'Exsanguinate', 'Every 3rd primary hit opens a wound, and wounds heal twice as much.'),
  E('coldSnap', 'Deep Freeze', 'Special freezes last twice as long and spread to enemies nearby.'),
  E('iceSkid', 'Glacier Slide', 'Dodge goes 60% farther, and you get +1 dodge charge.',
    (_st, run) => { run.dodgeMax = (run.dodgeMax || 1) + 1; }),
  E('frozenFeast', 'Cryo Gorge', 'Gnaw freezes reach 50% farther and last twice as long.'),
  E('shatter', 'Shatterstorm', 'Shatter blasts hit twice as hard, reach 40% wider, and freeze the survivors.'),
];

/** The evolution of a mutation id, or null (evolutions don't evolve). */
export const evolutionOf = id => EVOLUTIONS.find(e => e.base === id) || null;

/** Strain synergies: bonus at 2 and 3 picks of one strain. Read through run.syn (see synergyFor). */
export const SYNERGY = {
  rot: [
    { at: 2, id: 'virulent', name: 'Virulent', desc: 'Acid pools and poison clouds are 50% bigger and last longer.' },
    { at: 3, id: 'plague', name: 'Plague', desc: 'Every kill leaves an acid pool.' },
  ],
  blood: [
    { at: 2, id: 'bloodScent', name: 'Blood Scent', desc: 'Every kill heals 2 HP.' },
    { at: 3, id: 'bloodbath', name: 'Bloodbath', desc: 'Every hit feeds the Frenzy meter.' },
  ],
  frost: [
    { at: 2, id: 'deepChill', name: 'Deep Chill', desc: 'Freezes last 50% longer.' },
    { at: 3, id: 'permafrost', name: 'Permafrost', desc: 'Every 5th primary hit freezes the target.' },
  ],
};

/** Count picks per strain and the synergies they switch on. */
export function synergyFor(picks) {
  const n = { rot: 0, blood: 0, frost: 0 };
  for (const id of picks) { const m = mutationById(id); if (m && !m.base) n[m.strain]++; } // evolutions don't count twice
  const on = {};
  for (const k of Object.keys(SYNERGY)) for (const s of SYNERGY[k]) if (n[k] >= s.at) on[s.id] = true;
  return { n, on };
}

/** The synergy the next pick of this strain would switch on, if any. */
export function nextSynergy(strain, picks) {
  const { n } = synergyFor(picks);
  return SYNERGY[strain].find(s => s.at === n[strain] + 1) || null;
}

function mut(run) {
  if (!run.mut) run.mut = {};
  return run.mut;
}

export const mutationById = id => MUTATIONS.find(m => m.id === id) || EVOLUTIONS.find(m => m.id === id);
