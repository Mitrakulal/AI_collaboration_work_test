// Vehicles system — Agent A (Layer 2: cars, arcade driving physics, enter/exit, collisions, AI hooks).
// Attaches ctx.vehicles. See COORDINATION.md §8 for the contract.
//
// Player car: W/S throttle & brake/reverse, A/D steer (+1 = right), Space handbrake/drift, H horn, R reset, F/E enter/exit.
// AI cars: set vehicle.ai = { kind, control(v, dt, ctx) } and write v.controls = { throttle, steer, handbrake } each tick.
import * as THREE from 'three';
import { CONFIG, CITY } from '../../core/constants.js';
import { TYPES, buildCarMesh, disposeCarMesh } from './models.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export default {
  name: 'vehicles',
  priority: 20,

  init(ctx) {
    const vehicles = [];
    let nextId = 1;
    let useCooldown = 0;
    const reportedAI = new Set();

    // ---------------------------------------------------------------- spawn / remove
    function spawnVehicle(type, x, z, heading = 0, opts = {}) {
      const specs = TYPES[type];
      if (!specs) { console.warn('[vehicles] unknown vehicle type:', type); return null; }
      const built = buildCarMesh(type, specs, opts.color);
      const mesh = built.group;
      mesh.position.set(x, 0, z);
      mesh.rotation.y = heading;
      ctx.scene.add(mesh);

      const v = {
        id: nextId++,
        type,
        name: specs.name,
        mesh,
        position: mesh.position,
        heading,
        speed: 0,
        vx: 0,
        vz: 0,
        length: specs.length,
        width: specs.width,
        radius: specs.radius,
        isPlayer: false,
        isParked: opts.ai ? false : (opts.parked !== false),
        isPolice: !!(opts.police || type === 'interceptor'),
        occupied: false,
        ai: opts.ai || null,
        controls: { throttle: 0, steer: 0, handbrake: false },
        specs,
        health: specs.maxHealth,
        maxHealth: specs.maxHealth,
        color: opts.color ?? specs.color,
        destroyed: false,
        removed: false,
        stolenOnce: false,          // stats.carsStolen counts the first steal of each car only
        parts: built,
        spin: 0,
        steerVisual: 0,
        applyDamage(amount, source = '') {
          if (this.destroyed || this.removed || !(amount > 0)) return;
          this.health = Math.max(0, this.health - amount);
          ctx.events.emit('vehicle:damaged', { vehicle: this, vehicleId: this.id, health: this.health, source });
          if (this.health <= 0) {
            this.destroyed = true;
            ctx.events.emit('vehicle:destroyed', { vehicle: this, vehicleId: this.id });
          }
        }
      };
      vehicles.push(v);
      return v;
    }

    function removeVehicle(v) {
      if (!v || v.removed) return;
      v.removed = true;
      ctx.scene.remove(v.mesh);
      try { disposeCarMesh(v.mesh); } catch (_) { /* ignore */ }
      const i = vehicles.indexOf(v);
      if (i >= 0) vehicles.splice(i, 1);
      if (ctx.state.player.vehicle === v) ctx.state.player.vehicle = null;
    }

    const api = {
      list: vehicles,
      types: TYPES,
      spawn: spawnVehicle,
      remove: removeVehicle,
      nearest(x, z, { maxDist = 4, parkedOnly = true } = {}) {
        let best = null, bestD = Infinity;
        for (let i = 0; i < vehicles.length; i++) {
          const v = vehicles[i];
          if (!v || v.removed || v.destroyed) continue;
          if (parkedOnly && (v.isPlayer || v.ai || v.occupied)) continue;
          if (v.isPolice) continue;
          const d = Math.hypot(v.position.x - x, v.position.z - z);
          if (d <= maxDist + v.radius * 0.85 && d < bestD) { bestD = d; best = v; }
        }
        return best;
      },
      getPlayerVehicle() {
        for (let i = 0; i < vehicles.length; i++) if (vehicles[i] && vehicles[i].isPlayer) return vehicles[i];
        return null;
      },
      forceExit() { forceExitVehicle(); }
    };
    ctx.vehicles = api;

    // ---------------------------------------------------------------- enter / exit
    function enterVehicle(v) {
      v.isPlayer = true; v.occupied = true; v.isParked = false; v.ai = null;
      v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = false;
      ctx.state.player.vehicle = v;
      if (!v.stolenOnce) {
        v.stolenOnce = true;
        ctx.state.stats.carsStolen = (ctx.state.stats.carsStolen || 0) + 1;
      }
      ctx.events.emit('vehicle:entered', { vehicle: v, vehicleId: v.id });
      ctx.events.emit('sound:play', { name: 'ui', opts: { variant: 'enter' } });
      useCooldown = CONFIG.enterExitCooldown;
    }

    function spotFree(v, x, z) {
      const res = ctx.colliders.resolveCircle(x, z, CONFIG.playerRadius, 0.25, 1.8);
      if (Math.hypot(res.x - x, res.z - z) > 0.05) return false;
      for (let i = 0; i < vehicles.length; i++) {
        const o = vehicles[i];
        if (!o || o.removed || o === v) continue;
        const dx = o.position.x - x, dz = o.position.z - z;
        const rr = o.radius + 0.55;
        if (dx * dx + dz * dz < rr * rr) return false;
      }
      return true;
    }

    function exitSpots(v) {
      const h = v.heading;
      const fx = Math.sin(h), fz = Math.cos(h);
      const rx = -Math.cos(h), rz = Math.sin(h);
      const side = v.width * 0.5 + 0.8;
      const back = v.length * 0.5 + 0.9;
      return [
        { x: v.position.x + rx * side, z: v.position.z + rz * side },   // right side (kerb side in right-hand traffic)
        { x: v.position.x - rx * side, z: v.position.z - rz * side },   // left side
        { x: v.position.x - fx * back, z: v.position.z - fz * back }    // behind
      ];
    }

    function exitVehicle(v) {
      const spots = exitSpots(v);
      let spot = null;
      for (let i = 0; i < spots.length; i++) if (spotFree(v, spots[i].x, spots[i].z)) { spot = spots[i]; break; }
      if (!spot) {
        const s = spots[0];
        const fixed = ctx.colliders.resolveCircle(s.x, s.z, CONFIG.playerRadius, 0.25, 1.8);
        spot = { x: fixed.x, z: fixed.z };
      }
      v.isPlayer = false; v.occupied = false; v.isParked = true; v.ai = null;
      v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = false;
      v.vx = 0; v.vz = 0; v.speed = 0;                 // parking brake: the car stays put after you step out
      ctx.state.player.vehicle = null;
      ctx.events.emit('vehicle:exited', { vehicle: v, vehicleId: v.id, position: { x: spot.x, z: spot.z }, heading: v.heading });
      useCooldown = CONFIG.enterExitCooldown;
    }

    function forceExitVehicle() {
      const v = api.getPlayerVehicle();
      if (!v) return;
      v.isPlayer = false; v.occupied = false; v.isParked = true; v.ai = null;
      v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = false;
      v.vx = 0; v.vz = 0; v.speed = 0;                 // no ghost rolling after respawn / force exit
      ctx.state.player.vehicle = null;
      const p = ctx.player ? ctx.player.position : v.position;
      ctx.events.emit('vehicle:exited', { vehicle: v, vehicleId: v.id, position: { x: p.x, z: p.z }, heading: v.heading });
    }

    // ---------------------------------------------------------------- collision reporting
    function reportImpact(v, impact, other, ctx, otherVehicleId) {
      if (impact < 2) return;
      const payload = { vehicle: v, vehicleId: v.id, impact, position: { x: v.position.x, z: v.position.z }, other };
      if (otherVehicleId !== undefined) payload.otherVehicleId = otherVehicleId;
      ctx.events.emit('vehicle:collision', payload);
      if (v.isPlayer) {
        ctx.state.stats.crashes = (ctx.state.stats.crashes || 0) + 1;
        if (impact > 6) {
          v.applyDamage(impact * 0.8, 'collision');
          ctx.state.damagePlayer(Math.min(28, (impact - 5) * 1.05), 'crash');
        }
      }
    }

    // ---------------------------------------------------------------- arcade physics (one fixed step)
    function integrate(v, dt) {
      const specs = v.specs;
      const h = v.heading;
      const fx = Math.sin(h), fz = Math.cos(h);
      const rx = -Math.cos(h), rz = Math.sin(h);

      let vF = v.vx * fx + v.vz * fz;       // forward speed (signed)
      let vR = v.vx * rx + v.vz * rz;       // lateral speed

      const c = v.controls;
      const throttle = clamp(c.throttle || 0, -1, 1);
      const steer = clamp(c.steer || 0, -1, 1);
      const handbrake = !!c.handbrake;
      const maxSpeed = specs.maxSpeed * (v.destroyed ? 0.45 : 1);

      // engine / brakes
      if (throttle > 0.01) {
        if (vF < -0.3) {
          vF = Math.min(0, vF + specs.brake * throttle * dt);
        } else {
          const a = specs.accel * throttle * (1 - 0.75 * clamp(vF / maxSpeed, 0, 1));
          vF += a * dt;
          if (vF > maxSpeed) vF = maxSpeed;
        }
      } else if (throttle < -0.01) {
        if (vF > 0.3) {
          vF = Math.max(0, vF + specs.brake * throttle * dt);
        } else {
          vF += specs.accel * 0.55 * throttle * dt;
          if (vF < -specs.reverseMax) vF = -specs.reverseMax;
        }
      } else {
        const dec = (2.2 + Math.abs(vF) * 0.12) * dt;
        if (vF > 0) vF = Math.max(0, vF - dec);
        else if (vF < 0) vF = Math.min(0, vF + dec);
      }
      if (handbrake) {
        const dec = 7.5 * dt;
        if (vF > 0) vF = Math.max(0, vF - dec);
        else if (vF < 0) vF = Math.min(0, vF + dec);
      }

      // lateral grip (drifting when handbrake is held)
      const grip = handbrake ? specs.grip * 0.22 : specs.grip;
      vR *= Math.exp(-grip * dt);

      // steering: +steer = right => heading decreases (rotation.y positive turns left)
      const speedAbs = Math.abs(vF);
      const steerGain = Math.min(1, speedAbs / 5.5) * (1 - 0.45 * Math.min(1, speedAbs / specs.maxSpeed));
      let newH = h - steer * specs.steer * steerGain * dt * (vF >= 0 ? 1 : -1);

      const nfx = Math.sin(newH), nfz = Math.cos(newH);
      const nrx = -Math.cos(newH), nrz = Math.sin(newH);
      let vx = nfx * vF + nrx * vR;
      let vz = nfz * vF + nrz * vR;
      let px = v.position.x + vx * dt;
      let pz = v.position.z + vz * dt;

      // building colliders via two circle probes (front / rear)
      const r = specs.radius;
      const off = Math.max(0.2, specs.length * 0.5 - r);
      const fcx = px + nfx * off, fcz = pz + nfz * off;
      const rcx = px - nfx * off, rcz = pz - nfz * off;
      const rf = ctx.colliders.resolveCircle(fcx, fcz, r, 0.3, 1.6);
      const rr = ctx.colliders.resolveCircle(rcx, rcz, r, 0.3, 1.6);
      let hit = false, corrX = 0, corrZ = 0;
      if (rf.hit) { hit = true; corrX += rf.x - fcx; corrZ += rf.z - fcz; }
      if (rr.hit) { hit = true; corrX += rr.x - rcx; corrZ += rr.z - rcz; }

      if (hit) {
        px += corrX; pz += corrZ;
        const rc = ctx.colliders.resolveCircle(px, pz, r, 0.3, 1.6);
        if (rc.hit) { px = rc.x; pz = rc.z; }
        // Collision normal = push-out direction (points away from the wall).
        // Only the velocity component INTO the wall counts as impact: a parallel scrape
        // slides along the wall with a little drag instead of reading as a head-on crash.
        const cl = Math.hypot(corrX, corrZ);
        const nx = cl > 1e-5 ? corrX / cl : 0, nz = cl > 1e-5 ? corrZ / cl : 0;
        const vn = vx * nx + vz * nz;              // negative while driving into the wall
        const approach = vn < 0 ? -vn : 0;
        if (approach > 0) {
          const e = 0.16;                          // low restitution: a thud, not a pinball bounce
          vx -= nx * vn * (1 + e);
          vz -= nz * vn * (1 + e);
        }
        // scrape drag on what is left (stronger the harder we hit)
        const keep = 1 - Math.min(0.3, 0.012 + approach * 0.006);
        vx *= keep; vz *= keep;
        // only a real hit twists the car; a light graze keeps the steering input
        if (approach > 3) newH = h + (newH - h) * 0.35;
        const afx = Math.sin(newH), afz = Math.cos(newH);
        v.heading = newH;
        v.vx = vx; v.vz = vz;
        v.speed = vx * afx + vz * afz;
        v.position.x = px; v.position.z = pz;
        v.mesh.rotation.y = newH;
        if (approach > 2.5) reportImpact(v, approach, 'building', ctx);
        return;
      }

      v.heading = newH;
      v.vx = vx; v.vz = vz;
      v.speed = vF;
      v.position.x = px; v.position.z = pz;
      v.mesh.rotation.y = newH;
    }

    function collidePairs() {
      for (let i = 0; i < vehicles.length; i++) {
        const a = vehicles[i];
        if (!a || a.removed) continue;
        const aDynamic = a.isPlayer || a.ai || Math.abs(a.vx) + Math.abs(a.vz) > 0.05;
        for (let j = i + 1; j < vehicles.length; j++) {
          const bs = vehicles[j];
          if (!bs || bs.removed) continue;
          if (!aDynamic && !(bs.isPlayer || bs.ai || Math.abs(bs.vx) + Math.abs(bs.vz) > 0.05)) continue;
          const dx = bs.position.x - a.position.x;
          const dz = bs.position.z - a.position.z;
          const minD = a.specs.radius + bs.specs.radius;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d, nz = dz / d;
          const overlap = minD - d;

          const ma = a.specs.mass, mb = bs.specs.mass;
          const bDynamic = bs.isPlayer || bs.ai || Math.abs(bs.vx) + Math.abs(bs.vz) > 0.05;
          if (aDynamic && bDynamic) {
            const wa = mb / (ma + mb), wb = ma / (ma + mb);
            a.position.x -= nx * overlap * wa; a.position.z -= nz * overlap * wa;
            bs.position.x += nx * overlap * wb; bs.position.z += nz * overlap * wb;
          } else if (aDynamic) {
            a.position.x -= nx * overlap; a.position.z -= nz * overlap;
          } else {
            bs.position.x += nx * overlap; bs.position.z += nz * overlap;
          }

          // normal impulse
          const rvx = (bs.vx || 0) - (a.vx || 0);
          const rvz = (bs.vz || 0) - (a.vz || 0);
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const e = 0.22;
            const jimp = (-(1 + e) * vn) / (1 / ma + 1 / mb);
            a.vx -= (jimp * nx) / ma; a.vz -= (jimp * nz) / ma;
            bs.vx += (jimp * nx) / mb; bs.vz += (jimp * nz) / mb;
            // resync scalar forward speed
            a.speed = a.vx * Math.sin(a.heading) + a.vz * Math.cos(a.heading);
            bs.speed = bs.vx * Math.sin(bs.heading) + bs.vz * Math.cos(bs.heading);
            const impact = -vn;
            if (impact > 2) {
              // Single path for car-vs-car: both cars take crash damage ONCE (AI-AI too),
              // the player takes one hit, and exactly one event is emitted per pair
              // (subject = the player's car when involved) so listeners never double-count.
              const playerInvolved = a.isPlayer || bs.isPlayer;
              const pv = a.isPlayer ? a : (bs.isPlayer ? bs : null);
              const subject = pv || a, otherV = pv === a ? bs : a;
              if (impact > 4) {
                a.applyDamage(impact * 0.9, 'crash');
                bs.applyDamage(impact * 0.9, 'crash');
              }
              ctx.events.emit('vehicle:collision', {
                vehicle: subject, vehicleId: subject.id, impact,
                position: { x: subject.position.x, z: subject.position.z },
                other: 'vehicle', otherVehicleId: otherV.id, involvesPlayer: playerInvolved
              });
              if (playerInvolved) {
                ctx.state.stats.crashes = (ctx.state.stats.crashes || 0) + 1;
                if (impact > 6) ctx.state.damagePlayer(Math.min(30, (impact - 4) * 0.95), 'crash');
              }
            }
          }
        }
      }
    }

    // ---------------------------------------------------------------- fixedUpdate: AI + physics
    function fixedUpdate(step) {
      const list = vehicles;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v || v.removed) continue;
        const hasAI = !!(v.ai && typeof v.ai.control === 'function');

        if (v.isPlayer) {
          const dead = ctx.state.player.health <= 0;
          const inp = ctx.input;
          v.controls.throttle = dead ? 0 : (inp.isDown('forward') ? 1 : 0) - (inp.isDown('back') ? 1 : 0);
          v.controls.steer = dead ? 0 : (inp.isDown('right') ? 1 : 0) - (inp.isDown('left') ? 1 : 0);
          v.controls.handbrake = dead ? true : inp.isDown('handbrake');
        } else if (hasAI) {
          try { v.ai.control(v, step, ctx); }
          catch (err) {
            if (!reportedAI.has(v.ai)) {
              reportedAI.add(v.ai);
              ctx.systemError('vehicles', err, 'ai.control');
            }
          }
        }

        const moving = Math.abs(v.vx) + Math.abs(v.vz) > 0.05;
        if (v.isPlayer || hasAI || moving) {
          integrate(v, step);
        }
        // AI controls are one-shot per tick — AI must write them again next tick
        if (!v.isPlayer) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = false; }
      }
      collidePairs();
    }

    // ---------------------------------------------------------------- per-frame update: input edges, visuals
    function update(dt) {
      if (useCooldown > 0) useCooldown -= dt;

      const pv = api.getPlayerVehicle();
      const inp = ctx.input;

      // enter / exit
      if (inp.justPressed('use') && useCooldown <= 0 && ctx.state.player.health > 0) {
        if (pv) {
          if (Math.abs(pv.speed) < 4.5) exitVehicle(pv);
        } else if (ctx.player && ctx.player.onFoot !== false) {
          const cand = api.nearest(ctx.player.position.x, ctx.player.position.z, { maxDist: CONFIG.interactRadius, parkedOnly: true });
          if (cand) enterVehicle(cand);
        }
      }

      // horn + reset
      if (pv && inp.justPressed('horn')) ctx.events.emit('vehicle:horn', { vehicle: pv, vehicleId: pv.id });
      if (pv && inp.justPressed('resetVehicle')) {
        pv.vx = 0; pv.vz = 0; pv.speed = 0;
        const rc = ctx.colliders.resolveCircle(pv.position.x, pv.position.z, pv.radius, 0.3, 1.6);
        if (rc.hit) { pv.position.x = rc.x; pv.position.z = rc.z; }
      }

      const elapsed = ctx.time.elapsed;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (!v || v.removed) continue;
        const parts = v.parts;

        // wheel spin + visual steer
        if (Math.abs(v.speed) > 0.02) v.spin += (v.speed / v.specs.wheelRadius) * dt;
        v.steerVisual += ((v.controls.steer || 0) * 0.42 - v.steerVisual) * (1 - Math.exp(-10 * dt));
        parts.wheelPivots[0].rotation.x = v.spin;
        parts.wheelPivots[1].rotation.x = v.spin;
        parts.wheelPivots[2].rotation.x = v.spin;
        parts.wheelPivots[3].rotation.x = v.spin;
        parts.wheelPivots[0].rotation.y = v.steerVisual;
        parts.wheelPivots[1].rotation.y = v.steerVisual;

        // brake lights on the player's car
        if (v === pv) {
          const braking = v.controls.throttle < 0 || v.controls.handbrake;
          parts.mats.tail.emissiveIntensity = braking ? 2.8 : 0.85;
        } else {
          parts.mats.tail.emissiveIntensity = 0.85;
        }

        // police light bar flash
        if (v.isPolice && parts.mats.barRed && parts.mats.barBlue) {
          const f = Math.floor(elapsed * 7 + v.id) % 2;
          parts.mats.barRed.emissiveIntensity = f === 0 ? 2.8 : 0.25;
          parts.mats.barBlue.emissiveIntensity = f === 1 ? 2.8 : 0.25;
        }
      }
    }

    // ---------------------------------------------------------------- seed parked cars
    function seedParkedCars() {
      const spots = [];
      const roads = CITY.roadCoords;
      const blocks = CITY.blockCoords;
      // Parked cars sit tight against the kerb: centre 5.3 m from the road centreline leaves a
      // clear gap (2.3 m) to the travel lane at laneOffset 3 for AI traffic (radius 1.1).
      const curb = CITY.roadHalf - 0.7;      // 5.3 m from road centreline

      // 1) a Falcon GT near the spawn point (first mission car / first joyride)
      const sp = (ctx.world && ctx.world.spawnPoint) || { x: 0, z: 0, heading: 0 };
      let rx = roads[0];
      for (let i = 0; i < roads.length; i++) if (Math.abs(roads[i] - sp.x) < Math.abs(rx - sp.x)) rx = roads[i];
      const fz = clamp(sp.z + 6, -CITY.extent + 14, CITY.extent - 14);
      let falconX = rx + curb, falconZ = fz, falconH = 0;
      if (ctx.colliders.resolveCircle(falconX, falconZ, 1.4, 0.3, 1.6).hit) { falconX = rx - curb; }
      if (ctx.colliders.resolveCircle(falconX, falconZ, 1.4, 0.3, 1.6).hit) { falconX = rx; }
      spots.push({ type: 'falcon', x: falconX, z: falconZ, h: falconH, color: 0xff3d9a });

      // 2) parked cars spread across blocks: kerb lane of a N-S road beside the block
      const types = ['cabbie', 'cabbie', 'falcon', 'cabbie', 'falcon', 'cabbie'];  // radius 1.1 only (keeps lane clear)
      const colors = [0xffbe3b, 0x2ee6c8, 0x38e8ff, 0xff6b57, 0x8b6cff, 0xf4f1e8, 0xff3d9a, 0x9dff5c];
      let n = 0;
      for (let ix = 0; ix < blocks.length; ix++) {
        for (let iz = 0; iz < blocks.length; iz++) {
          if ((ix * 3 + iz * 5) % 4 !== 0) continue;     // ~9 blocks get a parked car
          const bcx = blocks[ix], bcz = blocks[iz];
          // park along the west road of this block (road x = bcx - 36), kerb lane on the block side
          const roadX = bcx - CITY.pitch / 2;
          const px = roadX + curb;
          const pz = bcz + ((n % 3) - 1) * 12;
          const heading = 0;                              // facing +Z
          if (ctx.colliders.resolveCircle(px, pz, 1.35, 0.3, 1.6).hit) continue;
          // keep the spawn kerb lane clear around the Falcon GT so the first drive is unobstructed
          if (Math.abs(px - falconX) < 4 && Math.abs(pz - falconZ) < 60) continue;
          // avoid duplicates / the falcon spot
          let clash = false;
          for (let k = 0; k < spots.length; k++) {
            if (Math.abs(spots[k].x - px) < 6 && Math.abs(spots[k].z - pz) < 8) { clash = true; break; }
          }
          if (clash) continue;
          const type = types[(n * 7 + 2) % types.length];
          const color = colors[(n * 5 + 1) % colors.length];
          spots.push({ type, x: px, z: pz, h: heading, color });
          n++;
        }
      }

      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        spawnVehicle(s.type, s.x, s.z, s.h, { parked: true, color: s.color });
      }
    }

    seedParkedCars();

    this._fixedUpdate = fixedUpdate;
    this._update = update;
    this._api = api;
  },

  fixedUpdate(step, ctx) {
    if (this._fixedUpdate) this._fixedUpdate(step, ctx);
  },

  update(dt, ctx) {
    if (this._update) this._update(dt, ctx);
  },

  dispose(ctx) {
    if (!ctx.vehicles) return;
    const list = ctx.vehicles.list.slice();
    for (const v of list) ctx.vehicles.remove(v);
  }
};
