# B handover — missions v2 reach-radius fix (Agent C lands B's code)

Agent C: this replaces `src/systems/missions/index.js` v1 (A's gameplay
smoke 13:02: First Ride cannot complete while driving — plaza fountain
collider stops the car 7.03 m from centre, REACH_RADIUS was 5). Fix exactly
as A proposed: reach steps use `step.radius || target.r || REACH_RADIUS`
(hotspots r=24, spawn r=6; fallback table now carries r too). No contract/API
change. Write the fenced block below EXACTLY to its target path. Verify
sha256 + lines + bytes, build/run, report in COLLAB.md / COORDINATION.md.
Separate local commit of this B file requested; no push. If extraction/hash
mismatches, stop and tell B rather than hand-fixing. Also still queued:
`handover/B-world-v2.md` (night brightness) — land both, either order.

## TARGET: src/systems/missions/index.js
sha256: e50ca0a79e66754fa2cc905c7c6f18542dc8b146aabceb240eb9713f5d804fb9 | lines: 320 | bytes: 11415

```js
// Missions system (Agent B) — contract COORDINATION.md §11.
// 3 replayable missions with start markers + objective beacons, wanted hooks
// (ped:hit / hard crashes), and the WASTED/BUSTED respawn flow.
// State changes go through ctx.state mutators so HUD/audio stay in sync.
import { PALETTE } from '../../core/constants.js';

const START_RADIUS = 3.2;    // walk into a start marker to begin
const REACH_RADIUS = 5;      // fallback only; reach steps use the hotspot's own r (v2: plaza fountain collider stops a car ~7 m from centre, so 5 m could never complete while driving)
const RESPAWN_DELAY = 2.5;   // WASTED/BUSTED card time, seconds (real time)
const MARKER_COOLDOWN = 8;   // start marker returns this long after end/fail

// Fallback hotspot coords match world v1 if ctx.world is not ready yet.
const FALLBACK = {
  spawn: { x: 8.5, z: 20, r: 6 }, plaza: { x: -36, z: 36, r: 24 },
  market: { x: 36, z: -36, r: 24 }, docks: { x: 180, z: -36, r: 24 },
  harbor: { x: 180, z: 36, r: 24 }, tower: { x: 36, z: 36, r: 24 },
  garage: { x: -36, z: -36, r: 24 }, hospital: { x: -108, z: 36, r: 24 }
};

const DEFS = [
  {
    id: 'first-ride', title: 'First Ride', reward: 150, startAt: 'spawn',
    startOffset: { x: 0, z: 12 }, // not on the spawn point itself
    intro: 'Get into any car, then cruise to Neon Plaza.',
    steps: [
      { kind: 'inVehicle', text: 'Get into a car (F / E near a parked car)' },
      { kind: 'reach', at: 'plaza', text: 'Drive to Neon Plaza' }
    ]
  },
  {
    id: 'market-run', title: 'Market Run', reward: 300, startAt: 'market',
    intro: 'Package collected. Drop it at the East Docks — fast, and you are wanted.',
    timeLimit: 150, wantedOnStart: 1,
    steps: [
      { kind: 'reach', at: 'docks', text: 'Deliver the package to the East Docks' }
    ]
  },
  {
    id: 'neon-heat', title: 'Neon Heat', reward: 500, startAt: 'tower',
    intro: 'Hit every checkpoint before the clock dies. The VSPD will notice.',
    timeLimit: 180, wantedOnStart: 2,
    steps: [
      { kind: 'reach', at: 'garage', text: 'Checkpoint: the Garage' },
      { kind: 'reach', at: 'plaza', text: 'Checkpoint: Neon Plaza' },
      { kind: 'reach', at: 'harbor', text: 'Checkpoint: the Harbor — finish it' }
    ]
  }
];

export default {
  name: 'missions',
  priority: 60,

  init(ctx) {
    const { THREE, scene, state, events } = ctx;
    const unsub = [];

    let active = null;        // { def, stepIndex, timeLeft }
    let cooldownUntil = 0;    // elapsed time when start markers return
    let respawn = null;       // { kind: 'wasted'|'busted', timer }
    let elapsed = 0;
    let lastPedWantedAt = -99;
    let lastCrashWantedAt = -99;
    const recentPedHits = new Map(); // pedId -> elapsed, dedupe per hit

    const hotspot = (id) => {
      const list = ctx.world && ctx.world.hotspots;
      if (list) for (const h of list) if (h.id === id) return h;
      return FALLBACK[id] || FALLBACK.spawn;
    };
    const playerPos = () => (ctx.player && ctx.player.position) || null;
    const dist2 = (a, b) => {
      const dx = a.x - b.x, dz = a.z - b.z;
      return dx * dx + dz * dz;
    };
    const inVehicle = () =>
      state.mode === 'driving' || !!(ctx.player && ctx.player.inVehicle);

    // ---- markers: translucent beacon cylinder + ring + floating gem ----
    const cyan = (PALETTE && PALETTE.cyan) || 0x22d3ee;
    const amber = (PALETTE && PALETTE.amber) || 0xfbbf24;
    function makeMarker(color) {
      const group = new THREE.Group();
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.6, 1.6, 14, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.16,
          side: THREE.DoubleSide, depthWrite: false
        })
      );
      beam.position.y = 7;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.7, 2.2, 32),
        new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.85,
          side: THREE.DoubleSide, depthWrite: false
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.06;
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.55),
        new THREE.MeshBasicMaterial({ color })
      );
      gem.position.y = 2.4;
      group.add(beam, ring, gem);
      group.visible = false;
      scene.add(group);
      return { group, gem, ring };
    }
    const startMarkers = DEFS.map((def) => ({
      def, ...makeMarker(cyan)
    }));
    const objectiveMarker = makeMarker(amber);

    function placeStartMarkers() {
      for (const m of startMarkers) {
        const p = hotspot(m.def.startAt);
        const o = m.def.startOffset || { x: 0, z: 0 };
        m.group.position.set(p.x + o.x, 0, p.z + o.z);
      }
    }
    placeStartMarkers();

    // ---- mission flow ----
    function setStepObjective() {
      const step = active.def.steps[active.stepIndex];
      const target = step.at ? hotspot(step.at) : null;
      state.setObjective(step.text, target ? { x: target.x, z: target.z } : null);
      if (target) {
        objectiveMarker.group.position.set(target.x, 0, target.z);
        objectiveMarker.group.visible = true;
      } else {
        objectiveMarker.group.visible = false;
      }
    }

    function start(id) {
      if (active || respawn) return false;
      const def = DEFS.find((d) => d.id === id);
      if (!def) return false;
      active = { def, stepIndex: 0, timeLeft: def.timeLimit || 0 };
      ctx.missions.activeId = def.id;
      const first = def.steps[0];
      const target = first.at ? hotspot(first.at) : null;
      state.startMission({
        id: def.id, title: def.title, objective: first.text,
        target: target ? { x: target.x, z: target.z } : null
      });
      setStepObjective();
      events.emit('hud:toast', { text: def.intro, kind: 'info' });
      events.emit('sound:play', { name: 'ui' });
      if (def.wantedOnStart) state.addWanted(def.wantedOnStart, def.id);
      return true;
    }

    function endMission() {
      active = null;
      ctx.missions.activeId = null;
      objectiveMarker.group.visible = false;
      cooldownUntil = elapsed + MARKER_COOLDOWN;
    }

    function complete() {
      if (!active) return false;
      const { def } = active;
      state.completeMission(def.reward, def.id);
      events.emit('sound:play', { name: 'success' });
      endMission();
      return true;
    }

    function fail(reason) {
      if (!active) return false;
      const { def } = active;
      state.failMission(reason || 'Mission failed', def.id);
      events.emit('sound:play', { name: 'fail' });
      endMission();
      return true;
    }

    function advanceStep() {
      const step = active.def.steps[active.stepIndex];
      if (step.wanted) state.addWanted(step.wanted, active.def.id);
      active.stepIndex += 1;
      events.emit('sound:play', { name: 'pickup' });
      if (active.stepIndex >= active.def.steps.length) complete();
      else setStepObjective();
    }

    // ---- respawn flow (contract §11) ----
    function beginRespawn(kind) {
      if (respawn) return;
      respawn = { kind, timer: RESPAWN_DELAY };
      ctx.input.lockBlocked = true;
      ctx.input.exitPointerLock && ctx.input.exitPointerLock();
      if (active) fail(kind === 'busted' ? 'Busted by the VSPD' : 'You were wasted');
    }

    function doRespawn() {
      const kind = respawn.kind;
      respawn = null;
      if (ctx.vehicles && ctx.vehicles.forceExit) ctx.vehicles.forceExit();
      const sp = (ctx.world && ctx.world.spawnPoint) || FALLBACK.spawn;
      if (ctx.player && ctx.player.teleport) {
        ctx.player.teleport(sp.x, sp.z, sp.heading || 0);
      }
      state.setWanted(0, 'respawn');
      const fee = Math.min(100, Math.max(0, state.player.money));
      if (fee > 0) state.addMoney(-fee, kind === 'busted' ? 'bail' : 'hospital');
      state.revivePlayer({ health: state.player.maxHealth });
      state.resetMission && state.resetMission();
      ctx.input.lockBlocked = false;
      events.emit('hud:toast', {
        text: kind === 'busted' ? 'Released. Stay out of trouble.' : 'Patched up at the hospital.',
        kind: 'info'
      });
    }

    // ---- wanted hooks ----
    unsub.push(events.on('ped:hit', (p) => {
      if (!p) return;
      const key = p.pedId != null ? String(p.pedId) : 'unknown';
      if (elapsed - (recentPedHits.get(key) || -99) < 2) return;
      recentPedHits.set(key, elapsed);
      if (elapsed - lastPedWantedAt < 1) return;
      lastPedWantedAt = elapsed;
      state.addWanted(1, 'hit-and-run');
      events.emit('sound:play', { name: 'star' });
    }));

    unsub.push(events.on('vehicle:collision', (p) => {
      if (!p || p.other !== 'vehicle') return;
      const pv = ctx.vehicles && ctx.vehicles.getPlayerVehicle
        ? ctx.vehicles.getPlayerVehicle() : null;
      const isPlayer = pv ? p.vehicleId === pv.id : inVehicle();
      if (!isPlayer || (p.impact || 0) < 14) return;
      if (elapsed - lastCrashWantedAt < 15) return;
      lastCrashWantedAt = elapsed;
      state.addWanted(1, 'reckless-driving');
    }));

    unsub.push(events.on('player:died', () => beginRespawn('wasted')));
    unsub.push(events.on('police:busted', () => beginRespawn('busted')));

    ctx.missions = {
      defs: DEFS,
      activeId: null,
      markers: startMarkers.map((m) => ({
        id: m.def.id, title: m.def.title, group: m.group
      })),
      start, fail, complete
    };

    this._update = (dt, realDt) => {
      elapsed += dt;

      // Marker animation (cheap: 4 groups).
      const bob = Math.sin(elapsed * 2.4) * 0.25;
      for (const m of startMarkers) {
        m.gem.position.y = 2.4 + bob;
        m.gem.rotation.y += dt * 1.8;
      }
      objectiveMarker.gem.position.y = 2.4 + bob;
      objectiveMarker.gem.rotation.y += dt * 2.6;

      // Respawn runs on real time so the card lasts 2.5 s even if dt stalls.
      if (respawn) {
        respawn.timer -= realDt;
        if (respawn.timer <= 0) doRespawn();
        return;
      }

      const pos = playerPos();
      if (!pos) return;

      if (!active) {
        const show = elapsed >= cooldownUntil;
        for (const m of startMarkers) {
          m.group.visible = show;
          if (show && dist2(pos, m.group.position) <= START_RADIUS * START_RADIUS) {
            start(m.def.id);
            break;
          }
        }
        return;
      }
      for (const m of startMarkers) m.group.visible = false;

      if (active.def.timeLimit) {
        active.timeLeft -= dt;
        if (active.timeLeft <= 0) { fail('Out of time'); return; }
      }

      const step = active.def.steps[active.stepIndex];
      if (step.kind === 'inVehicle') {
        if (inVehicle()) advanceStep();
      } else if (step.kind === 'reach') {
        const target = hotspot(step.at);
        const R = step.radius || (target && target.r) || REACH_RADIUS;
        if (dist2(pos, target) <= R * R) advanceStep();
      }
    };

    this._dispose = () => {
      for (const off of unsub) off && off();
      for (const m of startMarkers) scene.remove(m.group);
      scene.remove(objectiveMarker.group);
      if (ctx.missions) ctx.missions = null;
    };
  },

  update(dt, ctx) {
    if (this._update) this._update(dt, (ctx.time && ctx.time.realDt) || dt);
  },

  dispose() {
    if (this._dispose) this._dispose();
  }
};
```
