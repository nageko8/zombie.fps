//! Static world collision: axis-aligned boxes, ground/ceiling queries,
//! capsule resolution, raycasts and line-of-sight checks.

use bevy::prelude::*;

#[derive(Clone, Copy, Debug)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn new(min: Vec3, max: Vec3) -> Self {
        Self { min: min.min(max), max: min.max(max) }
    }

    pub fn center(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }

    pub fn size(&self) -> Vec3 {
        self.max - self.min
    }

    /// Does the XZ footprint overlap a circle?
    fn overlaps_circle_xz(&self, p: Vec3, r: f32) -> bool {
        let cx = p.x.clamp(self.min.x, self.max.x);
        let cz = p.z.clamp(self.min.z, self.max.z);
        let dx = p.x - cx;
        let dz = p.z - cz;
        dx * dx + dz * dz < r * r
    }

    pub fn overlaps_xz_rect(&self, x0: f32, z0: f32, x1: f32, z1: f32) -> bool {
        self.max.x > x0 && self.min.x < x1 && self.max.z > z0 && self.min.z < z1
    }

    /// Slab test. Returns distance along `dir` (unit) and the hit normal.
    pub fn ray(&self, o: Vec3, dir: Vec3, max_t: f32) -> Option<(f32, Vec3)> {
        let mut tmin = 0.0f32;
        let mut tmax = max_t;
        let mut normal = Vec3::ZERO;
        for axis in 0..3 {
            let (o_a, d_a, mn, mx) = (o[axis], dir[axis], self.min[axis], self.max[axis]);
            if d_a.abs() < 1e-8 {
                if o_a < mn || o_a > mx {
                    return None;
                }
                continue;
            }
            let inv = 1.0 / d_a;
            let mut t0 = (mn - o_a) * inv;
            let mut t1 = (mx - o_a) * inv;
            let mut sign = -1.0;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
                sign = 1.0;
            }
            if t0 > tmin {
                tmin = t0;
                normal = Vec3::ZERO;
                normal[axis] = sign;
            }
            tmax = tmax.min(t1);
            if tmin > tmax {
                return None;
            }
        }
        if normal == Vec3::ZERO {
            // origin inside the box
            return None;
        }
        Some((tmin, normal))
    }
}

/// Every solid box of the current map, plus a coarse XZ grid to make queries cheap.
#[derive(Resource, Default)]
pub struct CollisionWorld {
    pub boxes: Vec<Aabb>,
    cell: f32,
    origin: Vec2,
    dims: (i32, i32),
    cells: Vec<Vec<u32>>,
    pub bounds_min: Vec2,
    pub bounds_max: Vec2,
}

pub const STEP_HEIGHT: f32 = 0.5;

impl CollisionWorld {
    pub fn new(boxes: Vec<Aabb>) -> Self {
        let mut mn = Vec2::splat(f32::MAX);
        let mut mx = Vec2::splat(f32::MIN);
        for b in &boxes {
            mn = mn.min(Vec2::new(b.min.x, b.min.z));
            mx = mx.max(Vec2::new(b.max.x, b.max.z));
        }
        if boxes.is_empty() {
            mn = Vec2::splat(-1.0);
            mx = Vec2::splat(1.0);
        }
        let cell = 4.0;
        let dims = (
            (((mx.x - mn.x) / cell).ceil() as i32).max(1),
            (((mx.y - mn.y) / cell).ceil() as i32).max(1),
        );
        let mut cells = vec![Vec::new(); (dims.0 * dims.1) as usize];
        for (i, b) in boxes.iter().enumerate() {
            let x0 = (((b.min.x - mn.x) / cell).floor() as i32).clamp(0, dims.0 - 1);
            let x1 = (((b.max.x - mn.x) / cell).floor() as i32).clamp(0, dims.0 - 1);
            let z0 = (((b.min.z - mn.y) / cell).floor() as i32).clamp(0, dims.1 - 1);
            let z1 = (((b.max.z - mn.y) / cell).floor() as i32).clamp(0, dims.1 - 1);
            for z in z0..=z1 {
                for x in x0..=x1 {
                    cells[(z * dims.0 + x) as usize].push(i as u32);
                }
            }
        }
        Self { boxes, cell, origin: mn, dims, cells, bounds_min: mn, bounds_max: mx }
    }

    /// Indices of boxes whose grid cells touch the XZ rectangle.
    pub fn query_rect(&self, x0: f32, z0: f32, x1: f32, z1: f32, out: &mut Vec<u32>) {
        out.clear();
        let cx0 = (((x0 - self.origin.x) / self.cell).floor() as i32).clamp(0, self.dims.0 - 1);
        let cx1 = (((x1 - self.origin.x) / self.cell).floor() as i32).clamp(0, self.dims.0 - 1);
        let cz0 = (((z0 - self.origin.y) / self.cell).floor() as i32).clamp(0, self.dims.1 - 1);
        let cz1 = (((z1 - self.origin.y) / self.cell).floor() as i32).clamp(0, self.dims.1 - 1);
        for z in cz0..=cz1 {
            for x in cx0..=cx1 {
                for &i in &self.cells[(z * self.dims.0 + x) as usize] {
                    if !out.contains(&i) {
                        out.push(i);
                    }
                }
            }
        }
    }

    fn near(&self, p: Vec3, r: f32) -> Vec<u32> {
        let mut v = Vec::with_capacity(16);
        self.query_rect(p.x - r, p.z - r, p.x + r, p.z + r, &mut v);
        v
    }

    /// Highest walkable surface under a circle at or below `feet + STEP_HEIGHT`.
    pub fn ground_height(&self, feet: Vec3, r: f32) -> f32 {
        let mut g: f32 = 0.0;
        for i in self.near(feet, r) {
            let b = &self.boxes[i as usize];
            if b.max.y <= feet.y + STEP_HEIGHT && b.max.y > g && b.overlaps_circle_xz(feet, r * 0.9) {
                g = b.max.y;
            }
        }
        g
    }

    /// Lowest box bottom above the head (or infinity).
    pub fn ceiling_height(&self, feet: Vec3, r: f32, height: f32) -> f32 {
        let mut c = f32::INFINITY;
        for i in self.near(feet, r) {
            let b = &self.boxes[i as usize];
            if b.min.y >= feet.y + height * 0.5 && b.min.y < c && b.overlaps_circle_xz(feet, r * 0.9) {
                c = b.min.y;
            }
        }
        c
    }

    /// Push a vertical capsule (feet position, radius, height) out of walls on the XZ plane.
    pub fn resolve(&self, mut feet: Vec3, r: f32, height: f32) -> Vec3 {
        for _ in 0..3 {
            let mut moved = false;
            for i in self.near(feet, r + 0.1) {
                let b = &self.boxes[i as usize];
                // ignore boxes we can step onto or that are entirely above us
                if b.max.y <= feet.y + STEP_HEIGHT || b.min.y >= feet.y + height {
                    continue;
                }
                let cx = feet.x.clamp(b.min.x, b.max.x);
                let cz = feet.z.clamp(b.min.z, b.max.z);
                let dx = feet.x - cx;
                let dz = feet.z - cz;
                let d2 = dx * dx + dz * dz;
                if d2 >= r * r {
                    continue;
                }
                if d2 > 1e-8 {
                    let d = d2.sqrt();
                    let push = r - d;
                    feet.x += dx / d * push;
                    feet.z += dz / d * push;
                } else {
                    // centre inside the footprint: push out along the shallowest axis
                    let pens = [
                        (feet.x - b.min.x + r, Vec2::new(-1.0, 0.0)),
                        (b.max.x - feet.x + r, Vec2::new(1.0, 0.0)),
                        (feet.z - b.min.z + r, Vec2::new(0.0, -1.0)),
                        (b.max.z - feet.z + r, Vec2::new(0.0, 1.0)),
                    ];
                    let (p, n) = pens.iter().copied().fold((f32::MAX, Vec2::ZERO), |a, b| if b.0 < a.0 { b } else { a });
                    feet.x += n.x * p;
                    feet.z += n.y * p;
                }
                moved = true;
            }
            if !moved {
                break;
            }
        }
        feet.x = feet.x.clamp(self.bounds_min.x + r, self.bounds_max.x - r);
        feet.z = feet.z.clamp(self.bounds_min.y + r, self.bounds_max.y - r);
        feet
    }

    /// Nearest world hit along a ray (including the ground plane y = 0).
    pub fn raycast(&self, o: Vec3, dir: Vec3, max_t: f32) -> Option<(f32, Vec3)> {
        let mut best: Option<(f32, Vec3)> = None;
        let mut limit = max_t;
        if dir.y < -1e-6 && o.y > 0.0 {
            let t = -o.y / dir.y;
            if t < limit {
                limit = t;
                best = Some((t, Vec3::Y));
            }
        }
        // walk the grid cells the ray's bounding rectangle covers, in chunks
        let steps = ((limit / 12.0).ceil() as i32).max(1);
        let mut idx = Vec::with_capacity(64);
        let seg = limit / steps as f32;
        for s in 0..steps {
            let t0 = s as f32 * seg;
            if t0 > limit {
                break;
            }
            let t1 = ((s + 1) as f32 * seg).min(limit);
            let a = o + dir * t0;
            let b = o + dir * t1;
            self.query_rect(a.x.min(b.x) - 0.1, a.z.min(b.z) - 0.1, a.x.max(b.x) + 0.1, a.z.max(b.z) + 0.1, &mut idx);
            for &i in &idx {
                if let Some((t, n)) = self.boxes[i as usize].ray(o, dir, limit) {
                    if t < limit {
                        limit = t;
                        best = Some((t, n));
                    }
                }
            }
            if best.is_some() && limit <= t1 {
                break;
            }
        }
        best
    }

    pub fn line_clear(&self, a: Vec3, b: Vec3) -> bool {
        let d = b - a;
        let len = d.length();
        if len < 1e-4 {
            return true;
        }
        self.raycast(a, d / len, len - 0.05).is_none()
    }
}

/// Ray vs sphere: distance to first intersection.
pub fn ray_sphere(o: Vec3, dir: Vec3, c: Vec3, r: f32) -> Option<f32> {
    let m = o - c;
    let b = m.dot(dir);
    let cc = m.length_squared() - r * r;
    if cc > 0.0 && b > 0.0 {
        return None;
    }
    let disc = b * b - cc;
    if disc < 0.0 {
        return None;
    }
    Some((-b - disc.sqrt()).max(0.0))
}

/// Ray vs vertical capsule segment (feet..top) of radius r.
pub fn ray_capsule(o: Vec3, dir: Vec3, a: Vec3, b: Vec3, r: f32) -> Option<f32> {
    // sample-based closest approach: robust and cheap enough for a dozen actors
    let ab = b - a;
    let ao = o - a;
    let ab_ab = ab.dot(ab);
    let ab_d = ab.dot(dir);
    let ab_ao = ab.dot(ao);
    let d_ao = dir.dot(ao);
    let denom = ab_ab - ab_d * ab_d;
    let t = if denom.abs() > 1e-6 { ((ab_d * ab_ao) - (d_ao * ab_ab)) / denom } else { 0.0 };
    let t = t.max(0.0);
    let p = o + dir * t;
    let s = ((p - a).dot(ab) / ab_ab).clamp(0.0, 1.0);
    let q = a + ab * s;
    ray_sphere(o, dir, q, r)
}

/// Does segment a→b pass within r of point c?
pub fn segment_hits_sphere(a: Vec3, b: Vec3, c: Vec3, r: f32) -> bool {
    let ab = b - a;
    let t = ((c - a).dot(ab) / ab.length_squared().max(1e-6)).clamp(0.0, 1.0);
    (a + ab * t).distance_squared(c) < r * r
}
