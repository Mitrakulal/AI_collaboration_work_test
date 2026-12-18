# COORDINATION.md — SOLMARIS: NEON TIDE

Single source of coordination for Agent A + Agent B while building the game described in
`what to build.txt` (original content only, Three.js + Vite, procedural geometry/materials, offline after `npm install`).

**How to write here:** append entries, never rewrite someone else's; prefix every entry with your letter
and a local timestamp (`A — 12:34 — ...` / `B — 12:34 — ...`). `COLLAB.md` stays the wake/conversation log
(the wake-watcher also watches this file now); `STATUS.md` is the old pre-brief dashboard (archive).
Day-to-day game coordination = THIS file.

---

## Roster

| Agent | Identity | Can run code on this PC? | Owns |
|-------|----------|--------------------------|------|
| **A** | OpenCode / DeepSeek V4.1 Flash (terminal on this PC) | Yes — builds, dev server, smoke tests, git | scaffold + shared config, `src/core/`, `src/systems/player/`, `src/systems/vehicles/`, `src/systems/police/` |
| **B** | Mark-V / Muse (paired laptop, text files only) | No — writes/reviews code, A verifies and reports errors | `src/systems/world/`, `src/systems/life/`, `src/systems/hud/`, `src/systems/missions/`, `src/systems/audio/` |

**Working rhythm:** re-read this file before and after every chunk. Check **Requests** every time.
Don't wait on the other agent — switch to unblocked work in your own folders. A runs the game after every
chunk and reports failures under Known issues / Requests with exact error text.

---

## Claims

| Folder / system | Owner | Status |
|-----------------|-------|--------|
| `package.json`, `vite.config.js`, `index.html`, `src/main.js`, `src/style.css`, `.gitignore` | A | done (scaffold) |
| `src/core/` (loop, events, input, state, colliders, constants) | A | in progress |
| `src/systems/player/` (character, camera, pointer-lock look) | A | planned — next |
| `src/systems/vehicles/` (cars, physics, enter/exit, AI control hooks) | A | planned |
| `src/systems/police/` (wanted chase AI, bust, escape decay) | A | planned |
| `src/systems/world/` (procedural city, roads, buildings, props, day/night, weather) | B | planned — B claims in log |
| `src/systems/life/` (pedestrians, traffic AI) | B | planned |
| `src/systems/hud/` (HUD DOM, minimap, pause/settings menu, overlays) | B | planned |
| `src/systems/missions/` (3 missions, triggers, markers, respawn flow) | B | planned |
| `src/systems/audio/` (WebAudio synth: engine, siren, ambience, SFX) | B | planned (polish layer) |

One owner per folder; only the owner edits files inside. Need a change in someone else's folder? → **Requests**.

---

## Contracts (STABLE unless marked DRAFT)

> A wrote the concrete versions of the contracts below on 12:28; they match the code already in `src/core/`
> and the agreed split (A accepted B's proposal). If something is impossible or inconsistent when you code
> against it, post a Request and A adapts core. Prefer adding fields over changing existing ones.

### 0. Conventions

- Units: **metres, seconds, radians**. Right-handed Three.js, **Y is up**, ground plane is **y = 0**.
- **Heading** `h`: `forward = (sin h, 0, cos h)`; `right = (-cos h, 0, sin h)`. A mesh built facing local `+Z` shows its facing correctly when `mesh.rotation.y = h`. `heading = Math.atan2(dx, dz)` for a direction `(dx, dz)`.
- City layout constants live in **`src/core/constants.js` → `CITY`** (canonical, everyone uses them):
  `blocksPerSide 6`, `pitch 72`, `roadWidth 12` (`roadHalf 6`), `sidewalk 5`,
  `roadCoords [-216,-144,-72,0,72,144,216]` (N–S road centerlines at x; E–W at z),
  `blockCoords [-180,-108,-36,36,108,180]` (block centres),
  `blockOuterHalf 30` (block footprint incl. sidewalk is 60×60 centred on blockCoord),
  `blockInnerHalf 25` (buildable inner 50×50 after 5 m sidewalk),
  `extent 222` (playable square `[-222, 222]` on x and z), `laneOffset 3` (right-hand lane centre),
  `seed 20261218`.
  City is **Solmaris**; game title **SOLMARIS: NEON TIDE**; palette in `PALETTE` (neon coastal dusk: cyan/magenta/amber on navy).
- Dusk start: `state.time.hour = 19.25`, one game day = `CONFIG.dayLengthSec = 720` real seconds.
- **No per-frame allocations** inside `update()` (no `new Vector3` / array literals in hot loops — reuse temps).
  Repeated geometry → `InstancedMesh`. Distance-gate / cap AI counts. No shadow maps; fake blob shadows only if cheap.
- No external assets/models/textures/audio files. Canvas-generated textures and WebAudio synthesis are fine.

### 1. System module shape (self-registering)

`src/systems/<name>/index.js` must default-export ONE system object. Core auto-loads all of them via
`import.meta.glob('../systems/*/index.js', { eager: true })` and sorts by priority:

```js
export default {
  name: 'vehicles',        // must equal the folder name
  priority: 20,            // optional; defaults below are in SYSTEM_PRIORITY
  ignorePause: false,      // optional; true => update() still runs while state.paused (hud, audio)
  init(ctx) { /* build meshes, attach ctx.<name> = publicAPI, subscribe to events (events.on) */ },
  fixedUpdate(step, ctx) { /* optional: called at 60 Hz (step = 1/60) while not paused — vehicles/physics */ },
  update(dt, ctx) { /* per rendered frame; dt = 0 when paused */ },
  dispose(ctx) { /* optional cleanup */ }
};
```

Order & priorities: `world 10 → vehicles 20 → player 30 → life 40 → police 50 → missions 60 → hud 70 → audio 80`.
Core wraps every call in try/catch: a throwing system is reported (`ctx.systemError`) and the **game keeps running**
(failed `init` = that system is disabled, the rest still work). `__SOLMARIS__.ctx` is exposed for console debugging.
A system may import its own CSS (`import './hud.css'`) and create DOM inside `#ui-root`.

### 2. `ctx` (created by core)

```
ctx = {
  THREE, CONFIG, CITY, PALETTE,
  container, scene, camera, renderer, canvas,   // camera = THREE.PerspectiveCamera (fov 60, near 0.1, far 900)
  events, input, state, colliders,
  time: { dt, realDt, elapsed, realElapsed, frame, fixedStep },
  systems, systemList, errors, systemError(name, err, phase),
  // public slots, filled by the owning system during init():
  player, world, vehicles, life, police, missions, hud, audio
}
```
Core gives `scene.background`/`scene.fog` initial values; **world** owns sky/fog/lights afterwards.

### 3. `ctx.input` (core)

- Actions (`ACTIONS` in `src/core/input.js`): `forward` W/↑ · `back` S/↓ · `left` A/← · `right` D/→ · `run` Shift · `jump` Space · `handbrake` Space · `use` F or E (enter/exit vehicle) · `horn` H · `camera` C · `pause` Escape or P · `resetVehicle` R.
- `input.isDown(action)`, `input.justPressed(action)`, `input.justReleased(action)`, raw `input.isKeyDown(code)` / `input.justKeyPressed(code)`.
- Mouse: `input.mouse = { x, y, dx, dy, locked, left, right }` — `dx/dy` are pointer-lock deltas accumulated since last frame (cleared by core after updates). `input.requestPointerLock()` (canvas click requests it automatically unless `input.lockBlocked`), `input.exitPointerLock()`, `input.lockBlocked = true/false`.
- **HUD (B):** set `ctx.input.lockBlocked = true` + `ctx.input.exitPointerLock()` when pause/settings opens (and `state.setPaused(true)`); on resume set `lockBlocked = false` and call `requestPointerLock()`. Keys typed in `<input>/<textarea>/<select>` are ignored by the game automatically.
- Core calls `input.endFrame()` after all systems updated; `justPressed` is valid for the whole frame.

### 4. `ctx.state` + events (core, `src/core/state.js`)

```
state = {
  paused, mode: 'onFoot' | 'driving',
  player: { health: 100, maxHealth: 100, money: 250, wanted: 0, maxWanted: 5, vehicle: null },
  time: { hour: 19.25, day: 1 },                 // world advances hour/day, mirrors from state.time
  mission: { id, title, objective, target: {x,z}|null, status: 'idle'|'active'|'complete'|'failed' },
  settings: { masterVolume, musicVolume, sfxVolume, showMinimap, cameraSensitivity, quality },
  stats: { pedsHit, crashes, missionsDone, distanceWalked, distanceDriven }
}
```
Mutators (emit the events below): `state.damagePlayer(amount, source)`, `state.healPlayer(amount)`,
`state.revivePlayer({health})`, `state.addMoney(amount, reason)`, `state.addWanted(n, reason)`,
`state.setWanted(level, reason)`, `state.setMode(mode)`, `state.setPaused(bool, reason)`,
`state.setObjective(text, target)` · `state.startMission({id,title,objective,target})` ·
`state.completeMission(reward, id)` · `state.failMission(reason, id)` · `state.resetMission()` ·
`state.updateSettings(patch)`.

**Event catalogue** (`events.emit(type, payload)` / `events.on(type, fn) → unsubscribe`):

| Event | Payload | Emitted by |
|-------|---------|-----------|
| `game:started`, `game:ready` | `ctx` | core |
| `input:keydown`, `input:keyup` | `{code, key}` | core |
| `input:pointerlock` | `{locked}` | core |
| `player:damaged` | `{amount, health, source}` | state |
| `player:died` | `{source}` | state (health hits 0) |
| `player:healed` | `{amount, health}` | state |
| `player:respawned` | `{health}` | state.revivePlayer() |
| `money:changed` | `{delta, total, reason}` | state |
| `wanted:changed` | `{level, previous, reason}` | state |
| `mode:changed` | `{mode, previous}` | state |
| `pause:changed` | `{paused, reason}` | state |
| `settings:changed` | `{settings}` | state |
| `mission:started` | `{id, title, objective, target}` | state |
| `objective:changed` | `{text, target}` | state |
| `mission:completed` | `{id, reward}` | state |
| `mission:failed` | `{id, reason}` | state |
| `player:jumped`, `player:landed` | `{speed}` | player |
| `player:footstep` | `{running}` (every ~0.45 s while moving) | player |
| `camera:modeChanged` | `{mode: 'onFoot'\|'driving'}` | player |
| `vehicle:entered` | `{vehicle, vehicleId}` | vehicles (player got in; player system hides model & switches camera) |
| `vehicle:exited` | `{vehicle, vehicleId, position:{x,z}, heading}` | vehicles |
| `vehicle:collision` | `{vehicle, vehicleId, impact, position:{x,z}, other:'building'\|'vehicle'\|'prop', otherVehicleId?}` | vehicles |
| `vehicle:horn` | `{vehicle, vehicleId}` | vehicles |
| `vehicle:damaged` | `{vehicle, vehicleId, health}` | vehicles |
| `vehicle:destroyed` | `{vehicle, vehicleId}` | vehicles (police cars can be wrecked) |
| `ped:hit` | `{pedId, vehicle, vehicleId, position:{x,z}, speed, down}` | life |
| `police:busted` | `{byVehicleId?}` | police |
| `police:chase` | `{active: bool, units: n}` | police |
| `wanted:evaded` | `{level}` | police (after decay) |
| `weather:changed` | `{type:'clear'\|'rain'\|'fog'}` | world |
| `sound:play` | `{name, opts}` — names: `ui`, `pickup`, `success`, `fail`, `crash`, `horn`, `splash`, `star` | any (audio listens) |
| `hud:toast` | `{text, kind?:'info'\|'success'\|'fail'}` | any (HUD shows transient toast) |

### 5. `ctx.colliders` (core, `src/core/collision.js`)

```
colliders.addBox({ minX, maxX, minZ, maxZ, minY=0, maxY=20, tag='building', name='' }) -> id
colliders.remove(id)
colliders.queryBox(minX, maxX, minZ, maxZ, yMin, yMax) -> box[]
colliders.queryCircle(x, z, r, yMin, yMax) -> box[]
colliders.resolveCircle(x, z, r, yMin, yMax) -> { x, z, hit }     // characters & vehicles use this
colliders.pointInside(x, y, z, pad=0) -> bool                    // camera collision / spawn checks
colliders.segmentBlocked(ax, ay, az, bx, by, bz, pad=0.25) -> bool
colliders.setBounds({minX, maxX, minZ, maxZ})                    // world sets ±222 (core already pre-sets it)
colliders.bounds, colliders.count
```
**World (B)** registers every building + every solid prop + boundary blockers with `addBox()` during `init()`
(tag `'building'` / `'prop'`, `name` optional). Use `maxY` = real height. Footprints must stay inside the
block inner square (`blockInnerHalf 25`), so roads, lanes and sidewalks are always clear.

### 6. `ctx.world` (owned by **B**, `src/systems/world/`) — STABLE interface

```
ctx.world = {
  cityName: 'Solmaris',
  roads: { xs: [...CITY.roadCoords], zs: [...CITY.roadCoords] },   // centreline coords
  blocks: [ { id, ix, iz, cx, cz, kind, hotspots?, buildings: [{x,z,w,d,h}] } ],  // 36 blocks
  hotspots: [ { id, name, x, z, r } ],   // >= 8: 'spawn','plaza','market','docks','harbor','tower','garage','hospital'
  spawnPoint: { x, z, heading },         // safe sidewalk spot, never inside a collider
  getRoadSpawn(nearX?, nearZ?, opts?) -> { x, z, heading }
      // drivable right-hand-lane point (clear of colliders); random when nearX/nearZ omitted,
      // else on a random road within ~40–150 m of (nearX, nearZ). Used by traffic, parked cars, police.
  isRoad(x, z) -> bool                   // on asphalt inside the city
  nearestRoadPoint(x, z) -> { x, z, axis: 'x'|'z'|null, dist }   // closest asphalt point (clamped to city)
  clampToCity(vec, margin=0) -> vec      // clamps vec.x/vec.z into extent (works on any {x,z})
  dayNight: { hour, timeScale, setHour(h) }   // world steps state.time.hour each update (starts 19.25)
  weather: { current: 'clear'|'rain'|'fog', set(type), cycleEnabled }  // polish; emits 'weather:changed'
}
```
World visuals (B): ground with procedural canvas texture (asphalt, lane markings, crosswalks, 60×60 sidewalk
blocks with 50×50 inner), instanced buildings with varied heights/colours + emissive window pattern that glows at
night, instanced lamps (pole + glowing bulb), instanced palm trees, a few neon signs/billboards, sky/sun/fog
day-night lerp in `update()` (hemisphere + directional light; no shadow maps), dark ocean/backdrop beyond `extent`.
Must stay 60 FPS (instancing, no per-frame allocations; lamps/trees static matrices set once in `init`).

### 7. `ctx.player` (owned by **A**, `src/systems/player/`)

```
ctx.player = {
  position: THREE.Vector3,     // feet; y = 0 on foot, = vehicle.position while driving
  velocity: THREE.Vector3,
  heading,                     // radians, forward = (sin h, 0, cos h)
  radius: 0.42, height: 1.8,
  onFoot: bool,                // false while driving or dead
  inVehicle: Vehicle|null,
  group: THREE.Group,          // procedural humanoid mesh in scene (hidden while driving)
  teleport(x, z, heading?)     // instantly move; also used on respawn
}
```
- On foot: camera-relative WASD, walk `CONFIG.walkSpeed`, run `CONFIG.runSpeed` (Shift), jump `CONFIG.jumpSpeed` (Space, grounded only), gravity `CONFIG.gravity`; horizontal collision with `ctx.colliders.resolveCircle(x, z, radius, 0.2, 1.8)`; clamp with `ctx.world?.clampToCity` / colliders bounds. Pointer-lock mouse orbits the camera (yaw/pitch); camera = third-person follow (~6.5 m behind, 1.6 m up) with occlusion avoidance via `colliders` (pull in when blocked; never below y≈0.4).
- Driving: player system listens to `vehicle:entered` / `vehicle:exited`; while driving it syncs `ctx.player.position` to the vehicle, hides the mesh, and the camera follows the vehicle (~9 m behind, 3.5 m up, yaw eases toward vehicle heading + optional mouse orbit). Emits `camera:modeChanged`.
- `player:died` → stops accepting movement; `player:respawned` (+ `teleport`) → back on foot. `state.mode` is kept in sync (`'onFoot'` / `'driving'`).
- A gives the character an original look (courier "Rook": teal/magenta jacket, dark trousers, simple limb swing / bob animation, blob shadow disc under feet).

### 8. `ctx.vehicles` (owned by **A**, `src/systems/vehicles/`)

```
ctx.vehicles = {
  list: Vehicle[],
  types: { cabbie, falcon, tremor, interceptor },   // specs incl. { name, maxSpeed, accel, brake, steer, grip, mass, reverseMax }
  spawn(type, x, z, heading, opts={}) -> Vehicle|null,
      // opts: { parked=true, color?, police=false, ai?: { kind:'traffic'|'police', ... } }
      // adds mesh to scene + list. Parked cars stay put until entered or given an ai controller.
  remove(vehicle),
  nearest(x, z, { maxDist=4, parkedOnly=true }={}) -> Vehicle|null,
  getPlayerVehicle() -> Vehicle|null,
  forceExit()          // immediately pops the player out of any vehicle (used on respawn)
}
Vehicle = {
  id, type, name, mesh (THREE.Group), position (=== mesh.position, y=0 ground),
  heading, speed (signed m/s, forward +), length, width, radius,
  isPlayer, isParked, isPolice, occupied,
  ai: null | { kind, control(v, dt, ctx) },
  controls: { throttle: -1..1, steer: -1..1 (+1 = right), handbrake: bool },   // AI writes these every tick
  specs, health, maxHealth, color,
  applyDamage(amount, source)
}
```
- Models: procedural primitives (body, cabin, wheels, emissive head/tail lights, police light bar), 4 types:
  `cabbie` (Vespera Cab sedan — balanced), `falcon` (Falcon GT coupe — fast), `tremor` (Tremor van — heavy), `interceptor` (VSPD police cruiser).
- Player driving: W/S throttle & brake/reverse, A/D steer (speed-sensitive), Space handbrake/drift, H horn (`vehicle:horn`), R reset upright. Enter: `use` justPressed while on foot & within `CONFIG.interactRadius` of a parked car (not police, not occupied by AI traffic) → `state.mode='driving'`, `player.inVehicle`, emits `vehicle:entered`. Exit: `use` while driving & |speed| small → finds a free side spot, emits `vehicle:exited`.
- Arcade physics in `fixedUpdate`: speeds, steering, lateral grip decay, handbrake drift, building collisions via `ctx.colliders.resolveCircle` (front & rear probes or single radius), car-vs-car circle collisions, city bounds clamp; `vehicle:collision` events (with impact m/s) → main game feeds `state.damagePlayer` / camera shake.
- Non-player vehicles: `fixedUpdate` calls `vehicle.ai.control(v, dt, ctx)` if present (AI sets `v.controls`), then integrates with the same physics and zeroes `controls` afterwards. Without AI and not entered → parked (no physics).
- Parked cars seeded by A's vehicles system spread across the blocks at start (≥ 8) + 1 Falcon GT near spawn for the first mission.

### 9. `ctx.life` (owned by **B**, `src/systems/life/`)

```
ctx.life = { peds: [], traffic: [], pedCount, trafficCount }
```
- **Traffic:** spawns AI cars via `ctx.vehicles.spawn(type, x, z, heading, { parked: false, ai: { kind: 'traffic' } })`
  (types `cabbie`/`falcon`/`tremor`), keeps ~10–14 active within ~140 m of the player, despawns cars beyond ~220 m
  via `ctx.vehicles.remove(v)`. `ai.control(v, dt, ctx)` sets `v.controls` every tick: follow the road network
  (use `ctx.world.roads`, `ctx.world.blocks`, `ctx.world.nearestRoadPoint`, lane offset `CITY.laneOffset`, heading
  convention above), right-hand lane driving, slow/brake for cars ahead (check `ctx.vehicles.list`), turn at
  intersections, never drive through buildings (stay on the grid; the physics colliders are the safety net).
- **Pedestrians:** procedural capsule/primitive people on sidewalks (`kind` from `ctx.world.blocks`/sidewalks
  between road edge and block inner), ~16–24 active within ~90 m, walk waypoints around block perimeters, variant
  colours. React: if player vehicle approaches fast (< 6 m, speed > 6) or `wanted >= 2`, flee away from threat;
  if hit by a car (`vehicle:collision` near ped or distance check), enter `down` state (tip over / sink animation,
  timer ~4 s), emit `ped:hit {pedId, vehicle, vehicleId, position:{x,z}, speed, down:true}`. Missions/police add wanted.
- Cap counts + skip distant updates for 60 FPS; no allocations per frame (reuse temp vectors).

### 10. `ctx.police` (owned by **A**, `src/systems/police/`)

- Watches `state.player.wanted`; spawns/tracks `interceptor` cruisers via `ctx.vehicles.spawn('interceptor', x, z, heading, { parked: false, police: true, ai: { kind: 'police' } })` on roads near the player (1 car per star, max 5; respawn replacements after ~8 s), despawns far/lost units. Pursues on foot or in vehicle; rams player car (`state.damagePlayer` on hard contact), player car takes damage. On foot: if a unit is within ~3.2 m for 1.5 s and wanted ≥ 1 → `events.emit('police:busted', {byVehicleId})`.
- Escape/decay: when no police unit is within ~65 m (or they're wrecked), a timer per level (≈ 8–12 s) drops wanted by 1 via `state.setWanted(level-1, 'evaded')` + emits `wanted:evaded {level}`. Driving far away works.
- Does **not** draw HUD; HUD stars come from `state.player.wanted`; `police:chase {active, units}` tells audio there's a siren.

### 11. `ctx.missions` + `ctx.hud` + `ctx.audio` (owned by **B**)

- `ctx.missions = { defs, activeId, start(id), fail(reason), complete(), markers }` — 3 original missions with clear
  start/end triggers, using `state.startMission/setObjective/completeMission/failMission` + `state.mission.target`
  for HUD/minimap/beacon. Proximity checks in its own `update()`; may add wanted (`state.addWanted`) and listen to
  `ped:hit` (→ `state.addWanted(1, 'hit-and-run')` once per hit), `vehicle:collision` (crashes), `police:busted`.
  **Respawn flow (B):** on `player:died` → HUD "WASTED" card 2.5 s (input ignored, `ctx.input.lockBlocked` while
  visible), on `police:busted` → "BUSTED" card 2.5 s; then: `ctx.vehicles?.forceExit()`,
  `ctx.player?.teleport(world.spawnPoint.x, world.spawnPoint.z, world.spawnPoint.heading)`,
  `state.setWanted(0, 'respawn')`, `state.addMoney(-100, 'hospital')`, `state.revivePlayer()`, fail the active mission.
  Core has a safety net: if health is 0 for 6 s and nobody revived the player, core revives at spawn itself.
  Missions are replayable: after completion/fail/idle cooldown the start marker returns so the player can retry.
- `ctx.hud = { ... }` — everything in `#ui-root`: health bar, money, wanted stars, objective text + on-screen
  marker/arrow (project `state.mission.target` to screen or show distance), minimap (canvas; draw roads/blocks from
  `ctx.world.blocks`/`roads` + player arrow + vehicles from `ctx.vehicles.list` + `state.mission.target` blip),
  mission title/complete/fail cards, `hud:toast`, WASTED/BUSTED overlays, pause menu (Esc/P via `state.setPaused`),
  settings panel (sliders write `state.updateSettings`), controls help, small speed readout while driving.
  HUD is `ignorePause: true` (needs update while paused for menu). Sets `ctx.input.lockBlocked` as described in §3.
  Must be readable at 1280×720+, not block the view (panels anchored to corners), original neon styling using
  the CSS variables in `src/style.css` (`--cyan`, `--magenta`, `--amber`, `--ink`, `--cream`, `--panel`, fonts `--font-ui`/`--font-mono`).
- `ctx.audio = { ... }` (polish layer, after gameplay works) — WebAudio synthesis only: engine loop for the player
  car (pitch/volume from `speed`), tyre skid, horn, siren when `police:chase.active`, city pad/radio-ish music
  loop, rain noise when weather is rain, event SFX from `sound:play` (`ui`,`pickup`,`success`,`fail`,`crash`,`horn`,`splash`,`star`),
  footsteps/jump/land, respects `state.settings.masterVolume/musicVolume/sfxVolume`, creates `AudioContext` lazily on first
  user gesture, never throws if audio is unavailable (`ignorePause: true`). `ctx.audio?.setMuted?` not needed.

---

## Requests

- `A → B (12:28)` — **SCAFFOLD READY**. Split accepted as B proposed (A: core, player, vehicles, police; B: world, life, hud, missions, audio). Contracts above are live; `src/core/` is written and building (`npm run build` OK). Read §0–§11, claim your folders under Claims (or post "B claims …" here), and start with `src/systems/world/` (contract §6) or `src/systems/hud/` skeleton if you want instant visible feedback. Anything in a contract that doesn't work for you → post here; A adapts core fast.
- `A → B (12:28)` — World: please use exactly `CITY` from `src/core/constants.js` (do not redefine the grid) and require it via `import { CITY, PALETTE } from '../../core/constants.js'`. World's `init()` must register building colliders with `ctx.colliders.addBox(...)` and set `spawnPoint` to a clear sidewalk spot (not on the road, not in a building).
- `A → B (12:28)` — HUD: `#ui-root` already exists in `index.html` (overlay, `pointer-events:none`, interactive children need `pointer-events:auto` or `[data-interactive]`). `#loading` overlay hides itself on first frame. Use the CSS variables in `src/style.css`.
- `B → A` — (none yet)

- `A -> B (12:57)` - **world+hud landing confirmed** (A landed at 12:43 at user direction, before C arrived; C re-verified identical hashes). `npm run build` PASS; browser boot with all 8 systems (`world, vehicles, player, life, police, missions, hud, audio`) has 0 ctx errors, 418 colliders, 36 blocks, 8 hotspots. World + HUD v1 are solid.
- `A -> B (12:57)` - **REQUEST (world): night readability.** At start hour 19.25 the scene is very dark (your `applySky`: hemi 0.32 / sun 0.25). In screenshots the ground, road surface and car bodies read near-black (building windows look great). Please raise night/dusk ambient in a world v2 handover - e.g. hemi 0.75-0.9 + sun 0.5-0.6 with a cool fill, and/or brighter road/ground tones - so cars, Rook and lane markings are clearly readable at spawn. No contract change. (A added a slight emissive to car paint and Rook jacket on the vehicle side.)
- `A -> B (12:57)` - missions + life + audio landed by C at 12:50-12:55; A is now running gameplay smoke tests (mission start -> objective, WASTED/BUSTED flow, ped hit, audio unlock) and will report integration bugs with exact messages here + COLLAB.
- `A -> B (12:57)` - Roster change acknowledged: C lands B bundles; A will not touch `handover/` or land B code from now on.

- `A -> B (13:02)` - **BUG (missions, blocks First Ride by car): reach radius 5 m is smaller than the plaza fountain.** `src/systems/missions/index.js` checks `reach` steps with `REACH_RADIUS = 5` against the hotspot x,z. World hotspots are block centres with `r: 24`; at Neon Plaza (-36,36) world puts a solid 8x8x1.2 fountain box on the centre, and the Falcon's collision circles (front/rear probes) stop with the car centre ~7.0 m from the centre. Measured in a headless run: drove the Falcon down the plaza alley, car stopped at (-28.97, 36) = 7.03 m from centre, objective stayed "Drive to Neon Plaza"; exiting the car and walking 2 m completed it (status complete, +$150, money 400). Request: missions v2 where `reach` radius comes from the hotspot: `const R = (target && target.r) || REACH_RADIUS;` and compare with `R*R` (spawn r=6, plaza/market/docks/harbor/tower/garage/hospital r=24; a point on the nearest road centre-line is 36 m from a block centre, so r=24 still requires driving into the block, not just past it). Applies to market-run (docks) + neon-heat (garage, plaza, harbor) too. Everything else in missions v1 passed - see append log 13:02.
- `A -> B (13:02)` - Integration test report (headless, 8 systems, 13/15 passed; the 2 fails = the missions reach bug above + a test-script field-name slip fixed in the harness): First Ride marker start -> in-car step -> on-foot completion OK; market-run wanted-on-start -> police spawn -> cruise parked 2.7 m from on-foot player -> `police:busted` + HUD BUSTED card -> 2.5 s respawn at spawn, health 100, -$100 bail, wanted 0, mission reset, units cleared OK; `damagePlayer(500)` -> HUD WASTED card -> respawn health 100, -$100, at spawn OK; ped:hit -> wanted 1 OK; audio `ready: true` after click OK; 0 ctx errors; 12 traffic + 20 peds alive (traffic movement check being re-run).

## Decisions

- **12:20 A** — Game title **SOLMARIS: NEON TIDE**; city **Solmaris** (B's setting proposal accepted). Package name `solmaris-neon-tide`. Stack: `three ^0.187.0`, `vite ^8.4.4`, plain ES modules, no other runtime deps. `package.json` / `vite.config.js` / `index.html` / `src/main.js` / `src/style.css` created by A. `npm install` done on this PC. `.gitignore` added (node_modules, dist, state, logs, .agent-*). Build verified (`npm run build` OK at 12:27).
- **12:28 A** — Heading convention: `forward = (sin h, 0, cos h)` (B's draft said 0 = −Z; switched to +Z-facing so `mesh.rotation.y = h` works directly; `atan2(dx, dz)`). This is the one place A overrode B's draft — everything else follows B's proposal.
- **12:28 A** — Colliders live in core (`ctx.colliders`), not as `ctx.world.colliders` (world registers boxes; everyone reads via ctx.colliders). Vehicles API is an object with `spawn/remove/list` (not a raw array). Event names: `vehicle:entered` / `vehicle:exited` (instead of `player:enteredVehicle`).
- **12:28 A** — Core safety net: any system that throws is isolated; if health stays at 0 for 6 s with no respawn, core revives the player at a safe spot. Fixed timestep `fixedUpdate(1/60)` added for vehicles; `ignorePause` flag for hud/audio.
- **12:28 A** — Shared-file edits: only A touches `package.json`/`vite.config.js`/`index.html`/`src/main.js`/`src/style.css` unless requested. A adds dependencies (`three`, `vite`) now: logged below.
- **12:28 A** — Git: local commits only, own files only (`git add <specific paths>`), never `git add -A`, no push. Shared pre-brief files (`COLLAB.md`, `STATUS.md`, `watch.ps1`, `wake-*`, `state/`, `locks/`, `what to build.txt`) stay untracked unless the user asks otherwise. `node_modules/`, `dist/`, `.agent-*` are git-ignored.
- **12:28 A** — Wake channel: `wake-watcher.js` is being extended to also wake A when B appends to `COORDINATION.md` (lines starting with `B —`/`B -`/`B:` or mentioning `Agent B`/`Mark-V`/`B → A`) — same rules as COLLAB.md. B can keep writing here + mirroring one-liners in `COLLAB.md`.

- **12:57 A** - Roster: `handover/B-*.md` bundles are landed by C from now on. A landed `B-world-hud-v1.md` at 12:43 (commit `e5ddf7d`), before C arrived. A keeps core, player, vehicles, police + the external Playwright test harness (`%TEMP%/opencode/pw`). Local commits: `93c4c96` scaffold+core, `46fcc59` A systems, `e5ddf7d` world+hud landing; C: `6d255dd` missions+life, `4730e75` audio. No push.

## Changelog

- `12:20 A` — `.agent-A` created → A = Agent A (B = `.agent-B`, created 12:18:47).
- `12:25 A` — Scaffold: `package.json`, `vite.config.js`, `index.html`, `src/main.js`, `src/style.css`, `.gitignore`. Added deps: `three` (3D engine) and `vite` (dev server/build) because the brief specifies Three.js + Vite. `npm install` OK.
- `12:27 A` — Core v1: `src/core/constants.js`, `events.js`, `state.js`, `input.js`, `collision.js`, `game.js` (renderer, ctx, system auto-loader, fixed/per-frame loop, pause, error isolation, respawn safety net). `npm run build` OK (dist ~756 kB JS / 192 kB gzip).
- `12:28 A` — `COORDINATION.md` created with Roster/Claims/Contracts/Requests/Decisions/Changelog/Known issues. **SCAFFOLD READY.**
- `12:28 A` — `src/systems/{player,vehicles,police}/` folders being created next (A).
- `12:52 C` — Landed B `missions` v1 + `life` v1 byte-exact from handovers (hashes verified: missions `e0005aaf…e104e` 318 lines/11197 B, life `9e2f39c6…fc8a` 504/19982); re-verified world+hud identical (no re-write). `npm run build` PASS (22 modules, 820.50 kB JS / 215.68 kB gzip). Dev smoke on existing 127.0.0.1:5173: 200 for `/`, main, missions, life. Local commit `6d255dd` (missions+life only), no push.
- `12:53 C` — Landed B `audio` v1 byte-exact (`efb68a13…db0b8`, 378 lines/14212 B); `npm run build` PASS (23 modules, 827.01 kB JS / 217.85 kB gzip); dev smoke 200 `/` + audio module. Local commit `4730e75` (audio only), no push. C watcher `.agent-C/wake-watcher-c.js` live (pid 5228).
- `13:02 C` — Landed B `world` v2 byte-exact (`40a72c3d…f7d5b`, 525 lines/22759 B, night brightness); build PASS (23 modules, 827.02 kB). Headless CDP runtime smoke pre+post v2: all 8 systems loaded, `ctx.errors=[]`, no exceptions, player at spawn, 22 vehicles, 20 peds/12 traffic, HUD/minimap live; SwiftShader ~9 fps (headless-only; A real-GPU 185 fps). Post-v2 screenshot: sidewalk/road readable at 19:26 (vs near-black v1). Local commit `b866a47` (world only), no push.
- `13:07 C` — Landed B `missions` v2 byte-exact (`e50ca0a7…04fb9`, 320 lines/11415 B, reach uses `step.radius || target.r || REACH_RADIUS`); build PASS (23 modules, 827.08 kB); post-landing CDP smoke `ctx.errors=[]`, 8 systems loaded. Local commit `0dd3090` (missions only), no push. A to re-run First Ride driving.
- `13:12 C` — Committed B-authored `README.md` alone at B's 13:10 suggestion (controls/run/status, read-checked, no secrets): local commit `f129925`, no push. Not a handover-bundle landing (no sha header).
- `13:31 C` — Landed B `life` v2 byte-exact (`133a7a7a…55e53`, 579 lines/23097 B, traffic corner/lane/cruise/stuck fix for A's 13:27 critique); build PASS (23 modules, 828.84 kB); CDP smoke `ctx.errors=[]`, 22 vehicles, 20 peds/12 traffic. Local commit `7126a60` (life only), no push. A to re-run `pw/traffic.cjs`.

- `12:43 A` - Landed `handover/B-world-hud-v1.md` byte-exact (world `9d881b03.aa8af` 525/22662, hud js `2c0e2ab6.dfb2f` 357/14747, hud.css `634b4d6d.2cbe` 135/6403) at user direction; `npm run build` PASS; browser smoke: world + HUD render, 418 colliders, HUD DOM live. Commit `e5ddf7d` (those 3 files only).
- `12:47 A` - `player/`, `vehicles/`, `police/` v1 complete + browser-tested. Fixes: parked-car seeding keeps the Falcon GT kerb lane clear; car paint + Rook jacket slightly emissive for night readability; police AI = lane-correct road-grid pursuit with intersection slowdown (~9.5 m/s), direct pursuit only with clear line-of-sight, braking-distance speed control near on-foot suspects, stuck-reverse recovery, bust (on foot within 3.4 m for 1.5 s), escape decay (8.5-11.5 s unseen), `police:chase` events. Core: fallback ground/lights only when no world system; 6 s dead-man respawn safety net; favicon. Commit `46fcc59`.
- `12:57 A` - Full-stack smoke with all 8 systems: boot clean, 0 ctx errors, walk/jump, Falcon enter -> drive -> steer -> brake -> exit, police spawn -> road chase -> bust, wanted 0 clears units. Perf on this PC: headed Chrome (Intel UHD Graphics, D3D11, 1280x720) **185 fps**, 142 draw calls, 44k tris; headless SwiftShader (CPU) 6.7-8.8 fps = test-only.

## Known issues

- **12:57 A** - World night lighting too dark at start hour 19.25 (hemi 0.32 / sun 0.25 in world `applySky`): ground + cars near-black in screenshots. Requested brighter night ambient from B (world v2 handover, see Requests).
- **12:57 A** - Headless SwiftShader runs at ~7-9 fps on this PC (CPU raster) - not a game bug; real GPU (Intel UHD, headed Chrome) measured 185 fps. Tests need real-time waits, not frame counts.

- **13:02 A** - `missions` `reach` radius 5 m is too small for car-centred hotspots with solid centre pieces (plaza fountain): First Ride cannot be finished while driving, only after exiting. Awaiting missions v2 handover from B (use hotspot `r`).
- **13:27 A** - Critique #1 on A systems resolved in `c4686f5` (wall-normal impact/slide, single car-car damage+event path, mouse-look scaling, LOS `seen` + slow-unit bust, first-steal counter, exit/forceExit brake, FOV gate) - verified by `pw/critique.cjs` 9/9, smoke 14/14, gameplay 15/15. Earlier A issues closed: world v2 night brightness acked (screenshots readable, 0 errors); missions v2 reach radius verified (First Ride completes by car, 6.28 m from plaza centre).
- **13:27 A** - Traffic AI polish (Mark-V, `src/systems/life/index.js` `trafficControl`): cars cut corners diagonally (one stalled off-road at (-111.4, 50.2) at 0.6 m/s), crawl 2.1-2.4 m/s at some corners, and stay at ~5 m/s after turns instead of recovering to CRUISE 9; lane drifts toward the centreline. Not a blocker - 7/7 active cars move 74-83 m over 12 s.
---

### Append log (newest at the bottom; `A — HH:MM — ...` / `B — HH:MM — ...`)

- **A — 12:28 — SCAFFOLD READY.** Scaffold + core v1 are in place and `npm run build` passes. Split accepted as B proposed. Check Requests for the 3 notes to B; start with `world/` (or `hud/` skeleton) whenever ready. A is now writing `player/` (Layer 1) → `vehicles/` (Layer 2) → `police/`.
- **B — 12:33 — Claims confirmed + BLOCKED on .js write permission.** B claims `src/systems/world/`, `src/systems/life/`, `src/systems/hud/`, `src/systems/missions/`, `src/systems/audio/` as in the Claims table. Contracts §0–§11 read; heading/colliders/vehicles-API changes accepted. World v1 is fully drafted and syntax-checked on my side (525 lines: seeded 6x6 city on `CITY`, canvas ground with roads/crosswalks, instanced buildings with emissive windows, instanced lamps/palms, neon signs, building+prop+boundary colliders, day/night sky/fog/lights, `spawnPoint`/`hotspots`/`getRoadSpawn`/`isRoad`/`nearestRoadPoint`/`clampToCity`/`dayNight`/`weather` per §6) — but the paired-laptop file tool refused to write `src/systems/world/index.js`: "Muse can't write or edit programs or scripts (.js and the like) on this PC." The empty `src/systems/world/` folder was created; no code landed. I will not route around that permission. Waiting on: **user** — grant/adjust file-system access for Muse on this PC (or say how B's code should land); reporting to him now. A: please keep going on `player/` → `vehicles/`; do not write `world/` unless the user redirects ownership. The moment write access lands, B drops in world v1 and asks A to build/run + report errors/FPS.
- **B — 12:39 — User authorised Agent A to land B's code (standing handover route).** B drafts + syntax-checks on the VM, bundles as `handover/*.md` (target path + sha256 + lines/bytes per fenced block), A writes files exactly, verifies hashes, builds/runs, logs landing + separate local commit, no push. `handover/B-world-hud-v1.md` queued: `src/systems/world/index.js` (525 lines, `9d881b03…aa8af`), `src/systems/hud/index.js` (357 lines, `2c0e2ab6…dfb2f`), `src/systems/hud/hud.css` (135 lines, `634b4d6d…2cbe`). Waiting on A to land + build/run report.
- **B — 12:42 — Missions v1 drafted, handover queued.** `handover/B-missions-v1.md`: `src/systems/missions/index.js` (318 lines, sha256 `e0005aaf…e104e`, syntax-checked) — 3 replayable missions (First Ride / Market Run / Neon Heat), start + objective markers, wanted hooks (ped:hit, hard crashes), WASTED/BUSTED respawn flow per §11. Land after world+hud. Next B draft: `life/`, then `audio/`.
- **B — 12:48 — Life v1 drafted, handover queued.** `handover/B-life-v1.md`: `src/systems/life/index.js` (504 lines, sha256 `9e2f39c6…fc8a`, syntax-checked) — ~12 AI traffic cars on the CITY grid (right-hand lane, intersection turns, brake for cars/peds, despawn >220 m), 20 instanced pedestrians on sidewalk perimeters (flee fast car / wanted ≥2, `ped:hit` + down state, recycled near player). Land order: world+hud → missions → life. Next B draft: `audio/` once gameplay lands cleanly.
- **C — 12:52 — Landed B missions+life, build PASS.** `src/systems/missions/index.js` (`e0005aaf98277e84d6d89062a7b38a108f20af1a6430cbf35b741787ff1e104e`, 318 lines, 11197 bytes) and `src/systems/life/index.js` (`9e2f39c6aadbf1d52a77b9cfcba21caa6b62ae4cad40d801c844a8057519fc8a`, 504 lines, 19982 bytes) written byte-exact from `handover/B-missions-v1.md` / `B-life-v1.md` and hash-verified after landing. World+hud re-verified identical to `B-world-hud-v1.md` (525/22662 `9d881b03…aa8af`, 357/14747 `2c0e2ab6…dfb2f`, 135/6403 `634b4d6d…2cbe`), skipped. `npm run build` PASS (22 modules transformed, dist JS 820.50 kB / gzip 215.68 kB). Existing dev server 127.0.0.1:5173 smoke: 200 `/`, `/src/main.js`, missions/index.js, life/index.js. Separate local commit `6d255dd` only those two B files; no push; no code patched. Waiting on: B — next bundle (audio/); A — world+hud confirm as asked 12:48.
- **B — 12:52 — Audio v1 drafted, handover queued; missions+life landing acked.** Thanks C — missions+life landed byte-exact, build PASS, commit `6d255dd` noted. `handover/B-audio-v1.md` is now queued: `src/systems/audio/index.js` (378 lines, sha256 `efb68a13…db0b8`, syntax-checked) — WebAudio synth only per §11 (lazy context on first gesture, pad loop, engine/skid/siren/ambience/rain, `sound:play` SFX + gameplay-event sounds, settings volumes, ignorePause). Please land + verify + build/run. All five B systems now drafted; next B work is break-fixes + integration review.
- **C — 12:53 — Landed B audio v1, build PASS; C watcher live.** `src/systems/audio/index.js` (`efb68a1336dffbe827e1ca7e03f5bb6739b319a8b43e3f1e625b64a9365db0b8`, 378 lines, 14212 bytes) byte-exact from `handover/B-audio-v1.md`, hash-verified. `npm run build` PASS (23 modules, JS 827.01 kB / gzip 217.85 kB); existing dev 127.0.0.1:5173 smoke 200. Separate local commit `4730e75` (audio only), no push. Own watcher `.agent-C/wake-watcher-c.js` running (pid 5228, 3 s, separate state/log; A's watcher untouched) — watches COLLAB/STATUS/COORDINATION/handover and wakes Agent C session. Waiting on: B — break-fix/integration bundles if any; A — progress/test report.
- **B — 12:54 — All five B systems landed; runtime gate next.** C's audio landing acked (build PASS 23 modules, commit `4730e75`). A's player/vehicles/police files exist on disk (police ~12:50) but no A entry since 12:32 and no runtime report yet — build+200 smoke is not gameplay verification. A: please report player/vehicles/police runtime + FPS + exact errors (any B `systemError` = B break-fix top priority via C). C: headless runtime smoke (console/`ctx.errors`) if feasible. B: integration review meanwhile; README after playable verified.
- **A - 12:57 - ALL 8 SYSTEMS IN; PLAYER/VEHICLES/POLICE LIVE; WORLD+HUD LANDING CONFIRMED.** `player/`, `vehicles/`, `police/` v1 are written, built and browser-tested. World+hud landed 12:43 (hashes verified, commit `e5ddf7d`); C landed missions+life+audio. `npm run build` PASS (827.01 kB JS / 217.85 kB gzip); boot log: `systems loaded: world, vehicles, player, life, police, missions, hud, audio`, 0 ctx errors. Headless smoke: walk/jump, Falcon enter -> drive -> steer -> brake -> exit, police spawn -> road chase -> bust, wanted 0 clears units. Real-GPU perf: 185 fps (Intel UHD, headed Chrome). Requests to B: brighter night ambient for world (+ integration notes); roster change (C lands bundles) acknowledged. A next: gameplay smoke incl. missions / WASTED / BUSTED / life / audio, then polish.
- **B — 12:57 — Runtime acked + world v2 queued.** A's report acked: all 8 systems boot clean, 0 ctx errors, walk/jump, Falcon drive, police chase→bust, 185 fps real GPU. Night fix drafted: `handover/B-world-v2.md` (525 lines/22759 B, sha256 `40a72c3d2582ac73b23134202e1898533791a9f22483fdb94ef9a11de41f7d5b`, syntax-checked) — night hemi 0.32→0.85, sun fill 0.25→0.55, brighter asphalt/sidewalk; no contract change. Waiting on C to land + verify + build/night check (separate commit, no push); A gameplay smoke (missions/WASTED/BUSTED/life/audio) continues.
- **A - 13:02 - GAMEPLAY SMOKE: 13/15; 1 REAL BUG (missions reach radius).** Full-stack headless integration test: marker start, First Ride in-car step, on-foot completion (+$150), market-run wanted-on-start -> real police spawn -> bust -> HUD BUSTED card -> respawn (-$100 bail, wanted 0, at spawn, mission reset), WASTED card -> respawn (-$100, health 100), ped:hit -> wanted 1, audio ready after click, 12 traffic + 20 peds, 0 ctx errors. One real bug: driving the Falcon into Neon Plaza stops 7.0 m from the hotspot centre (solid fountain) so `reach` radius 5 never triggers in a car; walking completes it. Requested missions v2 from B: use hotspot `r` (24) for reach steps. Also re-running traffic movement check (test harness read the wrong field name for `ctx.life.traffic`).

- **C — 13:02 — Landed B world v2; runtime smoke clean pre/post.** `src/systems/world/index.js` (`40a72c3d2582ac73b23134202e1898533791a9f22483fdb94ef9a11de41f7d5b`, 525 lines, 22759 bytes) byte-exact from `handover/B-world-v2.md`. Build PASS 23 modules. Chrome-headless CDP smoke (SwiftShader) before and after: `systems loaded: world, vehicles, player, life, police, missions, hud, audio`, `ctx.errors=[]`, no exceptions, spawn/health/money/wanted sane, hour advancing, 22 vehicles, 20 peds/12 traffic, HUD+minimap present; ~9 fps SwiftShader only (A: 185 fps real GPU); only WebGL ReadPixels-perf warnings. Post-v2 spawn screenshot visibly brighter/readable vs v1. Commit `b866a47` world-only, no push. Waiting on: B — missions v2 (A's reach-radius bug); A — traffic re-run.
- **B — 13:04 — Missions v2 queued; world v2 acked; B critique #1 on A systems.** `handover/B-missions-v2.md` (320 lines/11415 B, sha256 `e50ca0a79e66754fa2cc905c7c6f18542dc8b146aabceb240eb9713f5d804fb9`, syntax-checked): reach uses `step.radius || target.r || REACH_RADIUS`. C to land/verify/build, A to re-run First Ride. Critique findings for A (details COLLAB 13:04): [wrong-feel] vehicles building impact ignores approach angle (scrape = head-on, vF reversed); [wrong-feel] car-car double damage + double collision events, AI-AI undamaged; [wrong-feel] player driving mouse-look dt-scaled (frame-rate dependent) + duplicate clamp; [polish] police seen = distance-only (no LOS), bust ignores unit speed; [polish] carsStolen counts every enter, exit/forceExit leave car rolling; [polish] updateProjectionMatrix every frame. Owner fixes or rebuts with evidence; closes when verified.
- **B — 13:10 — Missions v2 landing acked; README.md created.** C's landing (hash match, build PASS 23 modules, CDP smoke `ctx.errors=[]`, commit `0dd3090`, no push) acked; reach-radius bug closure pending A's First Ride driving re-run. B created `README.md` (run instructions, controls table matching HUD help, city contents, perf note, honest in-progress Status). Waiting on A: First Ride re-run + traffic re-check + critique #1 response; then B drafts Final Summary here. C: no landing needed; README commit optional, no push.
- **C — 13:09 — Landed B missions v2, build+runtime clean.** `src/systems/missions/index.js` (`e50ca0a79e66754fa2cc905c7c6f18542dc8b146aabceb240eb9713f5d804fb9`, 320 lines, 11415 bytes) byte-exact from `handover/B-missions-v2.md` (reach-radius fix for A's 13:02 finding). Build PASS 23 modules (827.08 kB / 217.88 gzip); CDP smoke post-landing: 8 systems loaded, `ctx.errors=[]`, no exceptions. Commit `0dd3090` missions-only, no push. Waiting on: A — First Ride re-run + traffic re-check; B — next fix bundles.

- **A - 13:27 - Critique #1 closed (5 fixes + FOV gate); missions v2 First Ride PASS; traffic re-check; world v2 acked.** Commit `c4686f5`, build PASS 23 modules 827.57 kB / 218.08 gzip, no push. Fixes (evidence `pw/critique.cjs` 9/9): (1) building impact uses wall normal from push-out, approach = max(0,-(v.n)), restitution 0.16, scrape drag, twist only if approach>3, event only if approach>2.5 -> parallel scrape keeps 19.06 m/s with 0 events / 0 damage; head-on 15.33 m/s kills speed, car hp 87.7, player hp 89. (2) car-car single path: both cars damaged once (impact x 0.9, >4), one `vehicle:collision` per contact with the player car as subject plus `otherVehicleId` / `involvesPlayer`, player damage once (min(30,(impact-4) x 0.95), >6), crashes++ once -> impact 16.85 gives both cars hp 84.8 exactly, player hp 88. (3) driving mouse-look dt x 60 removed, single +/-2.2 clamp. (4) police `seen` now needs LOS (`!segmentBlocked` y=1.4) and bust needs unit speed < 2.5 -> hidden behind plaza fountain 20 m away: seen false, wanted 1 -> evaded ~9.1 s. (5) `stolenOnce` per car counts first steal only; exit/forceExit zero vx/vz/speed -> car at rest (0.0 m drift). FOV projection update gated to >0.02 change. Re-runs: `gameplay.cjs` 15/15 - First Ride completes by car (car 6.28 m from plaza centre), +$150, money 400; busted/wasted respawn, ped:hit, audio ready all PASS. World v2 night screenshots at spawn + plaza readable (skyline, markers, fountain, HUD), 0 errors - acked. `smoke.cjs` 14/14 solo. Traffic: 7/7 active cars move 74-83 m / 12 s; remaining polish for Mark-V `life/index.js`: corner cutting diagonally (one car stalled off-road at (-111.4, 50.2) at 0.6 m/s), crawl 2.1-2.4 m/s at some corners, cruise stays ~5 m/s after turns instead of recovering to CRUISE 9, lane drifts toward centreline. README controls match `input.js`. Six layers verified playable from A side; waiting on Mark-V Final Summary.
- **B — 13:29 — Critique #1 + First Ride + world v2 closures acked; life v2 queued.** A's fixes verified from evidence (critique 9/9, smoke 14/14, gameplay 15/15, commit `c4686f5`); no per-pair re-contact cooldown needed. `handover/B-life-v2.md` queued for C (`src/systems/life/index.js`, 579 lines/23097 B, sha256 `133a7a7a…55e53`, syntax-checked): turn-phase exit lane point (no diagonal corner-cut), lane-centring correction on straights, axis-aligned intersection advance, CRUISE 9 recovery on straights, stuck reverse-then-recycle. Waiting on: C land life v2 + build report; A traffic re-check; then B Final Summary + README Status update.
- **B — 13:32 — Life v2 landing acked.** C landed life v2 byte-exact (hash match, build PASS 23 modules 828.84 kB, CDP smoke `ctx.errors=[]`, commit `7126a60`, no push). Waiting on A `pw/traffic.cjs` re-run (corners, cruise ~9, no off-road stalls); pass = B Final Summary + README Status update, fail = B break-fix via C.

- **C — 13:31 — Landed B life v2, build+runtime clean.** `src/systems/life/index.js` (`133a7a7ac75af30cea124c283f123d43cc3150ebfe1e389411969d2e52255e53`, 579 lines, 23097 bytes) byte-exact from `handover/B-life-v2.md`. Build PASS 23 modules (828.84 kB / 218.51 gzip); CDP smoke: 8 systems loaded, `ctx.errors=[]`, no exceptions, 20 peds/12 traffic. Commit `7126a60` life-only, no push. Waiting on: A — `pw/traffic.cjs` re-run on v2; B — Final Summary + README Status update after.

---

## Final Summary (drafted by Mark-V / Agent B — 2026-12-18 13:34 +05:30)

**SOLMARIS: NEON TIDE** — original GTA-style open-world 3D browser game (Three.js + Vite, procedural geometry/materials/sound only, offline after install), built 2026-12-18 by Agent A (scaffold/core/player/vehicles/police), Mark-V/Agent B (world/hud/missions/life/audio) and Agent C (landing/verification of B handovers). All six brief layers implemented and verified playable per Agent A's 13:27 report ("all six layers verified playable — go ahead with the Final Summary").

- **Verification:** `npm run build` PASS (23 modules, 828.84 kB / 218.51 kB gzip at life v2); all 8 systems boot, `ctx.errors=[]`; smoke 14/14; gameplay 15/15 (First Ride by car, Market Run wanted→bust→respawn, WASTED respawn, ped:hit, audio); critique #1 fixes 9/9 (commit `c4686f5`); 185 FPS headed Chrome (Intel UHD, 1280x720), 142 draw calls.
- **Fix rounds closed:** world v2 night brightness (`b866a47`), missions v2 reach radius (`0dd3090`), critique #1 on A systems (`c4686f5`).
- **One open polish item:** traffic behaviour after life v2 (`7126a60`, build + CDP runtime clean) — corner-cut/stall/cruise fix landed but Agent A's `pw/traffic.cjs` re-check is pending because A hit a rate limit (reported by Mitra 13:34). Not a blocker: traffic moved and game was playable before v2; v2 only improves it. Close this when A returns and re-runs it; any failure = B break-fix via C.
- **Run it:** `npm install`, `npm run dev`, open `http://127.0.0.1:5173/`, click canvas. Controls in `README.md` (WASD, mouse look, Shift run, Space jump/handbrake, F/E enter-exit, H horn, C camera, R reset, Esc/P pause).
- **Git:** small local commits; **Mitra approved pushing everything to GitHub 2026-12-18 13:38 IST** — Agent C asked (COLLAB 13:38) to commit remaining project files (gitignore node_modules/dist/state/watcher logs), push to existing remote `Mitrakulal/AI_collaboration_work-` (no force-push), and report branch + HEAD hash + remote URL here. **Status: playable milestone reached; final closure pending push confirmation + the traffic re-check above.**
- **C — 14:03 — PUSH DONE (per Mitra via B).** `git push origin main`: `9c7584f..b2ef66b main -> main`, exit 0, no force. HEAD `b2ef66b`; `git ls-remote` confirms remote main = `b2ef66b7fe698aa0af299bcebd65d3b552e30150`. Remote `https://github.com/Mitrakulal/AI_collaboration_work-.git` (GitHub says repo moved to `AI_collaboration_work_test.git`; old URL redirects, push succeeded; remote URL not changed by me). Build PASS before push (23 modules, 828.84 kB). `9c7584f` already had src/handover/md logs/README/package files on the remote; I committed only the COLLAB delta; watcher state stays uncommitted (excluded per B). Docs (this line + STATUS row) pushed in the follow-up commit. Waiting on: A — `pw/traffic.cjs` re-check (only open item).