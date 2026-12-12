# Thrill plan: what stops "one more run" (milestone 1 audit, Dec 11 2026)

Audit of run mode (`?mode=run`) at `1acd8fc`: booted headless, read `src/game/runMode.js`, `combat.js`, `mobs.js`, `bosses.js`, the audio stack and Rat 3's `ACT1_ROOMS.md`. Ranked by how much each gap hurts the urge to queue another run.

| # | Gap | Why it hurts | Milestone 1 fix |
|---|-----|--------------|-----------------|
| 1 | **No build variety.** 6 placeholder mutations, mostly flags, no rarity, no synergy, no reroll. | Every run plays the same; picks are not decisions. | 12 mutations over Rot / Blood / Frost (Rat 3's list), 3 rarity tiers, strain synergies at 2 and 3 picks, 1 reroll per screen, each mutation changes a verb (primary, dodge, gnaw, Frenzy, special). |
| 2 | **No risk/reward or agency between rooms.** Fixed linear order, reward is always "pick a mutation". | Nothing to plan, nothing to gamble. | After each room choose 1 of 2 doors that preview the reward: mutation, heal, Frenzy gland, cheese, or an elite room for a better (rare-weighted) pick. |
| 3 | **A failed run is wasted.** No currency, no unlocks, a bare "You died". | Death feels like a reset, not a step. | Cheese earned per run (kills, rooms, elites, boss, combo), saved in localStorage; spend it between runs on 4 locked mutations and 4 starting perks. Run summary: time, kills, best combo, room reached, mutations, cheese. |
| 4 | **Flat pacing.** 4 short rooms, waves wait for the last roach, same HP everywhere, the gate brute is the only "elite". | No ramp, no peaks. | Full Act 1: 6 rooms + boss, HP/damage ramp per room, waves overlap (next wave lands when 1–2 enemies remain), enemy mix widens room by room (spitter, bloat, crow, lidbearer, rot priest), elites with a modifier (shielded, swift, splitting) on a PAL.bone ring. |
| 5 | **Weak moment-to-moment feedback.** Kills don't build anything; streak is invisible in run mode. | Good play isn't rewarded or heard. | Combo counter with a damage/cheese multiplier and named tiers, rising-pitch kill blips, combo break on hit, big elite/boss kill moments (hit-stop, shake, burst, banner, sting). Shake keeps the existing comfort slider (`settings.shake`). |
| 6 | **Boss is a long HP bar.** Phase changes exist but are campaign-flavoured (red rings) and there is no "moment". | The climax doesn't land. | Run-mode boss HP tuned, R38-only markers, a phase-change moment (freeze, banner, shockwave knockback, sting, adds). |
| 7 | **Music doesn't follow play.** Taylor: "the music sucks". | Intensity never builds. | Music v4 adaptive layers (calm / combat low+high / Frenzy / boss + stings) behind `TUNE.runMode.music`; off by default until Taylor's yes, on with `?music=v4`. |
| 8 | **Restart friction.** Fine already (<1 s), but nothing on screen tells you what to chase next. | | Summary shows next unlock and cheese needed. |

Also fixed: Rat 7's three follow-ups (campaign events off in run mode, pounce marker held through the landing frame, hero-model geometry leak on restart).

**Milestone 2 candidates:** real hit-reaction / death art per mob, authored room layouts and hazards (Sluice water lanes, Cistern islands), a second boss and Acts 2–3, mutation upgrades (pick the same one twice → evolved), a proper sound pass for hits, balance from real playtime telemetry.
