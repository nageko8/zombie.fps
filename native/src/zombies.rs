//! Zombie survival mode (the original game's core): escalating waves of walkers,
//! runners and brutes that chase the player along a shared flow field.

use crate::audio::{Sfx, Sounds};
use crate::collision::CollisionWorld;
use crate::game::*;
use crate::humanoid::{build_body, Anim, BodyAssets, Look};
use crate::nav::NavGrid;
use crate::player::{MainCamera, Player};
use crate::settings::Settings;
use crate::weapons::WeaponId;
use bevy::prelude::*;
use rand::Rng;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ZKind {
    Walker,
    Runner,
    Brute,
}

#[derive(Component)]
pub struct Zombie {
    pub kind: ZKind,
    pub speed: f32,
    pub damage: f32,
    pub reach: f32,
    pub attack_cd: f32,
    pub windup: f32,
    pub groan: f32,
    pub corpse_t: f32,
    pub stagger: f32,
}

#[derive(Resource, Default)]
pub struct Waves {
    pub to_spawn: u32,
    pub spawn_timer: f32,
    pub intermission: f32,
    pub alive: u32,
    pub flow: Vec<f32>,
    pub flow_timer: f32,
}

/// Score thresholds that unlock weapons, in order.
pub const UNLOCKS: [(i32, WeaponId); 9] = [
    (400, WeaponId::Mp45),
    (1000, WeaponId::D50),
    (1700, WeaponId::Nova12),
    (2600, WeaponId::Ak7),
    (3600, WeaponId::M4),
    (4800, WeaponId::Gorrion),
    (6200, WeaponId::Toro),
    (7800, WeaponId::Martillo),
    (9800, WeaponId::Halcon),
];

pub struct WaveParams {
    pub count: u32,
    pub health: f32,
    pub speed: f32,
    pub damage: f32,
    pub interval: f32,
    pub max_alive: u32,
    pub runner: f32,
    pub brute: f32,
}

fn soft_cap(base: f32, cap: f32, wave: u32, rate: f32) -> f32 {
    cap - (cap - base) * (-rate * (wave as f32 - 1.0)).exp()
}

pub fn wave_params(w: u32) -> WaveParams {
    WaveParams {
        count: soft_cap(14.0, 110.0, w, 0.075).round() as u32,
        health: soft_cap(70.0, 190.0, w, 0.05),
        speed: soft_cap(2.2, 3.6, w, 0.08),
        damage: soft_cap(10.0, 24.0, w, 0.07),
        interval: soft_cap(0.9, 0.28, w, 0.13),
        max_alive: soft_cap(14.0, 38.0, w, 0.12).round() as u32,
        runner: if w < 2 { 0.0 } else { (0.12 + (w - 2) as f32 * 0.06).min(0.55) },
        brute: if w < 5 { 0.0 } else { (0.04 + (w - 5) as f32 * 0.015).min(0.14) },
    }
}

fn zombie_look(rng: &mut impl Rng, kind: ZKind) -> Look {
    let skins = [0x8a9a7a, 0x9aa38a, 0x7d8a72, 0xa8a090, 0x6f7d66];
    let shirts = [0x3b3b45, 0x5a4a3a, 0x2f4a5a, 0x6a6a6a, 0x4a2f2f, 0x7a7a60, 0x2f3a2f, 0x8a8a8a];
    let pants = [0x2b2b30, 0x3a3428, 0x26303d];
    let c = |h: u32| Color::srgb_u8((h >> 16) as u8, (h >> 8) as u8, h as u8);
    use rand::seq::IndexedRandom;
    Look {
        skin: c(*skins.choose(rng).unwrap()),
        shirt: c(*shirts.choose(rng).unwrap()),
        pants: c(*pants.choose(rng).unwrap()),
        boots: Color::srgb(0.1, 0.08, 0.07),
        vest: if kind == ZKind::Brute { Some(c(0x3a3a2a)) } else { None },
        helmet: None,
        zombie: true,
        bulk: if kind == ZKind::Brute { 1.35 } else { rng.random_range(0.9..1.1) },
    }
}

#[allow(clippy::too_many_arguments)]
pub fn zombie_spawner(
    mut commands: Commands,
    time: Res<Time>,
    mut waves: ResMut<Waves>,
    mut m: ResMut<Match>,
    map: Res<CurrentMap>,
    actors: Res<Actors>,
    ba: Res<BodyAssets>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    world: Res<CollisionWorld>,
    zq: Query<&Combatant, With<Zombie>>,
) {
    let dt = time.delta_secs();
    waves.alive = zq.iter().filter(|c| c.alive).count() as u32;
    if waves.intermission > 0.0 {
        waves.intermission -= dt;
        if waves.intermission <= 0.0 {
            m.wave += 1;
            let p = wave_params(m.wave);
            waves.to_spawn = p.count;
            let wave = m.wave;
            m.announce(format!("OLEADA {wave}"), 3.0);
        }
        return;
    }
    let p = wave_params(m.wave.max(1));
    if waves.to_spawn == 0 {
        if waves.alive == 0 {
            waves.intermission = 8.0;
            m.score += 100;
            let wave = m.wave;
            m.announce(format!("Oleada {wave} superada  +100"), 3.0);
        }
        return;
    }
    waves.spawn_timer -= dt;
    if waves.spawn_timer > 0.0 || waves.alive >= p.max_alive {
        return;
    }
    waves.spawn_timer = p.interval;
    let mut rng = rand::rng();
    let player = actors.0.iter().find(|a| a.is_player).map(|a| a.feet).unwrap_or_default();
    // spawn at a doorway far from the player and preferably out of sight
    let mut options: Vec<Vec3> = map.0.zombie_spawns.iter().copied().filter(|s| s.distance(player) > 16.0).collect();
    options.sort_by_key(|s| !world.line_clear(*s + Vec3::Y * 1.5, player + Vec3::Y * 1.5) as i32);
    let Some(&base) = options.first().or(map.0.zombie_spawns.first()) else { return };
    let base = if options.len() > 1 && rng.random::<f32>() < 0.5 { options[rng.random_range(0..options.len().min(3))] } else { base };
    let pos = base + Vec3::new(rng.random_range(-1.5..1.5), 0.0, rng.random_range(-1.5..1.5));
    let roll: f32 = rng.random();
    let kind = if roll < p.brute { ZKind::Brute } else if roll < p.brute + p.runner { ZKind::Runner } else { ZKind::Walker };
    let (hm, sm, dm, reach, scale) = match kind {
        ZKind::Walker => (1.0, rng.random_range(0.85..1.1), 1.0, 1.35, 1.0),
        ZKind::Runner => (0.65, 1.65, 0.8, 1.3, 0.97),
        ZKind::Brute => (3.2, 0.8, 2.2, 1.7, 1.18),
    };
    let mut c = Combatant::new("Zombi", Faction::Zombie, false);
    c.health = p.health * hm;
    c.max_health = c.health;
    c.scale = scale;
    let e = commands
        .spawn((
            Transform::from_translation(pos).with_scale(Vec3::splat(scale)),
            Visibility::default(),
            c,
            Mover::new(0.42 * scale, 1.8 * scale),
            Zombie { kind, speed: p.speed * sm, damage: p.damage * dm, reach, attack_cd: 0.0, windup: 0.0, groan: rng.random_range(1.0..6.0), corpse_t: 0.0, stagger: 0.0 },
            Anim { limp: if rng.random::<f32>() < 0.3 { 1.0 } else { 0.0 }, fall_dir: rng.random_range(0.0..6.28), ..default() },
            InMatch,
        ))
        .id();
    let rig = build_body(&mut commands, e, &ba, &mut mats, zombie_look(&mut rng, kind), false);
    commands.entity(e).insert(rig);
    waves.to_spawn -= 1;
}

#[allow(clippy::too_many_arguments)]
pub fn zombie_ai(
    mut commands: Commands,
    time: Res<Time>,
    world: Res<CollisionWorld>,
    nav: Res<NavGrid>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
    mut waves: ResMut<Waves>,
    actors: Res<Actors>,
    mut q: Query<(Entity, &mut Transform, &mut Mover, &mut Zombie, &Combatant, &mut Anim)>,
    cam: Query<&GlobalTransform, With<MainCamera>>,
    mut dmg: MessageWriter<Damage>,
) {
    let dt = time.delta_secs();
    let listener = cam.single().map(|c| c.translation()).unwrap_or_default();
    let Some(player) = actors.0.iter().find(|a| a.is_player).copied() else { return };
    waves.flow_timer -= dt;
    if waves.flow_timer <= 0.0 {
        waves.flow_timer = 0.3;
        if let Some(n) = nav.nearest(player.feet) {
            let mut flow = std::mem::take(&mut waves.flow);
            nav.flow_field(n, &mut flow);
            waves.flow = flow;
        }
    }
    // positions for separation
    let others: Vec<(Entity, Vec3)> = q.iter().filter(|x| x.4.alive).map(|x| (x.0, x.1.translation)).collect();
    let mut rng = rand::rng();
    for (e, mut t, mut m, mut z, c, mut anim) in &mut q {
        if !c.alive {
            z.corpse_t += dt;
            let mut feet = t.translation;
            step_mover(&world, &mut feet, &mut m, Vec3::ZERO, 6.0, false, dt);
            t.translation = feet;
            if z.corpse_t > 6.0 {
                t.translation.y -= dt * 0.4;
            }
            if z.corpse_t > 9.0 {
                commands.entity(e).despawn();
            }
            continue;
        }
        z.attack_cd = (z.attack_cd - dt).max(0.0);
        z.stagger = (z.stagger - dt).max(0.0);
        z.groan -= dt;
        if z.groan <= 0.0 {
            z.groan = rng.random_range(3.0..9.0);
            sounds.play_at(&mut commands, Sfx::Groan, t.translation + Vec3::Y * 1.5, settings.volume * 0.5, listener);
        }
        let to_p = player.feet - t.translation;
        let flat = Vec3::new(to_p.x, 0.0, to_p.z);
        let dist = flat.length();
        // direct chase when close and visible, else follow the flow field
        let mut dir = Vec3::ZERO;
        if player.alive && dist < 7.0 && (to_p.y).abs() < 1.2 && world.line_clear(t.translation + Vec3::Y * 1.0, player.feet + Vec3::Y * 1.0) {
            dir = flat.normalize_or_zero();
        } else if let Some(n) = nav.nearest(t.translation) {
            let node = &nav.nodes[n as usize];
            let mut best = (waves.flow.get(n as usize).copied().unwrap_or(f32::INFINITY), node.pos);
            for &(l, _) in &node.links {
                let d = waves.flow.get(l as usize).copied().unwrap_or(f32::INFINITY);
                if d < best.0 {
                    best = (d, nav.nodes[l as usize].pos);
                }
            }
            let to = best.1 - t.translation;
            dir = Vec3::new(to.x, 0.0, to.z).normalize_or_zero();
            if dir == Vec3::ZERO {
                dir = flat.normalize_or_zero();
            }
        }
        // separation
        let mut push = Vec3::ZERO;
        for (oe, op) in &others {
            if *oe == e {
                continue;
            }
            let d = t.translation - *op;
            let l = Vec2::new(d.x, d.z).length();
            if l < 0.9 && l > 1e-3 {
                push += Vec3::new(d.x, 0.0, d.z) / l * (0.9 - l) * 3.0;
            }
        }
        let mut speed = z.speed * if anim.limp > 0.5 { 0.75 } else { 1.0 };
        if z.stagger > 0.0 {
            speed *= 0.2;
        }
        if dist < z.reach * 0.8 {
            speed = 0.0;
        }
        let wish = dir * speed + push;
        if wish.length_squared() > 0.01 {
            let target_yaw = (-wish.x).atan2(-wish.z);
            let mut d = (target_yaw - m.yaw) % std::f32::consts::TAU;
            if d > std::f32::consts::PI {
                d -= std::f32::consts::TAU;
            }
            if d < -std::f32::consts::PI {
                d += std::f32::consts::TAU;
            }
            m.yaw += d.clamp(-6.0 * dt, 6.0 * dt);
        }
        let mut feet = t.translation;
        let jump = m.on_ground && Vec2::new(m.vel.x, m.vel.z).length() < 0.2 && speed > 0.5 && rng.random::<f32>() < 0.01;
        step_mover(&world, &mut feet, &mut m, wish, 8.0, jump, dt);
        t.translation = feet;
        t.rotation = Quat::from_rotation_y(m.yaw);

        // melee: wind up, then land if still in reach
        if player.alive && dist < z.reach && (to_p.y).abs() < 1.4 && z.attack_cd <= 0.0 && z.windup <= 0.0 {
            z.windup = 0.45;
            anim.attack = 0.5;
            sounds.play_at(&mut commands, Sfx::ZombieAttack, t.translation + Vec3::Y * 1.4, settings.volume * 0.6, listener);
        }
        if z.windup > 0.0 {
            z.windup -= dt;
            if z.windup <= 0.0 {
                z.attack_cd = 1.1;
                if dist < z.reach + 0.3 && player.alive {
                    dmg.write(Damage {
                        target: player.entity,
                        attacker: Some(e),
                        amount: z.damage,
                        headshot: false,
                        weapon: WeaponId::Knife,
                        pen: 1.0,
                        point: player.chest(),
                        dir: flat.normalize_or(Vec3::Z),
                    });
                }
            }
        }
    }
}

/// Unlock guns as the score grows.
pub fn zombie_unlocks(mut m: ResMut<Match>, mut p: Query<&mut Player>, sounds: Res<Sounds>, settings: Res<Settings>, mut commands: Commands) {
    let Ok(mut p) = p.single_mut() else { return };
    for (score, id) in UNLOCKS {
        if m.score >= score && p.inv.index_of(id).is_none() {
            p.inv.give(id);
            m.announce(format!("{} DESBLOQUEADA", crate::weapons::def(id).name.to_uppercase()), 3.0);
            sounds.play(&mut commands, Sfx::Pickup, settings.volume);
        }
    }
}
