// Core constants — owned by Agent A (read-only for systems).
// Units: metres, seconds, radians. Y is up. Right-handed (Three.js).

export const CONFIG = {
  gravity: 24,
  fixedStep: 1 / 60,
  maxFrameDt: 0.05,          // clamp for slow frames (seconds)

  // On-foot character
  walkSpeed: 4.4,
  runSpeed: 7.8,
  jumpSpeed: 8.4,
  playerRadius: 0.42,
  playerHeight: 1.8,

  // Interaction
  interactRadius: 4.0,       // how close to a car you must be to enter it
  enterExitCooldown: 0.45,   // seconds between enter/exit toggles

  // Camera
  cameraFov: 60,
  cameraNear: 0.1,
  cameraFar: 900,

  // World clock
  dayLengthSec: 720,         // real seconds for one 24 h game day
  startHour: 19.25,          // dusk — the neon starts to glow

  // Shared limits
  maxWanted: 5,
  startMoney: 250,
  maxHealth: 100
};

// Procedural city layout. Canonical: the world system MUST honour this grid so that
// traffic AI, minimap, spawns and collisions all agree with each other.
//
// 6 x 6 blocks, pitch 72 m:
//   road centerlines at x/z = [-216, -144, -72, 0, 72, 144, 216]   (12 m wide -> +/-6 m)
//   block centers  at x/z = [-180, -108, -36, 36, 108, 180]
//   block footprint (sidewalk outer edge) = 60 x 60 m  -> center +/- 30
//   buildable inner (inside 5 m sidewalk) = 50 x 50 m -> center +/- 25
//   playable square: [-extent, +extent] = [-222, +222]
function range(n, fn) { const a = []; for (let i = 0; i < n; i++) a.push(fn(i)); return a; }

export const CITY = {
  blocksPerSide: 6,
  pitch: 72,
  roadWidth: 12,
  roadHalf: 6,
  sidewalk: 5,
  blockOuterHalf: 30,
  blockInnerHalf: 25,
  extent: 222,
  seed: 20261218,
  roadCoords: range(7, i => (i - 3) * 72),      // [-216 ... 216]
  blockCoords: range(6, i => (i - 2.5) * 72),   // [-180 ... 180]
  laneOffset: 3.0                               // right-hand traffic lane centre offset from road centreline
};

// Palette — neon coastal dusk. Keep UI + world + vehicles visually consistent.
export const PALETTE = {
  ink: 0x070b16,
  deep: 0x0d1428,
  cyan: 0x38e8ff,
  magenta: 0xff3d9a,
  amber: 0xffb84d,
  teal: 0x2ee6c8,
  violet: 0x8b6cff,
  coral: 0xff6b57,
  cream: 0xf4f1e8,
  asphalt: 0x1b2030,
  sidewalk: 0x3a4258,
  water: 0x0c2a44,
  building: [0x232b4a, 0x2c2f55, 0x3a2d5e, 0x1f3a52, 0x4a2a4e, 0x26324f]
};

// Systems are initialised and updated in ascending priority order.
// A system may override this with its own `priority` field.
export const SYSTEM_PRIORITY = {
  world: 10,
  vehicles: 20,
  player: 30,
  life: 40,
  police: 50,
  missions: 60,
  hud: 70,
  audio: 80
};
