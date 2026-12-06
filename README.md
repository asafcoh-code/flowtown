# Flowtown

A traffic city-builder for Windows and the browser. Draw roads, connect houses to the malls of the same colour, and keep the traffic flowing as the city grows.

**Play in your browser:** see the GitHub Pages link in the repository's About section (v5.1 at the root, v5 at `/v5/`, v4.1 at `/v4.1/`, v4 at `/v4/`, v3 at `/v3/`, v2 at `/v2/`, v1 at `/v1/`).

## Versions
| Version | Folder | Highlights |
|---|---|---|
| **v5.1** | `Flowtown-v5.1/` | Elevated road-coloured motorways, smooth roundabouts, cars keep their speed through free junctions (first-come priority when two meet) and around roundabouts, map capped at 56x32 |
| v5 | `Flowtown-v5/` | Flat, sleek restyle (light rounded roads, long building shadows) and a planned city: colours arrive on a schedule, new malls are announced ahead as dashed lots, houses fill tidy street-grid neighbourhoods, and demand ramps smoothly from calm to demanding so good road design clearly pays off |
| v4.1 | `Flowtown-v4.1/` | Performance update of v4 (same gameplay): ~2x faster drawing, ~90x cheaper mall-connection checks, near-zero CPU/GPU while paused |
| v4 | `Flowtown-v4/` | Classic (game over) / Endless switch and a God-mode toggle in-game, colour neighbourhoods with scattered 3x3 malls that change shape as they grow, curved motorways, big roundabouts cars drive around, deferred road deletion, houses proportional to malls, 5 colours |
| v3 | `Flowtown-v3/` | Realistic junctions (all-way stops vs roundabouts), working traffic heat map, shoppers shown as people with pickup animations, mall alerts with off-screen arrows, a new look for every mall level, bridges/tunnels only where the map needs them, no traffic lights |
| v2 | `Flowtown-v2/` | Map starts small and expands, malls with 2 entrances that grow from level 1 to 5, realistic cars and congestion, mixed colours, darker cream look |
| v1 | `Flowtown/` | Calm sandbox: no game over, god mode, 4 map themes |

## Controls
- **Left-drag**: build roads · **Right-drag**: erase (full refund) · **Wheel**: zoom · **Middle-drag**: pan
- `1`–`5` tools (v3: Road, Motorway, Roundabout, Erase, Inspect) · `Space` pause · `F1`/`F2`/`F3` speed · `H` heat map · `G` freeze growth · `Tab` stats · `Esc` menu
- God mode: `Q W E R T Z X C` god tools, `V` rotate mall, `[` `]` colour

## Run locally
```
cd Flowtown-v5.1
npm install
npm run dev
```
Build a Windows .exe with `npm run build` and then `npx electron-packager . "Flowtown v5.1" --platform=win32 --arch=x64 --out=release`.

Built with TypeScript, Canvas 2D, Vite and Electron.

---

# Tidepool

A calm, endless sorting game for phones (iOS and Android, played in the browser). Tap a pool, then tap another to move pebbles; gather each colour together and a sea friend moves in. No timer, no fail state, free undo, and a tide button that brings an extra pool whenever you want one.

**Play:** `/tidepool/` on the GitHub Pages site. Add it to your home screen for full-screen play.

Plain HTML/JS, no build step: open `Tidepool/` with any static server. The design research behind it is in `research/stress-relief/`.

---

# Knotlight

A calm, endless untangle puzzle for phones (iOS and Android, played in the browser). Drag the glowing stars until no threads of light cross. A crossing thread glows coral and turns teal once it's free. Each untangled knot settles into a constellation in your sky map. No timer, no move limit, free undo and a hint that shows a helpful star.

**Play:** `/knotlight/` on the GitHub Pages site. Add it to your home screen for full-screen play.

Plain HTML/JS, no build step: open `Knotlight/` with any static server. The idea and screen mockup are in `research/stress-relief/05-next-three-ideas.md` and `research/stress-relief/mockups/`.

---

# Lemon Lane

A cosy lemonade-stand tycoon for the browser, inspired by Lemonade Tycoon (2002). Plan each morning (forecast, newspaper, supplies, recipe, price), watch customers react in speech bubbles, then read the evening report on why people bought or walked away. Five customer types, five locations on an isometric town map, flavours with weekly trends, upgrades, a rival stand, summer contracts and a 30-day season (about an hour) that ends in a medal, then endless mode.

**Play:** `/lemonlane/` on the GitHub Pages site.

Plain HTML/JS ES modules, no build step: serve `LemonLane/` with any static server. Balance and robustness simulations: `node sim/run.mjs 200 30` and `node sim/fuzz.mjs` (from `LemonLane/`). Research, concept, design mockups and simulation results are in `research/lemonade/`.
