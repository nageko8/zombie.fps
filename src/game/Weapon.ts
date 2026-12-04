import * as THREE from 'three';
import { WEAPONS, type WeaponDef } from '../config';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { normalMap, texture } from './Textures';
import { buildGun, type GunBuild } from './weapons/Models';

/** Stat modifiers granted by score upgrades; stack multiplicatively. */
export interface WeaponMods {
  damage: number;
  fireRate: number;
  magazine: number;
  reload: number;
  /** Red-dot optics fitted to every gun. */
  optic: boolean;
}

export interface WeaponStats extends WeaponDef {
  /** Effective seconds between shots. */
  interval: number;
}

export interface Shot {
  stats: WeaponStats;
  /** Cone half-angle (radians) for this shot. */
  spread: number;
  /** 0..1 aim-down-sights blend at the moment of firing. */
  ads: number;
}

interface AmmoState {
  mag: number;
  reserve: number;
}

interface Casing {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
}

export function defaultMods(): WeaponMods {
  return { damage: 1, fireRate: 1, magazine: 1, reload: 1, optic: false };
}

const HIP_FOV = 56;
const ADS_VIEW_FOV = 40;
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Per-model viewmodel placement. hipGrip = where the firing hand sits in camera space at the hip. */
const PLACEMENT: Record<WeaponDef['model'], { hipGrip: THREE.Vector3; relief: number; reliefOptic: number }> = {
  pistol: { hipGrip: new THREE.Vector3(0.16, -0.19, -0.47), relief: 0.5, reliefOptic: 0.46 },
  smg: { hipGrip: new THREE.Vector3(0.15, -0.2, -0.3), relief: 0.15, reliefOptic: 0.17 },
  rifle: { hipGrip: new THREE.Vector3(0.16, -0.21, -0.33), relief: 0.12, reliefOptic: 0.2 },
  shotgun: { hipGrip: new THREE.Vector3(0.16, -0.21, -0.32), relief: 0.17, reliefOptic: 0.19 },
};

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const SHOULDER_R = new THREE.Vector3(0.22, -0.42, 0.14);
const SHOULDER_L = new THREE.Vector3(-0.28, -0.52, 0.06);
const ELBOW_R = new THREE.Vector3(0.06, -0.12, 0);
const ELBOW_L = new THREE.Vector3(-0.08, -0.12, 0);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Owns weapon state (ammo, timers, reload, aiming) and the first-person
 * viewmodel (gun + gloved hands). Hit resolution is done by the caller.
 */
export class WeaponSystem {
  readonly viewScene = new THREE.Scene();
  readonly viewCamera: THREE.PerspectiveCamera;
  current: WeaponDef = WEAPONS.pistol;
  mods: WeaponMods = defaultMods();
  private ammo = new Map<string, AmmoState>();

  private cooldown = 0;
  reloading = false;
  reloadProgress = 0;
  private reloadDuration = 1;
  private triggerHeld = false;
  /** Grows with sustained fire, shrinks over time. */
  bloom = 0;
  /** Raw 0..1 aim-down-sights progress (linear in time). */
  private aim = 0;
  /** Eased aim blend used by everything visible. */
  ads = 0;

  // viewmodel
  private rig = new THREE.Group();
  private build!: GunBuild;
  private gunPivot = new THREE.Group();
  private magRest = new THREE.Vector3();
  private actionRest = new THREE.Vector3();
  private handR = new THREE.Group();
  private handL = new THREE.Group();
  private armR: THREE.Mesh[] = [];
  private armL: THREE.Mesh[] = [];
  private flash: THREE.Sprite;
  private flashLight = new THREE.PointLight('#ffb35a', 0, 1.6, 2);
  private flashTimer = 0;
  private kick = 0;
  private kickYaw = 0;
  private pump = 0;
  private equipTimer = 0;
  private swayX = 0;
  private swayY = 0;
  private sprintBlend = 0;
  private casings: Casing[] = [];
  private casingIdx = 0;
  private builtKey = '';
  private elbow = new THREE.Vector3();

  onEmpty: () => void = () => {};
  onReloadStart: (duration: number) => void = () => {};

  constructor(aspect: number) {
    this.viewCamera = new THREE.PerspectiveCamera(HIP_FOV, aspect, 0.01, 10);
    this.viewScene.add(new THREE.HemisphereLight('#fff2dc', '#5a4a36', 1.1));
    const key = new THREE.DirectionalLight('#ffe8c0', 2.4);
    key.position.set(1.5, 2.5, 1);
    this.viewScene.add(key);
    const rim = new THREE.DirectionalLight('#9fb8d8', 0.8);
    rim.position.set(-2, 0.5, -1.5);
    this.viewScene.add(rim);
    this.viewScene.add(this.rig, this.flashLight);
    this.rig.add(this.gunPivot);

    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: texture('muzzle'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }),
    );
    this.flash.visible = false;

    this.buildArms();
    const brass = new THREE.MeshStandardMaterial({ color: '#c99a45', metalness: 0.9, roughness: 0.3 });
    const casingGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.02, 8);
    for (let i = 0; i < 10; i++) {
      const mesh = new THREE.Mesh(casingGeo, brass);
      mesh.visible = false;
      this.viewScene.add(mesh);
      this.casings.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }
  }

  reset(weaponId: string): void {
    this.ammo.clear();
    this.mods = defaultMods();
    this.aim = this.ads = 0;
    this.builtKey = '';
    this.equip(weaponId, true);
  }

  // ------------------------------------------------------------ stats & ammo

  stats(): WeaponStats {
    const d = this.current;
    const rpm = d.rpm * this.mods.fireRate;
    return {
      ...d,
      damage: d.damage * this.mods.damage,
      rpm,
      magSize: Math.round(d.magSize * this.mods.magazine),
      reloadTime: d.reloadTime * this.mods.reload,
      // optics tighten aimed fire and zoom a little further
      adsSpread: d.adsSpread * (this.mods.optic ? 0.75 : 1),
      adsFov: d.adsFov - (this.mods.optic ? 6 : 0),
      // a muzzle brake (fire-rate upgrade) tames recoil
      recoil: d.recoil * (this.mods.fireRate > 1 ? 0.82 : 1),
      interval: 60 / rpm,
    };
  }

  private state(): AmmoState {
    let s = this.ammo.get(this.current.id);
    if (!s) {
      s = { mag: this.stats().magSize, reserve: this.current.startReserve };
      this.ammo.set(this.current.id, s);
    }
    return s;
  }

  get mag(): number {
    return this.state().mag;
  }
  get reserve(): number {
    return this.state().reserve;
  }

  /** Called when magazine upgrades change capacity: top up to new size for free. */
  refreshMagazine(): void {
    const s = this.state();
    s.mag = this.stats().magSize;
    this.rebuild();
  }

  addAmmo(amount: number): number {
    const s = this.state();
    const before = s.reserve;
    s.reserve = Math.min(this.current.maxReserve, s.reserve + amount);
    return s.reserve - before;
  }

  get ammoFull(): boolean {
    return this.state().reserve >= this.current.maxReserve;
  }

  /** Tracer colour reflects ammunition upgrades. */
  get tracerColor(): number {
    const d = this.mods.damage;
    return d >= 1.6 ? 0xff7a3a : d >= 1.2 ? 0xffc060 : 0xffe9a8;
  }

  equip(weaponId: string, fresh = false): void {
    const def = WEAPONS[weaponId];
    if (!def) throw new Error(`Unknown weapon ${weaponId}`);
    this.current = def;
    if (fresh || !this.ammo.has(def.id)) {
      this.ammo.set(def.id, { mag: this.stats().magSize, reserve: def.startReserve });
    }
    this.reloading = false;
    this.reloadProgress = 0;
    this.cooldown = 0.35;
    this.equipTimer = 0.45;
    this.bloom = 0;
    this.aim = Math.min(this.aim, 0.2);
    this.rebuild();
  }

  /** Rebuild the gun mesh when the weapon or its attachments change. */
  rebuild(): void {
    const att = { optic: this.mods.optic, extMag: this.mods.magazine > 1, brake: this.mods.fireRate > 1 };
    const key = `${this.current.model}|${att.optic}|${att.extMag}|${att.brake}`;
    if (key === this.builtKey) return;
    this.builtKey = key;
    if (this.build) {
      this.gunPivot.remove(this.build.group);
      this.build.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    this.build = buildGun(this.current.model, att);
    this.gunPivot.add(this.build.group);
    this.magRest.copy(this.build.mag.position);
    if (this.build.action) this.actionRest.copy(this.build.action.position);
    this.build.muzzle.add(this.flash);
    this.flash.scale.setScalar(this.current.model === 'pistol' ? 0.09 : this.current.model === 'shotgun' ? 0.2 : 0.15);
    this.handR.position.copy(this.build.grip);
    this.handL.position.copy(this.build.support);
    this.build.group.add(this.handR, this.handL);
    // pistol: support hand wraps the firing hand; long guns: fingers curl around the handguard
    if (this.current.model === 'pistol') this.handL.rotation.set(-0.35, 0.15, 0.15);
    else this.handL.rotation.set(-1.25, 0, -0.5);
    this.handR.rotation.set(-0.25, 0, 0);
  }

  // ------------------------------------------------------------ hands

  private buildArms(): void {
    const leather = new THREE.MeshStandardMaterial({ color: '#2b2722', roughness: 0.7, metalness: 0.05, map: texture('fabric'), normalMap: normalMap('fabric', 0.8) });
    const knuckle = new THREE.MeshStandardMaterial({ color: '#45403a', roughness: 0.8 });
    const sleeve = new THREE.MeshStandardMaterial({ color: '#57583c', roughness: 0.92, map: texture('fabric'), normalMap: normalMap('fabric', 1.4) });
    const cuff = new THREE.MeshStandardMaterial({ color: '#4a4a34', roughness: 0.95 });
    const skin = new THREE.MeshStandardMaterial({ color: '#b98a6a', roughness: 0.6 });

    // Gloved fist modelled around a grip: Y runs along the grip, -Z is forward.
    // The left hand reuses the same parts mirrored (negative X scale).
    const backGeo = new RoundedBoxGeometry(0.024, 0.088, 0.078, 2, 0.01);
    const fingerGeo = new THREE.TorusGeometry(0.025, 0.0088, 6, 12, Math.PI * 1.15).rotateX(-Math.PI / 2).rotateY(-0.1);
    const knuckleGeo = new THREE.SphereGeometry(0.0095, 8, 6);
    const thumbGeo = new THREE.CapsuleGeometry(0.0095, 0.038, 3, 8);
    const wristGeo = new THREE.CylinderGeometry(0.022, 0.025, 0.04, 10);
    const hand = (g: THREE.Group) => {
      const back = new THREE.Mesh(backGeo, leather);
      back.position.set(0.027, -0.004, 0.008);
      g.add(back);
      for (let i = 0; i < 4; i++) {
        const y = 0.027 - i * 0.0185;
        const f = new THREE.Mesh(fingerGeo, leather);
        f.position.set(0, y, 0);
        f.scale.set(1.05, 1, 1.1 - i * 0.04);
        g.add(f);
        const k = new THREE.Mesh(knuckleGeo, knuckle);
        k.position.set(0.026, y, -0.022);
        g.add(k);
      }
      const thumb = new THREE.Mesh(thumbGeo, leather);
      thumb.rotation.set(-1.15, 0, 0.25);
      thumb.position.set(-0.02, 0.034, -0.008);
      g.add(thumb);
      const wrist = new THREE.Mesh(wristGeo, skin);
      wrist.position.set(0.02, -0.052, 0.03);
      wrist.rotation.x = 0.55;
      g.add(wrist);
    };
    hand(this.handR);
    hand(this.handL);
    this.handL.scale.x = -1;

    const mkArm = (list: THREE.Mesh[]) => {
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.04, 1, 12), sleeve);
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.035, 12), cuff);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.052, 1, 12), sleeve);
      list.push(fore, c, upper);
      this.viewScene.add(fore, c, upper);
    };
    mkArm(this.armR);
    mkArm(this.armL);
  }

  /** Orient a cylinder (unit height along Y) between two camera-space points. */
  private static span(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, len?: number): void {
    _v2.subVectors(b, a);
    const l = len ?? _v2.length();
    _v2.normalize();
    m.position.copy(a).addScaledVector(_v2, l / 2);
    m.quaternion.setFromUnitVectors(UP, _v2);
    if (len === undefined) m.scale.set(1, l, 1);
  }

  private placeArm(hand: THREE.Group, arm: THREE.Mesh[], shoulder: THREE.Vector3, elbowOut: THREE.Vector3): void {
    hand.updateWorldMatrix(true, false);
    const wrist = hand.localToWorld(_v.set(0.02, -0.06, 0.04)); // hand-local (mirrored for the left)
    // forearm reaches back toward an elbow that sits below/outside the line to the shoulder
    const elbow = this.elbow.lerpVectors(wrist, shoulder, 0.5).add(elbowOut);
    _v2.subVectors(elbow, wrist).normalize();
    elbow.copy(wrist).addScaledVector(_v2, 0.27);
    WeaponSystem.span(arm[0], wrist, elbow);
    arm[1].position.copy(wrist).addScaledVector(_v2, 0.015);
    arm[1].quaternion.copy(arm[0].quaternion);
    WeaponSystem.span(arm[2], elbow, shoulder);
  }

  // ------------------------------------------------------------ actions

  startReload(): boolean {
    const s = this.state();
    const st = this.stats();
    if (this.reloading || s.mag >= st.magSize || s.reserve <= 0) return false;
    this.reloading = true;
    this.reloadProgress = 0;
    this.reloadDuration = st.reloadTime;
    this.onReloadStart(st.reloadTime);
    return true;
  }

  /** Whether the player is currently able to aim (used to block sprinting). */
  get aiming(): boolean {
    return this.aim > 0.05;
  }

  /**
   * Advance timers and fire if the trigger allows it.
   * Returns a Shot when a round was fired this frame.
   */
  update(dt: number, triggerDown: boolean, aimHeld: boolean, moveFactor: number, sprinting: boolean, airborne: boolean): Shot | null {
    this.cooldown -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.5);
    this.equipTimer = Math.max(0, this.equipTimer - dt);
    const st = this.stats();
    const s = this.state();

    // aim: hold RMB; reloading lowers the sights, sprinting cancels
    const wantAim = aimHeld && !sprinting && this.equipTimer <= 0.2;
    const rate = 1 / Math.max(0.05, st.adsTime);
    const target = wantAim ? (this.reloading ? 0.35 : 1) : 0;
    if (this.aim < target) this.aim = Math.min(target, this.aim + rate * dt);
    else this.aim = Math.max(target, this.aim - rate * 1.2 * dt);
    this.ads = ease(this.aim);

    if (this.reloading) {
      this.reloadProgress += dt / this.reloadDuration;
      if (this.reloadProgress >= 1) {
        const need = st.magSize - s.mag;
        const take = Math.min(need, s.reserve);
        s.mag += take;
        s.reserve -= take;
        this.reloading = false;
        this.reloadProgress = 0;
      }
    }

    let shot: Shot | null = null;
    const wantsFire = triggerDown && (st.fireMode === 'auto' || !this.triggerHeld);
    if (wantsFire && this.cooldown <= 0 && !this.reloading && this.equipTimer <= 0) {
      if (s.mag > 0) {
        s.mag--;
        this.cooldown = st.interval;
        const spread = this.spreadFor(st, moveFactor, sprinting, airborne);
        this.bloom = Math.min(3, this.bloom + (0.6 - this.ads * 0.25));
        shot = { stats: st, spread, ads: this.ads };
        this.kick = 1;
        this.kickYaw = (Math.random() - 0.5) * 2;
        this.pump = st.model === 'shotgun' ? 1 : 0;
        this.flashTimer = 0.05;
        this.flash.material.rotation = Math.random() * Math.PI * 2;
        if (st.model !== 'shotgun') this.ejectCasing();
        if (s.mag === 0) this.startReload();
      } else if (!this.triggerHeld) {
        this.onEmpty();
        if (!this.startReload()) this.cooldown = 0.25;
      }
    }
    this.triggerHeld = triggerDown;
    return shot;
  }

  private spreadFor(st: WeaponDef, moveFactor: number, sprinting: boolean, airborne: boolean): number {
    const aimMul = THREE.MathUtils.lerp(1, st.adsSpread, this.ads);
    const move = st.moveSpread * moveFactor * THREE.MathUtils.lerp(1, 0.55, this.ads) + (sprinting ? st.moveSpread : 0) + (airborne ? st.moveSpread * 1.5 : 0);
    return (st.spread + this.bloom * st.spread * 2) * aimMul + move;
  }

  /** Current crosshair spread (radians) for HUD. */
  displaySpread(moveFactor: number, sprinting: boolean, airborne: boolean): number {
    return this.spreadFor(this.stats(), moveFactor, sprinting, airborne);
  }

  private ejectCasing(): void {
    const c = this.casings[this.casingIdx++ % this.casings.length];
    this.build.group.updateWorldMatrix(true, false);
    const port = this.current.model === 'pistol' ? _v.set(0.014, 0.025, -0.1) : _v.set(0.022, 0.03, -0.12);
    this.build.group.localToWorld(port);
    c.mesh.position.copy(port);
    c.mesh.visible = true;
    c.vel.set(0.9 + Math.random() * 0.5, 0.9 + Math.random() * 0.4, 0.2 + Math.random() * 0.2);
    c.spin.set(Math.random() * 20, Math.random() * 20, 15);
    c.life = 0.6;
  }

  // ------------------------------------------------------------ viewmodel

  /** Animate the viewmodel. Called every frame after update(). */
  animate(dt: number, mouseDX: number, mouseDY: number, bobPhase: number, moveFactor: number, sprinting: boolean): void {
    const b = this.build;
    const st = this.current;
    const ads = this.ads;
    const hipK = 1 - ads;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.pump = Math.max(0, this.pump - dt * 2.2);
    this.sprintBlend = THREE.MathUtils.damp(this.sprintBlend, sprinting ? 1 : 0, 10, dt);

    // sway: inertia against mouse motion, far smaller when aimed
    const swayK = THREE.MathUtils.lerp(1, 0.12, ads);
    this.swayX = THREE.MathUtils.damp(this.swayX, THREE.MathUtils.clamp(-mouseDX * 0.0005, -0.035, 0.035) * swayK, 9, dt);
    this.swayY = THREE.MathUtils.damp(this.swayY, THREE.MathUtils.clamp(mouseDY * 0.0005, -0.035, 0.035) * swayK, 9, dt);

    const bobAmt = Math.min(1, moveFactor * 1.5) * THREE.MathUtils.lerp(1, 0.18, ads);
    const bobX = Math.cos(bobPhase * 0.8) * 0.011 * bobAmt;
    const bobY = Math.abs(Math.sin(bobPhase * 0.8)) * 0.011 * bobAmt;
    const t = performance.now() * 0.001;
    const breathe = Math.sin(t * 1.4) * 0.0025 * THREE.MathUtils.lerp(1, 0.2, ads);

    // gun position: hip pose → sights on the camera axis
    const pl = PLACEMENT[st.model];
    const hipX = pl.hipGrip.x - b.grip.x;
    const hipY = pl.hipGrip.y - b.grip.y;
    const hipZ = pl.hipGrip.z - b.grip.z;
    const relief = this.mods.optic ? pl.reliefOptic : pl.relief;
    const adsX = 0;
    const adsY = -b.sightY;
    const adsZ = -relief - b.sightZ;
    const arc = Math.sin(ads * Math.PI) * 0.012; // slight dip mid-transition reads as a deliberate raise
    const gx = THREE.MathUtils.lerp(hipX, adsX, ads);
    const gy = THREE.MathUtils.lerp(hipY, adsY, ads) - arc;
    const gz = THREE.MathUtils.lerp(hipZ, adsZ, ads);

    // reload animation
    let reloadDip = 0;
    let reloadRoll = 0;
    let reloadPitch = 0;
    b.mag.position.copy(this.magRest);
    b.mag.rotation.set(0, 0, 0);
    if (b.action) b.action.position.copy(this.actionRest);
    const supportTarget = _v.copy(b.support);
    if (this.reloading) {
      const p = this.reloadProgress;
      const env = Math.sin(Math.min(1, p) * Math.PI);
      reloadDip = env * 0.05;
      if (st.model === 'shotgun') {
        // tilt to show the loading port; support hand feeds shells repeatedly
        reloadRoll = env * 0.5;
        reloadPitch = env * 0.15;
        const cyc = (p * 5) % 1;
        const feed = Math.sin(cyc * Math.PI);
        b.mag.position.set(this.magRest.x, this.magRest.y - 0.07 + feed * 0.06, this.magRest.z + 0.03 - feed * 0.02);
        b.mag.visible = p > 0.08 && p < 0.92;
        supportTarget.set(this.magRest.x - 0.01, -0.07 + feed * 0.04, -0.1);
        supportTarget.lerp(b.support, 1 - env);
      } else {
        reloadRoll = env * 0.55;
        reloadPitch = env * 0.2;
        const out = p < 0.5 ? ease(p / 0.22) : 1 - ease((p - 0.5) / 0.28);
        b.mag.position.y -= out * 0.22;
        b.mag.position.z += out * 0.03;
        b.mag.rotation.x = out * 0.3;
        // support hand drops away to fetch a fresh mag, then seats it
        const magZ = st.model === 'pistol' ? b.support.z : b.support.z + 0.02;
        supportTarget.lerp(_v2.set(b.support.x, b.mag.position.y - 0.08, magZ), Math.min(1, env * 1.6));
        if (p > 0.82 && b.action) b.action.position.z = this.actionRest.z + Math.sin((p - 0.82) / 0.18 * Math.PI) * 0.03;
      }
    } else {
      b.mag.visible = true;
    }
    if (b.action) {
      // shotgun pump: rack back and forward after each shot
      const rack = this.pump > 0 && this.pump < 0.75 ? Math.sin((1 - this.pump / 0.75) * Math.PI) : 0;
      b.action.position.z = this.actionRest.z + rack * 0.075;
      supportTarget.z += rack * 0.075;
      if (rack > 0.9 && this.pump < 0.4 && this.pump > 0.36) this.ejectCasing();
    }
    this.handL.position.copy(supportTarget);

    const equip = this.equipTimer / 0.45;
    const k = this.kick * this.kick;
    const kickScale = THREE.MathUtils.lerp(1, 0.45, ads);
    const heavy = st.model === 'shotgun' ? 1.8 : st.model === 'rifle' ? 1.2 : 1;

    this.rig.position.set(
      this.swayX + bobX * hipK - this.sprintBlend * 0.04 + bobX * ads,
      this.swayY - bobY - reloadDip - equip * equip * 0.25 - this.sprintBlend * 0.03 + breathe,
      0,
    );
    this.gunPivot.position.set(gx, gy, gz + k * 0.045 * kickScale * heavy);
    this.gunPivot.rotation.set(
      k * 0.1 * kickScale * heavy + reloadPitch - equip * 0.6 - this.sprintBlend * 0.3 + this.swayY * 1.5 * hipK,
      this.swayX * 1.8 + this.sprintBlend * 0.6 + hipK * 0.04 + k * this.kickYaw * 0.02 * kickScale,
      reloadRoll + this.sprintBlend * 0.25 + this.swayX * 1.2 * hipK,
      'YXZ',
    );

    // arms follow the hands; shoulders sit just off-screen
    this.placeArm(this.handR, this.armR, SHOULDER_R, ELBOW_R);
    this.placeArm(this.handL, this.armL, SHOULDER_L, ELBOW_L);

    // viewmodel FOV narrows with ADS so the gun doesn't balloon toward the lens
    const fov = THREE.MathUtils.lerp(HIP_FOV, ADS_VIEW_FOV, ads);
    if (Math.abs(this.viewCamera.fov - fov) > 0.01) {
      this.viewCamera.fov = fov;
      this.viewCamera.updateProjectionMatrix();
    }

    // muzzle flash + light
    this.flashTimer -= dt;
    this.flash.visible = this.flashTimer > 0;
    this.flashLight.intensity = this.flash.visible ? 2.5 : 0;
    if (this.flash.visible) {
      this.rig.updateMatrixWorld(true);
      b.muzzle.getWorldPosition(this.flashLight.position);
      this.flash.material.opacity = THREE.MathUtils.lerp(1, 0.55, ads);
    }

    for (const c of this.casings) {
      if (c.life <= 0) continue;
      c.life -= dt;
      c.vel.y -= 9.8 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.z += c.spin.z * dt;
      if (c.life <= 0) c.mesh.visible = false;
    }
  }

  /**
   * Muzzle position projected into the world: the point along the world
   * camera's view that appears exactly where the viewmodel muzzle is drawn.
   */
  muzzleWorld(camera: THREE.PerspectiveCamera, out: THREE.Vector3): THREE.Vector3 {
    this.rig.updateMatrixWorld(true);
    this.build.muzzle.getWorldPosition(out); // view-camera space (view camera sits at the origin)
    const d = Math.max(0.2, -out.z);
    const tv = Math.tan(THREE.MathUtils.degToRad(this.viewCamera.fov / 2));
    const tw = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const nx = out.x / (d * tv * this.viewCamera.aspect);
    const ny = out.y / (d * tv);
    const dist = 0.6;
    out.set(nx * tw * camera.aspect * dist, ny * tw * dist, -dist);
    return camera.localToWorld(out);
  }

  get flashing(): boolean {
    return this.flashTimer > 0;
  }
}
