// Static collision world — owned by Agent A. Axis-aligned boxes in XZ with vertical extents,
// indexed by a uniform grid so queries are O(local). The world system registers solid boxes
// (buildings, big props, boundary walls) with addBox(); characters and vehicles resolve against
// them with resolveCircle(). All units are metres.

export class CollisionWorld {
  constructor({ cellSize = 16 } = {}) {
    this.cellSize = cellSize;
    this._cells = new Map();       // "ix,iz" -> box[]
    this._byId = new Map();        // id -> box
    this.boxes = [];               // includes removed boxes (flagged) — use _byId for live ones
    this._nextId = 1;
    this.bounds = { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity };
  }

  /** Set the playable square used to clamp characters/vehicles. */
  setBounds(b) {
    this.bounds = {
      minX: b.minX ?? this.bounds.minX,
      maxX: b.maxX ?? this.bounds.maxX,
      minZ: b.minZ ?? this.bounds.minZ,
      maxZ: b.maxZ ?? this.bounds.maxZ
    };
  }

  /**
   * Register a solid box. All fields except the XZ extents are optional.
   * { minX, maxX, minZ, maxZ, minY = 0, maxY = 20, tag = 'solid', name = '' } -> id
   */
  addBox(def) {
    const b = {
      id: this._nextId++,
      minX: Math.min(def.minX, def.maxX),
      maxX: Math.max(def.minX, def.maxX),
      minZ: Math.min(def.minZ, def.maxZ),
      maxZ: Math.max(def.minZ, def.maxZ),
      minY: def.minY ?? 0,
      maxY: def.maxY ?? 20,
      tag: def.tag || 'solid',
      name: def.name || '',
      removed: false
    };
    this.boxes.push(b);
    this._byId.set(b.id, b);

    const cs = this.cellSize;
    const x0 = Math.floor(b.minX / cs), x1 = Math.floor(b.maxX / cs);
    const z0 = Math.floor(b.minZ / cs), z1 = Math.floor(b.maxZ / cs);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = ix + ',' + iz;
        let cell = this._cells.get(k);
        if (!cell) { cell = []; this._cells.set(k, cell); }
        cell.push(b);
      }
    }
    return b.id;
  }

  remove(id) {
    const b = this._byId.get(id);
    if (!b) return false;
    b.removed = true;
    this._byId.delete(id);
    return true;
  }

  /** Boxes overlapping the XZ rectangle and the vertical range [yMin, yMax]. */
  queryBox(minX, maxX, minZ, maxZ, yMin = -Infinity, yMax = Infinity) {
    const out = [];
    const seen = new Set();
    const cs = this.cellSize;
    const x0 = Math.floor(minX / cs), x1 = Math.floor(maxX / cs);
    const z0 = Math.floor(minZ / cs), z1 = Math.floor(maxZ / cs);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const cell = this._cells.get(ix + ',' + iz);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b.removed || seen.has(b.id)) continue;
          if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
          if (b.maxY <= yMin || b.minY >= yMax) continue;
          seen.add(b.id);
          out.push(b);
        }
      }
    }
    return out;
  }

  /** Boxes overlapping a circle in XZ (and vertical range). */
  queryCircle(x, z, r, yMin = -Infinity, yMax = Infinity) {
    const cand = this.queryBox(x - r, x + r, z - r, z + r, yMin, yMax);
    const out = [];
    for (let i = 0; i < cand.length; i++) {
      const b = cand[i];
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) out.push(b);
    }
    return out;
  }

  /**
   * Push a circle (x, z, radius r) out of every overlapping solid box, then clamp to bounds.
   * `yMin`/`yMax` select which vertical slice of boxes matters (e.g. 0.2..1.8 for characters).
   * Returns { x, z, hit } — use the returned x/z as the corrected position.
   */
  resolveCircle(x, z, r, yMin = -Infinity, yMax = Infinity) {
    let px = x, pz = z, hit = false;
    for (let iter = 0; iter < 3; iter++) {
      const cand = this.queryBox(px - r, px + r, pz - r, pz + r, yMin, yMax);
      if (cand.length === 0) break;
      let moved = false;
      for (let i = 0; i < cand.length; i++) {
        const b = cand[i];
        const cx = Math.max(b.minX, Math.min(px, b.maxX));
        const cz = Math.max(b.minZ, Math.min(pz, b.maxZ));
        const dx = px - cx, dz = pz - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        hit = true; moved = true;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const push = r - d;
          px += (dx / d) * push;
          pz += (dz / d) * push;
        } else {
          // centre is inside the box: exit through the nearest face
          const left = px - b.minX, right = b.maxX - px, top = pz - b.minZ, bottom = b.maxZ - pz;
          const m = Math.min(left, right, top, bottom);
          if (m === left) px = b.minX - r;
          else if (m === right) px = b.maxX + r;
          else if (m === top) pz = b.minZ - r;
          else pz = b.maxZ + r;
        }
      }
      if (!moved) break;
    }
    const bd = this.bounds;
    if (bd.maxX > bd.minX) {
      if (px < bd.minX + r) { px = bd.minX + r; hit = true; }
      if (px > bd.maxX - r) { px = bd.maxX - r; hit = true; }
      if (pz < bd.minZ + r) { pz = bd.minZ + r; hit = true; }
      if (pz > bd.maxZ - r) { pz = bd.maxZ - r; hit = true; }
    }
    return { x: px, z: pz, hit };
  }

  /** True if the point (x, y, z) is inside (or within `pad` of) any solid box. Used for camera clipping. */
  pointInside(x, y, z, pad = 0) {
    const cs = this.cellSize;
    const cell = this._cells.get(Math.floor(x / cs) + ',' + Math.floor(z / cs));
    if (!cell) return false;
    for (let i = 0; i < cell.length; i++) {
      const b = cell[i];
      if (b.removed) continue;
      if (x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad &&
          y >= b.minY - pad && y <= b.maxY + pad) return true;
    }
    return false;
  }

  /** Sample-based check along a 3D segment (for camera occlusion). Returns true if any sample is blocked. */
  segmentBlocked(ax, ay, az, bx, by, bz, pad = 0.25) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return this.pointInside(ax, ay, az, pad);
    const steps = Math.max(2, Math.ceil(len / 0.4));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.pointInside(ax + dx * t, ay + dy * t, az + dz * t, pad)) return true;
    }
    return false;
  }

  get count() { return this._byId.size; }

  clear() {
    this._cells.clear();
    this._byId.clear();
    this.boxes.length = 0;
  }
}
