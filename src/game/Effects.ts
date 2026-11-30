import * as THREE from 'three';
import { tex } from './Textures';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface Tracer {
  line: THREE.Line;
  life: number;
}

const MAX_PARTICLES = 220;
const MAX_DECALS = 90;

/** Pooled impact particles, bullet-hole decals, blood splats, tracers and muzzle light. */
export class Effects {
  private particles: Particle[] = [];
  private free: Particle[] = [];
  private decals: THREE.Mesh[] = [];
  private tracers: Tracer[] = [];
  private particleGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  private bloodMat = new THREE.MeshBasicMaterial({ color: '#7a0a06' });
  private dustMat = new THREE.MeshLambertMaterial({ color: '#cbb48a' });
  private sparkMat = new THREE.MeshBasicMaterial({ color: '#ffd27a' });
  private holeMat: THREE.MeshBasicMaterial;
  private splatMat: THREE.MeshBasicMaterial;
  private decalGeo = new THREE.PlaneGeometry(0.14, 0.14);
  private splatGeo = new THREE.PlaneGeometry(1.4, 1.4);
  private tracerMat = new THREE.LineBasicMaterial({ color: '#ffe9a8', transparent: true, opacity: 0.6 });
  readonly muzzleLight = new THREE.PointLight('#ffb050', 0, 9, 2);

  constructor(private scene: THREE.Scene) {
    this.holeMat = new THREE.MeshBasicMaterial({
      map: tex('decal'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.splatMat = new THREE.MeshBasicMaterial({
      map: tex('blood'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, opacity: 0.85,
    });
    scene.add(this.muzzleLight);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const mesh = new THREE.Mesh(this.particleGeo, this.dustMat);
      mesh.visible = false;
      scene.add(mesh);
      this.free.push({ mesh, vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }
  }

  private emit(pos: THREE.Vector3, normal: THREE.Vector3, count: number, mat: THREE.Material, speed: number, life: number, scale: number): void {
    for (let i = 0; i < count; i++) {
      const p = this.free.pop() ?? this.particles.shift();
      if (!p) return;
      p.mesh.material = mat;
      p.mesh.visible = true;
      p.mesh.position.copy(pos);
      p.mesh.scale.setScalar(scale * (0.6 + Math.random() * 0.8));
      p.vel.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).multiplyScalar(speed);
      p.vel.addScaledVector(normal, speed * (0.5 + Math.random()));
      p.life = p.maxLife = life * (0.6 + Math.random() * 0.6);
      this.particles.push(p);
    }
  }

  blood(pos: THREE.Vector3, dir: THREE.Vector3, heavy = false): void {
    this.emit(pos, dir, heavy ? 16 : 8, this.bloodMat, heavy ? 3.5 : 2.5, 0.6, heavy ? 1.3 : 1);
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3): void {
    this.emit(pos, normal, 6, this.dustMat, 2, 0.5, 1);
    this.emit(pos, normal, 2, this.sparkMat, 4, 0.15, 0.5);
    this.addDecal(this.holeMat, this.decalGeo, pos, normal, Math.random() * Math.PI * 2);
  }

  bloodSplat(pos: THREE.Vector3): void {
    const p = pos.clone();
    p.y = 0.015;
    this.addDecal(this.splatMat, this.splatGeo, p, new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2, 0.6 + Math.random() * 0.6);
  }

  private addDecal(mat: THREE.Material, geo: THREE.BufferGeometry, pos: THREE.Vector3, normal: THREE.Vector3, spin: number, scale = 1): void {
    let mesh: THREE.Mesh;
    if (this.decals.length >= MAX_DECALS) {
      mesh = this.decals.shift()!;
      mesh.geometry = geo;
      mesh.material = mat;
    } else {
      mesh = new THREE.Mesh(geo, mat);
      this.scene.add(mesh);
    }
    mesh.position.copy(pos).addScaledVector(normal, 0.01);
    mesh.lookAt(pos.clone().add(normal));
    mesh.rotateZ(spin);
    mesh.scale.setScalar(scale);
    this.decals.push(mesh);
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const line = new THREE.Line(geo, this.tracerMat.clone());
    this.scene.add(line);
    this.tracers.push({ line, life: 0.06 });
  }

  muzzleFlash(pos: THREE.Vector3): void {
    this.muzzleLight.position.copy(pos);
    this.muzzleLight.intensity = 6;
  }

  update(dt: number): void {
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 120);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        this.particles.splice(i, 1);
        this.free.push(p);
        continue;
      }
      p.vel.y -= 9.8 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.mesh.position.y < 0.03) {
        p.mesh.position.y = 0.03;
        p.vel.multiplyScalar(0.3);
      }
      p.mesh.rotation.x += dt * 8;
      p.mesh.scale.multiplyScalar(1 - dt * 0.8);
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.06) * 0.6;
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        (t.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const d of this.decals) this.scene.remove(d);
    this.decals = [];
    for (const p of this.particles) {
      p.mesh.visible = false;
      this.free.push(p);
    }
    this.particles = [];
    for (const t of this.tracers) {
      this.scene.remove(t.line);
      t.line.geometry.dispose();
    }
    this.tracers = [];
  }
}
