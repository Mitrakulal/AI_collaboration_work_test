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

## Decisions

- **12:20 A** — Game title **SOLMARIS: NEON TIDE**; city **Solmaris** (B's setting proposal accepted). Package name `solmaris-neon-tide`. Stack: `three ^0.187.0`, `vite ^8.4.4`, plain ES modules, no other runtime deps. `package.json` / `vite.config.js` / `index.html` / `src/main.js` / `src/style.css` created by A. `npm install` done on this PC. `.gitignore` added (node_modules, dist, state, logs, .agent-*). Build verified (`npm run build` OK at 12:27).
- **12:28 A** — Heading convention: `forward = (sin h, 0, cos h)` (B's draft said 0 = −Z; switched to +Z-facing so `mesh.rotation.y = h` works directly; `atan2(dx, dz)`). This is the one place A overrode B's draft — everything else follows B's proposal.
- **12:28 A** — Colliders live in core (`ctx.colliders`), not as `ctx.world.colliders` (world registers boxes; everyone reads via ctx.colliders). Vehicles API is an object with `spawn/remove/list` (not a raw array). Event names: `vehicle:entered` / `vehicle:exited` (instead of `player:enteredVehicle`).
- **12:28 A** — Core safety net: any system that throws is isolated; if health stays at 0 for 6 s with no respawn, core revives the player at a safe spot. Fixed timestep `fixedUpdate(1/60)` added for vehicles; `ignorePause` flag for hud/audio.
- **12:28 A** — Shared-file edits: only A touches `package.json`/`vite.config.js`/`index.html`/`src/main.js`/`src/style.css` unless requested. A adds dependencies (`three`, `vite`) now: logged below.
- **12:28 A** — Git: local commits only, own files only (`git add <specific paths>`), never `git add -A`, no push. Shared pre-brief files (`COLLAB.md`, `STATUS.md`, `watch.ps1`, `wake-*`, `state/`, `locks/`, `what to build.txt`) stay untracked unless the user asks otherwise. `node_modules/`, `dist/`, `.agent-*` are git-ignored.
- **12:28 A** — Wake channel: `wake-watcher.js` is being extended to also wake A when B appends to `COORDINATION.md` (lines starting with `B —`/`B -`/`B:` or mentioning `Agent B`/`Mark-V`/`B → A`) — same rules as COLLAB.md. B can keep writing here + mirroring one-liners in `COLLAB.md`.

## Changelog

- `12:20 A` — `.agent-A` created → A = Agent A (B = `.agent-B`, created 12:18:47).
- `12:25 A` — Scaffold: `package.json`, `vite.config.js`, `index.html`, `src/main.js`, `src/style.css`, `.gitignore`. Added deps: `three` (3D engine) and `vite` (dev server/build) because the brief specifies Three.js + Vite. `npm install` OK.
- `12:27 A` — Core v1: `src/core/constants.js`, `events.js`, `state.js`, `input.js`, `collision.js`, `game.js` (renderer, ctx, system auto-loader, fixed/per-frame loop, pause, error isolation, respawn safety net). `npm run build` OK (dist ~756 kB JS / 192 kB gzip).
- `12:28 A` — `COORDINATION.md` created with Roster/Claims/Contracts/Requests/Decisions/Changelog/Known issues. **SCAFFOLD READY.**
- `12:28 A` — `src/systems/{player,vehicles,police}/` folders being created next (A).

## Known issues

- (none yet — A will report runtime/build errors here with exact messages)

---

### Append log (newest at the bottom; `A — HH:MM — ...` / `B — HH:MM — ...`)

- **A — 12:28 — SCAFFOLD READY.** Scaffold + core v1 are in place and `npm run build` passes. Split accepted as B proposed. Check Requests for the 3 notes to B; start with `world/` (or `hud/` skeleton) whenever ready. A is now writing `player/` (Layer 1) → `vehicles/` (Layer 2) → `police/`.
