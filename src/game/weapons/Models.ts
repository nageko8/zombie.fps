import * as THREE from 'three';
import { normalMap, texture } from '../Textures';

/**
 * Original firearm models built from extruded side profiles (real-world
 * dimensions, metres). Local space: barrel points down -Z, +Y up, origin at
 * the rear of the receiver on the bore line's vertical plane.
 */

export type GunModel = 'pistol' | 'smg' | 'rifle' | 'shotgun';

export interface GunAttachments {
  optic: boolean;
  extMag: boolean;
  brake: boolean;
}

export interface GunBuild {
  group: THREE.Group;
  mag: THREE.Object3D;
  muzzle: THREE.Object3D;
  /** Height of the sight line (iron sights or optic centre) in gun space. */
  sightY: number;
  /** Gun-space Z of the rear sight / optic (ADS eye relief is measured from here). */
  sightZ: number;
  /** Where the right hand grips (gun space), used to place the hands. */
  grip: THREE.Vector3;
  /** Where the support hand holds (gun space). */
  support: THREE.Vector3;
  /** Pump / bolt part that animates on fire (optional). */
  action: THREE.Object3D | null;
}

let mats: Record<string, THREE.MeshStandardMaterial> | null = null;

export function gunMaterials(): Record<string, THREE.MeshStandardMaterial> {
  if (mats) return mats;
  const metalTex = texture('metal');
  const woodTex = texture('wood');
  mats = {
    steel: new THREE.MeshStandardMaterial({ color: '#2b2d30', metalness: 0.75, roughness: 0.38, map: metalTex, normalMap: normalMap('metal', 0.6), envMapIntensity: 1.1 }),
    steelLight: new THREE.MeshStandardMaterial({ color: '#4a4d52', metalness: 0.8, roughness: 0.32, map: metalTex, envMapIntensity: 1.2 }),
    polymer: new THREE.MeshStandardMaterial({ color: '#1d1e20', metalness: 0.05, roughness: 0.62, map: texture('zdetail'), envMapIntensity: 0.6 }),
    wood: new THREE.MeshStandardMaterial({ color: '#c8865a', metalness: 0, roughness: 0.55, map: woodTex, normalMap: normalMap('wood', 1.2), envMapIntensity: 0.7 }),
    brass: new THREE.MeshStandardMaterial({ color: '#c8a050', metalness: 0.9, roughness: 0.3, envMapIntensity: 1.2 }),
    glass: new THREE.MeshStandardMaterial({ color: '#5a7a6a', metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false }),
    dot: new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false }) as unknown as THREE.MeshStandardMaterial,
    sightDot: new THREE.MeshBasicMaterial({ color: '#d8ff60', toneMapped: false }) as unknown as THREE.MeshStandardMaterial,
  };
  return mats;
}

/** Extrude a side profile given as [forward, up] pairs; width along X, centred. */
function side(pts: [number, number][], width: number, bevel = 0.002, holes: [number, number][][] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0005, width - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 8,
  });
  g.rotateY(Math.PI / 2); // shape X (forward) → -Z, extrusion → +X
  g.translate(-(width - bevel * 2) / 2, 0, 0);
  return g;
}

function cyl(r: number, len: number, seg = 12): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateX(Math.PI / 2);
  return g;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D): THREE.Mesh {
  const me = new THREE.Mesh(g, m);
  me.position.set(x, y, z);
  parent?.add(me);
  return me;
}

/** Picatinny-style rail segment. */
function rail(group: THREE.Group, m: THREE.Material, z0: number, z1: number, y: number, w = 0.022): void {
  const len = z1 - z0;
  mesh(new THREE.BoxGeometry(w, 0.008, len), m, 0, y + 0.004, (z0 + z1) / 2, group);
  const n = Math.floor(len / 0.01);
  for (let i = 0; i < n; i++) mesh(new THREE.BoxGeometry(w + 0.004, 0.004, 0.005), m, 0, y + 0.01, z0 + (i + 0.5) * (len / n), group);
}

/** Compact open reflex sight (hood frame + tinted glass + red dot); returns optic centre height above its base. */
function reflex(group: THREE.Group, y: number, z: number): number {
  const M = gunMaterials();
  const base = new THREE.Group();
  base.position.set(0, y, z);
  group.add(base);
  const C = 0.024; // dot height above the base
  mesh(new THREE.BoxGeometry(0.03, 0.008, 0.05), M.steel, 0, 0.004, 0, base);
  // window frame seen from behind: thin side posts + top bar leave a clear sight picture
  for (const sx of [-1, 1]) mesh(new THREE.BoxGeometry(0.004, 0.034, 0.03), M.polymer, sx * 0.0165, 0.008 + 0.017, -0.008, base);
  mesh(new THREE.BoxGeometry(0.037, 0.004, 0.03), M.polymer, 0, 0.044, -0.008, base);
  mesh(new THREE.BoxGeometry(0.03, 0.006, 0.012), M.steel, 0, 0.011, 0.016, base); // emitter housing
  mesh(new THREE.PlaneGeometry(0.029, 0.034), M.glass, 0, 0.025, -0.022, base);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0007, 10), M.dot);
  dot.position.set(0, C, -0.0225);
  base.add(dot);
  return C;
}

function brake(group: THREE.Group, z: number, y: number, r: number): number {
  const M = gunMaterials();
  mesh(cyl(r * 1.35, 0.055, 10), M.steel, 0, y, z - 0.0275, group);
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.004, r * 1.2, 0.03), M.polymer, s * r * 1.3, y, z - 0.03, group);
  return z - 0.055;
}

// ------------------------------------------------------------------ builders

export function buildGun(model: GunModel, att: GunAttachments = { optic: false, extMag: false, brake: false }): GunBuild {
  switch (model) {
    case 'pistol': return pistol(att);
    case 'smg': return smg(att);
    case 'shotgun': return shotgun(att);
    default: return rifle(att);
  }
}

function pistol(att: GunAttachments): GunBuild {
  const M = gunMaterials();
  const g = new THREE.Group();
  // slide
  const slide = side([[0, 0], [0.19, 0], [0.19, 0.029], [0.178, 0.034], [0.012, 0.034], [0, 0.03]], 0.026, 0.0015);
  mesh(slide, M.steel, 0, 0, 0, g);
  for (let i = 0; i < 7; i++) mesh(new THREE.BoxGeometry(0.027, 0.02, 0.0018), M.polymer, 0, 0.018, -0.008 - i * 0.004, g);
  mesh(new THREE.BoxGeometry(0.0275, 0.008, 0.024), M.polymer, 0, 0.016, -0.11, g); // ejection port
  // barrel tip
  mesh(cyl(0.0065, 0.006, 10), M.steelLight, 0, 0.016, -0.192, g);
  // frame with trigger guard (hole) and raked grip
  const frame = side([
    [0.004, 0], [0.172, 0], [0.172, -0.013], [0.104, -0.016], [0.1, -0.044], [0.062, -0.047], [0.048, -0.03],
    [0.036, -0.122], [-0.012, -0.118], [-0.006, -0.012], [-0.016, -0.004],
  ], 0.025, 0.002, [[[0.093, -0.017], [0.093, -0.039], [0.064, -0.041], [0.054, -0.028], [0.057, -0.017]]]);
  mesh(frame, M.polymer, 0, 0, 0, g);
  // grip texture panels
  for (const s of [-1, 1]) {
    const panel = side([[0.03, -0.035], [0.024, -0.105], [-0.006, -0.102], [0.0, -0.03]], 0.002, 0);
    mesh(panel, M.steel, s * 0.0128, 0, 0, g);
  }
  mesh(new THREE.BoxGeometry(0.004, 0.016, 0.006), M.steelLight, 0, -0.026, -0.072, g); // trigger
  // magazine (moves on reload)
  const mag = new THREE.Group();
  const magLen = att.extMag ? 0.13 : 0.1;
  const mg = side([[0.032, -0.02], [0.022, -0.02 - magLen], [-0.008, -0.02 - magLen], [0.002, -0.02]], 0.018, 0.001);
  mesh(mg, M.steel, 0, 0, 0, mag);
  mesh(new THREE.BoxGeometry(0.024, 0.008, 0.044), M.polymer, 0, -0.022 - magLen, -0.008, mag);
  g.add(mag);
  // sights
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.006, 0.008, 0.006), M.steel, s * 0.006, 0.038, -0.012, g);
  mesh(new THREE.BoxGeometry(0.004, 0.007, 0.005), M.steel, 0, 0.0375, -0.178, g);
  mesh(new THREE.CircleGeometry(0.0012, 8), M.sightDot, 0, 0.0395, -0.1752, g);
  let sightY = 0.0405;
  let sightZ = -0.012;
  if (att.optic) {
    sightY = 0.034 + reflex(g, 0.034, -0.05);
    sightZ = -0.05;
  }
  let mz = -0.195;
  if (att.brake) mz = brake(g, -0.19, 0.016, 0.009);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.016, mz);
  g.add(muzzle);
  return { group: g, mag, muzzle, sightY, sightZ, grip: new THREE.Vector3(0, -0.06, 0.012), support: new THREE.Vector3(-0.012, -0.07, 0.005), action: null };
}

function smg(att: GunAttachments): GunBuild {
  const M = gunMaterials();
  const g = new THREE.Group();
  // upper receiver
  const upper = side([[0, 0.0], [0.33, 0.0], [0.33, 0.045], [0.31, 0.05], [0.02, 0.05], [0, 0.04]], 0.04, 0.003);
  mesh(upper, M.steel, 0, 0, 0, g);
  // lower: magwell, grip, trigger guard
  const lower = side([
    [0.03, 0], [0.24, 0], [0.24, -0.03], [0.205, -0.034], [0.19, -0.03], [0.13, -0.03], [0.128, -0.052], [0.095, -0.056],
    [0.085, -0.04], [0.07, -0.13], [0.03, -0.128], [0.045, -0.03], [0.03, -0.022],
  ], 0.036, 0.003, [[[0.122, -0.031], [0.122, -0.048], [0.098, -0.05], [0.09, -0.04], [0.093, -0.031]]]);
  mesh(lower, M.polymer, 0, 0, 0, g);
  // barrel shroud with vents
  mesh(cyl(0.017, 0.12, 14), M.steel, 0, 0.026, -0.39, g);
  for (let i = 0; i < 5; i++) mesh(new THREE.BoxGeometry(0.036, 0.008, 0.012), M.polymer, 0, 0.026, -0.345 - i * 0.02, g);
  // charging handle + rail
  mesh(new THREE.BoxGeometry(0.012, 0.012, 0.03), M.steelLight, -0.024, 0.04, -0.27, g);
  rail(g, M.steel, -0.3, -0.03, 0.05);
  // folding wire stock
  const stock = side([[0, 0.035], [-0.2, 0.03], [-0.22, 0.015], [-0.22, -0.06], [-0.2, -0.065], [-0.18, -0.06], [-0.18, 0.0], [0, 0.005]], 0.03, 0.002,
    [[[-0.02, 0.025], [-0.17, 0.02], [-0.17, 0.008], [-0.02, 0.012]], [[-0.195, 0.01], [-0.21, 0.01], [-0.21, -0.05], [-0.195, -0.05]]]);
  mesh(stock, M.polymer, 0, 0, 0, g);
  // magazine (straight stick, in front of the grip)
  const mag = new THREE.Group();
  const ml = att.extMag ? 0.22 : 0.16;
  const mg = side([[0.235, -0.02], [0.235, -0.02 - ml], [0.2, -0.02 - ml], [0.195, -0.02]], 0.026, 0.002);
  mesh(mg, M.steel, 0, 0, 0, mag);
  mesh(new THREE.BoxGeometry(0.03, 0.01, 0.045), M.polymer, 0, -0.024 - ml, -0.215, mag);
  g.add(mag);
  // iron sights
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.006, 0.022, 0.012), M.steel, s * 0.008, 0.068, -0.05, g);
  mesh(new THREE.BoxGeometry(0.004, 0.022, 0.006), M.steel, 0, 0.066, -0.31, g);
  mesh(new THREE.CircleGeometry(0.0013, 8), M.sightDot, 0, 0.076, -0.3068, g);
  let sightY = 0.0775;
  let sightZ = -0.05;
  if (att.optic) {
    sightY = 0.062 + reflex(g, 0.062, -0.13);
    sightZ = -0.13;
  }
  let mz = -0.45;
  if (att.brake) mz = brake(g, -0.45, 0.026, 0.013);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.026, mz);
  g.add(muzzle);
  return { group: g, mag, muzzle, sightY, sightZ, grip: new THREE.Vector3(0, -0.07, -0.07), support: new THREE.Vector3(0, -0.04, -0.21), action: null };
}

function rifle(att: GunAttachments): GunBuild {
  const M = gunMaterials();
  const g = new THREE.Group();
  // stamped receiver + dust cover
  const recv = side([[0, -0.01], [0.3, -0.01], [0.3, 0.04], [0.285, 0.046], [0.02, 0.046], [0, 0.03]], 0.036, 0.002);
  mesh(recv, M.steel, 0, 0, 0, g);
  const cover = side([[0.005, 0.044], [0.285, 0.044], [0.27, 0.062], [0.03, 0.064], [0.005, 0.058]], 0.032, 0.003);
  mesh(cover, M.steelLight, 0, 0, 0, g);
  // trigger guard + pistol grip (wood)
  mesh(side([[0.13, -0.01], [0.13, -0.05], [0.07, -0.05], [0.07, -0.01], [0.075, -0.01], [0.075, -0.045], [0.125, -0.045], [0.125, -0.01]], 0.008, 0.001), M.steel, 0, 0, 0, g);
  mesh(side([[0.065, -0.01], [0.04, -0.12], [0.0, -0.118], [0.022, -0.008]], 0.03, 0.004), M.wood, 0, 0, 0, g);
  // stock (classic wood)
  mesh(side([[0.0, 0.03], [-0.36, 0.0], [-0.37, -0.012], [-0.37, -0.12], [-0.34, -0.125], [-0.06, -0.035], [0.0, -0.01]], 0.04, 0.005), M.wood, 0, 0, 0, g);
  mesh(new THREE.BoxGeometry(0.042, 0.11, 0.012), M.polymer, 0, -0.06, 0.372, g); // butt plate
  // handguard (wood, lower + upper with gas tube)
  mesh(side([[0.3, -0.008], [0.52, -0.004], [0.52, 0.03], [0.3, 0.032]], 0.046, 0.006), M.wood, 0, 0, 0, g);
  mesh(cyl(0.012, 0.22, 10), M.wood, 0, 0.052, -0.41, g);
  mesh(cyl(0.008, 0.06, 8), M.steel, 0, 0.052, -0.55, g);
  // barrel, front sight tower, muzzle
  mesh(cyl(0.009, 0.32, 10), M.steel, 0, 0.018, -0.66, g);
  mesh(side([[0.73, 0.012], [0.78, 0.012], [0.775, 0.06], [0.755, 0.06]], 0.018, 0.002), M.steel, 0, 0, 0, g);
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.003, 0.028, 0.008), M.steel, s * 0.008, 0.074, -0.767, g); // protective ears
  mesh(new THREE.BoxGeometry(0.003, 0.022, 0.004), M.steel, 0, 0.07, -0.767, g); // front post
  mesh(new THREE.CircleGeometry(0.0013, 8), M.sightDot, 0, 0.0795, -0.7645, g);
  // rear sight leaf + notch
  mesh(side([[0.3, 0.046], [0.36, 0.046], [0.36, 0.07], [0.31, 0.068]], 0.026, 0.002), M.steel, 0, 0, 0, g);
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.008, 0.012, 0.006), M.steel, s * 0.0062, 0.0755, -0.335, g);
  // curved magazine
  const mag = new THREE.Group();
  const ext = att.extMag ? 1.3 : 1;
  const curve: [number, number][] = [];
  const back: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const a = t * 0.55 * ext;
    const r0 = 0.5, r1 = 0.55;
    curve.push([0.235 + (Math.sin(a) * r1), -0.01 - (r1 - Math.cos(a) * r1) * 0.2 - t * 0.2 * ext]);
    back.unshift([0.175 + Math.sin(a) * r0, -0.01 - (r0 - Math.cos(a) * r0) * 0.2 - t * 0.2 * ext]);
  }
  const mg = side([...curve, ...back], 0.028, 0.002);
  mesh(mg, M.steel, 0, 0, 0, mag);
  for (let i = 1; i < 5; i++) {
    const t = i / 5;
    const a = t * 0.55 * ext;
    mesh(new THREE.BoxGeometry(0.03, 0.004, 0.06), M.steelLight, 0, -0.01 - t * 0.2 * ext - (0.52 - Math.cos(a) * 0.52) * 0.2, -(0.205 + Math.sin(a) * 0.52), mag).rotation.x = a * 0.9;
  }
  g.add(mag);
  let sightY = 0.081;
  let sightZ = -0.335;
  if (att.optic) {
    // side-rail optic mount over the dust cover
    mesh(new THREE.BoxGeometry(0.03, 0.03, 0.09), M.steel, 0, 0.078, -0.16, g);
    sightY = 0.093 + reflex(g, 0.093, -0.17);
    sightZ = -0.17;
  }
  // muzzle brake (stock slant brake unless upgraded)
  let mz = -0.82;
  if (att.brake) mz = brake(g, -0.82, 0.018, 0.011);
  else mesh(cyl(0.012, 0.04, 8), M.steel, 0, 0.018, -0.84, g);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.018, att.brake ? mz : -0.86);
  g.add(muzzle);
  return { group: g, mag, muzzle, sightY, sightZ, grip: new THREE.Vector3(0, -0.065, -0.035), support: new THREE.Vector3(0, -0.01, -0.42), action: null };
}

function shotgun(att: GunAttachments): GunBuild {
  const M = gunMaterials();
  const g = new THREE.Group();
  // receiver
  mesh(side([[0, -0.03], [0.22, -0.03], [0.22, 0.04], [0.2, 0.05], [0.02, 0.05], [0, 0.035]], 0.042, 0.004), M.steel, 0, 0, 0, g);
  // barrel + magazine tube
  mesh(cyl(0.012, 0.52, 12), M.steel, 0, 0.034, -0.48, g);
  mesh(cyl(0.013, 0.42, 12), M.steelLight, 0, 0.004, -0.43, g);
  mesh(new THREE.BoxGeometry(0.008, 0.004, 0.5), M.steel, 0, 0.049, -0.47, g); // vent rib
  mesh(new THREE.BoxGeometry(0.004, 0.009, 0.006), M.steel, 0, 0.055, -0.73, g); // bead post
  mesh(new THREE.SphereGeometry(0.0028, 8, 6), M.brass, 0, 0.061, -0.73, g); // bead
  mesh(new THREE.BoxGeometry(0.012, 0.006, 0.02), M.steel, 0, 0.053, -0.03, g); // rear notch block
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(0.004, 0.006, 0.006), M.steel, s * 0.0045, 0.058, -0.03, g);
  // pump forend (animated)
  const pump = new THREE.Group();
  mesh(side([[0.3, -0.018], [0.5, -0.018], [0.5, 0.022], [0.3, 0.022]], 0.05, 0.008), M.polymer, 0, 0, 0, pump);
  for (let i = 0; i < 7; i++) mesh(new THREE.BoxGeometry(0.052, 0.04, 0.006), M.steel, 0, 0.002, -0.32 - i * 0.026, pump);
  g.add(pump);
  // trigger guard, grip-stock (wood)
  mesh(side([[0.16, -0.03], [0.16, -0.066], [0.1, -0.066], [0.1, -0.03], [0.105, -0.03], [0.105, -0.06], [0.155, -0.06], [0.155, -0.03]], 0.008, 0.001), M.steel, 0, 0, 0, g);
  mesh(side([[0.03, 0.035], [-0.05, 0.02], [-0.38, 0.0], [-0.39, -0.01], [-0.39, -0.14], [-0.36, -0.145], [-0.1, -0.075], [0.05, -0.03]], 0.044, 0.006), M.wood, 0, 0, 0, g);
  mesh(new THREE.BoxGeometry(0.046, 0.13, 0.016), M.polymer, 0, -0.07, 0.392, g);
  // "magazine" = shell being loaded (moves on reload)
  const mag = new THREE.Group();
  mesh(cyl(0.011, 0.065, 10), new THREE.MeshStandardMaterial({ color: '#a8231a', roughness: 0.5 }), 0, -0.03, -0.12, mag);
  mesh(cyl(0.0115, 0.015, 10), M.brass, 0, -0.03, -0.08, mag);
  mag.visible = true;
  g.add(mag);
  let sightY = 0.061;
  let sightZ = -0.03;
  if (att.optic) {
    rail(g, M.steel, -0.2, -0.02, 0.05);
    sightY = 0.06 + reflex(g, 0.06, -0.1);
    sightZ = -0.1;
  }
  let mz = -0.74;
  if (att.brake) mz = brake(g, -0.74, 0.034, 0.013);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.034, mz);
  g.add(muzzle);
  return { group: g, mag, muzzle, sightY, sightZ, grip: new THREE.Vector3(0, -0.06, 0.04), support: new THREE.Vector3(0, -0.02, -0.4), action: pump };
}

/** Merged single-mesh rifle for armed zombies (one draw call). */
let zombieRifle: { geometry: THREE.BufferGeometry; muzzle: THREE.Vector3 } | null = null;

export function zombieRifleGeometry(): { geometry: THREE.BufferGeometry; muzzle: THREE.Vector3 } {
  if (zombieRifle) return zombieRifle;
  const b = buildGun('rifle');
  b.group.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const tint = new THREE.Color();
  b.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    if (!('color' in mat)) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    tint.copy(mat.color);
    if (mat === gunMaterials().wood) tint.set('#7a4a2a');
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = tint.r;
      col[i * 3 + 1] = tint.g;
      col[i * 3 + 2] = tint.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  });
  const merged = mergeSimple(parts);
  zombieRifle = { geometry: merged, muzzle: b.muzzle.position.clone() };
  return zombieRifle;
}

function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += p.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, o * 3);
    nor.set(p.attributes.normal.array as Float32Array, o * 3);
    col.set(p.attributes.color.array as Float32Array, o * 3);
    o += p.attributes.position.count;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
