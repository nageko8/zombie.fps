import * as THREE from 'three';

/**
 * Procedurally painted canvas textures. Every surface texture is tileable and
 * gets a matching normal map derived from its luminance, so lit PBR materials
 * pick up mortar lines, cobble gaps, wood grain and corrugation without any
 * external image files.
 */

type Rand = () => number;
type Painter = (ctx: CanvasRenderingContext2D, size: number, rand: Rand) => void;

function mulberry32(seed: number): Rand {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ noise helpers

/** Tileable value-noise fBm field in [0,1], `size`×`size`. */
function fbm(rand: Rand, size: number, period: number, octaves: number, persistence = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  let p = period;
  for (let o = 0; o < octaves; o++) {
    const g = new Float32Array(p * p);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    const scale = p / size;
    for (let y = 0; y < size; y++) {
      const fy = y * scale;
      const yi = Math.floor(fy);
      let ty = fy - yi;
      ty = ty * ty * (3 - 2 * ty);
      const y0 = (yi % p) * p;
      const y1 = ((yi + 1) % p) * p;
      for (let x = 0; x < size; x++) {
        const fx = x * scale;
        const xi = Math.floor(fx);
        let tx = fx - xi;
        tx = tx * tx * (3 - 2 * tx);
        const x0 = xi % p;
        const x1 = (xi + 1) % p;
        const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * tx;
        const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * tx;
        out[y * size + x] += (a + (b - a) * ty) * amp;
      }
    }
    total += amp;
    amp *= persistence;
    p *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Multiply/brighten pixels by a field: v' = v * (1 + (f - 0.5) * amount). */
function applyField(ctx: CanvasRenderingContext2D, size: number, field: Float32Array, amount: number, tint?: [number, number, number]): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const k = 1 + (field[p] - 0.5) * amount;
    d[i] = Math.min(255, d[i] * k * (tint ? tint[0] : 1));
    d[i + 1] = Math.min(255, d[i + 1] * k * (tint ? tint[1] : 1));
    d[i + 2] = Math.min(255, d[i + 2] * k * (tint ? tint[2] : 1));
  }
  ctx.putImageData(img, 0, 0);
}

function grain(ctx: CanvasRenderingContext2D, size: number, rand: Rand, amount: number): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function blotches(ctx: CanvasRenderingContext2D, size: number, rand: Rand, color: string, count: number, maxR: number, alpha = 0.08): void {
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = alpha * (0.4 + rand());
    const x = rand() * size;
    const y = rand() * size;
    const r = 3 + rand() * maxR;
    // draw wrapped copies so the texture tiles
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
}

/** Random-walk hairline cracks. */
function cracks(ctx: CanvasRenderingContext2D, size: number, rand: Rand, count: number, color = 'rgba(40,30,20,0.55)'): void {
  ctx.strokeStyle = color;
  for (let c = 0; c < count; c++) {
    let x = rand() * size;
    let y = rand() * size;
    let a = rand() * Math.PI * 2;
    ctx.lineWidth = 0.6 + rand() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 6 + rand() * 14;
    for (let i = 0; i < steps; i++) {
      a += (rand() - 0.5) * 1.2;
      x += Math.cos(a) * (4 + rand() * 8);
      y += Math.sin(a) * (4 + rand() * 8);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function verticalGrime(ctx: CanvasRenderingContext2D, size: number, rand: Rand, count: number, color: string): void {
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const w = 2 + rand() * 14;
    const y0 = rand() * size;
    const len = 30 + rand() * size * 0.6;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.25 + rand() * 0.35;
    ctx.fillRect(x, y0, w, len);
    if (y0 + len > size) ctx.fillRect(x, y0 - size, w, len);
  }
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------------------ texture cache

const cache = new Map<string, THREE.CanvasTexture>();
const canvases = new Map<string, HTMLCanvasElement>();
let maxAniso = 8;

export function setMaxAnisotropy(v: number): void {
  maxAniso = Math.min(8, v);
}

function make(key: string, size: number, seed: number, paint: Painter, srgb = true): THREE.CanvasTexture {
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  paint(ctx, size, mulberry32(seed));
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  cache.set(key, t);
  canvases.set(key, canvas);
  return t;
}

/** Normal map from the luminance of a painted texture (Sobel, wrapped). */
function normalFrom(key: TextureKey, strength: number, invert = false): THREE.CanvasTexture {
  const nkey = `${key}__n`;
  const cached = cache.get(nkey);
  if (cached) return cached;
  base(key);
  const src = canvases.get(key)!;
  const size = src.width;
  const sd = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, size, size).data;
  const h = new Float32Array(size * size);
  for (let i = 0, p = 0; p < h.length; i += 4, p++) {
    const l = (sd[i] * 0.3 + sd[i + 1] * 0.59 + sd[i + 2] * 0.11) / 255;
    h[p] = invert ? 1 - l : l;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  cache.set(nkey, t);
  return t;
}

function base(key: TextureKey): THREE.CanvasTexture {
  return PAINTERS[key]();
}

/** Shared base texture (repeat 1, RepeatWrapping). Use with world-space UVs. */
export function texture(key: TextureKey): THREE.CanvasTexture {
  return base(key);
}

/** Shared normal map for a texture. */
export function normalMap(key: TextureKey, strength = 2): THREE.CanvasTexture {
  return normalFrom(key, strength);
}

/** Returns a clone sharing the image but with its own repeat. */
export function tex(key: TextureKey, repeatX = 1, repeatY = 1): THREE.Texture {
  const t = base(key).clone();
  t.repeat.set(repeatX, repeatY);
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ painters

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, font: string, fill: string, stroke?: string): void {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 6;
    ctx.strokeText(s, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(s, x, y);
}

const PAINTERS = {
  sand: () =>
    make('sand', 512, 11, (ctx, s, r) => {
      ctx.fillStyle = '#c4a476';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 4, 5, 0.55), 0.45);
      blotches(ctx, s, r, '#8d6f45', 50, 40, 0.06);
      blotches(ctx, s, r, '#e6cfa2', 40, 30, 0.07);
      for (let i = 0; i < 900; i++) {
        const c = r();
        ctx.fillStyle = c > 0.6 ? 'rgba(80,62,40,0.5)' : c > 0.3 ? 'rgba(245,230,200,0.45)' : 'rgba(120,100,70,0.5)';
        const sz = 1 + r() * 3;
        ctx.fillRect(r() * s, r() * s, sz, sz);
      }
      grain(ctx, s, r, 22);
    }),

  sandstone: () =>
    make('sandstone', 512, 23, (ctx, s, r) => {
      ctx.fillStyle = '#6a5236';
      ctx.fillRect(0, 0, s, s);
      const rows = 8;
      const h = s / rows;
      for (let y = 0; y < rows; y++) {
        let x = -r() * 60;
        while (x < s) {
          const w = 70 + r() * 70;
          const shade = 0.88 + r() * 0.2;
          const cr = 205 * shade, cg = 172 * shade, cb = 122 * shade;
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
          const inset = 2 + r() * 1.5;
          // chipped corners via slightly irregular polygon
          ctx.beginPath();
          ctx.moveTo(x + inset + r() * 3, y * h + inset);
          ctx.lineTo(x + w - inset - r() * 3, y * h + inset + r() * 2);
          ctx.lineTo(x + w - inset, y * h + h - inset - r() * 3);
          ctx.lineTo(x + inset + r() * 2, y * h + h - inset);
          ctx.closePath();
          ctx.fill();
          if (x + w > s) {
            ctx.save();
            ctx.translate(-s, 0);
            ctx.fill();
            ctx.restore();
          }
          // bevel highlight / shadow
          ctx.fillStyle = 'rgba(255,240,210,0.18)';
          ctx.fillRect(x + inset, y * h + inset, w - inset * 2, 3);
          ctx.fillStyle = 'rgba(60,40,20,0.22)';
          ctx.fillRect(x + inset, y * h + h - inset - 3, w - inset * 2, 3);
          x += w;
        }
      }
      applyField(ctx, s, fbm(r, s, 8, 5), 0.5);
      blotches(ctx, s, r, '#5d4426', 60, 26, 0.07);
      cracks(ctx, s, r, 10, 'rgba(70,50,28,0.5)');
      grain(ctx, s, r, 26);
    }),

  plaster: () =>
    make('plaster', 512, 37, (ctx, s, r) => {
      ctx.fillStyle = '#ece4d4';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 4, 6, 0.6), 0.22);
      blotches(ctx, s, r, '#b8a487', 70, 50, 0.05);
      verticalGrime(ctx, s, r, 26, 'rgba(110,90,60,0.6)');
      // patches where the plaster fell off, revealing brick
      for (let i = 0; i < 4; i++) {
        const x = r() * s, y = r() * s, w = 40 + r() * 60, hh = 22 + r() * 30;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(x, y, w / 2, hh / 2, r() * 0.6, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#7a5038';
        ctx.fillRect(x - w, y - hh, w * 2, hh * 2);
        for (let by = y - hh; by < y + hh; by += 9) {
          const off = (Math.floor(by / 9) % 2) * 10;
          for (let bx = x - w - off; bx < x + w; bx += 20) {
            ctx.fillStyle = `rgb(${140 + r() * 30},${80 + r() * 20},${55 + r() * 15})`;
            ctx.fillRect(bx + 1, by + 1, 18, 7);
          }
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(90,70,50,0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(x, y, w / 2, hh / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      cracks(ctx, s, r, 14);
      grain(ctx, s, r, 12);
    }),

  brick: () =>
    make('brick', 512, 43, (ctx, s, r) => {
      ctx.fillStyle = '#8a7c6a';
      ctx.fillRect(0, 0, s, s);
      const bh = s / 16;
      const bw = s / 6;
      for (let y = 0; y < 16; y++) {
        const off = (y % 2) * bw * 0.5;
        for (let x = -1; x < 7; x++) {
          const sh = 0.8 + r() * 0.35;
          ctx.fillStyle = `rgb(${158 * sh},${88 * sh},${62 * sh})`;
          ctx.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, bh - 4);
          ctx.fillStyle = 'rgba(255,220,190,0.12)';
          ctx.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, 2);
        }
      }
      applyField(ctx, s, fbm(r, s, 8, 4), 0.45);
      blotches(ctx, s, r, '#2a1a10', 40, 22, 0.08);
      grain(ctx, s, r, 26);
    }),

  cobble: () =>
    make('cobble', 512, 59, (ctx, s, r) => {
      // Jittered-grid Voronoi stones, wrapped for tiling.
      const n = 10;
      const cell = s / n;
      const pts: [number, number, number][] = [];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) pts.push([(x + 0.2 + r() * 0.6) * cell, (y + 0.2 + r() * 0.6) * cell, 0.75 + r() * 0.4]);
      const img = ctx.createImageData(s, s);
      const d = img.data;
      const field = fbm(r, s, 16, 3);
      for (let y = 0; y < s; y++) {
        for (let x = 0; x < s; x++) {
          const cx = Math.floor(x / cell);
          const cy = Math.floor(y / cell);
          let d1 = 1e9, d2 = 1e9, shade = 1;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const gx = (cx + ox + n) % n;
              const gy = (cy + oy + n) % n;
              const p = pts[gy * n + gx];
              const px = p[0] + (cx + ox - gx) * cell;
              const py = p[1] + (cy + oy - gy) * cell;
              const dd = Math.hypot(x - px, y - py);
              if (dd < d1) {
                d2 = d1;
                d1 = dd;
                shade = p[2];
              } else if (dd < d2) d2 = dd;
            }
          }
          const edge = d2 - d1;
          const stone = Math.min(1, edge / 6);
          const dome = 1 - Math.min(1, d1 / (cell * 0.75)) * 0.35;
          const f = 0.8 + field[y * s + x] * 0.4;
          const v = stone * dome * shade * f;
          const i = (y * s + x) * 4;
          d[i] = 60 + v * 140;
          d[i + 1] = 52 + v * 122;
          d[i + 2] = 42 + v * 95;
          d[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      blotches(ctx, s, r, '#3a2c1c', 30, 30, 0.08);
      grain(ctx, s, r, 18);
    }),

  asphalt: () =>
    make('asphalt', 512, 67, (ctx, s, r) => {
      ctx.fillStyle = '#4a4744';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 4, 5), 0.5);
      for (let i = 0; i < 5000; i++) {
        const v = 40 + r() * 110;
        ctx.fillStyle = `rgba(${v},${v * 0.97},${v * 0.92},0.6)`;
        ctx.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2);
      }
      blotches(ctx, s, r, '#1d1b19', 30, 50, 0.12); // oil stains
      blotches(ctx, s, r, '#a39478', 20, 40, 0.07); // sand dust
      cracks(ctx, s, r, 12, 'rgba(15,15,15,0.8)');
      grain(ctx, s, r, 20);
    }),

  concrete: () =>
    make('concrete', 512, 71, (ctx, s, r) => {
      ctx.fillStyle = '#a8a39a';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 4, 6, 0.6), 0.32);
      // form panel seams and tie holes
      ctx.strokeStyle = 'rgba(60,58,54,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, s / 2);
      ctx.lineTo(s, s / 2);
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(s / 2, s);
      ctx.stroke();
      ctx.fillStyle = 'rgba(50,48,44,0.7)';
      for (const [x, y] of [[s / 4, s / 4], [s * 0.75, s / 4], [s / 4, s * 0.75], [s * 0.75, s * 0.75]]) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      verticalGrime(ctx, s, r, 18, 'rgba(70,64,56,0.6)');
      blotches(ctx, s, r, '#5d574e', 40, 30, 0.07);
      cracks(ctx, s, r, 8);
      grain(ctx, s, r, 16);
    }),

  wood: () =>
    make('wood', 256, 79, (ctx, s, r) => {
      ctx.fillStyle = '#5a3e24';
      ctx.fillRect(0, 0, s, s);
      const planks = 4;
      const pw = s / planks;
      for (let i = 0; i < planks; i++) {
        const sh = 0.8 + r() * 0.35;
        ctx.fillStyle = `rgb(${150 * sh},${108 * sh},${68 * sh})`;
        ctx.fillRect(i * pw + 1.5, 0, pw - 3, s);
        ctx.strokeStyle = 'rgba(70,45,22,0.35)';
        for (let g = 0; g < 14; g++) {
          const x = i * pw + 3 + r() * (pw - 6);
          ctx.lineWidth = 0.5 + r();
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.bezierCurveTo(x + (r() - 0.5) * 6, s * 0.33, x + (r() - 0.5) * 6, s * 0.66, x, s);
          ctx.stroke();
        }
        // knot
        if (r() < 0.6) {
          ctx.fillStyle = 'rgba(60,35,15,0.6)';
          ctx.beginPath();
          ctx.ellipse(i * pw + pw / 2 + (r() - 0.5) * pw * 0.4, r() * s, 3, 7, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      applyField(ctx, s, fbm(r, s, 4, 4), 0.35);
      grain(ctx, s, r, 18);
    }),

  rooftile: () =>
    make('rooftile', 256, 83, (ctx, s, r) => {
      ctx.fillStyle = '#4a2416';
      ctx.fillRect(0, 0, s, s);
      const cols = 8;
      const rows = 6;
      const cw = s / cols;
      const rh = s / rows;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const sh = 0.8 + r() * 0.3;
          const g = ctx.createLinearGradient(x * cw, 0, x * cw + cw, 0);
          g.addColorStop(0, `rgb(${110 * sh},${48 * sh},${28 * sh})`);
          g.addColorStop(0.45, `rgb(${196 * sh},${98 * sh},${60 * sh})`);
          g.addColorStop(1, `rgb(${90 * sh},${40 * sh},${24 * sh})`);
          ctx.fillStyle = g;
          ctx.fillRect(x * cw + 1, y * rh + 2, cw - 2, rh - 1);
          ctx.fillStyle = 'rgba(30,10,5,0.5)';
          ctx.fillRect(x * cw, y * rh + rh - 4, cw, 4);
        }
      }
      blotches(ctx, s, r, '#3c3a2a', 30, 16, 0.12);
      grain(ctx, s, r, 18);
    }),

  corrugated: () =>
    make('corrugated', 256, 89, (ctx, s, r) => {
      const ridges = 12;
      const w = s / ridges;
      for (let i = 0; i < ridges; i++) {
        const g = ctx.createLinearGradient(i * w, 0, i * w + w, 0);
        g.addColorStop(0, '#8c8c8c');
        g.addColorStop(0.25, '#e8e8e8');
        g.addColorStop(0.5, '#cfcfcf');
        g.addColorStop(0.75, '#7a7a7a');
        g.addColorStop(1, '#8c8c8c');
        ctx.fillStyle = g;
        ctx.fillRect(i * w, 0, w, s);
      }
      blotches(ctx, s, r, '#6a3a1a', 40, 12, 0.25); // rust
      verticalGrime(ctx, s, r, 12, 'rgba(80,50,30,0.7)');
      for (let i = 0; i < 20; i++) {
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.beginPath();
        const x = r() * s, y = r() * s;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (r() - 0.5) * 30, y + (r() - 0.5) * 8);
        ctx.stroke();
      }
      grain(ctx, s, r, 14);
    }),

  metal: () =>
    make('metal', 256, 97, (ctx, s, r) => {
      ctx.fillStyle = '#b8b8b4';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 4, 5), 0.25);
      for (let i = 0; i < 80; i++) {
        ctx.strokeStyle = `rgba(${r() > 0.5 ? '255,255,255' : '40,40,40'},0.18)`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        const x = r() * s, y = r() * s;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (r() - 0.5) * 40, y + (r() - 0.5) * 10);
        ctx.stroke();
      }
      blotches(ctx, s, r, '#6e4528', 25, 10, 0.2);
      grain(ctx, s, r, 12);
    }),

  fabric: () =>
    make('fabric', 256, 101, (ctx, s, r) => {
      ctx.fillStyle = '#e8e2d6';
      ctx.fillRect(0, 0, s, s);
      // broad stripes (tinted by vertex colour into two tones)
      for (let x = 0; x < s; x += 64) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillRect(x, 0, 32, s);
      }
      for (let y = 0; y < s; y += 2) {
        ctx.fillStyle = 'rgba(0,0,0,0.05)';
        ctx.fillRect(0, y, s, 1);
      }
      for (let x = 0; x < s; x += 2) {
        ctx.fillStyle = 'rgba(0,0,0,0.04)';
        ctx.fillRect(x, 0, 1, s);
      }
      blotches(ctx, s, r, '#6d5a40', 30, 20, 0.08);
      verticalGrime(ctx, s, r, 10, 'rgba(90,70,50,0.5)');
      grain(ctx, s, r, 10);
    }),

  tile: () =>
    make('tile', 256, 107, (ctx, s, r) => {
      ctx.fillStyle = '#6d6252';
      ctx.fillRect(0, 0, s, s);
      const n = 4;
      const t = s / n;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const alt = (x + y) % 2 === 0;
          const sh = 0.9 + r() * 0.15;
          ctx.fillStyle = alt ? `rgb(${214 * sh},${196 * sh},${160 * sh})` : `rgb(${170 * sh},${110 * sh},${78 * sh})`;
          ctx.fillRect(x * t + 2, y * t + 2, t - 4, t - 4);
        }
      }
      applyField(ctx, s, fbm(r, s, 4, 4), 0.3);
      cracks(ctx, s, r, 5);
      grain(ctx, s, r, 12);
    }),

  bark: () =>
    make('bark', 256, 113, (ctx, s, r) => {
      ctx.fillStyle = '#6b5640';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 16) {
        const sh = 0.8 + r() * 0.3;
        ctx.fillStyle = `rgb(${130 * sh},${106 * sh},${78 * sh})`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        for (let x = 0; x <= s; x += 16) ctx.lineTo(x, y + 10 + Math.sin(x * 0.1 + y) * 3);
        ctx.lineTo(s, y + 4);
        ctx.lineTo(0, y + 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(40,28,18,0.6)';
        ctx.fillRect(0, y + 12, s, 3);
      }
      grain(ctx, s, r, 24);
    }),

  chainlink: () =>
    make('chainlink', 128, 211, (ctx, s) => {
      // galvanised diamond mesh on a transparent background (alpha-tested)
      ctx.clearRect(0, 0, s, s);
      const n = 8, step = s / n;
      ctx.lineWidth = 2.2;
      for (let i = -n; i <= n * 2; i++) {
        for (const dir of [1, -1]) {
          ctx.strokeStyle = dir > 0 ? '#9a9c98' : '#b4b6b0';
          ctx.beginPath();
          ctx.moveTo(i * step, 0);
          ctx.lineTo(i * step + dir * s, s);
          ctx.stroke();
        }
      }
    }),

  leaves: () =>
    make('leaves', 256, 127, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      // A single palm frond: central rib along X, leaflets angled toward the tip.
      ctx.strokeStyle = '#4c5a26';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, s / 2);
      ctx.quadraticCurveTo(s * 0.5, s * 0.46, s, s * 0.52);
      ctx.stroke();
      for (let i = 0; i < 44; i++) {
        const t = i / 44;
        const x = t * s * 0.98;
        const y = s / 2 - Math.sin(t * Math.PI) * 6;
        const len = (Math.sin(t * Math.PI) * 0.8 + 0.2) * s * 0.45;
        for (const side of [-1, 1]) {
          const sh = 0.75 + r() * 0.35;
          ctx.strokeStyle = `rgb(${88 * sh},${118 * sh},${48 * sh})`;
          ctx.lineWidth = 3 + r() * 2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + len * 0.35, y + side * len * 0.5, x + len * 0.55, y + side * len * (0.85 + r() * 0.15));
          ctx.stroke();
        }
      }
    }),

  glass: () =>
    make('glass', 128, 131, (ctx, s, r) => {
      ctx.fillStyle = '#1c2228';
      ctx.fillRect(0, 0, s, s);
      const g = ctx.createLinearGradient(0, 0, s, s);
      g.addColorStop(0, 'rgba(160,180,200,0.18)');
      g.addColorStop(0.5, 'rgba(160,180,200,0.02)');
      g.addColorStop(1, 'rgba(160,180,200,0.12)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      blotches(ctx, s, r, '#8a7a5a', 20, 20, 0.12);
      grain(ctx, s, r, 10);
    }),

  crate: () =>
    make('crate', 256, 41, (ctx, s, r) => {
      ctx.fillStyle = '#7a5530';
      ctx.fillRect(0, 0, s, s);
      const planks = 5;
      for (let i = 0; i < planks; i++) {
        const shade = r() * 24 - 12;
        ctx.fillStyle = `rgb(${170 + shade},${126 + shade},${72 + shade})`;
        ctx.fillRect(0, (i * s) / planks + 1.5, s, s / planks - 3);
        ctx.strokeStyle = 'rgba(90,60,25,0.3)';
        for (let g = 0; g < 6; g++) {
          ctx.beginPath();
          const y = (i * s) / planks + r() * (s / planks);
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(s * 0.3, y + r() * 3, s * 0.6, y - r() * 3, s, y);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = '#5e3d1c';
      ctx.lineWidth = 22;
      ctx.strokeRect(11, 11, s - 22, s - 22);
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(22, 22);
      ctx.lineTo(s - 22, s - 22);
      ctx.stroke();
      ctx.strokeStyle = '#8a5f30';
      ctx.lineWidth = 12;
      ctx.strokeRect(11, 11, s - 22, s - 22);
      ctx.fillStyle = '#2a2a2a';
      for (const [x, y] of [[14, 14], [s - 18, 14], [14, s - 18], [s - 18, s - 18]]) ctx.fillRect(x, y, 5, 5);
      applyField(ctx, s, fbm(r, s, 4, 3), 0.3);
      grain(ctx, s, r, 20);
    }),

  // ---------------------------------------------------------------- signage (not tiled)
  signs: () =>
    make('signs', 1024, 139, (ctx, s, r) => {
      // 4 rows × 256px atlas: hotel, fuel, market, depot
      const rows: [string, string, string, string][] = [
        ['HOTEL ALBARRA', '#1d4f7a', '#f1e6c8', '#0d2a44'],
        ['FUEL · OIL · SERVICE', '#b8231a', '#ffffff', '#5a0c08'],
        ['SOUK  MARKET', '#2f5d3a', '#f4e3b0', '#173020'],
        ['DEPOT 7 · NO ENTRY', '#d8a21c', '#1a1a1a', '#6a4a08'],
      ];
      rows.forEach(([label, bg, fg, edge], i) => {
        const y = i * 256;
        ctx.fillStyle = bg;
        ctx.fillRect(0, y, s, 256);
        ctx.strokeStyle = edge;
        ctx.lineWidth = 16;
        ctx.strokeRect(8, y + 8, s - 16, 240);
        text(ctx, label, s / 2, y + 128, 'bold 120px Georgia, serif', fg);
        blotches(ctx, s, r, '#3a2a1a', 6, 60, 0.08);
      });
      grain(ctx, s, r, 18);
    }),

  clock: () =>
    make('clock', 256, 149, (ctx, s) => {
      ctx.fillStyle = '#e9dfc6';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2a2014';
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.fillStyle = '#2a2014';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.save();
        ctx.translate(s / 2 + Math.sin(a) * s * 0.38, s / 2 - Math.cos(a) * s * 0.38);
        ctx.rotate(a);
        ctx.fillRect(-3, -12, 6, 24);
        ctx.restore();
      }
      ctx.lineCap = 'round';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 + s * 0.2, s / 2 - s * 0.08);
      ctx.stroke();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 - s * 0.06, s / 2 - s * 0.33);
      ctx.stroke();
    }),

  graffiti: () =>
    make('graffiti', 512, 151, (ctx, s, r) => {
      // 2×2 atlas of transparent wall decals
      ctx.clearRect(0, 0, s, s);
      const h = s / 2;
      ctx.save();
      ctx.translate(h / 2, h / 2);
      ctx.rotate(-0.08);
      text(ctx, 'RUN', 0, -10, 'bold 110px Impact, Arial Black, sans-serif', 'rgba(170,20,15,0.9)');
      text(ctx, '→ EVAC', 0, 70, 'bold 46px Impact, Arial Black, sans-serif', 'rgba(170,20,15,0.85)');
      ctx.restore();
      // biohazard-ish warning poster
      ctx.fillStyle = '#e3c22a';
      ctx.fillRect(h + 30, 20, h - 60, h - 40);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 10;
      ctx.strokeRect(h + 40, 30, h - 80, h - 60);
      text(ctx, 'QUARANTINE', h + h / 2, 70, 'bold 34px Arial Black, sans-serif', '#111');
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.moveTo(h + h / 2, 100);
      ctx.lineTo(h + h / 2 + 60, 200);
      ctx.lineTo(h + h / 2 - 60, 200);
      ctx.closePath();
      ctx.fill();
      text(ctx, '!', h + h / 2, 165, 'bold 70px Arial Black, sans-serif', '#e3c22a');
      // tally marks
      ctx.strokeStyle = 'rgba(240,240,230,0.85)';
      ctx.lineWidth = 7;
      for (let g = 0; g < 3; g++) {
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.moveTo(30 + g * 75 + i * 14, h + 60);
          ctx.lineTo(34 + g * 75 + i * 14, h + 170);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(22 + g * 75, h + 150);
        ctx.lineTo(90 + g * 75, h + 80);
        ctx.stroke();
      }
      text(ctx, 'DAY 41', h / 2, h + 215, 'bold 34px Impact, sans-serif', 'rgba(240,240,230,0.85)');
      // spray tag
      ctx.save();
      ctx.translate(h + h / 2, h + h / 2);
      ctx.rotate(0.05);
      text(ctx, 'NO WAY OUT', 0, 0, 'bold 52px Impact, Arial Black, sans-serif', 'rgba(30,60,140,0.85)');
      ctx.restore();
      blotches(ctx, s, r, 'rgba(0,0,0,1)', 0, 1);
    }),

  // ---------------------------------------------------------------- characters
  zdetail: () =>
    make('zdetail', 256, 157, (ctx, s, r) => {
      ctx.fillStyle = '#d0d0d0';
      ctx.fillRect(0, 0, s, s);
      applyField(ctx, s, fbm(r, s, 8, 5, 0.6), 0.35);
      // fabric weave
      for (let y = 0; y < s; y += 3) {
        ctx.fillStyle = 'rgba(0,0,0,0.05)';
        ctx.fillRect(0, y, s, 1);
      }
      blotches(ctx, s, r, '#5a5a5a', 40, 12, 0.1);
      cracks(ctx, s, r, 10, 'rgba(60,60,60,0.35)');
      grain(ctx, s, r, 22);
    }),

  // ---------------------------------------------------------------- effects
  decal: () =>
    make('decal', 64, 71, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(10,8,5,1)');
      g.addColorStop(0.22, 'rgba(25,20,12,0.95)');
      g.addColorStop(0.4, 'rgba(60,50,35,0.5)');
      g.addColorStop(1, 'rgba(60,50,35,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = 'rgba(30,24,14,0.6)';
        const a = r() * Math.PI * 2;
        const d = 6 + r() * 14;
        ctx.fillRect(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, 2, 2);
      }
    }),

  blood: () =>
    make('blood', 128, 83, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = `rgba(${70 + r() * 40},${r() * 6},${r() * 4},${0.55 + r() * 0.35})`;
        ctx.beginPath();
        const rad = i === 0 ? s * 0.26 : 2 + r() * 12;
        const dist = i === 0 ? 0 : r() * s * 0.4;
        const a = r() * Math.PI * 2;
        ctx.ellipse(s / 2 + Math.cos(a) * dist, s / 2 + Math.sin(a) * dist, rad, rad * (0.6 + r() * 0.4), a, 0, Math.PI * 2);
        ctx.fill();
      }
    }),

  muzzle: () =>
    make('muzzle', 128, 97, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      ctx.translate(s / 2, s / 2);
      for (let i = 0; i < 7; i++) {
        ctx.rotate((Math.PI * 2) / 7 + r() * 0.3);
        const len = s * (0.3 + r() * 0.2);
        const g = ctx.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, 'rgba(255,245,210,1)');
        g.addColorStop(0.4, 'rgba(255,180,70,0.85)');
        g.addColorStop(1, 'rgba(255,110,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, 7);
        ctx.fill();
      }
      const c = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 4);
      c.addColorStop(0, 'rgba(255,255,235,1)');
      c.addColorStop(1, 'rgba(255,170,70,0)');
      ctx.fillStyle = c;
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }),

  soft: () =>
    make('soft', 64, 163, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.4)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }),

  clouds: () =>
    make('clouds', 512, 171, (ctx, s, r) => {
      const f = fbm(r, s, 4, 6, 0.55);
      const img = ctx.createImageData(s, s);
      const d = img.data;
      for (let i = 0; i < f.length; i++) {
        const v = Math.max(0, Math.min(1, (f[i] - 0.5) * 3.2));
        d[i * 4] = 255;
        d[i * 4 + 1] = 250;
        d[i * 4 + 2] = 240;
        d[i * 4 + 3] = v * 220;
      }
      ctx.putImageData(img, 0, 0);
    }),
} satisfies Record<string, () => THREE.CanvasTexture>;

export type TextureKey = keyof typeof PAINTERS;
