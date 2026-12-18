// Police system — Agent A (wanted chase AI, road pursuit, bust, escape decay).
// Attaches ctx.police. See COORDINATION.md §10.
// Spawns VSPD Interceptor cruisers via ctx.vehicles.spawn('interceptor', ..., { police: true, ai: {...} }),
// follows the road grid toward the player (CITY.roadCoords), switches to direct pursuit when close,
// rams the player's car, busts an on-foot player that stays close, and decays the wanted level when
// the player has not been seen for a while.
import { CONFIG, CITY } from '../../core/constants.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lane = CITY.laneOffset;

function angleDelta(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Nearest intersection node for a world position.
function nearestNode(x, z) {
  const rc = CITY.roadCoords;
  let bx = rc[0], bz = rc[0], bdx = Infinity, bdz = Infinity;
  for (let i = 0; i < rc.length; i++) {
    const dx = Math.abs(rc[i] - x); if (dx < bdx) { bdx = dx; bx = rc[i]; }
    const dz = Math.abs(rc[i] - z); if (dz < bdz) { bdz = dz; bz = rc[i]; }
  }
  return { x: bx, z: bz };
}

// Lane-corrected waypoint near a node when arriving along edge direction (dx, dz) (unit vector).
function lanePoint(node, dirX, dirZ, ahead = 0) {
  // right vector of travel direction: right = (-cos h, 0, sin h) where h = atan2(dirX, dirZ)
  const rightX = -dirZ, rightZ = dirX;   // (-cos h, sin h) = (-dirZ, dirX)
  return { x: node.x + dirX * ahead + rightX * lane, z: node.z + dirZ * ahead + rightZ * lane };
}

export default {
  name: 'police',
  priority: 50,

  init(ctx) {
    const units = [];           // { vehicle, ai, roadMode, curNode, nextNode, stuckT, reverseT, deadT, hitCooldown, bustProgress, seen }
    let spawnCooldown = 0;
    let escapeTimer = 0;
    let bustedCooldown = 0;
    let lastChaseActive = false;
    let lastChaseCount = -1;
    let bustedThisFrame = false;

    function emitChase(force = false) {
      const active = units.length > 0 || ctx.state.player.wanted > 0;
      if (!force && active === lastChaseActive && units.length === lastChaseCount) return;
      lastChaseActive = active;
      lastChaseCount = units.length;
      ctx.events.emit('police:chase', { active, units: units.length });
    }

    // ---------------------------------------------------------------- spawn helpers
    function fallbackRoadSpawn(px, pz) {
      const rc = CITY.roadCoords;
      for (let attempt = 0; attempt < 6; attempt++) {
        const rx = rc[(Math.random() * rc.length) | 0];
        const rz = rc[(Math.random() * rc.length) | 0];
        const along = (Math.random() < 0.5 ? 1 : -1) * (50 + Math.random() * 80);
        if (Math.random() < 0.5) {
          // road along Z at x = rx, e.g. z = pz + along -> heading +Z or -Z
          const z = clamp(pz + along, -CITY.extent + 10, CITY.extent - 10);
          const h = along >= 0 ? 0 : Math.PI;
          return { x: rx - (h === 0 ? lane : -lane), z, heading: h };
        }
        const x = clamp(px + along, -CITY.extent + 10, CITY.extent - 10);
        const h = along >= 0 ? Math.PI / 2 : -Math.PI / 2;
        return { x, z: rz + (h === Math.PI / 2 ? lane : -lane), heading: h };
      }
      return { x: 0, z: 0, heading: 0 };
    }

    function pickSpawnPoint(px, pz) {
      let best = null, bestScore = -1;
      const world = ctx.world;
      for (let i = 0; i < 6; i++) {
        let sp = null;
        if (world && typeof world.getRoadSpawn === 'function') {
          try { sp = world.getRoadSpawn(px, pz, { minDist: 50, maxDist: 130 }); } catch (_) { sp = null; }
        }
        if (!sp || typeof sp.x !== 'number') sp = fallbackRoadSpawn(px, pz);
        const d = Math.hypot(sp.x - px, sp.z - pz);
        const score = d >= 45 && d <= 140 ? 1000 - d : d;
        if (score > bestScore) { bestScore = score; best = sp; }
        if (bestScore > 900) break;
      }
      return best;
    }

    // ---------------------------------------------------------------- AI controller
    function makeAI(unit) {
      return {
        kind: 'police',
        control(v, dt) {
          const player = ctx.player;
          const cs = ctx.state;
          if (!player || cs.player.health <= 0 || cs.player.wanted <= 0) {
            v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = v.speed > 2;
            return;
          }
          // target with a little lead when the player is driving
          const pv = player.inVehicle;
          let tx = player.position.x, tz = player.position.z;
          if (pv) { tx += (pv.vx || 0) * 0.4; tz += (pv.vz || 0) * 0.4; }
          const dx = tx - v.position.x, dz = tz - v.position.z;
          const dist = Math.hypot(dx, dz);

          // ---- stuck recovery
          if (unit.reverseT > 0) {
            unit.reverseT -= dt;
            v.controls.throttle = -1;
            v.controls.steer = unit.reverseSteer || 1;
            v.controls.handbrake = false;
            return;
          }
          if ((v.controls.throttle || 0) > 0.5 && Math.abs(v.speed) < 1.0) unit.stuckT += dt; else unit.stuckT = 0;
          if (unit.stuckT > 1.25) {
            unit.stuckT = 0;
            unit.reverseT = 1.05;
            unit.reverseSteer = Math.random() < 0.5 ? 1 : -1;
            return;
          }

          // ---- road mode vs direct pursuit: only go direct when close AND the way is not blocked
          // by buildings (line-of-sight in XZ at bonnet height), otherwise follow the road grid.
          const directRange = 44;
          let los = false;
          if (dist < directRange + 12) {
            los = !ctx.colliders.segmentBlocked(v.position.x, 1.2, v.position.z, tx, 1.2, tz, 0.35);
          }
          const wantDirect = dist < 13 || (dist < directRange && los);
          if (wantDirect) unit.roadMode = false;
          else if (unit.roadMode === false && (dist > directRange + 10 || !los)) unit.roadMode = true;
          if (Math.abs(dx) < 1 && Math.abs(dz) < 1) { v.controls.throttle = 0; return; }

          let wx = tx, wz = tz;
          let distToNode = Infinity;
          if (unit.roadMode) {
            // follow the grid: current node -> next node toward the player's node
            if (!unit.curNode || !unit.nextNode) {
              const seed = initialNodes({ x: v.position.x, z: v.position.z, heading: v.heading });
              unit.curNode = seed.curNode; unit.nextNode = seed.nextNode;
            }
            const nn = unit.nextNode;
            if (Math.hypot(v.position.x - nn.x, v.position.z - nn.z) < 6.2) {
              unit.curNode = nn;
              unit.nextNode = nextNodeToward(nn, tx, tz);
            }
            const a = unit.curNode, b = unit.nextNode;
            const ex = b.x - a.x, ez = b.z - a.z;
            const el = Math.hypot(ex, ez) || 1;
            const ux = ex / el, uz = ez / el;
            const wp = lanePoint(b, ux, uz, -2.0);     // lane point just before the next intersection
            wx = wp.x; wz = wp.z;
            distToNode = Math.hypot(b.x - v.position.x, b.z - v.position.z);
            // if the player is essentially at our current node and we can see them, go direct
            const pn = nearestNode(tx, tz);
            if (sameNode(a, pn) && dist < 90 && !ctx.colliders.segmentBlocked(v.position.x, 1.2, v.position.z, tx, 1.2, tz, 0.35)) {
              unit.roadMode = false; wx = tx; wz = tz;
            }
          }

          const adx = wx - v.position.x, adz = wz - v.position.z;
          const desiredHeading = Math.atan2(adx, adz);
          const err = angleDelta(v.heading, desiredHeading);
          const steer = clamp(-err * 2.3, -1, 1);

          // speed / throttle / handbrake
          let throttle = 1;
          let handbrake = false;
          if (!unit.roadMode) {
            const playerOnFoot = !player.inVehicle;
            if (playerOnFoot) {
              // pull up next to an on-foot suspect instead of running them over by accident
              const stopDist = (v.speed * v.speed) / (2 * 13) + 3.4;
              if (dist < 3.4) { throttle = v.speed > 1.2 ? -1 : 0; handbrake = Math.abs(v.speed) < 6; }
              else if (dist < stopDist) throttle = v.speed > 1.5 ? -1 : 0.4;
              else throttle = 1;
              if (Math.abs(err) > 1.6 && v.speed > 6) throttle = -0.8;
            } else {
              // ramming the player's car
              if (Math.abs(err) > 1.5 && v.speed > 8) throttle = -0.6;
              else if (Math.abs(err) > 0.9 && v.speed > 16) throttle = 0.4;
              else throttle = 1;
            }
          } else {
            // road following: slow down for intersections so the 90-degree turns fit the lanes
            // (turn radius ~ speed / steer rate; ~9.5 m/s keeps it around 5 m)
            const desired = distToNode < 30 ? 9.5 : 36;
            if (v.speed > desired + 1.5) throttle = -0.85;
            else if (v.speed > desired + 0.4) throttle = 0;
            else throttle = 1;
          }
          if (Math.abs(v.speed) > 32) throttle = Math.min(throttle, 0.2);

          v.controls.throttle = throttle;
          v.controls.steer = steer;
          v.controls.handbrake = handbrake;
        }
      };
    }

    function sameNode(a, b) { return a && b && a.x === b.x && a.z === b.z; }

    // Nodes for a freshly spawned car: the next intersection AHEAD along its heading, and the
    // intersection behind it (so curNode -> nextNode always points in the car's travel direction).
    function initialNodes(sp) {
      const rc = CITY.roadCoords;
      const nearestCoord = (v) => { let best = rc[0], bd = Infinity; for (let i = 0; i < rc.length; i++) { const d = Math.abs(rc[i] - v); if (d < bd) { bd = d; best = rc[i]; } } return best; };
      const ahead = (v, dir) => {
        if (dir > 0) { for (let i = 0; i < rc.length; i++) if (rc[i] >= v + 5) return rc[i]; return rc[rc.length - 1]; }
        for (let i = rc.length - 1; i >= 0; i--) if (rc[i] <= v - 5) return rc[i];
        return rc[0];
      };
      const hx = Math.sin(sp.heading), hz = Math.cos(sp.heading);
      if (Math.abs(hx) > Math.abs(hz)) {
        const dir = hx >= 0 ? 1 : -1;
        const z = nearestCoord(sp.z);
        const x = ahead(sp.x, dir);
        return { curNode: { x: x - dir * CITY.pitch, z }, nextNode: { x, z } };
      }
      const dir = hz >= 0 ? 1 : -1;
      const x = nearestCoord(sp.x);
      const z = ahead(sp.z, dir);
      return { curNode: { x, z: z - dir * CITY.pitch }, nextNode: { x, z } };
    }

    function nextNodeToward(node, tx, tz) {
      const step = CITY.pitch;
      const max = CITY.extent - 6;
      const goal = nearestNode(tx, tz);
      let dx = goal.x - node.x, dz = goal.z - node.z;
      if (dx === 0 && dz === 0) {
        // already at the player's intersection / continuous position: step toward the real position
        dx = tx - node.x; dz = tz - node.z;
      }
      if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) {
        const nx = node.x + Math.sign(dx) * step;
        if (nx >= -max && nx <= max) return { x: nx, z: node.z };
        return { x: node.x, z: node.z + (node.z + step <= max ? step : -step) };
      }
      if (dz !== 0) {
        const nz = node.z + Math.sign(dz) * step;
        if (nz >= -max && nz <= max) return { x: node.x, z: nz };
      }
      return { x: node.x + (node.x + step <= max ? step : -step), z: node.z };
    }

    // ---------------------------------------------------------------- spawn / despawn
    function spawnUnit() {
      const p = ctx.player ? ctx.player.position : { x: 0, z: 0 };
      const sp = pickSpawnPoint(p.x, p.z);
      const seed = initialNodes({ x: sp.x, z: sp.z, heading: sp.heading });
      const unit = {
        vehicle: null, ai: null, roadMode: true, curNode: seed.curNode, nextNode: seed.nextNode,
        stuckT: 0, reverseT: 0, deadT: 0, hitCooldown: 0, bustProgress: 0, seen: false
      };
      unit.ai = makeAI(unit);
      const v = ctx.vehicles.spawn('interceptor', sp.x, sp.z, sp.heading, { parked: false, police: true, ai: unit.ai });
      if (!v) return false;
      unit.vehicle = v;
      v.ai.unit = unit;
      units.push(unit);
      spawnCooldown = 2.6;
      return true;
    }

    function removeUnit(unit, index) {
      if (unit.vehicle && !unit.vehicle.removed) ctx.vehicles.remove(unit.vehicle);
      unit.removed = true;
      if (index === undefined) index = units.indexOf(unit);
      if (index >= 0) units.splice(index, 1);
    }

    function clearAll() {
      for (let i = units.length - 1; i >= 0; i--) removeUnit(units[i], i);
    }

    // ---------------------------------------------------------------- per-frame update
    function update(dt) {
      const cs = ctx.state;
      const wanted = cs.player.wanted;
      spawnCooldown -= dt; bustedCooldown -= dt; bustedThisFrame = false;

      // prune units whose vehicle was removed or destroyed long ago
      for (let i = units.length - 1; i >= 0; i--) {
        const u = units[i];
        const v = u.vehicle;
        if (!v || v.removed) { units.splice(i, 1); continue; }
        if (v.destroyed) {
          u.deadT += dt;
          if (u.deadT > 1.3) removeUnit(u, i);
        }
      }

      if (wanted <= 0) {
        escapeTimer = 0;
        if (units.length > 0) clearAll();     // wanted cleared (respawn / scripted): remove all units
        emitChase();
        return;
      }

      const p = ctx.player;
      if (!p) { emitChase(); return; }
      const px = p.position.x, pz = p.position.z;

      // desired number of units
      const desired = Math.min(wanted, 5);
      // drop extras when the wanted level falls
      while (units.length > desired) {
        // remove the farthest unit
        let farIdx = 0, farD = -1;
        for (let i = 0; i < units.length; i++) {
          const u = units[i]; if (!u.vehicle) continue;
          const d = Math.hypot(u.vehicle.position.x - px, u.vehicle.position.z - pz);
          if (d > farD) { farD = d; farIdx = i; }
        }
        removeUnit(units[farIdx], farIdx);
      }
      // spawn replacements
      if (units.length < desired && spawnCooldown <= 0 && cs.player.health > 0) {
        // try up to 3 times to spawn one that is not too close
        for (let tries = 0; tries < 3; tries++) { if (spawnUnit()) break; }
      }

      // per-unit bookkeeping: distance, seen, bust, ram-on-foot, far despawn
      let seenNow = false;
      let closest = Infinity;
      for (let i = units.length - 1; i >= 0; i--) {
        const u = units[i], v = u.vehicle;
        if (!v || v.removed) continue;
        u.hitCooldown -= dt;
        const d = Math.hypot(v.position.x - px, v.position.z - pz);
        if (d < closest) closest = d;
        // "Seen" needs both proximity and a clear line of sight at eye height, so ducking
        // behind a building really does break the chase (not just outrunning the cruisers).
        const inRange = d < 68;
        if (!inRange) u.seen = false;
        else {
          const eyeY = 1.4;
          const blocked = d > 6 && ctx.colliders.segmentBlocked(v.position.x, eyeY, v.position.z, px, eyeY, pz, 0.25);
          u.seen = !blocked;
        }
        if (u.seen) seenNow = true;
        if (d > 200) { removeUnit(u, i); continue; }

        // ram damage to an on-foot player
        if (cs.mode === 'onFoot' && cs.player.health > 0 && d < 1.9 && Math.abs(v.speed) > 5 && u.hitCooldown <= 0) {
          u.hitCooldown = 1.0;
          cs.damagePlayer(11, 'police');
        }
      }

      // escape / decay timers
      if (seenNow) escapeTimer = 0;
      else escapeTimer += dt;
      const decayAfter = 8.5 + wanted * 0.6;
      if (escapeTimer >= decayAfter && !bustedThisFrame) {
        escapeTimer = 0;
        const next = Math.max(0, wanted - 1);
        cs.setWanted(next, 'evaded');
        ctx.events.emit('wanted:evaded', { level: next });
        if (typeof cs === 'object' && cs.settings && ctx.events) ctx.events.emit('hud:toast', { text: next > 0 ? 'Losing the heat…' : 'Heat lost — you are clear', kind: 'info' });
      }

      // busted: on-foot player stays within 3.4 m of a unit for 1.5 s
      if (cs.mode === 'onFoot' && cs.player.health > 0 && bustedCooldown <= 0 && wanted >= 1) {
        let nearUnit = null;
        for (let i = 0; i < units.length; i++) {
          const u = units[i], v = u.vehicle; if (!v || v.removed) continue;
          // The cruiser has to be close AND slow (pulled up), not just sweeping past at speed.
          if (Math.hypot(v.position.x - px, v.position.z - pz) < 3.4 && Math.abs(v.speed) < 2.5) { nearUnit = u; break; }
        }
        if (nearUnit) {
          nearUnit.bustProgress += dt;
          if (nearUnit.bustProgress >= 1.5) {
            bustedThisFrame = true;
            bustedCooldown = 5;
            for (let i = 0; i < units.length; i++) units[i].bustProgress = 0;
            ctx.events.emit('police:busted', { byVehicleId: nearUnit.vehicle ? nearUnit.vehicle.id : undefined });
          }
        } else {
          for (let i = 0; i < units.length; i++) units[i].bustProgress = Math.max(0, units[i].bustProgress - dt * 2);
        }
      }

      emitChase();
    }

    ctx.events.on('vehicle:destroyed', ({ vehicle }) => {
      if (!vehicle || !vehicle.isPolice) return;
      // police unit will be swept after its dead timer
    });

    ctx.police = {
      units,
      get active() { return units.length > 0; },
      get count() { return units.length; },
      clear() { clearAll(); emitChase(true); }
    };

    this._update = update;
    this._units = units;
    this._clear = clearAll;
    emitChase(true);
  },

  update(dt, ctx) {
    if (this._update) this._update(dt, ctx);
  },

  dispose(ctx) {
    if (this._clear) this._clear();
  }
};
