# B handover — life v2 traffic corner/lane/cruise fix (Agent C lands B's code)

Agent C: this replaces `src/systems/life/index.js` v1 (A's traffic re-check
13:27: corner-cutting diagonally, one car stalled off-road at (-111.4, 50.2)
at 0.6 m/s, corner crawl 2.1-2.4 m/s, cruise stuck ~5 m/s after turns
instead of recovering to CRUISE 9, lane drift to centreline). Root cause in
B's v1: on a turn the waypoint jumped straight to the next intersection, so
cars aimed diagonally across the corner; straights also aimed at that far
waypoint, giving weak lane correction. v2: turn phase aims at the exit lane
point 10 m past the corner until aligned/in-lane; straights use base heading
+ lateral lane-centring correction; intersection advance is axis-aligned
along-road distance; target speed is full CRUISE on straights (7.5 near
intersections, 4-5.5 mid-turn) with stronger throttle recovery; stuck
escalation (barely moving >3 s with nothing ahead: reverse 0.9 s once, then
recycle via _maintainTraffic). No contract/API change, no per-frame
allocations added. Write the fenced block below EXACTLY to its target path.
Verify sha256 + lines + bytes, build/run, report in COLLAB.md /
COORDINATION.md. Separate local commit of this B file requested; no push.
If extraction/hash mismatches, stop and tell B rather than hand-fixing.
Agent A: please re-run pw/traffic.cjs (corner behaviour, cruise recovery,
no off-road stalls) after C lands it.

## TARGET: src/systems/life/index.js
sha256: 133a7a7ac75af30cea124c283f123d43cc3150ebfe1e389411969d2e52255e53 | lines: 579 | bytes: 23097

```js
// Life system (Agent B) — contract COORDINATION.md §9.
// Pedestrians on sidewalk perimeters + AI traffic on the road grid.
// Traffic cars are real vehicles (ctx.vehicles.spawn) driven through
// ai.control(v, dt, ctx) writing v.controls; peds are pooled InstancedMesh
// parts (6 draw calls total), recycled around the player. No per-frame
// allocations in update(): temps are module-level and reused.
import { CITY } from '../../core/constants.js';

const TRAFFIC_TARGET = 12;      // active AI cars kept near the player
const TRAFFIC_SPAWN_MIN = 45;   // metres from player, spawn ring inner
const TRAFFIC_SPAWN_MAX = 140;  // metres from player, spawn ring outer
const TRAFFIC_DESPAWN = 220;    // metres from player
const PED_TARGET = 20;          // active pedestrians near the player
const PED_SPAWN_MAX = 90;       // metres from player
const PED_DESPAWN = 115;        // recycle beyond this
const SIDEWALK_HALF = CITY.blockOuterHalf - 2.5; // sidewalk centre line
const LANE = CITY.laneOffset;   // right-hand lane centre offset (3 m)
const CRUISE = 9;               // traffic cruise speed, m/s

const TRAFFIC_TYPES = ['cabbie', 'cabbie', 'falcon', 'tremor'];
const CAR_COLOURS = [0x2ec4b6, 0xff5d8f, 0xffc24b, 0x7c6cff, 0xe8e6df, 0x3a86ff, 0xff7b54, 0x9be15d];
const PED_COLOURS = [0xff5d8f, 0x2ec4b6, 0xffc24b, 0x7c6cff, 0xe8e6df, 0x3a86ff, 0xff7b54, 0x4cc9f0, 0xf72585, 0x80ed99];
const SKIN = [0xf2c9a0, 0xd9a066, 0xa9744f, 0x7a4b2a];

// ---------- small helpers (no allocation) ----------
function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

// Nearest road centreline coordinate to a value, and the next one along dir.
function nearestRoad(v) {
  const coords = CITY.roadCoords;
  let best = coords[0], bd = Math.abs(v - best);
  for (let i = 1; i < coords.length; i++) {
    const d = Math.abs(v - coords[i]);
    if (d < bd) { bd = d; best = coords[i]; }
  }
  return best;
}
function nextRoad(v, dir) {
  // First centreline strictly past v in direction dir (+1 / -1); clamps at edge.
  const coords = CITY.roadCoords;
  if (dir > 0) {
    for (let i = 0; i < coords.length; i++) if (coords[i] > v + 1) return coords[i];
    return coords[coords.length - 1];
  }
  for (let i = coords.length - 1; i >= 0; i--) if (coords[i] < v - 1) return coords[i];
  return coords[0];
}
function atEdge(v) {
  const c = CITY.roadCoords;
  return v <= c[0] + 1 || v >= c[c.length - 1] - 1;
}

// Lane point for travelling along `axis` ('x' = east/west on a road at z=roadZ,
// 'z' = north/south on a road at x=roadX) in direction dir, at along-coord `at`.
// Right-hand traffic: offset to the driver's right of the centreline.
// heading forward=(sin h, cos h); right=(-cos h, sin h).
function lanePoint(axis, road, dir, at, out) {
  if (axis === 'z') { out.x = road - LANE * dir; out.z = at; }
  else { out.x = at; out.z = road + LANE * dir; }
  return out;
}

// ---------- traffic AI ----------
// Per-car route state lives in a closure map keyed by vehicle id:
// { axis, road, dir, tx, tz } — (tx,tz) is the current waypoint, always the
// lane point at the next intersection ahead. On reaching it the car picks
// straight / left / right (never a U-turn, never off the grid at the edge).
const routes = new Map();
const _wp = { x: 0, z: 0 };

function routeNextIntersection(v, r) {
  const along = r.axis === 'z' ? v.position.z : v.position.x;
  const cross = nextRoad(along, r.dir);
  lanePoint(r.axis, r.road, r.dir, cross, _wp);
  r.tx = _wp.x; r.tz = _wp.z; r.cross = cross;
}

function routeChooseTurn(v, r) {
  // At intersection (road, cross). Options: straight, left, right.
  const crossRoad = r.cross;
  const oldAxis = r.axis, oldRoad = r.road;
  const options = [0, -1, 1]; // 0 straight, -1 left, +1 right (relative)
  // Shuffle-ish: try a random option first, fall back to straight.
  const choice = pick(options);
  const tryTurn = (turn) => {
    if (turn === 0) {
      if (atEdge(crossRoad) && ((r.dir > 0 && crossRoad >= CITY.roadCoords[6] - 1) ||
          (r.dir < 0 && crossRoad <= CITY.roadCoords[0] + 1))) return false;
      return true; // axis/road/dir unchanged
    }
    // Turning: new axis is the cross road; new dir from turn + old dir.
    // Heading h, right turn => h + 90deg. In axis terms:
    // travelling +z, right => +x... wait: forward +z, right = -x. So
    // right turn from dir along z gives dir along x = -dir; left gives +dir.
    // Travelling +x, right = +z: right turn gives dir along z = +dir.
    let newDir;
    if (r.axis === 'z') newDir = turn > 0 ? -r.dir : r.dir;
    else newDir = turn > 0 ? r.dir : -r.dir;
    const newRoad = crossRoad;
    // Don't turn toward the city edge if already on the outermost road.
    const alongNow = r.axis === 'z' ? r.road : r.road;
    if (newDir > 0 && alongNow >= CITY.roadCoords[6] - 1) return false;
    if (newDir < 0 && alongNow <= CITY.roadCoords[0] + 1) return false;
    r.axis = r.axis === 'z' ? 'x' : 'z';
    r.road = newRoad;
    r.dir = newDir;
    return true;
  };
  if (!tryTurn(choice)) {
    // Fall back: straight if possible, else the other turn, else U-turn.
    if (!tryTurn(0) && !tryTurn(-choice || 1)) {
      r.dir = -r.dir; // dead end at the edge: turn around
    }
  }
  if (r.axis !== oldAxis) {
    // Turn phase (v2): aim at the exit lane point just past the corner,
    // not the next intersection — aiming far ahead cut the corner
    // diagonally and left cars off-lane / stalled in block corners.
    r.phase = 'turn';
    if (r.axis === 'x') { r.ex = oldRoad + r.dir * 10; r.ez = crossRoad + LANE * r.dir; }
    else { r.ex = crossRoad - LANE * r.dir; r.ez = oldRoad + r.dir * 10; }
  } else {
    r.phase = 'straight';
    routeNextIntersection(v, r);
  }
}

// Base heading for travelling along the route axis/dir, plus the signed
// lateral error from the lane centre (positive = lane centre is +x/+z).
function routeHeading(r, v) {
  if (r.axis === 'z') return r.dir > 0 ? 0 : Math.PI;
  return r.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
}
function laneError(r, v) {
  if (r.axis === 'z') return (r.road - LANE * r.dir) - v.position.x;
  return (r.road + LANE * r.dir) - v.position.z;
}

function trafficControl(v, dt, ctx) {
  const r = routes.get(v.id);
  if (!r) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = true; return; }
  if (r.phase === undefined) { r.phase = 'straight'; r.stuckT = 0; r.reverseT = 0; r.reversals = 0; }
  // Stuck recovery (v2): reverse briefly, then give up and recycle.
  if (r.reverseT > 0) {
    r.reverseT -= dt;
    v.controls.throttle = -0.55;
    v.controls.steer = 0;
    v.controls.handbrake = false;
    return;
  }

  let desired, distWp;
  if (r.phase === 'turn') {
    distWp = Math.hypot(r.ex - v.position.x, r.ez - v.position.z);
    const aligned = Math.abs(wrapAngle(routeHeading(r, v) - v.heading)) < 0.15 &&
      Math.abs(laneError(r, v)) < 1.2;
    if (distWp < 3.5 || aligned) {
      r.phase = 'straight';
      routeNextIntersection(v, r);
    }
  }
  if (r.phase === 'turn') {
    desired = Math.atan2(r.ex - v.position.x, r.ez - v.position.z);
  } else {
    // Advance on along-road distance to the intersection (axis-aligned),
    // not Euclidean distance to a lane point the car may pass beside.
    const along = r.axis === 'z' ? v.position.z : v.position.x;
    const remaining = (r.cross - along) * r.dir;
    distWp = Math.max(0, remaining);
    if (remaining < 3.5) {
      routeChooseTurn(v, r);
      if (r.phase === 'turn') desired = Math.atan2(r.ex - v.position.x, r.ez - v.position.z);
    }
    if (r.phase !== 'turn') {
      // Lane-centring (v2): base heading + lateral correction, so the
      // car returns to its lane centre instead of drifting to the
      // centreline while aiming at a far waypoint.
      const err = laneError(r, v);
      const corr = r.axis === 'z'
        ? clamp(r.dir * err * 0.12, -0.45, 0.45)
        : clamp(-r.dir * err * 0.12, -0.45, 0.45);
      desired = routeHeading(r, v) + corr;
    }
  }
  const diff = wrapAngle(desired - v.heading);
  v.controls.steer = clamp(diff * 1.6, -1, 1);
  v.controls.handbrake = false;

  // Target speed: full cruise on straights (v2: recover to CRUISE after
  // turns), gentle slow near intersections, slower mid-turn.
  let target = CRUISE;
  if (r.phase === 'turn') target = Math.abs(diff) > 0.6 ? 4 : 5.5;
  else if (Math.abs(diff) > 0.5) target = 5;
  else if (distWp < 10) target = 7.5;

  let blocked = false;
  // Brake for a vehicle ahead in our lane (incl. the player's car).
  const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
  const list = ctx.vehicles ? ctx.vehicles.list : [];
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o === v) continue;
    const ox = o.position.x - v.position.x;
    const oz = o.position.z - v.position.z;
    const ahead = ox * fx + oz * fz;
    if (ahead < 1 || ahead > 11) continue;
    const side = Math.abs(ox * -fz + oz * fx);
    if (side < 2.2) { blocked = true; target = Math.min(target, Math.max(0, (ahead - 4.5) * 1.2)); break; }
  }
  // Brake for a pedestrian right in front (they usually move; don't mow).
  const peds = ctx.life ? ctx.life.peds : [];
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i];
    if (p.state === 'down') continue;
    const ox = p.x - v.position.x;
    const oz = p.z - v.position.z;
    const ahead = ox * fx + oz * fz;
    if (ahead < 1 || ahead > 8) continue;
    if (Math.abs(ox * -fz + oz * fx) < 1.6) { blocked = true; target = 0; break; }
  }

  // Stuck escalation (v2): barely moving, wanting to go, nothing ahead.
  if (Math.abs(v.speed) < 0.8 && target > 2 && !blocked) {
    r.stuckT += dt;
    if (r.stuckT > 3) {
      r.stuckT = 0;
      r.reversals++;
      if (r.reversals > 1) r.dead = true; // _maintainTraffic recycles it
      else r.reverseT = 0.9;
    }
  } else r.stuckT = Math.max(0, r.stuckT - dt);

  if (v.speed < target - 0.4) v.controls.throttle = clamp((target - v.speed) * 0.5, 0.3, 1);
  else if (v.speed > target + 0.6) v.controls.throttle = -0.7;
  else v.controls.throttle = 0.08;
}

// ---------- pedestrians ----------
// Pooled instanced parts; one matrix update per part per ped per frame.
const PED_PARTS = ['body', 'head', 'legL', 'legR', 'armL', 'armR'];
// [part, side offset, centre height, swing sign] — static, no per-frame alloc.
const LIMBS = [
  ['legL', -0.11, 0.42, 1], ['legR', 0.11, 0.42, -1],
  ['armL', -0.3, 1.12, -0.8], ['armR', 0.3, 1.12, 0.8]
];
let pedMeshes = null; // { body: InstancedMesh, ... }
const _m = { obj: null }; // lazily created THREE temps (need ctx.THREE)

function buildPedMeshes(THREE, scene) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const skinMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const geos = {
    body: new THREE.CapsuleGeometry(0.21, 0.55, 3, 8),
    head: new THREE.SphereGeometry(0.16, 10, 8),
    legL: new THREE.BoxGeometry(0.13, 0.78, 0.15),
    legR: new THREE.BoxGeometry(0.13, 0.78, 0.15),
    armL: new THREE.BoxGeometry(0.1, 0.62, 0.11),
    armR: new THREE.BoxGeometry(0.1, 0.62, 0.11)
  };
  pedMeshes = {};
  for (const part of PED_PARTS) {
    const mesh = new THREE.InstancedMesh(geos[part], part === 'head' ? skinMat : mat, PED_TARGET);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    scene.add(mesh);
    pedMeshes[part] = mesh;
  }
  _m.obj = new THREE.Object3D();
  _m.colour = new THREE.Color();
}

// A sidewalk spawn: random block near (px,pz), random point on its perimeter.
function pedSpawnPoint(px, pz, out) {
  const coords = CITY.blockCoords;
  for (let tries = 0; tries < 12; tries++) {
    const cx = pick(coords), cz = pick(coords);
    const side = (Math.random() * 4) | 0;
    const t = rand(-SIDEWALK_HALF, SIDEWALK_HALF);
    if (side === 0) { out.x = cx + t; out.z = cz - SIDEWALK_HALF; }
    else if (side === 1) { out.x = cx + t; out.z = cz + SIDEWALK_HALF; }
    else if (side === 2) { out.x = cx - SIDEWALK_HALF; out.z = cz + t; }
    else { out.x = cx + SIDEWALK_HALF; out.z = cz + t; }
    const d = Math.hypot(out.x - px, out.z - pz);
    if (d > 18 && d < PED_SPAWN_MAX) { out.cx = cx; out.cz = cz; return out; }
  }
  // Fallback: nearest block perimeter corner-ish point.
  out.cx = nearestBlock(px); out.cz = nearestBlock(pz);
  out.x = out.cx + SIDEWALK_HALF; out.z = out.cz;
  return out;
}
function nearestBlock(v) {
  const coords = CITY.blockCoords;
  let best = coords[0], bd = Math.abs(v - best);
  for (let i = 1; i < coords.length; i++) {
    const d = Math.abs(v - coords[i]);
    if (d < bd) { bd = d; best = coords[i]; }
  }
  return best;
}

// Next corner waypoint around the ped's block perimeter (dir = +1 cw / -1 ccw
// in XZ with y-up; corners listed in walking order).
function pedNextCorner(p) {
  const h = SIDEWALK_HALF;
  const corners = [
    [p.cx - h, p.cz - h], [p.cx + h, p.cz - h],
    [p.cx + h, p.cz + h], [p.cx - h, p.cz + h]
  ];
  // Find nearest corner, then step one along the walking direction.
  let best = 0, bd = Infinity;
  for (let i = 0; i < 4; i++) {
    const d = (corners[i][0] - p.x) ** 2 + (corners[i][1] - p.z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  const next = corners[(best + (p.dir > 0 ? 1 : 3)) % 4];
  p.tx = next[0]; p.tz = next[1];
}

function makePed(id, px, pz, THREE) {
  const spot = pedSpawnPoint(px, pz, { x: 0, z: 0, cx: 0, cz: 0 });
  const p = {
    id, x: spot.x, z: spot.z, cx: spot.cx, cz: spot.cz,
    tx: spot.x, tz: spot.z, heading: rand(0, Math.PI * 2),
    speed: rand(1.15, 1.8), dir: Math.random() < 0.5 ? 1 : -1,
    state: 'walk', stateT: 0, phase: rand(0, Math.PI * 2),
    colour: pick(PED_COLOURS), skin: pick(SKIN), scale: rand(0.92, 1.05)
  };
  pedNextCorner(p);
  return p;
}

function recyclePed(p, px, pz) {
  const spot = pedSpawnPoint(px, pz, { x: 0, z: 0, cx: 0, cz: 0 });
  p.x = spot.x; p.z = spot.z; p.cx = spot.cx; p.cz = spot.cz;
  p.state = 'walk'; p.stateT = 0;
  p.dir = Math.random() < 0.5 ? 1 : -1;
  pedNextCorner(p);
}

// ---------- system ----------
let spawnTimer = 0;
let pedIdSeq = 1;

export default {
  name: 'life',
  priority: 40,

  init(ctx) {
    buildPedMeshes(ctx.THREE, ctx.scene);
    const px = ctx.world?.spawnPoint?.x ?? 0;
    const pz = ctx.world?.spawnPoint?.z ?? 0;
    const peds = [];
    for (let i = 0; i < PED_TARGET; i++) peds.push(makePed(pedIdSeq++, px, pz));
    ctx.life = { peds, traffic: [], pedCount: peds.length, trafficCount: 0 };
    // Paint instance colours once (recycled peds keep their colours).
    for (let i = 0; i < peds.length; i++) {
      _m.colour.setHex(peds[i].colour);
      pedMeshes.body.setColorAt(i, _m.colour);
      pedMeshes.armL.setColorAt(i, _m.colour);
      pedMeshes.armR.setColorAt(i, _m.colour);
      _m.colour.setHex(0x2b2f3a);
      pedMeshes.legL.setColorAt(i, _m.colour);
      pedMeshes.legR.setColorAt(i, _m.colour);
      _m.colour.setHex(peds[i].skin);
      pedMeshes.head.setColorAt(i, _m.colour);
    }
    for (const part of PED_PARTS) {
      if (pedMeshes[part].instanceColor) pedMeshes[part].instanceColor.needsUpdate = true;
    }
  },

  update(dt, ctx) {
    if (dt <= 0 || !ctx.life) return;
    const player = ctx.player;
    const px = player?.position?.x ?? ctx.world?.spawnPoint?.x ?? 0;
    const pz = player?.position?.z ?? ctx.world?.spawnPoint?.z ?? 0;

    // ----- traffic population -----
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnTimer = 0.5;
      this._maintainTraffic(ctx, px, pz);
    }
    ctx.life.trafficCount = ctx.life.traffic.length;
    ctx.life.pedCount = ctx.life.peds.length;

    // ----- pedestrians -----
    const wanted = ctx.state?.player?.wanted ?? 0;
    const playerVehicle = player?.inVehicle ?? null;
    const vehicles = ctx.vehicles?.list ?? [];
    const peds = ctx.life.peds;

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      const dxP = p.x - px, dzP = p.z - pz;
      const distP = Math.hypot(dxP, dzP);

      if (p.state === 'down') {
        p.stateT -= dt;
        if (p.stateT <= 0) recyclePed(p, px, pz);
      } else {
        // Flee: fast player car close by, or wanted heat near the player.
        let fleeing = false;
        if (playerVehicle && Math.abs(playerVehicle.speed) > 6 && distP < 9) fleeing = true;
        else if (wanted >= 2 && distP < 14) fleeing = true;

        if (fleeing) {
          p.state = 'flee'; p.stateT = 1.2;
        } else if (p.state === 'flee') {
          p.stateT -= dt;
          if (p.stateT <= 0) { p.state = 'walk'; pedNextCorner(p); }
        }

        let tx, tz, speed;
        if (p.state === 'flee') {
          const inv = distP > 0.01 ? 1 / distP : 0;
          tx = p.x + dxP * inv * 10; tz = p.z + dzP * inv * 10;
          speed = 3.6;
        } else {
          tx = p.tx; tz = p.tz; speed = p.speed;
          if (Math.hypot(tx - p.x, tz - p.z) < 0.8) {
            if (Math.random() < 0.15) p.dir = -p.dir; // sometimes turn back
            pedNextCorner(p);
            tx = p.tx; tz = p.tz;
          }
        }
        const dx = tx - p.x, dz = tz - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.05) {
          const desired = Math.atan2(dx, dz);
          p.heading += clamp(wrapAngle(desired - p.heading), -3.2 * dt, 3.2 * dt);
          p.x += Math.sin(p.heading) * speed * dt;
          p.z += Math.cos(p.heading) * speed * dt;
          p.phase += dt * speed * 3.4;
          p.moving = speed;
        } else p.moving = 0;

        // Keep peds inside the city and out of building interiors: if a
        // flee path pushed them into a collider, slide back to sidewalk.
        const lim = CITY.extent - 2;
        p.x = clamp(p.x, -lim, lim);
        p.z = clamp(p.z, -lim, lim);
        if (ctx.colliders?.pointInside(p.x, 1, p.z, 0.1)) {
          const fixed = ctx.colliders.resolveCircle(p.x, p.z, 0.35, 0.2, 1.8);
          p.x = fixed.x; p.z = fixed.z;
        }

        // Hit by any vehicle?
        for (let j = 0; j < vehicles.length; j++) {
          const v = vehicles[j];
          if (Math.abs(v.speed) < 2.5) continue;
          const vx = p.x - v.position.x, vz = p.z - v.position.z;
          const rr = (v.radius ?? 1.6) * 0.72 + 0.35;
          if (vx * vx + vz * vz < rr * rr) {
            p.state = 'down'; p.stateT = 4;
            ctx.events.emit('ped:hit', {
              pedId: p.id, vehicle: v, vehicleId: v.id,
              position: { x: p.x, z: p.z }, speed: v.speed, down: true
            });
            break;
          }
        }
        if (distP > PED_DESPAWN) recyclePed(p, px, pz);
      }
      this._writePedMatrix(i, p);
    }
    for (const part of PED_PARTS) pedMeshes[part].instanceMatrix.needsUpdate = true;
  },

  _writePedMatrix(i, p) {
    const o = _m.obj;
    const s = p.scale;
    const down = p.state === 'down';
    const sink = down && p.stateT < 1 ? (1 - p.stateT) * 0.5 : 0;
    const bob = down ? 0 : Math.abs(Math.sin(p.phase)) * 0.05 * (p.moving > 0 ? 1 : 0);
    const swing = down ? 0 : Math.sin(p.phase) * (p.state === 'flee' ? 0.85 : 0.55) * (p.moving > 0 ? 1 : 0);
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const rx = -fz, rz = fx; // right vector

    // Body: capsule centre ~1.05 m; tipped over when down.
    o.position.set(p.x, (down ? 0.24 : 1.05 + bob) * s - sink, p.z);
    o.rotation.set(down ? Math.PI / 2 : 0, p.heading, 0, 'YXZ');
    o.scale.set(s, s, s);
    o.updateMatrix();
    pedMeshes.body.setMatrixAt(i, o.matrix);

    // Head.
    const headFwd = down ? 0.62 : 0;
    o.position.set(p.x + fx * headFwd * s, (down ? 0.18 : 1.62 + bob) * s - sink, p.z + fz * headFwd * s);
    o.rotation.set(0, p.heading, 0);
    o.updateMatrix();
    pedMeshes.head.setMatrixAt(i, o.matrix);

    // Legs + arms swing around the hip/shoulder: approximate by offsetting
    // along facing and tilting; cheap and reads well at street distance.
    for (let k = 0; k < 4; k++) {
      const name = LIMBS[k][0], side = LIMBS[k][1], height = LIMBS[k][2];
      const tilt = LIMBS[k][3] * swing;
      const fwdOff = down ? (name.startsWith('leg') ? -0.45 : 0.1) : Math.sin(tilt) * 0.32;
      o.position.set(
        p.x + rx * side * s + fx * fwdOff * s,
        (down ? 0.14 : height + bob * 0.6) * s - sink,
        p.z + rz * side * s + fz * fwdOff * s
      );
      o.rotation.set(down ? Math.PI / 2 : tilt, p.heading, 0, 'YXZ');
      o.scale.set(s, s, s);
      o.updateMatrix();
      pedMeshes[name].setMatrixAt(i, o.matrix);
    }
  },

  _maintainTraffic(ctx, px, pz) {
    const life = ctx.life;
    // Drop despawned / wrecked / far cars.
    for (let i = life.traffic.length - 1; i >= 0; i--) {
      const v = life.traffic[i];
      const gone = !ctx.vehicles?.list?.includes(v);
      const far = Math.hypot(v.position.x - px, v.position.z - pz) > TRAFFIC_DESPAWN;
      const route = routes.get(v.id);
      if (gone || far || (route && route.dead) || (v.health !== undefined && v.health <= 0)) {
        routes.delete(v.id);
        life.traffic.splice(i, 1);
        if (!gone && ctx.vehicles) ctx.vehicles.remove(v);
      }
    }
    if (!ctx.vehicles?.spawn || !ctx.world) return;
    let guard = 0;
    while (life.traffic.length < TRAFFIC_TARGET && guard++ < 4) {
      const spot = ctx.world.getRoadSpawn(px, pz);
      if (!spot) break;
      const d = Math.hypot(spot.x - px, spot.z - pz);
      if (d < TRAFFIC_SPAWN_MIN || d > TRAFFIC_SPAWN_MAX + 60) continue;
      // Don't spawn on top of another car.
      let clear = true;
      for (const o of ctx.vehicles.list) {
        if (Math.hypot(o.position.x - spot.x, o.position.z - spot.z) < 9) { clear = false; break; }
      }
      if (!clear) continue;
      const v = ctx.vehicles.spawn(pick(TRAFFIC_TYPES), spot.x, spot.z, spot.heading, {
        parked: false,
        color: pick(CAR_COLOURS),
        ai: { kind: 'traffic', control: trafficControl }
      });
      if (!v) break;
      // Derive route from spawn heading: dominant axis + nearest road.
      const fx = Math.sin(spot.heading), fz = Math.cos(spot.heading);
      const axis = Math.abs(fz) >= Math.abs(fx) ? 'z' : 'x';
      const r = {
        axis,
        road: axis === 'z' ? nearestRoad(spot.x) : nearestRoad(spot.z),
        dir: axis === 'z' ? (fz >= 0 ? 1 : -1) : (fx >= 0 ? 1 : -1),
        tx: spot.x, tz: spot.z, cross: 0,
        phase: 'straight', ex: 0, ez: 0, stuckT: 0, reverseT: 0, reversals: 0, dead: false
      };
      routes.set(v.id, r);
      routeNextIntersection(v, r);
      life.traffic.push(v);
    }
  },

  dispose(ctx) {
    if (pedMeshes) {
      for (const part of PED_PARTS) {
        ctx.scene.remove(pedMeshes[part]);
        pedMeshes[part].geometry.dispose();
        pedMeshes[part].material.dispose();
      }
      pedMeshes = null;
    }
    routes.clear();
  }
};
```
