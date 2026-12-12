//! Thrown utility: smoke grenades (vision-blocking clouds), molotovs (area fire that
//! smoke can extinguish) and frag grenades (radial damage with line-of-sight).

use crate::audio::{Sfx, Sounds};
use crate::collision::CollisionWorld;
use crate::effects::{self, FxAssets, Shake};
use crate::game::{Actors, Combatant, Damage, Fires, InMatch, Noises, Smokes};
use crate::nav::NavGrid;
use crate::player::MainCamera;
use crate::settings::Settings;
use crate::weapons::WeaponId;
use bevy::audio::{PlaybackMode, Volume};
use bevy::light::NotShadowCaster;
use bevy::prelude::*;
use rand::Rng;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GrenadeKind {
    Smoke,
    Molotov,
    Frag,
}

impl GrenadeKind {
    pub fn from_weapon(w: WeaponId) -> Option<Self> {
        match w {
            WeaponId::Smoke => Some(Self::Smoke),
            WeaponId::Molotov => Some(Self::Molotov),
            WeaponId::Frag => Some(Self::Frag),
            _ => None,
        }
    }
    pub fn weapon(self) -> WeaponId {
        match self {
            Self::Smoke => WeaponId::Smoke,
            Self::Molotov => WeaponId::Molotov,
            Self::Frag => WeaponId::Frag,
        }
    }
}

#[derive(Component)]
pub struct Grenade {
    pub kind: GrenadeKind,
    pub vel: Vec3,
    pub age: f32,
    pub owner: Option<Entity>,
    pub resting: f32,
}

#[derive(Component)]
pub struct SmokeCloud {
    pub age: f32,
    pub life: f32,
    pub radius: f32,
}

#[derive(Component)]
pub struct SmokePuff {
    pub cloud: Entity,
    pub offset: Vec3,
    pub phase: f32,
    pub mat: Handle<StandardMaterial>,
    pub size: f32,
}

#[derive(Component)]
pub struct FireArea {
    pub age: f32,
    pub life: f32,
    pub radius: f32,
    pub owner: Option<Entity>,
    pub tick: f32,
    pub emit: f32,
    pub light: Entity,
    pub sound: Entity,
}

#[derive(Resource)]
pub struct GrenadeAssets {
    pub sphere: Handle<Mesh>,
    pub bottle: Handle<Mesh>,
    pub green: Handle<StandardMaterial>,
    pub gray: Handle<StandardMaterial>,
    pub glass: Handle<StandardMaterial>,
    pub scorch: Handle<StandardMaterial>,
}

pub fn init_grenade_assets(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>, fx: Res<FxAssets>) {
    commands.insert_resource(GrenadeAssets {
        sphere: meshes.add(Capsule3d::new(0.045, 0.06)),
        bottle: meshes.add(Cylinder::new(0.04, 0.2)),
        green: mats.add(StandardMaterial { base_color: Color::srgb(0.22, 0.3, 0.16), perceptual_roughness: 0.6, ..default() }),
        gray: mats.add(StandardMaterial { base_color: Color::srgb(0.5, 0.52, 0.55), perceptual_roughness: 0.4, metallic: 0.6, ..default() }),
        glass: mats.add(StandardMaterial { base_color: Color::srgb(0.3, 0.5, 0.25), perceptual_roughness: 0.1, ..default() }),
        scorch: mats.add(StandardMaterial {
            base_color: Color::srgba(0.02, 0.02, 0.02, 0.85),
            base_color_texture: Some(fx.puff.clone()),
            alpha_mode: AlphaMode::Blend,
            perceptual_roughness: 1.0,
            ..default()
        }),
    });
}

pub fn throw(commands: &mut Commands, ga: &GrenadeAssets, kind: GrenadeKind, from: Vec3, vel: Vec3, owner: Option<Entity>) {
    let (mesh, mat) = match kind {
        GrenadeKind::Smoke => (ga.sphere.clone(), ga.gray.clone()),
        GrenadeKind::Frag => (ga.sphere.clone(), ga.green.clone()),
        GrenadeKind::Molotov => (ga.bottle.clone(), ga.glass.clone()),
    };
    commands.spawn((Mesh3d(mesh), MeshMaterial3d(mat), Transform::from_translation(from), Grenade { kind, vel, age: 0.0, owner, resting: 0.0 }, InMatch));
}

/// Launch velocity that lands near `target` from `from` with a lobbed arc (for bots).
pub fn lob_velocity(from: Vec3, target: Vec3) -> Vec3 {
    let d = target - from;
    let flat = Vec3::new(d.x, 0.0, d.z);
    let dist = flat.length().max(1.0);
    let t = (dist / 13.0).clamp(0.6, 2.0);
    let g = 17.0;
    let vy = (d.y + 0.5 * g * t * t) / t;
    flat / dist * (dist / t) + Vec3::Y * vy
}

#[allow(clippy::too_many_arguments)]
pub fn update_grenades(
    mut commands: Commands,
    time: Res<Time>,
    world: Res<CollisionWorld>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
    fx: Res<FxAssets>,
    ga: Res<GrenadeAssets>,
    actors: Res<Actors>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut q: Query<(Entity, &mut Transform, &mut Grenade)>,
    mut dmg: MessageWriter<Damage>,
    mut noises: ResMut<Noises>,
    mut shake: ResMut<Shake>,
    mut decals: ResMut<effects::DecalQueue>,
    cam: Query<&GlobalTransform, With<MainCamera>>,
) {
    let dt = time.delta_secs();
    let listener = cam.single().map(|c| c.translation()).unwrap_or_default();
    let vol = settings.volume;
    for (e, mut t, mut g) in &mut q {
        g.age += dt;
        g.vel.y -= 17.0 * dt;
        let step = g.vel * dt;
        let len = step.length();
        let mut landed_hard = false;
        if len > 1e-5 {
            let dir = step / len;
            if let Some((hit_t, n)) = world.raycast(t.translation, dir, len + 0.06) {
                t.translation += dir * (hit_t - 0.06).max(0.0);
                let speed = g.vel.length();
                let vn = g.vel.dot(n);
                g.vel = (g.vel - 2.0 * vn * n) * 0.42;
                if n.y > 0.7 {
                    g.vel.x *= 0.7;
                    g.vel.z *= 0.7;
                    landed_hard = true;
                }
                if speed > 2.0 {
                    sounds.play_at(&mut commands, Sfx::Bounce, t.translation, vol * 0.5, listener);
                }
            } else {
                t.translation += step;
            }
        }
        t.rotate_local_x(dt * 9.0);
        if g.vel.length() < 0.8 {
            g.resting += dt;
        }
        let detonate = match g.kind {
            GrenadeKind::Frag => g.age > 1.7,
            GrenadeKind::Smoke => (g.resting > 0.4 && g.age > 0.8) || g.age > 4.0,
            GrenadeKind::Molotov => landed_hard || g.age > 2.4,
        };
        if !detonate {
            continue;
        }
        let pos = t.translation;
        commands.entity(e).despawn();
        noises.0.push((pos, g.owner.unwrap_or(e), 0.0));
        match g.kind {
            GrenadeKind::Frag => {
                effects::explosion(&mut commands, &fx, &mut mats, pos);
                effects::decal(&mut commands, fx.quad.clone(), ga.scorch.clone(), Vec3::new(pos.x, world.ground_height(pos + Vec3::Y * 0.3, 0.1), pos.z), Vec3::Y, 3.0, &mut decals);
                sounds.play_at(&mut commands, Sfx::Explosion, pos, vol * 1.2, listener);
                let d = listener.distance(pos);
                shake.0 = (shake.0 + (1.0 - d / 25.0).max(0.0) * 0.8).min(1.0);
                for a in &actors.0 {
                    if !a.alive {
                        continue;
                    }
                    let c = a.chest();
                    let dist = c.distance(pos);
                    if dist > 7.5 {
                        continue;
                    }
                    if !world.line_clear(pos + Vec3::Y * 0.3, c) && !world.line_clear(pos + Vec3::Y * 0.3, a.head()) {
                        continue;
                    }
                    let k = (1.0 - dist / 7.5).max(0.0).powf(1.3);
                    dmg.write(Damage {
                        target: a.entity,
                        attacker: g.owner,
                        amount: 105.0 * k,
                        headshot: false,
                        weapon: WeaponId::Frag,
                        pen: 0.5,
                        point: c,
                        dir: (c - pos).normalize_or(Vec3::Y),
                    });
                }
            }
            GrenadeKind::Smoke => {
                spawn_smoke(&mut commands, &fx, &mut mats, pos);
                sounds.play_at(&mut commands, Sfx::Smoke, pos, vol * 0.9, listener);
            }
            GrenadeKind::Molotov => {
                let ground = world.ground_height(pos + Vec3::Y * 0.4, 0.1);
                let center = Vec3::new(pos.x, ground, pos.z);
                sounds.play_at(&mut commands, Sfx::Glass, center, vol, listener);
                spawn_fire(&mut commands, &sounds, &mut meshes, &mut mats, &fx, &ga, center, g.owner, vol, &mut decals);
            }
        }
    }
}

fn spawn_smoke(commands: &mut Commands, fx: &FxAssets, mats: &mut Assets<StandardMaterial>, pos: Vec3) {
    let cloud = commands.spawn((Transform::from_translation(pos), SmokeCloud { age: 0.0, life: 18.0, radius: 0.5 }, InMatch)).id();
    let mut rng = rand::rng();
    for i in 0..70 {
        // distribute in a squashed sphere, denser near the ground
        let u: f32 = rng.random_range(0.0..std::f32::consts::TAU);
        let r: f32 = rng.random::<f32>().powf(0.6);
        let y: f32 = rng.random::<f32>().powf(1.5);
        let offset = Vec3::new(u.cos() * r, y * 0.75, u.sin() * r);
        let shade = rng.random_range(0.72..0.9);
        let m = mats.add(StandardMaterial {
            base_color: Color::srgba(shade, shade, shade * 1.02, 0.0),
            base_color_texture: Some(fx.puff.clone()),
            alpha_mode: AlphaMode::Blend,
            unlit: false,
            perceptual_roughness: 1.0,
            double_sided: true,
            cull_mode: None,
            ..default()
        });
        commands.spawn((
            Mesh3d(fx.quad.clone()),
            MeshMaterial3d(m.clone()),
            Transform::from_translation(pos),
            NotShadowCaster,
            SmokePuff { cloud, offset, phase: i as f32 * 0.37, mat: m, size: rng.random_range(2.2..3.6) },
            InMatch,
        ));
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_fire(
    commands: &mut Commands,
    sounds: &Sounds,
    _meshes: &mut Assets<Mesh>,
    _mats: &mut Assets<StandardMaterial>,
    fx: &FxAssets,
    ga: &GrenadeAssets,
    center: Vec3,
    owner: Option<Entity>,
    vol: f32,
    decals: &mut effects::DecalQueue,
) {
    let light = commands
        .spawn((
            PointLight { color: Color::srgb(1.0, 0.55, 0.2), intensity: 800000.0, range: 14.0, shadow_maps_enabled: false, ..default() },
            Transform::from_translation(center + Vec3::Y * 1.0),
            InMatch,
        ))
        .id();
    let sound = match sounds.handle(Sfx::Fire) {
        Some(h) => commands
            .spawn((
                AudioPlayer::new(h),
                PlaybackSettings { mode: PlaybackMode::Loop, volume: Volume::Linear(vol * 0.8), spatial: true, ..default() },
                Transform::from_translation(center),
                InMatch,
            ))
            .id(),
        None => commands.spawn(InMatch).id(),
    };
    effects::decal(commands, fx.quad.clone(), ga.scorch.clone(), center, Vec3::Y, 6.5, decals);
    commands.spawn((Transform::from_translation(center), FireArea { age: 0.0, life: 7.0, radius: 3.2, owner, tick: 0.0, emit: 0.0, light, sound }, InMatch));
}

#[allow(clippy::too_many_arguments)]
pub fn update_smoke(
    mut commands: Commands,
    time: Res<Time>,
    mut clouds: Query<(Entity, &Transform, &mut SmokeCloud)>,
    mut puffs: Query<(Entity, &mut Transform, &SmokePuff), Without<SmokeCloud>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut smokes: ResMut<Smokes>,
    cam: Query<&GlobalTransform, With<MainCamera>>,
) {
    let dt = time.delta_secs();
    let now = time.elapsed_secs();
    let cam_pos = cam.single().map(|c| c.translation()).unwrap_or_default();
    smokes.0.clear();
    for (e, t, mut c) in &mut clouds {
        c.age += dt;
        // expands over ~2 s to 4.6 m
        let grow = (c.age / 2.0).min(1.0);
        c.radius = 0.5 + 4.1 * (1.0 - (1.0 - grow).powi(3));
        if c.age > c.life {
            commands.entity(e).despawn();
            continue;
        }
        if c.age < c.life - 2.5 {
            smokes.0.push((t.translation + Vec3::Y * 1.2, c.radius));
        }
    }
    for (e, mut t, p) in &mut puffs {
        let Ok((_, ct, c)) = clouds.get(p.cloud) else {
            commands.entity(e).despawn();
            continue;
        };
        let drift = Vec3::new((now * 0.3 + p.phase).sin(), (now * 0.2 + p.phase).cos() * 0.3, (now * 0.25 + p.phase * 1.7).cos()) * 0.25;
        t.translation = ct.translation + p.offset * c.radius + drift + Vec3::Y * 0.4;
        let to_cam = cam_pos - t.translation;
        if to_cam.length_squared() > 1e-3 {
            t.rotation = Transform::default().looking_to(-to_cam, Vec3::Y).rotation * Quat::from_rotation_z(p.phase + now * 0.05);
        }
        let s = p.size * (0.4 + 0.6 * (c.age / 2.0).min(1.0));
        t.scale = Vec3::splat(s);
        let fade_in = (c.age / 0.6).min(1.0);
        let fade_out = ((c.life - c.age) / 3.0).clamp(0.0, 1.0);
        if let Some(mut m) = mats.get_mut(&p.mat) {
            m.base_color.set_alpha(0.55 * fade_in * fade_out);
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn update_fire(
    mut commands: Commands,
    time: Res<Time>,
    fx: Res<FxAssets>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut q: Query<(Entity, &Transform, &mut FireArea)>,
    mut lights: Query<&mut PointLight>,
    smokes: Res<Smokes>,
    mut fires: ResMut<Fires>,
    combatants: Query<(Entity, &Transform, &Combatant)>,
    mut dmg: MessageWriter<Damage>,
    mut nav: ResMut<NavGrid>,
) {
    let dt = time.delta_secs();
    let mut rng = rand::rng();
    fires.0.clear();
    let mut near = Vec::new();
    // reset danger costs each frame, then mark active fires
    for d in nav.danger.iter_mut() {
        *d = 0.0;
    }
    for (e, t, mut f) in &mut q {
        f.age += dt;
        let center = t.translation;
        // smoke puts the fire out (CS-style)
        let smothered = smokes.0.iter().any(|(c, r)| Vec2::new(c.x - center.x, c.z - center.z).length() < r + f.radius * 0.4);
        if smothered && f.age < f.life - 0.6 {
            f.life = f.age + 0.6;
        }
        let fade = ((f.life - f.age) / 0.6).clamp(0.0, 1.0);
        if f.age > f.life {
            commands.entity(f.light).try_despawn();
            commands.entity(f.sound).try_despawn();
            commands.entity(e).despawn();
            continue;
        }
        let r = f.radius * (f.age / 0.35).min(1.0);
        fires.0.push((center, r));
        nav.nodes_near(center, r + 0.6, &mut near);
        for &k in &near {
            nav.danger[k as usize] += 30.0;
        }
        if let Ok(mut l) = lights.get_mut(f.light) {
            l.intensity = (600000.0 + rng.random_range(0.0..500000.0)) * fade;
        }
        f.emit += dt * 70.0 * fade;
        while f.emit >= 1.0 {
            f.emit -= 1.0;
            let a = rng.random_range(0.0..std::f32::consts::TAU);
            let d = rng.random::<f32>().sqrt() * r;
            effects::flame(&mut commands, &fx, &mut mats, center + Vec3::new(a.cos() * d, 0.1, a.sin() * d));
        }
        f.tick -= dt;
        if f.tick <= 0.0 {
            f.tick = 0.25;
            for (ce, ct, c) in &combatants {
                if !c.alive {
                    continue;
                }
                let p = ct.translation;
                if Vec2::new(p.x - center.x, p.z - center.z).length() < r && (p.y - center.y).abs() < 1.0 {
                    dmg.write(Damage { target: ce, attacker: f.owner, amount: 8.0, headshot: false, weapon: WeaponId::Molotov, pen: 1.0, point: p, dir: Vec3::Y });
                }
            }
        }
    }
}
