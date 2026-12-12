//! Shared match state and the pieces every actor uses: movement physics, hitscan
//! resolution against actors, damage, deaths, scoring and the kill feed.

use crate::collision::{ray_capsule, ray_sphere, segment_hits_sphere, CollisionWorld};
use crate::maps::MapDef;
use crate::settings::GameMode;
use crate::weapons::WeaponId;
use bevy::prelude::*;

#[derive(States, Default, Clone, Copy, Eq, PartialEq, Hash, Debug)]
pub enum AppState {
    #[default]
    Menu,
    Loading,
    Playing,
    Paused,
    MatchOver,
}

/// Everything spawned for a match carries this and is despawned on return to the menu.
#[derive(Component)]
pub struct InMatch;

#[derive(Resource)]
pub struct CurrentMap(pub MapDef);

pub const PLAYER_RADIUS: f32 = 0.38;
pub const PLAYER_HEIGHT: f32 = 1.8;
pub const EYE_HEIGHT: f32 = 1.64;
pub const GRAVITY: f32 = 17.0;
pub const JUMP_SPEED: f32 = 5.6;
pub const WALK_SPEED: f32 = 5.4;
pub const SPRINT_SPEED: f32 = 7.6;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Faction {
    /// Free-for-all: everyone is an enemy.
    Solo,
    Human,
    Zombie,
}

#[derive(Component)]
pub struct Combatant {
    pub name: String,
    pub health: f32,
    pub max_health: f32,
    pub armor: f32,
    pub alive: bool,
    pub kills: i32,
    pub deaths: i32,
    pub faction: Faction,
    pub is_player: bool,
    pub respawn_in: f32,
    pub last_hit_by: Option<Entity>,
    pub last_hit_time: f32,
    /// Body scale for hitboxes (brutes are bigger).
    pub scale: f32,
    pub spawn_protect: f32,
}

impl Combatant {
    pub fn new(name: &str, faction: Faction, is_player: bool) -> Self {
        Self {
            name: name.to_string(),
            health: 100.0,
            max_health: 100.0,
            armor: 0.0,
            alive: true,
            kills: 0,
            deaths: 0,
            faction,
            is_player,
            respawn_in: 0.0,
            last_hit_by: None,
            last_hit_time: -10.0,
            scale: 1.0,
            spawn_protect: 0.0,
        }
    }

    pub fn hostile_to(&self, other: &Combatant) -> bool {
        match (self.faction, other.faction) {
            (Faction::Solo, _) | (_, Faction::Solo) => true,
            (a, b) => a != b,
        }
    }
}

/// Feet position is the entity Transform; this holds the dynamic state.
#[derive(Component, Default)]
pub struct Mover {
    pub vel: Vec3,
    pub on_ground: bool,
    pub yaw: f32,
    pub pitch: f32,
    pub radius: f32,
    pub height: f32,
    pub step_timer: f32,
}

impl Mover {
    pub fn new(radius: f32, height: f32) -> Self {
        Self { radius, height, on_ground: true, ..default() }
    }

    pub fn forward(&self) -> Vec3 {
        Vec3::new(-self.yaw.sin(), 0.0, -self.yaw.cos())
    }

    pub fn look_dir(&self) -> Vec3 {
        let cp = self.pitch.cos();
        Vec3::new(-self.yaw.sin() * cp, self.pitch.sin(), -self.yaw.cos() * cp)
    }
}

/// Integrate one actor: accelerate toward `wish` (horizontal velocity), gravity, jump,
/// step up, collide with walls, land on the highest surface below.
pub fn step_mover(world: &CollisionWorld, feet: &mut Vec3, m: &mut Mover, wish: Vec3, accel: f32, jump: bool, dt: f32) {
    let k = 1.0 - (-accel * dt).exp();
    let k = if m.on_ground { k } else { k * 0.25 };
    m.vel.x += (wish.x - m.vel.x) * k;
    m.vel.z += (wish.z - m.vel.z) * k;
    if jump && m.on_ground {
        m.vel.y = JUMP_SPEED;
        m.on_ground = false;
    }
    m.vel.y -= GRAVITY * dt;

    // horizontal in two sub-steps for stability at speed
    let sub = 2;
    for _ in 0..sub {
        let mut p = *feet + Vec3::new(m.vel.x, 0.0, m.vel.z) * (dt / sub as f32);
        p = world.resolve(p, m.radius, m.height);
        // step up onto low ledges
        let g = world.ground_height(p, m.radius);
        if g > p.y && g - p.y <= crate::collision::STEP_HEIGHT && m.vel.y <= 0.5 {
            p.y = g;
        }
        *feet = p;
    }

    // vertical
    let mut ny = feet.y + m.vel.y * dt;
    let ceiling = world.ceiling_height(*feet, m.radius, m.height);
    if m.vel.y > 0.0 && ny + m.height > ceiling {
        ny = ceiling - m.height;
        m.vel.y = 0.0;
    }
    let ground = world.ground_height(Vec3::new(feet.x, feet.y.max(ny), feet.z), m.radius);
    if ny <= ground {
        ny = ground;
        if m.vel.y < 0.0 {
            m.vel.y = 0.0;
        }
        m.on_ground = true;
    } else if ny > ground + 0.05 {
        m.on_ground = false;
    }
    feet.y = ny;
}

// ------------------------------------------------------------------ actor snapshot & hitscan

#[derive(Clone, Copy)]
pub struct ActorInfo {
    pub entity: Entity,
    pub feet: Vec3,
    pub scale: f32,
    pub alive: bool,
    pub faction: Faction,
    pub is_player: bool,
}

impl ActorInfo {
    pub fn head(&self) -> Vec3 {
        self.feet + Vec3::Y * 1.62 * self.scale
    }
    pub fn chest(&self) -> Vec3 {
        self.feet + Vec3::Y * 1.25 * self.scale
    }
}

#[derive(Resource, Default)]
pub struct Actors(pub Vec<ActorInfo>);

pub fn snapshot_actors(mut actors: ResMut<Actors>, q: Query<(Entity, &Transform, &Combatant)>) {
    actors.0.clear();
    for (e, t, c) in &q {
        actors.0.push(ActorInfo { entity: e, feet: t.translation, scale: c.scale, alive: c.alive, faction: c.faction, is_player: c.is_player });
    }
}

pub struct ShotHit {
    pub t: f32,
    pub point: Vec3,
    pub normal: Vec3,
    pub actor: Option<(Entity, bool)>,
}

/// Trace a bullet against the world and every living actor except the shooter.
pub fn trace_shot(world: &CollisionWorld, actors: &Actors, shooter: Entity, o: Vec3, dir: Vec3, range: f32) -> Option<ShotHit> {
    let mut best: Option<ShotHit> = world.raycast(o, dir, range).map(|(t, n)| ShotHit { t, point: o + dir * t, normal: n, actor: None });
    let limit = best.as_ref().map(|b| b.t).unwrap_or(range);
    for a in &actors.0 {
        if !a.alive || a.entity == shooter {
            continue;
        }
        // cheap reject
        if (a.chest() - o).cross(dir).length_squared() > 4.0 {
            continue;
        }
        let s = a.scale;
        let head = ray_sphere(o, dir, a.head(), 0.16 * s);
        let body = ray_capsule(o, dir, a.feet + Vec3::Y * 0.25 * s, a.feet + Vec3::Y * 1.38 * s, 0.3 * s);
        let (t, hs) = match (head, body) {
            (Some(h), Some(b)) => {
                if h <= b + 0.05 {
                    (h, true)
                } else {
                    (b, false)
                }
            }
            (Some(h), None) => (h, true),
            (None, Some(b)) => (b, false),
            _ => continue,
        };
        if t < limit && best.as_ref().is_none_or(|b| t < b.t) {
            best = Some(ShotHit { t, point: o + dir * t, normal: -dir, actor: Some((a.entity, hs)) });
        }
    }
    best
}

// ------------------------------------------------------------------ world hazards shared between systems

/// Active smoke clouds: (centre, radius). Bots can't see through them.
#[derive(Resource, Default)]
pub struct Smokes(pub Vec<(Vec3, f32)>);

impl Smokes {
    pub fn blocks(&self, a: Vec3, b: Vec3) -> bool {
        self.0.iter().any(|(c, r)| segment_hits_sphere(a, b, *c, *r * 0.85))
    }
    pub fn inside(&self, p: Vec3) -> bool {
        self.0.iter().any(|(c, r)| p.distance(*c) < *r * 0.8)
    }
}

/// Active fire patches: (centre, radius).
#[derive(Resource, Default)]
pub struct Fires(pub Vec<(Vec3, f32)>);

/// Recent loud sounds bots can investigate: (position, source, age).
#[derive(Resource, Default)]
pub struct Noises(pub Vec<(Vec3, Entity, f32)>);

pub fn age_noises(time: Res<Time>, mut n: ResMut<Noises>) {
    let dt = time.delta_secs();
    for x in &mut n.0 {
        x.2 += dt;
    }
    n.0.retain(|x| x.2 < 1.5);
}

// ------------------------------------------------------------------ damage

#[derive(Message, Clone, Copy)]
pub struct Damage {
    pub target: Entity,
    pub attacker: Option<Entity>,
    pub amount: f32,
    pub headshot: bool,
    pub weapon: WeaponId,
    /// Armour penetration 0..1.
    pub pen: f32,
    pub point: Vec3,
    pub dir: Vec3,
}

#[derive(Message, Clone)]
pub struct Killed {
    pub victim: Entity,
    pub killer: Option<Entity>,
    pub weapon: WeaponId,
    pub headshot: bool,
    pub pos: Vec3,
    pub dir: Vec3,
}

pub struct FeedEntry {
    pub killer: String,
    pub victim: String,
    pub weapon: WeaponId,
    pub headshot: bool,
    pub age: f32,
    pub involves_player: bool,
}

#[derive(Resource)]
pub struct Match {
    pub mode: GameMode,
    pub time_left: f32,
    pub frag_limit: i32,
    pub elapsed: f32,
    pub feed: Vec<FeedEntry>,
    pub winner: String,
    pub player: Option<Entity>,
    // zombies
    pub wave: u32,
    pub score: i32,
    pub best_score: i32,
    /// Seconds the HUD should flash "hit" markers.
    pub hitmarker: f32,
    pub hit_head: bool,
    pub kill_marker: f32,
    pub damage_flash: f32,
    pub damage_dir: Option<Vec3>,
    pub announcement: Option<(String, f32)>,
}

impl Default for Match {
    fn default() -> Self {
        Self {
            mode: GameMode::Deathmatch,
            time_left: 600.0,
            frag_limit: 30,
            elapsed: 0.0,
            feed: Vec::new(),
            winner: String::new(),
            player: None,
            wave: 0,
            score: 0,
            best_score: 0,
            hitmarker: 0.0,
            hit_head: false,
            kill_marker: 0.0,
            damage_flash: 0.0,
            damage_dir: None,
            announcement: None,
        }
    }
}

impl Match {
    pub fn announce(&mut self, s: impl Into<String>, secs: f32) {
        self.announcement = Some((s.into(), secs));
    }
}

pub fn apply_damage(
    time: Res<Time>,
    mut dmg: MessageReader<Damage>,
    mut killed: MessageWriter<Killed>,
    mut q: Query<(&mut Combatant, &Transform)>,
    mut m: ResMut<Match>,
) {
    let now = time.elapsed_secs();
    for d in dmg.read() {
        let attacker_is_player = d.attacker.and_then(|a| q.get(a).ok()).is_some_and(|(c, _)| c.is_player);
        let Ok((mut c, t)) = q.get_mut(d.target) else { continue };
        if !c.alive || c.spawn_protect > 0.0 {
            continue;
        }
        let mut amount = d.amount;
        if c.armor > 0.0 {
            let absorbed = amount * (1.0 - d.pen) * 0.5;
            let a = absorbed.min(c.armor);
            c.armor -= a;
            amount -= a;
        }
        c.health -= amount;
        c.last_hit_by = d.attacker;
        c.last_hit_time = now;
        if c.is_player {
            m.damage_flash = (m.damage_flash + amount / 60.0).min(1.0);
            m.damage_dir = Some(-d.dir);
        }
        if attacker_is_player && !c.is_player {
            m.hitmarker = 0.18;
            m.hit_head = d.headshot;
        }
        if c.health <= 0.0 {
            c.health = 0.0;
            c.alive = false;
            c.deaths += 1;
            killed.write(Killed { victim: d.target, killer: d.attacker, weapon: d.weapon, headshot: d.headshot, pos: t.translation, dir: d.dir });
        }
    }
}

pub fn age_feed(time: Res<Time>, mut m: ResMut<Match>) {
    let dt = time.delta_secs();
    for f in &mut m.feed {
        f.age += dt;
    }
    m.feed.retain(|f| f.age < 6.0);
    m.hitmarker = (m.hitmarker - dt).max(0.0);
    m.kill_marker = (m.kill_marker - dt).max(0.0);
    m.damage_flash = (m.damage_flash - dt * 0.9).max(0.0);
    if let Some((_, t)) = &mut m.announcement {
        *t -= dt;
        if *t <= 0.0 {
            m.announcement = None;
        }
    }
}

/// Is a point roughly visible from an eye, considering walls and smoke?
pub fn can_see(world: &CollisionWorld, smokes: &Smokes, eye: Vec3, target: Vec3) -> bool {
    world.line_clear(eye, target) && !smokes.blocks(eye, target)
}

/// Pick the spawn point farthest from living enemies (with a bit of randomness).
pub fn pick_spawn(spawns: &[Vec3], actors: &Actors, me: Entity, rng: &mut impl rand::Rng) -> Vec3 {
    let mut scored: Vec<(f32, Vec3)> = spawns
        .iter()
        .map(|s| {
            let d = actors
                .0
                .iter()
                .filter(|a| a.alive && a.entity != me)
                .map(|a| a.feet.distance(*s))
                .fold(f32::MAX, f32::min);
            (d.min(60.0) + rng.random::<f32>() * 12.0, *s)
        })
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    scored.first().map(|s| s.1).unwrap_or(Vec3::ZERO)
}
