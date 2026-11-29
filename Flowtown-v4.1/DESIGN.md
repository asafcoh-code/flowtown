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

---------------------------------------------------------------------------------------------------
# VERSION 2 CHANGES (these OVERRIDE anything above that conflicts)

Goal of v2: more challenge and realism. Still no game over, but bad networks visibly jam, malls shrink, growth stalls.

1. **Map starts small and grows.** `state.bounds` {x0,y0,x1,y1} is the playable rectangle (starts 18x12, centred; god mode = full map).
   Roads (both endpoints), houses and every mall footprint tile must lie inside bounds. Every EXPAND_EVERY_TICKS growth ticks
   that are 'growing', bounds expand by EXPAND_STEP on each side (clamped to the map) → emit {type:'mapExpanded'}, rev++.
   Outside the bounds the renderer shows the terrain faded/desaturated behind a soft frame.
2. **Malls** (= Destination in code; UI always says "Mall"). Footprint 3x2 (horizontal) or 2x3 (vertical), TWO doors at the
   short ends (see types.ts for exact door tiles). Roads may connect to either door from outside the footprint; a door edge
   must not go to another footprint tile. Cars pick the door with the cheaper path.
   Levels 1..5 from MALL_LEVELS (config): cap, demand rate (pins/sec, independent of house count), unloading bays per door,
   deliveries needed to level up, houses spawned on level-up. On level-up: level++, levelProgress=0, capacity=cap,
   levelChangedAt=t, emit mallLevelUp, spawn `houses` new houses of its colour (via the normal spawn routine).
   If stress > 0.8 continuously for MALL_DOWNGRADE_SEC and level > 1: level--, emit mallLevelDown, overloadTime=0.
   Pins accrue only when the mall is connected (some same-colour house has a path to one of its doors).
3. **Colour mixing.** New houses: with FOREIGN_HOUSE_CHANCE they spawn near (3..10 tiles) a mall of a DIFFERENT colour,
   otherwise near their own mall (3..12 tiles). New malls are placed anywhere in bounds with >= 5 tiles gap to other malls,
   preferring spots between existing clusters. This forces roads to cross and share junctions.
4. **Realistic congestion.** Single roads must jam under load:
   - Unloading bays: each mall door admits at most `bays` cars at once (MALL_LEVELS[level-1].bays); others queue on the road
     before the door (reuse the intersection-slot mechanism on the door node).
   - Intersections keep capacity plain 1 / light 2 / roundabout 3. House driveways: a car leaving a house waits until the
     first segment has room (no spawning into a queue).
   - Pathfinding adds CONGESTION_COST × (cars currently on that edge) to edge cost (roads.setEdgeLoad provided each frame by
     traffic), so parallel routes spread traffic.
5. **Realistic cars.** Variants: hatchback / sedan / van (VARIANT_WEIGHTS, VARIANT_SPEED). Gentle acceleration
   (CAR_ACCEL), firmer braking (CAR_BRAKE), slowdown to TURN_SPEED_MULT in sharp turns, smooth curved motion through
   corners, `braking` flag for brake lights. Drawn top-down with cabin, windows, headlights, tail lights; right-hand lanes.
6. **Harder economy.** Fewer starting pieces, stall threshold 70, milestones further apart.
7. **Look.** Darker cream palette (config THEMES/UI_SURFACE). Version label VERSION_LABEL ("v2.0") shown in menu & HUD.

---------------------------------------------------------------------------------------------------
# VERSION 3 CHANGES (override everything above that conflicts)

1. **Traffic lights are removed** everywhere (tool, inventory key `lights`, upgrades, rendering, HUD, controls).
   Tool keys: 1 Road, 2 Motorway, 3 Roundabout, 4 Erase, 5 Inspect.
2. **Contextual pieces.** Bridges are only offered/granted when there is WATER inside the city bounds; tunnels only when
   there is HILL inside the bounds. seedInitialCity sets inventory.bridges / tunnels to 0 when the starting bounds contain
   no water / hills (keep START_INVENTORY values otherwise). When a map expansion reveals water (or hills) and the player
   has 0 bridges (tunnels), grant 2 bridges (1 tunnel) and emit {type:'gift'}. Milestone upgrade options are drawn only
   from relevant pieces; if water is inside bounds and some same-colour house/mall pair is unconnected while separated by
   water, bridges get priority.
3. **Realistic junctions** (config PLAIN_STOP_SEC, PLAIN_HEADWAY, ROUNDABOUT_HEADWAY, ROUNDABOUT_SPEED_MULT):
   plain junction = all-way stop, first-come-first-served, one car inside at a time, minimum headway between entries.
   Roundabout = no stop, slow entry, up to 3 inside, short headway → visibly higher throughput (target >= 1.8x).
4. **Heat map that works.** Heat comes from slowness (HEAT_SLOW_FRAC, HEAT_RATE), not only full stops. The heat map
   colours ROADS by congestion (green → amber → red) and dims the rest, with a legend in the HUD.
5. **Shoppers (pins) are people.** Drawn as tiny person icons queueing at the mall, with empty slot markers up to capacity
   so the player sees how close the mall is to its limit. Pickup animation: on {type:'pickup'} a person hops from the door
   into the car + a floating "+1"; on {type:'dropoff'} the house pulses.
6. **Mall alerts.** Destination.alert: 0 ok / 1 warning (pins >= MALL_WARN_FRAC × capacity) / 2 critical (pins >= capacity).
   Growth sets it each frame and emits {type:'mallAlert'} when it rises. Renderer: amber pulsing glow (1), red pulsing ring +
   bouncing "!" badge (2), plus screen-edge arrows pointing at off-screen alerting malls. HUD: "Alerts" list; click → camera
   focuses that mall. Toast + sound when a mall becomes critical.
7. **Malls look different at every level** (5 distinct illustrations) with a level-up celebration animation.

---------------------------------------------------------------------------------------------------
# VERSION 4 CHANGES (override everything above that conflicts)

1. **No modes at New City.** GameState.mode is gone. In-game HUD has: a **God mode toggle** (settings.unlimited —
   unlimited roads/motorways/bridges/tunnels/roundabouts ONLY; it never edits the map; all god building/terrain tools,
   colour swatches, growth-rate slider and their keys are removed) and a **Classic / Endless** switch (settings.gameMode).
   Growth freeze/resume stays.
2. **Classic game over.** A mall that is FULL (pins >= capacity) accumulates overflowTime; at GAME_OVER_WARN_AT seconds
   left emit overflowWarning; at GAME_OVER_SEC → state.gameOver = {at, destId, deliveries, week}, emit gameOver, sim stops.
   HUD shows a game-over modal: stats + "Continue in Endless" (actions.continueEndless) / "Main menu" (quitToMenu).
   Endless keeps v3 behaviour (shrink a level after MALL_DOWNGRADE_SEC). overflowTime decays (×2 speed) when not full.
3. **Five colours** (ColorId 0..4, MAX_COLORS).
4. **Neighbourhoods.** state.hoods[c] = centre tile of colour c's neighbourhood. Houses of colour c are built within
   HOOD_RADIUS of hoods[c] (dense, tidy: prefer tiles with other houses nearby, keep 1 free tile around each house to leave
   room for roads — i.e. no two houses 8-adjacent), except HOOD_MIX_CHANCE of the time they are built in another colour's
   hood. Malls are scattered: a mall of colour c sits MALL_HOOD_DIST (6..14 tiles) from hoods[c], at least 5 tiles from other
   mall lots, never inside any hood radius. Neighbourhood centres are spread apart (>= 9 tiles when possible).
5. **Houses proportional to malls.** target(c) = Σ MALL_LEVELS[level-1].homes over malls of colour c. Growth ticks build houses
   (1–2 per tick) for colours below target. A new mall opens every MALL_EVERY_TICKS growing ticks if every colour is at
   >= 80% of its target (new colour while < MAX_COLORS colours are in play, otherwise the colour with fewest malls).
6. **Unconnected malls make no shoppers.** d.connected (recomputed on roads.rev change / every 1 s): true iff some same-colour
   house has a road path to one of its doors. Pins only accrue while connected; renderer shows a "not connected" plug icon.
7. **Malls: 3x3 lot, shape grows.** Footprint always 3x3 (reserved). Doors mid-edge (see types.ts). The building SHAPE changes
   with level: L1 small square kiosk, L2 wide rectangle, L3 L-shape, L4 U-shape around a courtyard, L5 full block with wings +
   dome. Animate the change.
8. **Curved motorways** (core/geom.ts motorwayCurve/motorwayPos): drawn as a smooth curve with clear ramp pads on the two end
   squares; cars follow the same curve. Both ends must be tiles that already have a road / house / door.
9. **Big roundabouts**: drawn radius ROUNDABOUT_OUTER_R with island ROUNDABOUT_ISLAND_R; cars drive AROUND the island on
   ROUNDABOUT_RING_R (core/geom.ts roundaboutArc), counter-clockwise on screen, never over the island.
10. **Realistic trips.** Every house owns exactly 2 cars (house shows 2 dots: filled = home, hollow = out). A shopper stays in the
    mall queue until a car physically arrives; queued shoppers that already have a car on the way are drawn with a small car
    badge. Cruise speed CAR_SPEED (1.8 tiles/s) so road length visibly matters; HOUSE_DEPART_SEC driveway pull-out.
11. **Deferred delete.** Erasing a road marks it removing (drawn faded + dashed, refund given immediately). Cars that already have
    it in their current trip finish that trip; new paths never use it; when no car path contains it, it is deleted for real
    (emit roadRemoved). Roundabouts are removed immediately.
