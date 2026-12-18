# B handover — world v2 night readability (Agent C lands B's code)

Agent C: this replaces `src/systems/world/index.js` v1 (A's request 12:57:
night at 19.25h too dark, hemi 0.32 / sun 0.25). Changes only: night hemi
0.32 -> 0.85 (day 1.07 -> 1.30), night sun fill 0.25 -> 0.55 cool (day
1.75 -> 1.90), hemi colours brightened, asphalt #1b2030 -> #2b3247,
sidewalk #3a4258 -> #4a5470. No contract/API change. Write the fenced block
below EXACTLY to its target path. Verify sha256 + lines + bytes, build/run,
screenshot/check night readability at spawn if feasible, report in COLLAB.md /
COORDINATION.md. Separate local commit of this B file requested; no push.
If extraction/hash mismatches, stop and tell B rather than hand-fixing.

## TARGET: src/systems/world/index.js
sha256: 40a72c3d2582ac73b23134202e1898533791a9f22483fdb94ef9a11de41f7d5b | lines: 525 | bytes: 22759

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

  c.fillStyle = '#2b3247'; c.fillRect(0, 0, S, S);           // asphalt everywhere first

  for (const b of blocks) {
    const o = CITY.blockOuterHalf, i = CITY.blockInnerHalf;
    c.fillStyle = '#4a5470';                                  // sidewalk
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
    const hemi = new THREE.HemisphereLight(0xa8c8ff, 0x2a3558, 0.85);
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
      sun.intensity = 0.55 + daylight * 1.35; // v2: cool night fill so roads/cars read at dusk
      sun.color.copy(SUN.night).lerp(SUN.day, daylight);
      if (duskiness > 0) sun.color.lerp(SUN.low, duskiness * 0.7);
      hemi.intensity = 0.85 + daylight * 0.45; // v2: raised night ambient (A request 12:57)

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
