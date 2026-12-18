// Player system — Agent A (Layer 1: third-person character, camera, input, collision).
// Attaches ctx.player. Also owns the third-person / driving camera (single camera authority).
//
// Contract (COORDINATION.md §7):
//   ctx.player = { position, velocity, heading, radius, height, onFoot, inVehicle, group, teleport(x,z,heading?) }
// Events emitted: player:jumped {speed}, player:landed {speed}, player:footstep {running}, camera:modeChanged {mode}
// Events consumed: vehicle:entered, vehicle:exited, player:died, player:respawned, vehicle:collision (camera shake only)
import * as THREE from 'three';
import { CONFIG } from '../../core/constants.js';

const _target = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _look = new THREE.Vector3();

function angleDelta(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function dampAngle(cur, target, rate, dt) {
  return cur + angleDelta(cur, target) * (1 - Math.exp(-rate * dt));
}

// ---------- procedural character "Rook" (courier: teal jacket, magenta stripe, dark trousers) ----------
function buildCharacter() {
  const group = new THREE.Group();
  group.name = 'player-rook';

  const mat = {
    jacket: new THREE.MeshStandardMaterial({ color: 0x22c9c0, roughness: 0.62, metalness: 0.1, emissive: 0x0b5e5c, emissiveIntensity: 0.4 }),
    jacketDark: new THREE.MeshStandardMaterial({ color: 0x146b73, roughness: 0.7, metalness: 0.1 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xff3d9a, roughness: 0.5, emissive: 0x7a1148, emissiveIntensity: 0.55 }),
    trouser: new THREE.MeshStandardMaterial({ color: 0x1a2036, roughness: 0.85, metalness: 0.05 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xd99a6c, roughness: 0.75 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x141826, roughness: 0.85 }),
    shoe: new THREE.MeshStandardMaterial({ color: 0x0d1020, roughness: 0.6 }),
    visor: new THREE.MeshStandardMaterial({ color: 0x0e2430, roughness: 0.25, metalness: 0.4, emissive: 0x38e8ff, emissiveIntensity: 0.9 })
  };

  // torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.3), mat.jacket);
  torso.position.y = 1.16;
  group.add(torso);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.11, 0.32), mat.stripe);
  stripe.position.y = 1.29;
  group.add(stripe);

  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.09, 0.29), mat.jacketDark);
  belt.position.y = 0.87;
  group.add(belt);

  // courier backpack
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.2), mat.jacketDark);
  pack.position.set(0, 1.16, -0.24);
  group.add(pack);
  const packLed = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.02), mat.visor);
  packLed.position.set(0, 1.28, -0.35);
  group.add(packLed);

  // head + hair + visor
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.175, 14, 12), mat.skin);
  head.position.y = 1.66;
  group.add(head);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.185, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), mat.hair);
  hair.position.y = 1.675;
  hair.rotation.x = -0.12;
  group.add(hair);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.075, 0.07), mat.visor);
  visor.position.set(0, 1.67, 0.15);
  group.add(visor);

  // arms (pivot at shoulder)
  const armGeo = new THREE.BoxGeometry(0.13, 0.56, 0.15);
  armGeo.translate(0, -0.28, 0);
  const armL = new THREE.Mesh(armGeo, mat.jacket);
  armL.position.set(-0.35, 1.4, 0);
  group.add(armL);
  const armR = new THREE.Mesh(armGeo, mat.jacket);
  armR.position.set(0.35, 1.4, 0);
  group.add(armR);
  const handGeo = new THREE.BoxGeometry(0.12, 0.12, 0.13);
  const handL = new THREE.Mesh(handGeo, mat.skin); handL.position.set(0, -0.58, 0); armL.add(handL);
  const handR = new THREE.Mesh(handGeo, mat.skin); handR.position.set(0, -0.58, 0); armR.add(handR);

  // legs (pivot at hip)
  const legGeo = new THREE.BoxGeometry(0.18, 0.8, 0.2);
  legGeo.translate(0, -0.4, 0);
  const legL = new THREE.Mesh(legGeo, mat.trouser);
  legL.position.set(-0.13, 0.86, 0);
  group.add(legL);
  const legR = new THREE.Mesh(legGeo, mat.trouser);
  legR.position.set(0.13, 0.86, 0);
  group.add(legR);
  const shoeGeo = new THREE.BoxGeometry(0.19, 0.12, 0.3);
  const shoeL = new THREE.Mesh(shoeGeo, mat.shoe); shoeL.position.set(0, -0.79, 0.05); legL.add(shoeL);
  const shoeR = new THREE.Mesh(shoeGeo, mat.shoe); shoeR.position.set(0, -0.79, 0.05); legR.add(shoeR);

  // fake blob shadow
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.52, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.36, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  return { group, armL, armR, legL, legR, torso };
}

const playerSystem = {
  name: 'player',
  priority: 30,

  init(ctx) {
    const model = buildCharacter();
    ctx.scene.add(model.group);

    const sp = (ctx.world && ctx.world.spawnPoint) || { x: 0, z: 0, heading: 0 };

    const api = {
      position: new THREE.Vector3(sp.x, 0, sp.z),
      velocity: new THREE.Vector3(),
      heading: sp.heading || 0,
      radius: CONFIG.playerRadius,
      height: CONFIG.playerHeight,
      onFoot: true,
      inVehicle: null,
      group: model.group,
      teleport(x, z, heading) {
        api.position.set(x, 0, z);
        api.velocity.set(0, 0, 0);
        if (typeof heading === 'number') { api.heading = heading; camYaw = heading; }
        model.group.position.copy(api.position);
        model.group.rotation.y = api.heading;
        camPitch = 0.24;
        drivingYawOffset = 0;
        syncCamera(1 / 60, true);
      }
    };
    ctx.player = api;

    // ---------- internal state ----------
    let yVel = 0;
    let onGround = true;
    let controlLocked = false;
    let dead = false;
    let walkPhase = 0;
    let moveAmt = 0;
    let stepTimer = 0;
    let camYaw = api.heading;       // view yaw: camera looks along (sin camYaw, 0, cos camYaw)
    let camPitch = 0.24;            // 0 = level, + = camera raised looking down
    let drivingYawOffset = 0;
    let mouseIdle = 0;
    let shake = 0;
    let fovCur = CONFIG.cameraFov;
    let camMode = 'onFoot';

    function setCamMode(mode) {
      if (camMode === mode) return;
      camMode = mode;
      ctx.events.emit('camera:modeChanged', { mode });
    }

    // ---------- event subscriptions ----------
    ctx.events.on('vehicle:entered', ({ vehicle }) => {
      api.inVehicle = vehicle;
      api.onFoot = false;
      api.velocity.set(0, 0, 0);
      yVel = 0; onGround = true;
      model.group.visible = false;
      drivingYawOffset = 0;
      if (ctx.state.mode !== 'driving') ctx.state.setMode('driving');
      setCamMode('driving');
    });

    ctx.events.on('vehicle:exited', ({ vehicle, position, heading }) => {
      if (vehicle) vehicle.isPlayer = false;
      api.inVehicle = null;
      api.onFoot = true;
      if (position) api.position.set(position.x, 0, position.z);
      if (typeof heading === 'number') api.heading = heading;
      api.velocity.set(0, 0, 0);
      yVel = 0; onGround = true;
      model.group.visible = true;
      camYaw = api.heading;
      camPitch = 0.24;
      mouseIdle = 0;
      if (ctx.state.mode !== 'onFoot') ctx.state.setMode('onFoot');
      setCamMode('onFoot');
    });

    ctx.events.on('player:died', () => {
      dead = true; controlLocked = true;
      api.velocity.set(0, 0, 0);
    });

    ctx.events.on('player:respawned', () => {
      dead = false; controlLocked = false;
      api.onFoot = !api.inVehicle;
      model.group.visible = api.onFoot;
      yVel = 0; onGround = true;
      camYaw = api.heading;
      camPitch = 0.24;
    });

    ctx.events.on('vehicle:collision', ({ vehicle, impact }) => {
      if (api.inVehicle && vehicle === api.inVehicle && impact > 5) {
        shake = Math.min(0.55, shake + impact * 0.012);
      }
    });

    // ---------- camera helpers ----------
    function resolveCamera(target, desired, out) {
      let t = 1;
      if (ctx.colliders.segmentBlocked(target.x, target.y, target.z, desired.x, desired.y, desired.z, 0.3)) {
        let lo = 0.12, hi = 1;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) * 0.5;
          const px = target.x + (desired.x - target.x) * mid;
          const py = target.y + (desired.y - target.y) * mid;
          const pz = target.z + (desired.z - target.z) * mid;
          if (ctx.colliders.segmentBlocked(target.x, target.y, target.z, px, py, pz, 0.3)) hi = mid; else lo = mid;
        }
        t = lo;
      }
      out.copy(target).lerp(desired, t);
      if (out.y < 0.45) out.y = 0.45;
      return out;
    }

    function syncCamera(dt, snap = false) {
      const cam = ctx.camera;
      if (api.inVehicle) {
        const v = api.inVehicle;
        const h = v.heading + drivingYawOffset;
        const speed = Math.abs(v.speed || 0);
        const dist = 9.4 + Math.min(3.2, speed * 0.07);
        const height = 3.5;
        _target.set(v.position.x, 1.9, v.position.z);
        _desired.set(
          v.position.x - Math.sin(h) * dist,
          height,
          v.position.z - Math.cos(h) * dist
        );
        resolveCamera(_target, _desired, _camPos);
        _look.set(v.position.x + Math.sin(v.heading) * 2.2, 1.35, v.position.z + Math.cos(v.heading) * 2.2);
        if (snap) { cam.position.copy(_camPos); cam.fov = CONFIG.cameraFov; fovCur = CONFIG.cameraFov; cam.updateProjectionMatrix(); }
        else cam.position.lerp(_camPos, 1 - Math.exp(-18 * dt));
        cam.lookAt(_look);
        applyFov();
        return;
      }

      // on foot
      _target.set(api.position.x, api.position.y + 1.55, api.position.z);
      const dist = 6.6;
      const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
      _desired.set(
        _target.x - Math.sin(camYaw) * dist * cp,
        _target.y + dist * sp + 0.25,
        _target.z - Math.cos(camYaw) * dist * cp
      );
      resolveCamera(_target, _desired, _camPos);
      if (snap) cam.position.copy(_camPos);
      else cam.position.lerp(_camPos, 1 - Math.exp(-20 * dt));
      _look.set(api.position.x, api.position.y + 1.45, api.position.z);
      cam.lookAt(_look);
      applyFov();
    }

    // Only touch the projection matrix when the FOV actually changed measurably.
    function applyFov() {
      const cam = ctx.camera;
      if (Math.abs(cam.fov - fovCur) > 0.02) {
        cam.fov = fovCur;
        cam.updateProjectionMatrix();
      }
    }

    // ---------- per-frame update ----------
    function update(dt, ctx) {
      if (dt <= 0) return;

      // ----- mouse look -----
      let mouseMoved = false;
      if (ctx.input.mouse.locked) {
        const sens = ctx.state.settings.cameraSensitivity || 1;
        const dx = ctx.input.mouse.dx, dy = ctx.input.mouse.dy;
        if (dx !== 0 || dy !== 0) {
          mouseMoved = true;
          if (api.inVehicle) {
            // dx/dy already accumulate per frame (like on-foot), so no dt scaling here —
            // frame-rate independent mouse feel in both modes.
            drivingYawOffset -= dx * 0.0024 * sens;
            drivingYawOffset = Math.max(-2.2, Math.min(2.2, drivingYawOffset));
            camPitch = Math.max(-0.1, Math.min(0.9, camPitch + dy * 0.0018 * sens));
          } else {
            camYaw -= dx * 0.0025 * sens;
            camPitch = Math.max(-0.22, Math.min(1.05, camPitch + dy * 0.0021 * sens));
          }
        }
      }
      mouseIdle = mouseMoved ? 0 : mouseIdle + dt;

      if (api.inVehicle) {
        // ----- driving: sync player to vehicle, camera follows -----
        const v = api.inVehicle;
        api.position.set(v.position.x, 0, v.position.z);
        api.heading = v.heading;
        // ease the drive camera behind the car (mouse orbit offset decays when the mouse is idle)
        if (!mouseMoved && mouseIdle > 0.9) drivingYawOffset *= Math.exp(-2.4 * dt);
        const speed = Math.abs(v.speed || 0);
        const fovTarget = CONFIG.cameraFov + Math.min(9, speed * 0.22);
        fovCur += (fovTarget - fovCur) * (1 - Math.exp(-4 * dt));
        syncCamera(dt);          // syncCamera updates the projection only when FOV actually changed
        applyShake(dt);
        return;
      }

      // ----- on foot -----
      if (!dead && controlLocked === false) {
        const inp = ctx.input;
        const f = (inp.isDown('forward') ? 1 : 0) - (inp.isDown('back') ? 1 : 0);
        const r = (inp.isDown('right') ? 1 : 0) - (inp.isDown('left') ? 1 : 0);
        const running = inp.isDown('run');
        const hasInput = f !== 0 || r !== 0;

        let wishX = 0, wishZ = 0;
        if (hasInput) {
          const fx = Math.sin(camYaw), fz = Math.cos(camYaw);      // camera forward on XZ
          const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);     // camera right on XZ
          wishX = fx * f + rx * r;
          wishZ = fz * f + rz * r;
          const len = Math.hypot(wishX, wishZ) || 1;
          wishX /= len; wishZ /= len;

          const targetHeading = Math.atan2(wishX, wishZ);
          api.heading = dampAngle(api.heading, targetHeading, 14, dt);
        }

        const speed = running ? CONFIG.runSpeed : CONFIG.walkSpeed;
        const accel = onGround ? 14 : 4.5;
        const k = 1 - Math.exp(-accel * dt);
        api.velocity.x += ((hasInput ? wishX * speed : 0) - api.velocity.x) * k;
        api.velocity.z += ((hasInput ? wishZ * speed : 0) - api.velocity.z) * k;

        // jump / gravity
        if (onGround && ctx.input.justPressed('jump')) {
          yVel = CONFIG.jumpSpeed;
          onGround = false;
          ctx.events.emit('player:jumped', { speed: yVel });
        }
        if (!onGround) {
          yVel -= CONFIG.gravity * dt;
          api.position.y += yVel * dt;
          if (api.position.y <= 0) {
            const landSpeed = -yVel;
            api.position.y = 0;
            yVel = 0;
            onGround = true;
            if (landSpeed > 2) ctx.events.emit('player:landed', { speed: landSpeed });
          }
        }

        // horizontal move + collision
        const nx = api.position.x + api.velocity.x * dt;
        const nz = api.position.z + api.velocity.z * dt;
        const res = ctx.colliders.resolveCircle(nx, nz, CONFIG.playerRadius, 0.25, 1.8);
        const moved = Math.hypot(res.x - api.position.x, res.z - api.position.z);
        api.position.x = res.x;
        api.position.z = res.z;

        // footsteps + stats + animation
        const hSpeed = Math.hypot(api.velocity.x, api.velocity.z);
        if (onGround && hSpeed > 0.5) {
          moveAmt += (Math.min(1, hSpeed / CONFIG.runSpeed) - moveAmt) * (1 - Math.exp(-10 * dt));
          walkPhase += dt * (running ? 12.5 : 9.0) * Math.min(1, hSpeed / CONFIG.walkSpeed);
          ctx.state.stats.distanceWalked += moved;
          stepTimer -= dt;
          if (stepTimer <= 0) {
            stepTimer = running ? 0.29 : 0.44;
            ctx.events.emit('player:footstep', { running });
          }
        } else {
          moveAmt += (0 - moveAmt) * (1 - Math.exp(-8 * dt));
          if (onGround) stepTimer = Math.min(stepTimer, 0.08);
        }
      } else {
        // dead / locked
        api.velocity.multiplyScalar(Math.exp(-8 * dt));
        if (!onGround) {
          yVel -= CONFIG.gravity * dt;
          api.position.y += yVel * dt;
          if (api.position.y <= 0) { api.position.y = 0; yVel = 0; onGround = true; }
        }
      }

      // ----- character mesh animation -----
      model.group.position.copy(api.position);
      if (dead) {
        // fall over backwards
        model.group.rotation.y = api.heading;
        model.group.rotation.x = -Math.min(Math.PI / 2, model.group.rotation.x + dt * 6);
      } else {
        model.group.rotation.x = 0;
        model.group.rotation.y = api.heading;
        const swing = Math.sin(walkPhase) * (0.55 + 0.35 * moveAmt) * Math.min(1, moveAmt * 1.6);
        model.legL.rotation.x = swing;
        model.legR.rotation.x = -swing;
        model.armL.rotation.x = -swing * 0.8;
        model.armR.rotation.x = swing * 0.8;
        if (!onGround) {
          model.legL.rotation.x = 0.35; model.legR.rotation.x = -0.25;
          model.armL.rotation.x = -0.5; model.armR.rotation.x = -0.5;
        }
        model.torso.position.y = 1.16 + Math.abs(Math.sin(walkPhase)) * 0.025 * moveAmt;
      }

      // ----- camera (on foot) -----
      // gentle auto-follow behind the character when moving & mouse is idle
      const hSpeed = Math.hypot(api.velocity.x, api.velocity.z);
      if (!dead && mouseIdle > 1.1 && hSpeed > 1.2) {
        camYaw = dampAngle(camYaw, api.heading, 1.6, dt);
      }
      const fovTarget = CONFIG.cameraFov + (hSpeed > CONFIG.walkSpeed + 0.5 ? 2.5 : 0);
      fovCur += (fovTarget - fovCur) * (1 - Math.exp(-4 * dt));
      syncCamera(dt);            // syncCamera updates the projection only when FOV actually changed
      applyShake(dt);
    }

    function applyShake(dt) {
      if (shake > 0.001) {
        const cam = ctx.camera;
        cam.position.x += (Math.random() - 0.5) * shake;
        cam.position.y += (Math.random() - 0.5) * shake * 0.7;
        cam.position.z += (Math.random() - 0.5) * shake;
        shake *= Math.exp(-5.5 * dt);
      } else shake = 0;
    }

    // initial placement
    model.group.position.copy(api.position);
    model.group.rotation.y = api.heading;
    syncCamera(1 / 60, true);
    ctx.camera.fov = fovCur;
    ctx.camera.updateProjectionMatrix();

    this._ctx = ctx;
    this._update = update;
  },

  update(dt, ctx) {
    if (this._update) this._update(dt, ctx);
  },

  dispose(ctx) {
    if (ctx.player && ctx.player.group) ctx.scene.remove(ctx.player.group);
  }
};

export default playerSystem;
