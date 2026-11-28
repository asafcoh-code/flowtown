# Cozy Idle / Growth / Collection Games: Design Research

Scope: written from general knowledge, no live checks. Items marked (uncertain) are from memory and may be wrong in details.

## Game Breakdown

### 1. My Oasis (uncertain on details)
- **Core loop:** Clear, build, and decorate a calm island or oasis; tasks and building unlock new areas.
- **Touch:** Tap to collect, drag to place or move objects.
- **Relaxing:** Slow visual transformation of a barren space into a lush one; soft music; no fail state.
- **Pressure:** Ads offered for bonuses; premium currency for speed-ups (uncertain on exact tiers).
- **Return reason:** Daily tasks and rewards; a space that visibly "waits" for you.

### 2. Viridi (uncertain on details)
- **Core loop:** Grow plants over real time, water them, and expand a greenhouse collection.
- **Touch:** Tap to water or harvest; drag to arrange.
- **Relaxing:** Plants grow at their own pace; every species feels distinct; calm pacing.
- **Pressure:** Timers on growth; currency gated behind purchases or ads (uncertain).
- **Return reason:** Plants are ready when you come back; collection completion.

### 3. Neko Atsume (high confidence)
- **Core loop:** Place food and toys in a yard; cats visit while the app is closed; you record them in an album.
- **Touch:** Tap to place items; tap cats to view them.
- **Relaxing:** Zero required action; the "surprise" of who visits; cute art and sound.
- **Pressure:** Very low. Ads and paid currency exist, but play never forces them.
- **Return reason:** Check what visited overnight; hunt for rare cats; collection goals.

### 4. Cats & Soup (uncertain on details)
- **Core loop:** Serve and feed cats in a small cozy setting, unlocking characters and decor.
- **Touch:** Tap and drag to serve; simple one-handed play.
- **Relaxing:** Gentle, story-light progression; cat-centric art.
- **Pressure:** Limited or none in the core loop (uncertain on monetization).
- **Return reason:** New cats and decor appear; a short daily session fits easily.

### 5. Merge Mansion and merge games in general (high confidence on genre)
- **Core loop:** Drag two matching items to combine them into a higher tier; clear fog or obstacles to expand the map.
- **Touch:** Drag and drop.
- **Relaxing:** Satisfying "pop" when items combine; clear, readable goals.
- **Pressure:** Energy/stamina systems that cap play, nags for purchases, and timed events. This is the genre's main stress source.
- **Return reason:** Energy refills; new tiers to discover; limited-time events.

### 6. Fish tank / aquarium idle games (uncertain on specific titles)
- **Core loop:** Buy and place fish or decor; fish earn currency over time, which buys more fish.
- **Touch:** Tap to collect; drag decor.
- **Relaxing:** Ambient motion; income accumulates while you are away.
- **Pressure:** Often offline-income "numbers go up" pressure; some use ads to double earnings.
- **Return reason:** Check accumulated income; discover rare species.

### 7. Bonsai and plant-growing games (uncertain on specific titles)
- **Core loop:** Water, prune, and shape a tree over days or weeks; trees mature visibly.
- **Touch:** Tap to water; drag or swipe to prune and shape.
- **Relaxing:** Mindful pacing; the slow, visible results reward patience.
- **Pressure:** Often minimal; some add time-based events or ads.
- **Return reason:** Trees change between visits; daily care rhythm.

## Takeaways

- **Let time do the work.** Growth or income that continues while the player is away is the core relaxing hook. Make it generous and never punishing; a missed day should cost nothing.
- **Make every action produce a visible, soft change.** Plants bloom, cats appear, items combine. Small visible payoffs beat numeric progress bars.
- **Use collection, not scarcity.** Albums and "complete the set" goals give direction without a deadline. Avoid rare-item panic.
- **Avoid energy and stamina gates.** They convert relaxation into waiting or paying. If a cap exists, make it generous and let progress carry over.
- **Keep one-gesture controls.** Tap, drag, or swipe, and nothing else. A player should understand the game in under 30 seconds with no text.
- **Avoid nags and forced ads.** Ads that the player opts into (for example, a bonus) are compatible with calm play; interstitials and "your plants are dying" messages are not.
- **Keep endlessness open-ended.** Procedural variety (new plants, new cats, new decor tiers) and optional goals keep the game going without a final boss or hard stop.
- **Make absence safe.** Welcome-back summaries should be warm and short, not a list of overdue tasks.

## Browser Feasibility

- **HTML5 canvas and DOM:** Well suited to tap and drag on phones. Use pointer events (which cover touch and mouse) and avoid hover-only UI. Sprites and simple animations are fine for a calm game.
- **localStorage saves:** Sufficient for a single-device, single-player save with a few hundred KB of state. Store a version number so future changes can migrate old saves. Note that localStorage can be cleared by the browser or user, so offer an export/import option. Offline income can be computed from saved timestamps when the player returns.
- **PWA install:** A web app manifest plus a service worker gives home-screen install, offline play, and a fullscreen look on iOS and Android. Limitations: push notifications on iOS need recent OS versions and the app added to the home screen (uncertain on current support details); there is no App Store presence; background execution is not available, so offline growth must be calculated on return.

Native-only needs: reliable background notifications, App Store discovery, in-app purchases, and deep platform integrations (widgets, haptics beyond basic vibration). None of these are required for a stress-relief game built to play in a browser.
