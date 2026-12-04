import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { normalMap, texture } from '../Textures';

/**
 * Procedural, skinned humanoid zombie bodies.
 *
 * A 20-bone skeleton drives one SkinnedMesh per zombie (a single draw call).
 * The body is modelled from lathed anatomical profiles (torso, arms, legs),
 * a sculpted head with jaw, hands with fingers and shoes. Limb profiles span
 * their joints and are weighted smoothly across them, so elbows, knees,
 * shoulders and the spine bend without seams. Clothing, skin, blood and grime
 * are painted into vertex colours per outfit; geometry is cached per
 * (outfit, build) and shared by every zombie that uses it.
 */

export const enum B {
  Hips, Spine, Chest, Neck, Head, Jaw,
  ShoulderL, UpperArmL, ForearmL, HandL,
  ShoulderR, UpperArmR, ForearmR, HandR,
  ThighL, ShinL, FootL, ThighR, ShinR, FootR,
}

/** [parent, x, y, z] bind offsets relative to parent (metres, model faces -Z). */
const BONES: [number, number, number, number][] = [
  [-1, 0, 0.98, 0], // hips
  [B.Hips, 0, 0.12, 0],
  [B.Spine, 0, 0.2, 0],
  [B.Chest, 0, 0.2, 0],
  [B.Neck, 0, 0.1, 0],
  [B.Head, 0, 0.02, -0.03],
  [B.Chest, -0.07, 0.14, 0],
  [B.ShoulderL, -0.135, 0.01, 0],
  [B.UpperArmL, 0, -0.29, 0],
  [B.ForearmL, 0, -0.25, 0],
  [B.Chest, 0.07, 0.14, 0],
  [B.ShoulderR, 0.135, 0.01, 0],
  [B.UpperArmR, 0, -0.29, 0],
  [B.ForearmR, 0, -0.25, 0],
  [B.Hips, -0.098, -0.06, 0],
  [B.ThighL, 0, -0.44, 0],
  [B.ShinL, 0, -0.4, 0],
  [B.Hips, 0.098, -0.06, 0],
  [B.ThighR, 0, -0.44, 0],
  [B.ShinR, 0, -0.4, 0],
];
export const BONE_COUNT = BONES.length;

export type Build = 'normal' | 'thin' | 'heavy';
export type Hair = 'none' | 'short' | 'long' | 'cap' | 'helmet' | 'hardhat' | 'hood';

export interface Outfit {
  id: string;
  skin: string;
  shirt: string;
  pants: string;
  shoes: string;
  /** Sleeve ends at this height (1.46 sleeveless, 1.3 short, 0.96 long). */
  sleeve: number;
  /** Trousers end at this height (0.1 full length, 0.55 shorts). */
  pantsEnd: number;
  hair: Hair;
  hairColor: string;
  vest?: string;
  stripes?: string;
  tie?: string;
  belt?: string;
  gloves?: string;
  backpack?: string;
  /** 0..1 amount of blood. */
  blood: number;
  /** 0..1 amount of tearing on sleeves / hems. */
  torn: number;
}

const SKINS = ['#9aa087', '#b6a898', '#a99a7f', '#8b9589', '#a58f7a', '#c0b0a0'];

export const OUTFITS: Record<string, Omit<Outfit, 'skin'>> = {
  tee: { id: 'tee', shirt: '#7a2a24', pants: '#34445e', shoes: '#e0dcd0', sleeve: 1.3, pantsEnd: 0.1, hair: 'short', hairColor: '#2a2018', belt: '#2a1a10', blood: 0.5, torn: 0.5 },
  office: { id: 'office', shirt: '#dcd8cc', pants: '#2a2a30', shoes: '#1a1410', sleeve: 0.96, pantsEnd: 0.1, hair: 'short', hairColor: '#4a3a2a', tie: '#7a1a20', belt: '#111111', blood: 0.7, torn: 0.4 },
  worker: { id: 'worker', shirt: '#5a5e60', pants: '#7a6a48', shoes: '#4a3420', sleeve: 0.96, pantsEnd: 0.1, hair: 'hardhat', hairColor: '#e0b020', vest: '#e86a1a', stripes: '#d8d8c8', blood: 0.45, torn: 0.3 },
  tank: { id: 'tank', shirt: '#cfc6b0', pants: '#4a5a3a', shoes: '#3a3a3a', sleeve: 1.46, pantsEnd: 0.55, hair: 'none', hairColor: '#222', blood: 0.6, torn: 0.7 },
  hoodie: { id: 'hoodie', shirt: '#5a5c60', pants: '#1e2028', shoes: '#d8d0c0', sleeve: 0.95, pantsEnd: 0.1, hair: 'hood', hairColor: '#5a5c60', blood: 0.4, torn: 0.5 },
  scrubs: { id: 'scrubs', shirt: '#3a7a7a', pants: '#3a7a7a', shoes: '#e8e8e0', sleeve: 1.3, pantsEnd: 0.1, hair: 'long', hairColor: '#1e1612', blood: 0.85, torn: 0.3 },
  runner: { id: 'runner', shirt: '#2a5a8a', pants: '#1a1a1e', shoes: '#c83a2a', sleeve: 1.3, pantsEnd: 0.1, hair: 'short', hairColor: '#1a1410', blood: 0.55, torn: 0.8 },
  brute: { id: 'brute', shirt: '#3a3a34', pants: '#262624', shoes: '#1a1612', sleeve: 1.46, pantsEnd: 0.1, hair: 'none', hairColor: '#111', belt: '#3a2a18', blood: 0.95, torn: 0.9 },
  police: { id: 'police', shirt: '#1e2a40', pants: '#14181f', shoes: '#0e0e0e', sleeve: 1.3, pantsEnd: 0.1, hair: 'cap', hairColor: '#141a26', vest: '#1a1a1a', belt: '#0a0a0a', gloves: '#141414', blood: 0.5, torn: 0.3 },
  soldier: { id: 'soldier', shirt: '#8c7c5c', pants: '#80714f', shoes: '#4a3a28', sleeve: 0.96, pantsEnd: 0.1, hair: 'helmet', hairColor: '#5a5a3e', vest: '#5c5a3c', belt: '#3a3424', gloves: '#2a2620', backpack: '#5a5236', blood: 0.45, torn: 0.35 },
};

export const OUTFITS_BY_KIND = {
  walker: ['tee', 'office', 'worker', 'tank', 'hoodie', 'scrubs'],
  runner: ['runner', 'tank', 'tee', 'hoodie'],
  brute: ['brute'],
  gunner: ['soldier', 'police'],
} as const;

// ------------------------------------------------------------------ helpers

function hash3(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type Profile = [number, number][];

interface PieceCtx {
  /** returns [boneA, boneB, weightB] for a bind-space vertex */
  weight: (p: THREE.Vector3) => [number, number, number];
  /** colour for a bind-space vertex (written into out) */
  color: (p: THREE.Vector3, out: THREE.Color) => void;
}

function lathe(profile: Profile, radial: number, cx: number, cz: number, zScale: number, xScale = 1): THREE.BufferGeometry {
  const pts = profile.map(([y, r]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const g = new THREE.LatheGeometry(pts, radial);
  g.scale(xScale, 1, zScale);
  g.translate(cx, 0, cz);
  return g;
}

const _p = new THREE.Vector3();
const _c = new THREE.Color();

function finish(g: THREE.BufferGeometry, ctx: PieceCtx): THREE.BufferGeometry {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    _p.fromBufferAttribute(pos, i);
    ctx.color(_p, _c);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
    const [a, b, w] = ctx.weight(_p);
    si[i * 4] = a;
    si[i * 4 + 1] = b;
    sw[i * 4] = 1 - w;
    sw[i * 4 + 1] = w;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  if (!g.index) {
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  return g;
}

function blend(a: number, b: number, t: number): [number, number, number] {
  if (t <= 0) return [a, a, 0];
  if (t >= 1) return [b, b, 0];
  return [a, b, t];
}

// ------------------------------------------------------------------ body builder

const cache = new Map<string, THREE.BufferGeometry>();

export function bodyKey(outfitId: string, skinIndex: number, build: Build): string {
  return `${outfitId}|${skinIndex}|${build}`;
}

export function getBodyGeometry(outfitId: string, skinIndex: number, build: Build): THREE.BufferGeometry {
  const key = bodyKey(outfitId, skinIndex, build);
  let g = cache.get(key);
  if (!g) {
    const base = OUTFITS[outfitId];
    g = buildBody({ ...base, skin: SKINS[skinIndex % SKINS.length] }, build, key.length * 31 + skinIndex * 7);
    cache.set(key, g);
  }
  return g;
}

export const SKIN_VARIANTS = SKINS.length;

function buildBody(o: Outfit, build: Build, seed: number): THREE.BufferGeometry {
  const tor = build === 'heavy' ? 1.38 : build === 'thin' ? 0.86 : 1;
  const arm = build === 'heavy' ? 1.45 : build === 'thin' ? 0.82 : 1;
  const leg = build === 'heavy' ? 1.3 : build === 'thin' ? 0.84 : 1;
  const armX = build === 'heavy' ? 0.255 : build === 'thin' ? 0.19 : 0.205;
  const pieces: THREE.BufferGeometry[] = [];

  const skin = new THREE.Color(o.skin);
  const shirt = new THREE.Color(o.shirt);
  const pants = new THREE.Color(o.pants);
  const shoes = new THREE.Color(o.shoes);
  const hairC = new THREE.Color(o.hairColor);
  const blood = new THREE.Color('#4a0806');
  const bloodWet = new THREE.Color('#6a0a08');
  const dirt = new THREE.Color('#3a3024');
  const dark = new THREE.Color('#120806');
  const sx = seed * 0.37;

  /** Apply blood / grime / mottling to a base colour. */
  const weather = (p: THREE.Vector3, base: THREE.Color, out: THREE.Color, kind: 'skin' | 'cloth') => {
    out.copy(base);
    const n1 = noise3(p.x * 9 + sx, p.y * 9, p.z * 9);
    const n2 = noise3(p.x * 23 + 5, p.y * 23 + sx, p.z * 23);
    if (kind === 'skin') {
      // mottled, bruised, veiny skin
      out.multiplyScalar(0.82 + n1 * 0.3);
      if (n2 > 0.72) out.lerp(new THREE.Color('#4a5a56'), (n2 - 0.72) * 1.6);
    } else {
      out.multiplyScalar(0.78 + n2 * 0.3);
      // grime toward the bottom of garments
      out.lerp(dirt, smooth(0.9, 0.1, p.y) * 0.35 * (0.5 + n1));
    }
    // blood: front of torso below the mouth, hands, random patches
    let b = 0;
    const front = p.z < -0.02 ? 1 : 0.3;
    if (Math.abs(p.x) < 0.09 && p.y > 1.05 && p.y < 1.62) b += 0.6 * front * (1 - Math.abs(p.x) / 0.09);
    if (p.y < 0.95 && Math.abs(p.x) > 0.16 && p.y > 0.75) b += 0.5;
    b += (n1 - 0.55) * 2.2;
    b *= o.blood;
    if (b > 0.25) out.lerp(n2 > 0.5 ? blood : bloodWet, Math.min(0.92, (b - 0.25) * 1.6));
  };

  // ---------- torso
  const torsoProfile: Profile = [
    [0.84, 0], [0.86, 0.11], [0.9, 0.152], [0.96, 0.163], [1.02, 0.152], [1.08, 0.136],
    [1.14, 0.138], [1.22, 0.15], [1.3, 0.165], [1.38, 0.176], [1.44, 0.172], [1.48, 0.148],
    [1.51, 0.1], [1.53, 0.056], [1.536, 0],
  ];
  const torsoR = torsoProfile.map(([y, r]): [number, number] => [y, r * tor * (build === 'heavy' && y < 1.25 && y > 0.95 ? 1.12 : 1)]);
  const torso = lathe(torsoR, 18, 0, 0.0, build === 'heavy' ? 0.72 : 0.62);
  // chest forward, shoulder blades back, gut for heavy
  {
    const pa = torso.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i), z = pa.getZ(i);
      let dz = 0;
      if (y > 1.2 && y < 1.46 && z < 0) dz -= 0.012 * Math.sin(((y - 1.2) / 0.26) * Math.PI);
      if (build === 'heavy' && y > 0.95 && y < 1.25 && z < 0) dz -= 0.04 * Math.sin(((y - 0.95) / 0.3) * Math.PI);
      if (y > 0.86 && y < 1.0 && z > 0) dz += 0.015 * Math.sin(((y - 0.86) / 0.14) * Math.PI);
      pa.setZ(i, z + dz);
    }
    torso.computeVertexNormals();
  }
  const sleeveless = o.sleeve > 1.44;
  pieces.push(finish(torso, {
    weight: (p) => {
      const y = p.y;
      if (y < 1.0) return [B.Hips, B.Hips, 0];
      if (y < 1.12) return blend(B.Hips, B.Spine, (y - 1.0) / 0.12);
      if (y < 1.22) return [B.Spine, B.Spine, 0];
      if (y < 1.32) return blend(B.Spine, B.Chest, (y - 1.22) / 0.1);
      if (y < 1.49) return [B.Chest, B.Chest, 0];
      return blend(B.Chest, B.Neck, (y - 1.49) / 0.045);
    },
    color: (p, out) => {
      const y = p.y;
      const torn = noise3(p.x * 30, p.y * 30, p.z * 30 + 3) * o.torn;
      const beltY = 0.955;
      if (y < beltY - 0.02 + torn * 0.04) {
        weather(p, pants, out, 'cloth');
      } else if (o.belt && y < beltY + 0.02) {
        out.set(o.belt);
      } else {
        // neckline / armholes expose skin
        const neck = y > 1.48 - (o.tie ? 0 : 0) || (o.tie ? false : y > 1.44 && Math.abs(p.x) < 0.06 && p.z < 0);
        const armhole = sleeveless && y > 1.34 && Math.abs(p.x) > 0.12;
        const rip = torn > 0.55 && y < 1.35;
        if (neck || armhole || rip) weather(p, skin, out, 'skin');
        else weather(p, shirt, out, 'cloth');
        if (o.vest && y > 1.0 && y < 1.47 && !(sleeveless && Math.abs(p.x) > 0.13)) {
          // vest painted directly where it overlaps (the extra shell is added below)
          weather(p, new THREE.Color(o.vest), out, 'cloth');
        }
      }
    },
  }));

  // ---------- neck
  pieces.push(finish(lathe([[1.46, 0.056 * tor], [1.55, 0.05 * Math.min(tor, 1.2)], [1.64, 0.047]], 10, 0, 0.005, 0.95), {
    weight: (p) => (p.y < 1.53 ? blend(B.Chest, B.Neck, (p.y - 1.47) / 0.06) : blend(B.Neck, B.Head, (p.y - 1.58) / 0.06)),
    color: (p, out) => {
      if (o.hair === 'hood' && p.z > -0.02) weather(p, shirt, out, 'cloth');
      else weather(p, skin, out, 'skin');
      if (o.blood > 0.6 && p.z < 0 && noise3(p.x * 40, p.y * 40, 1) > 0.5) out.lerp(blood, 0.7);
    },
  }));

  // ---------- head
  const HC = new THREE.Vector3(0, 1.716, -0.006);
  const head = new THREE.SphereGeometry(0.105, 20, 16);
  head.scale(0.92, 1.18, 1.06);
  {
    const pa = head.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      let x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
      // jaw: narrower and forward
      if (y < -0.03) {
        const t = smooth(-0.03, -0.12, y);
        x *= 1 - t * 0.14;
        if (z < 0) z *= 1 + t * 0.06;
      }
      // cheek hollows
      if (y > -0.05 && y < 0.0 && Math.abs(x) > 0.05 && z < -0.02) x *= 0.95;
      // brow ridge
      if (y > 0.018 && y < 0.05 && z < -0.07) z -= 0.007 * (1 - Math.abs(x) / 0.1);
      // eye sockets
      for (const ex of [-0.036, 0.036]) {
        const d = Math.hypot(x - ex, y - 0.006);
        if (d < 0.024 && z < -0.06) z += 0.011 * (1 - d / 0.024);
      }
      // nose
      if (z < -0.075 && Math.abs(x) < 0.026 && y > -0.035 && y < 0.03) {
        const t = (1 - Math.abs(x) / 0.026) * (1 - Math.abs(y + 0.005) / 0.033);
        z -= 0.022 * Math.max(0, t);
      }
      // flatten back of skull a touch
      if (z > 0.08) z = 0.08 + (z - 0.08) * 0.7;
      pa.setXYZ(i, x, y, z);
    }
    head.computeVertexNormals();
  }
  head.translate(HC.x, HC.y, HC.z);
  const coversHead = o.hair === 'helmet' || o.hair === 'hardhat' || o.hair === 'cap';
  pieces.push(finish(head, {
    weight: (p) => {
      const ly = p.y - HC.y, lz = p.z - HC.z;
      if (ly < -0.035 && lz < 0.03) return blend(B.Head, B.Jaw, smooth(-0.035, -0.06, ly));
      if (ly < -0.09) return blend(B.Head, B.Neck, 0.3);
      return [B.Head, B.Head, 0];
    },
    color: (p, out) => {
      const lx = p.x - HC.x, ly = p.y - HC.y, lz = p.z - HC.z;
      weather(p, skin, out, 'skin');
      // eyes: dark sockets with milky irises
      for (const ex of [-0.036, 0.036]) {
        const d = Math.hypot(lx - ex, ly - 0.006);
        if (lz < -0.05 && d < 0.026) {
          if (d < 0.009) out.set('#d6cfa0');
          else out.lerp(dark, 0.75 * (1 - d / 0.026) + 0.15);
        }
      }
      // mouth: dark gash with teeth
      if (lz < -0.06 && Math.abs(lx) < 0.035 && ly < -0.03 && ly > -0.058) {
        out.copy(Math.abs(ly + 0.044) < 0.006 && Math.abs(lx) < 0.028 ? new THREE.Color('#c8bc98') : dark);
      }
      // blood around mouth / chin
      if (lz < -0.04 && ly < -0.03 && Math.abs(lx) < 0.05 && noise3(lx * 60, ly * 60, 2) > 0.4 - o.blood * 0.3) out.lerp(bloodWet, 0.8);
      // hair line (short hair painted onto the scalp)
      if (!coversHead && (o.hair === 'short' || o.hair === 'long') && ly > 0.035 - (lz > 0 ? 0.06 : 0) && !(lz < -0.08 && ly < 0.06)) {
        out.copy(hairC).multiplyScalar(0.8 + noise3(p.x * 80, p.y * 80, p.z * 80) * 0.4);
        if (noise3(p.x * 14, p.y * 14, p.z * 14) > 0.72) weather(p, skin, out, 'skin'); // patchy
      }
    },
  }));
  // mouth interior (visible when the jaw drops)
  const mouth = new THREE.SphereGeometry(0.045, 8, 6);
  mouth.scale(1, 0.8, 0.8);
  mouth.translate(HC.x, HC.y - 0.04, HC.z - 0.03);
  pieces.push(finish(mouth, { weight: () => [B.Head, B.Head, 0], color: (_p, out) => out.set('#200606') }));
  // ears
  for (const s of [-1, 1]) {
    const ear = new THREE.SphereGeometry(0.026, 8, 6);
    ear.scale(0.45, 1.2, 0.85);
    ear.translate(HC.x + s * 0.097, HC.y + 0.002, HC.z + 0.008);
    pieces.push(finish(ear, { weight: () => [B.Head, B.Head, 0], color: (p, out) => weather(p, skin, out, 'skin') }));
  }
  // headwear / hair volume
  const headCol = (c: THREE.Color) => (p: THREE.Vector3, out: THREE.Color) => {
    out.copy(c).multiplyScalar(0.85 + noise3(p.x * 40, p.y * 40, p.z * 40) * 0.3);
    if (o.blood > 0.4 && noise3(p.x * 12 + 4, p.y * 12, p.z * 12) > 0.7) out.lerp(blood, 0.6);
  };
  if (o.hair === 'long') {
    const hair = new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    hair.scale(0.95, 1.12, 1.08);
    hair.rotateX(0.35);
    hair.translate(HC.x, HC.y + 0.012, HC.z + 0.012);
    pieces.push(finish(hair, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC) }));
    const tail = lathe([[1.48, 0], [1.5, 0.04], [1.6, 0.075], [1.7, 0.09], [1.74, 0]], 10, 0, 0.055, 0.6);
    pieces.push(finish(tail, { weight: (p) => blend(B.Neck, B.Head, (p.y - 1.55) / 0.12), color: headCol(hairC) }));
  } else if (o.hair === 'helmet') {
    const hel = new THREE.SphereGeometry(0.14, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    hel.scale(0.95, 0.95, 1.06);
    hel.translate(HC.x, HC.y + 0.01, HC.z + 0.008);
    pieces.push(finish(hel, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC) }));
    const rim = new THREE.TorusGeometry(0.135, 0.009, 4, 18);
    rim.rotateX(Math.PI / 2);
    rim.scale(0.96, 1, 1.07);
    rim.translate(HC.x, HC.y + 0.006, HC.z + 0.008);
    pieces.push(finish(rim, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC.clone().multiplyScalar(0.7)) }));
  } else if (o.hair === 'hardhat') {
    const hat = new THREE.SphereGeometry(0.125, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    hat.scale(0.98, 0.95, 1.08);
    hat.translate(HC.x, HC.y + 0.035, HC.z);
    pieces.push(finish(hat, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC) }));
    const brim = new THREE.CylinderGeometry(0.15, 0.15, 0.012, 18);
    brim.scale(0.95, 1, 1.12);
    brim.translate(HC.x, HC.y + 0.035, HC.z - 0.01);
    pieces.push(finish(brim, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC) }));
  } else if (o.hair === 'cap') {
    const cap = new THREE.SphereGeometry(0.115, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    cap.scale(0.98, 0.85, 1.05);
    cap.translate(HC.x, HC.y + 0.04, HC.z);
    pieces.push(finish(cap, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC) }));
    const visor = new THREE.CylinderGeometry(0.075, 0.075, 0.01, 12, 1, false, Math.PI / 2, Math.PI);
    visor.scale(1.1, 1, 1.2);
    visor.rotateX(-0.12);
    visor.translate(HC.x, HC.y + 0.04, HC.z - 0.09);
    pieces.push(finish(visor, { weight: () => [B.Head, B.Head, 0], color: headCol(hairC.clone().multiplyScalar(0.8)) }));
  } else if (o.hair === 'hood') {
    const hood = new THREE.SphereGeometry(0.135, 16, 12, Math.PI * 0.1, Math.PI * 1.8, 0, Math.PI * 0.72);
    hood.rotateY(Math.PI);
    hood.scale(1, 1.12, 1.08);
    hood.translate(HC.x, HC.y + 0.0, HC.z + 0.02);
    pieces.push(finish(hood, { weight: (p) => (p.y < 1.62 ? blend(B.Neck, B.Head, 0.5) : [B.Head, B.Head, 0]), color: (p, out) => weather(p, shirt, out, 'cloth') }));
  }

  // ---------- arms + hands
  const armProfile: Profile = [
    [0.885, 0], [0.89, 0.03], [0.93, 0.033], [1.0, 0.04], [1.08, 0.045], [1.15, 0.041], [1.19, 0.039],
    [1.25, 0.046], [1.33, 0.051], [1.4, 0.057], [1.45, 0.06], [1.48, 0.047], [1.497, 0],
  ];
  for (const side of [-1, 1]) {
    const L = side < 0;
    const ua = L ? B.UpperArmL : B.UpperArmR;
    const fa = L ? B.ForearmL : B.ForearmR;
    const hd = L ? B.HandL : B.HandR;
    const sleeveCut = o.sleeve;
    const prof = armProfile.map(([y, r]): [number, number] => {
      let rr = r * arm;
      // cuff ridge at the sleeve end
      if (sleeveCut < 1.44 && y > sleeveCut && y < sleeveCut + 0.05) rr += 0.006;
      return [y, rr];
    });
    const g = lathe(prof, 12, side * armX, 0, 0.92);
    pieces.push(finish(g, {
      weight: (p) => {
        const y = p.y;
        if (y > 1.43) return blend(ua, B.Chest, Math.min(0.55, (y - 1.43) / 0.07 * 0.55));
        if (y > 1.21) return [ua, ua, 0];
        if (y > 1.13) return blend(fa, ua, (y - 1.13) / 0.08);
        if (y > 0.93) return [fa, fa, 0];
        return blend(fa, hd, (0.93 - y) / 0.04);
      },
      color: (p, out) => {
        const ang = Math.atan2(p.z, p.x - side * armX);
        const jag = (noise3(Math.cos(ang) * 3, Math.sin(ang) * 3, side * 5) - 0.5) * 0.12 * o.torn;
        const covered = p.y > sleeveCut + jag;
        if (o.gloves && p.y < 0.93) out.set(o.gloves);
        else weather(p, covered ? shirt : skin, out, covered ? 'cloth' : 'skin');
      },
    }));
    // hand: palm + curled fingers + thumb
    const handCol = (p: THREE.Vector3, out: THREE.Color) => {
      if (o.gloves) out.set(o.gloves).multiplyScalar(0.9 + noise3(p.x * 50, p.y * 50, p.z * 50) * 0.2);
      else weather(p, skin, out, 'skin');
      if (!o.gloves && o.blood > 0.3) out.lerp(blood, 0.35 * o.blood);
    };
    const hx = side * armX;
    const palm = new THREE.SphereGeometry(1, 10, 8);
    palm.scale(0.022 * arm, 0.05 * Math.min(arm, 1.2), 0.043 * Math.min(arm, 1.25));
    palm.translate(hx, 0.85, 0);
    pieces.push(finish(palm, { weight: () => [hd, hd, 0], color: handCol }));
    for (let f = 0; f < 4; f++) {
      const fz = -0.03 + f * 0.02;
      const len = f === 0 || f === 3 ? 0.05 : 0.062;
      const cap = new THREE.CapsuleGeometry(0.0085 * Math.min(arm, 1.3), len, 3, 6);
      cap.translate(0, -len / 2, 0);
      cap.rotateX(0.0);
      cap.rotateZ(side * 0.25); // curl inward
      cap.translate(hx + side * 0.004, 0.81, fz * Math.min(arm, 1.25));
      pieces.push(finish(cap, { weight: () => [hd, hd, 0], color: handCol }));
    }
    const thumb = new THREE.CapsuleGeometry(0.01 * Math.min(arm, 1.3), 0.04, 3, 6);
    thumb.translate(0, -0.02, 0);
    thumb.rotateX(-0.6);
    thumb.rotateZ(side * 0.5);
    thumb.translate(hx - side * 0.012, 0.86, -0.042);
    pieces.push(finish(thumb, { weight: () => [hd, hd, 0], color: handCol }));
  }

  // ---------- legs + shoes
  const legProfile: Profile = [
    [0.08, 0], [0.085, 0.036], [0.12, 0.038], [0.2, 0.042], [0.3, 0.052], [0.38, 0.055], [0.46, 0.047],
    [0.52, 0.048], [0.62, 0.062], [0.72, 0.072], [0.82, 0.08], [0.9, 0.085], [0.96, 0.086], [0.99, 0.06], [1.0, 0],
  ];
  for (const side of [-1, 1]) {
    const L = side < 0;
    const th = L ? B.ThighL : B.ThighR;
    const sn = L ? B.ShinL : B.ShinR;
    const ft = L ? B.FootL : B.FootR;
    const lx = side * 0.098 * (build === 'heavy' ? 1.12 : 1);
    const prof = legProfile.map(([y, r]): [number, number] => {
      let rr = r * leg;
      if (y > o.pantsEnd && y < o.pantsEnd + 0.04 && o.pantsEnd > 0.15) rr += 0.007;
      if (o.pantsEnd < 0.15 && y < 0.2 && y > 0.1) rr += 0.006; // trouser hem over the shoe
      return [y, rr];
    });
    const g = lathe(prof, 12, lx, 0, 0.95);
    pieces.push(finish(g, {
      weight: (p) => {
        const y = p.y;
        if (y > 0.9) return blend(th, B.Hips, Math.min(0.7, (y - 0.9) / 0.1 * 0.7));
        if (y > 0.53) return [th, th, 0];
        if (y > 0.44) return blend(sn, th, (y - 0.44) / 0.09);
        if (y > 0.13) return [sn, sn, 0];
        return blend(sn, ft, (0.13 - y) / 0.05);
      },
      color: (p, out) => {
        const ang = Math.atan2(p.z, p.x - lx);
        const jag = (noise3(Math.cos(ang) * 3, Math.sin(ang) * 3, side * 7 + 2) - 0.5) * 0.1 * o.torn;
        const covered = p.y > o.pantsEnd + jag;
        weather(p, covered ? pants : skin, out, covered ? 'cloth' : 'skin');
        // knee tears
        if (covered && o.torn > 0.5 && Math.abs(p.y - 0.49) < 0.04 && p.z < 0 && noise3(p.x * 40, p.y * 40, side) > 0.55) weather(p, skin, out, 'skin');
      },
    }));
    const shoe = new THREE.SphereGeometry(1, 12, 8);
    shoe.scale(0.05 * Math.min(leg, 1.15), 0.048, 0.13 * Math.min(leg, 1.1));
    shoe.translate(lx, 0.05, -0.045);
    pieces.push(finish(shoe, {
      weight: () => [ft, ft, 0],
      color: (p, out) => {
        out.copy(shoes).multiplyScalar(0.85 + noise3(p.x * 50, p.y * 50, p.z * 50) * 0.25);
        out.lerp(dirt, 0.3);
        if (p.y < 0.025) out.set('#1a1612');
      },
    }));
    const sole = new THREE.BoxGeometry(0.1 * Math.min(leg, 1.15), 0.022, 0.26 * Math.min(leg, 1.1));
    sole.translate(lx, 0.011, -0.045);
    pieces.push(finish(sole, { weight: () => [ft, ft, 0], color: (_p, out) => out.set('#1c1814') }));
  }

  // ---------- gear
  if (o.vest) {
    const vestProf: Profile = [[0.99, 0.15], [1.08, 0.148], [1.22, 0.162], [1.32, 0.18], [1.42, 0.188], [1.47, 0.16]];
    const vest = lathe(vestProf.map(([y, r]): [number, number] => [y, (r + 0.022) * tor]), 16, 0, 0, build === 'heavy' ? 0.75 : 0.7);
    const vc = new THREE.Color(o.vest);
    const stripes = o.stripes ? new THREE.Color(o.stripes) : null;
    pieces.push(finish(vest, {
      weight: (p) => (p.y < 1.22 ? blend(B.Spine, B.Chest, (p.y - 1.12) / 0.1) : [B.Chest, B.Chest, 0]),
      color: (p, out) => {
        weather(p, vc, out, 'cloth');
        if (stripes && (Math.abs(p.y - 1.13) < 0.018 || Math.abs(p.y - 1.3) < 0.018)) out.copy(stripes);
        if (sleeveless && Math.abs(p.x) > 0.15 && p.y > 1.38) weather(p, skin, out, 'skin');
      },
    }));
    if (!o.stripes) {
      // magazine pouches on the front
      for (const px of [-0.08, 0, 0.08]) {
        const pouch = new THREE.BoxGeometry(0.065, 0.09, 0.04);
        pouch.translate(px * tor, 1.12, -0.13 * tor * 0.72 - 0.01);
        pieces.push(finish(pouch, { weight: () => [B.Spine, B.Spine, 0], color: (p, out) => weather(p, vc.clone().multiplyScalar(0.85), out, 'cloth') }));
      }
    }
  }
  if (o.backpack) {
    const pack = new THREE.BoxGeometry(0.26, 0.34, 0.13);
    const pa = pack.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) pa.setZ(i, pa.getZ(i) * (pa.getY(i) > 0 ? 1 : 0.85));
    pack.translate(0, 1.26, 0.15 * tor);
    const bc = new THREE.Color(o.backpack);
    pieces.push(finish(pack, { weight: () => [B.Chest, B.Chest, 0], color: (p, out) => weather(p, bc, out, 'cloth') }));
  }
  if (o.tie) {
    const tie = new THREE.BoxGeometry(0.045, 0.26, 0.012);
    const pa = tie.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) pa.setX(i, pa.getX(i) * (pa.getY(i) < 0 ? 1.4 : 0.8));
    tie.rotateZ(0.12);
    tie.translate(0.01, 1.32, -0.118);
    const tc = new THREE.Color(o.tie);
    pieces.push(finish(tie, { weight: () => [B.Chest, B.Chest, 0], color: (p, out) => weather(p, tc, out, 'cloth') }));
  }

  const merged = mergeGeometries(pieces, false)!;
  for (const g of pieces) g.dispose();
  merged.computeBoundingSphere();
  return merged;
}

// ------------------------------------------------------------------ skeleton & material

/** Fresh bone hierarchy in bind pose. Returns [root, bones]. */
export function createSkeletonBones(): THREE.Bone[] {
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONES.length; i++) {
    const [parent, x, y, z] = BONES[i];
    const b = new THREE.Bone();
    b.position.set(x, y, z);
    bones.push(b);
    if (parent >= 0) bones[parent].add(b);
  }
  return bones;
}

let bodyMat: THREE.MeshStandardMaterial | null = null;

export function bodyMaterial(): THREE.MeshStandardMaterial {
  if (!bodyMat) {
    const map = texture('zdetail');
    const nm = normalMap('zdetail', 1.5);
    bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map,
      normalMap: nm,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.82,
      metalness: 0,
      envMapIntensity: 0.5,
    });
  }
  return bodyMat;
}

/** Hitbox definitions: bone, size, offset, part. */
export const HITBOXES: { bone: number; size: [number, number, number]; off: [number, number, number]; part: 'head' | 'body' | 'limb' }[] = [
  { bone: B.Head, size: [0.22, 0.27, 0.24], off: [0, 0.11, -0.01], part: 'head' },
  { bone: B.Chest, size: [0.38, 0.3, 0.25], off: [0, 0.06, 0], part: 'body' },
  { bone: B.Spine, size: [0.32, 0.22, 0.22], off: [0, 0.04, 0], part: 'body' },
  { bone: B.Hips, size: [0.34, 0.18, 0.22], off: [0, -0.04, 0], part: 'body' },
  { bone: B.UpperArmL, size: [0.12, 0.3, 0.12], off: [0, -0.14, 0], part: 'limb' },
  { bone: B.UpperArmR, size: [0.12, 0.3, 0.12], off: [0, -0.14, 0], part: 'limb' },
  { bone: B.ForearmL, size: [0.11, 0.36, 0.11], off: [0, -0.17, 0], part: 'limb' },
  { bone: B.ForearmR, size: [0.11, 0.36, 0.11], off: [0, -0.17, 0], part: 'limb' },
  { bone: B.ThighL, size: [0.16, 0.44, 0.16], off: [0, -0.22, 0], part: 'limb' },
  { bone: B.ThighR, size: [0.16, 0.44, 0.16], off: [0, -0.22, 0], part: 'limb' },
  { bone: B.ShinL, size: [0.13, 0.42, 0.13], off: [0, -0.2, 0], part: 'limb' },
  { bone: B.ShinR, size: [0.13, 0.42, 0.13], off: [0, -0.2, 0], part: 'limb' },
];
