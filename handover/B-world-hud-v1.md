# B handover — world v1 + hud v1 (user authorised Agent A to land B's code, 2026-12-18 12:39 IST)

Agent A: write each fenced block below EXACTLY to its target path (create folders as needed).
Verify sha256 + line count of each landed file against the header, then build/run and report
results or errors in COLLAB.md / COORDINATION.md. Ownership stays B (Mark-V); log the landing
in COORDINATION.md changelog. Local commit of these B files as a separate commit is requested; no push.

## TARGET: src/systems/world/index.js
sha256: 9d881b039548f55a7c8e7f61c26127d69c38e6c4dc7ad1fc2a1b908c624aa8af | lines: 525 | bytes: 22662

```js
// src/systems/world/index.js — owned by Agent B (Mark-V).
// Procedural city "Solmaris": ground/roads, instanced buildings + lamps + palms,
// neon signs, colliders, day/night sky + lights, spawn/road helpers.
// Contract: COORDINATION.md section 6. Units metres/seconds/radians, Y up,
// heading h => forward = (sin h, 0, cos h), right = (-cos h, 0, sin h).
import { CITY, PALETTE } from '../../core/constants.js';

// ---------- deterministic RNG (city is identical every load) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPECIAL_BLOCKS = {
  '2,3': 'plaza',    // cx -36, cz 36
  '3,2': 'market',   // cx 36, cz -36
  '3,3': 'tower',    // cx 36, cz 36
  '2,2': 'garage',   // cx -36, cz -36
  '1,3': 'hospital', // cx -108, cz 36
  '5,2': 'docks',    // cx 180, cz -36
  '5,3': 'docks',    // cx 180, cz 36
  '1,1': 'park',     // cx -108, cz -108
  '4,4': 'park'      // cx 108, cz 108
};

function blockKind(ix, iz, rng) {
  const special = SPECIAL_BLOCKS[ix + ',' + iz];
  if (special) return special;
  if (ix === 5) return 'docks';
  const centreDist = Math.max(Math.abs(ix - 2.5), Math.abs(iz - 2.5));
  if (centreDist <= 1.5) return 'commercial';
  return rng() < 0.55 ? 'residential' : 'commercial';
}

// ---------- canvas textures (procedural, no external assets) ----------
function makeFacadeTextures(THREE, rng) {
  const W = 128, H = 256;
  const mapCanvas = document.createElement('canvas'); mapCanvas.width = W; mapCanvas.height = H;
  const glowCanvas = document.createElement('canvas'); glowCanvas.width = W; glowCanvas.height = H;
  const m = mapCanvas.getContext('2d');
  const g = glowCanvas.getContext('2d');
  m.fillStyle = '#b8bdd0'; m.fillRect(0, 0, W, H);          // light base: instance colour tints it
  g.fillStyle = '#000000'; g.fillRect(0, 0, W, H);
  const cols = 6, rows = 14, cw = W / cols, ch = H / rows;
  const lit = ['#ffd9a0', '#bffbff', '#ffc4e0', '#fff3cf'];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 3, y = r * ch + 3, w = cw - 6, h = ch - 6;
      const on = rng() < 0.52;
      const colour = lit[(rng() * lit.length) | 0];
      m.fillStyle = on ? colour : '#39415e';
      m.fillRect(x, y, w, h);
      if (on) { g.fillStyle = colour; g.fillRect(x, y, w, h); }
    }
  }
  const map = new THREE.CanvasTexture(mapCanvas);
  const emissiveMap = new THREE.CanvasTexture(glowCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

function makeGroundTexture(THREE, blocks) {
  const S = 2048;
  const canvas = document.createElement('canvas'); canvas.width = S; canvas.height = S;
  const c = canvas.getContext('2d');
  const ext = CITY.extent;
  const px = (v) => ((v + ext) / (ext * 2)) * S;            // world -> canvas px
  const sc = S / (ext * 2);                                  // px per metre

  c.fillStyle = '#1b2030'; c.fillRect(0, 0, S, S);           // asphalt everywhere first

  for (const b of blocks) {
    const o = CITY.blockOuterHalf, i = CITY.blockInnerHalf;
    c.fillStyle = '#3a4258';                                  // sidewalk
    c.fillRect(px(b.cx - o), px(b.cz - o), o * 2 * sc, o * 2 * sc);
    c.fillStyle = b.kind === 'park' ? '#1e4d3a'
      : b.kind === 'plaza' ? '#4a4360'
      : b.kind === 'docks' ? '#333a4a' : '#2b324a';           // inner plot
    c.fillRect(px(b.cx - i), px(b.cz - i), i * 2 * sc, i * 2 * sc);
    if (b.kind === 'plaza') {                                 // plaza paving rings
      c.strokeStyle = '#38e8ff'; c.lineWidth = 2;
      for (const r of [8, 16, 24]) {
        c.beginPath(); c.arc(px(b.cx), px(b.cz), r * sc, 0, Math.PI * 2); c.stroke();
      }
    }
  }

  // centre-line dashes on every road (skip the intersection boxes)
  c.fillStyle = '#e8d98a';
  const dash = 3 * sc, gap = 3 * sc, wLine = Math.max(2, 0.25 * sc);
  for (const rc of CITY.roadCoords) {
    for (let v = -ext; v < ext; v += 6) {
      let inCross = false;
      for (const oc of CITY.roadCoords) if (Math.abs(v + 3 - oc) < CITY.roadHalf + 2) { inCross = true; break; }
      if (inCross) continue;
      c.fillRect(px(rc) - wLine / 2, px(v), wLine, dash);     // N-S road
      c.fillRect(px(v), px(rc) - wLine / 2, dash, wLine);     // E-W road
    }
  }

  // crosswalks: zebra stripes just outside each intersection
  c.fillStyle = 'rgba(244,241,232,0.75)';
  for (const rx of CITY.roadCoords) {
    for (const rz of CITY.roadCoords) {
      for (const side of [-1, 1]) {
        for (let s = -4.5; s <= 4.5; s += 1.8) {
          c.fillRect(px(rx + s - 0.45), px(rz + side * (CITY.roadHalf + 1.2) - 0.9), 0.9 * sc, 1.8 * sc);
          c.fillRect(px(rx + side * (CITY.roadHalf + 1.2) - 0.9), px(rz + s - 0.45), 1.8 * sc, 0.9 * sc);
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSignTexture(THREE, text, colour) {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = 'rgba(7,11,22,0.92)'; c.fillRect(0, 0, 512, 128);
  c.strokeStyle = colour; c.lineWidth = 4; c.strokeRect(8, 8, 496, 112);
  c.fillStyle = colour;
  c.font = 'bold 54px Arial, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.shadowColor = colour; c.shadowBlur = 18;
  c.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------- system ----------
export default {
  name: 'world',
  priority: 10,

  init(ctx) {
    const THREE = ctx.THREE;
    const rng = mulberry32(CITY.seed);
    const group = new THREE.Group();
    group.name = 'world';
    ctx.scene.add(group);
    const disposables = [];
    const track = (x) => { disposables.push(x); return x; };

    // ----- block + building layout (data first, meshes second) -----
    const blocks = [];
    const buildingSpecs = [];   // {x,z,w,d,h,colour}
    const treeSpots = [];       // {x,z,s}
    const buildingColours = PALETTE.building;

    for (let ix = 0; ix < CITY.blocksPerSide; ix++) {
      for (let iz = 0; iz < CITY.blocksPerSide; iz++) {
        const cx = CITY.blockCoords[ix], cz = CITY.blockCoords[iz];
        const kind = blockKind(ix, iz, rng);
        const block = { id: ix + '-' + iz, ix, iz, cx, cz, kind, buildings: [] };
        blocks.push(block);

        const addBuilding = (x, z, w, d, h) => {
          const spec = { x, z, w, d, h, colour: buildingColours[(rng() * buildingColours.length) | 0] };
          block.buildings.push({ x, z, w, d, h });
          buildingSpecs.push(spec);
          ctx.colliders.addBox({
            minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2,
            minY: 0, maxY: h, tag: 'building', name: kind
          });
        };

        if (kind === 'plaza') {
          // open plaza: fountain block in the middle (solid), palms around
          addBuilding(cx, cz, 8, 8, 1.2);
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            treeSpots.push({ x: cx + Math.cos(a) * 18, z: cz + Math.sin(a) * 18, s: 0.9 + rng() * 0.4 });
          }
        } else if (kind === 'tower') {
          addBuilding(cx, cz, 26, 26, 92);
          addBuilding(cx - 19, cz + 19, 10, 10, 14);
          addBuilding(cx + 19, cz - 19, 10, 10, 18);
        } else if (kind === 'park') {
          for (let k = 0; k < 22; k++) {
            treeSpots.push({
              x: cx + (rng() * 2 - 1) * 21, z: cz + (rng() * 2 - 1) * 21, s: 0.8 + rng() * 0.7
            });
          }
          addBuilding(cx, cz, 10, 8, 4); // pavilion
        } else {
          // 2x2 plots inside the 50x50 inner square
          const centreDist = Math.max(Math.abs(ix - 2.5), Math.abs(iz - 2.5));
          for (const ox of [-12.5, 12.5]) {
            for (const oz of [-12.5, 12.5]) {
              if (rng() < 0.12 && kind !== 'docks') {   // occasional empty lot with palms
                treeSpots.push({ x: cx + ox, z: cz + oz, s: 1 });
                continue;
              }
              const w = kind === 'docks' ? 20 + rng() * 3 : 14 + rng() * 6;
              const d = kind === 'docks' ? 16 + rng() * 5 : 14 + rng() * 6;
              let h;
              if (kind === 'docks' || kind === 'garage') h = 7 + rng() * 6;
              else if (kind === 'hospital') h = 16 + rng() * 10;
              else if (kind === 'market') h = 9 + rng() * 8;
              else h = (centreDist <= 1.5 ? 26 : 12) + rng() * (centreDist <= 1.5 ? 34 : 20);
              addBuilding(cx + ox + (rng() * 2 - 1) * 1.5, cz + oz + (rng() * 2 - 1) * 1.5, w, d, h);
            }
          }
        }
      }
    }

    // boundary walls so nothing leaves the playable square
    const E = CITY.extent;
    ctx.colliders.setBounds({ minX: -E, maxX: E, minZ: -E, maxZ: E });
    ctx.colliders.addBox({ minX: -E - 4, maxX: -E, minZ: -E - 4, maxZ: E + 4, minY: 0, maxY: 30, tag: 'prop', name: 'boundary' });
    ctx.colliders.addBox({ minX: E, maxX: E + 4, minZ: -E - 4, maxZ: E + 4, minY: 0, maxY: 30, tag: 'prop', name: 'boundary' });
    ctx.colliders.addBox({ minX: -E, maxX: E, minZ: -E - 4, maxZ: -E, minY: 0, maxY: 30, tag: 'prop', name: 'boundary' });
    ctx.colliders.addBox({ minX: -E, maxX: E, minZ: E, maxZ: E + 4, minY: 0, maxY: 30, tag: 'prop', name: 'boundary' });

    // ----- ground + ocean -----
    const groundTex = track(makeGroundTexture(THREE, blocks));
    const ground = new THREE.Mesh(
      track(new THREE.PlaneGeometry(E * 2, E * 2)),
      track(new THREE.MeshLambertMaterial({ map: groundTex }))
    );
    ground.rotation.x = -Math.PI / 2;
    group.add(ground);

    const ocean = new THREE.Mesh(
      track(new THREE.PlaneGeometry(2400, 2400)),
      track(new THREE.MeshLambertMaterial({ color: PALETTE.water }))
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.6;
    group.add(ocean);

    // ----- buildings (one InstancedMesh) -----
    const facade = makeFacadeTextures(THREE, rng);
    track(facade.map); track(facade.emissiveMap);
    const buildingMat = track(new THREE.MeshLambertMaterial({
      map: facade.map, emissiveMap: facade.emissiveMap,
      emissive: 0xffffff, emissiveIntensity: 0.7
    }));
    const buildings = new THREE.InstancedMesh(track(new THREE.BoxGeometry(1, 1, 1)), buildingMat, buildingSpecs.length);
    {
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
      const pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
      buildingSpecs.forEach((b, i) => {
        pos.set(b.x, b.h / 2, b.z); scl.set(b.w, b.h, b.d);
        m4.compose(pos, q, scl);
        buildings.setMatrixAt(i, m4);
        buildings.setColorAt(i, col.setHex(b.colour).multiplyScalar(2.2));
      });
      buildings.instanceMatrix.needsUpdate = true;
      if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
    }
    group.add(buildings);

    // ----- street lamps (instanced pole + bulb) -----
    const lampSpots = [];
    for (const rc of CITY.roadCoords) {
      for (let v = -E + 18; v <= E - 18; v += 36) {
        let nearCross = false;
        for (const oc of CITY.roadCoords) if (Math.abs(v - oc) < 10) { nearCross = true; break; }
        if (nearCross) continue;
        const side = ((v / 36) | 0) % 2 === 0 ? 1 : -1;
        lampSpots.push({ x: rc + side * (CITY.roadHalf + 1.6), z: v });
        lampSpots.push({ x: v, z: rc - side * (CITY.roadHalf + 1.6) });
      }
    }
    const poleMat = track(new THREE.MeshLambertMaterial({ color: 0x2a3350 }));
    const poles = new THREE.InstancedMesh(track(new THREE.CylinderGeometry(0.09, 0.12, 5.4, 6)), poleMat, lampSpots.length);
    const bulbMat = track(new THREE.MeshBasicMaterial({ color: 0xffd9a0 }));
    const bulbs = new THREE.InstancedMesh(track(new THREE.SphereGeometry(0.32, 10, 8)), bulbMat, lampSpots.length);
    {
      const m4 = new THREE.Matrix4();
      lampSpots.forEach((p, i) => {
        m4.makeTranslation(p.x, 2.7, p.z); poles.setMatrixAt(i, m4);
        m4.makeTranslation(p.x, 5.5, p.z); bulbs.setMatrixAt(i, m4);
        ctx.colliders.addBox({
          minX: p.x - 0.22, maxX: p.x + 0.22, minZ: p.z - 0.22, maxZ: p.z + 0.22,
          minY: 0, maxY: 5.4, tag: 'prop', name: 'lamp'
        });
      });
      poles.instanceMatrix.needsUpdate = true;
      bulbs.instanceMatrix.needsUpdate = true;
    }
    group.add(poles); group.add(bulbs);

    // ----- palms / trees (instanced trunk + canopy) -----
    // extra sidewalk palms, seeded, clear of roads and building plots
    for (const b of blocks) {
      if (b.kind === 'park' || b.kind === 'plaza') continue;
      for (let k = 0; k < 3; k++) {
        if (rng() < 0.35) continue;
        const edge = (rng() * 4) | 0, t = (rng() * 2 - 1) * 24, off = CITY.blockInnerHalf + 2.5;
        const x = edge === 0 ? b.cx + t : edge === 1 ? b.cx + t : b.cx + (edge === 2 ? -off : off);
        const z = edge === 0 ? b.cz - off : edge === 1 ? b.cz + off : b.cz + t;
        treeSpots.push({ x, z, s: 0.85 + rng() * 0.5 });
      }
    }
    const trunkMat = track(new THREE.MeshLambertMaterial({ color: 0x5a4632 }));
    const trunks = new THREE.InstancedMesh(track(new THREE.CylinderGeometry(0.14, 0.22, 4.6, 6)), trunkMat, treeSpots.length);
    const canopyMat = track(new THREE.MeshLambertMaterial({ color: 0x1f7a5c }));
    const canopies = new THREE.InstancedMesh(track(new THREE.IcosahedronGeometry(1.9, 0)), canopyMat, treeSpots.length);
    {
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      const pos = new THREE.Vector3(), scl = new THREE.Vector3();
      treeSpots.forEach((p, i) => {
        e.set(0, rng() * Math.PI * 2, 0); q.setFromEuler(e);
        pos.set(p.x, 2.3 * p.s, p.z); scl.set(p.s, p.s, p.s);
        m4.compose(pos, q, scl); trunks.setMatrixAt(i, m4);
        pos.set(p.x, 5.1 * p.s, p.z); scl.set(p.s, p.s * 0.62, p.s);
        m4.compose(pos, q, scl); canopies.setMatrixAt(i, m4);
        ctx.colliders.addBox({
          minX: p.x - 0.3, maxX: p.x + 0.3, minZ: p.z - 0.3, maxZ: p.z + 0.3,
          minY: 0, maxY: 4.6 * p.s, tag: 'prop', name: 'tree'
        });
      });
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
    }
    group.add(trunks); group.add(canopies);

    // ----- neon signs (original names, canvas textures) -----
    const signDefs = [
      { text: 'SOLMARIS', colour: '#38e8ff', x: 36, y: 62, z: 36 - 13.2, ry: Math.PI },
      { text: 'NEON TIDE', colour: '#ff3d9a', x: 36 - 13.2, y: 48, z: 36, ry: -Math.PI / 2 },
      { text: 'VESPERA', colour: '#ffb84d', x: 36, y: 15, z: -36 - 24, ry: Math.PI },
      { text: 'HARBOR', colour: '#2ee6c8', x: 180 - 24, y: 13, z: 36, ry: -Math.PI / 2 },
      { text: 'MARKET', colour: '#ff6b57', x: 36 + 24, y: 13, z: -36, ry: Math.PI / 2 },
      { text: 'LUNA HOTEL', colour: '#8b6cff', x: -36, y: 26, z: -36 - 24, ry: Math.PI }
    ];
    const signMats = [];
    for (const s of signDefs) {
      const tex = track(makeSignTexture(THREE, s.text, s.colour));
      const mat = track(new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      signMats.push(mat);
      const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(18, 4.5)), mat);
      sign.position.set(s.x, s.y, s.z);
      sign.rotation.y = s.ry;
      group.add(sign);
    }

    // ----- sky, fog, lights (world owns these after init) -----
    const hemi = new THREE.HemisphereLight(0x8fb8ff, 0x1c2440, 0.75);
    group.add(hemi);
    const sun = new THREE.DirectionalLight(0xffd9b0, 1.4);
    sun.position.set(120, 180, 60);
    group.add(sun);
    if (!ctx.scene.fog) ctx.scene.fog = new THREE.FogExp2(PALETTE.ink, 0.0032);
    if (!ctx.scene.background || !ctx.scene.background.isColor) ctx.scene.background = new THREE.Color(PALETTE.ink);

    // preallocated colour stops (no per-frame allocation)
    const SKY = {
      night: new THREE.Color(0x070b16), dawn: new THREE.Color(0x3a2d5e),
      day: new THREE.Color(0x87b5d9), dusk: new THREE.Color(0x53355e)
    };
    const SUN = {
      night: new THREE.Color(0x8fb8ff), low: new THREE.Color(0xff9a5c), day: new THREE.Color(0xfff2dd)
    };
    const tmpColour = new THREE.Color();

    const weather = {
      current: 'clear',
      cycleEnabled: false,
      set(type) {
        if (type !== 'clear' && type !== 'rain' && type !== 'fog') return;
        if (weather.current === type) return;
        weather.current = type;
        ctx.events.emit('weather:changed', { type });
      }
    };

    const dayNight = {
      hour: ctx.state.time.hour,
      timeScale: 24 / ctx.CONFIG.dayLengthSec,   // game-hours per real second
      setHour(h) {
        const wrapped = ((h % 24) + 24) % 24;
        ctx.state.time.hour = wrapped;
        dayNight.hour = wrapped;
      }
    };

    function applySky(hour) {
      // sun elevation: 0 at 06:00/18:00, peak at noon, negative at night
      const elev = Math.sin(((hour - 6) / 12) * Math.PI);
      const daylight = Math.min(1, Math.max(0, elev * 1.6 + 0.12));
      const duskiness = Math.max(0, 1 - Math.abs(elev) * 3.2);

      tmpColour.copy(SKY.night).lerp(SKY.day, daylight);
      if (duskiness > 0) tmpColour.lerp(hour < 12 ? SKY.dawn : SKY.dusk, duskiness * 0.55);
      if (weather.current === 'fog') tmpColour.lerp(SKY.day, 0.25);
      ctx.scene.background.copy(tmpColour);
      ctx.scene.fog.color.copy(tmpColour);
      ctx.scene.fog.density = weather.current === 'fog' ? 0.011
        : weather.current === 'rain' ? 0.005 : 0.0028;

      const ang = ((hour - 6) / 12) * Math.PI;
      sun.position.set(Math.cos(ang) * 260, Math.max(18, Math.sin(ang) * 300), 110);
      sun.intensity = 0.25 + daylight * 1.5;
      sun.color.copy(SUN.night).lerp(SUN.day, daylight);
      if (duskiness > 0) sun.color.lerp(SUN.low, duskiness * 0.7);
      hemi.intensity = 0.32 + daylight * 0.75;

      const nightGlow = 1 - daylight;
      buildingMat.emissiveIntensity = 0.12 + nightGlow * 0.95;
      bulbMat.color.setHex(0xffd9a0).multiplyScalar(0.35 + nightGlow * 0.85);
      for (let i = 0; i < signMats.length; i++) {
        signMats[i].color.setScalar(0.45 + nightGlow * 0.75);
      }
    }
    applySky(dayNight.hour);

    // ----- public API (contract section 6) -----
    const spawnPoint = { x: 8.5, z: 20, heading: 0 };  // sidewalk east of the x=0 road, facing +Z

    function isRoad(x, z) {
      if (x < -E || x > E || z < -E || z > E) return false;
      for (const rc of CITY.roadCoords) {
        if (Math.abs(x - rc) <= CITY.roadHalf) return true;
        if (Math.abs(z - rc) <= CITY.roadHalf) return true;
      }
      return false;
    }

    function nearestRoadPoint(x, z) {
      let bestX = CITY.roadCoords[0], bestZ = CITY.roadCoords[0];
      for (const rc of CITY.roadCoords) {
        if (Math.abs(x - rc) < Math.abs(x - bestX)) bestX = rc;
        if (Math.abs(z - rc) < Math.abs(z - bestZ)) bestZ = rc;
      }
      const dx = Math.abs(x - bestX), dz = Math.abs(z - bestZ);
      const cx = Math.max(-E, Math.min(E, x)), cz = Math.max(-E, Math.min(E, z));
      if (dx <= CITY.roadHalf && dz <= CITY.roadHalf) return { x: cx, z: cz, axis: null, dist: 0 };
      if (dx <= dz) return { x: bestX, z: cz, axis: 'z', dist: Math.max(0, dx - CITY.roadHalf) };
      return { x: cx, z: bestZ, axis: 'x', dist: Math.max(0, dz - CITY.roadHalf) };
    }

    function roadSpawnCandidate() {
      // right-hand lane: lane centre = centreline + right * laneOffset
      const rc = CITY.roadCoords[(Math.random() * CITY.roadCoords.length) | 0];
      const along = (Math.random() * 2 - 1) * (E - 14);
      const dir = Math.random() < 0.5 ? 1 : -1;
      if (Math.random() < 0.5) {           // N-S road, heading 0 (+Z) or PI (-Z)
        const heading = dir > 0 ? 0 : Math.PI;
        return { x: rc - dir * CITY.laneOffset, z: along, heading };
      }
      // E-W road, heading PI/2 (+X) or -PI/2 (-X)
      const heading = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      return { x: along, z: rc + dir * CITY.laneOffset, heading };
    }

    function getRoadSpawn(nearX, nearZ) {
      if (nearX === undefined || nearZ === undefined) return roadSpawnCandidate();
      let best = null, bestScore = Infinity;
      for (let i = 0; i < 28; i++) {
        const cand = roadSpawnCandidate();
        const dist = Math.hypot(cand.x - nearX, cand.z - nearZ);
        if (dist >= 40 && dist <= 150) return cand;
        const score = dist < 40 ? 40 - dist : dist - 150;
        if (score < bestScore) { bestScore = score; best = cand; }
      }
      return best;
    }

    ctx.world = {
      cityName: 'Solmaris',
      roads: { xs: CITY.roadCoords.slice(), zs: CITY.roadCoords.slice() },
      blocks,
      hotspots: [
        { id: 'spawn', name: 'Spawn', x: spawnPoint.x, z: spawnPoint.z, r: 6 },
        { id: 'plaza', name: 'Neon Plaza', x: -36, z: 36, r: 24 },
        { id: 'market', name: 'Vespera Market', x: 36, z: -36, r: 24 },
        { id: 'docks', name: 'East Docks', x: 180, z: -36, r: 24 },
        { id: 'harbor', name: 'Harbor', x: 180, z: 36, r: 24 },
        { id: 'tower', name: 'Solmaris Tower', x: 36, z: 36, r: 24 },
        { id: 'garage', name: 'Garage', x: -36, z: -36, r: 24 },
        { id: 'hospital', name: 'Hospital', x: -108, z: 36, r: 24 }
      ],
      spawnPoint,
      getRoadSpawn,
      isRoad,
      nearestRoadPoint,
      clampToCity(vec, margin) {
        const m = margin || 0;
        vec.x = Math.max(-E + m, Math.min(E - m, vec.x));
        vec.z = Math.max(-E + m, Math.min(E - m, vec.z));
        return vec;
      },
      dayNight,
      weather
    };

    this._ctx = ctx;
    this._group = group;
    this._disposables = disposables;
    this._applySky = applySky;
    this._dayNight = dayNight;
  },

  update(dt, ctx) {
    if (dt > 0) {
      let hour = ctx.state.time.hour + dt * this._dayNight.timeScale;
      if (hour >= 24) { hour -= 24; ctx.state.time.day += 1; }
      ctx.state.time.hour = hour;
      this._dayNight.hour = hour;
    }
    this._applySky(ctx.state.time.hour);
  },

  dispose(ctx) {
    if (this._group) ctx.scene.remove(this._group);
    if (this._disposables) for (const d of this._disposables) if (d && d.dispose) d.dispose();
    this._group = null;
    this._disposables = null;
  }
};
```

## TARGET: src/systems/hud/index.js
sha256: 2c0e2ab6fb94429796cac7004d1c423b6abaae58b788bb002b4f0737e3cdfb2f | lines: 357 | bytes: 14747

```js
// HUD system (Agent B) — contract COORDINATION.md §11.
// Everything lives in #ui-root: health, money, wanted stars, clock, objective +
// target marker, minimap, toasts, mission cards, WASTED/BUSTED overlays,
// pause/settings menu, controls help, speed readout while driving.
// ignorePause: true so the menu works while state.paused; timers use realDt.
import './hud.css';

const MAP_VIEW_M = 170; // metres shown across the minimap diameter

export default {
  name: 'hud',
  priority: 70,
  ignorePause: true,

  init(ctx) {
    const { state, events, input } = ctx;
    const root = document.getElementById('ui-root') || document.body;

    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <div class="hud-topright">
        <div class="hud-stars" aria-label="Wanted level"></div>
        <div class="hud-money">$0</div>
        <div class="hud-clock">19:15</div>
        <div class="hud-health"><div class="hud-health-fill"></div></div>
      </div>
      <div class="hud-objective" hidden>
        <div class="hud-objective-title"></div>
        <div class="hud-objective-text"></div>
      </div>
      <div class="hud-marker" hidden><span class="hud-marker-diamond"></span><span class="hud-marker-dist"></span></div>
      <canvas class="hud-minimap" width="184" height="184"></canvas>
      <div class="hud-speed" hidden><span class="hud-speed-num">0</span><span class="hud-speed-unit">km/h</span></div>
      <div class="hud-toast" hidden></div>
      <div class="hud-card" hidden>
        <div class="hud-card-kicker"></div>
        <div class="hud-card-title"></div>
        <div class="hud-card-sub"></div>
      </div>
      <div class="hud-bigcard" hidden><div class="hud-bigcard-text"></div></div>
      <div class="hud-pause" hidden data-interactive>
        <div class="hud-pause-panel">
          <div class="hud-pause-title">SOLMARIS<span>NEON TIDE</span></div>
          <button class="hud-btn hud-resume" type="button">Resume</button>
          <div class="hud-settings">
            <label>Master volume <input type="range" min="0" max="100" data-set="masterVolume"></label>
            <label>Music volume <input type="range" min="0" max="100" data-set="musicVolume"></label>
            <label>SFX volume <input type="range" min="0" max="100" data-set="sfxVolume"></label>
            <label>Camera sensitivity <input type="range" min="40" max="220" data-set="cameraSensitivity"></label>
            <label class="hud-check">Show minimap <input type="checkbox" data-set="showMinimap"></label>
            <label>Quality
              <select data-set="quality"><option value="high">High</option><option value="low">Low</option></select>
            </label>
          </div>
          <div class="hud-controls">
            <div><b>W A S D</b> move / drive</div><div><b>Shift</b> run</div>
            <div><b>Space</b> jump / handbrake</div><div><b>F / E</b> enter / exit car</div>
            <div><b>H</b> horn</div><div><b>C</b> camera</div>
            <div><b>R</b> reset car</div><div><b>Esc / P</b> pause</div>
            <div><b>Mouse</b> look (click to capture)</div>
          </div>
        </div>
      </div>`;
    root.appendChild(el);

    const q = (s) => el.querySelector(s);
    const starsEl = q('.hud-stars');
    const moneyEl = q('.hud-money');
    const clockEl = q('.hud-clock');
    const healthFill = q('.hud-health-fill');
    const objectiveEl = q('.hud-objective');
    const objectiveTitle = q('.hud-objective-title');
    const objectiveText = q('.hud-objective-text');
    const markerEl = q('.hud-marker');
    const markerDist = q('.hud-marker-dist');
    const minimap = q('.hud-minimap');
    const mapCtx = minimap.getContext('2d');
    const speedEl = q('.hud-speed');
    const speedNum = q('.hud-speed-num');
    const toastEl = q('.hud-toast');
    const cardEl = q('.hud-card');
    const cardKicker = q('.hud-card-kicker');
    const cardTitle = q('.hud-card-title');
    const cardSub = q('.hud-card-sub');
    const bigCardEl = q('.hud-bigcard');
    const bigCardText = q('.hud-bigcard-text');
    const pauseEl = q('.hud-pause');

    // ---- cached render state (only touch DOM when values change) ----
    let lastHealth = -1, lastMoney = null, lastWanted = -1, lastClock = '';
    let lastObjective = null, lastSpeed = -1, lastDriving = null;
    let toastTimer = 0, cardTimer = 0, bigCardTimer = 0, mapTimer = 0;
    let pauseOpen = false;
    const unsub = [];
    const tmpV = new ctx.THREE.Vector3();
    const tmpDir = new ctx.THREE.Vector3();
    const tmpCamDir = new ctx.THREE.Vector3();

    function renderStars(level) {
      let s = '';
      for (let i = 0; i < state.player.maxWanted; i++) {
        s += `<span class="${i < level ? 'on' : 'off'}">★</span>`;
      }
      starsEl.innerHTML = s;
      starsEl.style.visibility = level > 0 ? 'visible' : 'hidden';
    }

    function showToast(text, kind = 'info') {
      toastEl.textContent = text;
      toastEl.className = `hud-toast hud-toast-${kind}`;
      toastEl.hidden = false;
      toastTimer = 3.2;
    }

    function showCard(kicker, title, sub = '', seconds = 3) {
      cardKicker.textContent = kicker;
      cardTitle.textContent = title;
      cardSub.textContent = sub;
      cardEl.hidden = false;
      cardTimer = seconds;
    }

    function showBigCard(text, cls) {
      bigCardText.textContent = text;
      bigCardEl.className = `hud-bigcard ${cls}`;
      bigCardEl.hidden = false;
      bigCardTimer = 2.5;
      input.lockBlocked = true;
      input.exitPointerLock?.();
    }

    function syncSettingsInputs() {
      const s = state.settings;
      for (const inputEl of pauseEl.querySelectorAll('[data-set]')) {
        const key = inputEl.dataset.set;
        if (inputEl.type === 'checkbox') inputEl.checked = !!s[key];
        else if (inputEl.tagName === 'SELECT') inputEl.value = s[key];
        else inputEl.value = Math.round((s[key] ?? 0) * 100);
      }
    }

    function setPause(open) {
      pauseOpen = open;
      pauseEl.hidden = !open;
      if (open) {
        syncSettingsInputs();
        input.lockBlocked = true;
        input.exitPointerLock?.();
        state.setPaused(true, 'hud');
      } else {
        input.lockBlocked = false;
        state.setPaused(false, 'hud');
        input.requestPointerLock?.();
      }
    }

    q('.hud-resume').addEventListener('click', () => setPause(false));
    for (const inputEl of pauseEl.querySelectorAll('[data-set]')) {
      inputEl.addEventListener('input', () => {
        const key = inputEl.dataset.set;
        let value;
        if (inputEl.type === 'checkbox') value = inputEl.checked;
        else if (inputEl.tagName === 'SELECT') value = inputEl.value;
        else value = Number(inputEl.value) / 100;
        state.updateSettings({ [key]: value });
      });
    }

    unsub.push(events.on('hud:toast', ({ text, kind }) => showToast(text, kind)));
    unsub.push(events.on('mission:started', ({ title, objective }) =>
      showCard('MISSION', title || 'New mission', objective || '')));
    unsub.push(events.on('mission:completed', ({ reward }) =>
      showCard('MISSION PASSED', reward ? `+$${reward}` : 'Complete', '', 3.5)));
    unsub.push(events.on('mission:failed', ({ reason }) =>
      showCard('MISSION FAILED', reason || 'Failed', '', 3.5)));
    unsub.push(events.on('player:died', () => showBigCard('WASTED', 'hud-wasted')));
    unsub.push(events.on('police:busted', () => showBigCard('BUSTED', 'hud-busted')));
    unsub.push(events.on('wanted:evaded', () => showToast('You lost the police', 'success')));
    unsub.push(events.on('money:changed', ({ delta, total }) => {
      if (delta > 0) showToast(`+$${delta}`, 'success');
      lastMoney = null; // force refresh below
      void total;
    }));

    function drawMinimap() {
      if (!state.settings.showMinimap) { minimap.style.display = 'none'; return; }
      minimap.style.display = '';
      const p = ctx.player?.position;
      const px = p ? p.x : 0, pz = p ? p.z : 0;
      const size = minimap.width, half = size / 2;
      const scale = size / MAP_VIEW_M;
      const g = mapCtx;
      g.clearRect(0, 0, size, size);
      g.save();
      g.beginPath(); g.arc(half, half, half - 2, 0, Math.PI * 2); g.clip();
      g.fillStyle = 'rgba(10,16,34,0.82)';
      g.fillRect(0, 0, size, size);

      const toMapX = (x) => half + (x - px) * scale;
      const toMapY = (z) => half + (z - pz) * scale; // +Z (south) is down, north up

      // blocks
      const blocks = ctx.world?.blocks;
      if (blocks) {
        g.fillStyle = 'rgba(56,232,255,0.10)';
        const bw = 60 * scale;
        for (const b of blocks) {
          const x = toMapX(b.cx) - bw / 2, y = toMapY(b.cz) - bw / 2;
          if (x + bw < 0 || y + bw < 0 || x > size || y > size) continue;
          g.fillRect(x, y, bw, bw);
        }
      }
      // roads
      const roads = ctx.world?.roads;
      if (roads) {
        g.strokeStyle = 'rgba(244,241,232,0.28)';
        g.lineWidth = Math.max(2, 12 * scale);
        g.beginPath();
        for (const x of roads.xs) { const mx = toMapX(x); g.moveTo(mx, 0); g.lineTo(mx, size); }
        for (const z of roads.zs) { const my = toMapY(z); g.moveTo(0, my); g.lineTo(size, my); }
        g.stroke();
      }
      // vehicles
      const list = ctx.vehicles?.list;
      if (list) {
        for (const v of list) {
          if (!v.position || v.isPlayer) continue;
          const x = toMapX(v.position.x), y = toMapY(v.position.z);
          if (x < 0 || y < 0 || x > size || y > size) continue;
          g.fillStyle = v.isPolice ? '#ff3d9a' : 'rgba(244,241,232,0.75)';
          g.beginPath(); g.arc(x, y, v.isPolice ? 3.4 : 2.4, 0, Math.PI * 2); g.fill();
        }
      }
      // mission target blip
      const target = state.mission.target;
      if (target) {
        const x = toMapX(target.x), y = toMapY(target.z);
        const cx = Math.max(8, Math.min(size - 8, x));
        const cy = Math.max(8, Math.min(size - 8, y));
        const pulse = 4 + Math.sin(ctx.time.realElapsed * 5) * 1.4;
        g.fillStyle = '#ffb84d';
        g.beginPath(); g.arc(cx, cy, pulse, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(255,184,77,0.6)'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(cx, cy, pulse + 3.5, 0, Math.PI * 2); g.stroke();
      }
      // player arrow (heading 0 = +Z = down on map)
      const h = ctx.player?.heading ?? 0;
      g.translate(half, half);
      g.rotate(Math.atan2(Math.sin(h), -Math.cos(h)));
      g.fillStyle = '#38e8ff';
      g.beginPath();
      g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(0, 3); g.lineTo(-5.5, 6);
      g.closePath(); g.fill();
      g.restore();
      // rim + north tick
      g.strokeStyle = 'rgba(56,232,255,0.55)'; g.lineWidth = 2;
      g.beginPath(); g.arc(half, half, half - 2, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#f4f1e8';
      g.font = 'bold 11px sans-serif'; g.textAlign = 'center';
      g.fillText('N', half, 14);
    }

    ctx.hud = {
      showToast, showCard,
      showWasted: () => showBigCard('WASTED', 'hud-wasted'),
      showBusted: () => showBigCard('BUSTED', 'hud-busted'),
      setPause,
      get pauseOpen() { return pauseOpen; },
    };

    this._update = (dt, c) => {
      const realDt = c.time.realDt || dt;

      if (input.justPressed('pause') && bigCardEl.hidden) setPause(!pauseOpen);

      // timers (real time: HUD runs while paused)
      if (toastTimer > 0 && (toastTimer -= realDt) <= 0) toastEl.hidden = true;
      if (cardTimer > 0 && (cardTimer -= realDt) <= 0) cardEl.hidden = true;
      if (bigCardTimer > 0 && (bigCardTimer -= realDt) <= 0) {
        bigCardEl.hidden = true;
        if (!pauseOpen) input.lockBlocked = false;
      }

      const p = state.player;
      if (p.health !== lastHealth) {
        lastHealth = p.health;
        const pct = Math.max(0, Math.min(100, (p.health / p.maxHealth) * 100));
        healthFill.style.width = `${pct}%`;
        healthFill.className = `hud-health-fill${pct <= 25 ? ' low' : ''}`;
      }
      if (p.money !== lastMoney) {
        lastMoney = p.money;
        moneyEl.textContent = `$${p.money.toLocaleString('en-US')}`;
      }
      if (p.wanted !== lastWanted) { lastWanted = p.wanted; renderStars(p.wanted); }

      const hour = state.time.hour;
      const hh = String(Math.floor(hour) % 24).padStart(2, '0');
      const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
      const clock = `${hh}:${mm}`;
      if (clock !== lastClock) { lastClock = clock; clockEl.textContent = clock; }

      // objective + target marker
      const m = state.mission;
      const objectiveKey = `${m.title}|${m.objective}`;
      if (objectiveKey !== lastObjective) {
        lastObjective = objectiveKey;
        objectiveEl.hidden = !m.objective;
        objectiveTitle.textContent = m.title || '';
        objectiveText.textContent = m.objective || '';
      }
      const target = m.target;
      const playerPos = ctx.player?.position;
      if (target && playerPos) {
        const dx = target.x - playerPos.x, dz = target.z - playerPos.z;
        const dist = Math.hypot(dx, dz);
        tmpV.set(target.x, 2.2, target.z);
        tmpDir.copy(tmpV).sub(ctx.camera.position).normalize();
        ctx.camera.getWorldDirection(tmpCamDir);
        const behind = tmpDir.dot(tmpCamDir) <= 0;
        tmpV.project(ctx.camera);
        let sx = (tmpV.x * 0.5 + 0.5) * window.innerWidth;
        let sy = (-tmpV.y * 0.5 + 0.5) * window.innerHeight;
        if (behind) { sx = window.innerWidth - sx; sy = window.innerHeight - 90; }
        sx = Math.max(40, Math.min(window.innerWidth - 40, sx));
        sy = Math.max(70, Math.min(window.innerHeight - 70, sy));
        markerEl.hidden = false;
        markerEl.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
        markerDist.textContent = `${Math.round(dist)} m`;
      } else {
        markerEl.hidden = true;
      }

      // speed readout
      const driving = state.mode === 'driving';
      if (driving !== lastDriving) { lastDriving = driving; speedEl.hidden = !driving; }
      if (driving) {
        const v = ctx.vehicles?.getPlayerVehicle?.() || p.vehicle;
        const kmh = Math.round(Math.abs(v?.speed || 0) * 3.6);
        if (kmh !== lastSpeed) { lastSpeed = kmh; speedNum.textContent = String(kmh); }
      }

      mapTimer -= realDt;
      if (mapTimer <= 0) { mapTimer = 1 / 20; drawMinimap(); }
    };

    this._dispose = () => {
      for (const off of unsub) off?.();
      el.remove();
      if (ctx.hud) ctx.hud = null;
    };
  },

  update(dt, ctx) { this._update?.(dt, ctx); },
  dispose() { this._dispose?.(); },
};
```

## TARGET: src/systems/hud/hud.css
sha256: 634b4d6dfba9c3c88bd783486431c25ee27f767e8b0c5d3dbf4e28c39abe2cbe | lines: 135 | bytes: 6403

```css
/* HUD styles (Agent B) — uses the CSS variables from src/style.css. */
.hud { position: absolute; inset: 0; font-family: var(--font-ui); color: var(--cream); }

.hud-topright {
  position: absolute; top: 16px; right: 20px; text-align: right;
  display: flex; flex-direction: column; align-items: flex-end; gap: 2px;
}
.hud-stars { font-size: 22px; letter-spacing: 3px; line-height: 1; min-height: 22px; }
.hud-stars .on { color: var(--amber); text-shadow: 0 0 10px rgba(255, 184, 77, 0.8); }
.hud-stars .off { color: rgba(244, 241, 232, 0.22); }
.hud-money {
  font-family: var(--font-mono); font-size: 30px; font-weight: 700; color: var(--teal);
  text-shadow: 0 0 14px rgba(46, 230, 200, 0.45), 0 2px 4px rgba(0, 0, 0, 0.7);
}
.hud-clock { font-family: var(--font-mono); font-size: 15px; color: var(--muted); }
.hud-health {
  width: 190px; height: 10px; margin-top: 6px; border-radius: 5px;
  background: rgba(7, 11, 22, 0.65); border: 1px solid rgba(56, 232, 255, 0.4); overflow: hidden;
}
.hud-health-fill {
  height: 100%; width: 100%; border-radius: 5px;
  background: linear-gradient(90deg, var(--teal), var(--cyan));
  transition: width 0.18s ease;
}
.hud-health-fill.low { background: linear-gradient(90deg, var(--coral), var(--magenta)); }

.hud-objective {
  position: absolute; top: 18px; left: 50%; transform: translateX(-50%);
  max-width: min(560px, 70vw); text-align: center; padding: 8px 18px;
  background: var(--panel); border: 1px solid rgba(56, 232, 255, 0.35); border-radius: 10px;
}
.hud-objective-title {
  font-size: 11px; letter-spacing: 0.34em; text-transform: uppercase; color: var(--cyan);
}
.hud-objective-text { font-size: 17px; font-weight: 600; margin-top: 2px; }

.hud-marker {
  position: absolute; top: 0; left: 0; display: flex; flex-direction: column;
  align-items: center; gap: 3px; will-change: transform;
}
.hud-marker-diamond {
  width: 14px; height: 14px; transform: rotate(45deg);
  background: var(--amber); box-shadow: 0 0 14px rgba(255, 184, 77, 0.9);
  animation: hud-marker-bob 0.9s ease-in-out infinite alternate;
}
.hud-marker-dist {
  font-family: var(--font-mono); font-size: 12px; color: var(--amber);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}
@keyframes hud-marker-bob { from { margin-top: 0; } to { margin-top: 6px; } }

.hud-minimap {
  position: absolute; left: 18px; bottom: 18px; width: 184px; height: 184px;
  border-radius: 50%; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);
}

.hud-speed {
  position: absolute; right: 24px; bottom: 20px; text-align: right;
  font-family: var(--font-mono); color: var(--cream);
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.8);
}
.hud-speed-num { font-size: 44px; font-weight: 700; }
.hud-speed-unit { font-size: 14px; color: var(--muted); margin-left: 6px; }

.hud-toast {
  position: absolute; left: 50%; bottom: 17%; transform: translateX(-50%);
  padding: 9px 20px; border-radius: 999px; font-size: 16px; font-weight: 600;
  background: var(--panel); border: 1px solid rgba(56, 232, 255, 0.45);
  animation: hud-toast-in 0.22s ease;
}
.hud-toast-success { border-color: rgba(46, 230, 200, 0.7); color: var(--teal); }
.hud-toast-fail { border-color: rgba(255, 107, 87, 0.7); color: var(--coral); }
@keyframes hud-toast-in { from { opacity: 0; transform: translate(-50%, 8px); } }

.hud-card {
  position: absolute; left: 50%; top: 30%; transform: translate(-50%, -50%);
  text-align: center; padding: 20px 44px; background: var(--panel);
  border: 1px solid rgba(255, 61, 154, 0.5); border-radius: 14px;
  box-shadow: 0 12px 44px rgba(0, 0, 0, 0.6); animation: hud-toast-in 0.25s ease;
}
.hud-card-kicker { font-size: 12px; letter-spacing: 0.42em; color: var(--magenta); }
.hud-card-title { font-size: 36px; font-weight: 800; letter-spacing: 0.06em; margin-top: 4px; }
.hud-card-sub { font-size: 15px; color: var(--muted); margin-top: 4px; }

.hud-bigcard {
  position: absolute; inset: 0; display: grid; place-items: center;
  background: radial-gradient(ellipse at center, rgba(7, 11, 22, 0.25), rgba(7, 11, 22, 0.82));
}
.hud-bigcard[hidden] { display: none; }
.hud-bigcard-text {
  font-size: clamp(56px, 11vw, 128px); font-weight: 800; letter-spacing: 0.3em;
  text-indent: 0.3em; animation: hud-bigcard-in 0.5s ease;
}
.hud-wasted .hud-bigcard-text { color: var(--coral); text-shadow: 0 0 44px rgba(255, 107, 87, 0.65); }
.hud-busted .hud-bigcard-text { color: var(--cyan); text-shadow: 0 0 44px rgba(56, 232, 255, 0.65); }
@keyframes hud-bigcard-in { from { opacity: 0; transform: scale(1.14); } }

.hud-pause {
  position: absolute; inset: 0; display: grid; place-items: center;
  background: rgba(7, 11, 22, 0.62); backdrop-filter: blur(3px);
}
.hud-pause[hidden] { display: none; }
.hud-pause-panel {
  width: min(440px, 92vw); max-height: 92vh; overflow-y: auto;
  background: var(--panel); border: 1px solid rgba(56, 232, 255, 0.4);
  border-radius: 16px; padding: 26px 30px; box-shadow: 0 18px 60px rgba(0, 0, 0, 0.65);
}
.hud-pause-title { font-size: 30px; font-weight: 800; letter-spacing: 0.18em; text-align: center; }
.hud-pause-title span {
  display: block; font-size: 12px; letter-spacing: 0.58em; color: var(--magenta); margin-top: 2px;
}
.hud-btn {
  display: block; width: 100%; margin: 20px 0 6px; padding: 12px;
  font-family: var(--font-ui); font-size: 17px; font-weight: 700; letter-spacing: 0.12em;
  color: var(--ink); background: linear-gradient(90deg, var(--cyan), var(--teal));
  border: none; border-radius: 10px; cursor: pointer;
}
.hud-btn:hover { filter: brightness(1.12); }
.hud-settings { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
.hud-settings label {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 14px; color: var(--cream); gap: 14px;
}
.hud-settings input[type='range'] { width: 180px; accent-color: var(--cyan); }
.hud-settings input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--cyan); }
.hud-settings select {
  background: var(--deep); color: var(--cream); border: 1px solid rgba(56, 232, 255, 0.4);
  border-radius: 6px; padding: 4px 8px; font-family: var(--font-ui);
}
.hud-controls {
  margin-top: 20px; padding-top: 14px; border-top: 1px solid rgba(139, 155, 184, 0.3);
  display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px;
  font-size: 13px; color: var(--muted);
}
.hud-controls b { color: var(--cream); font-family: var(--font-mono); font-weight: 600; }
```
