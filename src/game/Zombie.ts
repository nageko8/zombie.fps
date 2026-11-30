import * as THREE from 'three';
import { ZOMBIE } from '../config';
import type { Arena } from './Arena';
import { tex } from './Textures';

export type ZombiePart = 'head' | 'body' | 'limb';

export interface ZombieStats {
  health: number;
  speed: number;
  damage: number;
  runner: boolean;
}

// Shared geometry (one allocation for every zombie).
const GEO = {
  head: new THREE.BoxGeometry(0.42, 0.44, 0.42),
  jaw: new THREE.BoxGeometry(0.34, 0.1, 0.3),
  torso: new THREE.BoxGeometry(0.6, 0.72, 0.34),
  arm: new THREE.BoxGeometry(0.18, 0.18, 0.7),
  leg: new THREE.BoxGeometry(0.22, 0.8, 0.24),
  eye: new THREE.BoxGeometry(0.08, 0.05, 0.02),
};
// Shift pivots so limbs rotate at shoulder/hip.
GEO.arm.translate(0, 0, -0.32);
GEO.leg.translate(0, -0.38, 0);
const EYE_MAT = new THREE.MeshBasicMaterial({ color: '#ff3020' });
let SKIN_TEX: THREE.Texture | null = null;
let SHIRT_TEX: THREE.Texture | null = null;

export class Zombie {
  readonly group = new THREE.Group();
  readonly position: THREE.Vector3;
  /** Meshes used as raycast hitboxes; userData = { zombie, part }. */
  readonly hitboxes: THREE.Mesh[] = [];
  health: number;
  readonly maxHealth: number;
  readonly speed: number;
  readonly damage: number;
  readonly runner: boolean;
  dead = false;
  /** Set once the corpse should be removed from the scene. */
  remove = false;

  private body = new THREE.Group();
  private head: THREE.Mesh;
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private materials: THREE.MeshLambertMaterial[] = [];
  private walkPhase = Math.random() * 10;
  private attackTimer = 0;
  private attackAnim = 0;
  private flashTimer = 0;
  private deathTimer = 0;
  private fallDir = 1;
  private avoidSide = Math.random() < 0.5 ? 1 : -1;
  private avoidTimer = 0;
  groanTimer = 2 + Math.random() * 6;

  constructor(stats: ZombieStats, spawn: THREE.Vector3) {
    this.maxHealth = this.health = stats.health;
    this.speed = stats.speed * (0.9 + Math.random() * 0.2);
    this.damage = stats.damage;
    this.runner = stats.runner;
    this.position = this.group.position;
    this.position.copy(spawn);

    SKIN_TEX ??= tex('skin');
    SHIRT_TEX ??= tex('shirt');
    const skin = new THREE.MeshLambertMaterial({ map: SKIN_TEX, color: stats.runner ? '#c9b9a0' : '#ffffff' });
    const shirt = new THREE.MeshLambertMaterial({
      map: SHIRT_TEX,
      color: stats.runner ? '#b24a3a' : ['#ffffff', '#9fb0d0', '#d0c0a0'][Math.floor(Math.random() * 3)],
    });
    const pants = new THREE.MeshLambertMaterial({ color: stats.runner ? '#2a2a2a' : '#3e4a5c' });
    this.materials.push(skin, shirt, pants);

    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, part: ZombiePart, parent: THREE.Object3D) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.userData = { zombie: this, part };
      parent.add(m);
      this.hitboxes.push(m);
      return m;
    };

    this.group.add(this.body);
    const torso = mk(GEO.torso, shirt, 'body', this.body);
    torso.position.y = 1.18;
    this.head = mk(GEO.head, skin, 'head', this.body);
    this.head.position.set(0, 1.78, -0.05);
    const jaw = new THREE.Mesh(GEO.jaw, skin);
    jaw.position.set(0, -0.26, -0.04);
    jaw.rotation.x = 0.25;
    this.head.add(jaw);
    for (const x of [-0.1, 0.1]) {
      const eye = new THREE.Mesh(GEO.eye, EYE_MAT);
      eye.position.set(x, 0.04, -0.215);
      this.head.add(eye);
    }
    this.armL = mk(GEO.arm, skin, 'limb', this.body);
    this.armL.position.set(-0.39, 1.45, 0);
    this.armR = mk(GEO.arm, skin, 'limb', this.body);
    this.armR.position.set(0.39, 1.45, 0);
    this.legL = mk(GEO.leg, pants, 'limb', this.group);
    this.legL.position.set(-0.15, 0.82, 0);
    this.legR = mk(GEO.leg, pants, 'limb', this.group);
    this.legR.position.set(0.15, 0.82, 0);

    // Runners hunch forward; walkers have a random slouch.
    this.body.rotation.x = stats.runner ? -0.35 : -0.08 - Math.random() * 0.12;
    this.body.rotation.z = (Math.random() - 0.5) * 0.15;
    const s = stats.runner ? 0.95 : 0.95 + Math.random() * 0.12;
    this.group.scale.setScalar(s);
  }

  /** Returns true if this hit killed the zombie. */
  takeDamage(amount: number, hitDir: THREE.Vector3): boolean {
    if (this.dead) return false;
    this.health -= amount;
    this.flashTimer = 0.08;
    // Small stagger.
    this.position.addScaledVector(hitDir.clone().setY(0).normalize(), 0.06);
    if (this.health <= 0) {
      this.dead = true;
      // Fall backwards relative to the bullet direction.
      const local = hitDir.clone().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -this.group.rotation.y);
      this.fallDir = local.z > 0 ? 1 : -1;
      return true;
    }
    return false;
  }

  /**
   * AI tick. Returns damage dealt to the player this frame (0 if none).
   * `others` is used for simple crowd separation.
   */
  update(dt: number, target: THREE.Vector3, arena: Arena, others: Zombie[]): number {
    this.flashTimer -= dt;
    const flash = this.flashTimer > 0;
    for (const m of this.materials) m.emissive.setRGB(flash ? 0.6 : 0, 0, 0);

    if (this.dead) {
      this.deathTimer += dt;
      const t = Math.min(1, this.deathTimer / 0.45);
      this.group.rotation.x = this.fallDir * t * t * (Math.PI / 2) * 0.95;
      this.group.position.y = -Math.max(0, this.deathTimer - ZOMBIE.corpseTime + 0.8) * 0.6;
      if (this.deathTimer > ZOMBIE.corpseTime) this.remove = true;
      return 0;
    }

    const toPlayer = new THREE.Vector3(target.x - this.position.x, 0, target.z - this.position.z);
    const dist = toPlayer.length();
    const dir = dist > 0 ? toPlayer.clone().divideScalar(dist) : new THREE.Vector3(0, 0, 1);

    // Face the player.
    const desiredYaw = Math.atan2(-dir.x, -dir.z);
    let dy = desiredYaw - this.group.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.group.rotation.y += dy * Math.min(1, dt * 8);

    let damage = 0;
    this.attackTimer -= dt;
    this.attackAnim = Math.max(0, this.attackAnim - dt * 3);

    if (dist <= ZOMBIE.attackRange) {
      // Attack: wind up, then strike if still in range.
      if (this.attackTimer <= 0) {
        this.attackTimer = ZOMBIE.attackCooldown;
        this.attackAnim = 1;
      }
      const strikeAt = ZOMBIE.attackCooldown * (1 - ZOMBIE.attackWindup);
      if (this.attackTimer <= strikeAt && this.attackTimer + dt > strikeAt) damage = this.damage;
    } else {
      // Steer toward player, probing ahead to slide around obstacles.
      let move = dir.clone();
      this.avoidTimer -= dt;
      const probe = 0.9;
      if (arena.circleBlocked(this.position.x + move.x * probe, this.position.z + move.z * probe, ZOMBIE.radius)) {
        const angle = (Math.PI / 2.5) * this.avoidSide;
        const alt = move.clone().applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
        if (arena.circleBlocked(this.position.x + alt.x * probe, this.position.z + alt.z * probe, ZOMBIE.radius) && this.avoidTimer <= 0) {
          this.avoidSide *= -1;
          this.avoidTimer = 0.8;
        }
        move = alt;
      }

      // Separation from nearby zombies.
      for (const o of others) {
        if (o === this || o.dead) continue;
        const dx = this.position.x - o.position.x;
        const dz = this.position.z - o.position.z;
        const d2 = dx * dx + dz * dz;
        const min = ZOMBIE.radius * 2;
        if (d2 < min * min && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (min - d) / min;
          move.x += (dx / d) * push * 1.5;
          move.z += (dz / d) * push * 1.5;
        }
      }
      if (move.lengthSq() > 1) move.normalize();
      const step = this.speed * dt;
      this.position.x += move.x * step;
      this.position.z += move.z * step;
      this.walkPhase += step * (this.runner ? 3.2 : 2.6);
    }
    arena.resolveCircle(this.position, ZOMBIE.radius);

    // Animate limbs.
    const swing = Math.sin(this.walkPhase) * (this.runner ? 0.9 : 0.55);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    const reach = -Math.PI / 2 + 0.25;
    const att = Math.sin(this.attackAnim * Math.PI) * 1.1;
    this.armL.rotation.x = reach + Math.sin(this.walkPhase + 1) * 0.15 - att;
    this.armR.rotation.x = reach - Math.sin(this.walkPhase) * 0.15 - att * 0.8;
    this.head.rotation.z = Math.sin(this.walkPhase * 0.5) * 0.15;
    this.groanTimer -= dt;

    return damage;
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
  }
}
