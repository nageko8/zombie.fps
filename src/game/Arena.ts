import * as THREE from 'three';
import { Builder, type MatKey } from './world/Builder';
import { CollisionWorld } from './world/Collision';
import { Kit, mat4 } from './world/Kit';
import { NavGrid } from './world/Nav';
import { Props } from './world/Props';
import { texture } from './Textures';

/**
 * "de_dead" — an abandoned Mediterranean market town.
 *
 * Areas (north = -Z):
 *   Souk bazaar street ........ z -40..-28, along the whole north edge
 *   Market hall (arcade) ...... x -30..-6,  z -28..-16, walkable roof (5.4 m)
 *   North alley ............... x -6..2,    z -28..-12 (choke point)
 *   Hotel Albarra ............. x 2..26,    z -28..-14, 2 floors + balcony + roof
 *   Terrace & tunnel .......... x -30..-14, z -10..8,   terrace 3.4 m, tunnel below
 *   Bridge .................... terrace ⇄ market hall roof
 *   Fountain plaza + clock .... x -14..22,  z -12..14
 *   Gas station ............... x 32..52,   z -12..12
 *   Old courtyard ............. x -52..-30, z -28..22
 *   South road ................ z 14..22
 *   Ruined house .............. x -42..-24, z 26..40 (collapsed floor ramp)
 *   Container depot ........... x -12..52,  z 24..52 (warehouse, container stack, water tower)
 */

export interface SpawnPoint {
  pos: THREE.Vector3;
  /** Direction zombies walk out of the doorway. */
  out: THREE.Vector3;
}

const HALF = 52;

const PLASTER = ['#f1ebdd', '#ecd3a2', '#e9c0a8', '#dfe0d6', '#f0dcb0', '#e6d8c0'];
const SHUTTER = ['#2f6f8f', '#3f6a3a', '#8a3a2a', '#5a6a7a', '#2a5a6a'];
const CLOTH = ['#a8322a', '#2a5a8a', '#d8a030', '#3a6a3a', '#7a3a6a', '#c86a2a'];

export class Arena {
  readonly group = new THREE.Group();
  readonly world = new CollisionWorld(HALF);
  readonly nav: NavGrid;
  readonly spawnPoints: SpawnPoint[] = [];
  readonly playerStart = new THREE.Vector3(4, 0, 6);
  readonly halfSize = HALF;
  readonly sun: THREE.DirectionalLight;
  /** Meshes for the level (exposed for debugging / stats). */
  readonly meshes: THREE.Mesh[];
  private sunOffset = new THREE.Vector3(38, 62, 22);
  private k: Kit;
  private p: Props;
  private spawnCandidates: SpawnPoint[] = [];

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const b = new Builder();
    this.k = new Kit(b, this.world);
    this.p = new Props(this.k);
    this.buildSky(scene);
    this.sun = this.buildLights(scene);

    this.ground();
    this.perimeter();
    this.bazaar();
    this.marketHall();
    this.northAlley();
    this.hotel();
    this.terrace();
    this.plaza();
    this.eastStreet();
    this.gasStation();
    this.courtyard();
    this.southRoad();
    this.ruinedHouse();
    this.depot();
    this.southWestLot();

    this.meshes = b.finish(this.group);
    this.nav = new NavGrid(this.world);
    for (const sp of this.spawnCandidates) {
      if (this.nav.nodeAt(sp.pos.x, 0, sp.pos.z) >= 0 && !this.world.circleBlocked(sp.pos.x, sp.pos.z, 0.45)) this.spawnPoints.push(sp);
    }
  }

  // ================================================================== atmosphere

  private buildSky(scene: THREE.Scene): void {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#2f63a6');
    g.addColorStop(0.3, '#5e93c9');
    g.addColorStop(0.47, '#b9cfdc');
    g.addColorStop(0.5, '#e4d6b8');
    g.addColorStop(0.56, '#d2bd96');
    g.addColorStop(1, '#a89070');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 512);
    const skyTex = new THREE.CanvasTexture(canvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(420, 32, 20),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    sky.renderOrder = -2;
    scene.add(sky);
    // Cloud layer + sun disc
    const clouds = new THREE.Mesh(
      new THREE.SphereGeometry(400, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.42),
      new THREE.MeshBasicMaterial({ map: texture('clouds'), transparent: true, fog: false, depthWrite: false, side: THREE.BackSide, opacity: 0.85 }),
    );
    (clouds.material as THREE.MeshBasicMaterial).map!.repeat.set(3, 1);
    clouds.renderOrder = -1;
    scene.add(clouds);
    const sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture('soft'), color: '#fff3d0', fog: false, depthWrite: false, transparent: true }));
    sunDisc.position.copy(this.sunOffset).normalize().multiplyScalar(380);
    sunDisc.scale.setScalar(70);
    sunDisc.renderOrder = -1;
    scene.add(sunDisc);
    scene.background = new THREE.Color('#9fbfd9');
    scene.fog = new THREE.Fog('#d6c6a4', 60, 190);
  }

  private buildLights(scene: THREE.Scene): THREE.DirectionalLight {
    scene.add(new THREE.HemisphereLight('#c4d8ee', '#9a7a52', 1.0));
    const sun = new THREE.DirectionalLight('#ffe2b0', 3.1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = -42;
    c.right = 42;
    c.top = 42;
    c.bottom = -42;
    c.near = 5;
    c.far = 170;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.position.copy(this.sunOffset);
    scene.add(sun);
    scene.add(sun.target);
    return sun;
  }

  /** Keep the shadow frustum centred on the action, snapped to texels to avoid shimmering. */
  updateShadow(focus: THREE.Vector3): void {
    const texel = 84 / 2048;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.sunOffset.x, this.sunOffset.y, fz + this.sunOffset.z);
    this.sun.target.updateMatrixWorld();
  }

  // ================================================================== helpers

  private plane(x0: number, x1: number, z0: number, z1: number, y: number, mat: MatKey, color = '#ffffff'): void {
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
    g.rotateX(-Math.PI / 2);
    this.k.geo(g, mat, mat4((x0 + x1) / 2, y, (z0 + z1) / 2), { color, cast: false });
  }

  /** Sign board using a row of the 'signs' atlas. */
  private sign(row: number, cx: number, cy: number, cz: number, w: number, h: number, ry: number): void {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / 4);
    this.k.geo(new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.08), 'metal', mat4(cx, cy, cz, ry, 0, 0).clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.05)), { color: '#2a2a2a' });
    this.k.geo(g, 'signs', mat4(cx, cy, cz, ry), { uv: 'keep' });
  }

  /** Transparent decal from the 2×2 graffiti atlas. */
  private graffiti(cell: number, cx: number, cy: number, cz: number, size: number, ry: number): void {
    const g = new THREE.PlaneGeometry(size, size);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const cu = cell % 2, cv = Math.floor(cell / 2);
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, (cu + uv.getX(i)) / 2);
      uv.setY(i, 1 - (cv + 1 - uv.getY(i)) / 2);
    }
    this.k.geo(g, 'graffiti', mat4(cx, cy, cz, ry), { uv: 'keep', cast: false });
  }

  private spawn(x: number, z: number, ox: number, oz: number): void {
    this.spawnCandidates.push({ pos: new THREE.Vector3(x + ox * 1.3, 0, z + oz * 1.3), out: new THREE.Vector3(ox, 0, oz) });
  }

  /**
   * Solid, non-enterable facade block (perimeter buildings). The playable face
   * gets windows, shutters, balconies, shopfronts, cornices and doorways.
   */
  private facadeBlock(
    axis: 'x' | 'z', face: number, out: 1 | -1, a0: number, a1: number, depth: number, height: number, seed: number,
    opts: { shop?: boolean; spawnDoor?: boolean; mat?: MatKey } = {},
  ): void {
    const k = this.k;
    const color = PLASTER[seed % PLASTER.length];
    const shutter = SHUTTER[(seed * 3 + 1) % SHUTTER.length];
    const mat: MatKey = opts.mat ?? (seed % 4 === 3 ? 'sandstone' : 'plaster');
    const back = face - out * depth;
    if (axis === 'x') k.box(a0, a1, 0, height, Math.min(face, back), Math.max(face, back), mat, { color: mat === 'plaster' ? color : '#ffffff' });
    else k.box(Math.min(face, back), Math.max(face, back), 0, height, a0, a1, mat, { color: mat === 'plaster' ? color : '#ffffff' });
    // only decorate the part facing the playable area
    const lo = Math.max(a0, -HALF), hi = Math.min(a1, HALF);
    if (hi - lo < 2) return;
    const w = hi - lo;
    // plinth
    k.cornice(axis, face, out, lo, hi, 0, 0.7, 0.08, 'sandstone', '#c9b48c');
    // floors of windows
    const floors = Math.floor((height - 1) / 3.3);
    const n = Math.max(1, Math.floor(w / 2.8));
    const step = w / n;
    for (let f = 1; f < floors; f++) {
      const y = f * 3.3 + 0.9;
      for (let i = 0; i < n; i++) {
        const a = lo + step * (i + 0.5);
        k.fakeWindow(axis, face, out, a, y, 1.05, 1.5, (i + f + seed) % 3 === 0 ? undefined : shutter, (i * 7 + f * 3 + seed) % 11 === 0);
      }
      // occasional balcony
      if ((seed + f) % 3 === 0 && w > 5) {
        const a = lo + step * (Math.floor(n / 2) + 0.5);
        const b0 = a - 1.4, b1 = a + 1.4;
        const p0 = face, p1 = face + out * 0.9;
        if (axis === 'x') k.box(b0, b1, y - 0.25, y - 0.1, Math.min(p0, p1), Math.max(p0, p1), 'concrete', { collide: false, color: '#d8d0c0' });
        else k.box(Math.min(p0, p1), Math.max(p0, p1), y - 0.25, y - 0.1, b0, b1, 'concrete', { collide: false, color: '#d8d0c0' });
        const r = face + out * 0.86;
        if (axis === 'x') this.k.geo(new THREE.BoxGeometry(2.8, 0.9, 0.03), 'metal', mat4(a, y + 0.35, r), { color: '#2a2a2a' });
        else this.k.geo(new THREE.BoxGeometry(0.03, 0.9, 2.8), 'metal', mat4(r, y + 0.35, a), { color: '#2a2a2a' });
      }
    }
    // cornice + roof furniture
    k.cornice(axis, face, out, lo, hi, height - 0.5, 0.35, 0.35, 'sandstone', '#e0cfa8');
    k.cornice(axis, face, out, lo, hi, 3.2, 0.2, 0.15, 'sandstone', '#d8c49c');
    const mid = (lo + hi) / 2;
    const inset = face - out * depth * 0.5;
    if (seed % 2 === 0) {
      if (axis === 'x') this.p.waterTank(mid, height + 0.5, inset);
      else this.p.waterTank(inset, height + 0.5, mid);
    }
    if (seed % 3 === 1) {
      if (axis === 'x') this.p.acUnit(mid + 1.5, height + 0.3, inset, 0);
      else this.p.acUnit(inset, height + 0.3, mid + 1.5, Math.PI / 2);
    }
    // ground floor: doorway (optionally a spawn mouth) and shop fronts
    const doorA = lo + w * (0.3 + ((seed * 13) % 5) * 0.08);
    k.fakeDoor(axis, face, out, doorA, 1.3, 2.4, '#4a3828', seed % 2 === 0);
    if (opts.spawnDoor) {
      if (axis === 'x') this.spawn(doorA, face, 0, out);
      else this.spawn(face, doorA, out, 0);
    }
    if (opts.shop && w > 6) {
      const sa = doorA + (doorA - lo > w / 2 ? -3.2 : 3.2);
      // rolled-down shutter
      const p0 = face, p1 = face + out * 0.06;
      if (axis === 'x') k.box(sa - 1.5, sa + 1.5, 0.1, 2.6, Math.min(p0, p1), Math.max(p0, p1), 'corrugated', { collide: false, color: '#9a9a8a', uvScale: 1 });
      else k.box(Math.min(p0, p1), Math.max(p0, p1), 0.1, 2.6, sa - 1.5, sa + 1.5, 'corrugated', { collide: false, color: '#9a9a8a', uvScale: 1 });
      // awning
      const g = new THREE.PlaneGeometry(3.4, 1.4, 4, 2);
      g.rotateX(-Math.PI / 2 + 0.35 * out * (axis === 'x' ? 1 : 1));
      const cloth = CLOTH[seed % CLOTH.length];
      if (axis === 'x') k.geo(g, 'fabric', mat4(sa, 2.85, face + out * 0.7, out > 0 ? 0 : Math.PI), { color: cloth });
      else k.geo(g, 'fabric', mat4(face + out * 0.7, 2.85, sa, out > 0 ? -Math.PI / 2 : Math.PI / 2), { color: cloth });
    }
    if (seed % 5 === 2) {
      const gy = 1.6;
      const ga = lo + w * 0.75;
      if (axis === 'x') this.graffiti(seed % 4, ga, gy, face + out * 0.02, 2.2, out > 0 ? 0 : Math.PI);
      else this.graffiti(seed % 4, face + out * 0.02, gy, ga, 2.2, out > 0 ? Math.PI / 2 : -Math.PI / 2);
    }
  }

  // ================================================================== ground

  private ground(): void {
    const k = this.k;
    const size = 220;
    const g = new THREE.PlaneGeometry(size, size, 1, 1);
    g.rotateX(-Math.PI / 2);
    k.geo(g, 'sand', null, { cast: false });
    // Plaza cobbles + kerb
    this.plane(-14, 22, -12, 14, 0.02, 'cobble', '#f0e4cc');
    for (const [x0, x1, z0, z1] of [[-14, 22, -12.25, -12], [-14, 22, 14, 14.25], [-14.25, -14, -12, 14], [22, 22.25, -12, 14]]) {
      k.box(x0, x1, 0, 0.12, z0, z1, 'sandstone', { collide: false, color: '#cdb994' });
    }
    // Bazaar street + north alley
    this.plane(-52, 52, -40, -28, 0.02, 'cobble', '#c8b898');
    this.plane(-6, 2, -28, -12, 0.021, 'cobble', '#c8b898');
    // Street under the bridge (flagstones)
    this.plane(-30, -14, -16, -10, 0.02, 'sandstone', '#c8b490');
    // South road with lane markings
    this.plane(-52, 52, 14.25, 22, 0.02, 'asphalt');
    for (let x = -50; x < 52; x += 4) this.plane(x, x + 2, 17.95, 18.1, 0.03, 'concrete', '#e8dca0');
    // East street + gas station forecourt
    this.plane(26, 34, -40, 14.25, 0.021, 'asphalt');
    this.plane(34, 52, -14, 14.25, 0.022, 'concrete', '#d8d0c4');
    // Depot slab
    this.plane(-12, 52, 22, 52, 0.022, 'concrete', '#c8c0b4');
    // Courtyard flagstone paths
    this.plane(-46, -38, -28, 22, 0.02, 'sandstone', '#d8c8a8');
    this.plane(-52, -30, -4, 4, 0.021, 'sandstone', '#d8c8a8');
  }

  // ================================================================== perimeter

  private perimeter(): void {
    const widths = [9, 11, 8, 12, 10, 9, 13, 8, 11, 10, 12, 9];
    const heights = [9.5, 12, 8.5, 11, 13.5, 9, 10.5, 12.5, 8.8, 11.5, 10, 12];
    const run = (axis: 'x' | 'z', face: number, out: 1 | -1, seedBase: number, shop: boolean, spawnEvery: number) => {
      let a = -62;
      let i = 0;
      while (a < 62) {
        const w = widths[(i + seedBase) % widths.length];
        const h = heights[(i * 5 + seedBase) % heights.length];
        const a1 = Math.min(62, a + w);
        const visible = a1 > -HALF + 1 && a < HALF - 1;
        this.facadeBlock(axis, face, out, a, a1, 10, h, i + seedBase, { shop, spawnDoor: visible && (i + seedBase) % spawnEvery === 0 && a > -HALF + 2 && a1 < HALF - 2 });
        a = a1;
        i++;
      }
    };
    run('x', -40, 1, 0, true, 2); // north: bazaar shopfronts
    run('z', -HALF, 1, 3, false, 2); // west
    run('z', HALF, -1, 7, false, 2); // east
    run('x', HALF, -1, 5, false, 2); // south
  }

  // ================================================================== bazaar

  private bazaar(): void {
    const p = this.p;
    // stalls along the north side and in front of the hotel
    const stalls: [number, number, number][] = [
      [-46, -37.4, Math.PI], [-37, -37.4, Math.PI], [-20, -37.4, Math.PI], [-11, -37.4, Math.PI],
      [8, -37.4, Math.PI], [17, -37.4, Math.PI], [36, -37.4, Math.PI], [45, -37.4, Math.PI],
      [12, -30.4, 0], [21, -30.4, 0], [40, -30.4, 0],
    ];
    stalls.forEach(([x, z, ry], i) => p.stall(x, z, ry, CLOTH[i % CLOTH.length], i + 1));
    // cloth lines + lanterns across the street
    for (let x = -44; x <= 44; x += 11) {
      p.clothLine(x, -40, x + 3, -28, 5.2, [CLOTH[(x + 50) % 6], '#e8e0c8', CLOTH[(x + 53) % 6]]);
      p.lantern(x + 5, 4.4, -34);
    }
    // carts, crates and sacks
    p.crate(-29, -31, 1.1, 0.2);
    p.crate(-28, -32.2, 0.9, 0.5);
    p.crate(27, -31.5, 1.2, -0.3);
    p.crate(28.2, -31.2, 0.8, 0.1, 0);
    p.crate(-3, -37, 1.0, 0.4);
    p.barrel(-1.5, -37.5, '#6a5a3a');
    p.barrel(-0.8, -36.6, '#5a6a3a');
    this.cart(-6, -32, 0.6);
    this.cart(30, -36, -0.4);
    p.car(2, -33.8, 0.12, '#c8b890', { flat: true });
    p.trashBags(48, -30, 4, 3);
    p.sandbags(-50.5, -34, 4, Math.PI / 2, 3);
    p.sandbags(50.5, -34, 4, Math.PI / 2, 3);
  }

  private cart(x: number, z: number, ry: number): void {
    const k = this.k;
    k.obox(x, 0.75, z, 2.2, 0.12, 1.2, 'wood', ry, { color: '#8a6440' });
    k.obox(x, 0.95, z, 2.2, 0.35, 1.2, 'wood', ry, { collide: false, color: '#7a5434' });
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const side of [-1, 1]) {
      const g = new THREE.TorusGeometry(0.42, 0.05, 6, 16);
      k.geo(g, 'wood', mat4(x + s * side * 0.66, 0.45, z + c * side * 0.66, ry), { color: '#4a3020' });
    }
    k.obox(x + c * 1.6, 0.55, z - s * 1.6, 1.4, 0.06, 0.06, 'wood', ry, { collide: false, color: '#5a3c22' }, 0, -0.3);
    for (let i = 0; i < 5; i++) k.geo(new THREE.IcosahedronGeometry(0.18, 0), 'fabric', mat4(x + (i - 2) * 0.35 * c, 1.25, z - (i - 2) * 0.35 * s), { color: '#c8a868' });
    k.footprint(x, z, 2.4, 1.4, ry, 0, 1.2, {});
  }

  // ================================================================== market hall

  private marketHall(): void {
    const k = this.k;
    const p = this.p;
    const X0 = -30, X1 = -6, Z0 = -28, Z1 = -16, H = 5.0, T = 0.5;
    k.archWall('x', Z1 - T / 2, X0, X1, 0, H, T, [[-28.5, -25.5, 2.6], [-22.5, -19.5, 2.6], [-16.5, -13.5, 2.6], [-10.5, -7.5, 2.6]], 'sandstone', { color: '#f0dfbc' });
    k.archWall('x', Z0 + T / 2, X0, X1, 0, H, T, [[-28, -25, 2.6], [-22, -19, 2.6], [-16, -13, 2.6], [-10.5, -7.5, 2.6]], 'sandstone', { color: '#f0dfbc' });
    k.wall('z', X0 + T / 2, Z0 + T, Z1 - T, 0, H, T, 'sandstone', [{ a0: -23, a1: -21, y0: 0, y1: 2.6, kind: 'door', leaf: '#5a3a24' }], { color: '#f0dfbc', out: -1 });
    k.wall('z', X1 - T / 2, Z0 + T, Z1 - T, 0, H, T, 'sandstone', [{ a0: -21, a1: -19, y0: 0, y1: 2.6, kind: 'door' }], { color: '#f0dfbc', out: 1 });
    // roof slab + parapet (gaps for the bridge and west stair)
    k.slab(X0, X1, Z0, Z1, H, H + 0.4, 'concrete', [], { color: '#d8cdb8' });
    k.cornice('x', Z1, 1, X0, X1, H - 0.1, 0.3, 0.3);
    k.cornice('x', Z0, -1, X0, X1, H - 0.1, 0.3, 0.3);
    const PY = H + 0.4, PH = 0.9, PT = 0.3;
    k.box(X0, -24, PY, PY + PH, Z1 - PT, Z1, 'sandstone', { color: '#ead9b4' });
    k.box(-21, X1, PY, PY + PH, Z1 - PT, Z1, 'sandstone', { color: '#ead9b4' });
    k.box(X0, X1, PY, PY + PH, Z0, Z0 + PT, 'sandstone', { color: '#ead9b4' });
    k.box(X1 - PT, X1, PY, PY + PH, Z0 + PT, Z1 - PT, 'sandstone', { color: '#ead9b4' });
    k.box(X0, X0 + PT, PY, PY + PH, -24.5, Z1 - PT, 'sandstone', { color: '#ead9b4' });
    // west exterior stone stair to the roof
    k.stairs(-39.5, X0, -27.6, -24.6, 0, 0, PY, true, 'sandstone', { color: '#e0cca4', rail: true });
    k.box(-39.5, X0, 0, PY, -27.9, -27.6, 'sandstone', { collide: true, color: '#d8c49c' });
    // interior: pillars, stalls, lanterns
    for (const x of [-24, -18, -12]) {
      k.box(x - 0.3, x + 0.3, 0, H, -22.3, -21.7, 'sandstone', { color: '#e8d6b0' });
      k.box(x - 0.45, x + 0.45, H - 0.4, H, -22.45, -21.55, 'sandstone', { collide: false, color: '#d8c49c' });
    }
    p.stall(-26.5, -24.5, 0, CLOTH[2], 31);
    p.stall(-15, -24.5, 0, CLOTH[4], 32);
    p.table(-20.5, -19, 0.1);
    p.crate(-9, -26.3, 1.2, 0.1);
    p.crate(-8.8, -25, 0.9, -0.2);
    p.barrel(-28.6, -18, '#7a5a3a');
    for (const x of [-27, -21, -15, -9]) p.lantern(x, 4.2, -22);
    // roof: shade canopy, tanks, AC (cover from gunners)
    this.pergola(-16, -12, -26.5, -21.5, PY, CLOTH[0]);
    p.waterTank(-27.5, PY + 0.5, -18.5);
    p.acUnit(-9, PY + 0.3, -26.8, 0);
    p.acUnit(-10.2, PY + 0.3, -26.8, 0);
    k.box(-22, -20, PY, PY + 1.1, -19.2, -18.2, 'concrete', { color: '#c8c0b0' }); // roof hatch housing
    p.sandbags(-27, -20.5, 3, Math.PI / 2, 3);
    this.sign(2, -18, 4.2, Z0 - 0.06, 5.5, 1.35, Math.PI);
  }

  private pergola(x0: number, x1: number, z0: number, z1: number, y: number, cloth: string): void {
    const k = this.k;
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) k.cyl(x, z, 0.07, y, y + 2.5, 'wood', { color: '#5a3c22', seg: 6 });
    k.box(x0, x1, y + 2.45, y + 2.6, z0 - 0.05, z0 + 0.05, 'wood', { collide: false, color: '#5a3c22' });
    k.box(x0, x1, y + 2.45, y + 2.6, z1 - 0.05, z1 + 0.05, 'wood', { collide: false, color: '#5a3c22' });
    const g = new THREE.PlaneGeometry(x1 - x0 + 0.4, z1 - z0 + 0.4, 6, 6);
    const pa = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const u = pa.getX(i) / ((x1 - x0) / 2), v = pa.getY(i) / ((z1 - z0) / 2);
      pa.setZ(i, -(1 - Math.min(1, u * u)) * (1 - Math.min(1, v * v)) * 0.3);
    }
    g.computeVertexNormals();
    g.rotateX(-Math.PI / 2);
    k.geo(g, 'fabric', mat4((x0 + x1) / 2, y + 2.62, (z0 + z1) / 2), { color: cloth });
  }

  // ================================================================== north alley

  private northAlley(): void {
    const p = this.p;
    p.dumpster(-4.6, -24.5, Math.PI / 2);
    p.trashBags(-4.8, -22.2, 4, 7);
    p.barrel(0.9, -26.8, '#3a5a7a');
    p.barrel(1.0, -25.9, '#3a5a7a', true, 0.3);
    p.crate(0.8, -19.4, 1.1, 0.25);
    p.acUnit(-5.6, 3.1, -19, Math.PI / 2);
    p.acUnit(1.65, 2.6, -24, -Math.PI / 2);
    p.clothLine(-6, -21, 2, -22, 4.6, ['#e8e0c8', '#a8322a', '#2a5a8a']);
    p.cable(-6, 4.6, -15, 2, 6.5, -15.5);
    this.graffiti(0, -5.7, 1.7, -14.8, 2.2, Math.PI / 2);
  }

  // ================================================================== hotel

  private hotel(): void {
    const k = this.k;
    const p = this.p;
    const X0 = 2, X1 = 26, Z0 = -28, Z1 = -14, T = 0.3;
    const F1 = 3.3, F2 = 6.9;
    const wall = '#f3eee2';
    const sh = '#2f6f8f';
    const win = (a0: number, y0: number, w = 1.4, h = 1.4) => ({ a0, a1: a0 + w, y0, y1: y0 + h, kind: 'window' as const, shutters: sh });
    // --- south facade (plaza)
    k.wall('x', Z1 - T / 2, X0, X1, 0, F1 + 0.3, T, 'plaster', [
      win(3.5, 1.0), { a0: 8, a1: 10, y0: 0, y1: 2.6, kind: 'door', leaf: '#2f4f6f' }, win(12, 1.0), win(16, 1.0), win(20.5, 1.0), win(23.5, 1.0),
    ], { color: wall, out: 1 });
    k.wall('x', Z1 - T / 2, X0, X1, F1 + 0.3, F2 + 0.3, T, 'plaster', [
      { a0: 5, a1: 6.4, y0: 3.6, y1: 6.0, kind: 'door' }, win(8, 4.6), { a0: 11, a1: 12.4, y0: 3.6, y1: 6.0, kind: 'door' },
      win(14, 4.6), { a0: 17, a1: 18.4, y0: 3.6, y1: 6.0, kind: 'door' }, win(20, 4.6), win(23.5, 4.6),
    ], { color: wall, out: 1 });
    // --- north facade (bazaar)
    k.wall('x', Z0 + T / 2, X0, X1, 0, F1 + 0.3, T, 'plaster', [
      win(14, 1.0), { a0: 18, a1: 20, y0: 0, y1: 2.6, kind: 'door', leaf: '#2f4f6f' }, win(22, 1.0),
    ], { color: wall, out: -1 });
    k.wall('x', Z0 + T / 2, X0, X1, F1 + 0.3, F2 + 0.3, T, 'plaster', [win(5, 4.6), win(9, 4.6), win(16, 4.6), win(22, 4.6)], { color: wall, out: -1 });
    // --- west facade (alley)
    k.wall('z', X0 + T / 2, Z0 + T, Z1 - T, 0, F1 + 0.3, T, 'plaster', [
      { a0: -21.5, a1: -19.5, y0: 0, y1: 2.6, kind: 'door', leaf: '#2f4f6f' }, win(-17, 1.0),
    ], { color: wall, out: -1 });
    k.wall('z', X0 + T / 2, Z0 + T, Z1 - T, F1 + 0.3, F2 + 0.3, T, 'plaster', [win(-25, 4.6), win(-19, 4.6)], { color: wall, out: -1 });
    // --- east facade (stair side)
    k.wall('z', X1 - T / 2, Z0 + T, Z1 - T, 0, F1 + 0.3, T, 'plaster', [], { color: wall, out: 1 });
    k.wall('z', X1 - T / 2, Z0 + T, Z1 - T, F1 + 0.3, F2 + 0.3, T, 'plaster', [win(-26, 4.6), win(-21, 4.6), win(-16.5, 4.6)], { color: wall, out: 1 });
    // plinth + cornices
    for (const [axis, face, out] of [['x', Z1, 1], ['x', Z0, -1], ['z', X0, -1], ['z', X1, 1]] as ['x' | 'z', number, 1 | -1][]) {
      const lo = axis === 'x' ? X0 : Z0, hi = axis === 'x' ? X1 : Z1;
      k.cornice(axis, face, out, lo, hi, 0, 0.6, 0.06, 'sandstone', '#c8b48c');
      k.cornice(axis, face, out, lo, hi, F1 + 0.1, 0.25, 0.18, 'sandstone', '#ddd0b0');
      k.cornice(axis, face, out, lo, hi, F2 + 0.1, 0.3, 0.3, 'sandstone', '#ddd0b0');
    }
    // --- floors
    const hole: [number, number, number, number] = [4, 12, Z0 + T, -25.4];
    k.slab(X0 + T, X1 - T, Z0 + T, Z1 - T, F1, F1 + 0.3, 'tile', [hole], { color: '#e8dcc8' });
    this.plane(X0 + T, X1 - T, Z0 + T, Z1 - T, 0.03, 'tile', '#d8c8b0');
    k.slab(X0, X1, Z0, Z1, F2, F2 + 0.3, 'concrete', [], { color: '#d8d0c0' });
    // interior stair (F1 → F2)
    k.stairs(4, 12, Z0 + T, -25.5, 0, 0, F1 + 0.3, true, 'tile', { color: '#c8b8a0', rail: true, railColor: '#3a2a1a' });
    k.railing(4, -25.4, 11.9, -25.4, F1 + 0.3, '#3a2a1a');
    k.railing(4, -27.7, 4, -25.4, F1 + 0.3, '#3a2a1a');
    // --- F1 interior: lobby
    k.box(14, 18.5, 0, 1.1, -22.2, -21.4, 'wood', { color: '#6a4228' });
    k.box(13.9, 18.6, 1.1, 1.18, -22.3, -21.3, 'wood', { collide: false, color: '#3a2414' });
    p.shelf(16, -27.3, 0);
    p.shelf(22, -27.3, 0);
    for (const [x, z] of [[8, -20], [20, -18]]) k.box(x - 0.25, x + 0.25, 0, F1, z - 0.25, z + 0.25, 'plaster', { color: '#e8e0d0' });
    p.sofa(5, -17, Math.PI / 2, '#7a3a2a');
    p.sofa(12.5, -15.4, 0, '#7a3a2a');
    p.table(9, -16.5, 0);
    p.crate(23.5, -16, 1.0, 0.3);
    p.barrel(24.6, -23, '#4a4a4a');
    // --- F2 interior: rooms
    const R = F1 + 0.3;
    k.wall('z', 14, Z0 + T, Z1 - T, R, F2, 0.15, 'plaster', [{ a0: -21, a1: -19.6, y0: R, y1: R + 2.3, kind: 'door' }], { color: '#e8ddc8', out: 1 });
    k.wall('x', -21, 14.08, X1 - T, R, F2, 0.15, 'plaster', [{ a0: 19, a1: 20.4, y0: R, y1: R + 2.3, kind: 'door' }], { color: '#e8ddc8', out: 1 });
    k.wall('x', -21, X0 + T, 13.92, R, F2, 0.15, 'plaster', [{ a0: 7, a1: 8.4, y0: R, y1: R + 2.3, kind: 'door' }], { color: '#e8ddc8', out: 1 });
    p.bed(18, -26.5, Math.PI / 2, R);
    p.bed(22.5, -26.5, Math.PI / 2, R);
    p.bed(18, -16.5, -Math.PI / 2, R);
    p.sofa(23, -16, Math.PI, '#3a5a6a', R);
    p.table(9, -17.5, 0.2, R);
    p.shelf(3, -18, Math.PI / 2, R);
    p.crate(12.6, -23.5, 0.9, 0.4, R);
    // --- balcony over the plaza
    k.box(4, 22, F1, F1 + 0.3, Z1, Z1 + 2, 'concrete', { color: '#e0d8c8' });
    k.railing(4, Z1 + 1.95, 22, Z1 + 1.95, R, '#2a2a2a');
    k.railing(4.05, Z1 + 0.1, 4.05, Z1 + 1.95, R, '#2a2a2a');
    k.railing(21.95, Z1 + 0.1, 21.95, Z1 + 1.95, R, '#2a2a2a');
    for (const x of [5, 10, 15, 20]) k.box(x - 0.1, x + 0.1, F1 - 0.5, F1, Z1, Z1 + 1.6, 'concrete', { collide: false, color: '#d0c8b8' });
    p.waterTank(6, R + 0.5, Z1 + 1); // pots / tanks on balcony
    // --- roof: parapet with a gap for the east stair, roof furniture
    const PY = F2 + 0.3, PH = 0.9, PT = 0.3;
    k.box(X0, X1, PY, PY + PH, Z1 - PT, Z1, 'plaster', { color: wall });
    k.box(X0, X1, PY, PY + PH, Z0, Z0 + PT, 'plaster', { color: wall });
    k.box(X0, X0 + PT, PY, PY + PH, Z0 + PT, Z1 - PT, 'plaster', { color: wall });
    k.box(X1 - PT, X1, PY, PY + PH, -25, Z1 - PT, 'plaster', { color: wall });
    p.waterTank(5, PY + 0.5, -25);
    p.waterTank(7, PY + 0.5, -25);
    p.acUnit(12, PY + 0.3, -26.5, 0);
    p.acUnit(13.2, PY + 0.3, -26.5, 0);
    k.box(15, 18, PY, PY + 2.2, -20, -17.5, 'plaster', { color: '#e8e2d4' }); // stair housing
    k.box(14.9, 18.1, PY + 2.2, PY + 2.35, -20.1, -17.4, 'concrete', { collide: false, color: '#c8c0b0' });
    p.sandbags(8, -18, 3.4, 0, 3);
    p.crate(21, -24, 1.1, 0.2, PY);
    // satellite dish
    k.geo(new THREE.SphereGeometry(0.6, 12, 6, 0, Math.PI * 2, 0, 0.9), 'paint', mat4(23, PY + 1.2, -16.5, 0, 0.8, 0), { color: '#e0e0d8' });
    k.cyl(23, -16.5, 0.04, PY, PY + 1.0, 'metal', { collide: false, seg: 5 });
    // exterior stair tower on the east side
    k.box(X1, 28.4, 0, PY, Z0, -25, 'concrete', { color: '#d8d0c0' });
    k.stairs(X1, 28.4, -25, Z1, 1, 0, PY, false, 'concrete', { color: '#cfc6b4', rail: false });
    k.railing(28.35, -25, 28.35, Z1, 0, '#2a2a2a', 1.0);
    // signage + awning
    this.sign(0, 9, 2.95, Z1 + 0.06, 4.6, 0.55, 0);
    const aw = new THREE.PlaneGeometry(3, 1.3, 4, 2);
    aw.rotateX(-Math.PI / 2 + 0.3);
    k.geo(aw, 'fabric', mat4(9, 2.75, Z1 + 0.65), { color: '#2a5a8a' });
    this.graffiti(1, X1 + 0.02, 1.8, -17, 1.8, Math.PI / 2);
  }

  // ================================================================== terrace, tunnel, bridge

  private terrace(): void {
    const k = this.k;
    const p = this.p;
    const X0 = -30, X1 = -14, Z0 = -10, Z1 = 8, H = 3.4;
    const stone = '#e6d3ac';
    k.box(X0, X1, 0, H, Z0, -2.5, 'sandstone', { color: stone });
    k.box(X0, X1, 0, H, 2.5, Z1, 'sandstone', { color: stone });
    k.box(X0, X1, 3.0, H, -2.5, 2.5, 'sandstone', { color: '#d4c098' });
    this.plane(X0, X1, Z0, Z1, H + 0.01, 'tile', '#e8d8bc');
    // tunnel: dark-ish interior trim, lamps, mouth arches
    this.plane(X0, X1, -2.5, 2.5, 0.025, 'concrete', '#9a9284');
    for (const x of [-27, -22, -17]) {
      k.box(x - 0.3, x + 0.3, 2.92, 3.0, -0.15, 0.15, 'lamp', { collide: false, color: '#fff0d0' });
      k.box(x - 0.2, x + 0.2, 0, 3.0, -2.5, -2.3, 'sandstone', { collide: false, color: '#c8b488' });
      k.box(x - 0.2, x + 0.2, 0, 3.0, 2.3, 2.5, 'sandstone', { collide: false, color: '#c8b488' });
    }
    k.archWall('z', X1 + 0.15, -2.5, 2.5, 0, H, 0.3, [[-2.4, 2.4, 0.6]], 'sandstone', { color: '#ead6ae' });
    k.archWall('z', X0 - 0.15, -2.5, 2.5, 0, H, 0.3, [[-2.4, 2.4, 0.6]], 'sandstone', { color: '#ead6ae' });
    // facades of the terrace mass: arched blind windows + doors
    for (const z of [Z0, Z1]) {
      const out = z === Z0 ? -1 : 1;
      for (const x of [-27, -22, -17]) k.fakeWindow('x', z, out, x, 0.9, 1.0, 1.6, SHUTTER[1]);
    }
    k.fakeDoor('x', Z1, 1, -19.5, 1.4, 2.4, '#4a3828', true);
    this.spawn(-19.5, Z1, 0, 1);
    k.cornice('x', Z0, -1, X0, X1, H - 0.25, 0.25, 0.2);
    k.cornice('x', Z1, 1, X0, X1, H - 0.25, 0.25, 0.2);
    k.cornice('z', X1, 1, Z0, -2.5, H - 0.25, 0.25, 0.2);
    k.cornice('z', X1, 1, 2.5, Z1, H - 0.25, 0.25, 0.2);
    // parapet (gaps: bridge north, plaza stair east, courtyard stair west)
    const PH = 0.85, PT = 0.3;
    k.box(X0, -24, H, H + PH, Z0, Z0 + PT, 'sandstone', { color: stone });
    k.box(-21, X1, H, H + PH, Z0, Z0 + PT, 'sandstone', { color: stone });
    k.box(X0, X1, H, H + PH, Z1 - PT, Z1, 'sandstone', { color: stone });
    k.box(X1 - PT, X1, H, H + PH, Z0 + PT, 4.5, 'sandstone', { color: stone });
    k.box(X0, X0 + PT, H, H + PH, -6, Z1 - PT, 'sandstone', { color: stone });
    // stairs
    k.stairs(X1, -6.5, 4.5, 7.5, 0, 0, H, false, 'sandstone', { color: '#dcc8a0', rail: true });
    k.stairs(-37, X0, -9, -6, 0, 0, H, true, 'sandstone', { color: '#dcc8a0', rail: true });
    // bridge to the market hall roof (street passes underneath)
    k.stairs(-24, -21, -16, Z0, 1, H, 5.4, false, 'wood', { base: 3.0, deck: true, color: '#8a6a48' });
    this.bridgeRails(-24, -21, -16, Z0, 5.4, H);
    for (const x of [-24, -21]) k.cyl(x, -13, 0.16, 0, 4.2, 'metal', { color: '#4a4a46', seg: 8 });
    k.box(-24.2, -20.8, 3.95, 4.2, -13.15, -12.85, 'metal', { collide: false, color: '#4a4a46' });
    // terrace furniture: pergola cover, sandbag nest facing the plaza, planters
    this.pergola(-28.5, -24.5, -8.5, -4.5, H, CLOTH[3]);
    p.sandbags(-16.2, -4, 4, Math.PI / 2, 3);
    p.planter(-27.5, 5.5, 1.4, 1.4);
    p.bench(-21, 6.6, 0);
    p.crate(-17, 6.2, 1.0, 0.3, H);
    p.barrel(-29, -1, '#5a5a3a');
  }

  private bridgeRails(x0: number, x1: number, zHigh: number, zLow: number, yHigh: number, yLow: number): void {
    const k = this.k;
    for (const x of [x0 + 0.05, x1 - 0.05]) {
      const len = Math.hypot(zLow - zHigh, yHigh - yLow);
      const ang = Math.atan2(yHigh - yLow, zLow - zHigh);
      k.geo(new THREE.BoxGeometry(0.06, 0.06, len), 'metal', mat4(x, (yHigh + yLow) / 2 + 1.0, (zHigh + zLow) / 2, 0, ang, 0), { color: '#2a2a2a' });
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        k.box(x - 0.025, x + 0.025, yHigh + (yLow - yHigh) * t, yHigh + (yLow - yHigh) * t + 1.0, zHigh + (zLow - zHigh) * t - 0.025, zHigh + (zLow - zHigh) * t + 0.025, 'metal', { collide: false, color: '#2a2a2a' });
      }
      // movement blocker along the deck edge (sloped → stack a few boxes)
      for (let i = 0; i < 6; i++) {
        const za = zHigh + ((zLow - zHigh) * i) / 6, zb = zHigh + ((zLow - zHigh) * (i + 1)) / 6;
        const ya = yHigh + ((yLow - yHigh) * (i + 1)) / 6;
        k.w.addBox(x - 0.06, x + 0.06, ya, ya + 1.6, za, zb, true, false);
      }
    }
  }

  // ================================================================== plaza

  private plaza(): void {
    const k = this.k;
    const p = this.p;
    p.fountain(4, 1);
    p.clockTower(20.5, 5.5, 5);
    p.planter(-10, -8, 2.2, 2.2, true);
    p.planter(-10, 11, 2.2, 2.2, true);
    p.planter(16, -9, 2.2, 2.2, true);
    p.planter(13, 11.5, 3, 1.4);
    for (const [x, z, ry] of [[0, -4.5, 0], [8.5, -4.2, 0.3], [-1, 6.8, Math.PI], [9, 6.5, Math.PI + 0.2]]) p.bench(x, z, ry);
    for (const [x, z, ry] of [[-12.5, -10.5, 0.8], [20.5, -10.8, 2.3], [-12.5, 12.5, -0.7], [18.5, 2, Math.PI]]) p.streetLamp(x, z, ry);
    // military checkpoint remains: sandbags + jersey barriers
    p.sandbags(-4.5, 1, 3.6, Math.PI / 2, 3);
    p.sandbags(-3.2, -1.2, 2.4, 0.2, 3);
    p.jersey(12.5, -1.5, 0.15);
    p.jersey(15, 4.5, -0.4);
    p.car(9.2, 9.6, 2.6, '#7a2a20', { burnt: true });
    p.barrel(-6.5, -9.5, '#8a3a2a');
    p.barrel(-5.8, -10.2, '#8a3a2a', true, 0.8);
    p.crate(18.5, -4.5, 1.1, 0.4);
    p.crate(18.6, -4.4, 0.8, 0.9, 1.1);
    p.rubble(6, -9, 1.2, 4);
    // overhead cables to the hotel
    p.cable(-13, 6, -11.8, 4, 7.5, -14);
    p.cable(22, 6.5, 13, 26, 7, 4);
    this.graffiti(3, 20.48, 1.8, 3.2, 2.0, -Math.PI / 2);
    // low wall along the south edge with gaps
    for (const [x0, x1] of [[-13.5, -6], [-2, 7], [11, 21.5]]) k.box(x0, x1, 0, 0.8, 13.4, 13.9, 'sandstone', { color: '#d8c49e' });
  }

  // ================================================================== east street & gas station

  private eastStreet(): void {
    const k = this.k;
    const p = this.p;
    // garage block (north east)
    const X0 = 38, X1 = 52, Z0 = -28, Z1 = -16, H = 6;
    k.box(X0, X1, 0, H, Z0, Z1, 'concrete', { color: '#d8d0c0' });
    for (const z of [-26, -22, -18.5]) {
      k.box(X0 - 0.06, X0, 0.1, 3.4, z - 1.4, z + 1.4, 'corrugated', { collide: false, color: '#8a9a9a', uvScale: 1 });
      k.box(X0 - 0.12, X0, 3.4, 3.6, z - 1.5, z + 1.5, 'metal', { collide: false, color: '#3a3a3a' });
    }
    k.fakeWindow('x', Z1, 1, 42, 3.8, 2.2, 1.2);
    k.fakeWindow('x', Z1, 1, 48, 3.8, 2.2, 1.2);
    k.fakeDoor('x', Z1, 1, 45, 1.3, 2.4);
    this.spawn(45, Z1, 0, 1);
    k.cornice('z', X0, -1, Z0, Z1, H - 0.4, 0.3, 0.2, 'concrete', '#c8c0b0');
    k.cornice('x', Z1, 1, X0, X1, H - 0.4, 0.3, 0.2, 'concrete', '#c8c0b0');
    this.sign(3, X0 - 0.06, 4.5, -22, 6, 1.0, -Math.PI / 2);
    // street furniture
    p.jersey(30, -34, 0.1);
    p.jersey(29.5, -24, -0.2);
    p.jersey(31.5, -8, Math.PI / 2 - 0.1);
    p.car(30.5, -18.5, Math.PI / 2 + 0.15, '#2a4a7a');
    p.car(33.2, 9, -Math.PI / 2 + 0.3, '#d8d8d0', { flat: true, doorOpen: true });
    const poles = [p.powerPole(35, -38), p.powerPole(35, -20), p.powerPole(35, -2), p.powerPole(35, 13)];
    for (let i = 0; i < poles.length - 1; i++) {
      const [ax, ay, az] = poles[i], [bx, by, bz] = poles[i + 1];
      for (const o of [-0.8, 0, 0.8]) p.cable(ax + o, ay, az, bx + o, by, bz);
    }
    p.trashBags(37, -14, 3, 9);
  }

  private gasStation(): void {
    const k = this.k;
    const p = this.p;
    // canopy
    for (const [x, z] of [[35.5, -5], [35.5, 5], [44.5, -5], [44.5, 5]]) k.box(x - 0.25, x + 0.25, 0, 4.8, z - 0.25, z + 0.25, 'paint', { color: '#e8e4dc' });
    k.box(33, 47, 4.8, 5.5, -7, 7, 'paint', { color: '#f0ece4' });
    k.box(32.9, 47.1, 4.95, 5.4, -7.1, 7.1, 'paint', { collide: false, color: '#b8231a' });
    for (const x of [37, 40, 43]) k.box(x - 0.6, x + 0.6, 4.75, 4.8, -4, 4, 'lamp', { collide: false, color: '#fff8e8' });
    // pump islands
    for (const z of [-3, 3]) {
      k.box(37.5, 42.5, 0, 0.2, z - 0.6, z + 0.6, 'concrete', { color: '#c8c0b0' });
      p.fuelPump(39, z, Math.PI / 2);
      p.fuelPump(41, z, Math.PI / 2);
      k.cyl(37.3, z, 0.12, 0, 0.9, 'paint', { color: '#e0b020', seg: 8 });
      k.cyl(42.7, z, 0.12, 0, 0.9, 'paint', { color: '#e0b020', seg: 8 });
    }
    p.car(40, 0, 0.05, '#b8a020');
    // kiosk shop (enterable)
    const X0 = 44, X1 = 52, Z0 = 6, Z1 = 12.5, H = 3.2;
    k.wall('x', Z0 + 0.15, X0, X1, 0, H, 0.3, 'plaster', [
      { a0: 45, a1: 47, y0: 0, y1: 2.5, kind: 'door' }, { a0: 47.6, a1: 51, y0: 0.9, y1: 2.6, kind: 'window' },
    ], { color: '#e8e4dc', out: -1 });
    k.wall('z', X0 + 0.15, Z0 + 0.3, Z1 - 0.3, 0, H, 0.3, 'plaster', [{ a0: 7.5, a1: 11, y0: 0.9, y1: 2.6, kind: 'window' }], { color: '#e8e4dc', out: -1 });
    k.wall('x', Z1 - 0.15, X0, X1, 0, H, 0.3, 'plaster', [{ a0: 46, a1: 47.4, y0: 1.2, y1: 2.4, kind: 'window' }], { color: '#e8e4dc', out: 1 });
    k.box(X0, X1, H, H + 0.3, Z0, Z1, 'concrete', { color: '#d8d0c0' });
    k.box(X0 - 0.1, X1 + 0.1, H - 0.1, H + 0.45, Z0 - 0.1, Z0 + 0.05, 'paint', { collide: false, color: '#b8231a' });
    this.plane(X0, X1, Z0, Z1, 0.03, 'tile', '#e8e0d0');
    p.shelf(48, 11.9, Math.PI);
    p.shelf(50.5, 9.5, -Math.PI / 2);
    k.box(45, 47.5, 0, 1.0, 9.5, 10.3, 'wood', { color: '#7a5a3a' });
    // tall price sign
    k.cyl(48.5, -10, 0.15, 0, 7, 'metal', { color: '#3a3a3a', seg: 8 });
    this.sign(1, 48.5, 7.3, -9.92, 4.4, 1.1, 0);
    this.sign(1, 48.5, 7.3, -10.08, 4.4, 1.1, Math.PI);
    // tires, oil drums, air pump
    p.tires(51, 2, 4);
    p.tires(50.2, 3.2, 3);
    p.barrel(51, -3, '#2a4a8a');
    p.barrel(50.3, -3.6, '#2a4a8a');
    p.barrel(51.2, -4.2, '#b8231a');
    p.dumpster(50.8, -8, Math.PI / 2, '#2a4a6a');
  }

  // ================================================================== courtyard

  private courtyard(): void {
    const k = this.k;
    const p = this.p;
    for (const [x, z, h] of [[-48, -20, 6], [-35, -18, 7], [-49, 10, 6.5], [-34, 12, 5.8], [-48, -2, 7.2]]) p.palm(x, z, 0, h, x * 0.37 + z);
    // well
    k.cyl(-41, -11, 1.1, 0, 0.8, 'sandstone', { color: '#d8c49c', seg: 12 });
    k.geo(new THREE.CircleGeometry(0.85, 12).rotateX(-Math.PI / 2), 'dark', mat4(-41, 0.81, -11), { color: '#050505' });
    for (const x of [-42, -40]) k.box(x - 0.08, x + 0.08, 0.8, 2.6, -11.08, -10.92, 'wood', { collide: false, color: '#5a3c22' });
    k.box(-42.2, -39.8, 2.5, 2.62, -11.1, -10.9, 'wood', { collide: false, color: '#5a3c22' });
    const roof = new THREE.ConeGeometry(1.6, 0.8, 4);
    k.geo(roof, 'rooftile', mat4(-41, 3.0, -11, Math.PI / 4), { color: '#c87a50' });
    // ruined low walls (cover lanes)
    const ruin = (x0: number, x1: number, z0: number, z1: number, h: number, seed: number) => {
      const len = Math.max(x1 - x0, z1 - z0);
      const n = Math.max(2, Math.round(len / 1.2));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const hh = h * (0.55 + 0.45 * Math.abs(Math.sin(i * 2.3 + seed)));
        if (x1 - x0 > z1 - z0) k.box(x0 + (x1 - x0) * t0, x0 + (x1 - x0) * t1, 0, hh, z0, z1, 'sandstone', { color: '#d4c098' });
        else k.box(x0, x1, 0, hh, z0 + (z1 - z0) * t0, z0 + (z1 - z0) * t1, 'sandstone', { color: '#d4c098' });
      }
      p.rubble((x0 + x1) / 2 + 0.8, (z0 + z1) / 2 + 0.8, 1.0, seed, 'sandstone');
    };
    ruin(-37, -32, 2.5, 3.1, 1.6, 1);
    ruin(-51, -45, -14.6, -14, 1.5, 2);
    ruin(-36.6, -36, -20, -14, 1.7, 3);
    ruin(-50, -44, 16, 16.6, 1.4, 4);
    // old gate: free-standing arch ruin (landmark)
    k.archWall('x', 6.3, -45.5, -38.5, 0, 6.2, 0.9, [[-43.5, -40.5, 3.3]], 'sandstone', { color: '#e0c89c' });
    k.box(-46, -38, 6.2, 6.6, 5.8, 6.8, 'sandstone', { color: '#cdb68a' });
    this.cart(-36, -5, 1.2);
    p.stall(-46, -25, Math.PI / 2, CLOTH[5], 41);
    p.crate(-33, -26, 1.2, 0.2);
    p.crate(-32.6, -24.8, 0.9, 0.6);
    p.barrel(-50.5, 4, '#5a4a2a');
    p.barrel(-50.4, 5, '#5a4a2a', true, 1.2);
    p.car(-44, 12.5, 1.9, '#5a6a5a', { burnt: true });
    p.clothLine(-52, -9, -44, -16, 4.2, ['#e8e0c8', '#2a5a8a', '#a8322a']);
    p.rubble(-31.5, 10, 1.4, 9, 'sandstone');
  }

  // ================================================================== south road

  private southRoad(): void {
    const p = this.p;
    p.truck(-4, 18.5, 0.08, '#4a5a3a');
    p.car(-26, 16.5, -0.1, '#8a8a80', { flat: true });
    p.car(14, 19.8, Math.PI - 0.25, '#2a5a7a');
    p.car(34, 16.3, 0.45, '#9a2a1a', { burnt: true });
    p.car(-44, 19.6, Math.PI + 0.1, '#c8c0a0');
    p.sandbags(23.5, 21.3, 4, 0, 3);
    p.jersey(6, 21.4, 0);
    p.jersey(-14, 15, 0.1);
    for (const x of [-38, -18, 2, 22, 42]) p.streetLamp(x, 22.6, Math.PI / 2);
  }

  // ================================================================== ruined house

  private ruinedHouse(): void {
    const k = this.k;
    const p = this.p;
    const X0 = -42, X1 = -24, Z0 = 26, Z1 = 40, T = 0.35, F = 3.1;
    const brick: MatKey = 'brick';
    const win = (a0: number, y0: number, w = 1.3, h = 1.4) => ({ a0, a1: a0 + w, y0, y1: y0 + h, kind: 'window' as const, shutters: '#4a5a4a' });
    // north wall (road side): east part collapsed
    k.wall('x', Z0 + T / 2, X0, -30, 0, F + 0.3, T, 'plaster', [win(-40, 1.0), { a0: -35, a1: -33, y0: 0, y1: 2.5, kind: 'door' }], { color: '#d8c8b0', out: -1 });
    k.wall('x', Z0 + T / 2, X0, -32, F + 0.3, 5.6, T, brick, [win(-39.5, 4.2)], { out: -1 });
    k.box(-32, -30.6, F + 0.3, 4.4, Z0, Z0 + T, brick);
    // south wall
    k.wall('x', Z1 - T / 2, X0, X1, 0, F + 0.3, T, 'plaster', [win(-39, 1.0), win(-33, 1.0), win(-27.5, 1.0)], { color: '#d8c8b0', out: 1 });
    k.wall('x', Z1 - T / 2, X0, X1, F + 0.3, 6.2, T, brick, [win(-38.5, 4.2), win(-29, 4.2)], { out: 1 });
    // west wall
    k.wall('z', X0 + T / 2, Z0 + T, Z1 - T, 0, F + 0.3, T, 'plaster', [{ a0: 33, a1: 34.3, y0: 1.0, y1: 2.4, kind: 'window', shutters: '#4a5a4a' }], { color: '#d8c8b0', out: -1 });
    k.wall('z', X0 + T / 2, Z0 + T, Z1 - T, F + 0.3, 6.0, T, brick, [{ a0: 29, a1: 30.3, y0: 4.2, y1: 5.6, kind: 'window' }], { out: -1 });
    // east wall: southern part only (corner collapsed)
    k.wall('z', X1 - T / 2, 32, Z1 - T, 0, F + 0.3, T, 'plaster', [{ a0: 35, a1: 37, y0: 0, y1: 2.5, kind: 'door' }], { color: '#d8c8b0', out: 1 });
    k.wall('z', X1 - T / 2, 34, Z1 - T, F + 0.3, 5.0, T, brick, [], { out: 1 });
    // first floor slab with collapsed corner + stair hole
    k.slab(X0 + T, X1 - T, Z0 + T, Z1 - T, F, F + 0.3, 'wood', [[-30, X1, Z0, 32], [-41.7, -39.5, 30, 38]], { color: '#9a7a58' });
    this.plane(X0 + T, X1 - T, Z0 + T, Z1 - T, 0.03, 'tile', '#b8a890');
    // interior stair
    k.stairs(-41.6, -39.5, 30, 38, 1, 0, F + 0.3, true, 'wood', { color: '#8a6a48', rail: false });
    k.railing(-39.45, 30, -39.45, 38, F + 0.3, '#3a2a1a');
    // collapsed floor section forming a ramp from the road up into the first floor
    k.stairs(-29.6, -25.6, 23.5, 32, 1, 0, F + 0.3, true, 'concrete', { deck: true, color: '#a8a090' });
    p.rubble(-27.6, 27, 2.6, 11, 'brick');
    p.rubble(-25, 31, 1.5, 12, 'concrete');
    p.rubble(-31.5, 25, 1.4, 13, 'brick');
    // exposed roof beams
    for (const x of [-40, -36, -32]) k.box(x - 0.1, x + 0.1, 5.6, 5.8, Z0 + 0.3, Z1 - 0.3, 'wood', { collide: false, color: '#4a3020' });
    // furniture (ground + upper)
    p.table(-36, 36, 0.4);
    p.sofa(-30, 37.8, Math.PI, '#5a4a3a');
    p.shelf(-35.5, 26.6, 0);
    p.bed(-37, 37, 0, F + 0.3);
    p.crate(-33, 34, 1.0, 0.5, F + 0.3);
    p.sandbags(-34, 32.5, 3, 0.1, 2);
  }

  // ================================================================== container depot

  private depot(): void {
    const k = this.k;
    const p = this.p;
    // perimeter fence with two gates
    p.fence(-12, 24, 0, 24);
    p.fence(7, 24, 28, 24);
    p.fence(35, 24, 52, 24);
    p.fence(-12, 24, -12, 36);
    p.fence(-12, 41, -12, 52);
    for (const x of [0, 7, 28, 35]) k.cyl(x, 24, 0.14, 0, 2.6, 'paint', { color: '#d8a21c', seg: 8 });
    this.sign(3, 31.5, 2.9, 23.9, 3.8, 0.65, Math.PI);
    // warehouse (open front facing north)
    const X0 = -10, X1 = 8, Z0 = 36, Z1 = 50, H = 7;
    const shed = '#9aa4a0';
    k.wall('z', X0 + 0.1, Z0, Z1, 0, H, 0.2, 'corrugated', [], { color: shed, out: -1 });
    k.wall('z', X1 - 0.1, Z0, Z1, 0, H, 0.2, 'corrugated', [{ a0: 42, a1: 45, y0: 0, y1: 3.2, kind: 'open' }], { color: shed, out: 1 });
    k.wall('x', Z1 - 0.1, X0, X1, 0, H, 0.2, 'corrugated', [], { color: shed, out: 1 });
    k.wall('x', Z0 + 0.1, X0, X1, 0, H, 0.2, 'corrugated', [{ a0: -6, a1: 4, y0: 0, y1: 5, kind: 'open' }], { color: shed, out: -1 });
    k.box(X0 - 0.3, X1 + 0.3, H, H + 0.2, Z0 - 0.3, Z1 + 0.3, 'corrugated', { color: '#8a8e88' });
    k.box(-6.1, 4.1, 5, 5.25, Z0 - 0.15, Z0 + 0.15, 'metal', { collide: false, color: '#c8a020' });
    // racks + pallets inside
    for (const z of [40, 45]) {
      for (const x of [-7.5, 5.5]) {
        k.box(x - 1.6, x + 1.6, 0, 3.6, z - 0.6, z + 0.6, 'metal', { color: '#3a4a6a' });
        for (const y of [1.2, 2.4, 3.6]) k.box(x - 1.65, x + 1.65, y - 0.06, y, z - 0.65, z + 0.65, 'metal', { collide: false, color: '#c86a20' });
      }
    }
    p.pallet(-1, 41, 0.2, 3);
    p.pallet(1.2, 46, -0.3, 2);
    p.crate(-2, 47.5, 1.2, 0.3);
    p.crate(-0.8, 48, 1.0, 0.6);
    this.forklift(2.5, 39, 0.5);
    // containers (lanes ≥ 3 m)
    p.container(10, 30, 0, '#2a5a8a');
    p.container(17.5, 30.2, 0.03, '#a8322a');
    p.container(10, 30, 0, '#2a5a8a', 2.59, true);
    p.container(38, 29.5, Math.PI / 2, '#3a6a3a');
    p.container(44, 30, Math.PI / 2, '#c86a20');
    p.container(48, 39, 0, '#7a7a76');
    p.container(13, 46.5, Math.PI / 2, '#8a2a20');
    p.container(36, 48.5, 0.05, '#2a5a8a');
    p.container(30, 38, Math.PI / 2 + 0.06, '#d8a21c');
    // the climbable stack: container + container on top, metal stairs in two flights
    p.container(24, 42, 0, '#a8322a');
    const top = p.container(24, 42, 0, '#3a6a3a', 2.59);
    k.stairs(21, 27, 43.3, 45.1, 0, 0, 2.6, false, 'metal', { deck: true, color: '#5a5a5a', rail: true, railColor: '#c8a020' });
    k.box(19.4, 21, 0, 2.6, 43.3, 47.2, 'metal', { color: '#4a4a4a' });
    k.stairs(21, 25.5, 45.2, 47.2, 0, 2.6, top, true, 'metal', { deck: true, base: 2.3, color: '#5a5a5a', rail: true, railColor: '#c8a020' });
    k.box(25.5, 27.4, top - 0.28, top, 43.22, 47.2, 'metal', { color: '#4a4a4a' });
    for (const [x, z] of [[25.6, 47.1], [27.3, 47.1], [27.3, 43.3]]) k.cyl(x, z, 0.06, 0, top - 0.28, 'metal', { collide: false, seg: 6, color: '#3a3a3a' });
    k.railing(19.45, 47.15, 21, 47.15, 2.6, '#c8a020');
    k.railing(19.45, 43.3, 19.45, 47.15, 2.6, '#c8a020');
    k.railing(25.5, 47.15, 27.35, 47.15, top, '#c8a020');
    k.railing(27.35, 43.3, 27.35, 47.15, top, '#c8a020');
    k.railing(21, 40.85, 27, 40.85, top, '#c8a020');
    p.sandbags(22.5, 41.3, 2.4, 0, 2);
    // water tower landmark
    p.waterTower(44, 44);
    // truck + clutter
    p.truck(20, 35.5, Math.PI + 0.05, '#c8c0b0');
    p.pallet(30, 27, 0.4, 4);
    p.pallet(31.6, 27.4, 0.1, 2);
    p.barrel(46, 26, '#2a4a8a');
    p.barrel(46.7, 26.6, '#2a4a8a');
    p.barrel(45.6, 27, '#8a3a2a', true, 0.4);
    p.crate(-6, 27, 1.3, 0.2);
    p.crate(-4.6, 27.2, 1.0, -0.2);
    p.crate(-5.4, 26.8, 0.9, 0.5, 1.3);
    for (const [x, z] of [[2, 32], [26, 26.5], [50.5, 50.5], [-10.5, 30]]) p.streetLamp(x, z, Math.PI / 4);
  }

  private forklift(x: number, z: number, ry: number): void {
    const k = this.k;
    const c = Math.cos(ry), s = Math.sin(ry);
    k.rbox(x, 0.7, z, 2.0, 1.0, 1.1, 0.08, 'paint', ry, { color: '#d8a21c' });
    k.obox(x - c * 0.3, 1.7, z + s * 0.3, 1.0, 0.06, 1.0, 'metal', ry, { collide: false, color: '#2a2a2a' });
    for (const o of [-0.45, 0.45]) {
      k.obox(x - c * 0.75 + s * o, 1.2, z + s * 0.75 + c * o, 0.06, 1.0, 0.06, 'metal', ry, { collide: false, color: '#2a2a2a' });
      k.obox(x + c * 0.2 + s * o, 1.2, z - s * 0.2 + c * o, 0.06, 1.0, 0.06, 'metal', ry, { collide: false, color: '#2a2a2a' });
    }
    k.obox(x + c * 1.15, 1.3, z - s * 1.15, 0.12, 2.4, 0.9, 'metal', ry, { collide: false, color: '#3a3a3a' });
    for (const o of [-0.3, 0.3]) k.obox(x + c * 1.7 + s * o, 0.12, z - s * 1.7 + c * o, 1.0, 0.06, 0.12, 'metal', ry, { collide: false, color: '#3a3a3a' });
  }

  // ================================================================== south-west lot

  private southWestLot(): void {
    const k = this.k;
    const p = this.p;
    // abandoned bus (big cover piece)
    const bx = -20, bz = 46, ry = 0.25;
    k.rbox(bx, 1.55, bz, 10.5, 2.5, 2.5, 0.25, 'paint', ry, { color: '#d8b830', collide: false });
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const o of [-4.1, -1.4, 1.4, 4.1]) k.w.addCylinder(bx + c * o, bz - s * o, 1.3, 0, 2.9);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const o = -4.2 + i * 1.35;
        k.obox(bx + c * o + s * side * 1.26, 2.05, bz - s * o + c * side * 1.26, 1.1, 0.8, 0.02, 'glass', ry, { collide: false });
      }
      for (const o of [-3.4, 3.4]) {
        const g = new THREE.CylinderGeometry(0.5, 0.5, 0.3, 16).rotateX(Math.PI / 2);
        k.geo(g, 'rubber', mat4(bx + c * o + s * side * 1.1, 0.5, bz - s * o + c * side * 1.1, ry), { color: '#1a1a1a' });
      }
    }
    k.obox(bx + c * 5.26, 2.0, bz - s * 5.26, 0.02, 1.0, 2.2, 'glass', ry, { collide: false });
    k.obox(bx, 0.32, bz, 10.4, 0.18, 2.4, 'rubber', ry, { collide: false, color: '#222' });
    p.car(-48, 30, 0.8, '#3a3a3a', { burnt: true });
    p.car(-16, 34, -1.2, '#6a7a8a', { flat: true });
    p.tires(-47, 42, 3);
    p.tires(-46.2, 42.8, 2);
    p.rubble(-36, 46, 2.2, 21, 'concrete');
    p.rubble(-17, 28, 1.6, 22, 'sandstone');
    p.sandbags(-46, 24.5, 4, 0.3, 3);
    p.palm(-50, 36, 0, 6.5, 2.1);
    p.palm(-14.5, 49.5, 0, 5.8, 3.3);
    p.pallet(-50, 48, 0.3, 3);
    p.crate(-28, 49, 1.2, 0.2);
    p.crate(-26.7, 49.4, 0.9, 0.5);
  }

  // ================================================================== queries

  /** Ground height for an entity (feet at y). */
  groundAt(x: number, z: number, y: number): number {
    return this.world.groundHeight(x, z, y);
  }
}
