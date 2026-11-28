# Three more stress-relief phone game ideas

Date: 2026-11-28. These ideas use the research in `01`–`04` and follow the same five design rules as `00` (one gesture, no fail state or timer, a soft response to every touch, endless, portrait PWA). Each one comes from a family in the research that Tidepool doesn't use yet. Screen mockups are in `mockups/`.

## D — "Knotlight" (untangle puzzle)
- **Research root:** rope and tangle untangle games (01 §6), and Flow Free's single-gesture clarity (02).
- **Loop:** A night sky full of glowing star-nodes joined by threads of light. Drag stars until no threads cross. A thread glows coral while it crosses another and turns calm teal once it's free. When the whole knot is untangled, it settles into a named constellation, a pentatonic chord plays, and the constellation goes into your sky map.
- **Why calm:** Every move can be undone, there's no move limit, and the hint gently pulses one star that's worth moving.
- **Endless:** Graphs are generated from a seed and slowly grow from 6 nodes to about 20. Your sky map fills up over time.
- **Feasibility:** Very easy to build. It's 2D canvas plus a check for crossing line segments.

## E — "Dye & Weave" (colour-gradient arranging)
- **Research root:** I Love Hue and KAMI 2 (02), and the "satisfying order" pull of sort games (01).
- **Loop:** A loom holds a grid of woven fabric squares in a scrambled colour gradient. The corner squares are pinned in place. Drag one square onto another to swap them. Once the gradient flows smoothly, the cloth is cut off the loom and stitched into your growing quilt.
- **Why calm:** You can't lose. Squares that are already in the right place get a soft stitched border, so you always see your progress. The hint shows one correct swap.
- **Endless:** Palettes and grid sizes are generated (4×5 up to 8×10). The quilt becomes a gallery you can scroll through.
- **Feasibility:** Very easy to build. Colours are interpolated in OKLab so the gradients look even.

## F — "Mossjar" (cozy terrarium idle)
- **Research root:** cozy idle and collection games such as Neko Atsume, Viridi and the bonsai games (03), plus the warm "welcome back" moment from Lantern Garden.
- **Loop:** You look after a small glass terrarium. Drag moss, pebbles, ferns, mushrooms and crystals from a tray into the jar. Tap to mist it. Little visitors (snails, frogs, beetles, a moth) arrive depending on what you've placed, and each one goes into a field journal.
- **Why calm:** Nothing dies and nothing needs urgent attention. Things grow while you're away, and a "while you were away" card shows what changed.
- **Endless:** Visitors are combinations of habitat traits, and there are seasons and unlockable jar shapes. The journal gives you a reason to come back without pressure.
- **Feasibility:** 2D canvas with layered sprites made from procedural shapes. Time away is worked out from timestamps stored in localStorage. The risk is that the art needs to look charming.

## Quick comparison
| | Knotlight | Dye & Weave | Mossjar |
|---|---|---|---|
| Family | Untangle puzzle | Colour arranging | Cozy idle |
| Session length | 1–3 min a knot | 2–5 min a cloth | 30 s check-ins |
| Build effort | Low | Low | Medium |
| Reason to come back | Sky map | Quilt | Journal and visitors |
