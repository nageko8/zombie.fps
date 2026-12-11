//! Short-lived visual effects: tracers, impact dust and sparks, blood, bullet holes,
//! explosion fireballs, muzzle lights and a generic billboard particle system.

use crate::game::InMatch;
use crate::textures::puff_image;
use bevy::light::NotShadowCaster;
use bevy::prelude::*;
use rand::Rng;

#[derive(Resource)]
pub struct FxAssets {
    pub quad: Handle<Mesh>,
    pub cube: Handle<Mesh>,
    pub puff: Handle<Image>,
    pub tracer: Handle<StandardMaterial>,
    pub spark: Handle<StandardMaterial>,
    pub hole: Handle<StandardMaterial>,
    pub blood_decal: Handle<StandardMaterial>,
    pub ember: Handle<StandardMaterial>,
}

pub fn init_fx(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>, mut images: ResMut<Assets<Image>>) {
    let puff = images.add(puff_image(128, 7));
    // bullet-hole texture: dark centre, soft edge
    let n = 32u32;
    let mut d = Vec::new();
    for y in 0..n {
        for x in 0..n {
            let u = (x as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let r = (u * u + v * v).sqrt();
            let a = if r < 0.35 { 1.0 } else { (1.0 - (r - 0.35) / 0.65).max(0.0).powf(2.0) * 0.7 };
            let l = if r < 0.35 { 10 } else { 40 };
            d.extend_from_slice(&[l, l, l, (a * 255.0) as u8]);
        }
    }
    let hole_img = images.add(crate::textures::make_plain_image(d, n, n));
    commands.insert_resource(FxAssets {
        quad: meshes.add(Rectangle::new(1.0, 1.0)),
        cube: meshes.add(Cuboid::new(1.0, 1.0, 1.0)),
        puff: puff.clone(),
        tracer: mats.add(StandardMaterial {
            base_color: Color::srgba(1.0, 0.85, 0.5, 0.8),
            emissive: LinearRgba::rgb(14.0, 9.0, 3.0),
            unlit: true,
            alpha_mode: AlphaMode::Add,
            ..default()
        }),
        spark: mats.add(StandardMaterial { base_color: Color::srgb(1.0, 0.8, 0.4), emissive: LinearRgba::rgb(20.0, 10.0, 2.0), unlit: true, ..default() }),
        hole: mats.add(StandardMaterial { base_color_texture: Some(hole_img.clone()), alpha_mode: AlphaMode::Blend, perceptual_roughness: 1.0, ..default() }),
        blood_decal: mats.add(StandardMaterial {
            base_color: Color::srgba(0.4, 0.02, 0.02, 0.9),
            base_color_texture: Some(puff),
            alpha_mode: AlphaMode::Blend,
            perceptual_roughness: 0.3,
            ..default()
        }),
        ember: mats.add(StandardMaterial { base_color: Color::srgb(1.0, 0.5, 0.1), emissive: LinearRgba::rgb(12.0, 4.0, 0.5), unlit: true, ..default() }),
    });
}

#[derive(Component)]
pub struct Particle {
    pub vel: Vec3,
    pub life: f32,
    pub max: f32,
    pub gravity: f32,
    pub drag: f32,
    pub size0: f32,
    pub size1: f32,
    pub alpha0: f32,
    /// Own material whose alpha fades out (None = shrink only).
    pub fade: Option<Handle<StandardMaterial>>,
    pub billboard: bool,
    pub spin: f32,
}

#[derive(Component)]
pub struct Tracer {
    pub life: f32,
}

#[derive(Component)]
pub struct Decal;

#[derive(Component)]
pub struct FlashLight {
    pub life: f32,
    pub max: f32,
    pub intensity: f32,
}

#[derive(Resource, Default)]
pub struct DecalQueue(pub std::collections::VecDeque<Entity>);

/// Screen shake for the local player.
#[derive(Resource, Default)]
pub struct Shake(pub f32);

pub fn tracer(commands: &mut Commands, fx: &FxAssets, from: Vec3, to: Vec3) {
    let d = to - from;
    let len = d.length();
    if len < 0.5 {
        return;
    }
    let mid = from + d * 0.5;
    commands.spawn((
        Mesh3d(fx.cube.clone()),
        MeshMaterial3d(fx.tracer.clone()),
        Transform::from_translation(mid).looking_to(d / len, Vec3::Y).with_scale(Vec3::new(0.012, 0.012, len)),
        NotShadowCaster,
        Tracer { life: 0.05 },
        InMatch,
    ));
}

#[allow(clippy::too_many_arguments)]
fn particle(
    commands: &mut Commands,
    fx: &FxAssets,
    mats: &mut Assets<StandardMaterial>,
    pos: Vec3,
    vel: Vec3,
    life: f32,
    size0: f32,
    size1: f32,
    color: Color,
    emissive: LinearRgba,
    additive: bool,
    gravity: f32,
    drag: f32,
) {
    let mut c = color;
    let alpha0 = c.alpha();
    c.set_alpha(alpha0);
    let m = mats.add(StandardMaterial {
        base_color: c,
        base_color_texture: Some(fx.puff.clone()),
        emissive,
        unlit: true,
        alpha_mode: if additive { AlphaMode::Add } else { AlphaMode::Blend },
        double_sided: true,
        cull_mode: None,
        ..default()
    });
    commands.spawn((
        Mesh3d(fx.quad.clone()),
        MeshMaterial3d(m.clone()),
        Transform::from_translation(pos).with_scale(Vec3::splat(size0)),
        NotShadowCaster,
        Particle { vel, life, max: life, gravity, drag, size0, size1, alpha0, fade: Some(m), billboard: true, spin: rand::rng().random_range(-1.0..1.0) },
        InMatch,
    ));
}

pub fn impact(commands: &mut Commands, fx: &FxAssets, mats: &mut Assets<StandardMaterial>, pos: Vec3, normal: Vec3, decals: &mut DecalQueue) {
    let mut rng = rand::rng();
    for _ in 0..3 {
        let v = (normal * 1.2 + Vec3::new(rng.random_range(-0.6..0.6), rng.random_range(0.0..0.8), rng.random_range(-0.6..0.6))) * 1.2;
        particle(commands, fx, mats, pos + normal * 0.05, v, 0.6, 0.12, 0.5, Color::srgba(0.75, 0.68, 0.55, 0.55), LinearRgba::BLACK, false, -0.5, 2.5);
    }
    for _ in 0..4 {
        let v = (normal + Vec3::new(rng.random_range(-1.0..1.0), rng.random_range(-0.2..1.0), rng.random_range(-1.0..1.0))) * 4.0;
        commands.spawn((
            Mesh3d(fx.cube.clone()),
            MeshMaterial3d(fx.spark.clone()),
            Transform::from_translation(pos).with_scale(Vec3::splat(0.018)),
            NotShadowCaster,
            Particle { vel: v, life: 0.25, max: 0.25, gravity: 9.0, drag: 0.5, size0: 0.018, size1: 0.0, alpha0: 1.0, fade: None, billboard: false, spin: 0.0 },
            InMatch,
        ));
    }
    decal(commands, fx.quad.clone(), fx.hole.clone(), pos, normal, 0.09, decals);
}

pub fn decal(commands: &mut Commands, quad: Handle<Mesh>, mat: Handle<StandardMaterial>, pos: Vec3, normal: Vec3, size: f32, decals: &mut DecalQueue) {
    let up = if normal.y.abs() > 0.9 { Vec3::Z } else { Vec3::Y };
    let spin = Quat::from_rotation_z(rand::rng().random_range(0.0..6.28));
    let t = Transform::from_translation(pos + normal * 0.012).looking_to(-normal, up);
    let e = commands
        .spawn((Mesh3d(quad), MeshMaterial3d(mat), Transform { rotation: t.rotation * spin, ..t }.with_scale(Vec3::splat(size)), NotShadowCaster, Decal, InMatch))
        .id();
    decals.0.push_back(e);
    while decals.0.len() > 150 {
        if let Some(old) = decals.0.pop_front() {
            commands.entity(old).try_despawn();
        }
    }
}

pub fn blood(commands: &mut Commands, fx: &FxAssets, mats: &mut Assets<StandardMaterial>, pos: Vec3, dir: Vec3, heavy: bool) {
    let mut rng = rand::rng();
    let n = if heavy { 7 } else { 4 };
    for _ in 0..n {
        let v = dir * rng.random_range(1.0..3.0) + Vec3::new(rng.random_range(-1.0..1.0), rng.random_range(0.0..1.5), rng.random_range(-1.0..1.0));
        particle(commands, fx, mats, pos, v, 0.5, 0.1, 0.35, Color::srgba(0.45, 0.02, 0.02, 0.85), LinearRgba::BLACK, false, 6.0, 1.5);
    }
}

pub fn muzzle_light(commands: &mut Commands, pos: Vec3) {
    commands.spawn((
        PointLight { color: Color::srgb(1.0, 0.75, 0.4), intensity: 60000.0, range: 9.0, shadow_maps_enabled: false, ..default() },
        Transform::from_translation(pos),
        FlashLight { life: 0.05, max: 0.05, intensity: 60000.0 },
        InMatch,
    ));
}

pub fn explosion(commands: &mut Commands, fx: &FxAssets, mats: &mut Assets<StandardMaterial>, pos: Vec3) {
    let mut rng = rand::rng();
    for _ in 0..14 {
        let v = Vec3::new(rng.random_range(-1.0..1.0), rng.random_range(0.2..1.4), rng.random_range(-1.0..1.0)) * 5.0;
        particle(commands, fx, mats, pos + Vec3::Y * 0.3, v, 0.45, 0.8, 2.6, Color::srgba(1.0, 0.6, 0.2, 1.0), LinearRgba::rgb(12.0, 5.0, 1.0), true, -1.0, 4.0);
    }
    for _ in 0..16 {
        let v = Vec3::new(rng.random_range(-1.0..1.0), rng.random_range(0.3..1.2), rng.random_range(-1.0..1.0)) * 3.0;
        particle(commands, fx, mats, pos + Vec3::Y * 0.5, v, 2.4, 1.0, 4.0, Color::srgba(0.18, 0.16, 0.15, 0.7), LinearRgba::BLACK, false, -0.6, 1.4);
    }
    for _ in 0..18 {
        let v = Vec3::new(rng.random_range(-1.0..1.0), rng.random_range(0.4..1.5), rng.random_range(-1.0..1.0)) * 11.0;
        commands.spawn((
            Mesh3d(fx.cube.clone()),
            MeshMaterial3d(fx.ember.clone()),
            Transform::from_translation(pos + Vec3::Y * 0.2).with_scale(Vec3::splat(0.04)),
            NotShadowCaster,
            Particle { vel: v, life: 0.9, max: 0.9, gravity: 12.0, drag: 0.4, size0: 0.04, size1: 0.01, alpha0: 1.0, fade: None, billboard: false, spin: 0.0 },
            InMatch,
        ));
    }
    commands.spawn((
        PointLight { color: Color::srgb(1.0, 0.6, 0.25), intensity: 4.0e6, range: 25.0, shadow_maps_enabled: false, ..default() },
        Transform::from_translation(pos + Vec3::Y),
        FlashLight { life: 0.35, max: 0.35, intensity: 4.0e6 },
        InMatch,
    ));
}

/// Flame / smoke puff emitted by fires.
pub fn flame(commands: &mut Commands, fx: &FxAssets, mats: &mut Assets<StandardMaterial>, pos: Vec3) {
    let mut rng = rand::rng();
    let v = Vec3::new(rng.random_range(-0.3..0.3), rng.random_range(1.2..2.6), rng.random_range(-0.3..0.3));
    particle(commands, fx, mats, pos, v, rng.random_range(0.35..0.7), 0.5, 0.15, Color::srgba(1.0, 0.55, 0.15, 1.0), LinearRgba::rgb(8.0, 3.0, 0.4), true, -0.5, 1.0);
    if rng.random::<f32>() < 0.25 {
        let v = Vec3::new(rng.random_range(-0.3..0.3), rng.random_range(1.5..2.5), rng.random_range(-0.3..0.3));
        particle(commands, fx, mats, pos + Vec3::Y * 0.8, v, 1.6, 0.4, 1.6, Color::srgba(0.12, 0.1, 0.09, 0.45), LinearRgba::BLACK, false, -0.3, 0.6);
    }
}

pub fn snowflake(commands: &mut Commands, fx: &FxAssets, pos: Vec3) {
    let mut rng = rand::rng();
    commands.spawn((
        Mesh3d(fx.quad.clone()),
        MeshMaterial3d(fx.spark.clone()),
        Transform::from_translation(pos).with_scale(Vec3::splat(0.03)),
        NotShadowCaster,
        Particle {
            vel: Vec3::new(rng.random_range(-0.4..0.4), -1.2, rng.random_range(-0.4..0.4)),
            life: 6.0,
            max: 6.0,
            gravity: 0.0,
            drag: 0.0,
            size0: 0.03,
            size1: 0.03,
            alpha0: 1.0,
            fade: None,
            billboard: true,
            spin: 0.0,
        },
        InMatch,
    ));
}

pub fn update_particles(
    mut commands: Commands,
    time: Res<Time>,
    cam: Query<&GlobalTransform, With<crate::player::MainCamera>>,
    mut q: Query<(Entity, &mut Transform, &mut Particle)>,
    mut mats: ResMut<Assets<StandardMaterial>>,
) {
    let dt = time.delta_secs();
    let cam_pos = cam.single().map(|c| c.translation()).unwrap_or(Vec3::ZERO);
    for (e, mut t, mut p) in &mut q {
        p.life -= dt;
        if p.life <= 0.0 {
            commands.entity(e).try_despawn();
            continue;
        }
        p.vel.y -= p.gravity * dt;
        let drag = (1.0 - p.drag * dt).max(0.0);
        p.vel *= drag;
        t.translation += p.vel * dt;
        let k = 1.0 - p.life / p.max;
        let s = p.size0 + (p.size1 - p.size0) * k;
        t.scale = Vec3::splat(s.max(0.0001));
        if p.billboard {
            let to_cam = cam_pos - t.translation;
            if to_cam.length_squared() > 1e-4 {
                let look = Transform::from_translation(t.translation).looking_to(-to_cam, Vec3::Y);
                t.rotation = look.rotation * Quat::from_rotation_z(p.spin * k * 2.0);
            }
        }
        if let Some(h) = &p.fade {
            if let Some(mut m) = mats.get_mut(h) {
                let a = p.alpha0 * (1.0 - k).powf(1.2);
                m.base_color.set_alpha(a);
            }
        }
    }
}

pub fn update_tracers(mut commands: Commands, time: Res<Time>, mut q: Query<(Entity, &mut Tracer, &mut Transform)>) {
    let dt = time.delta_secs();
    for (e, mut tr, mut t) in &mut q {
        tr.life -= dt;
        t.scale.x *= 0.8;
        t.scale.y *= 0.8;
        if tr.life <= 0.0 {
            commands.entity(e).try_despawn();
        }
    }
}

pub fn update_flash_lights(mut commands: Commands, time: Res<Time>, mut q: Query<(Entity, &mut FlashLight, &mut PointLight)>) {
    let dt = time.delta_secs();
    for (e, mut f, mut l) in &mut q {
        f.life -= dt;
        if f.life <= 0.0 {
            commands.entity(e).try_despawn();
        } else {
            l.intensity = f.intensity * (f.life / f.max);
        }
    }
}

/// Falling snow around the camera on snowy maps.
pub fn snow_system(
    mut commands: Commands,
    time: Res<Time>,
    map: Option<Res<crate::game::CurrentMap>>,
    fx: Res<FxAssets>,
    cam: Query<&GlobalTransform, With<crate::player::MainCamera>>,
    mut acc: Local<f32>,
) {
    let Some(map) = map else { return };
    if !map.0.snow {
        return;
    }
    let Ok(c) = cam.single() else { return };
    *acc += time.delta_secs() * 120.0;
    let mut rng = rand::rng();
    while *acc >= 1.0 {
        *acc -= 1.0;
        let p = c.translation() + Vec3::new(rng.random_range(-18.0..18.0), rng.random_range(4.0..9.0), rng.random_range(-18.0..18.0));
        snowflake(&mut commands, &fx, p);
    }
}
