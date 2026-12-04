import * as THREE from 'three';
import { PLAYER } from '../config';
import type { Input } from '../core/Input';
import type { Arena } from './Arena';

export interface MoveOpts {
  /** Mouse sensitivity multiplier (lower while aiming down sights). */
  sensScale: number;
  /** Movement speed multiplier (lower while aiming). */
  speedScale: number;
  /** Sprinting allowed (false while aiming / reloading heavy weapons). */
  canSprint: boolean;
}

/** First-person controller: mouse look, WASD + jump with gravity on a multi-level map, health. */
export class Player {
  /** Feet position. */
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  /** Extra pitch from weapon recoil, recovers over time. */
  recoilPitch = 0;
  recoilYaw = 0;
  health: number = PLAYER.maxHealth;
  alive = true;
  sprinting = false;
  onGround = true;
  /** 0..1 — how fast we're moving relative to sprint speed. */
  moveFactor = 0;
  /** Accumulated distance for view bob. */
  bobPhase = 0;
  /** Smoothed eye height (absorbs stair steps). */
  private eyeY = PLAYER.eyeHeight;
  private hurtTimer = 0;
  private shake = 0;
  private landKick = 0;
  private airTime = 0;
  /** Last position where the player stood on walkable ground (used by AI targeting). */
  readonly lastGrounded = new THREE.Vector3();

  onDamaged: (amount: number, from: THREE.Vector3) => void = () => {};
  onDeath: () => void = () => {};
  onLand: (impact: number) => void = () => {};
  onJump: () => void = () => {};

  constructor(private camera: THREE.PerspectiveCamera, private arena: Arena) {
    this.reset();
  }

  reset(): void {
    this.position.copy(this.arena.playerStart);
    this.lastGrounded.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.health = PLAYER.maxHealth;
    this.alive = true;
    this.onGround = true;
    this.hurtTimer = 0;
    this.shake = 0;
    this.landKick = 0;
    this.eyeY = this.position.y + PLAYER.eyeHeight;
    this.syncCamera(0);
  }

  update(dt: number, input: Input, opts: MoveOpts): void {
    if (!this.alive) {
      // Slump down on death.
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, this.position.y + 0.4, dt * 3);
      this.camera.rotation.z = THREE.MathUtils.lerp(this.camera.rotation.z, 0.5, dt * 3);
      return;
    }
    const world = this.arena.world;
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);

    // --- Look
    const sens = PLAYER.mouseSensitivity * opts.sensScale;
    this.yaw -= input.mouseDX * sens;
    this.pitch -= input.mouseDY * sens;
    const lim = Math.PI / 2 - 0.01;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -lim, lim);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 6, dt);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, 6, dt);

    // --- Move (relative to yaw only, so looking up doesn't slow you)
    const fwd = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const strafe = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const wish = new THREE.Vector3(strafe, 0, -fwd);
    if (wish.lengthSq() > 0) wish.normalize();
    wish.applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw);

    this.sprinting = opts.canSprint && fwd > 0 && (input.isDown('ShiftLeft') || input.isDown('ShiftRight'));
    const speed = (this.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed) * opts.speedScale;
    const target = wish.multiplyScalar(speed);

    // Exponential smoothing gives quick, non-floaty accel/decel; reduced control in the air.
    const accel = this.onGround ? PLAYER.acceleration : PLAYER.acceleration * 0.25;
    const k = 1 - Math.exp(-accel * dt);
    this.velocity.x += (target.x - this.velocity.x) * k;
    this.velocity.z += (target.z - this.velocity.z) * k;

    // --- Jump / gravity
    if (this.onGround && input.wasPressed('Space')) {
      this.velocity.y = PLAYER.jumpSpeed;
      this.onGround = false;
      this.onJump();
    }
    if (!this.onGround) this.velocity.y -= PLAYER.gravity * dt;

    const before = this.position.clone();
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    world.resolveCircle(this.position, PLAYER.radius, PLAYER.height);
    if (dt > 0) {
      // Kill velocity into walls so we slide instead of "sticking".
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, (this.position.x - before.x) / dt, 0.9);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, (this.position.z - before.z) / dt, 0.9);
    }

    // vertical
    const wasGround = this.onGround;
    const ground = world.groundHeight(this.position.x, this.position.z, this.position.y);
    if (this.onGround) {
      if (ground >= this.position.y - 0.5) {
        // walk up steps / follow ramps down
        this.position.y = ground;
        this.velocity.y = 0;
      } else {
        this.onGround = false;
        this.velocity.y = 0;
      }
    }
    if (!this.onGround) {
      this.position.y += this.velocity.y * dt;
      const ceil = world.ceilingHeight(this.position.x, this.position.z, before.y);
      if (this.position.y + PLAYER.height > ceil && this.velocity.y > 0) {
        this.position.y = ceil - PLAYER.height;
        this.velocity.y = 0;
      }
      const g = world.groundHeight(this.position.x, this.position.z, Math.max(this.position.y, before.y));
      if (this.position.y <= g) {
        this.position.y = g;
        const impact = -this.velocity.y;
        this.velocity.y = 0;
        this.onGround = true;
        if (!wasGround && this.airTime > 0.15) {
          this.landKick = Math.min(1, impact / 12);
          this.onLand(impact);
        }
      }
    }
    this.airTime = this.onGround ? 0 : this.airTime + dt;
    if (this.onGround) this.lastGrounded.copy(this.position);

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.moveFactor = Math.min(1, horizSpeed / PLAYER.sprintSpeed);
    if (this.onGround) this.bobPhase += horizSpeed * dt;

    this.syncCamera(dt);
  }

  private syncCamera(dt: number): void {
    const cam = this.camera;
    const targetEye = this.position.y + PLAYER.eyeHeight;
    // fast follow when stepping up, instant when falling
    this.eyeY = targetEye < this.eyeY - 1 ? targetEye : THREE.MathUtils.damp(this.eyeY, targetEye, 18, dt);
    this.landKick = Math.max(0, this.landKick - dt * 4);
    const bob = Math.sin(this.bobPhase * 1.6) * 0.035 * Math.min(1, this.moveFactor * 1.6);
    cam.position.set(this.position.x, this.eyeY + bob - this.landKick * 0.12, this.position.z);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const s = this.shake * this.shake * 0.05;
    cam.rotation.order = 'YXZ';
    cam.rotation.set(
      this.pitch + this.recoilPitch + (Math.random() - 0.5) * s - this.landKick * 0.03,
      this.yaw + this.recoilYaw + (Math.random() - 0.5) * s,
      (Math.random() - 0.5) * s,
    );
  }

  /** Recoil kick: vertical climb with a little horizontal wander. */
  addRecoil(pitch: number, yaw: number): void {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
    // Permanent drift so sustained fire climbs (like CS spray), but gently.
    this.pitch = Math.min(Math.PI / 2 - 0.01, this.pitch + pitch * 0.22);
  }

  /** Eye position in world space. */
  get eye(): THREE.Vector3 {
    return this.camera.position;
  }

  takeDamage(amount: number, from: THREE.Vector3, ranged = false): boolean {
    if (!this.alive) return false;
    if (!ranged && this.hurtTimer > 0) return false;
    if (!ranged) this.hurtTimer = PLAYER.hurtCooldown;
    this.health = Math.max(0, this.health - amount);
    this.shake = Math.min(1, this.shake + (ranged ? 0.25 : 0.6));
    if (!ranged) {
      // Small knockback away from attacker.
      const push = this.position.clone().sub(from).setY(0);
      if (push.lengthSq() > 0) this.velocity.add(push.normalize().multiplyScalar(4));
    }
    this.onDamaged(amount, from);
    if (this.health <= 0) {
      this.alive = false;
      this.onDeath();
    }
    return true;
  }

  heal(amount: number): number {
    const before = this.health;
    this.health = Math.min(PLAYER.maxHealth, this.health + amount);
    return this.health - before;
  }

  get needsHealth(): boolean {
    return this.health < PLAYER.maxHealth;
  }
}
