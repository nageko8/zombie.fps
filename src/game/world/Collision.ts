/**
 * Static 3D collision for the level.
 *
 * The world is a set of solids:
 *  - boxes   (walls, floors, crates, containers…)
 *  - ramps   (stairs and sloped bridges: an AABB whose top surface is a linear slope)
 *  - cylinders (barrels, pillars, fountain)
 *
 * Characters are vertical capsules approximated as a circle in XZ with a
 * height. A solid only blocks a character horizontally if its top at the
 * contact point is above the character's step height — that is what lets
 * people walk up stairs, onto kerbs and over low rubble.
 */

export const STEP_HEIGHT = 0.45;

export const enum SolidKind {
  Box = 0,
  Ramp = 1,
  Cyl = 2,
}

export interface Solid {
  kind: SolidKind;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** Ramp: slope axis (0 = x, 1 = z) and top heights at the min / max side. */
  axis: 0 | 1;
  y0: number;
  y1: number;
  /** Cylinder centre / radius (XZ). */
  cx: number;
  cz: number;
  r: number;
  /** Blocks character movement. */
  walk: boolean;
  /** Blocks bullets and line of sight. */
  bullet: boolean;
}

export interface RayHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

const CELL = 4;

export class CollisionWorld {
  readonly solids: Solid[] = [];
  /** Playable half extent; characters are clamped inside it. */
  readonly half: number;
  private gridHalf: number;
  private gridN: number;
  private grid: number[][] = [];
  private stamp = 0;
  private marks: Uint32Array = new Uint32Array(0);

  constructor(half: number) {
    this.half = half;
    this.gridHalf = half + 16;
    this.gridN = Math.ceil((this.gridHalf * 2) / CELL);
    for (let i = 0; i < this.gridN * this.gridN; i++) this.grid.push([]);
  }

  // ------------------------------------------------------------ construction

  private base(kind: SolidKind): Solid {
    return {
      kind, minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0,
      axis: 0, y0: 0, y1: 0, cx: 0, cz: 0, r: 0, walk: true, bullet: true,
    };
  }

  addBox(minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, walk = true, bullet = true): Solid {
    const s = this.base(SolidKind.Box);
    Object.assign(s, { minX, maxX, minY, maxY, minZ, maxZ, walk, bullet });
    return this.insert(s);
  }

  /**
   * Sloped solid. `y0` is the top height at the min side of `axis`, `y1` at the max side.
   * Everything between minY and the sloped top is solid.
   */
  addRamp(minX: number, maxX: number, minZ: number, maxZ: number, axis: 0 | 1, y0: number, y1: number, minY = 0, bullet = true): Solid {
    const s = this.base(SolidKind.Ramp);
    Object.assign(s, { minX, maxX, minZ, maxZ, axis, y0, y1, minY, maxY: Math.max(y0, y1), bullet });
    return this.insert(s);
  }

  addCylinder(cx: number, cz: number, r: number, minY: number, maxY: number, walk = true, bullet = true): Solid {
    const s = this.base(SolidKind.Cyl);
    Object.assign(s, { cx, cz, r, minX: cx - r, maxX: cx + r, minZ: cz - r, maxZ: cz + r, minY, maxY, walk, bullet });
    return this.insert(s);
  }

  private insert(s: Solid): Solid {
    this.solids.push(s);
    const idx = this.solids.length - 1;
    const [x0, z0] = this.cellOf(s.minX, s.minZ);
    const [x1, z1] = this.cellOf(s.maxX, s.maxZ);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.grid[z * this.gridN + x].push(idx);
    if (this.marks.length < this.solids.length) {
      const m = new Uint32Array(Math.max(64, this.solids.length * 2));
      m.set(this.marks);
      this.marks = m;
    }
    return s;
  }

  private cellOf(x: number, z: number): [number, number] {
    const n = this.gridN;
    const cx = Math.max(0, Math.min(n - 1, Math.floor((x + this.gridHalf) / CELL)));
    const cz = Math.max(0, Math.min(n - 1, Math.floor((z + this.gridHalf) / CELL)));
    return [cx, cz];
  }

  /** Calls fn for every solid whose cells overlap the XZ rectangle (each solid once). */
  private query(minX: number, maxX: number, minZ: number, maxZ: number, fn: (s: Solid) => void): void {
    const [x0, z0] = this.cellOf(minX, minZ);
    const [x1, z1] = this.cellOf(maxX, maxZ);
    const stamp = ++this.stamp;
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const cell = this.grid[z * this.gridN + x];
        for (let i = 0; i < cell.length; i++) {
          const idx = cell[i];
          if (this.marks[idx] === stamp) continue;
          this.marks[idx] = stamp;
          fn(this.solids[idx]);
        }
      }
    }
  }

  /** Calls fn for every solid registered in the grid cell containing (x,z). */
  forEachAt(x: number, z: number, fn: (s: Solid) => void): void {
    this.query(x, x, z, z, fn);
  }

  // ------------------------------------------------------------ shape helpers

  static top(s: Solid, x: number, z: number): number {
    if (s.kind !== SolidKind.Ramp) return s.maxY;
    const t = s.axis === 0 ? (x - s.minX) / (s.maxX - s.minX) : (z - s.minZ) / (s.maxZ - s.minZ);
    const c = t < 0 ? 0 : t > 1 ? 1 : t;
    return s.y0 + (s.y1 - s.y0) * c;
  }

  static containsXZ(s: Solid, x: number, z: number): boolean {
    if (s.kind === SolidKind.Cyl) {
      const dx = x - s.cx;
      const dz = z - s.cz;
      return dx * dx + dz * dz <= s.r * s.r;
    }
    return x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ;
  }

  // ------------------------------------------------------------ character queries

  /** Highest walkable surface at (x,z) that a character with feet at `y` can stand on. */
  groundHeight(x: number, z: number, y: number): number {
    let best = 0;
    const lim = y + STEP_HEIGHT;
    this.query(x, x, z, z, (s) => {
      if (!s.walk || !CollisionWorld.containsXZ(s, x, z)) return;
      const t = CollisionWorld.top(s, x, z);
      if (t <= lim && t > best) best = t;
    });
    return best;
  }

  /** Lowest solid underside above a character standing at `y` (Infinity if open sky). */
  ceilingHeight(x: number, z: number, y: number): number {
    let best = Infinity;
    this.query(x, x, z, z, (s) => {
      if (!s.walk || !CollisionWorld.containsXZ(s, x, z)) return;
      if (s.minY > y + STEP_HEIGHT && s.minY < best) best = s.minY;
    });
    return best;
  }

  private blocks(s: Solid, px: number, pz: number, y: number, height: number): boolean {
    if (!s.walk) return false;
    if (s.minY >= y + height) return false;
    return CollisionWorld.top(s, px, pz) > y + STEP_HEIGHT;
  }

  /** True if a character circle at feet height `y` would overlap a blocking solid. */
  circleBlocked(x: number, z: number, r: number, y = 0, height = 1.75): boolean {
    let hit = false;
    this.query(x - r, x + r, z - r, z + r, (s) => {
      if (hit) return;
      let cx: number, cz: number;
      if (s.kind === SolidKind.Cyl) {
        const dx = x - s.cx;
        const dz = z - s.cz;
        const d = Math.hypot(dx, dz);
        if (d >= s.r + r) return;
        cx = d > 1e-6 ? s.cx + (dx / d) * s.r : s.cx;
        cz = d > 1e-6 ? s.cz + (dz / d) * s.r : s.cz;
      } else {
        cx = Math.max(s.minX, Math.min(x, s.maxX));
        cz = Math.max(s.minZ, Math.min(z, s.maxZ));
        const dx = x - cx;
        const dz = z - cz;
        if (dx * dx + dz * dz >= r * r) return;
      }
      if (this.blocks(s, cx, cz, y, height)) hit = true;
    });
    if (hit) return true;
    const lim = this.half - r;
    return x < -lim || x > lim || z < -lim || z > lim;
  }

  /** Pushes a character circle out of blocking solids. Mutates pos (x,z). */
  resolveCircle(pos: { x: number; y: number; z: number }, r: number, height = 1.75): void {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      this.query(pos.x - r, pos.x + r, pos.z - r, pos.z + r, (s) => {
        if (s.kind === SolidKind.Cyl) {
          const dx = pos.x - s.cx;
          const dz = pos.z - s.cz;
          const d = Math.hypot(dx, dz);
          const min = s.r + r;
          if (d >= min) return;
          if (!this.blocks(s, s.cx, s.cz, pos.y, height)) return;
          const nx = d > 1e-6 ? dx / d : 1;
          const nz = d > 1e-6 ? dz / d : 0;
          pos.x = s.cx + nx * min;
          pos.z = s.cz + nz * min;
          moved = true;
          return;
        }
        const cx = Math.max(s.minX, Math.min(pos.x, s.maxX));
        const cz = Math.max(s.minZ, Math.min(pos.z, s.maxZ));
        const dx = pos.x - cx;
        const dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) return;
        if (!this.blocks(s, cx, cz, pos.y, height)) return;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          pos.x += (dx / d) * (r - d);
          pos.z += (dz / d) * (r - d);
        } else {
          const left = pos.x - s.minX, right = s.maxX - pos.x;
          const back = pos.z - s.minZ, front = s.maxZ - pos.z;
          const m = Math.min(left, right, back, front);
          if (m === left) pos.x = s.minX - r;
          else if (m === right) pos.x = s.maxX + r;
          else if (m === back) pos.z = s.minZ - r;
          else pos.z = s.maxZ + r;
        }
        moved = true;
      });
      if (!moved) break;
    }
    const lim = this.half - r;
    pos.x = Math.max(-lim, Math.min(lim, pos.x));
    pos.z = Math.max(-lim, Math.min(lim, pos.z));
  }

  // ------------------------------------------------------------ rays

  /**
   * First bullet-blocking hit along a ray (dir must be normalized).
   * The ground plane (y = 0) counts as a hit.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, out?: RayHit): boolean {
    let bestT = maxT;
    let nx = 0, ny = 0, nz = 0;
    let found = false;
    if (dy < -1e-6) {
      const t = -oy / dy;
      if (t >= 0 && t < bestT) {
        bestT = t;
        nx = 0; ny = 1; nz = 0;
        found = true;
      }
    }
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    const ex = ox + dx * bestT;
    const ez = oz + dz * bestT;
    this.query(Math.min(ox, ex), Math.max(ox, ex), Math.min(oz, ez), Math.max(oz, ez), (s) => {
      if (!s.bullet) return;
      if (s.kind === SolidKind.Cyl) {
        // infinite cylinder in XZ, then clip by height
        const fx = ox - s.cx;
        const fz = oz - s.cz;
        const a = dx * dx + dz * dz;
        if (a < 1e-9) {
          if (fx * fx + fz * fz > s.r * s.r) return;
          const ty = dy > 0 ? (s.minY - oy) / dy : (s.maxY - oy) / dy;
          if (ty >= 0 && ty < bestT) {
            bestT = ty; nx = 0; ny = dy > 0 ? -1 : 1; nz = 0; found = true;
          }
          return;
        }
        const b = 2 * (fx * dx + fz * dz);
        const c = fx * fx + fz * fz - s.r * s.r;
        const disc = b * b - 4 * a * c;
        if (disc < 0) return;
        const sq = Math.sqrt(disc);
        let t = (-b - sq) / (2 * a);
        let side = true;
        if (t < 0) {
          t = 0;
          side = false;
          if (c > 0) return;
        }
        const y = oy + dy * t;
        if (y >= s.minY && y <= s.maxY) {
          if (t < bestT) {
            bestT = t;
            if (side) {
              nx = (fx + dx * t) / s.r; ny = 0; nz = (fz + dz * t) / s.r;
            } else {
              nx = -dx; ny = -dy; nz = -dz;
            }
            found = true;
          }
          return;
        }
        // cap hit
        const capY = y > s.maxY ? s.maxY : s.minY;
        if (Math.abs(dy) < 1e-9) return;
        const tc = (capY - oy) / dy;
        if (tc < 0 || tc >= bestT) return;
        const hx = fx + dx * tc;
        const hz = fz + dz * tc;
        if (hx * hx + hz * hz <= s.r * s.r) {
          bestT = tc; nx = 0; ny = capY === s.maxY ? 1 : -1; nz = 0; found = true;
        }
        return;
      }

      // slab test against the AABB
      let t0 = 0, t1 = bestT;
      let axis = -1;
      let sign = 0;
      const slab = (o: number, inv: number, mn: number, mx: number, a: number): boolean => {
        let ta = (mn - o) * inv;
        let tb = (mx - o) * inv;
        let sg = -1;
        if (ta > tb) {
          const tmp = ta; ta = tb; tb = tmp;
          sg = 1;
        }
        if (ta > t0) {
          t0 = ta; axis = a; sign = sg;
        }
        if (tb < t1) t1 = tb;
        return t0 <= t1;
      };
      if (!slab(ox, ix, s.minX, s.maxX, 0)) return;
      if (!slab(oy, iy, s.minY, s.maxY, 1)) return;
      if (!slab(oz, iz, s.minZ, s.maxZ, 2)) return;
      if (s.kind === SolidKind.Box) {
        if (t0 < bestT) {
          bestT = t0;
          nx = axis === 0 ? sign : 0; ny = axis === 1 ? sign : 0; nz = axis === 2 ? sign : 0;
          if (axis < 0) { nx = -dx; ny = -dy; nz = -dz; }
          found = true;
        }
        return;
      }
      // ramp: solid where y <= top(x,z). f(t) = y(t) - top(t) is linear in t.
      const f = (t: number) => oy + dy * t - CollisionWorld.top(s, ox + dx * t, oz + dz * t);
      const fa = f(t0);
      if (fa <= 0) {
        if (t0 < bestT) {
          bestT = t0;
          nx = axis === 0 ? sign : 0; ny = axis === 1 ? sign : 0; nz = axis === 2 ? sign : 0;
          if (axis < 0) { nx = -dx; ny = -dy; nz = -dz; }
          found = true;
        }
        return;
      }
      const fb = f(t1);
      if (fb > 0) return;
      const th = t0 + (t1 - t0) * (fa / (fa - fb));
      if (th < bestT) {
        bestT = th;
        const run = s.axis === 0 ? s.maxX - s.minX : s.maxZ - s.minZ;
        const slope = (s.y1 - s.y0) / run;
        const len = Math.hypot(slope, 1);
        nx = s.axis === 0 ? -slope / len : 0;
        nz = s.axis === 1 ? -slope / len : 0;
        ny = 1 / len;
        found = true;
      }
    });
    if (found && out) {
      out.t = bestT;
      out.nx = nx; out.ny = ny; out.nz = nz;
    }
    return found;
  }

  /** True if the straight segment a→b is clear of bullet-blocking solids. */
  lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    return !this.raycast(ax, ay, az, dx / len, dy / len, dz / len, len - 0.05);
  }
}
