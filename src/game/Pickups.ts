import * as THREE from 'three';
import { PICKUPS, type PickupType } from '../config';

interface Pickup {
  type: PickupType;
  mesh: THREE.Group;
  age: number;
  phase: number;
}

function buildHealthMesh(): THREE.Group {
  const g = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: '#f2efe6', emissive: '#331111' });
  const red = new THREE.MeshBasicMaterial({ color: '#e0261a' });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.36), white);
  box.castShadow = true;
  g.add(box);
  for (const z of [0.181, -0.181]) {
    const v = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.22), red);
    const h = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.08), red);
    v.position.z = h.position.z = z;
    if (z < 0) v.rotation.y = h.rotation.y = Math.PI;
    g.add(v, h);
  }
  return g;
}

function buildAmmoMesh(): THREE.Group {
  const g = new THREE.Group();
  const olive = new THREE.MeshLambertMaterial({ color: '#56603a', emissive: '#111a05' });
  const brass = new THREE.MeshLambertMaterial({ color: '#d8a640', emissive: '#332200' });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.26, 0.3), olive);
  box.castShadow = true;
  g.add(box);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.32), brass);
  strip.position.y = 0.06;
  g.add(strip);
  for (let i = 0; i < 4; i++) {
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.14, 6), brass);
    shell.position.set(-0.15 + i * 0.1, 0.2, 0);
    g.add(shell);
  }
  return g;
}

/** Glowing ring on the ground to make pickups readable at distance. */
function ring(color: string): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.35, 0.5, 20),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
  );
  m.rotation.x = -Math.PI / 2;
  return m;
}

/** Spawns, animates, expires and collects drop pickups. */
export class PickupManager {
  private items: Pickup[] = [];

  /** Return true if the pickup was consumed (e.g. health ignored at full HP). */
  onCollect: (type: PickupType) => boolean = () => true;

  constructor(private scene: THREE.Scene) {}

  /** Roll the drop table for a kill at `pos`. */
  rollDrop(pos: THREE.Vector3): void {
    for (const entry of PICKUPS.dropTable) {
      if (Math.random() < entry.chance) {
        this.spawn(entry.type, pos);
        return;
      }
    }
  }

  spawn(type: PickupType, pos: THREE.Vector3): void {
    const root = new THREE.Group();
    const model = type === 'health' ? buildHealthMesh() : buildAmmoMesh();
    model.name = 'model';
    root.add(model);
    const r = ring(type === 'health' ? '#ff5544' : '#c8e060');
    r.position.y = 0.02;
    root.add(r);
    root.position.set(pos.x, 0, pos.z);
    this.scene.add(root);
    this.items.push({ type, mesh: root, age: 0, phase: Math.random() * Math.PI * 2 });
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    const r2 = PICKUPS.collectRadius * PICKUPS.collectRadius;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.age += dt;
      const model = p.mesh.getObjectByName('model')!;
      model.rotation.y += dt * 1.8;
      model.position.y = 0.45 + Math.sin(p.age * 3 + p.phase) * 0.08;

      const remaining = PICKUPS.lifetime - p.age;
      p.mesh.visible = remaining > PICKUPS.blinkTime || Math.floor(remaining * 6) % 2 === 0;

      const dx = playerPos.x - p.mesh.position.x;
      const dz = playerPos.z - p.mesh.position.z;
      if (dx * dx + dz * dz < r2 && this.onCollect(p.type)) {
        this.removeAt(i);
        continue;
      }
      if (remaining <= 0) this.removeAt(i);
    }
  }

  private removeAt(i: number): void {
    const p = this.items[i];
    this.scene.remove(p.mesh);
    p.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.items.splice(i, 1);
  }

  clear(): void {
    while (this.items.length) this.removeAt(this.items.length - 1);
  }

  get count(): number {
    return this.items.length;
  }
}
