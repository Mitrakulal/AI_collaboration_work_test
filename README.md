# SOLMARIS: NEON TIDE

An original open-world 3D browser sandbox built with Three.js + Vite. You start on foot in Solmaris, a neon coastal city: walk around, take a car, drive the grid, run missions, and outrun the police when your wanted level climbs. All geometry, materials and sound are procedural/synthesised — no external models, textures or audio files — so the game runs offline after install.

## Run it

```powershell
npm install
npm run dev
```

Then open the local URL Vite prints (default `http://127.0.0.1:5173/`). Click the game canvas once to capture the mouse and unlock audio.

Production build:

```powershell
npm run build
npm run preview
```

## Controls

| Input | Action |
|---|---|
| W A S D | Move on foot / drive |
| Mouse | Look (click canvas to capture) |
| Shift | Run |
| Space | Jump on foot / handbrake in a car |
| F / E | Enter / exit car |
| H | Horn |
| C | Camera |
| R | Reset car |
| Esc / P | Pause menu (settings + controls) |

## What's in the city

- Third-person on-foot movement (walk/run/jump) with a follow camera.
- Drivable cars (enter/exit, arcade driving, building/prop collision, camera switch).
- Procedural city: road grid, varied buildings, sidewalks, lamps/palms, neon signs, day/night cycle, minimap.
- Life: pedestrians who walk and react, AI traffic that follows the road grid.
- HUD: health, money, objective, wanted stars, minimap, pause/settings.
- Three replayable missions — First Ride, Market Run, Neon Heat — with start/objective markers and payouts.
- Wanted system: police chase you; escape to let the level decay. BUSTED and WASTED both respawn you at spawn with a fee.
- WebAudio synth sound: engine, skid, horn, siren, city ambience/music, event SFX (starts after your first click).

## Performance

Built for a steady 60 FPS on an average laptop: instanced repeated geometry (buildings, lamps, palms), distance-gated AI, and no per-frame allocations in update loops. Measured on the build PC at 185 FPS (headed Chrome, Intel UHD, 1280×720); headless SwiftShader numbers are CPU-raster only and not representative.

## Status

All six brief layers are implemented and verified playable (2026-12-18): build passes (23 modules), 0 runtime errors, smoke 14/14, gameplay 15/15 (including First Ride completed by car after the missions v2 reach fix), critique fixes 9/9, and 185 FPS measured on the build PC. One polish re-check is still pending: AI traffic behaviour after the life v2 corner/lane/cruise fix (landed 2026-12-18 13:31, build + runtime clean) — Agent A hit a rate limit before re-running it, so that check resumes when A returns. See `COORDINATION.md` (Final Summary) for the full verification record.
