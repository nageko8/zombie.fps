import * as THREE from 'three';
import { GUNNER, PLAYER } from '../../config';
import type { CollisionWorld, RayHit } from '../world/Collision';

const MAX = 64;
const STREAK = 1.4;

interface Bullet {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  travelled: number;
  whizzed: boolean;
  alive: boolean;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const hit: RayHit = { t: 0, nx: 0, ny: 0, nz: 0 };

/**
 * Visible, dodgeable enemy rounds. Each bullet is a glowing streak that
 * travels at GUNNER.bulletSpeed, stops on world geometry, and damages the
 * player only if it actually crosses the player's capsule.
 */
export class EnemyProjectiles {
  private bullets: Bullet[] = [];
  private mesh: THREE.InstancedMesh;

  /** Bullet struck the player. */
  onHitPlayer: (damage: number, from: THREE.Vector3) => void = () => {};
  /** Bullet struck the world (for sparks / decals). */
  onHitWorld: (pos: THREE.Vector3, normal: THREE.Vector3) => void = () => {};
  /** Bullet passed close to the player's head. */
  onWhiz: (pos: THREE.Vector3) => void = () => {};

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
    this.mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.0, 0.35), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
      MAX,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    for (let i = 0; i < MAX; i++) this.bullets.push({ pos: new THREE.Vector3(), dir: new THREE.Vector3(), travelled: 0, whizzed: false, alive: false });
  }

  fire(from: THREE.Vector3, dir: THREE.Vector3): void {
    const b = this.bullets.find((x) => !x.alive) ?? this.bullets[0];
    b.pos.copy(from);
    b.dir.copy(dir).normalize();
    b.travelled = 0;
    b.whizzed = false;
    b.alive = true;
  }

  update(dt: number, world: CollisionWorld, playerFeet: THREE.Vector3, playerAlive: boolean): void {
    const step = GUNNER.bulletSpeed * dt;
    let n = 0;
    for (const b of this.bullets) {
      if (!b.alive) continue;
      let len = step;
      // world
      if (world.raycast(b.pos.x, b.pos.y, b.pos.z, b.dir.x, b.dir.y, b.dir.z, step, hit)) len = hit.t;
      // player capsule (vertical segment feet+r .. head-r)
      if (playerAlive) {
        const r = PLAYER.radius + 0.05;
        const t = segCapsule(b.pos, b.dir, len, playerFeet, PLAYER.height, r);
        if (t >= 0) {
          _p.copy(b.pos);
          this.onHitPlayer(GUNNER.bulletDamage, _p);
          b.alive = false;
          continue;
        }
        if (!b.whizzed) {
          const d = closestDistToPoint(b.pos, b.dir, len, playerFeet.x, playerFeet.y + PLAYER.eyeHeight, playerFeet.z);
          if (d < 1.6) {
            b.whizzed = true;
            this.onWhiz(b.pos);
          }
        }
      }
      b.pos.addScaledVector(b.dir, len);
      b.travelled += len;
      if (len < step) {
        b.alive = false;
        this.onHitWorld(b.pos, _p.set(hit.nx, hit.ny, hit.nz));
        continue;
      }
      if (b.travelled > 120) {
        b.alive = false;
        continue;
      }
      const streak = Math.min(STREAK, b.travelled);
      // geometry spans z ∈ [-1, 0]: aligned with dir, it trails behind the bullet's head
      _q.setFromUnitVectors(Z, b.dir);
      _m.compose(b.pos, _q, _s.set(0.032, 0.032, streak));
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    for (const b of this.bullets) b.alive = false;
    this.mesh.count = 0;
  }
}

/** Closest distance from point P to the segment o + d*t, t ∈ [0, len]. */
function closestDistToPoint(o: THREE.Vector3, d: THREE.Vector3, len: number, px: number, py: number, pz: number): number {
  const t = Math.max(0, Math.min(len, (px - o.x) * d.x + (py - o.y) * d.y + (pz - o.z) * d.z));
  return Math.hypot(o.x + d.x * t - px, o.y + d.y * t - py, o.z + d.z * t - pz);
}

/**
 * Ray segment vs vertical capsule. Returns the hit distance along the segment
 * or -1. Approximated by sampling closest approach to the capsule axis.
 */
function segCapsule(o: THREE.Vector3, d: THREE.Vector3, len: number, feet: THREE.Vector3, height: number, r: number): number {
  // closest points between segment A (o + d t) and vertical segment B (feet + (0, s, 0)), s ∈ [r, height - r]
  const s0 = feet.y + r, s1 = feet.y + height - r;
  // horizontal closest approach of the ray to the axis
  const hx = feet.x - o.x, hz = feet.z - o.z;
  const dd = d.x * d.x + d.z * d.z;
  let t = dd > 1e-8 ? (hx * d.x + hz * d.z) / dd : 0;
  t = Math.max(0, Math.min(len, t));
  const py = o.y + d.y * t;
  const cy = Math.max(s0, Math.min(s1, py));
  const dx = o.x + d.x * t - feet.x, dy = py - cy, dz = o.z + d.z * t - feet.z;
  return dx * dx + dy * dy + dz * dz <= r * r ? t : -1;
}
