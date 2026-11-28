# Stress-relief phone game: research summary and 3 proposals

Date: 2026-11-28. Supporting notes: `01-sort-puzzles.md`, `02-ambient-zen.md`, `03-cozy-idle.md`, `04-fidget-and-touch-ux.md` (drafted by workers from general knowledge; items marked "(uncertain)" are unverified).

## What the market shows
- **Sort puzzles are the fastest-growing kind of puzzle game (2025–26).** Marble Sort!, Sand Loop, Screw Jam and Block Jam 3D are all built on "satisfying" one-gesture sorting. Puzzle games take more than 44% of casual-game spending (AppMagic H1 2026).
- **Relaxing-game roundups keep naming the same three families:** ambient toys (I Love Hue, Alto's Zen Mode, Flow Free), cozy growth games (My Oasis, Neko Atsume, Viridi) and fidget/ASMR toys (antistress collections, slime, pop-it).
- **Where players get stressed in this genre:** timers, lives or energy, fail screens, forced ads and paywalled hints. Almost every top title has at least one of these. A game with none of them is still a gap in the market.

## Design rules all three proposals follow
1. One gesture (tap or drag), understood in under 5 seconds with no text.
2. No fail state, timer or score pressure. Free undo, and a "nudge" hint is always available.
3. Every touch gets an instant soft response: a sound on a pentatonic (always-pleasant) scale, a ripple or glow, and light haptics on Android.
4. Endless: content is generated procedurally from a seed, and the player stops whenever they like. Progress is saved in localStorage.
5. Portrait, one thumb, a calm 4–6 colour palette, a mute toggle, and it pauses when the tab is hidden. Installable as a PWA (home-screen app).

## Option A — "Tidepool" (gentle sort puzzle)
- **Loop:** Drag glowing pebbles and sea creatures between rock pools until each pool holds one colour. A finished pool "settles": the water clears, a soft chord plays and a little creature moves in.
- **Why calm:** You can't get stuck. If you run out of moves, the tide rises gently and adds an extra pool. Undo is free.
- **Endless:** Seeded boards with a slow difficulty curve. The creatures that move in fill a collection album, which gives you a reason to keep going without pressure.
- **Feasibility:** Simple 2D canvas. Lowest risk, with the clearest "easy to understand" hook. It's in the hottest market category but without the stress mechanics.

## Option B — "Lantern Garden" (ambient music and growth)
- **Loop:** Tap the dark meadow to plant light-seeds. Each one grows into a glowing plant that hums its own note, so the garden turns into a slowly evolving soundscape that you compose without trying. Drag to water, prune, or move plants.
- **Why calm:** There's no goal you can fail. It keeps growing while you're away, and coming back shows you a warm "your garden grew" view.
- **Endless:** New seed types unlock as the garden grows (shapes, colours, instruments), along with day/night and seasons.
- **Feasibility:** 2D canvas plus Web Audio synthesis, so no audio files are needed. Medium risk: the sound design must be good or it gets annoying.

## Option C — "Sand & Stone" (sensory sandbox)
- **Loop:** Rake patterns into a zen sand garden with your finger, place stones, and tilt or tap to let coloured sand trickle and pile up. Simple falling-sand physics with soft granular audio.
- **Why calm:** It's pure fidget. There's nothing to solve and the satisfying feel is constant. Optional gentle "prompts" (e.g. "make a spiral around three stones") for players who want a goal.
- **Endless:** A sandbox by design. You can save snapshots to a gallery.
- **Feasibility:** Falling-sand simulation on canvas/WebGL. This is the most technically demanding of the three and needs careful performance work on low-end phones. It's also the hardest to keep people coming back without some progression.

## Recommendation
**Start with A (Tidepool).** It's the easiest to understand, builds on the strongest current trend, and is the quickest to make feel finished. Borrow B's pentatonic audio and "settle" moments for its feedback. B is a good second project, or a later mode. C is the riskiest for a first build.
