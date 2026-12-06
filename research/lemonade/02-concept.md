# Concept: "Lemon Lane" (working title)

A browser lemonade tycoon built on the 2002 loop, made readable, varied and paced for **about one hour: a 30-day summer campaign**, with endless play afterwards.

## Core loop (one day ≈ 60–90 s)
1. **Morning (plan):** read the forecast (temperature, sky, with uncertainty) and the newspaper headline (event). Buy stock: bulk discounts, lemons and sugar spoil, ice melts. Set the recipe (lemons, sugar, ice + an optional flavour) and the price, pick a location and set the ad spend.
2. **Day (watch):** customers walk by in a street scene. Each one decides with a visible thought (😋 "perfect!", 💸 "pricey", 🥶 "too icy", ⏳ "line's too long"). Speed buttons: 1×, 2×, 4×. You can pause and change the price mid-day.
3. **Evening (results):** profit, a sales funnel (passed → stopped → bought → loved), the top complaint, and changes to popularity and reputation. One clear tip.

## Systems
- **Customer types:** kids (sweet, cheap), joggers (ice and thirst, heat-sensitive), office workers (want speed, pay more), tourists (curious, try new flavours), foodies (quality, pay the most, hard to please). Each location has its own mix.
- **Demand model:** traffic = location base × weather × weekday × event × (1 + popularity). Each passer's buy chance compares price with what that type will pay, which grows with taste match and reputation. Satisfaction feeds popularity (word of mouth) and reputation (unlocks).
- **5 locations**, unlocked by reputation and rent: Suburbs → Park → Beach → Downtown → Summer Fest.
- **Upgrades**, each fixing a visible problem: juicer (serving speed), ice cooler (less melt), register (faster lines), parasol (heat comfort), signboard (more stop to look), and a helper you hire (doubles serving).
- **Flavours (recipe discovery):** pink, mint, ginger, honey-lavender, strawberry and iced-tea blend. Weekly **trends** boost one flavour, so the solved recipe goes stale.
- **Rival stand** from day ~10. It undercuts or out-flavours you in a location, and you respond.
- **Goals:** daily milestones and 3 "summer contracts" (e.g. sell 200 cups at the Beach). At the end of the summer you get a rating (Bronze → Gold Lemon), then endless mode.
- **Save:** localStorage. Plain HTML/JS with no build step, like Knotlight, in `Games/LemonLane`.

## Pacing target (verified by simulation later)
Days 1–5: learn recipe and price → day 6 Park → day 10 rival + first flavour → day 14 Beach → day 20 Downtown → day 26 Summer Fest → day 30 finale. A good player ends with about $5–8k, and a careless one stays afloat but misses Gold.
