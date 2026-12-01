// Placeholder mutations for the Bite, Mutate, Escape run-mode slice.
// Week-2 subset from Rat 3's Act 1 list (one per slot type, two per strain).
// apply() only sets flags / multipliers; combat and dodge read run.mut.

export const MUTATIONS = [
  {
    id: 'acidBolt',
    name: 'Acid Bolt',
    strain: 'rot',
    slot: 'primary',
    desc: 'Hits leave a small acid pool for 2 s.',
    apply: (_st, run) => { mut(run).acidBolt = true; },
  },
  {
    id: 'bloatBurst',
    name: 'Bloat Burst',
    strain: 'rot',
    slot: 'frenzy',
    desc: 'Enemies killed during Frenzy explode for small area damage.',
    apply: (_st, run) => { mut(run).bloatBurst = true; },
  },
  {
    id: 'bloodthirst',
    name: 'Bloodthirst',
    strain: 'blood',
    slot: 'gnaw',
    desc: 'Gnawing heals 50% more.',
    apply: (_st, run) => { run.mutBiteHeal = (run.mutBiteHeal || 1) * 1.5; mut(run).bloodthirst = true; },
  },
  {
    id: 'redRush',
    name: 'Red Rush',
    strain: 'blood',
    slot: 'dodge',
    desc: 'Dodging through an enemy makes it bleed.',
    apply: (_st, run) => { mut(run).redRush = true; },
  },
  {
    id: 'coldSnap',
    name: 'Cold Snap',
    strain: 'frost',
    slot: 'special',
    desc: 'Your special freezes enemies it hits for 1.5 s.',
    apply: (_st, run) => { mut(run).coldSnap = true; },
  },
  {
    id: 'shatter',
    name: 'Shatter',
    strain: 'frost',
    slot: 'primary',
    desc: 'Hits on frozen enemies deal double damage.',
    apply: (_st, run) => { mut(run).shatter = true; },
  },
];

function mut(run) {
  if (!run.mut) run.mut = {};
  return run.mut;
}

export const mutationById = id => MUTATIONS.find(m => m.id === id);
