//! de_dead — native Linux edition. FPS with deathmatch bots and zombie survival,
//! built on Bevy with procedural textures, models and audio (no external assets).
// Some fields and helpers are kept for symmetry and future use.
#![allow(dead_code)]

mod audio;
mod bots;
mod collision;
mod effects;
mod flow;
mod game;
mod grenades;
mod hud;
mod humanoid;
mod maps;
mod menu;
mod nav;
mod pickups;
mod player;
mod settings;
mod textures;
mod viewmodel;
mod weapons;
mod wheel;
mod world;
mod zombies;

use bevy::diagnostic::FrameTimeDiagnosticsPlugin;
use bevy::prelude::*;
use bevy::render::view::screenshot::{save_to_disk, Screenshot};
use bevy::window::{MonitorSelection, PresentMode, PrimaryWindow, WindowMode};
use game::AppState;
use settings::{GameMode, Settings};

#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
enum Phase {
    Pre,
    Act,
    World,
    Resolve,
    Visual,
}

/// Scripted run used for automated screenshots: `--auto [map] [zombies]`.
#[derive(Resource)]
struct AutoTest {
    t: f32,
    step: usize,
    dir: String,
    over: f32,
    over_shot: bool,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut settings = Settings::load();
    let auto = args.iter().any(|a| a == "--auto");
    let menu_shot = args.iter().any(|a| a == "--menu-shot");
    if auto {
        if let Some(m) = args.iter().find_map(|a| a.strip_prefix("--map=")) {
            settings.map = maps::MapId::from_key(m);
        }
        if args.iter().any(|a| a == "--zombies") {
            settings.mode = GameMode::Zombies;
        } else {
            settings.mode = GameMode::Deathmatch;
        }
        if let Some(q) = args.iter().find_map(|a| a.strip_prefix("--tex=")) {
            settings.texture_quality = q.parse().unwrap_or(1);
        }
    }
    let shot_dir = args.iter().find_map(|a| a.strip_prefix("--shots=")).unwrap_or("shots").to_string();

    let present_mode = if settings.vsync { PresentMode::AutoVsync } else { PresentMode::AutoNoVsync };
    let mode = if settings.fullscreen { WindowMode::BorderlessFullscreen(MonitorSelection::Current) } else { WindowMode::Windowed };

    let mut app = App::new();
    app.add_plugins(DefaultPlugins.set(WindowPlugin {
        primary_window: Some(Window { title: "de_dead".into(), present_mode, mode, ..default() }),
        ..default()
    }))
    .add_plugins(FrameTimeDiagnosticsPlugin::default())
    .insert_resource(ClearColor(Color::BLACK))
    .insert_resource(settings)
    .init_state::<AppState>()
    .add_message::<game::Damage>()
    .add_message::<game::Killed>()
    .init_resource::<menu::Page>()
    .init_resource::<menu::MenuDirty>()
    .init_resource::<flow::RematchRequested>()
    .init_resource::<flow::LoadingFrames>()
    .init_resource::<textures::TextureCache>()
    .init_resource::<world::MaterialCache>()
    .init_resource::<audio::Sounds>()
    .init_resource::<game::Actors>()
    .init_resource::<game::Smokes>()
    .init_resource::<game::Fires>()
    .init_resource::<game::Noises>()
    .init_resource::<effects::DecalQueue>()
    .init_resource::<effects::Shake>()
    .init_resource::<wheel::WheelState>()
    .init_resource::<player::TestInput>()
    .init_resource::<collision::CollisionWorld>()
    .init_resource::<nav::NavGrid>()
    .add_systems(
        Startup,
        (
            setup_fonts,
            audio::build_sounds,
            humanoid::init_body_assets,
            viewmodel::init_gun_assets,
            effects::init_fx,
            pickups::init_pickup_assets,
            hud::init_hud_assets,
        ),
    )
    .add_systems(PostStartup, grenades::init_grenade_assets)
    // menu
    .add_systems(OnEnter(AppState::Menu), (flow::cleanup_match, menu::spawn_menu_camera, player::release_cursor, flow::release_on_menu))
    .add_systems(OnEnter(AppState::Loading), (menu::spawn_menu_camera, flow::enter_loading))
    .add_systems(Update, flow::do_loading.run_if(in_state(AppState::Loading)))
    .add_systems(OnEnter(AppState::Playing), (menu::despawn_menu_camera, player::grab_cursor, hud::spawn_hud))
    .add_systems(OnExit(AppState::Playing), (player::release_cursor, wheel::close_wheel_on_exit))
    .add_systems(Update, (menu::rebuild_menu, hud::hud_visibility, menu::menu_interact, menu::menu_keys, apply_window_settings))
    .configure_sets(Update, (Phase::Pre, Phase::Act, Phase::World, Phase::Resolve, Phase::Visual).chain().run_if(in_state(AppState::Playing)))
    .add_systems(Update, (game::snapshot_actors, game::age_noises, game::age_feed).in_set(Phase::Pre))
    .add_systems(
        Update,
        (
            wheel::wheel_input,
            player::player_look,
            player::player_move,
            player::player_weapons,
            bots::bot_perception,
            bots::bot_act,
            (zombies::zombie_spawner, zombies::zombie_ai, zombies::zombie_unlocks).run_if(resource_exists::<zombies::Waves>),
        )
            .chain()
            .in_set(Phase::Act),
    )
    .add_systems(Update, (grenades::update_grenades, grenades::update_smoke, grenades::update_fire, pickups::update_pickups).chain().in_set(Phase::World))
    .add_systems(Update, (game::apply_damage, flow::on_killed, flow::respawns, flow::match_clock).chain().in_set(Phase::Resolve))
    .add_systems(
        Update,
        (
            humanoid::animate_rigs,
            player::update_viewmodel,
            effects::update_particles,
            effects::update_tracers,
            effects::update_flash_lights,
            effects::snow_system,
            player::decay_shake,
            hud::update_hud,
            wheel::wheel_ui,
        )
            .in_set(Phase::Visual),
    );

    if auto || menu_shot {
        let _ = std::fs::create_dir_all(&shot_dir);
        app.insert_resource(AutoTest { t: 0.0, step: 0, dir: shot_dir, over: 0.0, over_shot: false });
        if auto {
            app.add_systems(Startup, |mut next: ResMut<NextState<AppState>>| next.set(AppState::Loading));
            app.add_systems(Update, auto_script);
        } else {
            app.add_systems(Update, menu_script);
        }
    }
    app.run();
}

pub static BOLD_FONT: std::sync::OnceLock<Handle<Font>> = std::sync::OnceLock::new();

/// Replace Bevy's ASCII-only default font with Barlow Condensed (OFL), embedded in the binary.
fn setup_fonts(mut fonts: ResMut<Assets<Font>>) {
    let regular = Font::from_bytes(include_bytes!("../assets/fonts/BarlowCondensed-Medium.ttf").to_vec());
    let _ = fonts.insert(AssetId::default(), regular);
    let bold = fonts.add(Font::from_bytes(include_bytes!("../assets/fonts/BarlowCondensed-Bold.ttf").to_vec()));
    let _ = BOLD_FONT.set(bold);
}

/// Bold font handle for titles.
pub fn bold() -> Handle<Font> {
    BOLD_FONT.get().cloned().unwrap_or_default()
}

fn apply_window_settings(settings: Res<Settings>, mut q: Query<&mut Window, With<PrimaryWindow>>) {
    if !settings.is_changed() {
        return;
    }
    if let Ok(mut w) = q.single_mut() {
        let mode = if settings.fullscreen { WindowMode::BorderlessFullscreen(MonitorSelection::Current) } else { WindowMode::Windowed };
        if w.mode != mode {
            w.mode = mode;
        }
        let pm = if settings.vsync { PresentMode::AutoVsync } else { PresentMode::AutoNoVsync };
        if w.present_mode != pm {
            w.present_mode = pm;
        }
    }
}

fn shot(commands: &mut Commands, dir: &str, name: &str) {
    let path = format!("{dir}/{name}.png");
    info!("screenshot -> {path}");
    commands.spawn(Screenshot::primary_window()).observe(save_to_disk(path));
}

fn menu_script(mut commands: Commands, time: Res<Time<Real>>, mut a: ResMut<AutoTest>, mut page: ResMut<menu::Page>, mut exit: MessageWriter<AppExit>) {
    a.t += time.delta_secs();
    let steps: [(f32, u8); 5] = [(1.5, 0), (2.0, 1), (3.0, 2), (3.5, 3), (4.5, 4)];
    while a.step < steps.len() && a.t >= steps[a.step].0 {
        let dir = a.dir.clone();
        match steps[a.step].1 {
            0 => shot(&mut commands, &dir, "menu_main"),
            1 => *page = menu::Page::Play,
            2 => shot(&mut commands, &dir, "menu_play"),
            3 => *page = menu::Page::Options,
            _ => {
                shot(&mut commands, &dir, "menu_options");
            }
        }
        a.step += 1;
    }
    if a.t > 5.5 {
        exit.write(AppExit::Success);
    }
}

#[allow(clippy::too_many_arguments)]
fn auto_script(
    mut commands: Commands,
    time: Res<Time>,
    state: Res<State<AppState>>,
    mut a: ResMut<AutoTest>,
    ga: Option<Res<grenades::GrenadeAssets>>,
    mut players: Query<(Entity, &Transform, &mut game::Mover, &mut player::Player)>,
    mut wheel_state: ResMut<wheel::WheelState>,
    mut exit: MessageWriter<AppExit>,
    settings: Res<Settings>,
    mut test: ResMut<player::TestInput>,
) {
    if matches!(state.get(), AppState::MatchOver) {
        // the match ended before the script did (e.g. the player died): grab it and leave
        a.over += time.delta_secs();
        if a.over > 1.5 && !a.over_shot {
            a.over_shot = true;
            shot(&mut commands, &a.dir.clone(), "z_over");
        }
        if a.over > 3.0 {
            exit.write(AppExit::Success);
        }
        return;
    }
    if *state.get() != AppState::Playing {
        return;
    }
    a.t += time.delta_secs();
    let zombies = settings.mode == GameMode::Zombies;
    let Ok((pe, pt, mut mv, mut p)) = players.single_mut() else { return };
    let _ = &mut p;
    // timeline: (seconds, action)
    let steps: &[(f32, u8)] = if zombies { &[(6.0, 0), (24.0, 1), (36.0, 2), (37.0, 9)] } else { &[(4.0, 0), (5.0, 3), (5.3, 4), (6.5, 5), (9.5, 1), (10.0, 6), (10.3, 10), (11.0, 2), (11.5, 7), (13.0, 8), (14.5, 11), (16.0, 9)] };
    while a.step < steps.len() && a.t >= steps[a.step].0 {
        let dir = a.dir.clone();
        let fwd = mv.forward();
        let eye = pt.translation + Vec3::Y * game::EYE_HEIGHT;
        match steps[a.step].1 {
            0 => shot(&mut commands, &dir, "a_start"),
            1 => shot(&mut commands, &dir, "b_mid"),
            2 => shot(&mut commands, &dir, "c_late"),
            3 => {
                if let Some(ga) = &ga {
                    grenades::throw(&mut commands, ga, grenades::GrenadeKind::Smoke, eye + fwd, fwd * 9.0 + Vec3::Y * 3.0, Some(pe));
                }
            }
            4 => {
                if let Some(ga) = &ga {
                    let side = Vec3::new(-fwd.z, 0.0, fwd.x);
                    grenades::throw(&mut commands, ga, grenades::GrenadeKind::Molotov, eye + fwd, (fwd + side * 0.5) * 7.0 + Vec3::Y * 2.0, Some(pe));
                }
            }
            5 => {
                mv.pitch = -0.05;
            }
            6 => {
                // hold the weapon wheel open, pointing at the sniper slice
                wheel_state.force = true;
            }
            7 => {
                wheel_state.force = false;
                p.equip_id(weapons::WeaponId::Halcon);
            }
            8 => {
                test.ads = true;
            }
            10 => {
                wheel_state.cursor = Vec2::new(150.0, -150.0);
            }
            11 => shot(&mut commands, &dir, "d_scope"),
            _ => {
                exit.write(AppExit::Success);
            }
        }
        a.step += 1;
    }
}
