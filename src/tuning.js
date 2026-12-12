// Every gameplay number in one place. The ?debug panel edits these live, and
// systems read them at the moment they need them, so a change takes effect at
// once. Values are grouped by system; each has a short note. New and rebuilt
// systems read from here; older numbers move in as their systems are rebuilt.
import { PLAYER } from './render/palette.js';

// ?sprites=1 or ?sprites=mixed → mixed, ?sprites=sprite → sprite, otherwise mesh.
const SPRITE_MODE = (() => {
  const m = typeof location !== 'undefined' && /[?&]sprites(?:=(\w+))?/.exec(location.search);
  return !m ? 'mesh' : m[1] === 'sprite' ? 'sprite' : m[1] === 'mesh' || m[1] === '0' ? 'mesh' : 'mixed';
})();
// ?gore=0 forces low-gore (no blood, gibs or floor splats); ?gore=1 forces it on. Otherwise settings.gore.
const GORE_Q = (() => {
  const m = typeof location !== 'undefined' && /[?&]gore=(\w+)/.exec(location.search);
  if (!m) return null;
  return !(m[1] === '0' || m[1] === 'off' || m[1] === 'false');
})();
// TD-3 ortho play camera is gated behind sprite mode; mesh/default keeps main's perspective camera.
const ORTHO = SPRITE_MODE !== 'mesh' && !(typeof location !== 'undefined' && /[?&]persp\b/.test(location.search));

export const TUNE = {
  enemies: {
    cap: 200, // live enemies at once (nests pulse and hold at the cap)
  },
  zone: {
    // Enemy strength by zone (zone 0 = the first). Replaces the old threat engine.
    threatPerZone: 2, // the zone's difficulty index, per zone number
    bossHpPerZone: 0.15, bossHpBase: 0.6, // boss HP = base·0.6 × (1 + 0.15·zone): fights land at ~60-120 s of uptime because player damage per swing grows slowly
    hpPerThreat: 0.2, // enemy HP +20% per point
    dmgPerThreat: 0.075, // enemy damage +7.5% per point
    spdPerThreat: 0.03, // enemy speed +3% per point (max +55%)
    atkPerThreat: 0.07, // enemy attack rate +7% per point (max +140%)
    // Sewer levels only (Taylor, 2026-10-13): damage and attack rate grow more gently with zone underground,
    // where an average rat was dying in 1-3 min at zone 5+ regardless of level length. City and HP/speed unchanged.
    sewer: { dmgPerThreat: 0.015, atkPerThreat: 0.015 },
    eliteBase: 0.02, // elite odds at zone 0, after the first minute
    elitePerThreat: 0.008,
    eliteMax: 0.2,
  },
  coop: {
    // Local co-op (game/coop.js): 2–4 rats on one screen. Friendly fire is off.
    // Party scaling, Gauntlet-style: each rat beyond the first adds these fractions on top of zone + difficulty
    // (so 4 rats = 1 + 3 × value). zoneScaling() in combat.js applies them.
    // HP and spawn pressure rise with the party, damage does not (uneven damage scaling is the top complaint in co-op reviews).
    perPlayer: { hp: 0.6, dmg: 0, spawn: 0.35, elite: 0.1, bossHp: 0.75, nestKids: 0.3 },
    // Downed rats: a teammate can revive them inside the window; when it runs out the party spends a shared
    // cheese token (a continue) to bring them back beside the lead, or they sit out until the next level.
    // Per difficulty: tokens per run and teammate revives per rat per level (-1 = unlimited).
    downTime: 15, // seconds a downed rat waits before a token is spent (or it sits out)
    tokenHp: 0.6, // HP fraction when a token brings a rat back
    rules: { casual: { tokens: -1, revives: -1 }, normal: { tokens: 3, revives: 2 }, insane: { tokens: 1, revives: 0 } },
    reviveR: 1.8, // a standing rat this close revives a downed one…
    reviveTime: 2.5, // …over this many seconds (the bar drains at half speed when nobody helps)
    reviveHp: 0.4, // back up with this fraction of max HP
    leash: 22, // soft leash so everyone stays in frame: a rat farther than this from the lead is pulled back beside it
    camPad: 3, // co-op framing: the box around every standing rat plus this padding, within camera.minWidth..maxWidth
    deadzone: 0.35, // gamepad stick deadzone
    colors: PLAYER, // player rings and HUD cards: red, blue, yellow, green (render/palette.js)
  },
  art: {
    // Look (art bible v1). Lights, fog, post and outlines; colours come from render/palette.js.
    sun: 2.2, sunCol: 0xfff2dc, hemi: 0.6, hemiSky: 0x6a7aa8,
    fogNear: 30, fogFar: 70, fogTint: 0.3, // fog to Void, tinted this far toward the zone's own fog colour
    grain: 0.01, vignette: 0.3, dither: 0.35, // post (were 0.03 / 0.55 / 0.9)
    edge: 0.9, edgeDepth: 0.06, // depth-edge outline strength and threshold (relative depth step)
    outline: 0.035, outlineHero: 0.045, outlineBoss: 0.06, outlinePlayer: 0.02, // inverted-hull widths, world units
    ring: 0.7, ringPulse: 0.08, // player ring radius and pulse
    outlineMaxMobs: 120,
    heroScale: 1.25, heroRim: 0.9, ringW: 0.16, glyph: 0.95, glyphY: 2.3, // hero identity (review #4)
    enemyTone: 0x4a4656, enemyDark: 0.8, // enemy bodies: one desaturated dark tone, 20% darker (review #4) // perf guard: mob outlines switch off while more mobs than this are on screen
  },
  difficulty: {
    // Casual / Normal / Insane, picked in the Nest and saved per slot (meta.difficulty).
    // Multipliers on top of zone scaling (and player-count scaling in co-op). zoneScaling() in combat.js applies them.
    // atk = enemy attack-rate × (cooldowns only: wind-up telegraphs are never shortened), spd = enemy move ×,
    // pu = street power-ups ×, vials = starting Rot Vials ±, bossDmg = boss damage × on top of dmg.
    casual: { hp: 0.75, dmg: 0.65, spawn: 0.8, elite: 0.6, bossHp: 0.8, drain: 0.7, food: 1.25, gold: 0.75, atk: 0.85, spd: 0.95, pu: 1, vials: 0 },
    normal: { hp: 1, dmg: 1, spawn: 1, elite: 1, bossHp: 1, drain: 1, food: 1, gold: 1, atk: 1, spd: 1, pu: 1, vials: 0 },
    // Insane: "brutal but accomplishable". Mistakes cost a lot (damage, faster follow-ups, less
    // food and fewer power-ups), but the rules and telegraphs are the same as Normal.
    insane: { hp: 1.3, dmg: 1.6, spawn: 1.3, elite: 2, bossHp: 1.15, bossDmg: 0.7, drain: 1.4, food: 0.6, gold: 1.75, atk: 1.25, spd: 1.08, pu: 0.5, vials: -1 },
  },
  sprite: {
    // Pixel-sprite renderer (RENDERER_MIGRATION_PLAN §7). 'mesh' = procedural meshes only (unchanged);
    // 'mixed' = sprites where an atlas has the key, mesh elsewhere; 'sprite' = same, for full sprite runs.
    // ?sprites=1 or ?sprites=mixed → mixed, ?sprites=sprite → sprite. Missing atlases always fall back to mesh.
    mode: SPRITE_MODE,
    ppu: 32, // sprite pixels per world unit
    heroPpu: 80, // heroes_v2 art is 128×160 per frame; 80 px/unit draws a hero 1.6 × 2 units
    heroCap: 8,
  },
  camera: {
    // Fixed high 3/4 camera (art bible §9): FOV 35, ~62° pitch, ~22 world units across at 16:9
    // (Gauntlet shows the room, not just the hero). Walls in the way get a see-through hole.
    pitch: 1.08, // radians above the horizon (~62°)
    // TD-3 (PIXEL_STYLE_GUIDE): ONLY in sprite mode (?sprites=1/mixed/sprite) the play camera is
    // orthographic, 20 units across (32 px/unit), zoom steps 20/30; 18 is cinematics only. Default/mesh
    // mode keeps the perspective camera at 22 across with free wheel zoom 18–30. ?persp forces perspective.
    ortho: ORTHO,
    width: ORTHO ? 20 : 22, // world units visible across at the target
    steps: [20, 30], // wheel / pad zoom and co-op framing snap to these
    stepHyst: 0.85, // co-op: drop back to a smaller step only once the span fits in 85% of it
    stepDebounce: 0.15, // s between wheel zoom steps
    cineWidth: 18, // cinematics only
    minWidth: ORTHO ? 20 : 18,
    maxWidth: 30,
    fov: 35,
    lead: 0.16, // look ahead by this × velocity…
    leadMax: 1.5, // …capped at this many units
    cutPitch: 1.32, // steeper look-down inside ducts and buildings (the cutaway)
    fade: true, // the see-through hole
    fadeRadius: 2.6, // hole radius around the rat, world units
    fadeOpacity: 0.92, // how open the hole's centre is (1 = fully clear)
  },
  player: {
    rollCd: 1.2, // seconds between dodges
    rollTime: 0.3, // dodge duration
    rollIframes: 0.34, // invulnerability during the dodge
    rollSpeed: 2.3, // dodge speed, × move speed
  },
  stats: {
    // Four class stats (1–10) turn into numbers: Strength → primary damage, Speed → move
    // speed and attack rate, Armor → damage taken, Magic → special, signature, turbo and
    // vial damage plus how fast the turbo meter fills.
    strBase: 0.7, strPer: 0.06, // primary damage × (strBase + strPer·STR)
    spdBase: 5.6, spdPer: 0.32, // move speed = spdBase + spdPer·SPD
    rateBase: 1.12, ratePer: 0.024, // attack and cooldown time × (rateBase − ratePer·SPD)
    armPer: 0.055, // damage taken × (1 − armPer·ARM)
    magBase: 0.7, magPer: 0.06, // special, turbo and vial damage × (magBase + magPer·MAG)
    gainBase: 0.6, gainPer: 0.08, // turbo fill × (gainBase + gainPer·MAG)
  },
  classes: {
    // Base HP, the four stats, and melee life-steal per hit.
    tank: { hp: 195, str: 6, spd: 3, arm: 8, mag: 4, leech: 0.5 },
    slinger: { hp: 115, str: 4, spd: 8, arm: 3, mag: 7, leech: 0 },
    warlock: { hp: 110, str: 3, spd: 5, arm: 2, mag: 10, leech: 0 },
    sneak: { hp: 90, str: 6, spd: 9, arm: 2, mag: 5, leech: 0 },
  },
  turbo: {
    // A 3-segment meter filled by damage you deal. Hold X + Q or X + G for the turbo
    // version of your special or signature; tap X alone for your class turbo blast.
    segments: 3,
    gainPerDmg: 0.002, // segments per point of damage dealt (×Magic)
    specialCost: 1, sigCost: 1,
    window: 1.5, // seconds a turbo special or signature stays boosted
    moveDmg: 2, // turbo special/signature damage ×
    moveArea: 1.5, // turbo special/signature radius ×
    blastMin: 1, // segments needed for a blast (it spends every full one)
    blastBase: 1, blastPerSeg: 0.75, // blast power × (base + perSeg·(segments − 1))
    tapTime: 0.35, // X released within this many seconds without Q/G = blast
    // Hit streak (replaces the combo meter): hits within `window` s of each other count;
    // past minHits each hit adds perHit to turbo gain, capped at +max. A hit taken resets it.
    streak: { window: 2.5, minHits: 5, perHit: 0.02, max: 0.2, killHits: 2, perfectHits: 4 },
    armTime: 1.5, // held longer and let go: turbo stays armed this long for the next Q or G
  },
  vials: {
    // Rot Vials (Z): burst around you, hitting everything in the radius. Damage × Magic.
    start: 1, // carried at the start of a run
    max: 9,
    radius: 11,
    dmg: 120, nestDmg: 90, bossDmg: 260, reaperDmg: 300,
    poison: 4, // seconds of rot on everything hit
    popGrace: 1, // seconds after a vial drops before shots/specials can set it off
    shotMul: 0.75, // a floor flask popped by a shot or swing bursts at this damage (radius × √) — enemies only
    chestOdds: 0.3, binOdds: 0.08, eliteOdds: 0.1, // chance to drop one (premium chests always do)
  },
  nests: {
    // Three tiers. Damage knocks a nest down a tier once its HP falls below the next tier's.
    hp1: 160, hp2: 320, hp3: 560, // Litter Pile, Burrow, Warren (× zone and sewer scaling)
    bossAfter: 600, // seconds before the boss wakes even with nests left (a fallback; normally you clear the nests first)
    hpPerZone: 0.15, sewerHp: 1.2, hpCap: 2.2, // HP × min(hpCap, (1 + hpPerZone·zone) × sewerHp)
    every1: 6, every2: 4.5, every3: 3.2, // seconds between spawns while you're in range (slower: there are ~3x more nests on the bigger maps)
    kids1: 3, kids2: 5, kids3: 7, // live children a nest keeps at most (halved: density per screen stays fair with ~3x the nests)
    xp1: 15, xp2: 25, xp3: 40,
    startClear: 10, // tiles of walking distance from the start kept free of nests (a quiet first minute)
    range: 32, // nests only spawn while you're this close (tighter on the bigger maps, so far nests don't flood you)
    count: 20, countPerZone: 0.6, countMax: 28, // nests per zone (10-20 min levels on bigger maps)
    warrenBase: 0.05, warrenPerZone: 0.1, warrenMax: 0.6, // chance a nest starts as a Warren
    warrenMinZone: 2, // no Warrens before this zone
    burrowBase: 0.35, burrowPerZone: 0.03, // ...or a Burrow (the rest start as Litter Piles)
    lowerOdds: 0.25, // chance a nest raises its family's lower-tier member instead
    ambient: 0, // street spawns between nests (zone families only), × the old rate; 0 = nests and packs only
    surges: 0, // 1 = periodic horde surges on top of the nests
  },
  bossVariants: {
    // Remixed levels field a variant of their boss (data/levels.js BOSS_VARIANTS).
    remixHp: 1.1, // every variant
    frenziedSpd: 1.12, frenziedRate: 1.35, // Unleashed: move speed ×, attack rate ×
    armoredTaken: 0.8, armoredHp: 1.15, // in Iron: damage taken ×, extra HP ×
    broodAdds: 5, // and Brood: family mobs called in at every phase change (and on waking)
  },
  runes: { finalHp: 1.6, secretHp: 6, secretDmg: 1.8, secretSpd: 1.25, secretTaken: 0.6 }, // The Crowned One at finalHp; The Nameless Rat (Great Rune): ×6 HP, ×1.8 damage, ×1.25 speed, takes 60% damage
  treasure: {
    // Treasure rooms: a short timed bonus room full of gold, entered now and then between levels.
    odds: 0.12, minZone: 1, // chance on leaving a level (not from the first zone, never twice in a row)
    drainOdds: 0.35, // levels without a fixed secret zone hide a drain to a treasure room this often (seeded per level)
    time: 25, piles: 70, perPile: 3, chests: 2, radius: 60,
  },
  secrets: {
    // Secrets in every level (game/finds.js): cracked walls, squeeze rooms, rooftop caches.
    min: 3, max: 6, // how many a level counts (the HUD's SECRETS n/m)
    findGold: 12, findXp: 60, // paid out for each one found
    pingR: 40, // F (sniff) pings secrets within this distance
    pingT: 6, // seconds their markers stay lit
    // Secret zones (game/secrets.js).
    vaultTime: 60, vaultChests: 8, vaultCaches: 6, vaultVials: 3, // The Cheese Vault
    runTime: 45, runGold: 120, runCaches: 3, // The Rat Run: gold piles of 3, and thieves
    gardenNests: 6, gardenChests: 4, // The Bone Garden: all Warrens; premium chests when they fall
  },
  climb: {
    // Only marked drainpipes (yellow bands, a paw mark at the foot) and fire escapes can be climbed.
    pipesCity: 10, // marked pipes per city level, each with a rooftop cache at the top
    pipesSewer: 4, // and per sewer level, up onto the wall tops
    maxH: 9.5, // tallest wall a pipe goes up
    spacing: 22, // minimum distance between pipes
    reach: 0.85, // how close to the pipe you must be to grab it
    speed: 6.5, // climbing speed
    topPush: 4.5, // the hand-up onto the roof at the top of a pipe
    hopUp: 2.2, // a roof this much higher than the one you're on is still reachable by a hop
  },
  balance: {
    // Power vs challenge (DESIGN_DECISIONS: "strong, never safe"). Stats past `softAt` grow at a
    // diminishing rate (half value at softAt + softR, asymptote softAt + softR). The total
    // damage-taken multiplier from Armor stops at armFloor and the full stack (Armor × Iron Hide × buffs) at minTaken, and the
    // player-side outgoing damage multiplier soft-caps past outAt. Enemies scale with the rat's
    // actual power: HP × (offense / start)^hpFollow, damage × (effective HP / start)^dmgFollow,
    // so growth always shows (exponents < 1) but never makes the game safe.
    softAt: 10, softR: 8,
    armFloor: 0.4, // Armor alone never cuts damage taken below this
    minTaken: 0.25, // Armor × Iron Hide × buffs never below this
    outAt: 2.5, outR: 2,
    hpFollow: 0.35, dmgFollow: 0.35,
  },
  colony: {
    // The swarm prototype (?swarm in the URL; game/colony.js): you are the rat king and your colony
    // shields you, fights for you and is what you spend on the city.
    start: 12, max: 180, // rats at the start of a run; most you can lead
    spd: 9, // a rat's top speed (the king runs about 7)
    ring: 0.62, // formation: rat i sits ring·√(i+1) from the king (a sunflower spiral)
    catchup: 20, // a rat further than this from the king scurries back to it (through the walls)
    surgeR: 4.5, surgeRange: 16, // surge: rats engulf enemies within surgeR of the aim point; aim point at most surgeRange away
    latchPer: 6, // most rats on one enemy, × its size (radius / 0.45); bosses ×3
    biteDps: 7, biteTick: 0.25, // damage per latched rat per second, dealt in ticks
    pinPer: 3, // latched rats per unit of enemy mass that pin it in place
    shakeT: 1.1, // seconds between an engulfed enemy's shake-offs (faster with its attack speed)
    ratHp: 10, // each rat soaks this much: a shake-off or a shielded hit kills ceil(damage / ratHp)
    shieldR: 4, shieldInv: 0.25, // rats this close to you take hits for you (then this many seconds of grace); none close and you take it
    breed: 0.5, // rats bred per point of enemy XP killed (fractions carry over)
    upkeep: 0.005, upkeepFree: 20, // a hungry colony: rats beyond the first upkeepFree wander off at this rate each (per second)
    feed: 0.12, // rats bred per HP of food eaten
    spawnMul: 2.5, kidsMul: 3, // nests spawn faster and keep more alive: a real horde, and more to eat
    bait: 3, baitT: 4, baitR: 12, baitPull: 8, baitCd: 1.5, // Q throws this many rats; enemies within baitR of where they land, or baitPull of you, chase them for baitT seconds
    gnaw: 6, gnawR: 6, // E sends this many rats to chew a gnaw point within gnawR (they don't come back)
  },
  growth: {
    // Stat growth on level-up (game/stats.js growStats): points split by the class's own stats.
    perLevel: 0.45, // stat points per level (Strength + Speed + Armor + Magic)
    hp: 4, // max HP per level
  },
  keys: {
    // Keys drop ONLY from bosses (Taylor, 2026-10-13): every level's boss drops one, nothing else does.
    // The manhole takes a key and opens only after this level's boss is down. Padlocked chests and vault
    // gates need no key: they open once the level's boss is dead (its key ring opens every lock on the map).
    lockedChests: 2, // chests per level with a padlock (premium loot and a power-up inside)
    gates: 1, // dead ends per level behind a locked gate (a vault: premium chest, power-up, cache)
    lockedGold: 1.5, // locked chests hold this × a premium chest's gold
  },
  powerups: {
    // Eight timed power-ups (game/powerups.js).
    dur: 25, // seconds each one lasts
    perLevel: 2, // tokens on the street per level (more wait in vaults, secrets and chests)
    chestOdds: 0.12, premiumOdds: 0.4, // chance a chest (or premium chest) holds one
    veilR: 5, veilSlow: 0.45, // Scent Veil: mobs farther than this lose your scent and wander at this × speed
    ironCut: 0.6, // Iron Hide: share of damage it takes away
    quickSpd: 1.35, quickRate: 1.3, // Quickpaw: move speed ×, attack rate ×
    splitMelee: 1.8, splitSpread: 0.22, // Splitclaw: melee damage ×; angle between split shots
    mirrorDmg: 1.5, // Mirror Shell: reflected shots hit for this × their damage
    emberT: 3, emberDps: 9, // Ember Breath: burn length and damage per second
    mothDmg: 16, mothEvery: 0.7, mothRange: 9, // Moth Familiar
  },
  tally: {
    autoSecs: 2.5, // the card dismisses itself after this long (Enter skips)
    // The exit tally (ui/tally.js): points per part (they add up to 100) and grade thresholds.
    wNests: 30, wBoss: 15, wSide: 10, wSecrets: 20, wHealth: 15, wTime: 10,
    hurtPar: 2, // taking this many × your max HP scores 0 for health
    parTime: 240, // seconds: at or under this scores full time points
    S: 90, A: 75, B: 60, C: 40,
    goldS: 60, goldA: 40, goldB: 20, goldC: 10, goldD: 0, // grade bonus
  },
  hazards: {
    // Collapsing Floors (the 'collapse' hazard): cracked tiles that drop away under you.
    collapseFrac: 0.035, // share of open floor tiles that are cracked (only tiles with open floor on all four sides)
    collapseWarn: 0.9, // seconds a crack shakes and glows red after you step on it before it drops
    collapseOpen: 8, // seconds the hole stays open before the floor knits back
    collapseRearm: 6, // seconds before a mended crack can drop again
    fallDmg: 12, // HP lost when you fall into a hole (you come back up where you last stood safely)
  },
  reaper: {
    // Rises when you linger in a zone; drains on touch; only vials and turbo blasts hurt it.
    minZone: 1, // first zone it can appear in (0 = the first zone)
    delay: 180, // seconds without destroying a nest before it rises (each nest resets it; 10-20 min levels made a flat zone timer fire every level)
    returnAfter: 90, // seconds before it comes back after leaving
    spd: 3.4, // glides through walls; slower than every rat
    reach: 1.4,
    dps: 22, // health drained per second while touching you
    drainCap: 120, // it leaves after draining this much
    hp: 360, // × (1 + 0.3 per zone); one or two Rot Vials
    staggerT: 0.35, // normal hits push it back for this long
    graveWake: 13, // a level's grave wakes the Reaper when you come this close
    spawnDist: 18,
    gold: 40, xp: 300,
  },
  thief: {
    // Snatches a Rot Vial (or gold) and runs. Kill it to get everything back.
    minZone: 0,
    first: 45, every: 80, // seconds until the first thief, then between thieves (±20%)
    speed: 1.6, // × a mawling's speed
    hpMul: 4,
    takesKeys: 0, // keys are boss-only now, so thieves leave them alone (they take a vial, else gold)
    goldFrac: 0.2, goldMin: 10, // share of carried gold taken when there's no key or vial
    escape: 12, // seconds of fleeing before it's gone for good
    bonus: 12, // extra gold when you catch it
  },
  packs: {
    // Sleeping packs of the zone's families placed in rooms (game/nests.js placePacks).
    perZone: 6, perZoneGrow: 0.5, max: 12, // packs per level
    size: 4, sizeGrow: 0.5, sizeMax: 9, // mobs per pack
    wake: 12, // a pack wakes when you come this close (or hurt one of it)
  },
  food: {
    // Health drains all the time; food is the only way back.
    drainBase: 0.3, drainPerZone: 0.06, // (was 0.5 + 0.1: levels are ~4x longer now) HP per second = drainBase + drainPerZone × zone (zone 0 first)
    drainZone0: 0.2, // the first zone drains gentler (was 0.3)
    crumb: 25, wedge: 60, cache: 120, // HP each size restores
    mold: 0.12, moldSewer: 0.25, // chance a drop is moldy (surface, sewer)
    moldPoison: 5, // seconds of poison from eating moldy food
    dropGrace: 0.4, // seconds a fresh drop can't be destroyed by your attacks
    warn: true, // food in your line of fire flashes red while you attack
    warnWidth: 0.9, // half-width of the shot line that counts
    killOdds: 0.012, killOddsLow: 0.05, // crumb chance per kill (healthy / below 35% HP)
  },
  announcer: {
    low: 0.3, crit: 0.12, // bark below these fractions of max HP
    rearm: 0.5, // re-arm once health is back above this
    showSecs: 2.6,
    vo: { on: false, path: 'vo/' }, // recorded VO by manifest id (off until Taylor picks the voice source); desktop never uses browser speech
    bossSecs: 2.5, // a boss intro is this quick bark and nothing else: no card, no slow-mo, no pause
  },
  sneak: {
    backstab: 1.8, // Shiv damage × from behind
    smokeVuln: 1.3, // enemies in the Smoke Bomb take this × damage
    smokeTurboDps: 14, // a turbo Smoke Bomb also burns this much per second
  },
  gore: {
    // Combat gore (fx/fx.js). Visual only: damage, timers and drops stay the same.
    // force: null respects the pause-menu toggle; true/false come from ?gore=1 / ?gore=0.
    force: GORE_Q,
    partCap: 700, // instanced particles (blood + puffs)
    gibCap: 400, // flesh chunks that bounce and settle
    decalCap: 140, // floor splats (the instanced mesh hard cap is DECAL_CAP)
    decalFade: 8, // seconds before a splat shrinks away (0 = wrap at the cap only)
    bloodMin: 2, bloodMax: 12, bloodPerDmg: 0.12, bloodCrit: 4, // burst count on a hit, scaled by damage
    bloodLife: 1.4, bloodSpeed: 4,
    splatChance: 0.35, splatMin: 0.35, splatMax: 0.8, // blood that lands becomes a decal
    gibSmall: 5, gibMid: 9, gibBig: 22, // counts before mul (small / taller / boss-pred-nest)
    gibMul: 1, gibBossMul: 1.6, gibRagMul: 0.6,
    gibSpeed: 6, gibSpeedBig: 9, gibLifeMin: 5, gibLifeMax: 9,
    killBlood: 12, killBloodBig: 30, killBloodBossSp: 8, killBloodSp: 5,
    killBoom: 1.6, bossBoom: 7, // boom() size on a normal kill / boss
    killPuff: 5, bossPuff: 20,
    decalMin: 1.2, decalMax: 2.2, decalBig: 2.5,
    corpseCap: 60,
  },
  feel: {
    // Hit-stop, trauma shake, flash, kill pop, low-HP vignette (combat.js, sync.js, hitstop.js, feel.js).
    // All hit-stop is render-only (sim keeps full dt) and shares hitStopKillCd so freezes never chain.
    hitStopHit: 0.035, // crit or a heavy hit
    hitStopDmg: 40, // damage that counts as heavy
    hitStopHurt: 0.05, // the rat is hit
    hitStopKill: 0.025, // any kill
    hitStopBig: 0.08, // elite / pred / brute / nest
    hitStopBoss: 0.3,
    hitStopCap: 0.35,
    hitStopKillCd: 0.08, // after any hit-stop freeze, ignore new freezes for this long (they cannot chain)
    flashHit: 0.12, // enemy white flash, seconds
    shakeDecay: 1.6, // trauma units lost per second
    shakeCap: 1.2, // max trauma
    shakeAmp: 0.45, // camera offset scale (× trauma² × settings.shake)
    killShake: 0.12, bigKillShake: 0.28, bossShake: 1,
    killPop: 2.2, killPopBoss: 6, killPopLife: 0.28, // ring radius / life
    lowHp: 0.3, // red vignette snaps on at or below this HP fraction
    lowHpVig: 0.35, // intensity at the snap-on line; deepens to 1 at 0 HP
    heartbeatMin: 0.28, heartbeatMax: 0.9, // interval at 0 HP / at the lowHp line (audio hook only)
  },
  combat: {
    meleeFlyReach: 6, // melee primaries swat flying enemies up to this far above the rat
  },
  aim: {
    maxRange: 18, // the mouse aim point is clamped to this distance
    touchCone: 1.0, // touch attack: radians either side of facing searched for a target
    touchRange: 14,
  },
  xp: {
    // XP to the next level: base + lin·(L−1) + mul·(L−1)^exp
    base: 12, lin: 9, mul: 2.2, exp: 1.7,
    maxLevel: 99,
  },
  shop: {
    // The Nest shop (game/shop.js): permanent upgrades bought with banked gold, kept per save slot.
    // Price = round(item.x × goldPerLevel), × grow^rank for Thick Fur and Packrat (stats stay flat, GDL-style).
    // Stat ranks feed run.growth at run start.
    goldPerLevel: 250, // ESTIMATE of average gold banked per level on Normal; measure with the lab bots and update
    sellBack: 0.75, // packed supplies and flasks sell back for this share of the price
    statPer: 0.5, // stat points per rank of Sharp Teeth / Quick Feet / Scarred Hide / Rot Lore
    hpPer: 10, // max HP per rank of Thick Hide
    goldPer: 0.1, // gold pickup +10% per rank of Packrat
    grow: 1.5, // Thick Fur / Packrat price × this per rank owned
    cheeseAt: 0.25, cheeseHeal: 0.4, // packed cheese: eaten below 25% HP, heals 40%
  },
  runMode: {
    // Bite, Mutate, Escape slice (?mode=run). All feel-pass and gnaw numbers live here.
    rooms: 6, // Act 1 arena rooms before the boss (runRooms.js)
    pickDelay: 0.45, // mutation pick appears within 1 s of a room clear
    buffer: 0.12, // input buffer (100–150 ms)
    gnaw: {
      in: 0.18, // gnawIn clip, first bite only, when the atlas has it
      lunge: 0.12,
      chomp: 0.08,
      recover: 0.15, // one bite = 0.35 s; heal and Frenzy tick on the chomp
      out: 0.14, // gorgeOut clip after the last bite, when the atlas has it
      maxBites: 3, // gorge loops while held; then the corpse is used up
      heal: 8, // HP per chomp (placeholder)
      frenzyPerBite: 34, // three bites fill the meter
      reach: 1.6,
      fresh: 8, // seconds a corpse stays eatable after it drops
      flinch: 0.18, // short flinch when a hit cancels a bite
    },
    frenzy: {
      max: 100,
      duration: 6, // timed damage and speed boost, replacing turbo in this mode
      dmg: 1.35,
      spd: 1.25,
    },
    dodge: {
      time: 0.32, // total
      invStart: 0.04, // invincible from 0.04 s
      invEnd: 0.24, // …to 0.24 s
      recover: 0.08, // last 0.08 s is cancellable into an attack
      dist: 3.0, // world units for every hero
      cooldown: 0.35,
    },
    move: {
      accelTime: 0.1, // full speed within 0.1 s from a stop
      stopTime: 0.08, // a stop within 0.08 s with no slide
    },
    // Telegraph floor markers (GAD spec): reserved danger pair, wind-up floors.
    tel: {
      core: 0xfff2dc, // #FFF2DC white-hot fill
      edge: 0xff7a1a, // #FF7A1A orange outline
      fillOp: 0.35,
      edgeOp: 0.9,
      light: 0.4,
      heavy: 0.5,
      boss: 0.8,
      landHold: 0.2, // every run-mode marker (marker/warn code in fx.js) stays this long past its damage frame, so it is on screen when the hit lands. Must cover a far enemy's LOD step (3 frames x 0.05 s sim cap = 0.15 s)
    },
    hitSlop: 0, // run-mode cone / bite / pounce-land reach beyond the drawn marker radius (R38: the outline IS the damage radius)
    swoop: { r: 1.5 }, // crow swoop: marker radius = damage radius, drawn where the pass lands (path is locked at wind-up start)
    bossBump: { push: 9, cd: 0.25 }, // boss contact in run mode: shove only, no damage
    puddleArm: 0.4, // P46-15: seconds after a run-mode enemy puddle appears before its first damage tick
    healGlow: { t: 0.6, rgb: [1.06, 0.52, 2.2] }, // Rot Priest heal: glow on the healed mob, PAL.purple #7A3CFF family (enemy magic; cyan is Frost) (never #FF7A1A, never PAL.bone)
    mut: {
      acidT: 1.6,
      acidR: 1.15,
      acidDps: 5,
      burstR: 2.4,
      burstDmg: 18,
      bleedT: 2.4,
      bleedDps: 4,
      freezeT: 1.5,
      burstChain: 3, // Bloat Burst: how many links a burst chain may run
      rotCloudR: 2.6, // Rotten Feast cloud radius, damage and poison
      rotCloudDmg: 10,
      rotPoisonT: 3,
      rotPoisonDps: 4,
      blinkStep: 0.7, // Corrosive Blink: acid every 0.7 u of dodge travel
      blinkR: 0.9,
      blinkT: 2.5,
      fangsDur: 3, // Frenzied Fangs: +3 s Frenzy, +0.5 s per Frenzy kill (capped at the full duration)
      fangsKill: 0.5,
      hemoEvery: 4, // Hemorrhage: every 4th primary hit
      hemoBleedT: 4,
      hemoBleedDps: 9,
      hemoHeal: 3,
      skidDist: 1.4, // Ice Skid: dodge distance ×1.4, enemies passed freeze briefly
      skidFreezeT: 0.6,
      feastFreezeR: 6, // Frozen Feast: freeze radius / time when a gnaw starts
      feastFreezeT: 1,
      shatterR: 2.6, // Shatter: frozen kills burst for area damage
      shatterDmg: 14,
    },
    // Evolutions (data/mutations.js EVOLUTIONS): offer = chance a pick screen shows one when you own its base
    // (an Elite Lair pick always does). The rest are multipliers on the base mutation's numbers.
    evo: {
      offer: 0.65,
      acidR: 1.6, acidT: 1.5, feastR: 1.5, feastDmg: 2, wakeR: 2.4, wakeDmg: 16, blinkR: 1.5,
      burstOutside: 0.5, burstChain: 6, burstR: 1.4, gluttonHp: 2, gluttonCap: 20,
      rushDps: 2, rushR: 0.9, rushHeal: 2, fangsKill: 1, fangsDmg: 0.25, hemoEvery: 3, hemoHeal: 2,
      snapT: 2, snapSpreadR: 2.6, snapSpreadT: 1, skidDist: 1.6, feastFreezeR: 1.5, feastFreezeT: 2,
      shatterDmg: 2, shatterR: 1.4, shatterFreeze: 0.8,
    },
    // Strain synergies (data/mutations.js SYNERGY) at 2 and 3 picks of one strain.
    syn: {
      virulent: 1.5, // Rot 2: acid / poison radius ×
      scentHeal: 2, // Blood 2: HP per kill
      bathFrenzy: 3, // Blood 3: Frenzy meter per hit
      chillMul: 1.5, // Frost 2: freeze duration ×
      permaEvery: 5, // Frost 3: every 5th primary hit freezes for permaT, frozen take ×permaVuln
      permaT: 1,
      permaVuln: 1.25,
    },
    enemyHp: 1.5, // run-mode enemy HP / damage × (balance knobs, docs/BALANCE_M2.md)
    enemyDmg: 0.65,
    clearHeal: 0.25, // share of max HP healed on every room clear
    // Enemy hit reactions (runMode.js hitReact): squash spring kick; heavy hit = share of max HP or TUNE.feel.hitStopDmg.
    react: { squash: 6, heavyFrac: 0.3, flashHeavy: 0.2, stagger: 0.35, heavyKb: 5, deathPuff: 6, deathBlood: 6 },
    // Per-class kit in run mode only (stats.js derive): hp / dmg / taken multipliers, + melee leech.
    // Tuned with scripts/run-autoplay.mjs so every class clears ~30–55% (docs/BALANCE_M2.md).
    kit: {
      tank: { hp: 0.9, taken: 1.08 },
      slinger: { hp: 1.2, dmg: 1.1 },
      warlock: { hp: 1.08 },
      sneak: { hp: 1.6, dmg: 1.3, taken: 0.85, leech: 0.35 },
    },
    // Room hazards (runHazards.js): water is a layer over plain floor. slow = move ×, current = push u/s,
    // foePush = share of the push enemies feel. Rot boils (Cistern, Overflow) use the R38 marker via warn().
    haz: {
      sluice: { slow: 0.78, current: 3.2, foePush: 0.8, col: 0x7fb0a0, glow: 0x0a2018, flow: [1, 0] },
      cistern: { slow: 0.62, current: 0, foePush: 0, boilEvery: 3.4, col: 0x8aa060, glow: 0x142008, flow: [0.2, 0.15] },
      overflow: { slow: 0.75, current: 3.8, foePush: 0.8, boilEvery: 5, col: 0x7fb0a0, glow: 0x0a2018, flow: [0, -1] },
      boilR: 2.4, boilWind: 0.9, boilDmg: 9, boilFirst: 2.5,
    },
    straggle: 15, // seconds without a hit before a last-wave straggler is put back near the rat
    waveCarry: 1, // the next wave spawns when this many enemies (or fewer) are left…
    waveGap: 0.6, // …and at least this long after the last wave landed
    ramp: { hp: 0.14, dmg: 0.07 }, // per room: enemy HP ×(1 + hp·room), damage ×(1 + dmg·room)
    elite: { hp: 2.2, dmg: 1.1, sc: 1.3, shield: 0.6, swiftSpd: 1.45, splitHp: 0.35, splitSc: 0.72 },
    rarity: { common: 60, rare: 30, epic: 10 }, // pick weights
    rarityElite: { common: 0, rare: 55, epic: 45 }, // after an Elite Lair: rare or better only (drawChoices drops commons from the bag)
    rerolls: 1, // per pick screen
    doors: {
      weights: { mutation: 4, heal: 1.4, frenzy: 1.4, cheese: 1.2, elite: 1.8 },
      heal: 0.5, healMax: 10, // Fresh Meat: heal 50% of max HP, +10 max HP
      cheese: 25, // Cheese Hoard: ×(1 + 0.25·room)
      eliteCheese: 20, // Elite Lair bonus on top of the rare pick
      frenzyDur: 1.5, frenzyDmg: 0.1, // Frenzy Gland, per level
    },
    combo: {
      window: 3, // seconds a kill keeps the chain alive
      hitKeep: 1.2, // a landed hit tops the window up to at least this
      step: 5, per: 0.05, cap: 0.5, // +5% damage per 5 chain, up to +50%
      tiers: [10, 25, 50], // Savage, Rabid, Plague
    },
    cheese: { kill: 1, room: 8, elite: 10, boss: 60, comboPer: 0.5 }, // comboPer: × best combo, paid at run end
    juice: { eliteStop: 0.16, eliteShake: 0.9, bossPhaseStop: 0.3, phaseShake: 1.0 }, // render-only freezes; shake × settings.shake
    boss: { hpMul: 1.0 }, // run-mode boss HP × (campaign boss HP)
    meta: {
      perks: { hungry: 120, thickHide: 180, twinDodge: 300, mutantBlood: 400 }, // cheese costs
      thickHp: 25,
      hungry: 50,
    },
    // Music v4 adaptive layers (audio/runMusic.js). Off until Taylor's yes on v4; ?music=v4 turns it on.
    music: { v4: false, vol: 0.9, highGain: 1, frenzyGain: 0.9, fadeIn: 0.12, fadeOut: 0.6, stingGain: 0.9 },
    corpse: '#EADBC0', // edible corpse pulse outline
    blockedClips: [], // clip names the loader skips even when the atlas is present (CLIP_FALLBACK plays)
    perfectSlowMo: 0.3, // cap on perfect-dodge sim slow-mo; at most once per dodge cooldown
  },
};

/** Flat list of [path, value] for the debug panel. */
export function tuneEntries(o = TUNE, pre = '') {
  const out = [];
  for (const k in o) {
    const v = o[k], p = pre ? `${pre}.${k}` : k;
    if (v && typeof v === 'object') out.push(...tuneEntries(v, p));
    else out.push([p, v]);
  }
  return out;
}
/** Systems that cache derived numbers (class stats) re-read them when a value changes. */
export const tuneHooks = [];
export function setTune(path, v) {
  const ks = path.split('.'), last = ks.pop();
  let o = TUNE;
  for (const k of ks) o = o[k];
  o[last] = typeof o[last] === 'number' ? +v : typeof o[last] === 'boolean' ? !!v : v;
  for (const h of tuneHooks) h(path);
}
