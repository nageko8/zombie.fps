import * as THREE from 'three';
import { Kit, mat4 } from './Kit';

/**
 * Reusable environment props. Everything is original, built from extruded
 * profiles, lathes and bevelled boxes — no external assets.
 */

const V = (x: number, y: number) => new THREE.Vector2(x, y);

function rnd(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Extruded side profile, centred on Z, then placed with yaw. Profile is in (x = along length, y = up). */
function extrudeProfile(pts: THREE.Vector2[], width: number, bevel = 0.04): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(pts);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  return g;
}

export class Props {
  constructor(private k: Kit) {}

  // ------------------------------------------------------------ vehicles

  /** Abandoned hatchback/sedan. (x,z) centre, yaw `ry` (0 = facing +X). */
  car(x: number, z: number, ry: number, color: THREE.ColorRepresentation, opts: { burnt?: boolean; flat?: boolean; doorOpen?: boolean } = {}): void {
    const k = this.k;
    const W = 1.78;
    const tilt = opts.flat ? 0.045 : 0;
    const lift = opts.flat ? 0.18 : 0.26;
    const paint = opts.burnt ? '#2a2420' : color;
    const T = (lx: number, ly: number, lz: number, rx = 0, rz = 0) => {
      const c = Math.cos(ry), s = Math.sin(ry);
      return mat4(x + lx * c + lz * s, ly, z - lx * s + lz * c, ry, rx, rz + tilt);
    };
    // lower body profile (side view, x along length, nose at +x)
    const body = extrudeProfile([
      V(-2.15, 0.25), V(2.1, 0.25), V(2.18, 0.42), V(2.15, 0.7), V(1.2, 0.84), V(-1.6, 0.86),
      V(-2.12, 0.82), V(-2.2, 0.55),
    ], W, 0.06);
    k.geo(body, 'paint', T(0, lift - 0.25 + 0.25, 0), { color: paint });
    // greenhouse (glass), inset
    const glassMat = opts.burnt ? 'dark' : 'glass';
    const cabin = extrudeProfile([V(1.15, 0.84), V(0.35, 1.33), V(-1.1, 1.36), V(-1.75, 0.86)], W - 0.18, 0.03);
    k.geo(cabin, glassMat, T(0, lift, 0), { color: '#ffffff' });
    // roof skin + pillars in paint
    const roof = extrudeProfile([V(0.38, 1.33), V(-1.12, 1.36), V(-1.12, 1.4), V(0.36, 1.37)], W - 0.14, 0.02);
    k.geo(roof, 'paint', T(0, lift, 0), { color: paint });
    for (const side of [-1, 1]) {
      const zz = side * (W / 2 - 0.1);
      // A pillar
      k.geo(new THREE.BoxGeometry(0.07, 0.62, 0.06), 'paint', T(0.76, lift + 1.08, zz, 0, 0.9), { color: paint });
      // B pillar
      k.geo(new THREE.BoxGeometry(0.1, 0.5, 0.06), 'paint', T(-0.35, lift + 1.1, zz), { color: paint });
      // C pillar
      k.geo(new THREE.BoxGeometry(0.1, 0.6, 0.06), 'paint', T(-1.45, lift + 1.1, zz, 0, -0.65), { color: paint });
      // door seams + handles
      k.geo(new THREE.BoxGeometry(0.02, 0.55, 0.02), 'dark', T(0.95, lift + 0.55, side * (W / 2 + 0.005)), { color: '#111' });
      k.geo(new THREE.BoxGeometry(0.02, 0.55, 0.02), 'dark', T(-0.35, lift + 0.55, side * (W / 2 + 0.005)), { color: '#111' });
      k.geo(new THREE.BoxGeometry(0.16, 0.03, 0.03), 'chrome', T(0.55, lift + 0.7, side * (W / 2 + 0.01)), { color: '#999' });
      k.geo(new THREE.BoxGeometry(0.16, 0.03, 0.03), 'chrome', T(-0.75, lift + 0.7, side * (W / 2 + 0.01)), { color: '#999' });
      // mirror
      k.geo(new THREE.BoxGeometry(0.12, 0.09, 0.14), 'paint', T(0.95, lift + 0.95, side * (W / 2 + 0.07)), { color: paint });
    }
    // bumpers, lights, grille
    k.geo(new THREE.BoxGeometry(0.16, 0.2, W + 0.02), 'rubber', T(2.17, lift + 0.15, 0), { color: '#1a1a1a' });
    k.geo(new THREE.BoxGeometry(0.16, 0.2, W + 0.02), 'rubber', T(-2.22, lift + 0.15, 0), { color: '#1a1a1a' });
    k.geo(new THREE.BoxGeometry(0.05, 0.16, 0.9), 'dark', T(2.2, lift + 0.36, 0), { color: '#151515' });
    for (const side of [-1, 1]) {
      k.geo(new THREE.BoxGeometry(0.06, 0.13, 0.32), 'chrome', T(2.17, lift + 0.42, side * 0.66), { color: opts.burnt ? '#222' : '#e8e4d0' });
      k.geo(new THREE.BoxGeometry(0.06, 0.15, 0.3), 'paint', T(-2.22, lift + 0.5, side * 0.66), { color: opts.burnt ? '#222' : '#8a1010' });
    }
    // wheels
    for (const [wx, wz] of [[1.35, 1], [-1.35, 1], [1.35, -1], [-1.35, -1]]) {
      const zz = wz * (W / 2 - 0.12);
      const tyre = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 18);
      tyre.rotateX(Math.PI / 2);
      k.geo(tyre, 'rubber', T(wx, 0.33 - (opts.flat && wx > 0 ? 0.1 : 0), zz), { color: '#1b1b1b' });
      const hub = new THREE.CylinderGeometry(0.19, 0.19, 0.26, 10);
      hub.rotateX(Math.PI / 2);
      k.geo(hub, opts.burnt ? 'metal' : 'chrome', T(wx, 0.33 - (opts.flat && wx > 0 ? 0.1 : 0), zz), { color: opts.burnt ? '#3a2a20' : '#9a9a9a' });
    }
    if (opts.doorOpen) {
      k.geo(new THREE.BoxGeometry(1.1, 0.95, 0.06), 'paint', T(0.4, lift + 0.6, W / 2 + 0.55, 0, 0), { color: paint });
    }
    // collision: three cylinders along the car's length (good fit for any yaw)
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const off of [-1.4, 0, 1.4]) {
      k.w.addCylinder(x + off * c, z - off * s, 0.92, 0, 1.45);
    }
  }

  /** Box truck. */
  truck(x: number, z: number, ry: number, cabColor: THREE.ColorRepresentation): void {
    const k = this.k;
    const c = Math.cos(ry), s = Math.sin(ry);
    const T = (lx: number, ly: number, lz: number) => mat4(x + lx * c + lz * s, ly, z - lx * s + lz * c, ry);
    // cab
    const cab = extrudeProfile([V(0, 0.6), V(2.0, 0.6), V(2.15, 1.2), V(1.95, 1.4), V(1.6, 2.5), V(0, 2.55)], 2.3, 0.08);
    k.geo(cab, 'paint', T(2.0, 0, 0), { color: cabColor });
    const wind = extrudeProfile([V(1.62, 1.5), V(1.92, 1.42), V(1.62, 2.42), V(1.5, 2.42)], 2.1, 0.02);
    k.geo(wind, 'glass', T(2.02, 0, 0));
    // cargo box
    k.geo(new THREE.BoxGeometry(5.6, 2.7, 2.42), 'corrugated', T(-1.0, 2.05, 0), { color: '#d8d4c8' });
    k.geo(new THREE.BoxGeometry(5.8, 0.25, 2.3), 'metal', T(-0.6, 0.6, 0), { color: '#2a2a2a' });
    for (const [wx, wz] of [[3.2, 1], [3.2, -1], [-2.2, 1], [-2.2, -1], [-3.3, 1], [-3.3, -1]]) {
      const tyre = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 18);
      tyre.rotateX(Math.PI / 2);
      k.geo(tyre, 'rubber', T(wx, 0.48, wz * 1.0), { color: '#191919' });
      const hub = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 8);
      hub.rotateX(Math.PI / 2);
      k.geo(hub, 'metal', T(wx, 0.48, wz * 1.0), { color: '#6a6a6a' });
    }
    for (const off of [-3.0, -1.4, 0.2, 1.8, 3.2]) k.w.addCylinder(x + off * c, z - off * s, 1.22, 0, 3.4);
  }

  // ------------------------------------------------------------ containers & industrial

  /** ISO shipping container, ry = 0 runs along X. Returns top height. */
  container(x: number, z: number, ry: number, color: THREE.ColorRepresentation, y = 0, doorsAtMax = true): number {
    const k = this.k;
    const L = 6.06, H = 2.59, W = 2.44;
    const c = Math.cos(ry), s = Math.sin(ry);
    const T = (lx: number, ly: number, lz: number, r = 0) => mat4(x + lx * c + lz * s, y + ly, z - lx * s + lz * c, ry + r);
    // corrugated walls: long sides (ridges vertical), roof
    k.geo(new THREE.BoxGeometry(L - 0.2, H - 0.2, W - 0.1), 'corrugated', T(0, H / 2, 0), { color, uvScale: 1.2 });
    // frame rails & corner posts
    const frame = '#3b3a36';
    for (const yy of [0.06, H - 0.06]) {
      for (const zz of [-W / 2 + 0.05, W / 2 - 0.05]) k.geo(new THREE.BoxGeometry(L, 0.14, 0.12), 'metal', T(0, yy, zz), { color: frame });
      for (const xx of [-L / 2 + 0.05, L / 2 - 0.05]) k.geo(new THREE.BoxGeometry(0.12, 0.14, W), 'metal', T(xx, yy, 0), { color: frame });
    }
    for (const xx of [-L / 2 + 0.06, L / 2 - 0.06]) for (const zz of [-W / 2 + 0.06, W / 2 - 0.06]) {
      k.geo(new THREE.BoxGeometry(0.14, H, 0.14), 'metal', T(xx, H / 2, zz), { color: frame });
    }
    // door end: two doors, locking bars, handles
    const dx = (doorsAtMax ? 1 : -1) * (L / 2 - 0.02);
    k.geo(new THREE.BoxGeometry(0.04, H - 0.3, W - 0.3), 'metal', T(dx, H / 2, 0), { color });
    k.geo(new THREE.BoxGeometry(0.06, H - 0.3, 0.03), 'dark', T(dx, H / 2, 0), { color: '#111' });
    for (const zz of [-0.85, -0.35, 0.35, 0.85]) {
      k.geo(new THREE.CylinderGeometry(0.025, 0.025, H - 0.3, 6), 'chrome', T(dx + (doorsAtMax ? 0.05 : -0.05), H / 2, zz), { color: '#8a8a8a' });
    }
    // collision
    const ac = Math.abs(c), as = Math.abs(s);
    const ex = (L * ac + W * as) / 2, ez = (L * as + W * ac) / 2;
    k.w.addBox(x - ex, x + ex, y, y + H, z - ez, z + ez);
    return y + H;
  }

  barrel(x: number, z: number, color: THREE.ColorRepresentation, tipped = false, ry = 0): void {
    const k = this.k;
    if (tipped) {
      const g = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 16);
      k.geo(g, 'metal', mat4(x, 0.29, z, ry, 0, Math.PI / 2), { color });
      k.footprint(x, z, 0.88, 0.58, ry, 0, 0.58, {});
      return;
    }
    k.cyl(x, z, 0.29, 0, 0.88, 'metal', { color, seg: 16 });
    for (const y of [0.22, 0.66]) k.geo(new THREE.TorusGeometry(0.295, 0.018, 4, 18).rotateX(Math.PI / 2), 'metal', mat4(x, y, z), { color: '#3a3a3a' });
    k.geo(new THREE.CircleGeometry(0.27, 16).rotateX(-Math.PI / 2), 'metal', mat4(x, 0.881, z), { color: '#333' });
  }

  crate(x: number, z: number, size: number, ry = 0, y = 0): void {
    const k = this.k;
    k.b.add(new THREE.BoxGeometry(size, size, size), 'crate', mat4(x, y + size / 2, z, ry), { uv: 'keep' });
    k.footprint(x, z, size, size, ry, y, y + size, {});
  }

  pallet(x: number, z: number, ry: number, stack = 1): void {
    const k = this.k;
    for (let i = 0; i < stack; i++) {
      const y = i * 0.15;
      for (const o of [-0.45, 0, 0.45]) k.obox(x + Math.sin(ry) * o, y + 0.05, z + Math.cos(ry) * o, 1.2, 0.09, 0.12, 'wood', ry, { collide: false, color: '#b08860' });
      for (const o of [-0.5, -0.25, 0, 0.25, 0.5]) k.obox(x + Math.cos(ry) * o, y + 0.12, z - Math.sin(ry) * o, 0.1, 0.03, 1.0, 'wood', ry, { collide: false, color: '#c49a6c' });
    }
    k.footprint(x, z, 1.2, 1.0, ry, 0, stack * 0.15, {});
  }

  sandbags(x: number, z: number, length: number, ry: number, rows = 3): void {
    const k = this.k;
    const c = Math.cos(ry), s = Math.sin(ry);
    const per = Math.max(2, Math.round(length / 0.62));
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 0.31;
      for (let i = 0; i < per - (r % 2); i++) {
        const t = -length / 2 + 0.31 + i * 0.62 + off;
        const jitter = ((i * 7 + r * 3) % 5) * 0.02;
        k.rbox(x + t * c, 0.15 + r * 0.27, z - t * s, 0.6, 0.28, 0.42, 0.11, 'fabric', ry + jitter, { collide: false, color: '#a39470', uvScale: 0.6 });
      }
    }
    k.footprint(x, z, length, 0.46, ry, 0, rows * 0.27 + 0.05, {});
  }

  jersey(x: number, z: number, ry: number, color: THREE.ColorRepresentation = '#c8c2b4'): void {
    const k = this.k;
    const shape = [V(-0.3, 0), V(0.3, 0), V(0.3, 0.08), V(0.12, 0.32), V(0.08, 0.81), V(-0.08, 0.81), V(-0.12, 0.32), V(-0.3, 0.08)];
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(shape), { depth: 3, bevelEnabled: false });
    g.translate(0, 0, -1.5);
    k.geo(g, 'concrete', mat4(x, 0, z, ry + Math.PI / 2), { color });
    k.footprint(x, z, 3, 0.6, ry, 0, 0.81, {});
  }

  dumpster(x: number, z: number, ry: number, color: THREE.ColorRepresentation = '#3d5a3a'): void {
    const k = this.k;
    k.rbox(x, 0.75, z, 1.9, 1.2, 1.15, 0.05, 'paint', ry, { color });
    k.obox(x, 1.42, z, 1.95, 0.08, 1.2, 'rubber', ry, { collide: false, color: '#1a1a1a' }, 0, 0);
    k.obox(x + Math.sin(ry) * 0.4, 1.6, z + Math.cos(ry) * 0.4, 1.9, 0.06, 0.7, 'rubber', ry, { collide: false, color: '#222' }, -0.6);
    for (const o of [-0.7, 0.7]) {
      const g = new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8).rotateX(Math.PI / 2);
      k.geo(g, 'rubber', mat4(x + Math.cos(ry) * o, 0.08, z - Math.sin(ry) * o, ry), { color: '#111' });
    }
  }

  tires(x: number, z: number, n: number): void {
    const k = this.k;
    for (let i = 0; i < n; i++) {
      const g = new THREE.TorusGeometry(0.3, 0.12, 6, 16).rotateX(Math.PI / 2);
      k.geo(g, 'rubber', mat4(x + (i % 2) * 0.04, 0.12 + i * 0.24, z), { color: '#1c1c1c' });
    }
    k.w.addCylinder(x, z, 0.42, 0, 0.24 * n);
  }

  trashBags(x: number, z: number, n: number, seed = 1): void {
    const k = this.k;
    const r = rnd(seed * 97 + 13);
    for (let i = 0; i < n; i++) {
      const g = new THREE.IcosahedronGeometry(0.32 + r() * 0.12, 1);
      g.scale(1, 0.75, 1);
      k.geo(g, 'rubber', mat4(x + (r() - 0.5) * 1.1, 0.22, z + (r() - 0.5) * 1.1, r() * 6), { color: r() > 0.5 ? '#1d1f1c' : '#2a2c30' });
    }
  }

  rubble(x: number, z: number, radius: number, seed: number, mat: 'sandstone' | 'concrete' | 'brick' = 'sandstone'): void {
    const k = this.k;
    const r = rnd(seed * 31 + 7);
    const n = Math.round(radius * 9);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * radius;
      const size = 0.12 + r() * 0.35 * (1 - d / radius + 0.3);
      const g = new THREE.DodecahedronGeometry(size, 0);
      g.scale(1 + r(), 0.6 + r() * 0.5, 1 + r() * 0.6);
      k.geo(g, mat, mat4(x + Math.cos(a) * d, size * 0.3, z + Math.sin(a) * d, r() * 6, r(), r()), { color: '#d6c8aa' });
    }
  }

  // ------------------------------------------------------------ street furniture

  streetLamp(x: number, z: number, ry: number): void {
    const k = this.k;
    k.cyl(x, z, 0.09, 0, 5.2, 'metal', { color: '#2c2f2e', seg: 8, rTop: 0.06 });
    k.cyl(x, z, 0.16, 0, 0.5, 'metal', { color: '#2c2f2e', seg: 8, collide: false });
    const c = Math.cos(ry), s = Math.sin(ry);
    k.obox(x + c * 0.6, 5.15, z - s * 0.6, 1.2, 0.07, 0.07, 'metal', ry, { collide: false, color: '#2c2f2e' });
    k.obox(x + c * 1.15, 5.05, z - s * 1.15, 0.5, 0.14, 0.26, 'metal', ry, { collide: false, color: '#2c2f2e' });
    k.obox(x + c * 1.15, 4.97, z - s * 1.15, 0.42, 0.03, 0.2, 'lamp', ry, { collide: false });
  }

  bench(x: number, z: number, ry: number): void {
    const k = this.k;
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const o of [-0.8, 0.8]) k.obox(x + c * o, 0.22, z - s * o, 0.08, 0.44, 0.5, 'metal', ry, { collide: false, color: '#2c2c2a' });
    for (const o of [-0.16, 0, 0.16]) k.obox(x + s * o, 0.46, z + c * o, 1.9, 0.04, 0.12, 'wood', ry, { collide: false, color: '#8a6440' });
    for (const o of [0.18]) k.obox(x + s * (o + 0.06), 0.78, z + c * (o + 0.06), 1.9, 0.2, 0.04, 'wood', ry, { collide: false, color: '#8a6440' }, -0.15);
    k.footprint(x, z, 1.9, 0.5, ry, 0, 0.5, {});
  }

  planter(x: number, z: number, w: number, d: number, palm = false): void {
    const k = this.k;
    k.box(x - w / 2, x + w / 2, 0, 0.42, z - d / 2, z + d / 2, 'sandstone', { color: '#d8c49e' });
    k.box(x - w / 2 + 0.12, x + w / 2 - 0.12, 0.42, 0.44, z - d / 2 + 0.12, z + d / 2 - 0.12, 'sand', { collide: false, color: '#6a5034' });
    if (palm) this.palm(x, z, 0.42, 5.5 + (Math.abs(x * 13 + z * 7) % 2), (x * 3 + z) % 6);
    else this.shrub(x, z, 0.44, Math.min(w, d) * 0.5);
  }

  shrub(x: number, z: number, y: number, size: number): void {
    const k = this.k;
    for (let i = 0; i < 5; i++) {
      const a = i * 1.26;
      const g = new THREE.IcosahedronGeometry(size * (0.45 + (i % 2) * 0.15), 1);
      k.geo(g, 'leaves', mat4(x + Math.cos(a) * size * 0.3, y + size * 0.45 + (i % 3) * 0.08, z + Math.sin(a) * size * 0.3, a), { color: '#7a8a50' });
    }
  }

  /** Date palm: curved trunk + drooping fronds. */
  palm(x: number, z: number, y: number, height: number, seed: number): void {
    const k = this.k;
    const r = rnd(Math.floor(seed * 1000) + 3);
    const lean = (r() - 0.5) * 0.9;
    const dir = r() * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const off = lean * t * t * height * 0.35;
      pts.push(new THREE.Vector3(x + Math.cos(dir) * off, y + t * height, z + Math.sin(dir) * off));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const trunk = new THREE.TubeGeometry(curve, 16, 0.2, 8, false);
    // taper toward the crown
    const p = trunk.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const vy = (p.getY(i) - y) / height;
      const c = curve.getPoint(Math.min(1, Math.max(0, vy)));
      const sc = 1.25 - vy * 0.45;
      p.setXYZ(i, c.x + (p.getX(i) - c.x) * sc, p.getY(i), c.z + (p.getZ(i) - c.z) * sc);
    }
    k.geo(trunk, 'bark', null, { color: '#d8c8a8' });
    const top = curve.getPoint(1);
    k.w.addCylinder(x, z, 0.26, y, y + height);
    // crown nub
    k.geo(new THREE.SphereGeometry(0.32, 8, 6), 'bark', mat4(top.x, top.y, top.z), { color: '#8a7a50' });
    const fronds = 11;
    for (let i = 0; i < fronds; i++) {
      const len = 2.6 + r() * 1.2;
      const g = new THREE.PlaneGeometry(len, 1.25, 8, 1);
      g.translate(len / 2, 0, 0);
      const fp = g.attributes.position as THREE.BufferAttribute;
      const droop = 0.5 + r() * 0.5;
      for (let v = 0; v < fp.count; v++) {
        const t = fp.getX(v) / len;
        fp.setZ(v, -fp.getY(v) * 0.35 * Math.sin(t * Math.PI));
        fp.setY(v, fp.getY(v) * (1 - t * 0.6) - t * t * len * droop);
      }
      g.computeVertexNormals();
      const yaw = (i / fronds) * Math.PI * 2 + r() * 0.3;
      const pitch = 0.25 + r() * 0.35;
      k.geo(g, 'leaves', mat4(top.x, top.y, top.z, yaw, 0, pitch), { color: i % 3 === 0 ? '#c8c088' : '#ffffff', uv: 'keep' });
    }
  }

  /** Market stall with sagging cloth awning and goods. */
  stall(x: number, z: number, ry: number, cloth: THREE.ColorRepresentation, seed: number): void {
    const k = this.k;
    const r = rnd(seed * 17 + 5);
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    const W = 3.2, D = 2.0;
    // posts
    for (const [lx, lz] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) {
      const [px, pz] = P(lx, lz);
      const h = lz < 0 ? 2.6 : 2.25;
      k.cyl(px, pz, 0.05, 0, h, 'wood', { color: '#6a4a2c', seg: 6 });
    }
    // counter
    const [cx, cz] = P(0, D / 2 - 0.35);
    k.obox(cx, 0.5, cz, W - 0.2, 1.0, 0.6, 'wood', ry, { color: '#8a6038' });
    k.obox(cx, 1.02, cz, W, 0.05, 0.7, 'wood', ry, { collide: false, color: '#6a4628' });
    // awning: sagging cloth
    const g = new THREE.PlaneGeometry(W + 0.4, D + 0.6, 8, 4);
    const ap = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ap.count; i++) {
      const u = ap.getX(i) / ((W + 0.4) / 2);
      const v = ap.getY(i) / ((D + 0.6) / 2);
      ap.setZ(i, -(1 - u * u) * 0.12 - (1 - v * v) * 0.08 + v * 0.22);
    }
    g.computeVertexNormals();
    g.rotateX(-Math.PI / 2);
    k.geo(g, 'fabric', mat4(x, 2.45, z, ry), { color: cloth, uvScale: 1.6 });
    // valance
    const [vx, vz] = P(0, D / 2 + 0.3);
    k.obox(vx, 2.12, vz, W + 0.4, 0.25, 0.02, 'fabric', ry, { collide: false, color: cloth });
    // goods on the counter
    const goodsColors = ['#c8401a', '#e0a020', '#6a8a2a', '#a0301a', '#d8c070'];
    for (let i = 0; i < 4; i++) {
      const lx = -W / 2 + 0.5 + i * 0.75;
      const [gx, gz] = P(lx, D / 2 - 0.35);
      k.obox(gx, 1.14, gz, 0.55, 0.18, 0.4, 'crate', ry, { collide: false });
      const col = goodsColors[Math.floor(r() * goodsColors.length)];
      for (let j = 0; j < 6; j++) {
        const sg = new THREE.IcosahedronGeometry(0.06 + r() * 0.02, 0);
        k.geo(sg, 'paint', mat4(gx + (r() - 0.5) * 0.4, 1.27 + r() * 0.05, gz + (r() - 0.5) * 0.28), { color: col });
      }
    }
    // sacks / baskets beside
    const [bx, bz] = P(-W / 2 - 0.5, 0.2);
    k.cyl(bx, bz, 0.28, 0, 0.55, 'fabric', { color: '#b8a070', seg: 10, rTop: 0.22 });
  }

  /** Washing line / cloth hung across a street. */
  clothLine(ax: number, az: number, bx: number, bz: number, y: number, colors: THREE.ColorRepresentation[]): void {
    const k = this.k;
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const sag = Math.min(0.8, len * 0.05);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push(new THREE.Vector3(ax + dx * t, y - Math.sin(t * Math.PI) * sag, az + dz * t));
    }
    k.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.012, 4), 'rubber', null, { color: '#222' });
    const n = Math.floor(len / 1.1);
    const ry = Math.atan2(-dz, dx);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if ((i * 7) % 3 === 0) continue;
      const w = 0.5 + ((i * 13) % 5) * 0.12;
      const h = 0.6 + ((i * 11) % 4) * 0.2;
      const yy = y - Math.sin(t * Math.PI) * sag;
      const g = new THREE.PlaneGeometry(w, h, 2, 2);
      k.geo(g, 'fabric', mat4(ax + dx * t, yy - h / 2, az + dz * t, ry), { color: colors[i % colors.length], cast: true, uvScale: 1 });
    }
  }

  /** Overhead cable between two points. */
  cable(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const pts: THREE.Vector3[] = [];
    const len = Math.hypot(bx - ax, bz - az);
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      pts.push(new THREE.Vector3(ax + (bx - ax) * t, ay + (by - ay) * t - Math.sin(t * Math.PI) * len * 0.04, az + (bz - az) * t));
    }
    this.k.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.015, 4), 'rubber', null, { color: '#151515', cast: false });
  }

  acUnit(x: number, y: number, z: number, ry: number): void {
    const k = this.k;
    k.obox(x, y, z, 0.8, 0.55, 0.32, 'paint', ry, { collide: false, color: '#d8d6cc' });
    const c = Math.cos(ry), s = Math.sin(ry);
    const g = new THREE.CircleGeometry(0.2, 12);
    k.geo(g, 'dark', mat4(x + s * 0.165, y, z + c * 0.165, ry), { color: '#202020' });
  }

  waterTank(x: number, y: number, z: number): void {
    const k = this.k;
    k.cyl(x, z, 0.55, y, y + 1.2, 'paint', { color: '#e8e4da', seg: 14, collide: false });
    k.cyl(x, z, 0.4, y + 1.2, y + 1.35, 'paint', { color: '#e8e4da', seg: 14, collide: false });
    for (const [ox, oz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) k.cyl(x + ox, z + oz, 0.03, y - 0.5, y, 'metal', { collide: false, seg: 4 });
  }

  fuelPump(x: number, z: number, ry: number): void {
    const k = this.k;
    k.rbox(x, 0.95, z, 0.8, 1.7, 0.5, 0.05, 'paint', ry, { color: '#d8d4cc' });
    k.obox(x, 1.95, z, 0.86, 0.32, 0.56, 'paint', ry, { collide: false, color: '#b8231a' });
    k.obox(x, 1.25, z, 0.5, 0.35, 0.52, 'glass', ry, { collide: false });
    const c = Math.cos(ry), s = Math.sin(ry);
    k.obox(x + c * 0.43, 0.9, z - s * 0.43, 0.06, 0.4, 0.12, 'rubber', ry, { collide: false, color: '#111' });
  }

  powerPole(x: number, z: number): [number, number, number] {
    const k = this.k;
    k.cyl(x, z, 0.13, 0, 8.5, 'wood', { color: '#5a4430', seg: 8, rTop: 0.1 });
    k.box(x - 1, x + 1, 7.9, 8.02, z - 0.06, z + 0.06, 'wood', { collide: false, color: '#5a4430' });
    return [x, 7.95, z];
  }

  // ------------------------------------------------------------ landmarks

  fountain(x: number, z: number): void {
    const k = this.k;
    const R = 3.4;
    // octagonal basin wall (low enough to step over) + inner floor
    k.geo(new THREE.CylinderGeometry(R, R + 0.05, 0.45, 8, 1, true), 'sandstone', mat4(x, 0.225, z, Math.PI / 8), { color: '#e2d2b0' });
    k.geo(new THREE.CylinderGeometry(R - 0.3, R - 0.3, 0.45, 8, 1, true), 'sandstone', mat4(x, 0.225, z, Math.PI / 8), { color: '#c8b48e' });
    k.geo(new THREE.RingGeometry(R - 0.3, R + 0.05, 8, 1).rotateX(-Math.PI / 2), 'sandstone', mat4(x, 0.455, z, Math.PI / 8), { color: '#efe2c4' });
    k.geo(new THREE.CircleGeometry(R - 0.3, 8).rotateX(-Math.PI / 2), 'cobble', mat4(x, 0.08, z, Math.PI / 8), { color: '#6a6048' });
    k.w.addCylinder(x, z, R, 0, 0.42);
    // pedestal + bowl + finial
    const lathe = new THREE.LatheGeometry([
      V(0.01, 0), V(0.75, 0), V(0.75, 0.3), V(0.45, 0.45), V(0.35, 1.2), V(0.5, 1.35), V(1.45, 1.55), V(1.55, 1.75),
      V(1.3, 1.8), V(0.3, 1.75), V(0.22, 2.4), V(0.38, 2.6), V(0.3, 2.75), V(0.12, 3.0), V(0.01, 3.3),
    ], 16);
    k.geo(lathe, 'sandstone', mat4(x, 0.08, z), { color: '#e8d8b4' });
    k.w.addCylinder(x, z, 0.75, 0, 1.4);
    k.w.addCylinder(x, z, 1.55, 1.4, 1.9);
    // dried stain inside bowl
    k.geo(new THREE.CircleGeometry(1.3, 16).rotateX(-Math.PI / 2), 'dark', mat4(x, 1.77, z), { color: '#3a3020' });
  }

  clockTower(x0: number, z0: number, size: number): void {
    const k = this.k;
    const x1 = x0 + size, z1 = z0 + size;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const H = 17;
    // plinth + shaft
    k.box(x0 - 0.3, x1 + 0.3, 0, 1.0, z0 - 0.3, z1 + 0.3, 'sandstone', { color: '#d8c49c' });
    k.box(x0, x1, 1.0, H, z0, z1, 'sandstone', { color: '#e2cea4' });
    // corner pilasters
    for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      k.box(px - 0.25, px + 0.25, 1.0, H, pz - 0.25, pz + 0.25, 'sandstone', { collide: false, color: '#cdb68a' });
    }
    // string courses
    for (const y of [5, 10, 13.2, H]) {
      k.box(x0 - 0.35, x1 + 0.35, y, y + 0.35, z0 - 0.35, z1 + 0.35, 'sandstone', { collide: false, color: '#c9b083' });
    }
    // arched slit windows + clock faces on all four sides
    const faces: ['x' | 'z', number, 1 | -1][] = [['x', z1, 1], ['x', z0, -1], ['z', x1, 1], ['z', x0, -1]];
    for (const [axis, face, out] of faces) {
      const a = axis === 'x' ? cx : cz;
      k.fakeWindow(axis, face, out, a, 6.2, 0.7, 1.8);
      k.fakeWindow(axis, face, out, a, 2.2, 0.7, 1.6);
      // clock
      const m = axis === 'x' ? mat4(cx, 11.6, face + out * 0.04, out > 0 ? 0 : Math.PI) : mat4(face + out * 0.04, 11.6, cz, out > 0 ? Math.PI / 2 : -Math.PI / 2);
      k.geo(new THREE.CircleGeometry(1.2, 28), 'clock', m, { uv: 'keep' });
      const ring = new THREE.RingGeometry(1.2, 1.38, 28);
      k.geo(ring, 'metal', axis === 'x' ? mat4(cx, 11.6, face + out * 0.05, out > 0 ? 0 : Math.PI) : mat4(face + out * 0.05, 11.6, cz, out > 0 ? Math.PI / 2 : -Math.PI / 2), { color: '#3a3020' });
    }
    // belfry: open arches on top
    const B = H + 0.35;
    for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      const bx0 = px === x0 ? x0 : x1 - 0.9;
      const bz0 = pz === z0 ? z0 : z1 - 0.9;
      k.box(bx0, bx0 + 0.9, B, B + 3.2, bz0, bz0 + 0.9, 'sandstone', { color: '#e2cea4' });
    }
    k.box(x0, x1, B, B + 0.3, z0, z1, 'sandstone', { collide: false, color: '#c9b083' });
    k.box(x0 - 0.3, x1 + 0.3, B + 3.2, B + 3.6, z0 - 0.3, z1 + 0.3, 'sandstone', { color: '#c9b083' });
    // bell
    k.geo(new THREE.LatheGeometry([V(0.01, 0), V(0.75, 0), V(0.62, 0.3), V(0.45, 1.0), V(0.2, 1.2), V(0.01, 1.25)], 14), 'metal', mat4(cx, B + 1.5, cz), { color: '#7a5a2a' });
    // pyramid roof
    const roof = new THREE.ConeGeometry(size * 0.78, 4.5, 4, 1);
    k.geo(roof, 'rooftile', mat4(cx, B + 3.6 + 2.25, cz, Math.PI / 4), { color: '#c87a50' });
    k.geo(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 4), 'metal', mat4(cx, B + 8.8, cz), { color: '#333' });
  }

  waterTower(x: number, z: number): void {
    const k = this.k;
    const legH = 11;
    for (const [ox, oz] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) {
      k.cyl(x + ox, z + oz, 0.18, 0, legH, 'metal', { color: '#6a6a66', seg: 8 });
    }
    // cross bracing
    for (const y of [3.5, 7.5]) {
      for (const [ax, az, bx, bz] of [[-2.2, -2.2, 2.2, -2.2], [-2.2, 2.2, 2.2, 2.2], [-2.2, -2.2, -2.2, 2.2], [2.2, -2.2, 2.2, 2.2]]) {
        const len = Math.hypot(bx - ax, bz - az);
        const ry = Math.atan2(-(bz - az), bx - ax);
        k.geo(new THREE.BoxGeometry(len, 0.1, 0.1), 'metal', mat4(x + (ax + bx) / 2, y, z + (az + bz) / 2, ry), { color: '#5a5a56' });
        k.geo(new THREE.BoxGeometry(Math.hypot(len, 4), 0.06, 0.06), 'metal', mat4(x + (ax + bx) / 2, y - 2, z + (az + bz) / 2, ry, 0, Math.atan2(4, len)), { color: '#5a5a56' });
      }
    }
    k.cyl(x, z, 3.1, legH, legH + 4.2, 'paint', { color: '#b8c2c4', seg: 22, collide: true });
    k.geo(new THREE.ConeGeometry(3.3, 1.4, 22), 'paint', mat4(x, legH + 4.9, z), { color: '#9aa4a6' });
    k.geo(new THREE.TorusGeometry(3.15, 0.06, 4, 28).rotateX(Math.PI / 2), 'metal', mat4(x, legH + 0.2, z), { color: '#333' });
    // painted band
    k.geo(new THREE.CylinderGeometry(3.12, 3.12, 0.6, 22, 1, true), 'paint', mat4(x, legH + 2.4, z), { color: '#a83020' });
    // ladder
    k.box(x + 3.1, x + 3.16, 0, legH + 4.2, z - 0.25, z - 0.2, 'metal', { collide: false, color: '#444' });
    k.box(x + 3.1, x + 3.16, 0, legH + 4.2, z + 0.2, z + 0.25, 'metal', { collide: false, color: '#444' });
    for (let y = 0.4; y < legH + 4; y += 0.35) k.box(x + 3.11, x + 3.15, y, y + 0.03, z - 0.2, z + 0.2, 'metal', { collide: false, color: '#444' });
  }

  /** Chain-link fence run with posts. */
  fence(ax: number, az: number, bx: number, bz: number, h = 2.2): void {
    const k = this.k;
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx);
    const n = Math.max(1, Math.round(len / 2.5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      k.cyl(ax + dx * t, az + dz * t, 0.04, 0, h, 'metal', { collide: false, color: '#7a7a76', seg: 6 });
    }
    k.geo(new THREE.CylinderGeometry(0.03, 0.03, len, 5).rotateZ(Math.PI / 2), 'metal', mat4((ax + bx) / 2, h, (az + bz) / 2, ry), { color: '#7a7a76' });
    // see-through chain-link mesh (alpha-tested, double-sided, casts a lattice shadow)
    const mesh = new THREE.PlaneGeometry(len, h - 0.1, 1, 1);
    k.geo(mesh, 'chainlink', mat4((ax + bx) / 2, h / 2, (az + bz) / 2, ry), { color: '#ffffff' });
    // movement-only collider (bullets pass through chain link)
    const pad = 0.08;
    k.w.addBox(Math.min(ax, bx) - pad, Math.max(ax, bx) + pad, 0, h, Math.min(az, bz) - pad, Math.max(az, bz) + pad, true, false);
  }

  /** Hanging lantern (emissive, decorative). */
  lantern(x: number, y: number, z: number): void {
    const k = this.k;
    k.geo(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 3), 'rubber', mat4(x, y + 0.25, z), { color: '#111', cast: false });
    k.geo(new THREE.OctahedronGeometry(0.14, 0).scale(1, 1.4, 1), 'lamp', mat4(x, y - 0.05, z), { color: '#ffb060' });
  }

  /** Bed / sofa / table interior furniture. */
  table(x: number, z: number, ry: number, y = 0): void {
    const k = this.k;
    k.obox(x, y + 0.76, z, 1.4, 0.05, 0.8, 'wood', ry, { collide: false, color: '#7a5434' });
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const [lx, lz] of [[-0.62, -0.32], [0.62, -0.32], [-0.62, 0.32], [0.62, 0.32]]) {
      k.obox(x + lx * c + lz * s, y + 0.37, z - lx * s + lz * c, 0.06, 0.74, 0.06, 'wood', ry, { collide: false, color: '#5a3c22' });
    }
    k.footprint(x, z, 1.4, 0.8, ry, y, y + 0.78, {});
  }

  bed(x: number, z: number, ry: number, y = 0): void {
    const k = this.k;
    k.obox(x, y + 0.2, z, 2.0, 0.4, 1.0, 'wood', ry, { color: '#5a3c22' });
    k.rbox(x, y + 0.5, z, 1.9, 0.2, 0.95, 0.08, 'fabric', ry, { collide: false, color: '#c8c0b0', uvScale: 1 });
    const c = Math.cos(ry), s = Math.sin(ry);
    k.rbox(x + c * 0.75, y + 0.65, z - s * 0.75, 0.35, 0.12, 0.7, 0.05, 'fabric', ry, { collide: false, color: '#e8e0d0', uvScale: 1 });
    k.obox(x + c * 1.0, y + 0.55, z - s * 1.0, 0.06, 1.1, 1.0, 'wood', ry, { collide: false, color: '#4a301a' });
  }

  sofa(x: number, z: number, ry: number, color: THREE.ColorRepresentation, y = 0): void {
    const k = this.k;
    k.rbox(x, y + 0.25, z, 2.0, 0.5, 0.9, 0.1, 'fabric', ry, { color, uvScale: 1 });
    const c = Math.cos(ry), s = Math.sin(ry);
    k.rbox(x + s * 0.35, y + 0.65, z + c * 0.35, 2.0, 0.55, 0.22, 0.08, 'fabric', ry, { collide: false, color, uvScale: 1 });
    for (const o of [-0.95, 0.95]) k.rbox(x + c * o, y + 0.5, z - s * o, 0.2, 0.45, 0.9, 0.08, 'fabric', ry, { collide: false, color, uvScale: 1 });
  }

  shelf(x: number, z: number, ry: number, y = 0): void {
    const k = this.k;
    k.obox(x, y + 1.0, z, 1.6, 2.0, 0.45, 'wood', ry, { color: '#6a4a2c' });
    const r = rnd(Math.floor(x * 10 + z));
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const sy of [0.45, 0.95, 1.45]) {
      for (let i = 0; i < 4; i++) {
        const o = -0.6 + i * 0.4;
        const bh = 0.2 + r() * 0.15;
        k.obox(x + c * o + s * -0.25, y + sy + bh / 2, z - s * o + c * -0.25, 0.25, bh, 0.2, 'paint', ry, { collide: false, color: ['#8a3a2a', '#2a4a6a', '#c8b060', '#4a6a3a'][i % 4] });
      }
    }
  }
}
