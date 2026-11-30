import * as THREE from 'three';
import { WEAPONS, type WeaponDef } from '../config';
import { tex } from './Textures';

/** Stat modifiers granted by score upgrades; stack multiplicatively. */
export interface WeaponMods {
  damage: number;
  fireRate: number;
  magazine: number;
  reload: number;
}

export interface WeaponStats extends WeaponDef {
  /** Effective seconds between shots. */
  interval: number;
}

export interface Shot {
  stats: WeaponStats;
  spread: number;
}

interface AmmoState {
  mag: number;
  reserve: number;
}

export function defaultMods(): WeaponMods {
  return { damage: 1, fireRate: 1, magazine: 1, reload: 1 };
}

/**
 * Owns weapon state (ammo, timers, reload) and the first-person viewmodel.
 * Hit resolution is done by the caller using the returned `Shot`.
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

  // viewmodel
  private rig = new THREE.Group();
  private gun = new THREE.Group();
  private magMesh: THREE.Object3D | null = null;
  private magRest = new THREE.Vector3();
  private muzzle = new THREE.Object3D();
  private flash: THREE.Sprite;
  private flashTimer = 0;
  private kick = 0;
  private equipTimer = 0;
  private swayX = 0;
  private swayY = 0;
  private sprintBlend = 0;

  onEmpty: () => void = () => {};
  onReloadStart: (duration: number) => void = () => {};

  constructor(aspect: number) {
    this.viewCamera = new THREE.PerspectiveCamera(58, aspect, 0.01, 10);
    this.viewScene.add(new THREE.HemisphereLight('#fff2dc', '#5a4a36', 1.6));
    const key = new THREE.DirectionalLight('#ffe8c0', 2.2);
    key.position.set(1, 2, 1.5);
    this.viewScene.add(key);
    this.viewScene.add(this.rig);
    this.rig.add(this.gun);

    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex('muzzle'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.flash.visible = false;
    this.viewScene.add(this.flash);
  }

  reset(weaponId: string): void {
    this.ammo.clear();
    this.mods = defaultMods();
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
    this.buildModel(def.model);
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

  /**
   * Advance timers and fire if the trigger allows it.
   * Returns a Shot when a round was fired this frame.
   */
  update(dt: number, triggerDown: boolean, moveFactor: number, sprinting: boolean): Shot | null {
    this.cooldown -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.5);
    const st = this.stats();
    const s = this.state();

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
        const spread = st.spread + st.moveSpread * moveFactor + this.bloom * st.spread * 2 + (sprinting ? st.moveSpread : 0);
        this.bloom = Math.min(3, this.bloom + 0.6);
        shot = { stats: st, spread };
        this.kick = 1;
        this.flashTimer = 0.05;
        this.flash.material.rotation = Math.random() * Math.PI * 2;
        if (s.mag === 0) this.startReload();
      } else if (!this.triggerHeld) {
        this.onEmpty();
        if (!this.startReload()) this.cooldown = 0.25;
      }
    }
    this.triggerHeld = triggerDown;
    return shot;
  }

  /** Current crosshair spread (radians) for HUD. */
  displaySpread(moveFactor: number, sprinting: boolean): number {
    const st = this.current;
    return st.spread + st.moveSpread * moveFactor + this.bloom * st.spread * 2 + (sprinting ? st.moveSpread : 0);
  }

  // ------------------------------------------------------------ viewmodel

  private buildModel(model: WeaponDef['model']): void {
    this.gun.clear();
    const metal = new THREE.MeshLambertMaterial({ color: '#2b2d30' });
    const metalLight = new THREE.MeshLambertMaterial({ color: '#4a4d52' });
    const wood = new THREE.MeshLambertMaterial({ color: '#d8b48c', map: tex('crate', 0.3, 0.3) });
    const polymer = new THREE.MeshLambertMaterial({ color: '#1d1e1f' });
    const glove = new THREE.MeshLambertMaterial({ color: '#2d2a24' });
    const sleeve = new THREE.MeshLambertMaterial({ color: '#5d5b3e' });

    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.gun) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    const cyl = (r: number, len: number, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), m);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(x, y, z);
      this.gun.add(mesh);
      return mesh;
    };

    let muzzleZ = -0.3;
    switch (model) {
      case 'pistol': {
        box(0.045, 0.05, 0.24, metalLight, 0, 0.03, -0.08); // slide
        box(0.04, 0.03, 0.2, metal, 0, -0.005, -0.07); // frame
        const grip = box(0.04, 0.12, 0.055, polymer, 0, -0.07, 0.01);
        grip.rotation.x = 0.25;
        this.magMesh = box(0.03, 0.1, 0.04, metal, 0, -0.08, 0.015);
        box(0.008, 0.012, 0.01, metal, 0, 0.06, -0.19); // sight
        muzzleZ = -0.21;
        // hands
        box(0.07, 0.07, 0.11, glove, 0, -0.07, 0.04);
        box(0.08, 0.08, 0.3, sleeve, 0.02, -0.1, 0.22);
        box(0.06, 0.06, 0.1, glove, -0.04, -0.06, -0.01);
        box(0.07, 0.07, 0.28, sleeve, -0.09, -0.1, 0.18).rotation.y = -0.4;
        this.rig.position.set(0.12, -0.12, -0.36);
        break;
      }
      case 'smg': {
        box(0.06, 0.08, 0.36, metal, 0, 0.02, -0.1);
        box(0.05, 0.03, 0.12, metalLight, 0, 0.075, -0.05);
        cyl(0.018, 0.12, metal, 0, 0.03, -0.33);
        const grip = box(0.04, 0.11, 0.05, polymer, 0, -0.065, 0.04);
        grip.rotation.x = 0.25;
        this.magMesh = box(0.035, 0.16, 0.04, metal, 0, -0.1, -0.12);
        box(0.035, 0.05, 0.18, polymer, 0, 0.0, 0.16); // stock
        muzzleZ = -0.4;
        box(0.07, 0.07, 0.11, glove, 0, -0.07, 0.07);
        box(0.08, 0.08, 0.3, sleeve, 0.02, -0.1, 0.25);
        box(0.07, 0.07, 0.1, glove, -0.01, -0.03, -0.2);
        box(0.08, 0.08, 0.32, sleeve, -0.1, -0.08, -0.05).rotation.y = -0.6;
        this.rig.position.set(0.13, -0.135, -0.4);
        break;
      }
      case 'shotgun': {
        cyl(0.022, 0.55, metal, 0, 0.04, -0.3);
        cyl(0.02, 0.45, metalLight, 0, 0.0, -0.27); // tube
        box(0.06, 0.08, 0.2, metal, 0, 0.02, 0.0); // receiver
        box(0.055, 0.05, 0.18, wood, 0, -0.005, -0.3); // pump
        const stock = box(0.05, 0.09, 0.3, wood, 0, -0.04, 0.24);
        stock.rotation.x = 0.12;
        this.magMesh = box(0.05, 0.04, 0.1, metalLight, 0, -0.03, 0.02);
        muzzleZ = -0.58;
        box(0.07, 0.07, 0.11, glove, 0, -0.07, 0.1);
        box(0.08, 0.08, 0.3, sleeve, 0.02, -0.1, 0.3);
        box(0.07, 0.07, 0.11, glove, 0, -0.05, -0.3);
        box(0.08, 0.08, 0.34, sleeve, -0.12, -0.09, -0.12).rotation.y = -0.6;
        this.rig.position.set(0.12, -0.13, -0.42);
        break;
      }
      case 'rifle': {
        box(0.06, 0.08, 0.32, metal, 0, 0.02, -0.02); // receiver
        box(0.055, 0.03, 0.3, metalLight, 0, 0.07, -0.02); // dust cover
        box(0.06, 0.07, 0.22, wood, 0, 0.01, -0.28); // handguard
        cyl(0.014, 0.3, metal, 0, 0.03, -0.5);
        box(0.01, 0.04, 0.01, metal, 0, 0.07, -0.6); // front sight
        const grip = box(0.04, 0.11, 0.05, wood, 0, -0.07, 0.08);
        grip.rotation.x = 0.3;
        const m = box(0.04, 0.18, 0.06, metalLight, 0, -0.1, -0.08);
        m.rotation.x = -0.35;
        this.magMesh = m;
        const stock = box(0.05, 0.09, 0.3, wood, 0, -0.02, 0.3);
        stock.rotation.x = 0.1;
        muzzleZ = -0.66;
        box(0.07, 0.07, 0.11, glove, 0, -0.07, 0.11);
        box(0.08, 0.08, 0.3, sleeve, 0.02, -0.1, 0.3);
        box(0.07, 0.07, 0.11, glove, 0, -0.03, -0.3);
        box(0.08, 0.08, 0.34, sleeve, -0.12, -0.08, -0.12).rotation.y = -0.6;
        this.rig.position.set(0.12, -0.13, -0.42);
        break;
      }
    }
    this.rig.scale.setScalar(0.7);
    this.magRest.copy(this.magMesh!.position);
    this.muzzle.position.set(0, 0.03, muzzleZ);
    this.gun.add(this.muzzle);
    this.flash.scale.setScalar(model === 'pistol' ? 0.14 : 0.22);
    this.baseRig.copy(this.rig.position);
  }

  private baseRig = new THREE.Vector3();

  /** Animate the viewmodel. Called every frame after update(). */
  animate(dt: number, mouseDX: number, mouseDY: number, bobPhase: number, moveFactor: number, sprinting: boolean): void {
    this.equipTimer = Math.max(0, this.equipTimer - dt);
    this.kick = Math.max(0, this.kick - dt * 9);
    this.sprintBlend = THREE.MathUtils.damp(this.sprintBlend, sprinting ? 1 : 0, 10, dt);

    this.swayX = THREE.MathUtils.damp(this.swayX, THREE.MathUtils.clamp(-mouseDX * 0.0006, -0.04, 0.04), 8, dt);
    this.swayY = THREE.MathUtils.damp(this.swayY, THREE.MathUtils.clamp(mouseDY * 0.0006, -0.04, 0.04), 8, dt);

    const bobAmt = Math.min(1, moveFactor * 1.5);
    const bobX = Math.cos(bobPhase * 0.8) * 0.012 * bobAmt;
    const bobY = Math.abs(Math.sin(bobPhase * 0.8)) * 0.012 * bobAmt;

    // Reload animation: dip + roll, magazine drops and returns.
    let reloadDip = 0;
    let reloadRoll = 0;
    if (this.reloading) {
      const p = this.reloadProgress;
      const env = Math.sin(Math.min(1, p) * Math.PI);
      reloadDip = env * 0.07;
      reloadRoll = env * 0.6;
      const magOut = p < 0.5 ? Math.min(1, p / 0.2) : Math.max(0, 1 - (p - 0.5) / 0.3);
      if (this.magMesh) this.magMesh.position.set(this.magRest.x, this.magRest.y - magOut * 0.25, this.magRest.z);
    } else if (this.magMesh) {
      this.magMesh.position.copy(this.magRest);
    }

    const equip = this.equipTimer / 0.45;
    const k = this.kick * this.kick;

    this.rig.position.set(
      this.baseRig.x + this.swayX + bobX - this.sprintBlend * 0.05,
      this.baseRig.y + this.swayY - bobY - reloadDip - equip * equip * 0.3 - this.sprintBlend * 0.03,
      this.baseRig.z + k * 0.05,
    );
    this.rig.rotation.set(
      k * 0.12 + reloadDip * 2 - equip * 0.6 - this.sprintBlend * 0.25,
      this.swayX * 2 + this.sprintBlend * 0.7,
      reloadRoll + this.sprintBlend * 0.2,
    );

    // Muzzle flash sprite follows muzzle.
    this.flashTimer -= dt;
    this.flash.visible = this.flashTimer > 0;
    if (this.flash.visible) {
      this.rig.updateMatrixWorld(true);
      this.muzzle.getWorldPosition(this.flash.position);
    }
  }

  get flashing(): boolean {
    return this.flashTimer > 0;
  }
}
