import * as THREE from 'three';
import { texture } from './Textures';

const MAX_PARTICLES = 420;
const MAX_HOLES = 140;
const MAX_SPLATS = 48;
const MAX_BEAMS = 96;
const MAX_FLASHES = 10;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _c = new THREE.Color();
const Z = new THREE.Vector3(0, 0, 1);
const X = new THREE.Vector3(1, 0, 0);
const _spin = new THREE.Quaternion();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

interface Beam {
  from: THREE.Vector3;
  to: THREE.Vector3;
  width: number;
  color: THREE.Color;
  life: number;
  maxLife: number;
}

/**
 * Pooled visual effects drawn with a handful of instanced meshes:
 * impact debris, blood, sparks, bullet holes, blood pools, tracer beams,
 * gunner laser sights and muzzle flashes.
 */
export class Effects {
  // particles: [pos xyz, vel xyz, life, maxLife, size, glow]
  private pData = new Float32Array(MAX_PARTICLES * 10);
  private pColor: THREE.Color[] = [];
  private pCount = 0;
  private solid: THREE.InstancedMesh;
  private glow: THREE.InstancedMesh;
  private holes: THREE.InstancedMesh;
  private splats: THREE.InstancedMesh;
  private holeIdx = 0;
  private splatIdx = 0;
  private splatAge = new Float32Array(MAX_SPLATS);
  private splatScale = new Float32Array(MAX_SPLATS);
  private splatMat4: THREE.Matrix4[] = [];
  private beams: THREE.InstancedMesh;
  private beamList: Beam[] = [];
  private lasers: { from: THREE.Vector3; to: THREE.Vector3 }[] = [];
  private flashes: THREE.Sprite[] = [];
  private flashLife: number[] = [];
  private flashIdx = 0;
  readonly muzzleLight = new THREE.PointLight('#ffb050', 0, 10, 2);
  readonly enemyLight = new THREE.PointLight('#ff9a40', 0, 8, 2);

  constructor(scene: THREE.Scene) {
    const cube = new THREE.BoxGeometry(1, 1, 1);
    this.solid = new THREE.InstancedMesh(cube, new THREE.MeshLambertMaterial({ color: '#ffffff' }), MAX_PARTICLES);
    this.glow = new THREE.InstancedMesh(
      cube,
      new THREE.MeshBasicMaterial({ color: '#ffffff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
      MAX_PARTICLES,
    );
    for (const im of [this.solid, this.glow]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.setColorAt(0, _c.set('#fff'));
      im.count = 0;
      im.frustumCulled = false;
      scene.add(im);
    }
    for (let i = 0; i < MAX_PARTICLES; i++) this.pColor.push(new THREE.Color());

    const decal = (map: THREE.Texture, n: number, opacity: number, factor: number) => {
      const im = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: factor, opacity }),
        n,
      );
      for (let i = 0; i < n; i++) im.setMatrixAt(i, HIDDEN);
      im.frustumCulled = false;
      scene.add(im);
      return im;
    };
    this.holes = decal(texture('decal'), MAX_HOLES, 1, -4);
    this.splats = decal(texture('blood'), MAX_SPLATS, 0.9, -2);
    this.splats.renderOrder = 1;
    for (let i = 0; i < MAX_SPLATS; i++) this.splatMat4.push(new THREE.Matrix4());

    // beam: unit box spanning z ∈ [0, 1]
    const beamGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    this.beams = new THREE.InstancedMesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: '#ffffff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
      MAX_BEAMS,
    );
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beams.setColorAt(0, _c.set('#fff'));
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    scene.add(this.beams);

    const flashMat = new THREE.SpriteMaterial({ map: texture('muzzle'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false });
    for (let i = 0; i < MAX_FLASHES; i++) {
      const s = new THREE.Sprite(flashMat);
      s.visible = false;
      scene.add(s);
      this.flashes.push(s);
      this.flashLife.push(0);
    }
    scene.add(this.muzzleLight, this.enemyLight);
  }

  // ------------------------------------------------------------ particles

  private emit(pos: THREE.Vector3, normal: THREE.Vector3, count: number, color: THREE.ColorRepresentation, speed: number, life: number, size: number, glow = false, spreadUp = 0.2): void {
    for (let i = 0; i < count; i++) {
      let idx = this.pCount;
      if (idx >= MAX_PARTICLES) idx = Math.floor(Math.random() * MAX_PARTICLES);
      else this.pCount++;
      const o = idx * 10;
      const d = this.pData;
      d[o] = pos.x;
      d[o + 1] = pos.y;
      d[o + 2] = pos.z;
      const r = speed * (0.5 + Math.random());
      d[o + 3] = (Math.random() - 0.5) * speed + normal.x * r;
      d[o + 4] = (Math.random() - spreadUp) * speed + normal.y * r;
      d[o + 5] = (Math.random() - 0.5) * speed + normal.z * r;
      d[o + 7] = d[o + 6] = life * (0.6 + Math.random() * 0.6);
      d[o + 8] = size * (0.6 + Math.random() * 0.8);
      d[o + 9] = glow ? 1 : 0;
      this.pColor[idx].set(color).multiplyScalar(0.85 + Math.random() * 0.3);
    }
  }

  blood(pos: THREE.Vector3, dir: THREE.Vector3, heavy = false): void {
    this.emit(pos, dir, heavy ? 22 : 10, '#6e0a06', heavy ? 3.4 : 2.4, 0.7, heavy ? 0.075 : 0.06);
    this.emit(pos, dir, heavy ? 8 : 4, '#3a0402', 1.2, 0.5, 0.11, false, 0.6); // heavier droplets
  }

  /** Bullet impact on world geometry. */
  impact(pos: THREE.Vector3, normal: THREE.Vector3, metal = false): void {
    this.emit(pos, normal, metal ? 3 : 7, metal ? '#7a7a78' : '#c9b48c', 2, 0.55, 0.05);
    this.emit(pos, normal, 2, '#d8c8a8', 0.6, 1.1, 0.16, false, 0.1); // dust puff
    this.emit(pos, normal, metal ? 7 : 2, '#ffcf6a', 5, 0.14, 0.025, true);
    _m.identity();
    _p.copy(pos).addScaledVector(normal, 0.012);
    _d.copy(normal);
    _q.setFromUnitVectors(Z, _d);
    _q.multiply(_spin.setFromAxisAngle(Z, Math.random() * Math.PI * 2));
    const s = 0.11 + Math.random() * 0.05;
    _s.set(s, s, s);
    _m.compose(_p, _q, _s);
    this.holes.setMatrixAt(this.holeIdx, _m);
    this.holeIdx = (this.holeIdx + 1) % MAX_HOLES;
    this.holes.instanceMatrix.needsUpdate = true;
  }

  /** Blood pool spreading on the floor under a corpse (y = floor height). */
  bloodSplat(pos: THREE.Vector3): void {
    const i = this.splatIdx;
    this.splatIdx = (this.splatIdx + 1) % MAX_SPLATS;
    this.splatAge[i] = 0;
    this.splatScale[i] = 1 + Math.random() * 0.9;
    _p.set(pos.x, pos.y + 0.012 + (i % 8) * 0.0006, pos.z);
    _q.setFromAxisAngle(X, -Math.PI / 2).multiply(_spin.setFromAxisAngle(Z, Math.random() * Math.PI * 2));
    this.splatMat4[i].compose(_p, _q, _s.set(1, 1, 1));
  }

  // ------------------------------------------------------------ beams

  tracer(from: THREE.Vector3, to: THREE.Vector3, color: THREE.ColorRepresentation = 0xffe9a8, width = 0.012, life = 0.07): void {
    let b: Beam;
    if (this.beamList.length < MAX_BEAMS - 16) {
      b = { from: new THREE.Vector3(), to: new THREE.Vector3(), width, color: new THREE.Color(), life, maxLife: life };
      this.beamList.push(b);
    } else b = this.beamList[Math.floor(Math.random() * this.beamList.length)];
    b.from.copy(from);
    b.to.copy(to);
    b.width = width;
    b.color.set(color);
    b.life = b.maxLife = life;
  }

  /** Gunner laser sights for this frame (rebuilt each frame). */
  setLasers(list: { from: THREE.Vector3; to: THREE.Vector3 }[]): void {
    this.lasers = list;
  }

  private writeBeam(i: number, a: THREE.Vector3, b: THREE.Vector3, width: number, color: THREE.Color): void {
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-4) {
      this.beams.setMatrixAt(i, HIDDEN);
      return;
    }
    _q.setFromUnitVectors(Z, _d.divideScalar(len));
    _m.compose(a, _q, _s.set(width, width, len));
    this.beams.setMatrixAt(i, _m);
    this.beams.setColorAt(i, color);
  }

  // ------------------------------------------------------------ flashes

  muzzleFlash(pos: THREE.Vector3): void {
    this.muzzleLight.position.copy(pos);
    this.muzzleLight.intensity = 6;
  }

  /** Visible flash at an enemy muzzle. */
  enemyFlash(pos: THREE.Vector3): void {
    const i = this.flashIdx++ % MAX_FLASHES;
    const s = this.flashes[i];
    s.position.copy(pos);
    s.scale.setScalar(0.45 + Math.random() * 0.2);
    s.material.rotation = Math.random() * Math.PI * 2;
    s.visible = true;
    this.flashLife[i] = 0.05;
    this.enemyLight.position.copy(pos);
    this.enemyLight.intensity = 5;
  }

  // ------------------------------------------------------------ update

  update(dt: number): void {
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 120);
    this.enemyLight.intensity = Math.max(0, this.enemyLight.intensity - dt * 90);
    for (let i = 0; i < MAX_FLASHES; i++) {
      if (this.flashLife[i] <= 0) continue;
      this.flashLife[i] -= dt;
      if (this.flashLife[i] <= 0) this.flashes[i].visible = false;
    }

    // particles
    const d = this.pData;
    let ns = 0, ng = 0;
    for (let i = 0; i < this.pCount; i++) {
      const o = i * 10;
      d[o + 6] -= dt;
      if (d[o + 6] <= 0) {
        // swap-remove
        const last = (this.pCount - 1) * 10;
        for (let k = 0; k < 10; k++) d[o + k] = d[last + k];
        this.pColor[i].copy(this.pColor[this.pCount - 1]);
        this.pCount--;
        i--;
        continue;
      }
      const big = d[o + 8] > 0.13; // dust puffs float
      d[o + 4] -= (big ? 0.5 : 9.8) * dt;
      if (big) {
        d[o + 3] *= 1 - dt * 3;
        d[o + 5] *= 1 - dt * 3;
        d[o + 4] *= 1 - dt * 3;
      }
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      const k = d[o + 6] / d[o + 7];
      const size = big ? d[o + 8] * (1.8 - k) : d[o + 8] * (0.4 + k * 0.6);
      _p.set(d[o], d[o + 1], d[o + 2]);
      _q.setFromAxisAngle(_d.set(0.4, 1, 0.2).normalize(), d[o + 6] * 9);
      _s.setScalar(size);
      _m.compose(_p, _q, _s);
      if (d[o + 9] > 0) {
        _c.copy(this.pColor[i]).multiplyScalar(k);
        this.glow.setMatrixAt(ng, _m);
        this.glow.setColorAt(ng++, _c);
      } else {
        _c.copy(this.pColor[i]);
        this.solid.setMatrixAt(ns, _m);
        this.solid.setColorAt(ns++, _c);
      }
    }
    for (const [im, n] of [[this.solid, ns], [this.glow, ng]] as const) {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }

    // blood pools grow in over a second
    let splatDirty = false;
    for (let i = 0; i < MAX_SPLATS; i++) {
      if (this.splatScale[i] <= 0 || this.splatAge[i] > 1.6) continue;
      this.splatAge[i] += dt;
      const g = 1 - Math.pow(1 - Math.min(1, this.splatAge[i] / 1.5), 3);
      _m.copy(this.splatMat4[i]);
      _s.setScalar(this.splatScale[i] * (0.2 + g * 0.8));
      _m.scale(_s);
      this.splats.setMatrixAt(i, _m);
      splatDirty = true;
    }
    if (splatDirty) this.splats.instanceMatrix.needsUpdate = true;

    // beams (tracers + lasers)
    let nb = 0;
    for (let i = this.beamList.length - 1; i >= 0; i--) {
      const b = this.beamList[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.beamList[i] = this.beamList[this.beamList.length - 1];
        this.beamList.pop();
        continue;
      }
      const k = b.life / b.maxLife;
      // tracers streak forward: draw the leading segment
      _p.lerpVectors(b.from, b.to, Math.max(0, 1 - k * 1.6) * 0.85);
      _c.copy(b.color).multiplyScalar(0.4 + k * 0.8);
      this.writeBeam(nb++, _p, b.to, b.width, _c);
    }
    const pulse = 0.75 + Math.sin(performance.now() * 0.03) * 0.25;
    for (const l of this.lasers) {
      if (nb >= MAX_BEAMS) break;
      _c.setRGB(1.4 * pulse, 0.06, 0.04);
      this.writeBeam(nb++, l.from, l.to, 0.012, _c);
    }
    this.beams.count = nb;
    this.beams.instanceMatrix.needsUpdate = true;
    if (this.beams.instanceColor) this.beams.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.pCount = 0;
    this.beamList.length = 0;
    this.lasers = [];
    for (let i = 0; i < MAX_HOLES; i++) this.holes.setMatrixAt(i, HIDDEN);
    for (let i = 0; i < MAX_SPLATS; i++) {
      this.splats.setMatrixAt(i, HIDDEN);
      this.splatScale[i] = 0;
    }
    this.holes.instanceMatrix.needsUpdate = true;
    this.splats.instanceMatrix.needsUpdate = true;
    for (const f of this.flashes) f.visible = false;
  }
}
