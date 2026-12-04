import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { normalMap, texture, type TextureKey } from '../Textures';

/**
 * Static level batching.
 *
 * Every piece of level geometry is transformed into world space, gets
 * world-projected UVs (so texel density is identical on a 30 m wall and a
 * 30 cm sill) plus a per-vertex tint, and is appended to a bucket per
 * material. `finish()` merges each bucket into a single mesh — the entire
 * map renders in a couple of dozen draw calls.
 */

export type MatKey =
  | 'sand' | 'sandstone' | 'plaster' | 'brick' | 'cobble' | 'asphalt' | 'concrete'
  | 'wood' | 'rooftile' | 'corrugated' | 'metal' | 'paint' | 'chrome' | 'fabric' | 'tile'
  | 'bark' | 'leaves' | 'chainlink' | 'glass' | 'crate' | 'rubber' | 'dark' | 'signs' | 'clock' | 'graffiti' | 'lamp';

interface MatDef {
  tex?: TextureKey;
  /** Metres covered by one texture tile (world UV mode). */
  uv?: number;
  normal?: number;
  rough: number;
  metal?: number;
  alphaTest?: number;
  double?: boolean;
  transparent?: boolean;
  emissive?: string;
  decal?: boolean;
  env?: number;
}

const DEFS: Record<MatKey, MatDef> = {
  sand: { tex: 'sand', uv: 6, normal: 1.6, rough: 1 },
  sandstone: { tex: 'sandstone', uv: 2.6, normal: 2.4, rough: 0.92 },
  plaster: { tex: 'plaster', uv: 3.2, normal: 1.4, rough: 0.9 },
  brick: { tex: 'brick', uv: 2, normal: 2.5, rough: 0.9 },
  cobble: { tex: 'cobble', uv: 3.4, normal: 3, rough: 0.85 },
  asphalt: { tex: 'asphalt', uv: 5, normal: 1.4, rough: 0.95 },
  concrete: { tex: 'concrete', uv: 3.5, normal: 1.4, rough: 0.92 },
  wood: { tex: 'wood', uv: 1.4, normal: 1.8, rough: 0.85 },
  rooftile: { tex: 'rooftile', uv: 1.8, normal: 3, rough: 0.8 },
  corrugated: { tex: 'corrugated', uv: 2.4, normal: 3.5, rough: 0.6, metal: 0.35 },
  metal: { tex: 'metal', uv: 1.5, normal: 0.8, rough: 0.55, metal: 0.6 },
  paint: { tex: 'metal', uv: 2.5, normal: 0.4, rough: 0.38, metal: 0.25, env: 1.2 },
  chrome: { rough: 0.25, metal: 0.95, env: 1.4 },
  fabric: { tex: 'fabric', uv: 2, normal: 1, rough: 0.95, double: true },
  tile: { tex: 'tile', uv: 1.6, normal: 1.6, rough: 0.55 },
  bark: { tex: 'bark', uv: 1.2, normal: 2.5, rough: 0.95 },
  leaves: { tex: 'leaves', rough: 0.8, alphaTest: 0.5, double: true },
  chainlink: { tex: 'chainlink', uv: 0.6, rough: 0.5, metal: 0.6, alphaTest: 0.4, double: true },
  glass: { tex: 'glass', uv: 1.5, rough: 0.12, metal: 0.7, env: 1.6 },
  crate: { tex: 'crate', normal: 2, rough: 0.85 },
  rubber: { rough: 0.95 },
  dark: { rough: 1 },
  signs: { tex: 'signs', rough: 0.6, emissive: '#000000' },
  clock: { tex: 'clock', rough: 0.6 },
  graffiti: { tex: 'graffiti', rough: 0.9, transparent: true, decal: true },
  lamp: { rough: 0.4, emissive: '#ffd9a0' },
};

const materials = new Map<MatKey, THREE.MeshStandardMaterial>();

export function material(key: MatKey): THREE.MeshStandardMaterial {
  let m = materials.get(key);
  if (m) return m;
  const d = DEFS[key];
  m = new THREE.MeshStandardMaterial({
    map: d.tex ? texture(d.tex) : null,
    normalMap: d.tex && d.normal ? normalMap(d.tex, d.normal) : null,
    roughness: d.rough,
    metalness: d.metal ?? 0,
    vertexColors: true,
    alphaTest: d.alphaTest ?? 0,
    side: d.double ? THREE.DoubleSide : THREE.FrontSide,
    transparent: !!d.transparent,
    envMapIntensity: d.env ?? 0.6,
  });
  if (d.emissive) {
    m.emissive.set(d.emissive);
    if (key === 'lamp') m.emissiveIntensity = 2.2;
  }
  if (d.decal) {
    m.depthWrite = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
  }
  if (key === 'leaves' || key === 'chainlink') {
    // Leaves are cut from the canvas alpha; shadow pass honours alphaTest too.
    m.shadowSide = THREE.DoubleSide;
  }
  materials.set(key, m);
  return m;
}

export interface AddOpts {
  color?: THREE.ColorRepresentation;
  /** 'world' (default for tiled mats) projects UVs from world position; 'keep' uses the geometry's own UVs. */
  uv?: 'world' | 'keep';
  /** UV scale override (metres per tile). */
  uvScale?: number;
  cast?: boolean;
}

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();

export class Builder {
  private buckets = new Map<string, THREE.BufferGeometry[]>();
  private tris = 0;

  /** Add a geometry (consumed — do not reuse) transformed by `matrix`. */
  add(geo: THREE.BufferGeometry, mat: MatKey, matrix: THREE.Matrix4 | null, opts: AddOpts = {}): void {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (matrix) g.applyMatrix4(matrix);
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    const def = DEFS[mat];
    const mode = opts.uv ?? (def.uv ? 'world' : 'keep');
    const pos = g.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    if (mode === 'world' || !g.attributes.uv) {
      const scale = 1 / (opts.uvScale ?? def.uv ?? 1);
      const uv = new Float32Array(count * 2);
      for (let i = 0; i < count; i += 3) {
        // face normal decides the projection plane for the whole triangle
        _v.fromBufferAttribute(pos, i);
        _a.fromBufferAttribute(pos, i + 1).sub(_v);
        _b.fromBufferAttribute(pos, i + 2).sub(_v);
        _n.crossVectors(_a, _b);
        const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
        for (let k = 0; k < 3; k++) {
          _v.fromBufferAttribute(pos, i + k);
          let u: number, v: number;
          if (ay >= ax && ay >= az) {
            u = _v.x;
            v = _v.z;
          } else if (ax >= az) {
            u = _v.z * Math.sign(_n.x || 1);
            v = _v.y;
          } else {
            u = -_v.x * Math.sign(_n.z || 1);
            v = _v.y;
          }
          uv[(i + k) * 2] = u * scale;
          uv[(i + k) * 2 + 1] = v * scale;
        }
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    _c.set(opts.color ?? '#ffffff');
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      col[i * 3] = _c.r;
      col[i * 3 + 1] = _c.g;
      col[i * 3 + 2] = _c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const key = `${mat}|${opts.cast === false ? 0 : 1}`;
    let list = this.buckets.get(key);
    if (!list) this.buckets.set(key, (list = []));
    list.push(g);
    this.tris += count / 3;
  }

  get triangleCount(): number {
    return this.tris;
  }

  /** Merge all buckets into meshes added to `group`. */
  finish(group: THREE.Group): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [key, list] of this.buckets) {
      const [mat, cast] = key.split('|') as [MatKey, string];
      // Merge in chunks to keep individual buffers reasonable and allow culling.
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, material(mat));
      mesh.castShadow = cast === '1' && mat !== 'graffiti' && mat !== 'lamp';
      mesh.receiveShadow = mat !== 'lamp';
      mesh.name = `level_${mat}`;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      out.push(mesh);
    }
    this.buckets.clear();
    return out;
  }
}
