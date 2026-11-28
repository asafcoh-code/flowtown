# Flowtown — design spec (shared by all workers)

A calm, minimalist traffic city-builder for Windows PC (TypeScript + Canvas 2D, Vite, later Electron).
Original game: original name, art and maps. Mood: soft pastel, flat shapes, gentle shadows, smooth easing.

## Pillars
1. **No game over.** Overload lowers the efficiency score and stalls growth; it never ends the game.
2. **Growth follows good design.** New buildings spawn only while efficiency >= GROWTH_MIN_EFFICIENCY. The player can freeze growth any time (settings.growthEnabled=false).
3. **Tweak forever on one map.** Pause and edit freely, full refunds on erase, heat map, stats, efficiency graph.
4. **God mode** (state.mode==='god'): unlimited inventory (settings.unlimited), place/move/delete/recolor buildings, paint terrain, growth rate slider 0.25–4x.

## Files & ownership
- `src/types.ts`, `src/config.ts`, `src/core/*`, `src/game.ts`, `src/main.ts` — orchestrator only. READ them, never edit.
- Each worker edits ONLY the files named in its brief. Exported signatures in stubs must stay exactly as they are (you may add extra exports and private helpers).
- Check your work with `npx tsc --noEmit` from `C:\Users\asafc\OneDrive\Desktop\Games\Flowtown` (errors in files you don't own can be ignored only if they are stubs, but your files must be error-free).

## World
- Grid MAP_W x MAP_H (56x34). Tile index i = y*width + x. Helpers in `src/core/grid.ts`.
- Terrain tiles: 0 LAND, 1 WATER, 2 HILL.
- **House**: 1x1 on land; its tile is its road node. Colour ColorId 0..5. Owns CARS_PER_HOUSE cars.
- **Destination**: 2x2 footprint on land, top-left (x,y). `door` is one footprint tile; it is the only footprint tile that roads may connect to, and only from tiles outside the footprint.
- Buildings never overlap each other, never sit on water/hill, and keep 0 tiles gap requirement (adjacent is fine).

## Roads
- `RoadEdge {id,a,b,kind}` with a<b. Road edges join 8-neighbour tiles. Diagonal edges are allowed.
- Endpoint rules: an endpoint may be an empty tile (any terrain), a house tile, or a destination door. Never a non-door destination tile. A door edge must go to a tile outside the footprint.
- Cost: edge touching a WATER tile costs 1 `bridges`; else touching a HILL tile costs 1 `tunnels`; else 1 `roads`. Refund the same on erase. If settings.unlimited, nothing is deducted or refunded.
- Motorway: edge kind 'motorway' between any two distinct tiles at distance >= 3, both endpoints valid endpoints (same rules), costs 1 `motorways`. Cars drive 2.5x faster (MOTORWAY_MULT). Drawn elevated.
- Specials: roundabout / traffic light placed on a tile with degree >= 3 (not a building). Erasing removes it (refund). If an intersection's degree falls below 3 the special stays but is ignored (simple).
- Duplicate edge between same tiles → rejected ("Already connected"). Every mutation of edges, specials or buildings must do `state.roads.rev++`.
- Pathfinding (A*): nodes are tiles in the graph. House tiles and doors are terminals: they may be the start or goal but a path may never pass THROUGH them. Edge cost = length (1 or √2 for road; euclidean/MOTORWAY_MULT for motorway) + intersection penalty at every intermediate node with degree >= 3: INTERSECTION_COST.plain / .light / .roundabout.

## Cars & trips (traffic module)
- A destination with `pins - assigned > 0` requests a car: pick the nearest (by path length) house of the SAME colour that has fewer than `cars` out and a path to the door. Create a Car {phase:'toDest'}, `dest.assigned++`.
- Cars follow `path`; speed CAR_SPEED (× MOTORWAY_MULT on motorways, × BRIDGE_MULT on water), accelerate/brake with CAR_ACCEL.
- Queueing: cars on the same directed segment keep CAR_GAP spacing. Intersections (degree >= 3 tile, not a house/door) admit at most INTERSECTION_CAPACITY cars at once (plain 1, light 2, roundabout 3); others wait before entering. A waiting car adds wait time and heats the tile: `stats.heat[tile] += dt*0.8` (clamped to 1). Heat decays by HEAT_DECAY*dt every frame everywhere.
- Arrival at door: phase 'atDest' for DEST_STOP_SEC, then `pins--, assigned--, served++, stats.deliveries++`, emit `{type:'delivery'}`, path back home, phase 'toHome'. Arrive home: car removed; record tripTime into stats.avgTrip (exponential moving average, alpha 0.1).
- If roads change (state.roads.rev !== car.roadRev) re-path from the car's next node; if no path, the car waits in place (and retries each 0.5s). If a car's house or destination no longer exists, remove the car (and fix dest.assigned).

## Growth (growth module)
- Pins: each destination gains PIN_RATE_PER_HOUSE × (number of same-colour houses, min 1) pins/sec via demandAcc. Only generate if pins < capacity*1.5 (soft cap: no infinite pile-up).
- Stress: target = clamp((pins - capacity)/ (capacity*0.5), 0, 1); stress eases toward target. Emit 'stressed' when it crosses 0.5 upward.
- Efficiency 0..100 every frame (smoothed): 100 − 60×(average stress) − 45×(fraction of unconnected buildings) − 15×clamp((avgTrip−20)/40,0,1). Store in stats.efficiency, bestEfficiency.
- Every STATS_SAMPLE_SEC push efficiency into stats.history and deliveries-per-minute into throughputHistory (cap STATS_HISTORY).
- Growth tick every GROWTH_INTERVAL / growthRate sec: if !growthEnabled → status 'paused'. Else if efficiency < GROWTH_MIN_EFFICIENCY → status 'stalled' (emit 'stalled' on transition). Else status 'growing' (emit 'growthResumed' on transition from stalled) and spawn 1–2 houses of colours that exist near (within 9 tiles of) a same-coloured destination; every HOUSES_PER_DEST houses spawn a new destination with a new colour (up to all 6) or an existing colour later. Spawned buildings avoid tiles touching roads. Week counter +1 every 6 ticks.
- Milestones: when deliveries >= nextMilestone, set pendingUpgrade with 2 options (e.g. bridges +3 / motorway +1 / roundabout +1 / light +2 / tunnels +2 / roads +15) and emit 'milestone'. Next milestone from MILESTONES, then +200. applyUpgrade adds the choice + WEEKLY_ROADS roads.

## Controls (input module)
- LMB drag with Road tool: draws road through tiles under cursor (fill gaps with lineTiles). RMB drag: erase. MMB drag or Space+drag: pan. Wheel: zoom at cursor.
- Keys: 1 Road, 2 Motorway, 3 Roundabout, 4 Light, 5 Erase, 6 Inspect; Space toggle pause (speed 0 ↔ previous); F1..F3 = speed 1/2/4 also `,` `.`; H heatmap; G freeze growth; Tab stats panel; god: Q house, W destination, E move, R delete, T recolor, Z land, X water, C hill, [ ] cycle god colour.

## Look (renderer + hud)
- Background land colour from THEMES[theme]; subtle tile texture; water with soft rounded edges & gentle shimmer; hills as soft contour blobs.
- Roads: rounded thick strokes (0.62 tile) with darker outline, white-ish centre dash only on long straight runs is optional. Bridges lighter with rail lines. Motorways: wider, elevated, drop shadow, drawn above roads.
- Houses: small rounded square in colour with a lighter roof triangle/inset and soft shadow, pop-in scale animation from bornAt. Destination: 2x2 rounded rectangle in colour, parking-lot inset, pins drawn as small dots in rows, stress as an arc ring that turns warmer.
- Cars: tiny rounded rectangles in house colour with shadow, rotated to heading.
- HUD: glassy white panels (backdrop-filter blur), rounded 14px, Segoe UI, subtle shadows, icon buttons (inline SVG), smooth transitions.
