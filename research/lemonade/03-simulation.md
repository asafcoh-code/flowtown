# Lemon Lane v1: simulation results (2026-12-05)

Run them yourself from `Games/LemonLane`: `node sim/run.mjs 200 30` (balance) and `node sim/fuzz.mjs` (robustness).

## Balance: 200 seasons of 30 days per bot
| Bot | Behaviour | Median net worth | Medals |
|---|---|---|---|
| **smart** | tunes the recipe to location and weather, adapts price from feedback, invests and expands | about $8,000 | Gold 27%, Silver 65%, Bronze 8% |
| **casual** | fixed 5/4 recipe, ice by temperature, slow price nudges, few upgrades | about $2,400 | Bronze 100% |
| **naive** | never changes a weak recipe or the $1.50 price | about $530 | none (stays solvent) |

Unlock pacing for the smart bot (median day): Park 9 → Beach 16 → Downtown 23 → Summer Fest 26 (Fest reached in 97% of runs). The casual bot reaches Downtown on about day 26 and never reaches Fest.
Cups per day grow from about 40 in week 1 to about 190 in week 4. Skill clearly matters: 3× the net worth between smart and casual.

Tuning changes made after the first run: customer budgets ×1.45, location price premiums widened (0.9 → 1.7), traffic +10–20%, service 4.2 → 3.6 min per cup, unlock costs rescaled, reputation gain +33%. The first run was far too slow: the smart bot ended with about $1k, with no Downtown and no Fest.

## Robustness: random "monkey" fuzz
300 seeds × 45 days (13,500 days, about 48k random actions, including absurd prices, unowned flavours, locked moves and all-in spending). The fuzz checked:
- cash, stock, reputation and buzz ranges
- sales accounting
- event ordering
- that the save round-trips through JSON and can keep playing
- that a player can never get stuck

The first run found **negative cash from rent, wage and ads** (2,337 cases). It is fixed: the engine now drops the helper and falls back to the free Suburbs spot when the player can't pay, and ads are capped to what is left. The UI also blocks opening and explains why. The final run had **0 failures**. A safety-net gift ("Grandma") makes sure a broke player with no stock can always restock.

## Session length
One day lasts 60 s at 1× (15 s at 4×), plus about 30–60 s of planning and results. 30 days come to roughly **45–70 minutes**, followed by endless mode.
