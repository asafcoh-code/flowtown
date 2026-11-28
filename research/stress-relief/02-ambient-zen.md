# Ambient / Zen / Creative Toy Games: Design Analysis

Research for an original stress-relief browser game for phones. Written from general knowledge; details marked (uncertain) should be checked against the games before relying on them.

## Game Analysis

### I Love Hue (puzzle, sorting)
- **Loop:** Swap tiles until a colour gradient is in order.
- **Gesture:** Tap one tile, then tap another to swap.
- **Relaxing:** Soft, muted palettes; clean grid; gentle ambient audio.
- **Pressure:** None. No timer, no move counter as a fail state.
- **Structure:** Finite level sets (uncertain on exact count).

### Flow Free (puzzle, connection)
- **Loop:** Connect each pair of matching coloured dots with a pipe so every cell is filled.
- **Gesture:** Drag from a dot to draw a path; drag back to retract.
- **Relaxing:** Bright but simple colours; satisfying "fill" completion.
- **Pressure:** Minimal. Some modes or packs may add move limits (uncertain).
- **Structure:** Finite packs of levels.

### Alto's Odyssey, Zen Mode (endless runner)
- **Loop:** Ride a board across a sand landscape, jump and flip to chain tricks.
- **Gesture:** Tap to jump, hold, release; swipe for flips.
- **Relaxing:** Gradient skies with slow day/night shifts; soft wind and music layers; calm camera.
- **Pressure:** The main game has failure and challenges. Zen Mode removes death and scoring.
- **Structure:** Main game is finite; Zen Mode is endless.

### Hidden Folks (interactive scenes)
- **Loop:** Find hidden objects and characters in busy illustrated scenes.
- **Gesture:** Tap to reveal and interact; each interaction triggers a sound.
- **Relaxing:** Hand-drawn look; every tap gives a playful sound response.
- **Pressure:** None. No fail state; you cannot lose.
- **Structure:** Finite scenes.

### KAMI 2 (colour-flood puzzle)
- **Loop:** Change the colour of a flood region by choosing a colour, until the whole board is one colour.
- **Gesture:** Tap a colour swatch.
- **Relaxing:** Strong, clean colour; simple one-tap decisions.
- **Pressure:** Move limit per level is the main pressure element.
- **Structure:** Finite levels.

### Monument Valley (aesthetic reference only)
- **Loop:** Rotate architecture and move a character through impossible geometry.
- **Gesture:** Drag to rotate sections; tap to move.
- **Relaxing:** Minimal palette, soft gradients, slow pacing, a calm soundtrack.
- **Pressure:** None; no fail state.
- **Structure:** Finite chapters.

### Sandspiel / falling-sand toys (creative sandbox)
- **Loop:** Draw materials (sand, water, fire, etc.) and watch them fall, flow and react.
- **Gesture:** Drag to paint; long press or tap to switch materials.
- **Relaxing:** Mesmerising motion; no goal; the player decides what happens.
- **Pressure:** None.
- **Structure:** Endless. Browser-based versions exist.

### Prune (tree-growing) (uncertain)
- **Loop:** Shape a growing tree by cutting branches.
- **Gesture:** Tap or drag across branches to cut.
- **Relaxing:** Calm pacing; quiet ambient audio.
- **Pressure:** Not known to me in detail.
- **Structure:** Likely open-ended (uncertain).

## Takeaways

- **Sound:** Give every tap an immediate, short, pitched sound (a soft "tick" or chime). Use a pentatonic or otherwise consonant scale so any combination sounds pleasant. Layer ambient loops that can fade in and out with progress.
- **Colour:** Use a limited palette of 4-6 muted hues on a dark or warm neutral background. Keep gradients slow-moving and avoid high-contrast red-on-green pairs.
- **Feedback:** Each action should produce a visible response within one frame: a ripple, a glow, a colour settle. Completion should feel like a gentle exhale, not a fanfare.
- **Haptics:** Use short, light vibrations only for meaningful events (a placement or a completion), not for every movement.
- **No-fail structure:** Remove timers and loss states. If you need pressure-free progress, use "undo" freely and let the player reset or change the scene at any time.
- **Endless with optional goals:** A sandbox or endless mode with no score (like Zen Mode or falling sand) lets the player decide when to stop.
- **Pacing:** Make the first interaction happen in under 3 seconds with no reading required. Keep instructions to one line or none.
- **Mute and pause:** Always offer a visible sound toggle and auto-pause when the tab is hidden.

## Browser vs. Native Feasibility

1. **Canvas and rendering:** HTML5 Canvas 2D handles grid and particle games well (falling sand at a modest grid size is feasible). WebGL is an option for heavier effects. Reserve native engines for very large particle counts or complex 3D.
2. **Audio:** Web Audio API works for tap sounds and ambient layers, but mobile browsers (especially iOS Safari) require audio to be unlocked by a user gesture. Schedule sounds with the audio clock, not timers, to avoid drift. Latency is adequate for tap feedback but not for music-critical timing.
3. **Haptics and storage:** The Vibration API is not supported on iOS Safari, so haptics will be limited there (uncertain on current versions). Use localStorage for progress and settings. A home-screen-installable web app (PWA) gives a near-native feel without an app store.

## Sources
From general knowledge; no web research performed. Verify specifics (level counts, feature sets, platform support) against the current game versions and MDN before relying on them.
