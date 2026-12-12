//! Turns a `MapDef` into renderable entities: merged static geometry per material,
//! decorations, ground, sky dome, sun with cascaded shadows, ambient light and lamps.

use crate::game::InMatch;
use crate::maps::{Deco, LampDef, MapDef, Mat, Shape};
use crate::settings::Settings;
use crate::textures::TextureCache;
use bevy::asset::RenderAssetUsages;
use bevy::light::{CascadeShadowConfigBuilder, NotShadowCaster};
use bevy::mesh::{Indices, PrimitiveTopology};
use bevy::prelude::*;
use std::collections::HashMap;

#[derive(Default)]
struct MeshBuf {
    pos: Vec<[f32; 3]>,
    nrm: Vec<[f32; 3]>,
    uv: Vec<[f32; 2]>,
    idx: Vec<u32>,
}

impl MeshBuf {
    fn quad(&mut self, corners: [Vec3; 4], n: Vec3, uvs: [Vec2; 4]) {
        let base = self.pos.len() as u32;
        for i in 0..4 {
            self.pos.push(corners[i].to_array());
            self.nrm.push(n.to_array());
            self.uv.push(uvs[i].to_array());
        }
        self.idx.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }

    /// Adds the six faces of a box with world-space UVs (so textures line up across boxes).
    fn add_box(&mut self, mn: Vec3, mx: Vec3, tile: f32, skip_bottom: bool) {
        let s = 1.0 / tile;
        let (x0, y0, z0, x1, y1, z1) = (mn.x, mn.y, mn.z, mx.x, mx.y, mx.z);
        let v = |x: f32, y: f32, z: f32| Vec3::new(x, y, z);
        let uv = |a: f32, b: f32| Vec2::new(a * s, -b * s);
        // +X
        self.quad([v(x1, y0, z1), v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1)], Vec3::X, [uv(-z1, y0), uv(-z0, y0), uv(-z0, y1), uv(-z1, y1)]);
        // -X
        self.quad([v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1), v(x0, y1, z0)], Vec3::NEG_X, [uv(z0, y0), uv(z1, y0), uv(z1, y1), uv(z0, y1)]);
        // +Z
        self.quad([v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1)], Vec3::Z, [uv(x0, y0), uv(x1, y0), uv(x1, y1), uv(x0, y1)]);
        // -Z
        self.quad([v(x1, y0, z0), v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0)], Vec3::NEG_Z, [uv(-x1, y0), uv(-x0, y0), uv(-x0, y1), uv(-x1, y1)]);
        // +Y
        self.quad([v(x0, y1, z1), v(x1, y1, z1), v(x1, y1, z0), v(x0, y1, z0)], Vec3::Y, [uv(x0, -z1), uv(x1, -z1), uv(x1, -z0), uv(x0, -z0)]);
        if !skip_bottom {
            self.quad([v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1)], Vec3::NEG_Y, [uv(x0, z0), uv(x1, z0), uv(x1, z1), uv(x0, z1)]);
        }
    }

    fn into_mesh(self) -> Mesh {
        let mut m = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, self.pos)
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, self.nrm)
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, self.uv)
            .with_inserted_indices(Indices::U32(self.idx));
        let _ = m.generate_tangents();
        m
    }
}

#[derive(Resource, Default)]
pub struct MaterialCache {
    pub map: HashMap<Mat, Handle<StandardMaterial>>,
    pub size: u32,
}

pub fn material(cache: &mut MaterialCache, tex: &mut TextureCache, images: &mut Assets<Image>, mats: &mut Assets<StandardMaterial>, m: Mat, size: u32) -> Handle<StandardMaterial> {
    if cache.size != size {
        cache.map.clear();
        cache.size = size;
    }
    if let Some(h) = cache.map.get(&m) {
        return h.clone();
    }
    let spec = m.spec();
    let (albedo, normal) = match spec.tex {
        Some(t) => {
            let (a, n) = tex.get(images, t, size);
            (Some(a), Some(n))
        }
        None => (None, None),
    };
    let alpha_mode = if spec.alpha < 1.0 { AlphaMode::Blend } else { AlphaMode::Opaque };
    let mut base = spec.tint;
    base.set_alpha(spec.alpha);
    let h = mats.add(StandardMaterial {
        base_color: base,
        base_color_texture: albedo,
        normal_map_texture: normal,
        perceptual_roughness: spec.roughness,
        metallic: spec.metallic,
        reflectance: 0.4,
        alpha_mode,
        ..default()
    });
    cache.map.insert(m, h.clone());
    h
}

#[allow(clippy::too_many_arguments)]
pub fn spawn_world(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    mats: &mut Assets<StandardMaterial>,
    images: &mut Assets<Image>,
    tex: &mut TextureCache,
    cache: &mut MaterialCache,
    settings: &Settings,
    map: &MapDef,
) {
    let size = settings.texture_size();

    // merged static geometry, one mesh per material
    let mut bufs: HashMap<Mat, MeshBuf> = HashMap::new();
    for (b, m) in &map.boxes {
        let tile = m.spec().tile;
        bufs.entry(*m).or_default().add_box(b.min, b.max, tile, b.min.y <= 0.001);
    }
    for (m, buf) in bufs {
        let h = material(cache, tex, images, mats, m, size);
        let mut e = commands.spawn((Mesh3d(meshes.add(buf.into_mesh())), MeshMaterial3d(h), Transform::default(), InMatch));
        if matches!(m, Mat::Glass) {
            e.insert(NotShadowCaster);
        }
    }

    // ground
    let gm = material(cache, tex, images, mats, map.ground, size);
    let ext = map.half * 2.0 + Vec2::splat(240.0);
    let mut gb = MeshBuf::default();
    let tile = map.ground.spec().tile;
    let (x0, z0, x1, z1) = (-ext.x / 2.0, -ext.y / 2.0, ext.x / 2.0, ext.y / 2.0);
    let s = 1.0 / tile;
    gb.quad(
        [Vec3::new(x0, 0.0, z1), Vec3::new(x1, 0.0, z1), Vec3::new(x1, 0.0, z0), Vec3::new(x0, 0.0, z0)],
        Vec3::Y,
        [Vec2::new(x0 * s, z1 * s), Vec2::new(x1 * s, z1 * s), Vec2::new(x1 * s, z0 * s), Vec2::new(x0 * s, z0 * s)],
    );
    commands.spawn((Mesh3d(meshes.add(gb.into_mesh())), MeshMaterial3d(gm), Transform::default(), InMatch));

    // decorations
    for d in &map.deco {
        spawn_deco(commands, meshes, mats, images, tex, cache, size, d);
    }

    // sky dome with a vertical gradient
    let mut sky = Sphere::new(900.0).mesh().uv(32, 18);
    if let Some(bevy::mesh::VertexAttributeValues::Float32x3(pos)) = sky.attribute(Mesh::ATTRIBUTE_POSITION) {
        let top = map.sky_top.to_linear();
        let hor = map.sky_horizon.to_linear();
        let ground = map.fog.to_linear();
        let cols: Vec<[f32; 4]> = pos
            .iter()
            .map(|p| {
                let h = p[1] / 900.0;
                let c = if h >= 0.0 {
                    let t = h.powf(0.45);
                    hor.mix(&top, t)
                } else {
                    hor.mix(&ground, (-h * 4.0).min(1.0))
                };
                [c.red, c.green, c.blue, 1.0]
            })
            .collect();
        sky.insert_attribute(Mesh::ATTRIBUTE_COLOR, cols);
    }
    commands.spawn((
        Mesh3d(meshes.add(sky)),
        MeshMaterial3d(mats.add(StandardMaterial { base_color: Color::WHITE, unlit: true, fog_enabled: false, cull_mode: None, ..default() })),
        Transform::default(),
        NotShadowCaster,
        InMatch,
    ));
    // sun disc
    let sun_pos = -map.sun_dir * 850.0;
    let sun_col = map.sun_color.to_linear() * 30.0;
    commands.spawn((
        Mesh3d(meshes.add(Sphere::new(22.0).mesh().uv(16, 8))),
        MeshMaterial3d(mats.add(StandardMaterial { base_color: Color::LinearRgba(sun_col), unlit: true, fog_enabled: false, ..default() })),
        Transform::from_translation(sun_pos),
        NotShadowCaster,
        InMatch,
    ));

    // sun
    let (cascades, dist) = match settings.shadows {
        0 => (1, 60.0),
        1 => (2, 70.0),
        _ => (4, 110.0),
    };
    commands.spawn((
        DirectionalLight { color: map.sun_color, illuminance: map.sun_lux, shadow_maps_enabled: settings.shadows > 0, ..default() },
        Transform::from_translation(Vec3::ZERO).looking_to(map.sun_dir, Vec3::Y),
        CascadeShadowConfigBuilder { num_cascades: cascades, maximum_distance: dist, first_cascade_far_bound: 12.0, ..default() }.build(),
        bevy::camera::visibility::RenderLayers::from_layers(&[0, 1]),
        InMatch,
    ));
    commands.insert_resource(GlobalAmbientLight { color: map.ambient, brightness: map.ambient_brightness, affects_lightmapped_meshes: true });

    for (i, l) in map.lamps.iter().enumerate() {
        spawn_lamp(commands, l, settings.shadows >= 2 && i < 4 && map.id == crate::maps::MapId::Fabrica);
    }
}

fn spawn_lamp(commands: &mut Commands, l: &LampDef, shadows: bool) {
    if l.intensity <= 0.0 {
        return;
    }
    commands.spawn((
        PointLight { color: l.color, intensity: l.intensity, range: l.range, shadow_maps_enabled: shadows, ..default() },
        Transform::from_translation(l.pos),
        InMatch,
    ));
}

#[allow(clippy::too_many_arguments)]
fn spawn_deco(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    mats: &mut Assets<StandardMaterial>,
    images: &mut Assets<Image>,
    tex: &mut TextureCache,
    cache: &mut MaterialCache,
    size: u32,
    d: &Deco,
) {
    let mesh = match d.shape {
        Shape::Cylinder { r, h } => meshes.add(Cylinder::new(r, h).mesh().resolution(20)),
        Shape::Cone { r, h } => meshes.add(Cone { radius: r, height: h }.mesh().resolution(10)),
        Shape::Cuboid { size } => meshes.add(Cuboid::from_size(size)),
        Shape::Sphere { r } => meshes.add(Sphere::new(r).mesh().uv(16, 10)),
    };
    let m = if let Mat::Paint(0xfff2c8) | Mat::Paint(0xfffbe8) = d.mat {
        // emissive lamp bulbs and fixtures
        mats.add(StandardMaterial { base_color: Color::WHITE, emissive: LinearRgba::rgb(8.0, 7.0, 5.0), ..default() })
    } else {
        material(cache, tex, images, mats, d.mat, size)
    };
    let is_wheel = matches!(d.shape, Shape::Cylinder { .. }) && d.mat == Mat::Paint(0x1a1a1a);
    let rot = if is_wheel {
        // wheels lie on their side, axle across the car
        Quat::from_rotation_y(d.rot_y) * Quat::from_rotation_x(std::f32::consts::FRAC_PI_2)
    } else {
        Quat::from_rotation_y(d.rot_y)
    };
    commands.spawn((Mesh3d(mesh), MeshMaterial3d(m), Transform::from_translation(d.pos).with_rotation(rot), InMatch));
}
