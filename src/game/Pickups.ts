import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PICKUPS, type PickupType } from '../config';
import { normalMap, texture } from './Textures';

interface Pickup {
  type: PickupType;
  root: THREE.Group;
  model: THREE.Object3D;
  beam: THREE.Mesh;
  ring: THREE.Mesh;
  age: number;
  phase: number;
}

/** Shared templates — geometry and materials are created once and reused by every drop. */
let templates: Record<PickupType, THREE.Group> | null = null;
let beamMats: Record<PickupType, THREE.MeshBasicMaterial>;
let ringMats: Record<PickupType, THREE.MeshBasicMaterial>;
let beamGeo: THREE.BufferGeometry;
let ringGeo: THREE.BufferGeometry;

function beamTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 64, 0, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildTemplates(): Record<PickupType, THREE.Group> {
  const add = (g: THREE.Group, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, cast = true) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.castShadow = cast;
    g.add(me);
    return me;
  };

  // ---- medkit: white hard case, red cross, black handle and latches
  const health = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: '#ece8de', roughness: 0.45, metalness: 0.05, map: texture('zdetail') });
  const red = new THREE.MeshStandardMaterial({ color: '#c81e14', roughness: 0.5, emissive: '#5a0804', emissiveIntensity: 0.6 });
  const black = new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.6 });
  const steel = new THREE.MeshStandardMaterial({ color: '#9a9ca0', metalness: 0.85, roughness: 0.3 });
  add(health, new RoundedBoxGeometry(0.5, 0.3, 0.2, 3, 0.04), shell, 0, 0, 0);
  add(health, new THREE.BoxGeometry(0.505, 0.012, 0.205), black, 0, 0.0, 0); // seam
  const crossV = new THREE.BoxGeometry(0.06, 0.18, 0.006);
  const crossH = new THREE.BoxGeometry(0.18, 0.06, 0.006);
  for (const z of [0.101, -0.101]) {
    add(health, crossV, red, 0, 0, z, false);
    add(health, crossH, red, 0, 0, z, false);
  }
  const handle = new THREE.TorusGeometry(0.06, 0.012, 6, 14, Math.PI);
  add(health, handle, black, 0, 0.15, 0);
  for (const x of [-0.17, 0.17]) add(health, new THREE.BoxGeometry(0.035, 0.05, 0.215), steel, x, 0, 0);

  // ---- ammo can: olive steel box with hinged lid, handle, stencil and loose rounds
  const ammo = new THREE.Group();
  const olive = new THREE.MeshStandardMaterial({ color: '#4c5631', roughness: 0.55, metalness: 0.45, map: texture('metal'), normalMap: normalMap('metal', 0.5) });
  const oliveDark = new THREE.MeshStandardMaterial({ color: '#363d22', roughness: 0.6, metalness: 0.4 });
  const brass = new THREE.MeshStandardMaterial({ color: '#d0a04a', metalness: 0.9, roughness: 0.28, emissive: '#2a1a00' });
  const stencil = new THREE.MeshStandardMaterial({ color: '#e0d6a8', roughness: 0.8 });
  add(ammo, new RoundedBoxGeometry(0.46, 0.26, 0.2, 2, 0.015), olive, 0, 0, 0);
  add(ammo, new RoundedBoxGeometry(0.48, 0.05, 0.22, 2, 0.012), oliveDark, 0, 0.145, 0); // lid
  add(ammo, new THREE.BoxGeometry(0.12, 0.012, 0.03), oliveDark, 0, 0.18, 0); // handle
  for (const x of [-0.05, 0.05]) add(ammo, new THREE.BoxGeometry(0.012, 0.03, 0.03), oliveDark, x, 0.17, 0);
  add(ammo, new THREE.BoxGeometry(0.03, 0.08, 0.04), oliveDark, -0.2, 0.1, 0.1); // latch
  for (const z of [0.1005, -0.1005]) add(ammo, new THREE.PlaneGeometry(0.22, 0.04), stencil, 0, 0.02, z, false).rotation.y = z < 0 ? Math.PI : 0;
  const round = new THREE.CylinderGeometry(0.011, 0.011, 0.07, 8);
  const tip = new THREE.ConeGeometry(0.011, 0.025, 8);
  for (let i = 0; i < 5; i++) {
    const r = add(ammo, round, brass, -0.12 + i * 0.06, 0.205, 0.03, false);
    r.rotation.z = 0.2;
    add(ammo, tip, steel, -0.12 + i * 0.06 - 0.009, 0.252, 0.03, false).rotation.z = 0.2;
  }

  beamGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.4, 16, 1, true).translate(0, 1.2, 0);
  ringGeo = new THREE.RingGeometry(0.36, 0.5, 32).rotateX(-Math.PI / 2);
  const bt = beamTexture();
  const mk = (c: string) => new THREE.MeshBasicMaterial({ color: c, map: bt, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0.45 });
  beamMats = { health: mk('#ff5040'), ammo: mk('#c8e060') };
  ringMats = {
    health: new THREE.MeshBasicMaterial({ color: '#ff5544', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }),
    ammo: new THREE.MeshBasicMaterial({ color: '#c8e060', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }),
  };
  return { health, ammo };
}

/** Spawns, animates, expires and collects drop pickups. */
export class PickupManager {
  private items: Pickup[] = [];

  /** Return true if the pickup was consumed (e.g. health ignored at full HP). */
  onCollect: (type: PickupType) => boolean = () => true;

  constructor(private scene: THREE.Scene) {}

  /** Roll the drop table for a kill at `pos` (feet height = floor). */
  rollDrop(pos: THREE.Vector3): void {
    for (const entry of PICKUPS.dropTable) {
      if (Math.random() < entry.chance) {
        this.spawn(entry.type, pos);
        return;
      }
    }
  }

  spawn(type: PickupType, pos: THREE.Vector3): void {
    templates ??= buildTemplates();
    const root = new THREE.Group();
    const model = templates[type].clone(); // shares geometry & materials
    root.add(model);
    const beam = new THREE.Mesh(beamGeo, beamMats[type]);
    const ring = new THREE.Mesh(ringGeo, ringMats[type]);
    ring.position.y = 0.03;
    root.add(beam, ring);
    root.position.copy(pos);
    this.scene.add(root);
    this.items.push({ type, root, model, beam, ring, age: 0, phase: Math.random() * Math.PI * 2 });
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    const r2 = PICKUPS.collectRadius * PICKUPS.collectRadius;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.age += dt;
      p.model.rotation.y += dt * 1.6;
      p.model.position.y = 0.5 + Math.sin(p.age * 2.6 + p.phase) * 0.07;
      p.model.rotation.z = Math.sin(p.age * 1.7 + p.phase) * 0.08;
      const pulse = 0.85 + Math.sin(p.age * 4 + p.phase) * 0.15;
      p.ring.scale.setScalar(pulse);
      p.beam.scale.set(1, 0.9 + Math.sin(p.age * 2 + p.phase) * 0.1, 1);
      // drop-in pop
      const pop = Math.min(1, p.age * 4);
      p.model.scale.setScalar(pop < 1 ? 0.3 + pop * 0.85 : 1);

      const remaining = PICKUPS.lifetime - p.age;
      p.root.visible = remaining > PICKUPS.blinkTime || Math.floor(remaining * 6) % 2 === 0;

      const dx = playerPos.x - p.root.position.x;
      const dz = playerPos.z - p.root.position.z;
      const dy = playerPos.y - p.root.position.y;
      if (dx * dx + dz * dz < r2 && Math.abs(dy) < 1.4 && this.onCollect(p.type)) {
        this.removeAt(i);
        continue;
      }
      if (remaining <= 0) this.removeAt(i);
    }
  }

  private removeAt(i: number): void {
    this.scene.remove(this.items[i].root);
    this.items.splice(i, 1);
  }

  clear(): void {
    while (this.items.length) this.removeAt(this.items.length - 1);
  }

  get count(): number {
    return this.items.length;
  }
}
