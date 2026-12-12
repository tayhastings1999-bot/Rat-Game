# Run-mode balance, milestone 2 (Dec 11 2026)

Tool: `npm run build && npm run autoplay -- <runs> <profile> [out.json]` (`scripts/run-autoplay.mjs`). A fresh page per run. The existing QA bot (`src/qa/bot.js`, *expert* profile) fights and dodges. It gnaws fresh corpses below 70% HP and takes random mutation picks and random doors. Classes rotate tank / slinger / sneak / warlock. Sim time is fast-forwarded: about 3 s of wall time per run.

## Before → after

| Metric | Before (24 runs) | After (48 runs) |
|---|---|---|
| Expert clear rate | 4% (1/24) | **31%** (15/48) |
| Reached the boss | 8% | 69% |
| Boss wins once reached | 50% (1/2) | 45% |
| Mean room reached (0–6) | 3.0 | 5.0 |
| Bot win time (Act 1 + boss) | n/a | 262–485 s (median ~350 s) |
| Room times, bot, s (R1–R6, boss) | 48 / 24 / 56 / 22 / 76* / 57 / 25 | 24 / 31 / 52 / 41 / 59 / 77 / 66 |
| Mean best combo | 22 | 24 |
| Cheese per run (mean) | 140 | ~250 (wins ~350) |

\* Before, many "room times" were really stalemates (see the bugs below).

**Time target:** the bot has frame-perfect aim and no hesitation, so it clears about 2× faster than a first-time human. Its median win of ~6 min puts a human at roughly **10–12 min** for Act 1 + boss. That needs checking in Taylor's playtest.

**Average profile:** similar to expert before the fixes (0/12). The bot's skill profiles differ less than real players do.

## Bugs the bot found (fixed)
1. **Hidden campaign lurkers spawned in run mode** (`tickRoles`). Invisible enemies blocked room clears forever. About half of all "deaths" were really stalemates.
2. **Enemies spawned on pillar tops** (spawn pads on METAL tiles). They're now floor-only.
3. **The Cistern water ring** trapped and killed the bot (12 of 24 runs ended there). Room 5 uses the pillar arena until the hazard pass rebuilds it.
4. **No stalemate escape.** Two new safeguards:
   - **Stragglers:** a last-wave enemy that goes `straggle` (15 s) without being hit gets put back near the rat.
   - **Overtime:** after `overtime` (120 s) in one room, "sewer gas" poisons the horde.

## Tuning changes (`TUNE.runMode`)
| Knob | Before | After |
|---|---|---|
| enemyDmg (new) | 1 | 0.65 |
| enemyHp (new) | 1 | 1.5 |
| clearHeal (new) | 0 | 0.25 of max HP per room clear |
| elite hp / dmg | 2.6 / 1.3 | 2.2 / 1.1 |
| boss.hpMul | 0.7 (2520 HP) | 1.0 (3600 HP) |
| Cistern Ring waves | 2 spitter + 2 lidbearer opener | 1 spitter, 1 lidbearer, 3 mawling; 1 spitter in wave 3 |
| Overflow | 2 elites, 2 priests | 1 elite brute, 1 priest |
| mut.acidT (Acid Bolt) | 2 s | 1.6 s (65% win rate when taken, the top pick) |
| mut.rotCloudDmg (Rotten Feast) | 6 | 10 (29% win rate when taken, the bottom pick) |
| Perk costs | 40 / 60 / 120 / 150 | 120 / 180 / 300 / 400 |
| Mutation unlock costs | 40 / 50 / 60 / 90 | 120 / 150 / 180 / 250 |
| Combo cap | +50% at 50 | unchanged: mean best combo is 24 (+20%), so the cap is rarely hit |

The old costs let a player buy the whole shop in about 2 runs; the new costs take about 8–10.

## Dominance check (pre-nerf batch, 40 runs, win rate when taken)
- **Mutations:** acidBolt 65%, bloatBurst 62%, bloodthirst 52%, iceSkid 48%, shatter 45%, redRush 40%, coldSnap 36%, rottenFeast 29%.
- **Doors:** heal 43%, mutation 39%, frenzy 45%, elite 40%, cheese 45%. No door dominates.
- **Classes:** tank 70%, slinger 50%, warlock 30%, sneak 10%. Sneak is weak in run mode. That's a class balance issue for milestone 3.

## Class balance (milestone 3, Dec 12 2026)
Run mode now gives each class a small kit, in `TUNE.runMode.kit` (read in `stats.js derive()` only when `run.mode === 'run'`). Campaign stats are unchanged, and enemies weren't nerfed globally.

| Class | Kit (HP × / damage × / damage taken × / + melee leech) | Clear before | Clear after |
|---|---|---|---|
| Tank | 0.9 / 1 / 1.08 / 0 | 70% | 50% (6/12) |
| Slinger | 1.2 / 1.1 / 1 / 0 | 50% | 38% (9/24) |
| Warlock | 1.08 / 1 / 1 / 0 | 30% | 50% (12/24) |
| Sneak | 1.45 / 1.2 / 0.85 / 0.3 | 10% | 33% (8/24) |

Expert bot, 12 runs per class per batch (`CLS=<class> PORT=<port> npm run autoplay -- 12 expert`; batches run in parallel). The "before" column predates the straggler-clock fix. Overall: **42% (35/84)**, with every class between 30% and 55%. With 12–24 runs per class the margin is about ±12 points, so a 10-point gap between classes is still noise.

Tank went 25% → 54% → 50% across kits 0.85/1.1 → 0.95/1.05 → 0.9/1.08. Its clear rate is very sensitive to HP. Sneak needed the most help: its melee range forces it to trade hits, so it gets bulk, damage and leech rather than more speed.


### Re-check on the full build (hazards + evolutions), Dec 12
Sneak dipped to 17% once the hazards and evolutions were in, so its kit went 1.45/1.2/0.85/0.3 → **1.6 / 1.3 / 0.85 / 0.35**. I also tried 1.55/1.25 (21%, 5/24) and 1.7/1.35/0.8/0.4 (75%, 18/24): sneak's clear rate swings a lot with small HP changes.

| Class (final kit) | Clear on the full build |
|---|---|
| Tank 0.9 / 1 / 1.08 | 39% (14/36) |
| Slinger 1.2 / 1.1 / 1 | 44% (16/36) |
| Warlock 1.08 / 1 / 1 | 50% (12/24) |
| Sneak 1.6 / 1.3 / 0.85 / +0.35 leech | 44% (16/36) |
| **Overall** | **44% (58/132)** |

Batch-to-batch spread at 12 runs is large: tank scored 25%, 33% and 58% with the same kit. No run stalled or hit the time cap in the hazard rooms; most losses are at the boss.

