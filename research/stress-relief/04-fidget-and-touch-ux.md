# Fidget / ASMR Games and Touch UX for a Mobile-Browser Stress-Relief Game

Written from general knowledge, no web sources checked. Items marked (uncertain) need verification. No statistics are cited.

## Part A: Fidget / ASMR / Sensory Mobile Games

**1. Antistress / relaxation-toy collections**
- Loop: tap or swipe a row of toys (poppers, spinners, squishies, sliders) that each react with a small animation and sound.
- Gesture: tap, drag, hold.
- Why it soothes: instant, predictable feedback with no goal. Each toy is a self-contained "pet" to play with.
- Friction: heavy ad interstitials between toys, "unlock more toys" paywalls, and very similar toys after a few minutes.

**2. Pop-it and bubble-wrap simulators**
- Loop: tap a grid of bubbles; each pop gives a click sound and a visual change. Some reset into a fresh sheet.
- Gesture: single tap, or drag across to pop many at once.
- Why it soothes: rhythmic, repeatable, a clear "done" state per sheet, and a tactile sound match.
- Friction: repetition and boredom. Many clones are nearly identical. Ads often appear on sheet completion, which breaks the rhythm.

**3. Slime simulators**
- Loop: mix, stretch, or squish a virtual blob; add colours or toppings; some versions reward collecting ingredients.
- Gesture: drag, pinch-like squish, tap to add.
- Why it soothes: sensory play with visible physics (stretch, wobble) and free-form choice.
- Friction: ingredient gating through timers or paid currency, and frequent video ads for "free" items. Physics can be heavy on older phones (uncertain on exact device impact).

**4. Soap-cutting / "satisfying" slicing games**
- Loop: slice a shape (soap bar, cake, kinetic-sand block) with a single swipe; the cut is revealed with a satisfying sound and particle effect.
- Gesture: one straight or curved swipe.
- Why it soothes: the outcome is satisfying and the input is very simple. Each cut is a complete micro-reward.
- Friction: "level" structures with score targets, timers, and ads between cuts. Some versions push difficulty with shape variety, which can create pressure.

**5. Paint-by-number / colouring apps (e.g. Happy Color)**
- Loop: tap a numbered region, the matching colour fills it; complete the picture; move to the next.
- Gesture: tap, with optional pinch-zoom on the canvas.
- Why it soothes: colouring is a known calm activity with a clear, finishable goal and no fail state. Mindful focus with no time pressure.
- Friction: colour palettes locked behind paid packs or hint currency. Interstitial ads after each finished picture. Pinch-zoom can fight accidental taps (uncertain on how each app handles this).

**6. Jigsaw puzzle apps**
- Loop: drag pieces toward a board; pieces snap when close enough; finish the picture.
- Gesture: drag and drop, optional rotate.
- Why it soothes: pattern matching, calm imagery, and a fixed ending. Snap-to-grid removes frustration.
- Friction: "daily challenge" or timers that add pressure, paid piece-count tiers, and ads when a puzzle is completed.

**7. Sand / ripple / zen-garden toys**
- Loop: drag a finger across a surface to draw patterns that fade or get smoothed out automatically.
- Gesture: continuous drag.
- Why it soothes: nothing is ever "wrong"; drawings disappear, so there is no score or accumulation.
- Friction: usually lighter. Common issue is a paywall for extra tools or colours.

**Design takeaways for an original game**
- Keep one gesture, one reaction, and no fail state.
- Avoid timers, score targets, and "lives".
- Let progress be optional and visual, not a gate.
- Ads, if any, belong only between sessions, never mid-action. Better: no ads.

## Part B: Touch UX Checklist for a Mobile-Browser Game

- **One-thumb play.** Keep all controls in the lower-middle third of the screen. Avoid two-hand gestures.
- **Portrait first.** Design for roughly 390x844 CSS px and scale up. Handle landscape with a gentle "rotate" hint or a layout that still works.
- **Tap target sizes.** At least 44x44 CSS px (Apple HIG); Material suggests 48dp. WCAG 2.2 AA requires 24x24 minimum (uncertain on exact current wording). Add padding to small icons.
- **Meta viewport.** Use `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`. Do not set `user-scalable=no`; it harms accessibility and is ignored by some browsers (uncertain on current iOS behaviour).
- **Stop browser gestures on the play area.** Use CSS `touch-action: none` on the canvas or interactive area so pinch-zoom and drag-scroll don't interfere. Use `touch-action: manipulation` on buttons to remove the double-tap-zoom delay.
- **Stop pull-to-refresh.** Set `overscroll-behavior: none` on `html` and `body`. Also avoid accidental page scroll with `position: fixed` on the play container.
- **Use Pointer Events.** `pointerdown` / `pointermove` / `pointerup` cover mouse, touch, and pen with one code path. Call `setPointerCapture` for drags.
- **iOS Safari audio unlock.** Web Audio is suspended until a user gesture. Create or `resume()` the `AudioContext` inside the first `pointerdown` or `touchend` handler. Play a silent buffer to be safe. Mute toggle should be visible.
- **Haptics.** `navigator.vibrate` works on Android Chrome and most Android browsers. It is not supported on iOS Safari (uncertain on future iOS versions). Feature-detect with `'vibrate' in navigator` and make haptics optional, never required.
- **Safe-area insets.** With `viewport-fit=cover`, pad UI with `env(safe-area-inset-top)`, `env(safe-area-inset-bottom)`, and the left/right equivalents. Keep tappable items away from the notch and home indicator.
- **Add to Home Screen / PWA.** Ship a `manifest.webmanifest` with `"display": "fullscreen"` or `"standalone"`, icons at 192 and 512 px, and a `theme_color`. On iOS, rely on `apple-touch-icon` and `apple-mobile-web-app-capable` (uncertain on how much iOS still honours the manifest for display mode). A service worker is needed for Android install prompts and offline use.
- **Battery and performance.** Drive animation with `requestAnimationFrame`. Pause the loop on `visibilitychange`. Cap resolution with `Math.min(window.devicePixelRatio, 2)` to avoid huge canvases on high-DPI phones. Prefer CSS transforms and opacity for animation. Keep particle counts bounded.
- **Save with localStorage.** Wrap reads and writes in try/catch (private mode and some embedded webviews throw). Save small JSON only, and save on state change, not every frame. Note: iOS Safari may clear script-writable storage for sites not visited for a long time, and a home-screen web app has separate storage from the Safari tab (both uncertain on exact rules; test on a real device).
- **Calm visuals and sound.** Keep motion slow and predictable. Respect `prefers-reduced-motion` by lowering particle and shake effects.
- **No pressure, no fail.** No timers that end the session, no red warnings, no count-down. Let the player stop at any moment without losing anything.

## Sources
None. All content is from general knowledge; verify the flagged items before relying on them.
