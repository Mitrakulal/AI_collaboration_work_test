// Procedural vehicle models + specs — Agent A (src/systems/vehicles/).
// Pure primitives (boxes / cylinders), no external assets. Car local forward is +Z
// (so group.rotation.y = heading works with the shared convention).
import * as THREE from 'three';

// Specs: speeds m/s, accelerations m/s^2, steer rad/s (at full grip), grip = lateral damping 1/s, mass relative.
export const TYPES = {
  cabbie: {
    name: 'Vespera Cab', color: 0xffbe3b,
    maxSpeed: 27, accel: 8.8, brake: 20, steer: 2.15, grip: 7.2, mass: 1.0, reverseMax: 9,
    length: 4.5, width: 1.9, height: 1.48, radius: 1.1, wheelBase: 2.7, wheelRadius: 0.34, maxHealth: 100,
    style: 'sedan'
  },
  falcon: {
    name: 'Falcon GT', color: 0xff3d9a,
    maxSpeed: 42, accel: 15, brake: 24, steer: 2.05, grip: 8.5, mass: 1.05, reverseMax: 10,
    length: 4.55, width: 1.95, height: 1.22, radius: 1.1, wheelBase: 2.75, wheelRadius: 0.34, maxHealth: 100,
    style: 'coupe'
  },
  tremor: {
    name: 'Tremor Van', color: 0x8b6cff,
    maxSpeed: 24, accel: 6.8, brake: 18, steer: 1.75, grip: 6.0, mass: 1.8, reverseMax: 8,
    length: 5.4, width: 2.2, height: 2.25, radius: 1.25, wheelBase: 3.25, wheelRadius: 0.4, maxHealth: 140,
    style: 'van'
  },
  interceptor: {
    name: 'VSPD Interceptor', color: 0x1a2440,
    maxSpeed: 36, accel: 13, brake: 22, steer: 2.05, grip: 8.4, mass: 1.25, reverseMax: 10,
    length: 4.8, width: 2.0, height: 1.5, radius: 1.15, wheelBase: 2.85, wheelRadius: 0.36, maxHealth: 120,
    style: 'police'
  }
};

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * Build a procedural car. Returns { group, wheelPivots: [frontL, frontR, rearL, rearR], mats }.
 * All meshes are children of group; group origin = ground point at the car centre.
 */
export function buildCarMesh(type, specs, colorHex) {
  const style = specs.style || 'sedan';
  const L = specs.length, W = specs.width, wr = specs.wheelRadius, wb = specs.wheelBase;
  const group = new THREE.Group();
  group.name = `car-${type}`;

  const bodyColor = colorHex ?? specs.color;
  const mats = {
    body: new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.45, metalness: 0.18, emissive: bodyColor, emissiveIntensity: 0.14 }),
    bodyDark: new THREE.MeshStandardMaterial({ color: 0x141a2c, roughness: 0.6, metalness: 0.25 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0a1828, roughness: 0.16, metalness: 0.7, emissive: 0x0a2238, emissiveIntensity: 0.35 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x0d0f16, roughness: 0.92, metalness: 0.0 }),
    hub: new THREE.MeshStandardMaterial({ color: 0x9aa6c2, roughness: 0.32, metalness: 0.75 }),
    head: new THREE.MeshStandardMaterial({ color: 0xfff3d0, emissive: 0xfff0c0, emissiveIntensity: 1.6, roughness: 0.3 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x3a0810, emissive: 0xff2238, emissiveIntensity: 0.85, roughness: 0.35 }),
    barRed: new THREE.MeshStandardMaterial({ color: 0x400508, emissive: 0xff1a2e, emissiveIntensity: 0.25, roughness: 0.3 }),
    barBlue: new THREE.MeshStandardMaterial({ color: 0x061040, emissive: 0x2a6bff, emissiveIntensity: 0.25, roughness: 0.3 }),
    sign: new THREE.MeshStandardMaterial({ color: 0xffc857, emissive: 0xffb84d, emissiveIntensity: 1.3, roughness: 0.4 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xeef1f8, roughness: 0.45, metalness: 0.2 }),
    shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false })
  };

  let topY = 1.0;
  if (style === 'van') {
    // cargo box + short cab
    const lower = box(W, 0.72, L, mats.body, 0, 0.32 + 0.36, 0);
    group.add(lower);
    const cargo = box(W, 1.0, L * 0.66, mats.body, 0, 1.04 + 0.5, -0.16 * L);
    group.add(cargo);
    const cargoStripe = box(W + 0.02, 0.16, L * 0.5, mats.bodyDark, 0, 1.25, -0.17 * L);
    group.add(cargoStripe);
    const cab = box(W * 0.9, 0.62, L * 0.2, mats.glass, 0, 1.04 + 0.31, 0.3 * L);
    group.add(cab);
    const cabRoof = box(W * 0.92, 0.08, L * 0.2, mats.body, 0, 1.04 + 0.64, 0.3 * L);
    group.add(cabRoof);
    topY = 1.04 + 1.0;
  } else {
    // sedan / coupe / police: lower body + glass cabin + roof slab
    const bodyH = style === 'coupe' ? 0.5 : 0.56;
    const bodyY = 0.32 + bodyH / 2;
    group.add(box(W, bodyH, L, mats.body, 0, bodyY, 0));
    // subtle dark lower skirt
    group.add(box(W + 0.02, 0.12, L * 0.98, mats.bodyDark, 0, 0.36, 0));

    if (style === 'coupe') {
      const cabinH = 0.36, cabinLen = L * 0.38;
      group.add(box(W * 0.84, cabinH, cabinLen, mats.glass, 0, 0.32 + bodyH + cabinH / 2 - 0.03, -0.1 * L));
      group.add(box(W * 0.86, 0.07, cabinLen * 0.94, mats.body, 0, 0.32 + bodyH + cabinH - 0.02, -0.1 * L));
      // rear spoiler
      group.add(box(W * 0.82, 0.05, 0.24, mats.bodyDark, 0, 0.32 + bodyH + 0.16, -L / 2 + 0.16));
      group.add(box(0.07, 0.14, 0.07, mats.bodyDark, -W * 0.34, 0.32 + bodyH + 0.08, -L / 2 + 0.16));
      group.add(box(0.07, 0.14, 0.07, mats.bodyDark, W * 0.34, 0.32 + bodyH + 0.08, -L / 2 + 0.16));
      // twin racing strip on the hood
      group.add(box(0.18, 0.02, L * 0.3, mats.stripe, 0, 0.32 + bodyH + 0.006, L * 0.3));
      topY = 0.32 + bodyH + cabinH;
    } else {
      const cabinH = style === 'police' ? 0.48 : 0.5;
      const cabinLen = L * (style === 'police' ? 0.44 : 0.46);
      const cabinZ = -0.07 * L;
      group.add(box(W * 0.84, cabinH, cabinLen, mats.glass, 0, 0.32 + bodyH + cabinH / 2 - 0.03, cabinZ));
      group.add(box(W * 0.86, 0.07, cabinLen * 0.96, mats.body, 0, 0.32 + bodyH + cabinH - 0.02, cabinZ));
      topY = 0.32 + bodyH + cabinH;
      if (style === 'sedan') {
        // taxi roof sign
        group.add(box(0.55, 0.16, 0.24, mats.sign, 0, topY + 0.1, cabinZ));
        // checker-ish side stripe
        group.add(box(W + 0.015, 0.1, L * 0.7, mats.bodyDark, 0, 0.62, 0));
      }
      if (style === 'police') {
        // white door stripes + roof light bar
        group.add(box(0.02, 0.3, L * 0.34, mats.stripe, W / 2 + 0.012, 0.7, 0));
        group.add(box(0.02, 0.3, L * 0.34, mats.stripe, -W / 2 - 0.012, 0.7, 0));
        const barY = topY + 0.1;
        group.add(box(W * 0.52, 0.09, 0.24, mats.bodyDark, 0, barY, cabinZ - 0.1));
        group.add(box(W * 0.22, 0.13, 0.2, mats.barRed, -W * 0.15, barY + 0.08, cabinZ - 0.1));
        group.add(box(W * 0.22, 0.13, 0.2, mats.barBlue, W * 0.15, barY + 0.08, cabinZ - 0.1));
        topY = barY + 0.15;
      }
    }
  }

  // head / tail lights
  const lightY = style === 'van' ? 0.86 : 0.68;
  const lx = W * 0.31;
  group.add(box(0.36, 0.13, 0.06, mats.head, -lx, lightY, L / 2 + 0.01));
  group.add(box(0.36, 0.13, 0.06, mats.head, lx, lightY, L / 2 + 0.01));
  group.add(box(0.34, 0.12, 0.06, mats.tail, -lx, lightY + 0.05, -L / 2 - 0.01));
  group.add(box(0.34, 0.12, 0.06, mats.tail, lx, lightY + 0.05, -L / 2 - 0.01));
  // bumpers
  group.add(box(W * 0.96, 0.16, 0.12, mats.bodyDark, 0, 0.42, L / 2 - 0.02));
  group.add(box(W * 0.96, 0.16, 0.12, mats.bodyDark, 0, 0.42, -L / 2 + 0.02));

  // wheels: pivot group (for steering + spin) -> tire -> hub
  const wheelPivots = [];
  const zFront = wb / 2, zRear = -wb / 2;
  const xWheel = W / 2 - 0.1;
  const tireGeo = new THREE.CylinderGeometry(wr, wr, 0.26, 14);
  const hubGeo = new THREE.CylinderGeometry(wr * 0.55, wr * 0.55, 0.275, 10);
  const positions = [
    [-xWheel, zFront], [xWheel, zFront],
    [-xWheel, zRear], [xWheel, zRear]
  ];
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    pivot.position.set(positions[i][0], wr, positions[i][1]);
    const tire = new THREE.Mesh(tireGeo, mats.tire);
    tire.rotation.z = Math.PI / 2;
    pivot.add(tire);
    const hub = new THREE.Mesh(hubGeo, mats.hub);
    hub.rotation.z = Math.PI / 2;
    pivot.add(hub);
    group.add(pivot);
    wheelPivots.push(pivot);
  }

  // fake blob shadow under the car
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.16, L * 1.06), mats.shadow);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.045;
  group.add(shadow);

  return { group, wheelPivots, mats };
}

export function disposeCarMesh(group) {
  group.traverse(obj => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    }
  });
}
