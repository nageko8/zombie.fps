//! Map definitions. Every map is built in code from boxes (which collide), decorations
//! (which only render) and metadata: spawns, pickups, lighting and atmosphere.

use crate::collision::Aabb;
use crate::textures::Tex;
use bevy::prelude::*;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Default)]
pub enum MapId {
    #[default]
    Mercado,
    Puerto,
    Fabrica,
    Aldea,
}

impl MapId {
    pub const ALL: [MapId; 4] = [MapId::Mercado, MapId::Puerto, MapId::Fabrica, MapId::Aldea];

    pub fn name(self) -> &'static str {
        match self {
            MapId::Mercado => "de_dead · Mercado",
            MapId::Puerto => "Puerto",
            MapId::Fabrica => "Fábrica",
            MapId::Aldea => "Aldea nevada",
        }
    }

    pub fn blurb(self) -> &'static str {
        match self {
            MapId::Mercado => "Pueblo mediterráneo al mediodía: zoco, plaza y terraza.",
            MapId::Puerto => "Muelle de contenedores al atardecer, con almacén y grúas.",
            MapId::Fabrica => "Nave industrial cerrada con pasarelas y maquinaria.",
            MapId::Aldea => "Cabañas de madera entre pinos, con niebla y nieve.",
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            MapId::Mercado => "mercado",
            MapId::Puerto => "puerto",
            MapId::Fabrica => "fabrica",
            MapId::Aldea => "aldea",
        }
    }

    pub fn from_key(s: &str) -> Self {
        Self::ALL.into_iter().find(|m| m.key() == s).unwrap_or_default()
    }
}

/// Surface materials. `Paint` carries an sRGB hex colour.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Mat {
    Plaster,
    PlasterWhite,
    Brick,
    Concrete,
    Wood,
    Crate,
    Metal,
    Asphalt,
    Pavers,
    Sand,
    Cobble,
    Tiles,
    Snow,
    Rust,
    Trim,
    Glass,
    Paint(u32),
    Container(u32),
    Water,
    Foliage,
    Bark,
    Cloth(u32),
}

pub struct MatSpec {
    pub tex: Option<Tex>,
    pub tint: Color,
    /// Metres covered by one texture repeat.
    pub tile: f32,
    pub roughness: f32,
    pub metallic: f32,
    pub alpha: f32,
}

fn hex(c: u32) -> Color {
    Color::srgb_u8((c >> 16) as u8, (c >> 8) as u8, c as u8)
}

impl Mat {
    pub fn spec(self) -> MatSpec {
        let s = |tex, tint: Color, tile, roughness, metallic| MatSpec { tex: Some(tex), tint, tile, roughness, metallic, alpha: 1.0 };
        match self {
            Mat::Plaster => s(Tex::Plaster, Color::WHITE, 4.0, 0.92, 0.0),
            Mat::PlasterWhite => s(Tex::Plaster, hex(0xfff6e8), 4.0, 0.9, 0.0),
            Mat::Brick => s(Tex::Brick, Color::WHITE, 2.4, 0.9, 0.0),
            Mat::Concrete => s(Tex::Concrete, Color::WHITE, 4.0, 0.88, 0.0),
            Mat::Wood => s(Tex::Planks, Color::WHITE, 2.0, 0.8, 0.0),
            Mat::Crate => s(Tex::Crate, Color::WHITE, 1.0, 0.8, 0.0),
            Mat::Metal => s(Tex::Corrugated, Color::WHITE, 3.0, 0.55, 0.6),
            Mat::Asphalt => s(Tex::Asphalt, Color::WHITE, 6.0, 0.95, 0.0),
            Mat::Pavers => s(Tex::Pavers, Color::WHITE, 3.0, 0.85, 0.0),
            Mat::Sand => s(Tex::Sand, Color::WHITE, 8.0, 1.0, 0.0),
            Mat::Cobble => s(Tex::Cobble, Color::WHITE, 4.0, 0.85, 0.0),
            Mat::Tiles => s(Tex::Tiles, Color::WHITE, 4.0, 0.4, 0.0),
            Mat::Snow => s(Tex::Snow, Color::WHITE, 6.0, 0.75, 0.0),
            Mat::Rust => s(Tex::Rust, Color::WHITE, 2.0, 0.7, 0.4),
            Mat::Trim => s(Tex::Planks, hex(0x6b5a48), 2.0, 0.8, 0.0),
            Mat::Glass => MatSpec { tex: None, tint: hex(0x223038), tile: 1.0, roughness: 0.05, metallic: 0.2, alpha: 0.55 },
            Mat::Paint(c) => MatSpec { tex: None, tint: hex(c), tile: 1.0, roughness: 0.35, metallic: 0.3, alpha: 1.0 },
            Mat::Container(c) => s(Tex::Corrugated, hex(c), 2.4, 0.6, 0.4),
            Mat::Water => MatSpec { tex: None, tint: hex(0x1d3b4a), tile: 1.0, roughness: 0.08, metallic: 0.1, alpha: 0.9 },
            Mat::Foliage => MatSpec { tex: Some(Tex::Sand), tint: hex(0x2f5a2c), tile: 3.0, roughness: 0.9, metallic: 0.0, alpha: 1.0 },
            Mat::Bark => s(Tex::Planks, hex(0x5a4030), 1.5, 0.95, 0.0),
            Mat::Cloth(c) => MatSpec { tex: Some(Tex::Concrete), tint: hex(c), tile: 2.0, roughness: 0.95, metallic: 0.0, alpha: 1.0 },
        }
    }
}

#[derive(Clone, Copy)]
pub enum Shape {
    Cylinder { r: f32, h: f32 },
    Cone { r: f32, h: f32 },
    Cuboid { size: Vec3 },
    Sphere { r: f32 },
}

#[derive(Clone, Copy)]
pub struct Deco {
    pub shape: Shape,
    /// Centre of the shape.
    pub pos: Vec3,
    pub rot_y: f32,
    pub mat: Mat,
}

#[derive(Clone, Copy)]
pub struct LampDef {
    pub pos: Vec3,
    pub color: Color,
    pub intensity: f32,
    pub range: f32,
}

pub struct MapDef {
    pub id: MapId,
    pub boxes: Vec<(Aabb, Mat)>,
    pub deco: Vec<Deco>,
    pub spawns: Vec<Vec3>,
    pub zombie_spawns: Vec<Vec3>,
    pub pickups: Vec<Vec3>,
    pub ground: Mat,
    pub half: Vec2,
    pub sun_dir: Vec3,
    pub sun_color: Color,
    pub sun_lux: f32,
    pub ambient: Color,
    pub ambient_brightness: f32,
    pub sky_top: Color,
    pub sky_horizon: Color,
    pub fog: Color,
    pub fog_start: f32,
    pub fog_end: f32,
    pub lamps: Vec<LampDef>,
    pub snow: bool,
}

// ------------------------------------------------------------------ builder

struct B {
    boxes: Vec<(Aabb, Mat)>,
    deco: Vec<Deco>,
    lamps: Vec<LampDef>,
}

/// An opening in a wall: centre offset along the wall, width, bottom, top.
#[derive(Clone, Copy)]
struct Hole(f32, f32, f32, f32);

fn door(at: f32) -> Hole {
    Hole(at, 1.6, 0.0, 2.4)
}
fn wide(at: f32) -> Hole {
    Hole(at, 3.4, 0.0, 3.4)
}
fn window(at: f32) -> Hole {
    Hole(at, 1.4, 1.1, 2.3)
}

impl B {
    fn new() -> Self {
        Self { boxes: Vec::new(), deco: Vec::new(), lamps: Vec::new() }
    }

    fn solid(&mut self, min: Vec3, max: Vec3, m: Mat) {
        self.boxes.push((Aabb::new(min, max), m));
    }

    /// Box from centre footprint.
    fn block(&mut self, cx: f32, cz: f32, w: f32, d: f32, y0: f32, h: f32, m: Mat) {
        self.solid(Vec3::new(cx - w / 2.0, y0, cz - d / 2.0), Vec3::new(cx + w / 2.0, y0 + h, cz + d / 2.0), m);
    }

    /// Axis-aligned wall from a to b (XZ), with holes.
    fn wall(&mut self, a: Vec2, b: Vec2, t: f32, y0: f32, h: f32, m: Mat, holes: &[Hole]) {
        let along_x = (a.y - b.y).abs() < 1e-3;
        let (s0, s1) = if along_x { (a.x.min(b.x), a.x.max(b.x)) } else { (a.y.min(b.y), a.y.max(b.y)) };
        let fixed = if along_x { a.y } else { a.x };
        let piece = |p0: f32, p1: f32, yb: f32, yt: f32, me: &mut B| {
            if p1 - p0 < 0.01 || yt - yb < 0.01 {
                return;
            }
            if along_x {
                me.solid(Vec3::new(p0, y0 + yb, fixed - t / 2.0), Vec3::new(p1, y0 + yt, fixed + t / 2.0), m);
            } else {
                me.solid(Vec3::new(fixed - t / 2.0, y0 + yb, p0), Vec3::new(fixed + t / 2.0, y0 + yt, p1), m);
            }
        };
        let mut hs: Vec<Hole> = holes.to_vec();
        hs.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap());
        let mut cursor = s0;
        for hl in hs {
            let c = s0 + hl.0;
            let h0 = c - hl.1 / 2.0;
            let h1 = c + hl.1 / 2.0;
            piece(cursor, h0, 0.0, h, self);
            piece(h0, h1, 0.0, hl.2, self);
            piece(h0, h1, hl.3, h, self);
            cursor = h1;
        }
        piece(cursor, s1, 0.0, h, self);
    }

    /// Hollow building with flat roof. Holes per side: north (-z), south (+z), west (-x), east (+x).
    #[allow(clippy::too_many_arguments)]
    fn building(&mut self, cx: f32, cz: f32, w: f32, d: f32, h: f32, m: Mat, roof: Mat, n: &[Hole], s: &[Hole], wst: &[Hole], e: &[Hole]) {
        let t = 0.35;
        let x0 = cx - w / 2.0;
        let x1 = cx + w / 2.0;
        let z0 = cz - d / 2.0;
        let z1 = cz + d / 2.0;
        self.wall(Vec2::new(x0, z0), Vec2::new(x1, z0), t, 0.0, h, m, n);
        self.wall(Vec2::new(x0, z1), Vec2::new(x1, z1), t, 0.0, h, m, s);
        self.wall(Vec2::new(x0, z0 + t / 2.0), Vec2::new(x0, z1 - t / 2.0), t, 0.0, h, m, &shift(wst, -t / 2.0));
        self.wall(Vec2::new(x1, z0 + t / 2.0), Vec2::new(x1, z1 - t / 2.0), t, 0.0, h, m, &shift(e, -t / 2.0));
        self.solid(Vec3::new(x0 - 0.2, h, z0 - 0.2), Vec3::new(x1 + 0.2, h + 0.3, z1 + 0.2), roof);
    }

    /// Solid stairs. Steps climb along `dir` (±X or ±Z) starting at (x, z), base height y0.
    #[allow(clippy::too_many_arguments)]
    fn stairs(&mut self, x: f32, z: f32, dir: Vec2, width: f32, steps: u32, rise: f32, run: f32, y0: f32, m: Mat) {
        for i in 0..steps {
            let a = i as f32 * run;
            let b = a + run;
            let top = y0 + (i + 1) as f32 * rise;
            let (p0, p1) = (Vec2::new(x, z) + dir * a, Vec2::new(x, z) + dir * b);
            let side = Vec2::new(dir.y, -dir.x) * (width / 2.0);
            let c0 = p0 - side;
            let c1 = p1 + side;
            self.solid(Vec3::new(c0.x.min(c1.x), y0, c0.y.min(c1.y)), Vec3::new(c0.x.max(c1.x), top, c0.y.max(c1.y)), m);
        }
    }

    fn crate_(&mut self, x: f32, z: f32, s: f32, y0: f32) {
        self.block(x, z, s, s, y0, s, Mat::Crate);
    }

    fn crate_stack(&mut self, x: f32, z: f32) {
        self.crate_(x, z, 1.2, 0.0);
        self.crate_(x + 1.25, z, 1.2, 0.0);
        self.crate_(x + 0.6, z + 0.1, 1.1, 1.2);
    }

    fn barrel(&mut self, x: f32, z: f32, color: u32) {
        self.block(x, z, 0.7, 0.7, 0.0, 1.0, Mat::Paint(color));
        // visual rim
        self.deco.push(Deco { shape: Shape::Cylinder { r: 0.37, h: 0.06 }, pos: Vec3::new(x, 1.0, z), rot_y: 0.0, mat: Mat::Rust });
    }

    fn sandbags(&mut self, x: f32, z: f32, w: f32, d: f32) {
        self.block(x, z, w, d, 0.0, 1.05, Mat::Cloth(0x8a7a55));
    }

    fn car(&mut self, x: f32, z: f32, along_x: bool, color: u32) {
        let (w, d) = if along_x { (4.2, 1.8) } else { (1.8, 4.2) };
        self.block(x, z, w, d, 0.25, 0.75, Mat::Paint(color));
        let (cw, cd) = if along_x { (2.2, 1.6) } else { (1.6, 2.2) };
        self.block(x, z, cw, cd, 1.0, 0.55, Mat::Glass);
        self.block(x, z, cw * 0.95, cd * 0.95, 1.55, 0.08, Mat::Paint(color));
        for (ox, oz) in [(-1.3, -0.85), (1.3, -0.85), (-1.3, 0.85), (1.3, 0.85)] {
            let (ox, oz) = if along_x { (ox, oz) } else { (oz, ox) };
            self.deco.push(Deco {
                shape: Shape::Cylinder { r: 0.34, h: 0.25 },
                pos: Vec3::new(x + ox, 0.34, z + oz),
                rot_y: if along_x { 0.0 } else { std::f32::consts::FRAC_PI_2 },
                mat: Mat::Paint(0x1a1a1a),
            });
        }
        // bottom gap is still solid for gameplay
        self.block(x, z, w * 0.9, d * 0.9, 0.0, 0.25, Mat::Paint(0x1a1a1a));
    }

    fn container(&mut self, x: f32, z: f32, along_x: bool, y0: f32, color: u32) {
        let (w, d) = if along_x { (6.06, 2.44) } else { (2.44, 6.06) };
        self.block(x, z, w, d, y0, 2.6, Mat::Container(color));
    }

    fn palm(&mut self, x: f32, z: f32) {
        self.block(x, z, 0.4, 0.4, 0.0, 5.5, Mat::Bark);
        for i in 0..6 {
            let a = i as f32 / 6.0 * std::f32::consts::TAU;
            self.deco.push(Deco {
                shape: Shape::Cuboid { size: Vec3::new(2.6, 0.08, 0.7) },
                pos: Vec3::new(x + a.cos() * 1.1, 5.4, z + a.sin() * 1.1),
                rot_y: -a,
                mat: Mat::Foliage,
            });
        }
    }

    fn pine(&mut self, x: f32, z: f32, s: f32) {
        self.block(x, z, 0.45 * s, 0.45 * s, 0.0, 2.0 * s, Mat::Bark);
        for (i, (r, y)) in [(2.2, 1.6), (1.7, 3.0), (1.1, 4.3)].iter().enumerate() {
            self.deco.push(Deco {
                shape: Shape::Cone { r: r * s, h: 2.4 * s },
                pos: Vec3::new(x, y * s + 1.2 * s, z),
                rot_y: i as f32,
                mat: Mat::Foliage,
            });
        }
    }

    fn lamp_post(&mut self, x: f32, z: f32, color: Color, intensity: f32) {
        self.block(x, z, 0.18, 0.18, 0.0, 4.2, Mat::Paint(0x2a2a2a));
        self.deco.push(Deco { shape: Shape::Sphere { r: 0.22 }, pos: Vec3::new(x, 4.3, z), rot_y: 0.0, mat: Mat::Paint(0xfff2c8) });
        self.lamps.push(LampDef { pos: Vec3::new(x, 4.1, z), color, intensity, range: 16.0 });
    }

    fn stall(&mut self, x: f32, z: f32, cloth: u32) {
        for (ox, oz) in [(-1.4, -1.0), (1.4, -1.0), (-1.4, 1.0), (1.4, 1.0)] {
            self.block(x + ox, z + oz, 0.12, 0.12, 0.0, 2.5, Mat::Trim);
        }
        self.block(x, z, 3.2, 2.4, 2.5, 0.06, Mat::Cloth(cloth));
        self.block(x, z - 0.6, 2.8, 0.8, 0.0, 0.9, Mat::Wood);
    }

    fn boundary(&mut self, half: Vec2, h: f32, m: Mat) {
        let t = 1.0;
        self.solid(Vec3::new(-half.x - t, 0.0, -half.y - t), Vec3::new(half.x + t, h, -half.y), m);
        self.solid(Vec3::new(-half.x - t, 0.0, half.y), Vec3::new(half.x + t, h, half.y + t), m);
        self.solid(Vec3::new(-half.x - t, 0.0, -half.y), Vec3::new(-half.x, h, half.y), m);
        self.solid(Vec3::new(half.x, 0.0, -half.y), Vec3::new(half.x + t, h, half.y), m);
    }
}

fn shift(h: &[Hole], by: f32) -> Vec<Hole> {
    h.iter().map(|x| Hole(x.0 + by, x.1, x.2, x.3)).collect()
}

fn v(x: f32, z: f32) -> Vec3 {
    Vec3::new(x, 0.0, z)
}

pub fn build(id: MapId) -> MapDef {
    match id {
        MapId::Mercado => mercado(),
        MapId::Puerto => puerto(),
        MapId::Fabrica => fabrica(),
        MapId::Aldea => aldea(),
    }
}

// ------------------------------------------------------------------ de_dead · Mercado

fn mercado() -> MapDef {
    let mut b = B::new();
    let half = Vec2::new(46.0, 46.0);
    b.boundary(half, 9.0, Mat::Plaster);

    // central plaza: fountain and clock tower
    b.block(0.0, 0.0, 4.0, 4.0, 0.0, 0.7, Mat::Cobble);
    b.deco.push(Deco { shape: Shape::Cylinder { r: 0.6, h: 1.6 }, pos: Vec3::new(0.0, 1.5, 0.0), rot_y: 0.0, mat: Mat::PlasterWhite });
    b.deco.push(Deco { shape: Shape::Cylinder { r: 1.6, h: 0.08 }, pos: Vec3::new(0.0, 0.72, 0.0), rot_y: 0.0, mat: Mat::Water });
    b.block(9.0, -8.0, 3.2, 3.2, 0.0, 15.0, Mat::Brick);
    b.block(9.0, -8.0, 3.8, 3.8, 15.0, 0.6, Mat::PlasterWhite);
    b.deco.push(Deco { shape: Shape::Cone { r: 2.4, h: 3.0 }, pos: Vec3::new(9.0, 17.1, -8.0), rot_y: 0.785, mat: Mat::Paint(0x8f3b2e) });
    b.palm(-6.0, 6.0);
    b.palm(6.5, 6.5);
    b.palm(-7.0, -6.5);

    // north-west: two storey hotel shell with exterior stairs to the roof
    b.building(-30.0, -30.0, 16.0, 12.0, 7.0, Mat::Plaster, Mat::Concrete,
        &[window(3.0), window(8.0), window(13.0)], &[door(4.0), wide(11.0)], &[door(6.0)], &[window(3.0), door(8.0)]);
    b.solid(Vec3::new(-37.8, 3.4, -35.8), Vec3::new(-22.2, 3.7, -24.2), Mat::Wood); // first floor slab
    b.stairs(-21.2, -36.0, Vec2::new(0.0, 1.0), 1.6, 18, 0.405, 0.6, 0.0, Mat::Concrete);
    b.block(-21.2, -24.5, 1.6, 1.2, 0.0, 7.3, Mat::Concrete); // landing to roof
    b.wall(Vec2::new(-38.0, -24.0), Vec2::new(-22.0, -24.0), 0.2, 7.3, 1.0, Mat::PlasterWhite, &[]); // parapet

    // north: souk alleys of small shops
    for (i, x) in [-12.0f32, -4.0, 4.0, 12.0].iter().enumerate() {
        let doors_s = if i % 2 == 0 { vec![door(3.0)] } else { vec![wide(3.0)] };
        b.building(*x, -34.0, 6.5, 8.0, 4.2, if i % 2 == 0 { Mat::Plaster } else { Mat::PlasterWhite }, Mat::Wood,
            &[], &doors_s, &[window(4.0)], &[door(5.0)]);
    }
    for (i, x) in [-10.0f32, -2.0, 6.0].iter().enumerate() {
        b.stall(*x, -23.0, [0xb5452f, 0x2f6fb5, 0xd1a02a][i]);
    }

    // north-east: raised terrace (solid) with two staircases and a sniper nest
    b.block(30.0, -30.0, 18.0, 14.0, 0.0, 2.8, Mat::Brick);
    b.stairs(19.4, -26.0, Vec2::new(1.0, 0.0), 3.0, 7, 0.4, 0.5, 0.0, Mat::Concrete);
    b.stairs(30.0, -21.4, Vec2::new(0.0, -1.0), 3.0, 7, 0.4, 0.5, 0.0, Mat::Concrete);
    b.wall(Vec2::new(21.0, -37.0), Vec2::new(39.0, -37.0), 0.4, 2.8, 1.1, Mat::Plaster, &[]);
    let start = b.boxes.len();
    b.building(34.0, -33.0, 7.0, 6.0, 3.2, Mat::PlasterWhite, Mat::Wood, &[], &[door(3.5)], &[window(3.0)], &[]);
    // lift the building onto the terrace
    for i in start..b.boxes.len() {
        b.boxes[i].0.min.y += 2.8;
        b.boxes[i].0.max.y += 2.8;
    }
    b.crate_(25.0, -27.0, 1.2, 2.8);
    b.sandbags(27.0, -24.2, 3.0, 0.7);

    // west: market hall with arcades
    b.building(-30.0, 2.0, 14.0, 18.0, 5.5, Mat::Brick, Mat::Metal,
        &[door(7.0)], &[wide(4.0), wide(10.0)], &[window(5.0), window(13.0)], &[wide(4.0), wide(9.0), wide(14.0)]);
    b.stall(-30.0, -1.0, 0xb5452f);
    b.stall(-30.0, 5.0, 0x2f8f5a);
    b.crate_stack(-35.5, 8.0);

    // south-west: courtyard ruins and gas station
    b.wall(Vec2::new(-40.0, 22.0), Vec2::new(-20.0, 22.0), 0.5, 0.0, 3.0, Mat::Cobble, &[wide(10.0)]);
    b.wall(Vec2::new(-20.0, 22.0), Vec2::new(-20.0, 40.0), 0.5, 0.0, 3.0, Mat::Cobble, &[door(9.0)]);
    b.block(-34.0, 32.0, 6.0, 6.0, 0.0, 1.6, Mat::Cobble);
    b.stairs(-37.8, 32.0, Vec2::new(1.0, 0.0), 1.6, 4, 0.4, 0.5, 0.0, Mat::Cobble);
    b.car(-28.0, 30.0, true, 0x9a2c22);
    b.barrel(-24.0, 36.0, 0x3d6b3a);
    b.barrel(-23.2, 36.6, 0x3d6b3a);

    // south: gas station canopy and shop
    b.block(0.0, 34.0, 12.0, 8.0, 4.2, 0.4, Mat::PlasterWhite);
    for (ox, oz) in [(-5.0, -3.0), (5.0, -3.0), (-5.0, 3.0), (5.0, 3.0)] {
        b.block(ox, 34.0 + oz, 0.4, 0.4, 0.0, 4.2, Mat::Paint(0xc23b22));
    }
    b.block(-1.5, 34.0, 1.0, 1.6, 0.0, 1.6, Mat::Paint(0xc23b22));
    b.block(1.5, 34.0, 1.0, 1.6, 0.0, 1.6, Mat::Paint(0xc23b22));
    b.building(14.0, 38.0, 10.0, 7.0, 4.0, Mat::PlasterWhite, Mat::Concrete, &[door(3.0), window(7.0)], &[], &[window(3.5)], &[door(3.5)]);
    b.car(6.0, 26.0, false, 0x2d4f8c);
    b.car(-10.0, 28.0, true, 0xd9d2c5);

    // south-east: container depot
    b.container(30.0, 22.0, true, 0.0, 0x9c3b2b);
    b.container(30.0, 22.0, true, 2.6, 0x2b5d9c);
    b.container(36.0, 28.0, false, 0.0, 0x3d7a3a);
    b.container(24.0, 32.0, false, 0.0, 0xd6a12b);
    b.container(32.0, 38.0, true, 0.0, 0x9c3b2b);
    b.stairs(26.5, 25.3, Vec2::new(1.0, 0.0), 1.2, 6, 0.433, 0.5, 0.0, Mat::Crate);
    b.crate_stack(38.0, 16.0);

    // east: L-shaped apartments
    b.building(34.0, 0.0, 12.0, 10.0, 6.0, Mat::Plaster, Mat::Concrete, &[window(3.0), window(9.0)], &[door(6.0)], &[door(3.0), window(7.0)], &[]);

    // scattered cover
    b.sandbags(-12.0, -12.0, 3.0, 0.7);
    b.sandbags(14.0, 10.0, 0.7, 3.0);
    b.crate_stack(-16.0, 14.0);
    b.crate_stack(16.0, -16.0);
    b.car(18.0, 2.0, false, 0xd1a02a);
    b.wall(Vec2::new(-18.0, -6.0), Vec2::new(-18.0, 6.0), 0.6, 0.0, 1.2, Mat::Cobble, &[]);
    b.wall(Vec2::new(22.0, 12.0), Vec2::new(22.0, 18.0), 0.6, 0.0, 1.2, Mat::Cobble, &[]);
    b.barrel(-14.0, 22.0, 0x2a5fa0);
    b.barrel(12.0, -24.0, 0x8a2a20);

    for (x, z) in [(-20.0, 0.0), (20.0, -10.0), (0.0, 20.0), (-10.0, -20.0)] {
        b.lamp_post(x, z, Color::srgb(1.0, 0.85, 0.6), 0.0);
    }

    let spawns = vec![
        v(-40.0, -40.0), v(-14.0, -24.0), v(8.0, -26.0), v(40.0, -20.0), v(29.0, -30.0), v(40.0, 10.0),
        v(30.0, 44.0 - 3.0), v(10.0, 30.0), v(-6.0, 40.0), v(-30.0, 44.0 - 5.0), v(-42.0, 14.0), v(-30.0, 6.0),
        v(-4.0, 10.0), v(10.0, 0.0), v(-10.0, -6.0), v(22.0, 22.0), v(-30.0, -28.0), v(34.0, 2.0),
    ];
    let zombie_spawns = vec![v(-43.0, -20.0), v(43.0, -10.0), v(0.0, 43.0), v(-10.0, -43.0), v(43.0, 43.0), v(-43.0, 43.0)];
    let pickups = vec![v(0.0, -12.0), v(-30.0, 10.0), v(30.0, -28.0), v(20.0, 30.0), v(-28.0, 36.0), v(36.0, 6.0)];
    MapDef {
        id: MapId::Mercado,
        boxes: b.boxes,
        deco: b.deco,
        spawns,
        zombie_spawns,
        pickups,
        ground: Mat::Pavers,
        half,
        sun_dir: Vec3::new(-0.35, -0.85, -0.4).normalize(),
        sun_color: Color::srgb(1.0, 0.95, 0.85),
        sun_lux: 11000.0,
        ambient: Color::srgb(0.75, 0.82, 1.0),
        ambient_brightness: 320.0,
        sky_top: Color::srgb(0.25, 0.48, 0.85),
        sky_horizon: Color::srgb(0.85, 0.82, 0.75),
        fog: Color::srgb(0.82, 0.8, 0.74),
        fog_start: 40.0,
        fog_end: 220.0,
        lamps: b.lamps,
        snow: false,
    }
}

// ------------------------------------------------------------------ Puerto

fn puerto() -> MapDef {
    let mut b = B::new();
    let half = Vec2::new(52.0, 42.0);
    b.boundary(half, 6.0, Mat::Concrete);
    // quay edge to the south with water beyond (visual)
    b.deco.push(Deco { shape: Shape::Cuboid { size: Vec3::new(300.0, 0.1, 120.0) }, pos: Vec3::new(0.0, -1.2, 103.0), rot_y: 0.0, mat: Mat::Water });
    for i in 0..12 {
        b.block(-48.0 + i as f32 * 8.7, 40.0, 0.6, 0.6, 0.0, 0.8, Mat::Paint(0x2a2a2a)); // bollards
    }

    // container yard: rows with gaps
    let colors = [0x9c3b2b, 0x2b5d9c, 0x3d7a3a, 0xd6a12b, 0x6b6f73, 0xb85a1e, 0x1f6f6f];
    let mut k = 0;
    for row in 0..4 {
        for col in 0..5 {
            if (row + col) % 4 == 3 {
                continue;
            }
            let x = -40.0 + col as f32 * 9.0;
            let z = -26.0 + row as f32 * 9.0;
            b.container(x, z, true, 0.0, colors[k % colors.len()]);
            k += 1;
            if (row * 3 + col) % 3 == 0 {
                b.container(x, z, true, 2.6, colors[k % colors.len()]);
                k += 1;
            }
            if col % 2 == 1 && row % 2 == 0 {
                b.container(x + 1.8, z + 3.8, false, 0.0, colors[k % colors.len()]);
                k += 1;
            }
        }
    }
    // stairs onto a double stack
    b.stairs(-44.0, -22.4, Vec2::new(0.0, 1.0), 1.4, 13, 0.4, 0.45, 0.0, Mat::Rust);

    // warehouse with catwalk
    b.building(28.0, -18.0, 26.0, 20.0, 9.0, Mat::Metal, Mat::Metal,
        &[door(5.0)], &[wide(6.0), Hole(16.0, 5.0, 0.0, 5.0)], &[door(10.0)], &[wide(10.0)]);
    b.solid(Vec3::new(15.4, 4.0, -27.6), Vec3::new(40.6, 4.25, -24.6), Mat::Rust); // catwalk
    b.stairs(17.0, -17.0, Vec2::new(0.0, -1.0), 1.5, 10, 0.4, 0.75, 0.0, Mat::Rust);
    b.wall(Vec2::new(15.4, -24.6), Vec2::new(40.6, -24.6), 0.1, 4.25, 1.0, Mat::Rust, &[Hole(1.6, 1.6, 0.0, 1.0)]);
    for (x, z) in [(22.0, -14.0), (34.0, -12.0), (30.0, -20.0)] {
        b.crate_stack(x, z);
    }
    b.block(26.0, -10.0, 5.0, 2.0, 0.0, 1.8, Mat::Paint(0xd6a12b)); // forklift-ish

    // harbour office (brick, two storey)
    b.building(34.0, 18.0, 12.0, 9.0, 7.0, Mat::Brick, Mat::Concrete, &[door(4.0), window(9.0)], &[window(3.0), window(9.0)], &[door(4.5)], &[window(4.5)]);
    b.solid(Vec3::new(28.2, 3.4, 13.7), Vec3::new(39.8, 3.65, 22.3), Mat::Wood);
    b.stairs(29.0, 21.4, Vec2::new(1.0, 0.0), 1.4, 9, 0.38, 0.55, 0.0, Mat::Concrete);

    // gantry crane legs (solid) with deck (visual)
    for (x, z) in [(-12.0, 26.0), (6.0, 26.0), (-12.0, 36.0), (6.0, 36.0)] {
        b.block(x, z, 1.2, 1.2, 0.0, 18.0, Mat::Paint(0xc4561d));
    }
    b.deco.push(Deco { shape: Shape::Cuboid { size: Vec3::new(20.0, 1.6, 12.0) }, pos: Vec3::new(-3.0, 18.8, 31.0), rot_y: 0.0, mat: Mat::Paint(0xc4561d) });
    b.deco.push(Deco { shape: Shape::Cuboid { size: Vec3::new(3.0, 3.0, 3.0) }, pos: Vec3::new(-3.0, 16.5, 31.0), rot_y: 0.0, mat: Mat::Paint(0x3a3a3a) });

    // dock cover
    b.container(-26.0, 30.0, true, 0.0, 0x2b5d9c);
    b.container(18.0, 30.0, false, 0.0, 0x9c3b2b);
    b.car(-38.0, 14.0, true, 0x1f1f1f);
    b.car(12.0, 8.0, false, 0x7a7f86);
    b.sandbags(-4.0, 10.0, 4.0, 0.8);
    b.barrel(0.0, 18.0, 0x2a5fa0);
    b.barrel(0.8, 18.5, 0x2a5fa0);
    b.barrel(44.0, 4.0, 0xc4561d);
    b.crate_stack(-20.0, 20.0);
    b.crate_stack(44.0, 30.0);

    for (x, z) in [(-30.0, 4.0), (0.0, 0.0), (20.0, 6.0), (-10.0, 20.0), (45.0, -38.0), (-46.0, 38.0)] {
        b.lamp_post(x, z, Color::srgb(1.0, 0.72, 0.42), 40000.0);
    }

    let spawns = vec![
        v(-48.0, -38.0), v(-22.0, -36.0), v(0.0, -38.0), v(10.0, -30.0), v(28.0, -10.0), v(46.0, -30.0),
        v(46.0, 10.0), v(30.0, 30.0), v(0.0, 36.0), v(-20.0, 36.0), v(-46.0, 24.0), v(-46.0, 0.0),
        v(-27.0, -5.0), v(-9.0, -1.0), v(4.0, 14.0), v(22.0, 14.0), v(34.0, 18.0), v(-34.0, 22.0),
    ];
    let zombie_spawns = vec![v(-50.0, -40.0), v(50.0, -40.0), v(50.0, 40.0), v(-50.0, 40.0), v(0.0, -40.0), v(50.0, 0.0)];
    let pickups = vec![v(-4.0, 14.0), v(28.0, -20.0), v(34.0, 18.0), v(-30.0, -10.0), v(-14.0, 30.0), v(44.0, -6.0)];
    MapDef {
        id: MapId::Puerto,
        boxes: b.boxes,
        deco: b.deco,
        spawns,
        zombie_spawns,
        pickups,
        ground: Mat::Asphalt,
        half,
        sun_dir: Vec3::new(0.7, -0.28, 0.55).normalize(),
        sun_color: Color::srgb(1.0, 0.62, 0.38),
        sun_lux: 6500.0,
        ambient: Color::srgb(0.65, 0.6, 0.85),
        ambient_brightness: 380.0,
        sky_top: Color::srgb(0.22, 0.25, 0.5),
        sky_horizon: Color::srgb(1.0, 0.55, 0.32),
        fog: Color::srgb(0.75, 0.52, 0.42),
        fog_start: 30.0,
        fog_end: 180.0,
        lamps: b.lamps,
        snow: false,
    }
}

// ------------------------------------------------------------------ Fábrica

fn fabrica() -> MapDef {
    let mut b = B::new();
    let half = Vec2::new(38.0, 28.0);
    let h = 12.0;
    b.boundary(half, h, Mat::Brick);
    b.solid(Vec3::new(-half.x - 1.0, h, -half.y - 1.0), Vec3::new(half.x + 1.0, h + 0.4, half.y + 1.0), Mat::Metal);

    // pillars
    for ix in -3..=3 {
        for iz in [-1, 1] {
            if ix == 0 {
                continue;
            }
            b.block(ix as f32 * 10.0, iz as f32 * 10.0, 0.8, 0.8, 0.0, h, Mat::Concrete);
        }
    }
    // mezzanines along north and south walls
    for zs in [-1.0f32, 1.0] {
        let z0 = zs * (half.y - 3.0);
        b.solid(Vec3::new(-34.0, 4.2, z0 - 3.0), Vec3::new(34.0, 4.45, z0 + 3.0), Mat::Rust);
        b.wall(Vec2::new(-34.0, z0 - zs * 3.0), Vec2::new(34.0, z0 - zs * 3.0), 0.1, 4.45, 1.0, Mat::Rust,
            &[Hole(10.0, 2.0, 0.0, 1.0), Hole(58.0, 2.0, 0.0, 1.0)]);
    }
    b.stairs(-24.0, -17.4, Vec2::new(0.0, -1.0), 1.8, 11, 0.405, 0.4, 0.0, Mat::Rust);
    b.stairs(24.0, -17.4, Vec2::new(0.0, -1.0), 1.8, 11, 0.405, 0.4, 0.0, Mat::Rust);
    b.stairs(-24.0, 17.4, Vec2::new(0.0, 1.0), 1.8, 11, 0.405, 0.4, 0.0, Mat::Rust);
    b.stairs(24.0, 17.4, Vec2::new(0.0, 1.0), 1.8, 11, 0.405, 0.4, 0.0, Mat::Rust);

    // machines and conveyor lines
    for i in 0..4 {
        let x = -22.0 + i as f32 * 14.0;
        b.block(x, -4.0, 5.0, 3.0, 0.0, 2.6, Mat::Paint(if i % 2 == 0 { 0x3c6e8f } else { 0x7a8a3c }));
        b.block(x, -4.0, 2.0, 2.0, 2.6, 1.6, Mat::Rust);
        b.block(x + 3.5, 4.0, 1.5, 6.0, 0.0, 1.0, Mat::Metal);
    }
    b.block(0.0, 6.0, 28.0, 1.2, 0.0, 1.0, Mat::Rust); // conveyor
    b.block(0.0, 0.0, 4.0, 4.0, 0.0, 5.0, Mat::Concrete); // central furnace
    b.deco.push(Deco { shape: Shape::Cylinder { r: 1.2, h: 7.0 }, pos: Vec3::new(0.0, 8.5, 0.0), rot_y: 0.0, mat: Mat::Rust });

    // offices at the ends
    b.building(-33.0, 0.0, 8.0, 12.0, 3.4, Mat::PlasterWhite, Mat::Concrete, &[], &[], &[], &[door(3.0), window(7.0), door(9.5)]);
    b.building(33.0, 0.0, 8.0, 12.0, 3.4, Mat::PlasterWhite, Mat::Concrete, &[], &[], &[door(2.5), window(6.0), door(9.5)], &[]);
    b.crate_stack(-30.0, -12.0);
    b.crate_stack(28.0, 12.0);
    b.crate_stack(-8.0, 12.0);
    b.crate_stack(8.0, -12.0);
    b.barrel(14.0, 10.0, 0xc4561d);
    b.barrel(14.8, 10.5, 0xc4561d);
    b.barrel(-14.0, -10.0, 0x2a5fa0);
    b.sandbags(0.0, -14.0, 4.0, 0.8);
    b.sandbags(0.0, 14.0, 4.0, 0.8);

    for ix in -3..=3 {
        for iz in [-1, 1] {
            b.lamps.push(LampDef { pos: Vec3::new(ix as f32 * 11.0, h - 1.0, iz as f32 * 13.0), color: Color::srgb(1.0, 0.9, 0.75), intensity: 260000.0, range: 26.0 });
            b.deco.push(Deco { shape: Shape::Cuboid { size: Vec3::new(2.4, 0.15, 0.5) }, pos: Vec3::new(ix as f32 * 11.0, h - 0.8, iz as f32 * 13.0), rot_y: 0.0, mat: Mat::Paint(0xfffbe8) });
        }
    }

    let spawns = vec![
        v(-34.0, -24.0), v(-12.0, -22.0), v(12.0, -22.0), v(34.0, -24.0), v(34.0, 24.0), v(12.0, 22.0),
        v(-12.0, 22.0), v(-34.0, 24.0), v(-33.0, 0.0), v(33.0, 0.0), v(-15.0, 0.0), v(15.0, 0.0),
        v(-6.0, -9.0), v(6.0, 9.0), v(20.0, -8.0), v(-20.0, 8.0),
    ];
    let zombie_spawns = vec![v(-36.0, -26.0), v(36.0, -26.0), v(36.0, 26.0), v(-36.0, 26.0), v(-36.0, 0.0), v(36.0, 0.0)];
    let pickups = vec![v(-33.0, 3.0), v(33.0, -3.0), v(0.0, -9.0), v(0.0, 9.0), v(-24.0, -25.0), v(24.0, 25.0)];
    MapDef {
        id: MapId::Fabrica,
        boxes: b.boxes,
        deco: b.deco,
        spawns,
        zombie_spawns,
        pickups,
        ground: Mat::Concrete,
        half,
        sun_dir: Vec3::new(-0.3, -0.9, 0.2).normalize(),
        sun_color: Color::srgb(0.9, 0.9, 1.0),
        sun_lux: 1200.0,
        ambient: Color::srgb(0.8, 0.8, 0.9),
        ambient_brightness: 140.0,
        sky_top: Color::srgb(0.1, 0.1, 0.12),
        sky_horizon: Color::srgb(0.2, 0.2, 0.22),
        fog: Color::srgb(0.12, 0.12, 0.13),
        fog_start: 25.0,
        fog_end: 120.0,
        lamps: b.lamps,
        snow: false,
    }
}

// ------------------------------------------------------------------ Aldea nevada

fn aldea() -> MapDef {
    let mut b = B::new();
    let half = Vec2::new(45.0, 45.0);
    b.boundary(half, 4.0, Mat::Wood);

    let cabins = [
        (-25.0, -25.0, 9.0, 7.0), (0.0, -30.0, 10.0, 8.0), (25.0, -24.0, 8.0, 8.0),
        (-30.0, 5.0, 8.0, 10.0), (28.0, 6.0, 9.0, 7.0), (-20.0, 28.0, 10.0, 7.0), (18.0, 30.0, 9.0, 8.0),
    ];
    for (i, (x, z, w, d)) in cabins.iter().enumerate() {
        let doors_n: Vec<Hole> = if i % 2 == 0 { vec![window(w / 2.0)] } else { vec![door(w / 2.0)] };
        b.building(*x, *z, *w, *d, 3.6, Mat::Wood, Mat::Snow, &doors_n, &[door(w / 3.0), window(w * 0.75)], &[window(d / 2.0)], &[door(d / 2.0)]);
        // pitched roof (visual)
        b.deco.push(Deco { shape: Shape::Cuboid { size: Vec3::new(w + 0.8, 0.3, d * 0.6) }, pos: Vec3::new(*x, 4.6, z - d * 0.22), rot_y: 0.0, mat: Mat::Snow });
    }
    // chapel with bell tower
    b.building(0.0, 2.0, 10.0, 14.0, 6.0, Mat::Cobble, Mat::Snow, &[], &[wide(5.0)], &[window(4.0), window(10.0)], &[window(4.0), window(10.0)]);
    b.block(0.0, -6.5, 3.0, 3.0, 0.0, 12.0, Mat::Cobble);
    b.deco.push(Deco { shape: Shape::Cone { r: 2.3, h: 4.0 }, pos: Vec3::new(0.0, 14.0, -6.5), rot_y: 0.785, mat: Mat::Paint(0x4a2f2a) });

    // woodpiles, fences and a frozen well
    for (x, z) in [(-12.0, -12.0), (12.0, -14.0), (-14.0, 14.0), (14.0, 16.0)] {
        b.block(x, z, 2.4, 1.0, 0.0, 1.1, Mat::Bark);
    }
    b.wall(Vec2::new(-40.0, -10.0), Vec2::new(-20.0, -10.0), 0.15, 0.0, 1.1, Mat::Wood, &[Hole(10.0, 2.0, 0.0, 1.1)]);
    b.wall(Vec2::new(20.0, 18.0), Vec2::new(40.0, 18.0), 0.15, 0.0, 1.1, Mat::Wood, &[Hole(8.0, 2.0, 0.0, 1.1)]);
    b.block(-12.0, 0.0, 2.2, 2.2, 0.0, 0.9, Mat::Cobble);
    b.car(12.0, 0.0, false, 0x5a6b3a);
    b.crate_stack(36.0, -36.0);
    b.crate_stack(-38.0, 36.0);
    b.sandbags(-6.0, 18.0, 3.0, 0.7);
    b.sandbags(6.0, -18.0, 3.0, 0.7);

    // forest
    let trees = [
        (-38.0, -38.0, 1.1), (-34.0, -30.0, 0.9), (-40.0, -18.0, 1.2), (-38.0, 20.0, 1.0), (-28.0, 38.0, 1.1),
        (38.0, -38.0, 1.0), (40.0, -28.0, 1.2), (38.0, 38.0, 1.1), (30.0, 40.0, 0.9), (-8.0, 38.0, 1.0),
        (8.0, -40.0, 1.0), (-14.0, -38.0, 1.2), (40.0, -6.0, 0.9), (-40.0, -2.0, 1.0), (22.0, -6.0, 0.8),
        (-20.0, -4.0, 0.9), (6.0, 20.0, 0.8), (-8.0, -18.0, 0.8), (16.0, -36.0, 1.1), (-22.0, 16.0, 0.9),
    ];
    for (x, z, s) in trees {
        b.pine(x, z, s);
    }
    for (x, z) in [(-12.0, -6.0), (12.0, 8.0), (-28.0, 16.0), (26.0, -12.0)] {
        b.lamp_post(x, z, Color::srgb(1.0, 0.8, 0.55), 30000.0);
    }

    let spawns = vec![
        v(-40.0, -40.0), v(-12.0, -40.0), v(14.0, -40.0), v(40.0, -40.0), v(40.0, -14.0), v(40.0, 14.0),
        v(40.0, 40.0), v(10.0, 40.0), v(-12.0, 40.0), v(-40.0, 40.0), v(-40.0, 14.0), v(-40.0, -12.0),
        v(-6.0, 10.0), v(8.0, -8.0), v(-16.0, -18.0), v(18.0, 18.0), v(-25.0, -25.0), v(28.0, 6.0),
    ];
    let zombie_spawns = vec![v(-43.0, -43.0), v(43.0, -43.0), v(43.0, 43.0), v(-43.0, 43.0), v(0.0, -43.0), v(0.0, 43.0)];
    let pickups = vec![v(0.0, 5.0), v(-25.0, -25.0), v(28.0, 6.0), v(-20.0, 28.0), v(25.0, -24.0), v(-30.0, 5.0)];
    MapDef {
        id: MapId::Aldea,
        boxes: b.boxes,
        deco: b.deco,
        spawns,
        zombie_spawns,
        pickups,
        ground: Mat::Snow,
        half,
        sun_dir: Vec3::new(0.4, -0.55, -0.6).normalize(),
        sun_color: Color::srgb(0.85, 0.9, 1.0),
        sun_lux: 5000.0,
        ambient: Color::srgb(0.75, 0.82, 1.0),
        ambient_brightness: 300.0,
        sky_top: Color::srgb(0.55, 0.62, 0.72),
        sky_horizon: Color::srgb(0.82, 0.85, 0.9),
        fog: Color::srgb(0.8, 0.84, 0.9),
        fog_start: 8.0,
        fog_end: 90.0,
        lamps: b.lamps,
        snow: true,
    }
}
