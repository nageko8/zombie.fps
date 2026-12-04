import * as THREE from 'three';
import { GUNNER, ZOMBIE, ZOMBIE_TYPES, type ZombieKind } from '../../config';
import type { CollisionWorld } from '../world/Collision';
import type { NavGrid } from '../world/Nav';
import { zombieRifleGeometry } from '../weapons/Models';
import {
  B, BONE_COUNT, HITBOXES, OUTFITS_BY_KIND, SKIN_VARIANTS, bodyMaterial, createSkeletonBones, getBodyGeometry, type Build,
} from './Body';

export type ZombiePart = 'head' | 'body' | 'limb';

export interface ZombieStats {
  kind: ZombieKind;
  health: number;
  speed: number;
  damage: number;
  /** Gunner accuracy multiplier for this wave. */
  spread: number;
}

export interface ZombieContext {
  world: CollisionWorld;
  nav: NavGrid;
  zombies: Zombie[];
  playerPos: THREE.Vector3;
  playerEye: THREE.Vector3;
  playerAlive: boolean;
  playerMove: number;
  /** Melee strike landed on the player. */
  melee: (z: Zombie, damage: number) => void;
  /** Gunner fires a round. */
  shoot: (z: Zombie, from: THREE.Vector3, dir: THREE.Vector3) => void;
}

type AIState = 'chase' | 'attack' | 'aim' | 'burst' | 'reload' | 'dead';

const GRAVITY = 16;
const HEIGHT = 1.75;

// Shared hitbox geometry / material
const HIT_MAT = new THREE.MeshBasicMaterial({ visible: false });
const HIT_GEO = HITBOXES.map((h) => new THREE.BoxGeometry(...h.size));

let rifleMat: THREE.MeshStandardMaterial | null = null;

// scratch
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _from = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_X = new THREE.Vector3(1, 0, 0);

/** Critically-damped-ish spring for additive hit reactions. */
class Spring {
  x = 0;
  v = 0;
  constructor(private k = 140, private c = 14) {}
  kick(impulse: number): void {
    this.v += impulse;
  }
  step(dt: number): number {
    this.v += (-this.k * this.x - this.c * this.v) * dt;
    this.x += this.v * dt;
    return this.x;
  }
  reset(): void {
    this.x = this.v = 0;
  }
}

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerp = THREE.MathUtils.lerp;

export class Zombie {
  readonly group = new THREE.Group();
  readonly position: THREE.Vector3;
  readonly mesh: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[];
  /** Invisible boxes parented to bones; userData = { zombie, part }. */
  readonly hitboxes: THREE.Mesh[] = [];
  readonly kind: ZombieKind;
  health: number;
  readonly maxHealth: number;
  readonly speed: number;
  readonly damage: number;
  readonly reach: number;
  dead = false;
  /** Set once the corpse should be removed from the scene. */
  remove = false;
  deathAge = 0;
  groanTimer = 2 + Math.random() * 6;
  /** Gunner laser telegraph (world space) while aiming. */
  readonly laser = { on: false, from: new THREE.Vector3(), to: new THREE.Vector3() };
  /** Bounding radius for cheap ray rejection. */
  readonly radius = 1.2;

  private state: AIState = 'chase';
  private vel = new THREE.Vector3();
  private vy = 0;
  private onGround = true;
  private yaw = 0;
  private phase = Math.random() * 10;
  private gait = 0; // smoothed speed
  private attackT = 0;
  private attackDur: number;
  private struck = false;
  private stagger = 0;
  private jaw = 0;
  private jawTarget = 0;
  private twitch = 0;
  private headTilt = (Math.random() - 0.5) * 0.4;
  private limp = Math.random() < 0.45 ? 0.35 + Math.random() * 0.4 : 0;
  private armStyle = Math.random();
  private stuck = 0;
  private sideStep = Math.random() < 0.5 ? 1 : -1;
  private build: Build;
  private sx: number;

  // hit reaction springs
  private hitPitch = new Spring(120, 13);
  private hitRoll = new Spring(120, 13);
  private hitHead = new Spring(160, 12);

  // death
  private deathDir = 1;
  private deathStyle = 0;

  // gunner
  private rifle: THREE.Mesh | null = null;
  private muzzleLocal = new THREE.Vector3();
  private stateT = 0;
  private burstLeft = 0;
  private ammo = GUNNER.magSize;
  private losTimer = 0;
  private hasLOS = false;
  private aimPitch = 0;
  private aimBlend = 0;
  private recoil = 0;
  private spreadMul: number;
  private strafe = 0;
  muzzleFlash = 0;

  constructor(stats: ZombieStats, spawn: THREE.Vector3, facing: THREE.Vector3) {
    const arch = ZOMBIE_TYPES[stats.kind];
    this.kind = stats.kind;
    this.maxHealth = this.health = stats.health;
    this.speed = stats.speed * (0.88 + Math.random() * 0.24);
    this.damage = stats.damage;
    this.reach = arch.reach;
    this.spreadMul = stats.spread;
    this.position = this.group.position;
    this.position.copy(spawn);
    this.yaw = Math.atan2(-facing.x, -facing.z);
    this.group.rotation.y = this.yaw;

    this.build = stats.kind === 'brute' ? 'heavy' : stats.kind === 'runner' ? 'thin' : 'normal';
    const outfits = OUTFITS_BY_KIND[stats.kind];
    const outfit = outfits[Math.floor(Math.random() * outfits.length)];
    const geo = getBodyGeometry(outfit, Math.floor(Math.random() * SKIN_VARIANTS), this.build);
    this.mesh = new THREE.SkinnedMesh(geo, bodyMaterial());
    this.bones = createSkeletonBones();
    this.mesh.add(this.bones[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = true;
    // generous fixed bounds so culling never pops limbs (death poses included)
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.2);
    this.group.add(this.mesh);

    // proportions: height and width variation per individual
    const h = stats.kind === 'brute' ? 1.14 : 0.93 + Math.random() * 0.13;
    this.sx = stats.kind === 'brute' ? 1.05 : 0.94 + Math.random() * 0.12;
    this.mesh.scale.set(h * this.sx, h, h * this.sx);

    HITBOXES.forEach((hb, i) => {
      const m = new THREE.Mesh(HIT_GEO[i], HIT_MAT);
      m.position.set(...hb.off);
      if (this.build === 'heavy') m.scale.set(1.35, 1.05, 1.35);
      m.userData = { zombie: this, part: hb.part };
      this.bones[hb.bone].add(m);
      this.hitboxes.push(m);
    });

    if (stats.kind === 'gunner') {
      const rg = zombieRifleGeometry();
      rifleMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.5, roughness: 0.5 });
      this.rifle = new THREE.Mesh(rg.geometry, rifleMat);
      this.rifle.castShadow = true;
      this.muzzleLocal.copy(rg.muzzle);
      this.rifle.position.set(0.12, 0.17, -0.42);
      this.bones[B.Chest].add(this.rifle);
    }
    this.attackDur = stats.kind === 'brute' ? 1.5 : stats.kind === 'runner' ? 0.8 : 1.05;
    this.stateT = Math.random() * 0.5;
  }

  get runner(): boolean {
    return this.kind === 'runner';
  }

  get label(): string {
    return ZOMBIE_TYPES[this.kind].label;
  }

  /** Chest-height point (for LOS / aiming checks). */
  chest(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + 1.3 * this.mesh.scale.y, this.position.z);
  }

  // ================================================================ damage

  /** Returns true if this hit killed the zombie. */
  takeDamage(amount: number, hitDir: THREE.Vector3, part: ZombiePart, staggerPower: number): boolean {
    if (this.dead) return false;
    this.health -= amount;
    // local hit direction (+z local = from the front pushing back)
    const c = Math.cos(-this.yaw), s = Math.sin(-this.yaw);
    const lx = hitDir.x * c + hitDir.z * s;
    const lz = -hitDir.x * s + hitDir.z * c;
    const poise = ZOMBIE_TYPES[this.kind].poise;
    const k = (0.6 + staggerPower) * (1 - poise * 0.7);
    if (part === 'head') this.hitHead.kick(lz * 9 * k + 3);
    this.hitPitch.kick(lz * 5 * k);
    this.hitRoll.kick(-lx * 5 * k);
    this.stagger = Math.max(this.stagger, staggerPower * 0.45 * (1 - poise));
    this.jawTarget = 1;
    // interrupt a melee wind-up on heavy hits
    if (this.state === 'attack' && staggerPower > 0.6 && poise < 0.5 && !this.struck) this.state = 'chase';
    if (this.health <= 0) {
      this.die(lz, part === 'head', staggerPower);
      return true;
    }
    return false;
  }

  private die(lz: number, headshot: boolean, power: number): void {
    this.dead = true;
    this.state = 'dead';
    this.laser.on = false;
    // shot from the front (pushed back) → fall backwards
    this.deathDir = lz >= 0 ? 1 : -1;
    const r = Math.random();
    this.deathStyle = headshot && power < 0.5 && r < 0.5 ? 2 : r < 0.25 ? 2 : 0; // 2 = crumple
    if (power > 0.9) this.deathStyle = 0;
    for (const hb of this.hitboxes) hb.userData.zombie = null;
  }

  // ================================================================ update

  update(dt: number, ctx: ZombieContext): void {
    if (this.dead) {
      this.deathAge += dt;
      this.animateDeath(dt);
      if (this.deathAge > ZOMBIE.corpseTime) {
        this.position.y -= dt * 0.35;
        if (this.deathAge > ZOMBIE.corpseTime + 2.5) this.remove = true;
      }
      return;
    }
    this.groanTimer -= dt;
    this.stagger = Math.max(0, this.stagger - dt);
    this.stateT += dt;
    this.muzzleFlash = Math.max(0, this.muzzleFlash - dt);

    const pp = ctx.playerPos;
    const dx = pp.x - this.position.x;
    const dz = pp.z - this.position.z;
    const dy = pp.y - this.position.y;
    const dist = Math.hypot(dx, dz);

    let wantMove = true;
    let faceX = dx, faceZ = dz;
    let moveScale = 1;

    // ------------------------------------------------ melee
    // a player standing on a crate or ledge gets swiped at the legs: no safe perches
    const reach = this.reach + (dy > 0.4 ? 0.5 : 0);
    const inReach = dist <= reach && dy < 1.6 && dy > -1.2 && ctx.playerAlive;
    if (this.state === 'attack') {
      wantMove = false;
      this.attackT += dt / this.attackDur;
      const strikeAt = ZOMBIE.attackWindup;
      if (!this.struck && this.attackT >= strikeAt) {
        this.struck = true;
        if (dist <= reach + 0.35 && dy < 1.7 && dy > -1.3 && ctx.playerAlive) ctx.melee(this, this.damage);
      }
      if (this.attackT >= 1) this.state = 'chase';
    } else if (inReach && this.stagger <= 0 && this.state !== 'burst') {
      this.state = 'attack';
      this.attackT = 0;
      this.struck = false;
      this.jawTarget = 1;
      wantMove = false;
      this.laser.on = false;
    }

    // ------------------------------------------------ gunner brain
    if (this.kind === 'gunner' && this.state !== 'attack') {
      const r = this.gunnerThink(dt, ctx, dist);
      wantMove = r.move;
      moveScale = r.scale;
      if (r.away) {
        faceX = dx;
        faceZ = dz;
      }
    }

    // ------------------------------------------------ steering
    let mx = 0, mz = 0;
    if (wantMove && this.stagger <= 0.05 && ctx.playerAlive) {
      if (this.kind === 'gunner' && moveScale < 0) {
        // back away from the player
        mx = -dx / (dist || 1);
        mz = -dz / (dist || 1);
        moveScale = -moveScale;
      } else if (this.kind === 'gunner' && this.strafe !== 0) {
        mx = (-dz / (dist || 1)) * this.strafe;
        mz = (dx / (dist || 1)) * this.strafe;
      } else {
        this.navDirection(ctx, dist, dy, _dir);
        mx = _dir.x;
        mz = _dir.z;
      }
      // separation
      for (const o of ctx.zombies) {
        if (o === this || o.dead) continue;
        const ox = this.position.x - o.position.x;
        const oz = this.position.z - o.position.z;
        if (Math.abs(this.position.y - o.position.y) > 1) continue;
        const d2 = ox * ox + oz * oz;
        const min = ZOMBIE.radius * 2.1;
        if (d2 < min * min && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (min - d) / min;
          mx += (ox / d) * push * 1.6;
          mz += (oz / d) * push * 1.6;
        }
      }
      const len = Math.hypot(mx, mz);
      if (len > 1) {
        mx /= len;
        mz /= len;
      }
    } else if (!wantMove && this.state === 'attack') {
      // slight lunge forward during the strike
      const t = this.attackT;
      if (t > ZOMBIE.attackWindup - 0.1 && t < ZOMBIE.attackWindup + 0.15 && dist > 0.8) {
        mx = (dx / (dist || 1)) * 0.6;
        mz = (dz / (dist || 1)) * 0.6;
      }
    }
    const spd = this.speed * moveScale * (this.stagger > 0 ? 0.25 : 1);
    const accel = 1 - Math.exp(-8 * dt);
    this.vel.x += (mx * spd - this.vel.x) * accel;
    this.vel.z += (mz * spd - this.vel.z) * accel;

    const bx = this.position.x, bz = this.position.z;
    this.position.x += this.vel.x * dt;
    this.position.z += this.vel.z * dt;
    ctx.world.resolveCircle(this.position, ZOMBIE.radius, HEIGHT);
    const moved = Math.hypot(this.position.x - bx, this.position.z - bz);
    const actualSpeed = dt > 0 ? moved / dt : 0;
    if (wantMove && spd > 0.5 && actualSpeed < spd * 0.2) {
      this.stuck += dt;
      if (this.stuck > 0.8) {
        this.vel.x += -this.vel.z * this.sideStep * 3;
        this.vel.z += this.vel.x * this.sideStep * 3;
        if (this.stuck > 2) {
          this.sideStep *= -1;
          this.stuck = 0;
        }
      }
    } else this.stuck = Math.max(0, this.stuck - dt);

    // vertical: stick to stairs/ramps, fall off ledges
    const ground = ctx.world.groundHeight(this.position.x, this.position.z, this.position.y);
    if (this.onGround && ground >= this.position.y - 0.55) {
      this.position.y = ground;
      this.vy = 0;
    } else {
      this.onGround = false;
      this.vy -= GRAVITY * dt;
      this.position.y += this.vy * dt;
      const g = ctx.world.groundHeight(this.position.x, this.position.z, this.position.y + 0.3);
      if (this.position.y <= g) {
        this.position.y = g;
        this.vy = 0;
        this.onGround = true;
        this.hitPitch.kick(-2.5);
      }
    }

    // face movement or the player
    let fx = faceX, fz = faceZ;
    if (this.state === 'chase' && this.kind !== 'gunner' && Math.hypot(this.vel.x, this.vel.z) > 0.4 && dist > 3) {
      fx = this.vel.x;
      fz = this.vel.z;
    }
    if (fx * fx + fz * fz > 1e-6) {
      const desired = Math.atan2(-fx, -fz);
      let d = desired - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * (this.state === 'attack' ? 10 : 6));
      this.group.rotation.y = this.yaw;
    }

    this.gait = lerp(this.gait, actualSpeed, 1 - Math.exp(-10 * dt));
    this.animate(dt, dy);
  }

  /** Flow-field direction toward the player (XZ, normalized). */
  private navDirection(ctx: ZombieContext, dist: number, dy: number, out: THREE.Vector3): void {
    const pp = ctx.playerPos;
    out.set(pp.x - this.position.x, 0, pp.z - this.position.z);
    if (dist < 2.5 && Math.abs(dy) < 1.2) {
      out.normalize();
      return;
    }
    const nav = ctx.nav;
    const n = nav.nodeAt(this.position.x, this.position.y, this.position.z);
    if (n >= 0) {
      const next = nav.next[n];
      if (next >= 0) {
        let t = next;
        const n2 = nav.next[next];
        if (n2 >= 0 && Math.abs(nav.nodeY[n2] - this.position.y) < 0.35 && Math.abs(nav.nodeY[next] - this.position.y) < 0.35) t = n2;
        out.set(nav.nodeX[t] - this.position.x, 0, nav.nodeZ[t] - this.position.z);
      }
    }
    if (out.lengthSq() < 1e-6) out.set(pp.x - this.position.x, 0, pp.z - this.position.z);
    out.normalize();
  }

  // ================================================================ gunner

  private gunnerThink(dt: number, ctx: ZombieContext, dist: number): { move: boolean; scale: number; away: boolean } {
    this.losTimer -= dt;
    this.chest(_v);
    if (this.losTimer <= 0) {
      this.losTimer = 0.2 + Math.random() * 0.1;
      _v2.copy(ctx.playerEye);
      _v2.y -= 0.25;
      this.hasLOS = ctx.playerAlive && dist < GUNNER.maxRange && ctx.world.lineOfSight(_v.x, _v.y + 0.15, _v.z, _v2.x, _v2.y, _v2.z);
    }
    const aimTarget = _v2.copy(ctx.playerEye);
    aimTarget.y -= 0.35;
    // pitch toward the target for the upper body
    const horiz = Math.max(0.5, dist);
    this.aimPitch = lerp(this.aimPitch, Math.atan2(aimTarget.y - (_v.y + 0.1), horiz), 1 - Math.exp(-8 * dt));

    switch (this.state) {
      case 'reload': {
        this.laser.on = false;
        this.aimBlend = lerp(this.aimBlend, 0, 1 - Math.exp(-6 * dt));
        if (this.stateT >= GUNNER.reloadTime) {
          this.ammo = GUNNER.magSize;
          this.toState('chase');
        }
        return { move: !this.hasLOS || dist > GUNNER.preferredRange, scale: 0.6, away: false };
      }
      case 'aim': {
        this.aimBlend = lerp(this.aimBlend, 1, 1 - Math.exp(-10 * dt));
        if (!this.hasLOS) {
          this.laser.on = false;
          this.toState('chase');
          return { move: true, scale: 1, away: false };
        }
        this.updateLaser(aimTarget);
        if (this.stateT >= GUNNER.aimTime) {
          this.toState('burst');
          this.burstLeft = GUNNER.burst + (Math.random() < 0.3 ? 1 : 0);
          this.stateT = GUNNER.burstInterval;
        }
        return { move: false, scale: 0, away: true };
      }
      case 'burst': {
        this.aimBlend = 1;
        this.updateLaser(aimTarget);
        if (this.stateT >= GUNNER.burstInterval) {
          this.stateT = 0;
          if (this.hasLOS && this.ammo > 0 && this.burstLeft > 0) this.fire(ctx, aimTarget, dist);
          if (this.burstLeft <= 0 || this.ammo <= 0 || !this.hasLOS) {
            this.laser.on = false;
            if (this.ammo <= 0) this.toState('reload');
            else {
              this.toState('chase');
              this.stateT = -(GUNNER.burstCooldown[0] + Math.random() * (GUNNER.burstCooldown[1] - GUNNER.burstCooldown[0]));
              this.strafe = Math.random() < 0.6 ? (Math.random() < 0.5 ? 1 : -1) : 0;
            }
          }
        }
        return { move: false, scale: 0, away: true };
      }
      default: {
        this.laser.on = false;
        this.aimBlend = lerp(this.aimBlend, this.hasLOS && dist < GUNNER.maxRange ? 0.6 : 0, 1 - Math.exp(-5 * dt));
        // between bursts: hold position / strafe / keep distance
        const ready = this.stateT >= 0;
        if (this.hasLOS && dist <= GUNNER.maxRange) {
          if (ready && dist >= GUNNER.minRange * 0.7) {
            this.toState('aim');
            this.strafe = 0;
            return { move: false, scale: 0, away: true };
          }
          if (dist < GUNNER.minRange) return { move: true, scale: -0.75, away: true };
          if (this.strafe !== 0) return { move: true, scale: 0.55, away: true };
          if (dist > GUNNER.preferredRange + 4) return { move: true, scale: 0.8, away: false };
          return { move: false, scale: 0, away: true };
        }
        this.strafe = 0;
        return { move: true, scale: 1, away: false };
      }
    }
  }

  private toState(s: AIState): void {
    this.state = s;
    this.stateT = 0;
  }

  private muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    if (!this.rifle) return this.chest(out);
    this.rifle.updateWorldMatrix(true, false);
    return out.copy(this.muzzleLocal).applyMatrix4(this.rifle.matrixWorld);
  }

  private updateLaser(target: THREE.Vector3): void {
    this.muzzleWorld(this.laser.from);
    this.laser.to.copy(target);
    this.laser.on = this.state === 'aim';
  }

  private fire(ctx: ZombieContext, target: THREE.Vector3, dist: number): void {
    this.burstLeft--;
    this.ammo--;
    const from = this.muzzleWorld(_from);
    const dir = _aim.copy(target).sub(from).normalize();
    // aim error grows with distance and with how fast the player is moving
    const spread = (GUNNER.spread * (1 + dist / 30) + GUNNER.moveSpreadBonus * ctx.playerMove) * this.spreadMul;
    const right = _r.crossVectors(dir, Math.abs(dir.y) > 0.95 ? WORLD_X : WORLD_UP).normalize();
    const up2 = _u.crossVectors(right, dir).normalize();
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up2, Math.sin(a) * r).normalize();
    this.recoil = 1;
    this.muzzleFlash = 0.06;
    ctx.shoot(this, from, dir);
  }

  // ================================================================ animation

  private animate(dt: number, dy: number): void {
    const b = this.bones;
    for (let i = 0; i < BONE_COUNT; i++) b[i].rotation.set(0, 0, 0);
    b[B.Hips].position.y = 0.98;

    const pitch = this.hitPitch.step(dt);
    const roll = this.hitRoll.step(dt);
    const headK = this.hitHead.step(dt);
    this.recoil = Math.max(0, this.recoil - dt * 8);

    // gait blend
    const spd = this.gait;
    const runW = ease((spd - 2.6) / 1.4);
    const moveW = ease(spd / 0.9);
    const strideLen = lerp(1.25, 2.3, runW) * (this.kind === 'brute' ? 1.1 : 1);
    this.phase += (spd / strideLen) * Math.PI * 2 * dt;
    const ph = this.phase;
    const sP = Math.sin(ph), cP = Math.cos(ph);
    const sN = Math.sin(ph + Math.PI), cN = Math.cos(ph + Math.PI);
    const t = performance.now() * 0.001;

    // ---------------- legs
    const ampWalk = this.kind === 'brute' ? 0.38 : 0.46;
    const amp = lerp(ampWalk, 0.9, runW) * moveW;
    const limp = this.kind === 'walker' ? this.limp : 0;
    const legs: [number, number, number, number, number][] = [
      [B.ThighL, B.ShinL, B.FootL, sP, cP],
      [B.ThighR, B.ShinR, B.FootR, sN, cN],
    ];
    legs.forEach(([th, sh, ft, s, c], i) => {
      const a = amp * (i === 1 ? 1 - limp * 0.6 : 1);
      const flex = Math.max(0, c) * lerp(0.7, 1.4, runW) * moveW;
      b[th].rotation.x = s * a + lerp(0.05, 0.22, runW) * moveW;
      b[sh].rotation.x = -(flex + 0.06 + (i === 1 ? limp * 0.25 : 0));
      b[ft].rotation.x = flex * 0.35 - s * a * 0.4;
      if (this.kind === 'brute') b[th].rotation.z = i === 0 ? -0.07 : 0.07;
    });
    if (limp > 0) b[B.FootR].rotation.y = 0.35; // dragged foot

    // ---------------- hips & spine
    const bob = (Math.abs(cP) - 0.5) * lerp(0.035, 0.07, runW) * moveW;
    b[B.Hips].position.y = 0.98 - lerp(0.0, 0.05, runW) * moveW + bob - limp * 0.02 * Math.max(0, sN);
    b[B.Hips].rotation.y = sP * 0.12 * moveW;
    b[B.Hips].rotation.z = cP * 0.05 * moveW + limp * 0.06 * sN;
    const lean = this.kind === 'runner' ? lerp(-0.15, -0.42, runW) : this.kind === 'brute' ? -0.2 : this.kind === 'gunner' ? -0.05 : -0.14;
    b[B.Spine].rotation.x = lean * 0.5 + pitch * 0.5;
    b[B.Spine].rotation.y = -sP * 0.1 * moveW;
    b[B.Spine].rotation.z = roll * 0.5;
    b[B.Chest].rotation.x = lean * 0.5 + pitch * 0.6;
    b[B.Chest].rotation.z = roll * 0.6;
    // idle sway / breathing
    const idle = 1 - moveW;
    b[B.Spine].rotation.z += Math.sin(t * 0.9 + this.armStyle * 9) * 0.04 * idle;
    b[B.Chest].rotation.x += Math.sin(t * 1.6 + this.armStyle * 5) * 0.025;

    // ---------------- head
    this.twitch -= dt;
    if (this.twitch < -0.15 - Math.random() * 3) this.twitch = 0.12;
    const tw = this.twitch > 0 ? (Math.random() - 0.5) * 0.5 : 0;
    b[B.Neck].rotation.x = -lean * 0.6 + 0.05;
    b[B.Head].rotation.x = -0.05 + headK * 0.8 + Math.max(0, -dy) * 0.05;
    b[B.Head].rotation.z = this.headTilt + tw + Math.sin(ph * 0.5) * 0.08 * moveW;
    b[B.Head].rotation.y = tw * 0.6;

    // ---------------- arms
    const armBase = (side: number) => {
      const ua = side < 0 ? B.UpperArmL : B.UpperArmR;
      const fa = side < 0 ? B.ForearmL : B.ForearmR;
      const hd = side < 0 ? B.HandL : B.HandR;
      const swing = side < 0 ? sN : sP;
      const out = side < 0 ? -1 : 1;
      if (this.kind === 'runner' || (this.kind === 'walker' && runW > 0.5)) {
        // sprint: arms pump, or flail back zombie-style
        b[ua].rotation.x = lerp(1.1, swing * 0.9 + 0.1, runW);
        b[ua].rotation.z = out * 0.25;
        b[fa].rotation.x = lerp(0.3, 1.3, runW);
        b[hd].rotation.x = 0.2;
      } else if (this.kind === 'brute') {
        b[ua].rotation.x = swing * 0.3 * moveW + 0.15;
        b[ua].rotation.z = out * 0.32;
        b[fa].rotation.x = 0.35 + Math.max(0, swing) * 0.2;
      } else {
        // classic reaching shamble (some keep one arm dangling)
        const dangle = this.armStyle > 0.7 && side > 0;
        b[ua].rotation.x = dangle ? swing * 0.25 * moveW : 1.2 + swing * 0.12 + Math.sin(t * 1.3 + side) * 0.06;
        b[ua].rotation.z = out * (dangle ? 0.12 : 0.1);
        b[ua].rotation.y = dangle ? 0 : -out * 0.15;
        b[fa].rotation.x = dangle ? 0.1 : 0.3 + Math.sin(t * 2 + side * 2) * 0.08;
        b[hd].rotation.x = dangle ? 0 : -0.3;
      }
    };
    armBase(-1);
    armBase(1);

    // ---------------- gunner: rifle hold / aim
    if (this.kind === 'gunner' && this.rifle) {
      const aim = this.aimBlend;
      const reloading = this.state === 'reload';
      const rp = reloading ? Math.sin(Math.min(1, this.stateT / GUNNER.reloadTime) * Math.PI) : 0;
      b[B.Chest].rotation.x += this.aimPitch * aim * 0.85 + (lean * -0.5) * aim;
      b[B.Spine].rotation.y += 0.15 * aim;
      b[B.Head].rotation.x -= this.aimPitch * aim * 0.2;
      // right arm on the grip, left arm under the handguard
      b[B.UpperArmR].rotation.set(lerp(0.55, 0.95, aim), 0, 0.55, 'XYZ');
      b[B.ForearmR].rotation.set(lerp(1.35, 1.25, aim), 0, -0.45);
      b[B.UpperArmL].rotation.set(lerp(0.9, 1.25, aim) - rp * 0.5, 0, -0.08 + rp * 0.2);
      b[B.ForearmL].rotation.set(lerp(0.85, 0.42, aim) + rp * 0.9, 0, 0.75);
      this.rifle.rotation.x = lerp(-0.5, 0, aim) - rp * 0.4 + this.recoil * 0.08;
      this.rifle.rotation.y = lerp(0.35, 0, aim);
      this.rifle.position.z = -0.42 + this.recoil * 0.04;
    }

    // ---------------- melee attack overlay
    if (this.state === 'attack') {
      const p = this.attackT;
      const w = ZOMBIE.attackWindup;
      let raise: number, slam: number;
      if (p < w) {
        raise = ease(p / w);
        slam = 0;
      } else if (p < w + 0.15) {
        raise = 1 - ease((p - w) / 0.15);
        slam = ease((p - w) / 0.15);
      } else {
        raise = 0;
        slam = 1 - ease((p - w - 0.15) / (1 - w - 0.15));
      }
      const big = this.kind === 'brute' ? 1.25 : 1;
      for (const side of [-1, 1]) {
        if (this.kind === 'runner' && side < 0) continue; // runners swipe one-handed
        const ua = side < 0 ? B.UpperArmL : B.UpperArmR;
        const fa = side < 0 ? B.ForearmL : B.ForearmR;
        b[ua].rotation.x = lerp(b[ua].rotation.x, 2.5 * big, raise) * (1 - slam) + slam * 0.9;
        b[ua].rotation.z += (side < 0 ? -1 : 1) * raise * 0.2;
        b[fa].rotation.x = lerp(b[fa].rotation.x, 0.9, raise) * (1 - slam) + slam * 0.25;
      }
      b[B.Spine].rotation.x += raise * 0.18 - slam * 0.35 * big;
      b[B.Chest].rotation.x += raise * 0.12 - slam * 0.25 * big;
      b[B.Hips].position.y -= slam * 0.05;
      this.jawTarget = 1;
    }

    // ---------------- jaw
    if (this.groanTimer < 0.6 && this.groanTimer > 0) this.jawTarget = 0.7;
    this.jawTarget = Math.max(0, this.jawTarget - dt * 1.5);
    this.jaw = lerp(this.jaw, this.jawTarget, 1 - Math.exp(-12 * dt));
    b[B.Jaw].rotation.x = this.jaw * 0.45 + Math.sin(t * 7 + this.armStyle * 20) * 0.03;
  }

  private animateDeath(dt: number): void {
    const b = this.bones;
    const t = this.deathAge;
    const dir = this.deathDir;
    const fall = ease(Math.min(1, t / 0.75));
    const settle = Math.max(0, Math.sin(Math.min(1, (t - 0.75) / 0.25) * Math.PI)) * 0.04;
    for (let i = 0; i < BONE_COUNT; i++) {
      // ease every joint toward its death pose for a soft, ragdoll-ish collapse
      const r = b[i].rotation;
      r.x *= 1 - Math.min(1, dt * 6);
      r.y *= 1 - Math.min(1, dt * 6);
      r.z *= 1 - Math.min(1, dt * 6);
    }
    if (this.deathStyle === 2) {
      // knees buckle first, then topple forward
      const buckle = ease(Math.min(1, t / 0.35));
      const topple = ease(Math.min(1, Math.max(0, t - 0.25) / 0.6));
      b[B.Hips].position.y = lerp(0.98, 0.5, buckle) - topple * 0.32 + settle;
      b[B.Hips].rotation.x = -topple * 1.45;
      for (const [th, sh] of [[B.ThighL, B.ShinL], [B.ThighR, B.ShinR]]) {
        b[th].rotation.x = lerp(0, 1.5, buckle) - topple * 0.3;
        b[sh].rotation.x = lerp(0, -2.0, buckle) + topple * 0.8;
      }
      b[B.Spine].rotation.x = -0.25 * buckle;
      b[B.Head].rotation.y = 0.9 * topple;
      b[B.UpperArmL].rotation.x = 0.4 + topple * 1.8;
      b[B.UpperArmR].rotation.x = 0.2 + topple * 2.4;
      b[B.UpperArmL].rotation.z = -0.4 * topple;
      b[B.UpperArmR].rotation.z = 0.6 * topple;
    } else {
      // fall backwards (dir = 1) or forwards (dir = -1)
      b[B.Hips].rotation.x = dir * fall * 1.48;
      b[B.Hips].position.y = lerp(0.98, 0.17, fall) + settle;
      b[B.Hips].rotation.z = fall * 0.15 * dir;
      b[B.Spine].rotation.x = dir * fall * 0.1;
      b[B.Head].rotation.x = dir * fall * 0.3;
      b[B.Head].rotation.y = fall * 0.8;
      b[B.ThighL].rotation.x = fall * 0.25;
      b[B.ShinL].rotation.x = -fall * 0.6;
      b[B.ThighR].rotation.x = -fall * 0.05;
      b[B.ThighR].rotation.z = fall * 0.15;
      b[B.ShinR].rotation.x = -fall * 0.15;
      b[B.UpperArmL].rotation.z = -fall * 1.3;
      b[B.UpperArmR].rotation.z = fall * 1.1;
      b[B.UpperArmL].rotation.x = fall * (dir > 0 ? 0.4 : 2.6);
      b[B.UpperArmR].rotation.x = fall * (dir > 0 ? 1.8 : 2.9);
      b[B.ForearmL].rotation.x = fall * 0.6;
      b[B.ForearmR].rotation.x = fall * 0.2;
    }
    b[B.Jaw].rotation.x = 0.5;
    if (this.rifle) {
      this.rifle.rotation.x = -fall * 0.8;
      this.rifle.rotation.z = fall * 1.2;
    }
  }

  /** Approximate ray test against the zombie's bounding cylinder (cheap reject before hitbox raycasts). */
  rayNear(origin: THREE.Vector3, dir: THREE.Vector3, maxT: number): boolean {
    _v.set(this.position.x, this.position.y + 0.9, this.position.z).sub(origin);
    const t = Math.max(0, Math.min(maxT, _v.dot(dir)));
    _v2.copy(origin).addScaledVector(dir, t);
    _v2.y -= this.position.y + 0.9;
    const dxz = Math.hypot(_v2.x - this.position.x, _v2.z - this.position.z);
    return dxz < this.radius && Math.abs(_v2.y) < 1.4;
  }

  dispose(): void {
    // geometry and materials are shared — only the skeleton is per instance
    this.mesh.skeleton.dispose();
  }
}
