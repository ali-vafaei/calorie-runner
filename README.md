# Calorie Runner v6.10.0

Stabilizes readable imported assets, restores impact/audio feedback, and keeps the runner pose reset hard after restart.

## What changed

- Adds `src/game/Config.ts` for game constants, feature flags, and curated food config.
- Adds `src/game/AssetLoader.ts` with cached template loading and timeouts.
- Uses the bundled Kenney GLB food assets and the required `Textures/colormap.png` palette so food models keep their real colors.
- Adds a Kenney bottle GLB for the water item and keeps a larger procedural fallback.
- Preserves imported city and food materials instead of globally skipping/overwriting them during concurrent loads.
- Applies a readable in-game material palette to the animated player GLB so it no longer appears all white.
- Restores collision feedback: camera hit impulse, screen flash, vibration, one-shot hit animation, and synthesized SFX.
- Restores a functional shoe power-up with a temporary speed boost and HUD timer.
- Keeps recognizable procedural fallback food meshes for slow or failed asset loads, without the broken-looking icon billboards.
- Replaces the generic red obstacle cube with a readable roadblock and traffic-cone silhouette.
- Enlarges food visuals separately from collision size so items read clearly without changing gameplay fairness.
- Restores player skeleton/rest transforms on Game Over and restart instead of leaving the Death pose in the run cycle.
- Adds bundled city glTF props/buildings to the procedural corridor for a less box-only city.
- Makes calorie changes visibly affect the runner body, and ties body state to speed.
- Keeps shared food materials/textures alive across respawns and hard-resets player pose before each run.
- Uses the player's real X/Z position for collision instead of only `targetLane`.
- Spaces food and obstacles apart on the same lane to reduce unfair clusters.
- Adds a lightweight procedural city corridor with sidewalks, curbs, trees, lamps, and simple buildings.

## Runtime flags

- `?lite=1` disables heavier optional visuals and GLB food models.
- `?noCity=1` disables the procedural city corridor.
- `?noFoodModels=1` uses fallback food meshes only.
- `?noPlayerModel=1` uses the simple fallback player.
- `?debug=1` opens the in-game debug panel by default.

Run:

```bash
cd ~/Desktop/calorie-runner && npm run dev
```
