//! Match lifecycle: loading a map, spawning actors, handling kills, respawns,
//! end conditions and cleanup.

use crate::audio::{GameAudio, Sfx, Sounds};
use crate::bots::{spawn_bot, Bot, BOT_NAMES};
use crate::collision::{Aabb, CollisionWorld};
use crate::effects::{DecalQueue, Shake};
use crate::game::*;
use crate::humanoid::{Anim, BodyAssets};
use crate::maps;
use crate::menu::Page;
use crate::nav::NavGrid;
use crate::pickups::{spawn_pickup, PickupAssets, PickupKind};
use crate::player::{spawn_player, Player};
use crate::settings::{GameMode, Settings};
use crate::textures::TextureCache;
use crate::weapons::{Inventory, WeaponId};
use crate::world::{spawn_world, MaterialCache};
use crate::zombies::Waves;
use bevy::prelude::*;
use rand::Rng;

#[derive(Resource, Default)]
pub struct RematchRequested(pub bool);

#[derive(Resource, Default)]
pub struct LoadingFrames(pub u32);

#[derive(Component)]
pub struct LoadingScreen;

pub fn enter_loading(mut commands: Commands, mut frames: ResMut<LoadingFrames>, settings: Res<Settings>) {
    frames.0 = 0;
    commands
        .spawn((
            Node {
                width: Val::Percent(100.0),
                height: Val::Percent(100.0),
                position_type: PositionType::Absolute,
                flex_direction: FlexDirection::Column,
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                row_gap: Val::Px(12.0),
                ..default()
            },
            BackgroundColor(Color::srgb(0.05, 0.05, 0.05)),
            GlobalZIndex(30),
            LoadingScreen,
        ))
        .with_children(|p| {
            p.spawn((Text::new("CARGANDO"), TextFont { font_size: 42.0.into(), ..default() }, TextColor(Color::srgb(1.0, 0.8, 0.35))));
            p.spawn((
                Text::new(format!("{}  ·  {}", settings.map.name(), settings.mode.name())),
                TextFont { font_size: 20.0.into(), ..default() },
                TextColor(Color::srgba(1.0, 1.0, 1.0, 0.7)),
            ));
            p.spawn((
                Text::new("Pintando texturas y preparando la navegación de los bots…"),
                TextFont { font_size: 15.0.into(), ..default() },
                TextColor(Color::srgba(1.0, 1.0, 1.0, 0.45)),
            ));
        });
}

#[allow(clippy::too_many_arguments)]
pub fn do_loading(
    mut commands: Commands,
    mut frames: ResMut<LoadingFrames>,
    settings: Res<Settings>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut images: ResMut<Assets<Image>>,
    mut tex: ResMut<TextureCache>,
    mut mcache: ResMut<MaterialCache>,
    ba: Res<BodyAssets>,
    pa: Res<PickupAssets>,
    mut next: ResMut<NextState<AppState>>,
    screens: Query<Entity, With<LoadingScreen>>,
    mut actors: ResMut<Actors>,
) {
    frames.0 += 1;
    if frames.0 < 3 {
        return;
    }
    let t0 = std::time::Instant::now();
    let map = maps::build(settings.map);
    let boxes: Vec<Aabb> = map.boxes.iter().map(|b| b.0).collect();
    let world = CollisionWorld::new(boxes);
    let nav = NavGrid::bake(&world, map.half, &map.spawns);
    info!("map {:?}: {} boxes, {} nav nodes, baked in {:?}", map.id, map.boxes.len(), nav.nodes.len(), t0.elapsed());

    spawn_world(&mut commands, &mut meshes, &mut mats, &mut images, &mut tex, &mut mcache, &settings, &map);
    info!("world spawned in {:?}", t0.elapsed());

    let mut rng = rand::rng();
    let mut m = Match { mode: settings.mode, time_left: settings.time_limit as f32 * 60.0, frag_limit: settings.frag_limit as i32, ..default() };

    // snap spawns to the nav mesh so nobody starts inside a box
    let snap = |p: Vec3| nav.nearest(p).map(|k| nav.nodes[k as usize].pos).unwrap_or(p);
    let spawns: Vec<Vec3> = map.spawns.iter().map(|s| snap(*s)).collect();
    let start = spawns[rng.random_range(0..spawns.len())];
    let player = spawn_player(&mut commands, &settings, &map, start, settings.mode);
    m.player = Some(player);
    actors.0.clear();

    match settings.mode {
        GameMode::Deathmatch => {
            let mut used = vec![start];
            for i in 0..settings.bots as usize {
                let options: Vec<Vec3> = spawns.iter().copied().filter(|s| used.iter().all(|u| u.distance(*s) > 4.0)).collect();
                let pos = if options.is_empty() { spawns[i % spawns.len()] } else { options[rng.random_range(0..options.len())] };
                used.push(pos);
                spawn_bot(&mut commands, &ba, &mut mats, BOT_NAMES[i % BOT_NAMES.len()], settings.difficulty, pos);
            }
            for (i, p) in map.pickups.iter().enumerate() {
                let kind = match i % 3 {
                    0 => PickupKind::Health,
                    1 => PickupKind::Armor,
                    _ => PickupKind::Ammo,
                };
                spawn_pickup(&mut commands, &pa, kind, snap(*p), true, None);
            }
            m.announce("¡DEATHMATCH! Todos contra todos", 3.0);
        }
        GameMode::Zombies => {
            for (i, p) in map.pickups.iter().enumerate() {
                let kind = if i % 2 == 0 { PickupKind::Ammo } else { PickupKind::Health };
                spawn_pickup(&mut commands, &pa, kind, snap(*p), true, None);
            }
            commands.insert_resource(Waves { intermission: 4.0, ..default() });
            m.announce("Prepárate…", 3.0);
        }
    }
    m.best_score = best_score_load();
    commands.insert_resource(m);
    commands.insert_resource(world);
    commands.insert_resource(nav);
    commands.insert_resource(CurrentMap(map));
    commands.insert_resource(Smokes::default());
    commands.insert_resource(Fires::default());
    commands.insert_resource(Noises::default());
    commands.insert_resource(DecalQueue::default());
    commands.insert_resource(Shake::default());
    for e in &screens {
        commands.entity(e).despawn();
    }
    next.set(AppState::Playing);
}

pub fn cleanup_match(
    mut commands: Commands,
    q: Query<Entity, With<InMatch>>,
    audio: Query<Entity, With<GameAudio>>,
    mut rematch: ResMut<RematchRequested>,
    mut next: ResMut<NextState<AppState>>,
    mut page: ResMut<Page>,
    m: Option<Res<Match>>,
) {
    if let Some(m) = m {
        if m.mode == GameMode::Zombies && m.score > m.best_score {
            best_score_save(m.score);
        }
    }
    for e in &q {
        commands.entity(e).try_despawn();
    }
    for e in &audio {
        commands.entity(e).try_despawn();
    }
    commands.remove_resource::<Match>();
    commands.remove_resource::<Waves>();
    commands.insert_resource(GlobalAmbientLight::default());
    if rematch.0 {
        rematch.0 = false;
        next.set(AppState::Loading);
    } else {
        *page = Page::Main;
    }
}

fn best_path() -> Option<std::path::PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config")))?;
    Some(base.join("de_dead").join("best_score"))
}

fn best_score_load() -> i32 {
    best_path().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

fn best_score_save(v: i32) {
    if let Some(p) = best_path() {
        if let Some(d) = p.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(p, v.to_string());
    }
}

#[allow(clippy::too_many_arguments)]
pub fn on_killed(
    mut commands: Commands,
    mut killed: MessageReader<Killed>,
    mut q: Query<(&mut Combatant, Option<&mut Anim>)>,
    mut m: ResMut<Match>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
    pa: Res<PickupAssets>,
    zq: Query<&crate::zombies::Zombie>,
) {
    let mut rng = rand::rng();
    for k in killed.read() {
        let victim_name;
        let victim_is_player;
        let victim_zombie = zq.get(k.victim).is_ok();
        {
            let Ok((mut v, anim)) = q.get_mut(k.victim) else { continue };
            victim_name = v.name.clone();
            victim_is_player = v.is_player;
            v.respawn_in = match m.mode {
                GameMode::Deathmatch => 3.0,
                GameMode::Zombies => 2.5,
            };
            if let Some(mut a) = anim {
                a.fall_dir = (-k.dir.x).atan2(-k.dir.z) + std::f32::consts::PI;
                a.dead_t = 0.0;
            }
        }
        let mut killer_name = String::from("El mundo");
        let mut killer_is_player = false;
        if let Some(ke) = k.killer {
            if ke != k.victim {
                if let Ok((mut kc, _)) = q.get_mut(ke) {
                    kc.kills += 1;
                    killer_name = kc.name.clone();
                    killer_is_player = kc.is_player;
                }
            } else if let Ok((mut kc, _)) = q.get_mut(ke) {
                kc.kills -= 1;
                killer_name = kc.name.clone();
                killer_is_player = kc.is_player;
            }
        }
        if killer_is_player && !victim_is_player {
            m.kill_marker = 0.9;
            sounds.play(&mut commands, if k.headshot { Sfx::Headshot } else { Sfx::Kill }, settings.volume * 0.7);
            if m.mode == GameMode::Zombies {
                let wave_mult = 1.0 + m.wave as f32 * 0.05;
                m.score += ((50.0 + if k.headshot { 35.0 } else { 0.0 }) * wave_mult) as i32;
            }
        }
        if victim_is_player {
            sounds.play(&mut commands, Sfx::Hurt, settings.volume);
        }
        if victim_zombie {
            // drops
            let roll: f32 = rng.random();
            let kind = if roll < 0.08 {
                Some(PickupKind::Health)
            } else if roll < 0.24 {
                Some(PickupKind::Ammo)
            } else if roll < 0.29 {
                Some(PickupKind::Grenade([WeaponId::Frag, WeaponId::Molotov, WeaponId::Smoke][rng.random_range(0..3)]))
            } else {
                None
            };
            if let Some(kind) = kind {
                spawn_pickup(&mut commands, &pa, kind, Vec3::new(k.pos.x, k.pos.y, k.pos.z), false, Some(25.0));
            }
        } else {
            m.feed.push(FeedEntry { killer: killer_name, victim: victim_name, weapon: k.weapon, headshot: k.headshot, age: 0.0, involves_player: killer_is_player || victim_is_player });
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn respawns(
    time: Res<Time>,
    m: Res<Match>,
    map: Res<CurrentMap>,
    nav: Res<NavGrid>,
    actors: Res<Actors>,
    mut next: ResMut<NextState<AppState>>,
    mut page: ResMut<Page>,
    mut q: Query<(Entity, &mut Combatant, &mut Transform, &mut Mover, Option<&mut Player>, Option<&mut Bot>)>,
) {
    let dt = time.delta_secs();
    let mut rng = rand::rng();
    for (e, mut c, mut t, mut mv, player, bot) in &mut q {
        c.spawn_protect = (c.spawn_protect - dt).max(0.0);
        if c.alive || c.faction == Faction::Zombie {
            continue;
        }
        c.respawn_in -= dt;
        if c.respawn_in > 0.0 {
            continue;
        }
        if m.mode == GameMode::Zombies {
            if c.is_player {
                *page = Page::Over;
                next.set(AppState::MatchOver);
            }
            continue;
        }
        let spawns: Vec<Vec3> = map.0.spawns.iter().map(|s| nav.nearest(*s).map(|k| nav.nodes[k as usize].pos).unwrap_or(*s)).collect();
        let pos = pick_spawn(&spawns, &actors, e, &mut rng);
        t.translation = pos;
        mv.vel = Vec3::ZERO;
        // face the middle of the map
        let to_c = -pos;
        mv.yaw = (-to_c.x).atan2(-to_c.z);
        mv.pitch = 0.0;
        c.alive = true;
        c.health = c.max_health;
        c.armor = 100.0;
        c.spawn_protect = 1.5;
        if let Some(mut p) = player {
            let keep_primary = p.last_primary;
            let wheel = p.wheel_open;
            *p = Player::new(Inventory::full_deathmatch());
            p.wheel_open = wheel;
            p.equip_id(keep_primary);
            p.last_primary = keep_primary;
        }
        if let Some(mut b) = bot {
            b.rearm(&mut rng);
        }
    }
}

pub fn match_clock(time: Res<Time>, mut m: ResMut<Match>, q: Query<&Combatant>, mut next: ResMut<NextState<AppState>>, mut page: ResMut<Page>) {
    m.elapsed += time.delta_secs();
    if m.mode != GameMode::Deathmatch {
        return;
    }
    m.time_left -= time.delta_secs();
    let leader = q.iter().max_by_key(|c| c.kills);
    let over = m.time_left <= 0.0 || leader.is_some_and(|l| l.kills >= m.frag_limit);
    if over {
        m.winner = leader.map(|l| if l.is_player { "¡Tú!".to_string() } else { l.name.clone() }).unwrap_or_default();
        *page = Page::Over;
        next.set(AppState::MatchOver);
    }
}

pub fn release_on_menu(mut page: ResMut<Page>, state: Res<State<AppState>>) {
    if *state.get() == AppState::Menu && !matches!(*page, Page::Main | Page::Play | Page::Options | Page::Controls) {
        *page = Page::Main;
    }
}
