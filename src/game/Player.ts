import * as THREE from 'three';
import { PLAYER } from '../config';
import type { Input } from '../core/Input';
import type { Arena } from './Arena';

/** First-person controller: mouse look, WASD movement, health. */
export class Player {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  /** Extra pitch from weapon recoil, recovers over time. */
  recoilPitch = 0;
  health: number = PLAYER.maxHealth;
  alive = true;
  sprinting = false;
  /** 0..1 — how fast we're moving relative to sprint speed. */
  moveFactor = 0;
  /** Accumulated distance for view bob. */
  bobPhase = 0;
  private hurtTimer = 0;
  private shake = 0;

  onDamaged: (amount: number, from: THREE.Vector3) => void = () => {};
  onDeath: () => void = () => {};

  constructor(private camera: THREE.PerspectiveCamera, private arena: Arena) {
    this.reset();
  }

  reset(): void {
    this.position.copy(this.arena.playerStart);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.recoilPitch = 0;
    this.health = PLAYER.maxHealth;
    this.alive = true;
    this.hurtTimer = 0;
    this.shake = 0;
    this.syncCamera(0);
  }

  update(dt: number, input: Input): void {
    if (!this.alive) {
      // Slump down on death.
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 0.4, dt * 3);
      this.camera.rotation.z = THREE.MathUtils.lerp(this.camera.rotation.z, 0.5, dt * 3);
      return;
    }

    this.hurtTimer = Math.max(0, this.hurtTimer - dt);

    // --- Look
    this.yaw -= input.mouseDX * PLAYER.mouseSensitivity;
    this.pitch -= input.mouseDY * PLAYER.mouseSensitivity;
    const lim = Math.PI / 2 - 0.01;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -lim, lim);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 7, dt);

    // --- Move (relative to yaw only, so looking up doesn't slow you)
    const fwd = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const strafe = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const wish = new THREE.Vector3(strafe, 0, -fwd);
    if (wish.lengthSq() > 0) wish.normalize();
    wish.applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw);

    this.sprinting = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    this.sprinting &&= fwd > 0;
    const speed = this.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
    const target = wish.multiplyScalar(speed);

    // Exponential smoothing gives quick, non-floaty accel/decel.
    const k = 1 - Math.exp(-PLAYER.acceleration * dt);
    this.velocity.x += (target.x - this.velocity.x) * k;
    this.velocity.z += (target.z - this.velocity.z) * k;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    const before = this.position.clone();
    this.arena.resolveCircle(this.position, PLAYER.radius);
    // Kill velocity into walls so we slide instead of "sticking".
    if (dt > 0) {
      this.velocity.x += (this.position.x - before.x) / dt * 0.9;
      this.velocity.z += (this.position.z - before.z) / dt * 0.9;
    }

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.moveFactor = Math.min(1, horizSpeed / PLAYER.sprintSpeed);
    this.bobPhase += horizSpeed * dt;

    this.syncCamera(dt);
  }

  private syncCamera(dt: number): void {
    const cam = this.camera;
    const bob = Math.sin(this.bobPhase * 1.6) * 0.035 * Math.min(1, this.moveFactor * 1.6);
    cam.position.set(this.position.x, PLAYER.eyeHeight + bob, this.position.z);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const s = this.shake * this.shake * 0.05;
    cam.rotation.order = 'YXZ';
    cam.rotation.set(
      this.pitch + this.recoilPitch + (Math.random() - 0.5) * s,
      this.yaw + (Math.random() - 0.5) * s,
      (Math.random() - 0.5) * s,
    );
  }

  addRecoil(amount: number): void {
    this.recoilPitch += amount;
    // Permanent drift so sustained fire climbs (like CS spray), but gently.
    this.pitch = Math.min(Math.PI / 2 - 0.01, this.pitch + amount * 0.25);
  }

  takeDamage(amount: number, from: THREE.Vector3): void {
    if (!this.alive || this.hurtTimer > 0) return;
    this.hurtTimer = PLAYER.hurtCooldown;
    this.health = Math.max(0, this.health - amount);
    this.shake = Math.min(1, this.shake + 0.6);
    // Small knockback away from attacker.
    const push = this.position.clone().sub(from).setY(0);
    if (push.lengthSq() > 0) this.velocity.add(push.normalize().multiplyScalar(4));
    this.onDamaged(amount, from);
    if (this.health <= 0) {
      this.alive = false;
      this.onDeath();
    }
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
