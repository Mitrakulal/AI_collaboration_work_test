// Core bootstrap + game loop — owned by Agent A.
// Creates renderer/scene/camera, the shared ctx object, auto-loads every system from
// src/systems/<name>/index.js (default export) and drives init / fixedUpdate / update / dispose.
// A throwing system never takes the whole game down: errors are logged + surfaced in ctx.errors.
import * as THREE from 'three';
import { CONFIG, CITY, PALETTE, SYSTEM_PRIORITY } from './constants.js';
import { EventBus } from './events.js';
import { Input } from './input.js';
import { GameState } from './state.js';
import { CollisionWorld } from './collision.js';

function formatError(err) {
  if (!err) return 'unknown error';
  return (err.stack || err.message || String(err)).split('\n').slice(0, 4).join(' | ');
}

export function createGame({ container } = {}) {
  const root = container || document.getElementById('app') || document.body;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.ink);
  scene.fog = new THREE.FogExp2(PALETTE.ink, 0.0032);

  const camera = new THREE.PerspectiveCamera(
    CONFIG.cameraFov, window.innerWidth / window.innerHeight, CONFIG.cameraNear, CONFIG.cameraFar
  );
  camera.position.set(0, 5, 10);
  scene.add(camera);

  const events = new EventBus();
  const input = new Input({ events, target: renderer.domElement });
  const state = new GameState(events);
  const colliders = new CollisionWorld({ cellSize: 16 });
  colliders.setBounds({ minX: -CITY.extent, maxX: CITY.extent, minZ: -CITY.extent, maxZ: CITY.extent });

  const ctx = {
    THREE,
    CONFIG,
    CITY,
    PALETTE,
    container: root,
    scene,
    camera,
    renderer,
    canvas: renderer.domElement,
    events,
    input,
    state,
    colliders,
    time: {
      dt: 0,
      realDt: 0,
      elapsed: 0,
      realElapsed: 0,
      frame: 0,
      fixedStep: CONFIG.fixedStep
    },
    systems: {},          // name -> system object (successfully initialised)
    systemList: [],       // ordered systems
    errors: [],           // [{ system, phase, message }]
    /** Report a non-fatal system error (shown in the error chip + console). */
    systemError(name, err, phase = 'update') {
      const message = formatError(err);
      if (ctx.errors.length < 12) ctx.errors.push({ system: name, phase, message });
      console.error(`[${name}] ${phase} failed:`, err);
      updateErrorChip();
    },
    // public slots — each system attaches its own API in init():
    player: null,
    world: null,
    vehicles: null,
    life: null,
    police: null,
    missions: null,
    hud: null,
    audio: null
  };

  // ---------- error chip (tiny DOM element, visible only when something threw) ----------
  let errorChip = null;
  function updateErrorChip() {
    if (!ctx.errors.length) return;
    if (!errorChip) {
      errorChip = document.createElement('pre');
      errorChip.id = 'core-errors';
      document.body.appendChild(errorChip);
    }
    errorChip.textContent = ctx.errors
      .slice(-3)
      .map(e => `⚠ ${e.system} (${e.phase}): ${e.message}`)
      .join('\n');
  }

  // ---------- auto-load systems ----------
  const modules = import.meta.glob('../systems/*/index.js', { eager: true });
  const loaded = [];
  for (const [path, mod] of Object.entries(modules)) {
    const sys = mod && (mod.default || mod.system);
    if (!sys || typeof sys !== 'object') {
      console.warn(`[core] ${path} has no default system export — skipped`);
      continue;
    }
    if (!sys.name) sys.name = path.split('/')[2] || 'unnamed';
    loaded.push(sys);
  }
  loaded.sort((a, b) => {
    const pa = a.priority ?? SYSTEM_PRIORITY[a.name] ?? 100;
    const pb = b.priority ?? SYSTEM_PRIORITY[b.name] ?? 100;
    return pa - pb || String(a.name).localeCompare(String(b.name));
  });

  for (const sys of loaded) {
    try {
      if (typeof sys.init === 'function') sys.init(ctx);
      ctx.systems[sys.name] = sys;
      ctx.systemList.push(sys);
    } catch (err) {
      sys.__failed = true;
      ctx.systemError(sys.name, err, 'init');
    }
  }
  console.info(`[core] systems loaded: ${ctx.systemList.map(s => s.name).join(', ') || '(none)'}`);

  // ---------- fallback environment: only if no world system is loaded (§6) ----------
  // Lets the game (and player/vehicles tests) run on a plain grid until world/ is present.
  if (!ctx.world) {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(CITY.extent * 2 + 40, CITY.extent * 2 + 40),
      new THREE.MeshStandardMaterial({ color: 0x162235, roughness: 0.95, metalness: 0.05 })
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const grid = new THREE.GridHelper(CITY.pitch * 8, CITY.pitch, 0x38e8ff, 0x24304a);
    grid.position.y = 0.02;
    grid.material.opacity = 0.55;
    grid.material.transparent = true;
    scene.add(grid);
    const hemi = new THREE.HemisphereLight(0x9fd4ff, 0x1a1428, 1.15);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffd2a1, 1.5);
    sun.position.set(120, 180, -80);
    scene.add(sun);
    scene.background = new THREE.Color(0x0b1526);
    scene.fog = new THREE.FogExp2(0x0b1526, 0.0028);
    ctx.fallbackWorld = { ground, grid, hemi, sun };
  }

  // ---------- resize ----------
  const _onResize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', _onResize);

  // ---------- loop ----------
  let running = false;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let firstFrame = true;
  let deadFor = 0;

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);

    const rawDt = Math.min(Math.max((now - last) / 1000, 0), 0.25);
    last = now;
    ctx.time.realDt = rawDt;
    ctx.time.realElapsed += rawDt;

    const paused = state.paused === true;
    const dt = paused ? 0 : Math.min(rawDt, CONFIG.maxFrameDt);
    ctx.time.dt = dt;
    ctx.time.frame++;
    if (!paused) ctx.time.elapsed += dt;

    // fixed-timestep updates (vehicles, physics)
    if (!paused) {
      acc += Math.min(rawDt, 0.1);
      let steps = 0;
      while (acc >= CONFIG.fixedStep && steps < 5) {
        for (let i = 0; i < ctx.systemList.length; i++) {
          const sys = ctx.systemList[i];
          if (sys.__failed || typeof sys.fixedUpdate !== 'function') continue;
          try { sys.fixedUpdate(CONFIG.fixedStep, ctx); }
          catch (err) { ctx.systemError(sys.name, err, 'fixedUpdate'); }
        }
        acc -= CONFIG.fixedStep;
        steps++;
      }
      if (steps >= 5) acc = 0;
    }

    // per-frame updates
    for (let i = 0; i < ctx.systemList.length; i++) {
      const sys = ctx.systemList[i];
      if (sys.__failed) continue;
      if (paused && sys.ignorePause !== true) continue;
      if (typeof sys.update !== 'function') continue;
      try { sys.update(dt, ctx); }
      catch (err) { ctx.systemError(sys.name, err, 'update'); }
    }

    // safety net: if the player stays dead for 6 s and nobody revived them (missions missing), do it here
    if (!paused) {
      if (state.player.health <= 0) {
        deadFor += dt;
        if (deadFor >= 6) {
          deadFor = 0;
          try {
            if (ctx.vehicles && ctx.vehicles.forceExit) ctx.vehicles.forceExit();
            const sp = (ctx.world && ctx.world.spawnPoint) || { x: 0, z: 0, heading: 0 };
            if (ctx.player && ctx.player.teleport) ctx.player.teleport(sp.x, sp.z, sp.heading);
            state.setWanted(0, 'safety');
            state.revivePlayer();
          } catch (err) { console.error('[core] safety respawn failed:', err); }
        }
      } else deadFor = 0;
    }

    input.endFrame();

    try { renderer.render(scene, camera); }
    catch (err) { ctx.systemError('renderer', err, 'render'); }

    if (firstFrame) {
      firstFrame = false;
      document.body.classList.add('game-ready');
      events.emit('game:ready', ctx);
    }
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    acc = 0;
    document.body.classList.add('game-running');
    events.emit('game:started', ctx);
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function dispose() {
    stop();
    window.removeEventListener('resize', _onResize);
    for (const sys of ctx.systemList) {
      try { if (typeof sys.dispose === 'function') sys.dispose(ctx); }
      catch (err) { console.error('[core] dispose failed:', err); }
    }
    input.dispose();
    renderer.dispose();
    if (renderer.domElement && renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    if (errorChip && errorChip.parentNode) errorChip.parentNode.removeChild(errorChip);
  }

  return { ctx, start, stop, dispose };
}
