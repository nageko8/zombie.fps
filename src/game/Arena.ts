import * as THREE from 'three';
import { tex, type TextureKey } from './Textures';

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * A walled desert courtyard. Owns the static level geometry, the lighting
 * and the 2D (XZ-plane) collision boxes used by the player and zombies.
 */
export class Arena {
  readonly group = new THREE.Group();
  readonly colliders: AABB[] = [];
  /** Meshes bullets can hit. */
  readonly solidMeshes: THREE.Object3D[] = [];
  readonly spawnPoints: THREE.Vector3[] = [];
  readonly playerStart = new THREE.Vector3(0, 0, 8);
  readonly halfSize = 30;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.buildSky(scene);
    this.buildLights(scene);
    this.buildFloor();
    this.buildWalls();
    this.buildProps();
    this.buildSpawnPoints();
  }

  // ------------------------------------------------------------ building

  private buildSky(scene: THREE.Scene): void {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#3f78b8');
    g.addColorStop(0.42, '#86b3d9');
    g.addColorStop(0.5, '#d9cfb4');
    g.addColorStop(1, '#c9b48c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const skyTex = new THREE.CanvasTexture(canvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(400, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    sky.renderOrder = -1;
    scene.add(sky);
    scene.background = new THREE.Color('#9fbfd9');
    scene.fog = new THREE.Fog('#cdbf9f', 45, 140);
  }

  private buildLights(scene: THREE.Scene): void {
    scene.add(new THREE.HemisphereLight('#bcd4ec', '#8a6a42', 1.15));
    const sun = new THREE.DirectionalLight('#ffe6b8', 2.6);
    sun.position.set(28, 45, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = -38;
    c.right = 38;
    c.top = 38;
    c.bottom = -38;
    c.near = 1;
    c.far = 120;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);
  }

  private buildFloor(): void {
    const size = this.halfSize * 2 + 20;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshLambertMaterial({ map: tex('sand', size / 5, size / 5) }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = 'floor';
    this.group.add(floor);
    this.solidMeshes.push(floor);

    // A worn stone path through the middle, purely decorative.
    const path = new THREE.Mesh(
      new THREE.PlaneGeometry(6, this.halfSize * 2),
      new THREE.MeshLambertMaterial({ map: tex('sandstone', 1.5, 15), color: '#d8c7a6' }),
    );
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.01;
    path.receiveShadow = true;
    this.group.add(path);
    this.solidMeshes.push(path);
  }

  /**
   * Adds an axis-aligned solid block. Texture repeat is scaled so texel
   * density stays consistent regardless of block size.
   */
  private block(
    x: number, z: number, w: number, h: number, d: number,
    texture: TextureKey, opts: { density?: number; color?: string; collide?: boolean; y?: number } = {},
  ): THREE.Mesh {
    const density = opts.density ?? 0.25;
    const mats = [
      [d, h], [d, h], [w, d], [w, d], [w, h], [w, h],
    ].map(([u, v]) =>
      new THREE.MeshLambertMaterial({ map: tex(texture, Math.max(1, u * density), Math.max(1, v * density)), color: opts.color ?? '#ffffff' }),
    );
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats);
    mesh.position.set(x, (opts.y ?? 0) + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.solidMeshes.push(mesh);
    if (opts.collide !== false && (opts.y ?? 0) < 1.8) {
      this.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
    }
    return mesh;
  }

  private crate(x: number, z: number, size = 1.4, stack = 1, rot = 0): void {
    for (let i = 0; i < stack; i++) {
      const s = i === 0 ? size : size * 0.9;
      const m = this.block(x, z, s, s, s, 'crate', { density: 1 / s, collide: i === 0 });
      m.position.y = i === 0 ? s / 2 : size + s / 2;
      m.rotation.y = i === 0 ? 0 : rot;
      // All six faces use full texture.
      for (const mat of m.material as THREE.MeshLambertMaterial[]) mat.map!.repeat.set(1, 1);
    }
  }

  private buildWalls(): void {
    const H = this.halfSize;
    const wallH = 7;
    const t = 1.5;
    // Outer walls
    this.block(0, -H - t / 2, H * 2 + t * 2, wallH, t, 'sandstone');
    this.block(0, H + t / 2, H * 2 + t * 2, wallH, t, 'sandstone');
    this.block(-H - t / 2, 0, t, wallH, H * 2, 'sandstone');
    this.block(H + t / 2, 0, t, wallH, H * 2, 'sandstone');

    // Wooden trim beams along wall tops
    for (const [x, z, w, d] of [
      [0, -H + 0.15, H * 2, 0.3], [0, H - 0.15, H * 2, 0.3],
      [-H + 0.15, 0, 0.3, H * 2], [H - 0.15, 0, 0.3, H * 2],
    ]) {
      this.block(x, z, w, 0.35, d, 'trim', { y: wallH - 1.2, collide: false, density: 0.5 });
    }

    // Corner buildings (plaster)
    const b = 7;
    for (const [sx, sz] of [[-1, -1], [1, 1]]) {
      const cx = sx * (H - b / 2);
      const cz = sz * (H - b / 2);
      this.block(cx, cz, b, 9, b, 'plaster', { density: 0.2 });
      // Roof lip
      this.block(cx, cz, b + 0.6, 0.5, b + 0.6, 'trim', { y: 9, collide: false, density: 0.4 });
    }
    // Low building with a blue metal door facade
    this.block(H - 4, -H + 5, 8, 5, 10, 'plaster', { density: 0.2 });
    this.block(H - 8.05, -H + 5, 0.1, 3, 2.2, 'metal', { collide: false, density: 0.5 });

    // Interior cover walls
    this.block(-10, -6, 9, 2.2, 1, 'sandstone');
    this.block(11, 4, 1, 2.2, 8, 'sandstone');
    this.block(-13, 10, 1, 3.2, 7, 'plaster');
    this.block(6, -13, 7, 3.2, 1, 'plaster');

    // Pillars
    for (const [x, z] of [[-4, 2], [4, 2], [-4, -10], [4, -10]]) {
      this.block(x, z, 1.1, 4.5, 1.1, 'sandstone', { density: 0.4 });
      this.block(x, z, 1.4, 0.35, 1.4, 'trim', { y: 4.5, collide: false });
    }
  }

  private buildProps(): void {
    this.crate(-6, 14, 1.5, 2, 0.3);
    this.crate(-4.4, 14.2, 1.3);
    this.crate(16, -4, 1.6, 2, -0.4);
    this.crate(17.6, -3.2, 1.2);
    this.crate(-18, -14, 1.5);
    this.crate(-16.5, -14.3, 1.5, 2, 0.6);
    this.crate(19, 16, 1.4, 2, 0.2);
    this.crate(0, -20, 1.5);
    this.crate(-22, 3, 1.4);
    this.crate(8, 18, 1.4, 2, 0.5);

    // Barrels
    const barrelMat = new THREE.MeshLambertMaterial({ map: tex('metal', 2, 1), color: '#c9946a' });
    for (const [x, z] of [[14, 12], [14.9, 12.6], [-20, 18], [22, -12], [-8, -18]]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.2, 12), barrelMat);
      barrel.position.set(x, 0.6, z);
      barrel.castShadow = barrel.receiveShadow = true;
      this.group.add(barrel);
      this.solidMeshes.push(barrel);
      this.colliders.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.42, maxZ: z + 0.42 });
    }
  }

  private buildSpawnPoints(): void {
    const H = this.halfSize - 2;
    const candidates: [number, number][] = [
      [-H, 0], [H, 0], [0, -H], [0, H],
      [-H, -12], [-H, 14], [H, 10], [H, 18],
      [-12, -H], [12, -H], [-12, H], [14, H],
      [-20, -20], [20, -2], [-2, 20], [22, 22],
    ];
    for (const [x, z] of candidates) {
      if (!this.circleBlocked(x, z, 0.8)) this.spawnPoints.push(new THREE.Vector3(x, 0, z));
    }
  }

  // ------------------------------------------------------------ collision

  circleBlocked(x: number, z: number, r: number): boolean {
    for (const b of this.colliders) {
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /** Pushes a circle out of every collider it overlaps. Mutates `pos`. */
  resolveCircle(pos: THREE.Vector3, r: number): void {
    for (let iter = 0; iter < 2; iter++) {
      for (const b of this.colliders) {
        const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
        const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
        let dx = pos.x - cx;
        let dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          pos.x += (dx / d) * (r - d);
          pos.z += (dz / d) * (r - d);
        } else {
          // Center is inside the box: push out along the shallowest axis.
          const left = pos.x - b.minX, right = b.maxX - pos.x;
          const back = pos.z - b.minZ, front = b.maxZ - pos.z;
          const m = Math.min(left, right, back, front);
          if (m === left) pos.x = b.minX - r;
          else if (m === right) pos.x = b.maxX + r;
          else if (m === back) pos.z = b.minZ - r;
          else pos.z = b.maxZ + r;
          dx = dz = 0;
        }
      }
    }
    const lim = this.halfSize - r;
    pos.x = Math.max(-lim, Math.min(lim, pos.x));
    pos.z = Math.max(-lim, Math.min(lim, pos.z));
  }
}
