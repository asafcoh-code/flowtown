# Sort and Satisfying Puzzles: Design Research

Written from memory, not checked against current store listings. Items marked (uncertain) may be wrong or out of date.

## Games

### 1. Water Sort Puzzle
- **Core loop:** Pour liquid between tubes until every tube holds a single color, using empty tubes as buffers.
- **Touch:** Tap source tube, then tap target tube.
- **Relaxing:** Soft colors, smooth pour animation, a clear visual goal, no timer in standard levels.
- **Stress:** Few empty tubes make later levels tight. Undo, hint, and extra-tube items are often gated behind ads or coins (uncertain on exact mix).
- **Session:** About 1–3 minutes per level.

### 2. Ball Sort Puzzle
- **Core loop:** Move balls between tubes so each tube holds one color.
- **Touch:** Tap a tube to lift the top ball, tap a destination.
- **Relaxing:** Simple shapes and colors, instant undo feel, very low learning cost.
- **Stress:** Clones often add energy or hearts (uncertain), with ads to refill. Many levels sit behind a paywall-style pacing curve.
- **Session:** About 1–3 minutes per level.

### 3. Screw Jam / Screw Sort-style games
- **Core loop:** Remove screws from a board by matching them to nuts or a sorted tray.
- **Touch:** Tap a screw or drag it out of the board.
- **Relaxing:** Mechanical sound, pleasing "unscrew" motion, puzzle reads at a glance.
- **Stress:** A limited tray or slot count can fill and end the level. Blocked screws cause dead-ends. Ads and extra slots are common (uncertain on exact tuning).
- **Session:** About 1–4 minutes per level.

### 4. Block Jam 3D
- **Core loop:** Slide blocks out of a 3D board so the target block has a clear path.
- **Touch:** Drag or tap to slide a block along its axis.
- **Relaxing:** Spatial clarity, satisfying "unlock" moment, most moves are reversible.
- **Stress:** Move counters on some levels, dead-end states, and ads for extra moves or undo (uncertain on frequency).
- **Session:** About 2–5 minutes per level.

### 5. Wood Nuts and Bolts
- **Core loop:** Unscrew bolts from boards and sort them into matching nuts.
- **Touch:** Tap to select a bolt, tap to place it.
- **Relaxing:** Wood textures and warm palette, calm pace, few failure paths.
- **Stress:** Hint and extra-slot items are ad-gated. Some levels get tighter sorting constraints (uncertain).
- **Session:** About 1–3 minutes per level.

### 6. Rope / Tangle untangle games
- **Core loop:** Drag nodes until no lines cross.
- **Touch:** Drag a node to a new position.
- **Relaxing:** Ideal for "no fail" play. The solved image gives instant reward. Movement is free and reversible.
- **Stress:** Usually low. Hints and ads are the main pressure, and some versions add timers (uncertain).
- **Session:** About 1–3 minutes per level.

### 7. Color sand / sand-sorting games (title uncertain)
- **Core loop:** Pour colored sand or particles into matching bins, using a limited channel or stack.
- **Touch:** Tap or hold to release a color.
- **Relaxing:** Flowing motion and sound, sorting happens by itself after the first pour.
- **Stress:** Sand that spills into the wrong bin can be hard to fix. Some versions use limited lives (uncertain).
- **Session:** About 2–4 minutes per level.

### 8. Marble Sort-style games (uncertain)
- **Core loop:** Move marbles from mixed tubes or tracks into sorted lanes.
- **Touch:** Tap or drag marbles between lanes.
- **Relaxing:** Glossy visuals and rolling sounds.
- **Stress:** Crowded lanes and move limits in some versions (uncertain).
- **Session:** About 1–3 minutes per level.

## Takeaways

- **Copy:** One-verb gestures (tap-tap, drag). Players should understand the goal in under 5 seconds.
- **Copy:** Instant, reversible undo. Mistakes should cost nothing but a tap.
- **Copy:** Satisfying completion moments (a tube "locks", a sound plays, a brief pulse). These carry the emotional reward.
- **Copy:** Endless levels generated from a seed, with gentle difficulty ramps. Players stop when they choose.
- **Avoid:** Fail states that end a level. Fill-up trays and dead-end boards should instead offer a reset or an undo.
- **Avoid:** Timers, energy or hearts, and forced ads between levels. These create the pressure the game is meant to remove.
- **Avoid:** Paywalled hints. Give a free, unlimited "show me one move" option.
- **Avoid:** Bright, flashing reward feedback that spikes arousal. Keep sounds soft and visuals calm.

## Browser feasibility (HTML5 canvas)

1. **2D sorting is fully feasible.** Tubes, bins, and screws can be drawn with canvas 2D or simple SVG. Pointer Events handle tap and drag on phones with one code path.
2. **Keep 3D out of scope.** Block Jam 3D-style depth can be faked with isometric sprites or a top-down view. Native 3D engines are not needed for this genre.
3. **Watch mobile performance and audio.** Keep animations under about 300 ms, pre-decode sounds, and wait for a user tap before audio starts because browsers block autoplay. Save progress with localStorage so refreshes don't reset play.
