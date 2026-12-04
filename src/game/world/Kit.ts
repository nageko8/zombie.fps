import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Builder, type MatKey } from './Builder';
import { CollisionWorld } from './Collision';

/**
 * Architectural building blocks. Each helper emits visual geometry into the
 * Builder AND the matching collision into the CollisionWorld, so what you see
 * is what you collide with and what stops bullets.
 */

export interface PieceOpts {
  color?: THREE.ColorRepresentation;
  collide?: boolean;
  walk?: boolean;
  bullet?: boolean;
  cast?: boolean;
  uvScale?: number;
}

export interface Opening {
  a0: number;
  a1: number;
  y0: number;
  y1: number;
  /** door: frame + optional open leaf · window: frame + sill + shutters · open: plain hole */
  kind?: 'door' | 'window' | 'open';
  shutters?: THREE.ColorRepresentation;
  /** Door leaf colour (leaf rendered swung open); omit for no leaf. */
  leaf?: THREE.ColorRepresentation;
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const P = new THREE.Vector3();
const S = new THREE.Vector3();

export function mat4(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  E.set(rx, ry, rz, 'YXZ');
  Q.setFromEuler(E);
  P.set(x, y, z);
  S.set(sx, sy, sz);
  return M.compose(P, Q, S);
}

export class Kit {
  constructor(readonly b: Builder, readonly w: CollisionWorld) {}

  // ------------------------------------------------------------ primitives

  /** Axis-aligned box by min/max extents. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: MatKey, o: PieceOpts = {}): void {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    this.b.add(new THREE.BoxGeometry(w, h, d), mat, mat4((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), {
      color: o.color, cast: o.cast, uvScale: o.uvScale,
    });
    if (o.collide !== false) this.w.addBox(x0, x1, y0, y1, z0, z1, o.walk !== false, o.bullet !== false);
  }

  /** Rounded box (visual) by centre/size with optional yaw; collider = AABB of the rotated footprint. */
  rbox(cx: number, cy: number, cz: number, w: number, h: number, d: number, r: number, mat: MatKey, ry = 0, o: PieceOpts = {}): void {
    this.b.add(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)), mat, mat4(cx, cy, cz, ry), {
      color: o.color, cast: o.cast, uvScale: o.uvScale,
    });
    if (o.collide !== false) this.footprint(cx, cz, w, d, ry, cy - h / 2, cy + h / 2, o);
  }

  /** Rotated plain box. */
  obox(cx: number, cy: number, cz: number, w: number, h: number, d: number, mat: MatKey, ry = 0, o: PieceOpts = {}, rx = 0, rz = 0): void {
    this.b.add(new THREE.BoxGeometry(w, h, d), mat, mat4(cx, cy, cz, ry, rx, rz), { color: o.color, cast: o.cast, uvScale: o.uvScale });
    if (o.collide !== false) this.footprint(cx, cz, w, d, ry, cy - h / 2, cy + h / 2, o);
  }

  footprint(cx: number, cz: number, w: number, d: number, ry: number, y0: number, y1: number, o: PieceOpts = {}): void {
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (w * c + d * s) / 2;
    const hz = (w * s + d * c) / 2;
    this.w.addBox(cx - hx, cx + hx, y0, y1, cz - hz, cz + hz, o.walk !== false, o.bullet !== false);
  }

  cyl(cx: number, cz: number, r: number, y0: number, y1: number, mat: MatKey, o: PieceOpts & { seg?: number; rTop?: number } = {}): void {
    this.b.add(new THREE.CylinderGeometry(o.rTop ?? r, r, y1 - y0, o.seg ?? 14), mat, mat4(cx, (y0 + y1) / 2, cz), {
      color: o.color, cast: o.cast, uvScale: o.uvScale,
    });
    if (o.collide !== false) this.w.addCylinder(cx, cz, Math.max(r, o.rTop ?? r), y0, y1, o.walk !== false, o.bullet !== false);
  }

  /** Geometry passthrough (no collision). */
  geo(g: THREE.BufferGeometry, mat: MatKey, m: THREE.Matrix4 | null, o: PieceOpts & { uv?: 'world' | 'keep' } = {}): void {
    this.b.add(g, mat, m, { color: o.color, cast: o.cast, uvScale: o.uvScale, uv: o.uv });
  }

  // ------------------------------------------------------------ architecture

  /**
   * Straight wall with openings.
   * axis 'x': runs along X at z = `at`; axis 'z': runs along Z at x = `at`.
   * `out` (+1/-1) is the exterior side along the perpendicular axis (for sills / shutters).
   */
  wall(
    axis: 'x' | 'z', at: number, a0: number, a1: number, y0: number, y1: number, t: number,
    mat: MatKey, openings: Opening[] = [], o: PieceOpts & { out?: 1 | -1; frame?: MatKey; frameColor?: THREE.ColorRepresentation } = {},
  ): void {
    const ops = [...openings].sort((p, q) => p.a0 - q.a0);
    const piece = (b0: number, b1: number, c0: number, c1: number) => {
      if (axis === 'x') this.box(b0, b1, c0, c1, at - t / 2, at + t / 2, mat, o);
      else this.box(at - t / 2, at + t / 2, c0, c1, b0, b1, mat, o);
    };
    let cur = a0;
    for (const op of ops) {
      if (op.a0 > cur) piece(cur, op.a0, y0, y1);
      if (op.y0 > y0) piece(op.a0, op.a1, y0, op.y0);
      if (op.y1 < y1) piece(op.a0, op.a1, op.y1, y1);
      cur = Math.max(cur, op.a1);
      this.openingDecor(axis, at, t, op, o.out ?? 1, o.frame ?? 'wood', o.frameColor ?? '#6b4e33');
    }
    if (cur < a1) piece(cur, a1, y0, y1);
  }

  private openingDecor(axis: 'x' | 'z', at: number, t: number, op: Opening, out: 1 | -1, frameMat: MatKey, frameColor: THREE.ColorRepresentation): void {
    if (op.kind === 'open') return;
    const fw = 0.1;
    const fd = t + 0.08;
    const put = (b0: number, b1: number, c0: number, c1: number, depth: number, offset = 0, m: MatKey = frameMat, color = frameColor) => {
      const mid = at + offset;
      if (axis === 'x') this.box(b0, b1, c0, c1, mid - depth / 2, mid + depth / 2, m, { collide: false, color });
      else this.box(mid - depth / 2, mid + depth / 2, c0, c1, b0, b1, m, { collide: false, color });
    };
    // frame: two jambs + head
    put(op.a0 - fw, op.a0, op.y0, op.y1 + fw, fd);
    put(op.a1, op.a1 + fw, op.y0, op.y1 + fw, fd);
    put(op.a0 - fw, op.a1 + fw, op.y1, op.y1 + fw, fd);
    if (op.kind === 'window') {
      put(op.a0 - 0.15, op.a1 + 0.15, op.y0 - 0.08, op.y0, t + 0.3, 0, 'sandstone', '#e8dcc0');
      if (op.shutters) {
        // shutters swung open, lying flat against the exterior face either side of the window
        const h = op.y1 - op.y0;
        const sw = (op.a1 - op.a0) / 2;
        const f0 = at + out * (t / 2 + 0.01);
        const f1 = at + out * (t / 2 + 0.05);
        for (const side of [-1, 1]) {
          const b0 = side < 0 ? op.a0 - fw - sw : op.a1 + fw;
          const b1 = b0 + sw;
          if (axis === 'x') this.box(b0, b1, op.y0, op.y1, Math.min(f0, f1), Math.max(f0, f1), 'wood', { collide: false, color: op.shutters });
          else this.box(Math.min(f0, f1), Math.max(f0, f1), op.y0, op.y1, b0, b1, 'wood', { collide: false, color: op.shutters });
          for (let sy = op.y0 + 0.12; sy < op.y0 + h - 0.05; sy += 0.13) {
            const g0 = at + out * (t / 2 + 0.05), g1 = at + out * (t / 2 + 0.065);
            if (axis === 'x') this.box(b0 + 0.04, b1 - 0.04, sy, sy + 0.025, Math.min(g0, g1), Math.max(g0, g1), 'wood', { collide: false, color: op.shutters });
            else this.box(Math.min(g0, g1), Math.max(g0, g1), sy, sy + 0.025, b0 + 0.04, b1 - 0.04, 'wood', { collide: false, color: op.shutters });
          }
        }
      }
    }
    if (op.kind === 'door' && op.leaf) {
      const w = op.a1 - op.a0;
      const h = op.y1 - op.y0;
      const face = at - out * (t / 2);
      const g = new THREE.BoxGeometry(w * 0.95, h * 0.98, 0.06);
      // swung ~100° inward, hinged at a0
      const ang = 1.75;
      const along = op.a0 + Math.cos(ang) * w * 0.48;
      const off = -out * Math.sin(ang) * w * 0.48;
      if (axis === 'x') this.geo(g, 'wood', mat4(along, op.y0 + h / 2, face + off, out > 0 ? ang : -ang), { color: op.leaf });
      else this.geo(g, 'wood', mat4(face + off, op.y0 + h / 2, along, (out > 0 ? -ang : ang) + Math.PI / 2), { color: op.leaf });
    }
  }

  /** Horizontal slab split around rectangular holes. */
  slab(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, mat: MatKey, holes: [number, number, number, number][] = [], o: PieceOpts = {}): void {
    const xs = [x0, x1];
    const zs = [z0, z1];
    for (const [hx0, hx1, hz0, hz1] of holes) {
      xs.push(hx0, hx1);
      zs.push(hz0, hz1);
    }
    const ux = [...new Set(xs)].filter((v) => v >= x0 && v <= x1).sort((a, b) => a - b);
    const uz = [...new Set(zs)].filter((v) => v >= z0 && v <= z1).sort((a, b) => a - b);
    // greedy: merge cells row by row along x
    for (let j = 0; j < uz.length - 1; j++) {
      let start = -1;
      for (let i = 0; i <= ux.length - 1; i++) {
        const inside = i < ux.length - 1 && !holes.some(([hx0, hx1, hz0, hz1]) => {
          const cx = (ux[i] + ux[i + 1]) / 2;
          const cz = (uz[j] + uz[j + 1]) / 2;
          return cx > hx0 && cx < hx1 && cz > hz0 && cz < hz1;
        });
        if (inside && start < 0) start = i;
        if (!inside && start >= 0) {
          this.box(ux[start], ux[i], y0, y1, uz[j], uz[j + 1], mat, o);
          start = -1;
        }
      }
    }
  }

  /**
   * Staircase: smooth ramp collider + visible steps.
   * axis 0 = rises along X, 1 = along Z. `highAtMax` puts the top at the max side.
   * `base` is the bottom of the solid (0 for stairs on the ground, higher for floating flights).
   */
  stairs(
    x0: number, x1: number, z0: number, z1: number, axis: 0 | 1, yLow: number, yHigh: number, highAtMax: boolean,
    mat: MatKey, o: PieceOpts & { base?: number; stepH?: number; rail?: boolean; railColor?: THREE.ColorRepresentation; deck?: boolean } = {},
  ): void {
    const base = o.base ?? 0;
    const y0 = highAtMax ? yLow : yHigh;
    const y1 = highAtMax ? yHigh : yLow;
    this.w.addRamp(x0, x1, z0, z1, axis, y0, y1, base);
    const run = axis === 0 ? x1 - x0 : z1 - z0;
    const rise = yHigh - yLow;
    if (o.deck) {
      // sloped deck (bridges / metal stairs)
      const len = Math.hypot(run, rise);
      const ang = Math.atan2(rise, run) * (highAtMax ? 1 : -1);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = (yLow + yHigh) / 2 - 0.08;
      const g = axis === 0 ? new THREE.BoxGeometry(len, 0.16, z1 - z0) : new THREE.BoxGeometry(x1 - x0, 0.16, len);
      const m = axis === 0 ? mat4(cx, cy, cz, 0, 0, ang) : mat4(cx, cy, cz, 0, -ang, 0);
      this.geo(g, mat, m, { color: o.color });
      // tread strips
      const n = Math.max(2, Math.round(len / 0.32));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const along = highAtMax ? t : 1 - t;
        const y = yLow + rise * t + 0.01;
        if (axis === 0) this.box(x0 + run * along - 0.02, x0 + run * along + 0.02, y - 0.02, y + 0.02, z0 + 0.05, z1 - 0.05, 'metal', { collide: false, color: '#555' });
        else this.box(x0 + 0.05, x1 - 0.05, y - 0.02, y + 0.02, z0 + run * along - 0.02, z0 + run * along + 0.02, 'metal', { collide: false, color: '#555' });
      }
    } else {
      const n = Math.max(1, Math.round(rise / (o.stepH ?? 0.22)));
      const tread = run / n;
      for (let i = 0; i < n; i++) {
        const top = yLow + (rise * (i + 1)) / n;
        const from = highAtMax ? i * tread : run - (i + 1) * tread;
        if (axis === 0) this.box(x0 + from, x0 + from + tread, base, top, z0, z1, mat, { collide: false, color: o.color });
        else this.box(x0, x1, base, top, z0 + from, z0 + from + tread, mat, { collide: false, color: o.color });
        // nosing
        const nz = highAtMax ? from + tread : from;
        if (axis === 0) this.box(x0 + nz - 0.03, x0 + nz + 0.03, top - 0.04, top + 0.01, z0, z1, 'concrete', { collide: false, color: '#b0a690' });
        else this.box(x0, x1, top - 0.04, top + 0.01, z0 + nz - 0.03, z0 + nz + 0.03, 'concrete', { collide: false, color: '#b0a690' });
      }
    }
    if (o.rail) {
      const rc = o.railColor ?? '#3a3a3a';
      const sides = axis === 0 ? [z0 + 0.04, z1 - 0.04] : [x0 + 0.04, x1 - 0.04];
      for (const s of sides) {
        const ax = axis === 0 ? x0 : s, az = axis === 0 ? s : z0;
        const bx = axis === 0 ? x1 : s, bz = axis === 0 ? s : z1;
        this.slopedRail(ax, az, highAtMax ? yLow : yHigh, bx, bz, highAtMax ? yHigh : yLow, rc);
      }
    }
  }

  private slopedRail(ax: number, az: number, ay: number, bx: number, bz: number, by: number, color: THREE.ColorRepresentation): void {
    const h = 0.95;
    const dx = bx - ax, dz = bz - az, dy = by - ay;
    const len = Math.hypot(dx, dy, dz);
    const mid = new THREE.Vector3((ax + bx) / 2, (ay + by) / 2 + h, (az + bz) / 2);
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const g = new THREE.CylinderGeometry(0.03, 0.03, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.geo(g, 'metal', new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)), { color });
    const posts = Math.max(2, Math.round(len / 1.2));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      const px = ax + dx * t, pz = az + dz * t, py = ay + dy * t;
      this.geo(new THREE.CylinderGeometry(0.025, 0.025, h, 6), 'metal', mat4(px, py + h / 2, pz), { color });
    }
  }

  /** Railing from (ax,az) to (bx,bz) at height y. Blocks movement, not bullets. */
  railing(ax: number, az: number, bx: number, bz: number, y: number, color: THREE.ColorRepresentation = '#2f2f2f', h = 1.0): void {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx);
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    this.geo(new THREE.BoxGeometry(len, 0.06, 0.06), 'metal', mat4(cx, y + h, cz, ry), { color });
    this.geo(new THREE.BoxGeometry(len, 0.04, 0.04), 'metal', mat4(cx, y + h * 0.5, cz, ry), { color });
    const n = Math.max(1, Math.round(len / 0.14));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const thick = i % 8 === 0 ? 0.05 : 0.02;
      this.geo(new THREE.BoxGeometry(thick, h, thick), 'metal', mat4(ax + dx * t, y + h / 2, az + dz * t, ry), { color });
    }
    const pad = 0.06;
    this.w.addBox(Math.min(ax, bx) - pad, Math.max(ax, bx) + pad, y, y + h, Math.min(az, bz) - pad, Math.max(az, bz) + pad, true, false);
  }

  /**
   * Wall with arched openings cut from the bottom edge (arcades, tunnel mouths).
   * arches: [a0, a1, springHeight]
   */
  archWall(
    axis: 'x' | 'z', at: number, a0: number, a1: number, y0: number, y1: number, t: number,
    arches: [number, number, number][], mat: MatKey, o: PieceOpts = {},
  ): void {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    const sorted = [...arches].sort((p, q) => p[0] - q[0]);
    for (const [b0, b1, spring] of sorted) {
      const r = (b1 - b0) / 2;
      shape.lineTo(b0 - a0, 0);
      shape.lineTo(b0 - a0, spring - y0);
      shape.absarc(b0 - a0 + r, spring - y0, r, Math.PI, 0, true);
      shape.lineTo(b1 - a0, 0);
    }
    shape.lineTo(a1 - a0, 0);
    shape.lineTo(a1 - a0, y1 - y0);
    shape.lineTo(0, y1 - y0);
    shape.lineTo(0, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 10 });
    // shape is in XY; extrude along +Z. Map to world.
    // axis z: yaw -90° maps local X → world +Z and the extrusion (+Z) → world -X.
    const m = axis === 'x' ? mat4(a0, y0, at - t / 2) : mat4(at + t / 2, y0, a0, -Math.PI / 2);
    this.geo(g, mat, m, { color: o.color });
    // keystone trim around each arch
    for (const [b0, b1, spring] of sorted) {
      const r = (b1 - b0) / 2;
      const ring = new THREE.RingGeometry(r, r + 0.18, 16, 1, 0, Math.PI);
      for (const side of [-1, 1]) {
        const off = side * (t / 2 + 0.015);
        const mm = axis === 'x'
          ? mat4(b0 + r, spring, at + off, side < 0 ? Math.PI : 0)
          : mat4(at + off, spring, b0 + r, side < 0 ? -Math.PI / 2 : Math.PI / 2);
        this.geo(ring.clone(), 'sandstone', mm, { color: '#e2cfa6' });
      }
      ring.dispose();
    }
    // collision: piers + lintels above the arch crowns
    if (o.collide === false) return;
    let cur = a0;
    for (const [b0, b1, spring] of sorted) {
      const r = (b1 - b0) / 2;
      if (b0 > cur) this.colBox(axis, at, t, cur, b0, y0, y1);
      this.colBox(axis, at, t, b0, b1, spring + r * 0.75, y1);
      cur = b1;
    }
    if (cur < a1) this.colBox(axis, at, t, cur, a1, y0, y1);
  }

  private colBox(axis: 'x' | 'z', at: number, t: number, b0: number, b1: number, c0: number, c1: number): void {
    if (axis === 'x') this.w.addBox(b0, b1, c0, c1, at - t / 2, at + t / 2);
    else this.w.addBox(at - t / 2, at + t / 2, c0, c1, b0, b1);
  }

  /** Decorative window on a solid facade: recessed glass, frame, sill and optional shutters. */
  fakeWindow(axis: 'x' | 'z', face: number, out: 1 | -1, a: number, y: number, w: number, h: number, shutters?: THREE.ColorRepresentation, lit = false): void {
    const put = (b0: number, b1: number, c0: number, c1: number, d0: number, d1: number, m: MatKey, color?: THREE.ColorRepresentation) => {
      const p0 = face + out * d0, p1 = face + out * d1;
      if (axis === 'x') this.box(b0, b1, c0, c1, Math.min(p0, p1), Math.max(p0, p1), m, { collide: false, color });
      else this.box(Math.min(p0, p1), Math.max(p0, p1), c0, c1, b0, b1, m, { collide: false, color });
    };
    const a0 = a - w / 2, a1 = a + w / 2;
    put(a0, a1, y, y + h, -0.01, 0.015, lit ? 'lamp' : 'glass', lit ? '#6a5a40' : '#ffffff');
    // mullions
    put(a - 0.025, a + 0.025, y, y + h, 0, 0.04, 'wood', '#e8e2d2');
    put(a0, a1, y + h * 0.62, y + h * 0.62 + 0.04, 0, 0.04, 'wood', '#e8e2d2');
    // frame
    put(a0 - 0.08, a0, y - 0.02, y + h + 0.08, 0, 0.09, 'wood', '#e8e2d2');
    put(a1, a1 + 0.08, y - 0.02, y + h + 0.08, 0, 0.09, 'wood', '#e8e2d2');
    put(a0 - 0.08, a1 + 0.08, y + h, y + h + 0.1, 0, 0.11, 'sandstone', '#e2d5b8');
    put(a0 - 0.14, a1 + 0.14, y - 0.1, y, 0, 0.18, 'sandstone', '#e2d5b8');
    if (shutters) {
      const sw = w / 2;
      for (const side of [-1, 1]) {
        const edge = side < 0 ? a0 - 0.08 : a1 + 0.08;
        put(side < 0 ? edge - sw : edge, side < 0 ? edge : edge + sw, y, y + h, 0.02, 0.06, 'wood', shutters);
        // slats
        for (let sy = y + 0.12; sy < y + h - 0.05; sy += 0.12) {
          put(side < 0 ? edge - sw + 0.04 : edge + 0.04, side < 0 ? edge - 0.04 : edge + sw - 0.04, sy, sy + 0.025, 0.06, 0.075, 'wood', shutters);
        }
      }
    }
  }

  /** Dark recessed doorway on a solid facade (used as zombie spawn mouths). */
  fakeDoor(axis: 'x' | 'z', face: number, out: 1 | -1, a: number, w: number, h: number, frameColor: THREE.ColorRepresentation = '#5a4430', arch = false): void {
    const put = (b0: number, b1: number, c0: number, c1: number, d0: number, d1: number, m: MatKey, color?: THREE.ColorRepresentation) => {
      const p0 = face + out * d0, p1 = face + out * d1;
      if (axis === 'x') this.box(b0, b1, c0, c1, Math.min(p0, p1), Math.max(p0, p1), m, { collide: false, color });
      else this.box(Math.min(p0, p1), Math.max(p0, p1), c0, c1, b0, b1, m, { collide: false, color });
    };
    const a0 = a - w / 2, a1 = a + w / 2;
    put(a0, a1, 0, h, -0.005, 0.01, 'dark', '#050403');
    put(a0 - 0.14, a0, 0, h + 0.14, 0, 0.12, 'wood', frameColor);
    put(a1, a1 + 0.14, 0, h + 0.14, 0, 0.12, 'wood', frameColor);
    put(a0 - 0.14, a1 + 0.14, h, h + 0.16, 0, 0.14, 'wood', frameColor);
    put(a0 - 0.3, a1 + 0.3, 0, 0.12, 0, 0.35, 'concrete', '#b8ad96');
    if (arch) {
      const ring = new THREE.RingGeometry(w / 2, w / 2 + 0.2, 14, 1, 0, Math.PI);
      const m = axis === 'x' ? mat4(a, h, face + out * 0.02, out > 0 ? 0 : Math.PI) : mat4(face + out * 0.02, h, a, out > 0 ? Math.PI / 2 : -Math.PI / 2);
      this.geo(ring, 'sandstone', m, { color: '#d9c49c' });
      const half = new THREE.CircleGeometry(w / 2, 14, 0, Math.PI);
      const m2 = axis === 'x' ? mat4(a, h, face + out * 0.008, out > 0 ? 0 : Math.PI) : mat4(face + out * 0.008, h, a, out > 0 ? Math.PI / 2 : -Math.PI / 2);
      this.geo(half, 'dark', m2, { color: '#050403' });
    }
  }

  /** Horizontal moulding band along a facade. */
  cornice(axis: 'x' | 'z', face: number, out: 1 | -1, a0: number, a1: number, y: number, h = 0.3, depth = 0.25, mat: MatKey = 'sandstone', color: THREE.ColorRepresentation = '#e0d0ae'): void {
    const p0 = face, p1 = face + out * depth;
    if (axis === 'x') this.box(a0, a1, y, y + h, Math.min(p0, p1), Math.max(p0, p1), mat, { collide: false, color });
    else this.box(Math.min(p0, p1), Math.max(p0, p1), y, y + h, a0, a1, mat, { collide: false, color });
    const p2 = face + out * depth * 0.6;
    if (axis === 'x') this.box(a0, a1, y - h * 0.4, y, Math.min(p0, p2), Math.max(p0, p2), mat, { collide: false, color });
    else this.box(Math.min(p0, p2), Math.max(p0, p2), y - h * 0.4, y, a0, a1, mat, { collide: false, color });
  }
}
