# Run-mode cancel frames (Bite, Mutate, Escape)

All values live in `TUNE.runMode` and are the same for every class in this slice. `window.__scurry.cancelWindows()` reports the live copy. Rat 7 can also read dodge invincibility (`invState()`), input-to-action latency (`inputLatency()`), and the gnaw / Frenzy event log (`events()`).

Times are in seconds of sim time.

## Dodge

| Window | Time | Notes |
|---|---|---|
| Startup | 0.00–0.04 | Not invincible. Cannot be cancelled into an attack. |
| Invincibility | 0.04–0.24 | Hits in this window do no damage. An attack pressed now is buffered, not fired. |
| Recovery | 0.24–0.32 | Cancellable into an attack. The remaining 0.08 s of the 0.32 s dodge. |
| Cooldown | 0.35 after start | Starts when the dodge starts. A cancel never skips this cooldown. |
| Distance | 3.0 world units | Same for every hero. Collision still stops the body, so a dodge never goes through walls. |

A dodge may cancel an attack or a gnaw on any frame. An attack may not cancel a dodge before invincibility ends.

## Attack

- Inputs are buffered for 0.12 s (100–150 ms).
- A dodge or attack pressed during recovery fires on the first allowed frame and is never dropped.
- Firing an attack starts the primary cooldown (`PRIM[class].cd` × class multipliers) as usual. A cancel never doubles that attack's damage and never skips the cooldown.

## Gnaw & Gorge

| Phase | Time | Notes |
|---|---|---|
| Lunge | 0.00–0.12 | Cancellable. No heal, no Frenzy if cancelled here. |
| Chomp | 0.12–0.20 | Contact frame. Heal and Frenzy tick once, on entry. |
| Recover | 0.20–0.35 | End of the 0.35 s bite. |
| Loop | — | While the button is held, the next bite starts after recover, up to 3 bites per corpse. |

Cancels: dodge, an attack input, taking a hit (short 0.18 s flinch), or releasing the button. An interrupted bite whose chomp has not landed gives no heal and no Frenzy.

## Movement feel

- Full speed within 0.1 s from a stop; a stop within 0.08 s with no slide.
- Diagonal input is normalized, so it is never faster than a straight line.


## Sprite clips

When a walk_v3 / action_v1 atlas is present under `public/sprites` (for example
`action_v1/sewer_rat/gnaw/s/atlas_tank_gnaw_s.json` and the matching dodge file),
run mode plays `gnawIn`, `gnawLoop`, `gorgeOut` and `dodge` for the Sewer Rat,
using each frame's `ms` and `mouth` point. If those clip names are missing, the
existing idle / roll / attack placeholder is used. Unapproved draft clips are
not shipped with the game.
