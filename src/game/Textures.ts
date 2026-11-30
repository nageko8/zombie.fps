import * as THREE from 'three';

/**
 * Procedurally painted canvas textures in a sun-baked, early-2010s
 * "desert map" style. No external assets required.
 */

type Painter = (ctx: CanvasRenderingContext2D, size: number, rand: () => number) => void;

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise(ctx: CanvasRenderingContext2D, size: number, rand: () => number, amount: number, alpha = 1): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount * alpha;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function blotches(ctx: CanvasRenderingContext2D, size: number, rand: () => number, color: string, count: number, maxR: number): void {
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = 0.04 + rand() * 0.08;
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 4 + rand() * maxR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const cache = new Map<string, THREE.CanvasTexture>();
let maxAniso = 4;

export function setMaxAnisotropy(v: number): void {
  maxAniso = Math.min(8, v);
}

function make(key: string, size: number, seed: number, paint: Painter): THREE.CanvasTexture {
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  paint(ctx, size, mulberry32(seed));
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  cache.set(key, tex);
  return tex;
}

/** Returns a clone sharing the image but with its own repeat. */
export function tex(key: TextureKey, repeatX = 1, repeatY = 1): THREE.Texture {
  const base = PAINTERS[key]();
  const t = base.clone();
  t.repeat.set(repeatX, repeatY);
  t.needsUpdate = true;
  return t;
}

const PAINTERS = {
  sand: () =>
    make('sand', 256, 11, (ctx, s, r) => {
      ctx.fillStyle = '#c9a66b';
      ctx.fillRect(0, 0, s, s);
      blotches(ctx, s, r, '#a4824d', 60, 30);
      blotches(ctx, s, r, '#e0c08a', 40, 24);
      noise(ctx, s, r, 26);
      // footprints of tiny pebbles
      for (let i = 0; i < 140; i++) {
        ctx.fillStyle = r() > 0.5 ? 'rgba(90,70,40,0.35)' : 'rgba(240,220,180,0.3)';
        ctx.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2);
      }
    }),

  sandstone: () =>
    make('sandstone', 256, 23, (ctx, s, r) => {
      ctx.fillStyle = '#c8a874';
      ctx.fillRect(0, 0, s, s);
      const rows = 8;
      const h = s / rows;
      for (let y = 0; y < rows; y++) {
        const offset = (y % 2) * (s / 6);
        const cols = 3;
        const w = s / cols;
        for (let x = -1; x <= cols; x++) {
          const shade = 190 + r() * 30;
          ctx.fillStyle = `rgb(${shade + 10},${shade - 18},${shade - 70})`;
          ctx.fillRect(x * w + offset + 2, y * h + 2, w - 4, h - 4);
        }
      }
      blotches(ctx, s, r, '#8a6a3c', 50, 22);
      noise(ctx, s, r, 30);
      // mortar shading
      ctx.strokeStyle = 'rgba(80,60,30,0.45)';
      ctx.lineWidth = 2;
      for (let y = 0; y <= rows; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * h);
        ctx.lineTo(s, y * h);
        ctx.stroke();
      }
      // grime gradient towards bottom
      const g = ctx.createLinearGradient(0, s * 0.6, 0, s);
      g.addColorStop(0, 'rgba(70,50,25,0)');
      g.addColorStop(1, 'rgba(70,50,25,0.25)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }),

  plaster: () =>
    make('plaster', 256, 37, (ctx, s, r) => {
      ctx.fillStyle = '#d9c39a';
      ctx.fillRect(0, 0, s, s);
      blotches(ctx, s, r, '#b59666', 80, 40);
      blotches(ctx, s, r, '#efe0bf', 50, 30);
      noise(ctx, s, r, 18);
      // cracked patches showing brick
      for (let i = 0; i < 3; i++) {
        const x = r() * s, y = r() * s, w = 30 + r() * 40, h = 16 + r() * 20;
        ctx.fillStyle = '#9c6b45';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(60,40,20,0.6)';
        for (let by = y; by < y + h; by += 8) {
          ctx.beginPath();
          ctx.moveTo(x, by);
          ctx.lineTo(x + w, by);
          ctx.stroke();
        }
      }
      noise(ctx, s, r, 10);
    }),

  crate: () =>
    make('crate', 128, 41, (ctx, s, r) => {
      ctx.fillStyle = '#a77b45';
      ctx.fillRect(0, 0, s, s);
      // planks
      const planks = 5;
      for (let i = 0; i < planks; i++) {
        const shade = r() * 24 - 12;
        ctx.fillStyle = `rgb(${170 + shade},${126 + shade},${72 + shade})`;
        ctx.fillRect(0, (i * s) / planks + 1, s, s / planks - 2);
        // grain
        ctx.strokeStyle = 'rgba(90,60,25,0.25)';
        for (let g = 0; g < 4; g++) {
          ctx.beginPath();
          const y = (i * s) / planks + r() * (s / planks);
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(s * 0.3, y + r() * 3, s * 0.6, y - r() * 3, s, y);
          ctx.stroke();
        }
      }
      // frame and X brace
      ctx.strokeStyle = '#6e4a22';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, s - 12, s - 12);
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(12, 12);
      ctx.lineTo(s - 12, s - 12);
      ctx.stroke();
      ctx.strokeStyle = '#86592b';
      ctx.lineWidth = 6;
      ctx.strokeRect(6, 6, s - 12, s - 12);
      // nails
      ctx.fillStyle = '#3a3a3a';
      for (const [x, y] of [[8, 8], [s - 10, 8], [8, s - 10], [s - 10, s - 10]]) ctx.fillRect(x, y, 3, 3);
      noise(ctx, s, r, 22);
    }),

  metal: () =>
    make('metal', 128, 53, (ctx, s, r) => {
      ctx.fillStyle = '#4d6a7c';
      ctx.fillRect(0, 0, s, s);
      for (let x = 0; x < s; x += 16) {
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(x, 0, 3, s);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 3, 0, 2, s);
      }
      blotches(ctx, s, r, '#7b5131', 40, 14); // rust
      noise(ctx, s, r, 20);
    }),

  trim: () =>
    make('trim', 64, 61, (ctx, s, r) => {
      ctx.fillStyle = '#8f7350';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, s - 6, s, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, 0, s, 4);
      noise(ctx, s, r, 26);
    }),

  decal: () =>
    make('decal', 32, 71, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(15,10,5,1)');
      g.addColorStop(0.35, 'rgba(30,22,12,0.9)');
      g.addColorStop(1, 'rgba(30,22,12,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = 'rgba(20,14,8,0.6)';
        ctx.fillRect(s / 2 + (r() - 0.5) * s * 0.6, s / 2 + (r() - 0.5) * s * 0.6, 2, 2);
      }
    }),

  blood: () =>
    make('blood', 64, 83, (ctx, s, r) => {
      ctx.clearRect(0, 0, s, s);
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = `rgba(${90 + r() * 40},0,0,${0.5 + r() * 0.4})`;
        ctx.beginPath();
        const rad = i === 0 ? s * 0.28 : 2 + r() * 8;
        const dist = i === 0 ? 0 : r() * s * 0.38;
        const a = r() * Math.PI * 2;
        ctx.arc(s / 2 + Math.cos(a) * dist, s / 2 + Math.sin(a) * dist, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }),

  muzzle: () =>
    make('muzzle', 64, 97, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.translate(s / 2, s / 2);
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        const g = ctx.createLinearGradient(0, 0, s / 2, 0);
        g.addColorStop(0, 'rgba(255,240,200,1)');
        g.addColorStop(0.5, 'rgba(255,170,60,0.8)');
        g.addColorStop(1, 'rgba(255,120,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, -4);
        ctx.lineTo(s / 2, 0);
        ctx.lineTo(0, 4);
        ctx.fill();
      }
      const c = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 4);
      c.addColorStop(0, 'rgba(255,255,230,1)');
      c.addColorStop(1, 'rgba(255,180,80,0)');
      ctx.fillStyle = c;
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }),

  shirt: () =>
    make('shirt', 64, 101, (ctx, s, r) => {
      ctx.fillStyle = '#5b6248';
      ctx.fillRect(0, 0, s, s);
      blotches(ctx, s, r, '#4a1a12', 18, 10); // dried blood
      blotches(ctx, s, r, '#2f3326', 20, 8);
      // tears
      ctx.fillStyle = '#6f8a5a';
      for (let i = 0; i < 4; i++) ctx.fillRect(r() * s, r() * s, 3 + r() * 8, 2 + r() * 4);
      noise(ctx, s, r, 26);
    }),

  skin: () =>
    make('skin', 64, 113, (ctx, s, r) => {
      ctx.fillStyle = '#7f9a68';
      ctx.fillRect(0, 0, s, s);
      blotches(ctx, s, r, '#55663f', 30, 8);
      blotches(ctx, s, r, '#5a2a22', 10, 5);
      noise(ctx, s, r, 22);
    }),
} satisfies Record<string, () => THREE.CanvasTexture>;

export type TextureKey = keyof typeof PAINTERS;
