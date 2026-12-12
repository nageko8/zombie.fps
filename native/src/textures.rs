//! Procedural PBR textures: tiling albedo + normal maps painted on the CPU at load time,
//! with a full mip chain and anisotropic filtering so surfaces stay sharp at grazing angles.

use bevy::asset::RenderAssetUsages;
use bevy::image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor};
use bevy::prelude::*;
use bevy::render::render_resource::{Extent3d, TextureDimension, TextureFormat};
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Tex {
    Plaster,
    Brick,
    Concrete,
    Planks,
    Corrugated,
    Asphalt,
    Pavers,
    Sand,
    Cobble,
    Crate,
    Tiles,
    Snow,
    Rust,
}

pub struct TexSet {
    pub albedo: Handle<Image>,
    pub normal: Handle<Image>,
}

#[derive(Resource, Default)]
pub struct TextureCache {
    pub size: u32,
    pub sets: HashMap<Tex, TexSet>,
}

impl TextureCache {
    pub fn get(&mut self, images: &mut Assets<Image>, tex: Tex, size: u32) -> (Handle<Image>, Handle<Image>) {
        if self.size != size {
            self.sets.clear();
            self.size = size;
        }
        let set = self.sets.entry(tex).or_insert_with(|| {
            let (alb, nrm) = paint(tex, size as usize);
            TexSet {
                albedo: images.add(make_image(alb, size as usize, true)),
                normal: images.add(make_image(nrm, size as usize, false)),
            }
        });
        (set.albedo.clone(), set.normal.clone())
    }
}

// ------------------------------------------------------------------ noise

fn hash(x: i32, y: i32, seed: u32) -> f32 {
    let mut h = (x as u32).wrapping_mul(374761393) ^ (y as u32).wrapping_mul(668265263) ^ seed.wrapping_mul(2246822519);
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^= h >> 16;
    (h & 0xffffff) as f32 / 16777215.0
}

/// Periodic value noise: tiles every `period` lattice cells.
fn vnoise(x: f32, y: f32, period: i32, seed: u32) -> f32 {
    let xi = x.floor() as i32;
    let yi = y.floor() as i32;
    let fx = x - xi as f32;
    let fy = y - yi as f32;
    let sx = fx * fx * (3.0 - 2.0 * fx);
    let sy = fy * fy * (3.0 - 2.0 * fy);
    let w = |v: i32| v.rem_euclid(period);
    let a = hash(w(xi), w(yi), seed);
    let b = hash(w(xi + 1), w(yi), seed);
    let c = hash(w(xi), w(yi + 1), seed);
    let d = hash(w(xi + 1), w(yi + 1), seed);
    let ab = a + (b - a) * sx;
    let cd = c + (d - c) * sx;
    ab + (cd - ab) * sy
}

/// Tileable fBm over uv in [0,1).
fn fbm(u: f32, v: f32, base: i32, octaves: u32, seed: u32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut freq = base;
    let mut norm = 0.0;
    for o in 0..octaves {
        sum += vnoise(u * freq as f32, v * freq as f32, freq, seed + o * 31) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2;
    }
    sum / norm
}

/// Tileable Worley noise: (distance to nearest, distance to second, cell id hash).
fn worley(u: f32, v: f32, n: i32, seed: u32) -> (f32, f32, f32) {
    let x = u * n as f32;
    let y = v * n as f32;
    let xi = x.floor() as i32;
    let yi = y.floor() as i32;
    let mut d1 = 9.0f32;
    let mut d2 = 9.0f32;
    let mut id = 0.0;
    for oy in -1..=1 {
        for ox in -1..=1 {
            let cx = xi + ox;
            let cy = yi + oy;
            let wx = cx.rem_euclid(n);
            let wy = cy.rem_euclid(n);
            let px = cx as f32 + 0.15 + 0.7 * hash(wx, wy, seed);
            let py = cy as f32 + 0.15 + 0.7 * hash(wx, wy, seed + 7);
            let d = ((px - x).powi(2) + (py - y).powi(2)).sqrt();
            if d < d1 {
                d2 = d1;
                d1 = d;
                id = hash(wx, wy, seed + 13);
            } else if d < d2 {
                d2 = d;
            }
        }
    }
    (d1, d2, id)
}

fn mix3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

fn scale3(a: [f32; 3], s: f32) -> [f32; 3] {
    [a[0] * s, a[1] * s, a[2] * s]
}

fn rgb(hex: u32) -> [f32; 3] {
    [((hex >> 16) & 255) as f32 / 255.0, ((hex >> 8) & 255) as f32 / 255.0, (hex & 255) as f32 / 255.0]
}

fn smooth(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

// ------------------------------------------------------------------ painters

/// Returns (albedo RGBA8, normal RGBA8) for one texture at `n`×`n`.
fn paint(tex: Tex, n: usize) -> (Vec<u8>, Vec<u8>) {
    let mut col = vec![[0.0f32; 3]; n * n];
    let mut h = vec![0.0f32; n * n];
    let mut strength = 2.5;
    for y in 0..n {
        for x in 0..n {
            let u = x as f32 / n as f32;
            let v = y as f32 / n as f32;
            let (c, hh) = match tex {
                Tex::Plaster => plaster(u, v),
                Tex::Brick => brick(u, v),
                Tex::Concrete => concrete(u, v),
                Tex::Planks => planks(u, v),
                Tex::Corrugated => corrugated(u, v),
                Tex::Asphalt => asphalt(u, v),
                Tex::Pavers => pavers(u, v),
                Tex::Sand => sand(u, v),
                Tex::Cobble => cobble(u, v),
                Tex::Crate => crate_tex(u, v),
                Tex::Tiles => tiles(u, v),
                Tex::Snow => snow(u, v),
                Tex::Rust => rust(u, v),
            };
            col[y * n + x] = c;
            h[y * n + x] = hh;
        }
    }
    if matches!(tex, Tex::Corrugated) {
        strength = 4.0;
    }
    if matches!(tex, Tex::Snow | Tex::Sand) {
        strength = 1.5;
    }
    if matches!(tex, Tex::Asphalt | Tex::Concrete) {
        strength = 0.8;
    }
    // albedo
    let mut alb = Vec::with_capacity(n * n * 4);
    for c in &col {
        for k in 0..3 {
            alb.push((c[k].clamp(0.0, 1.0).powf(1.0 / 2.2) * 255.0) as u8);
        }
        alb.push(255);
    }
    // normal from height (Sobel, wrapping)
    let s = strength * n as f32 / 512.0;
    let mut nrm = Vec::with_capacity(n * n * 4);
    let at = |x: isize, y: isize| h[(y.rem_euclid(n as isize) as usize) * n + x.rem_euclid(n as isize) as usize];
    for y in 0..n as isize {
        for x in 0..n as isize {
            let dx = (at(x + 1, y - 1) + 2.0 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2.0 * at(x - 1, y) + at(x - 1, y + 1));
            let dy = (at(x - 1, y + 1) + 2.0 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2.0 * at(x, y - 1) + at(x + 1, y - 1));
            let v = Vec3::new(-dx * s, -dy * s, 1.0).normalize();
            nrm.push(((v.x * 0.5 + 0.5) * 255.0) as u8);
            nrm.push(((v.y * 0.5 + 0.5) * 255.0) as u8);
            nrm.push(((v.z * 0.5 + 0.5) * 255.0) as u8);
            nrm.push(255);
        }
    }
    (alb, nrm)
}

fn plaster(u: f32, v: f32) -> ([f32; 3], f32) {
    let base = rgb(0xd9c39a);
    let n = fbm(u, v, 4, 6, 1);
    let blotch = fbm(u, v, 2, 4, 9);
    let fine = fbm(u, v, 64, 2, 3);
    let mut c = mix3(base, rgb(0xb89a6e), smooth(0.45, 0.75, blotch));
    // grime toward the bottom of each tile (v ~ height on walls)
    c = scale3(c, 0.88 + 0.18 * n + 0.06 * fine);
    let crack = 1.0 - smooth(0.0, 0.015, (fbm(u, v, 6, 3, 21) - 0.5).abs());
    c = mix3(c, rgb(0x7d6748), crack * 0.6 * smooth(0.55, 0.7, blotch));
    (c, n * 0.5 + fine * 0.25 - crack * 0.3)
}

fn brick(u: f32, v: f32) -> ([f32; 3], f32) {
    let rows = 8.0;
    let cols = 4.0;
    let ry = v * rows;
    let row = ry.floor();
    let off = if row as i32 % 2 == 0 { 0.0 } else { 0.5 };
    let rx = u * cols + off;
    let colm = rx.floor();
    let fx = rx - colm;
    let fy = ry - row;
    let mortar = 0.06;
    let edge = (fx.min(1.0 - fx) * 2.0 / cols * rows).min(fy.min(1.0 - fy) * 2.0);
    let m = smooth(mortar * 0.5, mortar * 1.6, edge);
    let id = hash((colm as i32).rem_euclid(cols as i32 * 2), row as i32, 5);
    let n = fbm(u, v, 16, 4, 2);
    let bc = mix3(rgb(0x9c4f35), rgb(0xc27a52), id);
    let bc = scale3(bc, 0.8 + 0.35 * n);
    let mc = scale3(rgb(0xb8ab94), 0.85 + 0.2 * n);
    (mix3(mc, bc, m), m * (0.7 + 0.3 * n))
}

fn concrete(u: f32, v: f32) -> ([f32; 3], f32) {
    let n = fbm(u, v, 4, 6, 11);
    let pores = fbm(u, v, 96, 2, 12);
    let stain = fbm(u, v, 2, 3, 13);
    let mut c = scale3(rgb(0x9a9893), 0.8 + 0.3 * n);
    c = mix3(c, rgb(0x6f6a61), smooth(0.55, 0.8, stain) * 0.5);
    // formwork seams
    let seam = 1.0 - smooth(0.0, 0.006, (v - 0.5).abs().min(v.min(1.0 - v)));
    c = scale3(c, 1.0 - seam * 0.25);
    let pit = smooth(0.72, 0.8, pores);
    (scale3(c, 1.0 - pit * 0.3), n * 0.4 - pit * 0.4 - seam * 0.5)
}

fn planks(u: f32, v: f32) -> ([f32; 3], f32) {
    let boards = 6.0;
    let bx = u * boards;
    let b = bx.floor();
    let fx = bx - b;
    let id = hash(b as i32, 0, 41);
    let grain = fbm(u * 1.0 + id, v, 4, 5, 42 + b as u32);
    let streak = (((v * 40.0 + grain * 6.0 + id * 10.0) * std::f32::consts::TAU).sin() * 0.5 + 0.5).powf(3.0);
    let base = mix3(rgb(0x7a5230), rgb(0xa77a4a), id);
    let c = scale3(base, 0.75 + 0.25 * grain + 0.12 * streak);
    let gap = smooth(0.0, 0.04, fx.min(1.0 - fx));
    // a seam across each board at a random spot
    let cut = 1.0 - smooth(0.0, 0.004, (v - id).abs());
    let g = gap * (1.0 - cut);
    (scale3(c, 0.35 + 0.65 * g), g * 0.8 + streak * 0.08)
}

fn corrugated(u: f32, v: f32) -> ([f32; 3], f32) {
    let ridge = ((u * 16.0 * std::f32::consts::TAU).sin() * 0.5 + 0.5).powf(0.8);
    let n = fbm(u, v, 8, 5, 51);
    let chips = smooth(0.66, 0.72, fbm(u, v, 12, 4, 52));
    let streaks = fbm(u * 0.5, v * 4.0, 4, 3, 53);
    let paint = scale3(rgb(0xbfc3c6), 0.85 + 0.2 * n);
    let rustc = mix3(rgb(0x6b3d22), rgb(0xa0592c), n);
    let c = mix3(paint, rustc, chips.max(smooth(0.6, 0.85, streaks) * 0.5));
    (scale3(c, 0.85 + 0.15 * ridge), ridge + n * 0.1)
}

fn asphalt(u: f32, v: f32) -> ([f32; 3], f32) {
    let g = fbm(u, v, 128, 2, 61);
    let n = fbm(u, v, 4, 5, 62);
    let crack = 1.0 - smooth(0.0, 0.01, (fbm(u, v, 3, 5, 63) - 0.5).abs());
    let mut c = scale3(rgb(0x3a3a3c), 0.7 + 0.5 * g + 0.2 * n);
    c = scale3(c, 1.0 - crack * 0.5);
    (c, g * 0.6 - crack * 0.6)
}

fn pavers(u: f32, v: f32) -> ([f32; 3], f32) {
    let k = 4.0;
    let x = u * k;
    let y = v * k;
    let off = if (y.floor() as i32) % 2 == 0 { 0.0 } else { 0.5 };
    let fx = (x + off).fract();
    let fy = y.fract();
    let id = hash(((x + off).floor() as i32).rem_euclid(k as i32 * 2), y.floor() as i32, 71);
    let edge = fx.min(1.0 - fx).min(fy.min(1.0 - fy));
    let m = smooth(0.02, 0.08, edge);
    let n = fbm(u, v, 16, 4, 72);
    let base = mix3(rgb(0xc9b28a), rgb(0xa8916b), id);
    let c = mix3(rgb(0x6e6250), scale3(base, 0.85 + 0.25 * n), m);
    (c, m * (0.8 + 0.2 * n) + m * smooth(0.0, 0.3, edge) * 0.2)
}

fn sand(u: f32, v: f32) -> ([f32; 3], f32) {
    let n = fbm(u, v, 4, 6, 81);
    let ripple = ((u * 10.0 + fbm(u, v, 2, 3, 82) * 4.0) * std::f32::consts::TAU).sin() * 0.5 + 0.5;
    let grain = fbm(u, v, 128, 2, 83);
    let c = scale3(mix3(rgb(0xd4b483), rgb(0xb8925e), n), 0.88 + 0.16 * grain);
    (c, ripple * 0.3 + n * 0.5 + grain * 0.2)
}

fn cobble(u: f32, v: f32) -> ([f32; 3], f32) {
    let (d1, d2, id) = worley(u, v, 8, 91);
    let edge = d2 - d1;
    let m = smooth(0.03, 0.15, edge);
    let n = fbm(u, v, 16, 4, 92);
    let stone = scale3(mix3(rgb(0x8d8478), rgb(0xb3a690), id), 0.8 + 0.3 * n);
    let c = mix3(rgb(0x4a4238), stone, m);
    (c, m * (0.6 + 0.4 * (1.0 - d1)) + n * 0.1)
}

fn crate_tex(u: f32, v: f32) -> ([f32; 3], f32) {
    let (pc, ph) = planks(v, u);
    let border = u.min(1.0 - u).min(v.min(1.0 - v));
    let frame = 1.0 - smooth(0.08, 0.1, border);
    let diag = 1.0 - smooth(0.04, 0.06, (u - v).abs());
    let f = frame.max(diag * (1.0 - frame));
    let fc = scale3(rgb(0x8a6236), 0.9);
    (mix3(pc, fc, f), ph * (1.0 - f) + f * 1.2)
}

fn tiles(u: f32, v: f32) -> ([f32; 3], f32) {
    let k = 8.0;
    let fx = (u * k).fract();
    let fy = (v * k).fract();
    let id = hash((u * k).floor() as i32, (v * k).floor() as i32, 101);
    let edge = fx.min(1.0 - fx).min(fy.min(1.0 - fy));
    let m = smooth(0.03, 0.06, edge);
    let n = fbm(u, v, 8, 4, 102);
    let checker = ((u * k).floor() as i32 + (v * k).floor() as i32) % 2 == 0;
    let base = if checker { rgb(0xd8d4cb) } else { rgb(0x8f3b2e) };
    let c = mix3(rgb(0x5d5a55), scale3(base, 0.85 + 0.1 * id + 0.1 * n), m);
    (c, m)
}

fn snow(u: f32, v: f32) -> ([f32; 3], f32) {
    let n = fbm(u, v, 4, 6, 111);
    let sparkle = smooth(0.85, 0.9, fbm(u, v, 128, 1, 112));
    let c = scale3(mix3(rgb(0xdfe7ef), rgb(0xf6f9fc), n), 0.95 + sparkle * 0.08);
    (c, n)
}

fn rust(u: f32, v: f32) -> ([f32; 3], f32) {
    let n = fbm(u, v, 6, 6, 121);
    let m = fbm(u, v, 24, 3, 122);
    let c = mix3(rgb(0x4d2a17), rgb(0x9c5427), n);
    let c = mix3(c, rgb(0x3c3f42), smooth(0.6, 0.75, m) * 0.6);
    (c, n * 0.6 + m * 0.3)
}

// ------------------------------------------------------------------ image upload

fn downsample(src: &[u8], n: usize, normal: bool) -> Vec<u8> {
    let m = n / 2;
    let mut out = vec![0u8; m * m * 4];
    for y in 0..m {
        for x in 0..m {
            let mut acc = [0f32; 4];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let i = ((y * 2 + dy) * n + x * 2 + dx) * 4;
                for k in 0..4 {
                    let c = src[i + k] as f32 / 255.0;
                    // average albedo in linear space so mips don't darken
                    acc[k] += if !normal && k < 3 { c.powf(2.2) } else { c };
                }
            }
            let o = (y * m + x) * 4;
            if normal {
                let v = Vec3::new(acc[0] / 4.0 * 2.0 - 1.0, acc[1] / 4.0 * 2.0 - 1.0, acc[2] / 4.0 * 2.0 - 1.0).normalize_or(Vec3::Z);
                out[o] = ((v.x * 0.5 + 0.5) * 255.0) as u8;
                out[o + 1] = ((v.y * 0.5 + 0.5) * 255.0) as u8;
                out[o + 2] = ((v.z * 0.5 + 0.5) * 255.0) as u8;
                out[o + 3] = 255;
            } else {
                for k in 0..3 {
                    out[o + k] = ((acc[k] / 4.0).powf(1.0 / 2.2) * 255.0) as u8;
                }
                out[o + 3] = 255;
            }
        }
    }
    out
}

pub fn make_image(base: Vec<u8>, n: usize, srgb: bool) -> Image {
    let mut data = base.clone();
    let mut level = base;
    let mut size = n;
    let mut mips = 1;
    while size > 1 {
        level = downsample(&level, size, !srgb);
        size /= 2;
        data.extend_from_slice(&level);
        mips += 1;
    }
    let format = if srgb { TextureFormat::Rgba8UnormSrgb } else { TextureFormat::Rgba8Unorm };
    let mut img = Image::new(
        Extent3d { width: n as u32, height: n as u32, depth_or_array_layers: 1 },
        TextureDimension::D2,
        vec![0; n * n * 4],
        format,
        RenderAssetUsages::RENDER_WORLD,
    );
    img.data = Some(data);
    img.texture_descriptor.mip_level_count = mips;
    img.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::Repeat,
        address_mode_v: ImageAddressMode::Repeat,
        address_mode_w: ImageAddressMode::Repeat,
        mag_filter: ImageFilterMode::Linear,
        min_filter: ImageFilterMode::Linear,
        mipmap_filter: ImageFilterMode::Linear,
        anisotropy_clamp: 16,
        ..default()
    });
    img
}

/// Small RGBA image without mips (UI icons, particles).
pub fn make_plain_image(data: Vec<u8>, w: u32, h: u32) -> Image {
    let mut img = Image::new(
        Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        TextureDimension::D2,
        data,
        TextureFormat::Rgba8UnormSrgb,
        RenderAssetUsages::RENDER_WORLD,
    );
    img.sampler = ImageSampler::linear();
    img
}

/// Soft round puff used for smoke and fire particles.
pub fn puff_image(n: u32, seed: u32) -> Image {
    let mut data = Vec::with_capacity((n * n * 4) as usize);
    for y in 0..n {
        for x in 0..n {
            let u = (x as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let r = (u * u + v * v).sqrt();
            let nz = fbm(x as f32 / n as f32, y as f32 / n as f32, 4, 4, seed);
            let a = (1.0 - smooth(0.25, 1.0, r + (nz - 0.5) * 0.5)).powf(1.4);
            let l = 0.85 + 0.15 * nz;
            data.extend_from_slice(&[(l * 255.0) as u8, (l * 255.0) as u8, (l * 255.0) as u8, (a * 255.0) as u8]);
        }
    }
    make_plain_image(data, n, n)
}
