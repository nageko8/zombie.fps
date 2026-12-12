//! Deathmatch bots: perception (vision cone, walls, smoke, hearing), human-like aim
//! with reaction time and error, strafing, burst control, navigation, grenade use.

use crate::audio::{Sfx, Sounds};
use crate::collision::CollisionWorld;
use crate::effects::{self, DecalQueue, FxAssets};
use crate::game::*;
use crate::grenades::{self, GrenadeAssets, GrenadeKind};
use crate::humanoid::{build_body, Anim, BodyAssets, Look};
use crate::nav::NavGrid;
use crate::player::MainCamera;
use crate::settings::Settings;
use crate::weapons::{def, WeaponId};
use bevy::prelude::*;
use rand::seq::IndexedRandom;
use rand::Rng;

pub const BOT_NAMES: [&str; 15] = [
    "Lobo", "Chispa", "Cuervo", "Tormenta", "Bisonte", "Pantera", "Rayo", "Coyote", "Sombra", "Toro", "Víbora", "Zorro", "Ciclón", "Búho", "Jabalí",
];

#[derive(Clone, Copy)]
pub struct Skill {
    pub reaction: f32,
    pub aim_error: f32,
    pub turn_speed: f32,
    pub headshot: f32,
    pub nade_rate: f32,
    pub spray_control: f32,
}

pub fn skill(level: u8) -> Skill {
    match level {
        0 => Skill { reaction: 0.75, aim_error: 0.09, turn_speed: 3.0, headshot: 0.05, nade_rate: 0.02, spray_control: 0.3 },
        1 => Skill { reaction: 0.45, aim_error: 0.055, turn_speed: 5.0, headshot: 0.15, nade_rate: 0.04, spray_control: 0.55 },
        2 => Skill { reaction: 0.28, aim_error: 0.032, turn_speed: 8.0, headshot: 0.3, nade_rate: 0.07, spray_control: 0.75 },
        _ => Skill { reaction: 0.17, aim_error: 0.018, turn_speed: 12.0, headshot: 0.45, nade_rate: 0.1, spray_control: 0.9 },
    }
}

#[derive(Component)]
pub struct Bot {
    pub skill: Skill,
    pub primary: WeaponId,
    pub weapon: WeaponId,
    pub mag: u32,
    pub reserve: u32,
    pub pistol_mag: u32,
    pub nades: [u32; 3], // frag, smoke, molotov
    pub fire_cd: f32,
    pub reload_t: f32,
    pub target: Option<Entity>,
    pub seen_t: f32,
    pub last_seen: Option<Vec3>,
    pub last_seen_age: f32,
    pub aim_head: bool,
    pub aim_err: Vec2,
    pub path: Vec<Vec3>,
    pub path_i: usize,
    pub repath: f32,
    pub goal: Option<Vec3>,
    pub think: f32,
    pub strafe: f32,
    pub strafe_t: f32,
    pub burst: u32,
    pub burst_cd: f32,
    pub stuck_t: f32,
    pub last_pos: Vec3,
    pub nade_cd: f32,
    pub alert_t: f32,
    pub spray: f32,
}

const PRIMARIES: [(WeaponId, u32); 10] = [
    (WeaponId::Ak7, 5),
    (WeaponId::M4, 5),
    (WeaponId::Galgo, 3),
    (WeaponId::Mp45, 3),
    (WeaponId::Avispa, 2),
    (WeaponId::Nova12, 2),
    (WeaponId::Toro, 1),
    (WeaponId::Gorrion, 2),
    (WeaponId::Halcon, 1),
    (WeaponId::Martillo, 1),
];

fn random_primary(rng: &mut impl Rng) -> WeaponId {
    let total: u32 = PRIMARIES.iter().map(|p| p.1).sum();
    let mut r = rng.random_range(0..total);
    for (w, n) in PRIMARIES {
        if r < n {
            return w;
        }
        r -= n;
    }
    WeaponId::Ak7
}

impl Bot {
    pub fn new(level: u8, rng: &mut impl Rng) -> Self {
        let mut b = Self {
            skill: skill(level),
            primary: WeaponId::Ak7,
            weapon: WeaponId::Ak7,
            mag: 0,
            reserve: 0,
            pistol_mag: 15,
            nades: [1, 1, 1],
            fire_cd: 0.0,
            reload_t: 0.0,
            target: None,
            seen_t: 0.0,
            last_seen: None,
            last_seen_age: 99.0,
            aim_head: false,
            aim_err: Vec2::ZERO,
            path: Vec::new(),
            path_i: 0,
            repath: 0.0,
            goal: None,
            think: rng.random_range(0.0..0.2),
            strafe: 1.0,
            strafe_t: 0.0,
            burst: 0,
            burst_cd: 0.0,
            stuck_t: 0.0,
            last_pos: Vec3::ZERO,
            nade_cd: rng.random_range(4.0..10.0),
            alert_t: 0.0,
            spray: 0.0,
        };
        b.rearm(rng);
        b
    }

    pub fn rearm(&mut self, rng: &mut impl Rng) {
        self.primary = random_primary(rng);
        self.weapon = self.primary;
        let d = def(self.primary);
        self.mag = d.mag;
        self.reserve = d.reserve;
        self.pistol_mag = 15;
        self.nades = [1, 1, 1];
        self.target = None;
        self.last_seen = None;
        self.path.clear();
        self.goal = None;
        self.reload_t = 0.0;
    }
}

pub fn bot_look(rng: &mut impl Rng) -> Look {
    let shirts = [0x3d4a2f, 0x2f3d4a, 0x5a3b2a, 0x4a4a4a, 0x6b5a3a, 0x2a2a35, 0x7a2f2a, 0x2f5a55];
    let pants = [0x2b2b2b, 0x3a3428, 0x2a3240, 0x45402f];
    let skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
    let c = |h: u32| Color::srgb_u8((h >> 16) as u8, (h >> 8) as u8, h as u8);
    Look {
        skin: c(*skins.choose(rng).unwrap()),
        shirt: c(*shirts.choose(rng).unwrap()),
        pants: c(*pants.choose(rng).unwrap()),
        boots: Color::srgb(0.08, 0.07, 0.06),
        vest: if rng.random::<f32>() < 0.7 { Some(c(*[0x2e3320, 0x3a3a3a, 0x4f4636].choose(rng).unwrap())) } else { None },
        helmet: if rng.random::<f32>() < 0.5 { Some(c(*[0x3b4228, 0x2a2a2a, 0x5a5040].choose(rng).unwrap())) } else { None },
        zombie: false,
        bulk: rng.random_range(0.95..1.1),
    }
}

pub fn spawn_bot(commands: &mut Commands, ba: &BodyAssets, mats: &mut Assets<StandardMaterial>, name: &str, level: u8, pos: Vec3) -> Entity {
    let mut rng = rand::rng();
    let mut c = Combatant::new(name, Faction::Solo, false);
    c.armor = 100.0;
    c.spawn_protect = 1.0;
    let e = commands
        .spawn((
            Transform::from_translation(pos),
            Visibility::default(),
            c,
            Mover::new(PLAYER_RADIUS, PLAYER_HEIGHT),
            Bot::new(level, &mut rng),
            Anim { fall_dir: rng.random_range(0.0..6.28), ..default() },
            InMatch,
        ))
        .id();
    let rig = build_body(commands, e, ba, mats, bot_look(&mut rng), true);
    commands.entity(e).insert(rig);
    e
}

fn dir_to_angles(d: Vec3) -> (f32, f32) {
    let yaw = (-d.x).atan2(-d.z);
    let pitch = d.y.clamp(-1.0, 1.0).asin();
    (yaw, pitch)
}

fn angle_diff(a: f32, b: f32) -> f32 {
    let mut d = (b - a) % std::f32::consts::TAU;
    if d > std::f32::consts::PI {
        d -= std::f32::consts::TAU;
    }
    if d < -std::f32::consts::PI {
        d += std::f32::consts::TAU;
    }
    d
}

/// Perception: choose a target every ~0.15 s.
pub fn bot_perception(
    time: Res<Time>,
    world: Res<CollisionWorld>,
    smokes: Res<Smokes>,
    actors: Res<Actors>,
    noises: Res<Noises>,
    mut q: Query<(Entity, &Transform, &Mover, &mut Bot, &Combatant)>,
    all: Query<&Combatant>,
) {
    let dt = time.delta_secs();
    let now = time.elapsed_secs();
    for (me, t, m, mut b, c) in &mut q {
        b.last_seen_age += dt;
        b.alert_t = (b.alert_t - dt).max(0.0);
        if !c.alive {
            continue;
        }
        // react to being shot: look toward the attacker
        if now - c.last_hit_time < 0.1 {
            if let Some(att) = c.last_hit_by {
                if let Some(a) = actors.0.iter().find(|a| a.entity == att) {
                    if b.target.is_none() {
                        b.last_seen = Some(a.feet);
                        b.last_seen_age = 0.0;
                    }
                    b.alert_t = 2.0;
                }
            }
        }
        b.think -= dt;
        if b.think > 0.0 {
            if let Some(tg) = b.target {
                if let Some(a) = actors.0.iter().find(|a| a.entity == tg) {
                    if a.alive {
                        b.seen_t += dt;
                    }
                }
            }
            continue;
        }
        b.think = 0.15;
        let eye = t.translation + Vec3::Y * EYE_HEIGHT;
        let fwd = m.forward();
        let mut best: Option<(Entity, f32, Vec3)> = None;
        for a in &actors.0 {
            if !a.alive || a.entity == me {
                continue;
            }
            let Ok(oc) = all.get(a.entity) else { continue };
            if !c.hostile_to(oc) {
                continue;
            }
            let to = a.chest() - eye;
            let dist = to.length();
            if dist > 75.0 {
                continue;
            }
            let dirn = to / dist;
            let in_fov = Vec3::new(dirn.x, 0.0, dirn.z).normalize_or_zero().dot(fwd) > 0.42 || dist < 5.0 || b.alert_t > 0.0;
            if !in_fov {
                continue;
            }
            let visible = can_see(&world, &smokes, eye, a.head()) || can_see(&world, &smokes, eye, a.chest());
            if !visible {
                continue;
            }
            // prefer the current target, then the closest
            let score = dist - if b.target == Some(a.entity) { 8.0 } else { 0.0 };
            if best.is_none_or(|x| score < x.1) {
                best = Some((a.entity, score, a.feet));
            }
        }
        match best {
            Some((e, _, p)) => {
                if b.target != Some(e) {
                    b.target = Some(e);
                    b.seen_t = 0.0;
                    let mut rng = rand::rng();
                    b.aim_head = rng.random::<f32>() < b.skill.headshot;
                    let err = b.skill.aim_error * 2.5;
                    b.aim_err = Vec2::new(rng.random_range(-err..err), rng.random_range(-err..err) * 0.6);
                }
                b.last_seen = Some(p);
                b.last_seen_age = 0.0;
            }
            None => {
                b.target = None;
                b.seen_t = 0.0;
                // hearing: investigate nearby gunfire
                if b.last_seen_age > 4.0 {
                    if let Some(n) = noises.0.iter().filter(|n| n.1 != me && n.0.distance(t.translation) < 38.0).min_by(|a, b2| a.2.partial_cmp(&b2.2).unwrap()) {
                        b.last_seen = Some(n.0);
                        b.last_seen_age = 1.0;
                    }
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn bot_act(
    mut commands: Commands,
    time: Res<Time>,
    res: (Res<CollisionWorld>, Res<NavGrid>, Res<Actors>, Res<Sounds>, Res<Settings>, Res<FxAssets>, Res<GrenadeAssets>, Res<Fires>),
    mut q: Query<(Entity, &mut Transform, &mut Mover, &mut Bot, &Combatant, &mut Anim)>,
    cam: Query<&GlobalTransform, With<MainCamera>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut dmg: MessageWriter<Damage>,
    mut noises: ResMut<Noises>,
    mut decals: ResMut<DecalQueue>,
) {
    let (world, nav, actors, sounds, settings, fx, ga, fires) = res;
    let dt = time.delta_secs();
    let listener = cam.single().map(|c| c.translation()).unwrap_or_default();
    let vol = settings.volume;
    let mut rng = rand::rng();

    for (me, mut t, mut m, mut b, c, mut anim) in &mut q {
        if !c.alive {
            let mut feet = t.translation;
            step_mover(&world, &mut feet, &mut m, Vec3::ZERO, 6.0, false, dt);
            t.translation = feet;
            m.vel.x *= 0.9;
            m.vel.z *= 0.9;
            continue;
        }
        b.fire_cd = (b.fire_cd - dt).max(0.0);
        b.burst_cd = (b.burst_cd - dt).max(0.0);
        b.nade_cd -= dt;
        b.spray = (b.spray - dt * 2.0).max(0.0);
        let eye = t.translation + Vec3::Y * EYE_HEIGHT;
        let w = def(b.weapon);

        // --- reload / weapon swap
        if b.reload_t > 0.0 {
            b.reload_t -= dt;
            if b.reload_t <= 0.0 {
                let need = w.mag - b.mag;
                let take = need.min(b.reserve);
                b.mag += take;
                b.reserve -= take;
            }
        } else if b.mag == 0 {
            if b.reserve > 0 {
                b.reload_t = w.reload;
                sounds.play_at(&mut commands, Sfx::Reload, t.translation, vol * 0.4, listener);
            } else if b.weapon != WeaponId::P9 {
                b.weapon = WeaponId::P9;
                b.mag = b.pistol_mag;
                b.reserve = 60;
            }
        }

        let target = b.target.and_then(|e| actors.0.iter().find(|a| a.entity == e && a.alive)).copied();
        let mut wish = Vec3::ZERO;
        let mut speed = WALK_SPEED * w.speed;
        let mut jump = false;

        // --- escape fire
        let in_fire = fires.0.iter().find(|(f, r)| Vec2::new(f.x - t.translation.x, f.z - t.translation.z).length() < r + 0.6);
        if let Some((fc, _)) = in_fire {
            let away = Vec3::new(t.translation.x - fc.x, 0.0, t.translation.z - fc.z).normalize_or(Vec3::X);
            wish = away * SPRINT_SPEED;
            b.path.clear();
        }

        if let Some(tg) = target {
            // --- combat
            let aim_point = if b.aim_head { tg.head() } else { tg.chest() };
            let to = aim_point - eye;
            let dist = to.length();
            let (ty, tp) = dir_to_angles(to / dist);
            // aim error shrinks while tracking, grows when we move fast
            let settle = (b.seen_t / (b.skill.reaction * 2.5)).min(1.0);
            let move_pen = Vec2::new(m.vel.x, m.vel.z).length() / WALK_SPEED * 0.4;
            let err = b.aim_err * (1.0 - settle * 0.85) * (1.0 + move_pen);
            let (ty, tp) = (ty + err.x, tp + err.y);
            let ts = b.skill.turn_speed * dt;
            let dy = angle_diff(m.yaw, ty);
            let dp = tp - m.pitch;
            m.yaw += dy.clamp(-ts, ts);
            m.pitch += dp.clamp(-ts, ts);
            let aligned = dy.abs() < 0.08 + 0.6 / dist.max(1.0) && dp.abs() < 0.08;

            // movement: strafe, and close or keep distance by weapon type
            b.strafe_t -= dt;
            if b.strafe_t <= 0.0 {
                b.strafe_t = rng.random_range(0.35..1.2);
                b.strafe = if rng.random::<f32>() < 0.5 { -1.0 } else { 1.0 };
                if rng.random::<f32>() < 0.25 {
                    b.strafe = 0.0;
                }
            }
            let fwd = Vec3::new(to.x, 0.0, to.z).normalize_or_zero();
            let side = Vec3::new(-fwd.z, 0.0, fwd.x);
            let (want_min, want_max) = match w.cat {
                crate::weapons::Category::Shotgun => (2.0, 9.0),
                crate::weapons::Category::Smg => (4.0, 18.0),
                crate::weapons::Category::Sniper => (15.0, 70.0),
                _ => (6.0, 32.0),
            };
            let mut approach = 0.0;
            if dist > want_max {
                approach = 1.0;
            } else if dist < want_min {
                approach = -0.6;
            }
            if w.scope {
                // snipers hold still when they line up a shot
                b.strafe *= 0.3;
            }
            wish = if in_fire.is_none() { (side * b.strafe + fwd * approach).normalize_or_zero() * speed } else { wish };
            if b.reload_t > 0.0 && in_fire.is_none() {
                wish = (side * b.strafe - fwd * 0.5).normalize_or_zero() * speed; // back off while reloading
            }
            if rng.random::<f32>() < 0.004 {
                jump = true;
            }

            // --- shooting
            let ready = b.seen_t >= b.skill.reaction && aligned && b.reload_t <= 0.0 && b.mag > 0 && b.fire_cd <= 0.0 && b.burst_cd <= 0.0 && dist < w.range;
            if ready {
                b.mag -= 1;
                b.fire_cd = 60.0 / w.rpm * if w.auto { 1.0 } else { rng.random_range(1.1..1.6) };
                let speed_now = Vec2::new(m.vel.x, m.vel.z).length();
                let mut spread = w.spread + w.move_spread * (speed_now / WALK_SPEED).min(1.2) + b.spray * w.recoil * (1.0 - b.skill.spray_control);
                if w.scope {
                    spread *= 0.15;
                }
                let aim_dir = m.look_dir();
                for _ in 0..w.pellets {
                    let a = rng.random_range(0.0..std::f32::consts::TAU);
                    let r = spread * rng.random::<f32>().sqrt();
                    let right = Vec3::new(-aim_dir.z, 0.0, aim_dir.x).normalize_or(Vec3::X);
                    let up = right.cross(aim_dir).normalize_or(Vec3::Y);
                    let dir = (aim_dir + right * (a.cos() * r) + up * (a.sin() * r)).normalize();
                    let hit = trace_shot(&world, &actors, me, eye, dir, w.range);
                    let end = hit.as_ref().map(|h| h.point).unwrap_or(eye + dir * w.range);
                    let muzzle = eye + aim_dir * 0.7 + right * 0.15 - Vec3::Y * 0.25;
                    if w.pellets == 1 || rng.random::<f32>() < 0.3 {
                        effects::tracer(&mut commands, &fx, muzzle, end);
                    }
                    if let Some(h) = &hit {
                        if let Some((victim, head)) = h.actor {
                            let falloff = (1.0 - (h.t / w.range).powi(2) * 0.4).max(0.5);
                            let amount = w.damage * falloff * if head { w.headshot } else { 1.0 };
                            dmg.write(Damage { target: victim, attacker: Some(me), amount, headshot: head, weapon: w.id, pen: w.pen, point: h.point, dir });
                            effects::blood(&mut commands, &fx, &mut mats, h.point, dir, head);
                        } else {
                            effects::impact(&mut commands, &fx, &mut mats, h.point, h.normal, &mut decals);
                        }
                    }
                    // near-miss whiz for the player
                    if listener.distance(eye) > 3.0 {
                        let to_l = listener - eye;
                        let along = to_l.dot(dir);
                        if along > 0.0 && (eye + dir * along).distance(listener) < 1.2 && hit.as_ref().is_none_or(|h| h.t > along) {
                            sounds.play(&mut commands, Sfx::Whiz, vol * 0.5);
                        }
                    }
                }
                b.spray = (b.spray + 1.0).min(10.0);
                anim.fire_kick = 1.0;
                sounds.play_at(&mut commands, Sfx::Shot(w.sound), eye, vol * 0.8, listener);
                effects::muzzle_light(&mut commands, eye + aim_dir * 0.8);
                noises.0.push((t.translation, me, 0.0));
                // burst discipline at range
                if w.auto {
                    b.burst += 1;
                    let max_burst = if dist > 25.0 { 3 } else if dist > 12.0 { 6 } else { 14 };
                    if b.burst >= max_burst {
                        b.burst = 0;
                        b.burst_cd = rng.random_range(0.2..0.45) * (1.2 - b.skill.spray_control * 0.5);
                    }
                }
            }

            // --- utility: frag or molotov at mid range, smoke when hurt
            if b.nade_cd <= 0.0 && dist > 9.0 && dist < 28.0 && rng.random::<f32>() < b.skill.nade_rate * dt * 10.0 {
                let pick = if b.nades[2] > 0 && rng.random::<f32>() < 0.5 { 2 } else if b.nades[0] > 0 { 0 } else { 3 };
                if pick < 3 {
                    let kind = if pick == 2 { GrenadeKind::Molotov } else { GrenadeKind::Frag };
                    let lead = tg.feet + (tg.feet - t.translation).normalize_or_zero() * 0.5;
                    grenades::throw(&mut commands, &ga, kind, eye + Vec3::Y * 0.1, grenades::lob_velocity(eye, lead), Some(me));
                    b.nades[pick] -= 1;
                    b.nade_cd = rng.random_range(8.0..16.0);
                }
            }
            if c.health < 35.0 && b.nades[1] > 0 && rng.random::<f32>() < 0.02 {
                let mid = t.translation + (tg.feet - t.translation) * 0.35;
                grenades::throw(&mut commands, &ga, GrenadeKind::Smoke, eye, grenades::lob_velocity(eye, mid), Some(me));
                b.nades[1] -= 1;
            }
            b.path.clear();
        } else {
            b.burst = 0;
            // --- navigation: chase last known position, else wander
            let goal = if let (Some(p), true) = (b.last_seen, b.last_seen_age < 7.0) {
                Some(p)
            } else {
                None
            };
            b.repath -= dt;
            let need_path = b.path_i >= b.path.len() || b.repath <= 0.0 || (goal.is_some() && b.goal.zip(goal).is_some_and(|(a, g)| a.distance(g) > 4.0));
            if need_path {
                let dest = goal.or_else(|| {
                    if b.path_i >= b.path.len() || b.goal.is_none() {
                        nav.random_node(&mut rng).map(|k| nav.nodes[k as usize].pos)
                    } else {
                        b.goal
                    }
                });
                if let Some(d) = dest {
                    if let Some(p) = nav.path(t.translation, d) {
                        b.path = nav.smooth(&world, t.translation, p);
                        b.path_i = 0;
                        b.goal = Some(d);
                    } else {
                        b.goal = None;
                    }
                }
                b.repath = rng.random_range(2.5..4.0);
                if goal.is_some() && b.last_seen_age > 0.0 && b.path_i >= b.path.len() {
                    b.last_seen = None;
                }
            }
            if b.path_i < b.path.len() {
                let wp = b.path[b.path_i];
                let to = Vec3::new(wp.x - t.translation.x, 0.0, wp.z - t.translation.z);
                if to.length() < 0.55 && (wp.y - t.translation.y).abs() < 1.2 {
                    b.path_i += 1;
                    if b.path_i >= b.path.len() && goal.is_some() {
                        b.last_seen = None;
                    }
                } else if in_fire.is_none() {
                    let dir = to.normalize_or_zero();
                    if goal.is_some() {
                        speed = SPRINT_SPEED * 0.9 * w.speed;
                    }
                    wish = dir * speed;
                    // look where we walk, with a little scanning
                    let (ty, _) = dir_to_angles(dir);
                    let d = angle_diff(m.yaw, ty + (time.elapsed_secs() * 0.7 + me.index().index() as f32).sin() * 0.35);
                    m.yaw += d.clamp(-b.skill.turn_speed * dt * 0.6, b.skill.turn_speed * dt * 0.6);
                    m.pitch *= 0.9;
                }
            }
            // smoke at last seen position occasionally when chasing
            if b.nade_cd <= 0.0 && b.last_seen_age > 1.0 && b.last_seen_age < 3.0 && b.nades[2] > 0 && rng.random::<f32>() < b.skill.nade_rate * 0.3 {
                if let Some(p) = b.last_seen {
                    if p.distance(t.translation) > 10.0 && p.distance(t.translation) < 26.0 {
                        grenades::throw(&mut commands, &ga, GrenadeKind::Molotov, eye, grenades::lob_velocity(eye, p), Some(me));
                        b.nades[2] -= 1;
                        b.nade_cd = rng.random_range(10.0..18.0);
                    }
                }
            }
        }

        // --- stuck detection
        b.stuck_t += dt;
        if b.stuck_t > 1.0 {
            let moved = t.translation.distance(b.last_pos);
            if wish.length() > 1.0 && moved < 0.35 {
                jump = true;
                b.path.clear();
                b.repath = 0.0;
                b.strafe = -b.strafe;
            }
            b.last_pos = t.translation;
            b.stuck_t = 0.0;
        }

        let mut feet = t.translation;
        step_mover(&world, &mut feet, &mut m, wish, 10.0, jump, dt);
        t.translation = feet;
        t.rotation = Quat::from_rotation_y(m.yaw);
    }
}
