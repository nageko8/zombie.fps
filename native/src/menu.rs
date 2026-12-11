//! Main menu, match setup, options, pause and end-of-match screens. Buttons use a
//! small hit-test on computed UI rects, so they work with mouse and keyboard.

use crate::audio::{Sfx, Sounds};
use crate::game::{AppState, Combatant, Match};
use crate::maps::MapId;
use crate::settings::{GameMode, Settings, DIFFICULTY_NAMES, SHADOW_NAMES, TEXTURE_NAMES};
use bevy::app::AppExit;
use bevy::prelude::*;
use bevy::ui::UiGlobalTransform;
use bevy::window::PrimaryWindow;

#[derive(Resource, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Page {
    #[default]
    Main,
    Play,
    Options,
    Controls,
    Pause,
    PauseOptions,
    Over,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Opt {
    Mode,
    Map,
    Bots,
    Difficulty,
    FragLimit,
    TimeLimit,
    Sensitivity,
    Fov,
    InvertY,
    Volume,
    Textures,
    Shadows,
    Msaa,
    Bloom,
    Fullscreen,
    Vsync,
    ShowFps,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action {
    Go(Page),
    Start,
    Resume,
    ToMenu,
    Rematch,
    Quit,
    Adjust(Opt, i32),
}

#[derive(Component)]
pub struct MenuButton(pub Action);

#[derive(Component)]
pub struct MenuRoot;

#[derive(Component)]
pub struct MenuCamera;

#[derive(Resource, Default)]
pub struct MenuDirty(pub bool);

const GOLD: Color = Color::srgb(1.0, 0.8, 0.35);
const BTN: Color = Color::srgba(0.1, 0.1, 0.12, 0.85);
const BTN_HOT: Color = Color::srgba(0.85, 0.6, 0.2, 0.95);

fn label(s: impl Into<String>, size: f32, color: Color) -> (Text, TextFont, TextColor) {
    let font = if size >= 26.0 { crate::bold().into() } else { default() };
    (Text::new(s.into()), TextFont { font, font_size: size.into(), ..default() }, TextColor(color))
}

/// Score table as aligned columns (names, kills, deaths).
pub fn score_table(p: &mut ChildSpawnerCommands, rows: &[(String, i32, i32, bool)]) {
    let mut names = String::from("JUGADOR\n");
    let mut kills = String::from("BAJAS\n");
    let mut deaths = String::from("MUERTES\n");
    for (i, r) in rows.iter().enumerate() {
        names.push_str(&format!("{}. {}{}\n", i + 1, r.0, if r.3 { "  «" } else { "" }));
        kills.push_str(&format!("{}\n", r.1));
        deaths.push_str(&format!("{}\n", r.2));
    }
    p.spawn((
        Node { flex_direction: FlexDirection::Row, padding: UiRect::all(Val::Px(18.0)), border_radius: BorderRadius::all(Val::Px(8.0)), column_gap: Val::Px(30.0), ..default() },
        BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.5)),
    ))
    .with_children(|r| {
        r.spawn((label(names, 20.0, Color::WHITE), Node { width: Val::Px(260.0), ..default() }));
        r.spawn((label(kills, 20.0, GOLD), Node { width: Val::Px(70.0), ..default() }, TextLayout::justify(Justify::Right)));
        r.spawn((label(deaths, 20.0, Color::WHITE), Node { width: Val::Px(90.0), ..default() }, TextLayout::justify(Justify::Right)));
    });
}

fn button(p: &mut ChildSpawnerCommands, text: &str, action: Action, width: f32) {
    p.spawn((
        Node {
            width: Val::Px(width),
            height: Val::Px(46.0),
            justify_content: JustifyContent::Center,
            align_items: AlignItems::Center,
            border: UiRect::all(Val::Px(1.0)),
            border_radius: BorderRadius::all(Val::Px(6.0)),
            ..default()
        },
        BackgroundColor(BTN),
        BorderColor::all(Color::srgba(1.0, 1.0, 1.0, 0.12)),
        MenuButton(action),
    ))
    .with_children(|b| {
        b.spawn(label(text, 19.0, Color::WHITE));
    });
}

fn small_btn(p: &mut ChildSpawnerCommands, text: &str, action: Action) {
    p.spawn((
        Node {
            width: Val::Px(38.0),
            height: Val::Px(30.0),
            justify_content: JustifyContent::Center,
            align_items: AlignItems::Center,
            border_radius: BorderRadius::all(Val::Px(5.0)),
            ..default()
        },
        BackgroundColor(BTN),
        MenuButton(action),
    ))
    .with_children(|b| {
        b.spawn(label(text, 18.0, Color::WHITE));
    });
}

fn option_row(p: &mut ChildSpawnerCommands, name: &str, value: String, opt: Opt) {
    p.spawn(Node {
        width: Val::Px(620.0),
        height: Val::Px(36.0),
        flex_direction: FlexDirection::Row,
        align_items: AlignItems::Center,
        justify_content: JustifyContent::SpaceBetween,
        padding: UiRect::horizontal(Val::Px(14.0)),
        ..default()
    })
    .with_children(|r| {
        r.spawn(label(name, 18.0, Color::srgba(1.0, 1.0, 1.0, 0.85)));
        r.spawn(Node { flex_direction: FlexDirection::Row, align_items: AlignItems::Center, column_gap: Val::Px(10.0), ..default() }).with_children(|c| {
            small_btn(c, "<", Action::Adjust(opt, -1));
            c.spawn((label(value, 18.0, GOLD), Node { width: Val::Px(230.0), justify_content: JustifyContent::Center, ..default() }, TextLayout::justify(Justify::Center)));
            small_btn(c, ">", Action::Adjust(opt, 1));
        });
    });
}

fn yes_no(b: bool) -> String {
    if b { "Sí".into() } else { "No".into() }
}

pub fn spawn_menu_camera(mut commands: Commands, q: Query<(), With<MenuCamera>>) {
    if q.is_empty() {
        commands.spawn((Camera2d, Camera { order: 10, ..default() }, MenuCamera));
    }
}

pub fn despawn_menu_camera(mut commands: Commands, q: Query<Entity, With<MenuCamera>>) {
    for e in &q {
        commands.entity(e).despawn();
    }
}

pub fn rebuild_menu(
    mut commands: Commands,
    page: Res<Page>,
    settings: Res<Settings>,
    mut dirty: ResMut<MenuDirty>,
    roots: Query<Entity, With<MenuRoot>>,
    state: Res<State<AppState>>,
    m: Option<Res<Match>>,
    combatants: Query<&Combatant>,
) {
    let in_menu_state = matches!(state.get(), AppState::Menu | AppState::Paused | AppState::MatchOver);
    if !(page.is_changed() || settings.is_changed() || dirty.0 || state.is_changed()) {
        return;
    }
    dirty.0 = false;
    for e in &roots {
        commands.entity(e).despawn();
    }
    if !in_menu_state {
        return;
    }
    let overlay = matches!(*page, Page::Pause | Page::PauseOptions | Page::Over);
    let bg = if overlay { Color::srgba(0.0, 0.0, 0.0, 0.6) } else { Color::srgb(0.07, 0.065, 0.06) };
    let s = settings.clone();
    commands
        .spawn((
            Node {
                width: Val::Percent(100.0),
                height: Val::Percent(100.0),
                position_type: PositionType::Absolute,
                flex_direction: FlexDirection::Column,
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                row_gap: Val::Px(6.0),
                ..default()
            },
            BackgroundColor(bg),
            GlobalZIndex(20),
            MenuRoot,
        ))
        .with_children(|p| {
            match *page {
                Page::Main => {
                    p.spawn((label("DE_DEAD", 92.0, GOLD), TextShadow { offset: Vec2::new(4.0, 4.0), color: Color::srgba(0.0, 0.0, 0.0, 0.7) }));
                    p.spawn((label("Edición nativa para Linux", 20.0, Color::srgba(1.0, 1.0, 1.0, 0.6)), Node { margin: UiRect::bottom(Val::Px(36.0)), ..default() }));
                    button(p, "JUGAR", Action::Go(Page::Play), 320.0);
                    button(p, "OPCIONES", Action::Go(Page::Options), 320.0);
                    button(p, "CONTROLES", Action::Go(Page::Controls), 320.0);
                    button(p, "SALIR", Action::Quit, 320.0);
                }
                Page::Play => {
                    p.spawn((label("NUEVA PARTIDA", 40.0, GOLD), Node { margin: UiRect::bottom(Val::Px(18.0)), ..default() }));
                    option_row(p, "Modo", s.mode.name().into(), Opt::Mode);
                    option_row(p, "Mapa", s.map.name().into(), Opt::Map);
                    p.spawn((label(s.map.blurb(), 15.0, Color::srgba(1.0, 1.0, 1.0, 0.55)), Node { margin: UiRect::bottom(Val::Px(8.0)), ..default() }));
                    if s.mode == GameMode::Deathmatch {
                        option_row(p, "Bots", s.bots.to_string(), Opt::Bots);
                        option_row(p, "Dificultad de los bots", DIFFICULTY_NAMES[s.difficulty as usize].into(), Opt::Difficulty);
                        option_row(p, "Límite de bajas", s.frag_limit.to_string(), Opt::FragLimit);
                        option_row(p, "Límite de tiempo", format!("{} min", s.time_limit), Opt::TimeLimit);
                    } else {
                        p.spawn(label("Sobrevive a oleadas cada vez más duras.\nDesbloquea armas sumando puntos.", 17.0, Color::srgba(1.0, 1.0, 1.0, 0.7)));
                    }
                    p.spawn(Node { flex_direction: FlexDirection::Row, column_gap: Val::Px(16.0), margin: UiRect::top(Val::Px(24.0)), ..default() }).with_children(|r| {
                        button(r, "VOLVER", Action::Go(Page::Main), 200.0);
                        button(r, "EMPEZAR", Action::Start, 260.0);
                    });
                }
                Page::Options | Page::PauseOptions => {
                    p.spawn((label("OPCIONES", 40.0, GOLD), Node { margin: UiRect::bottom(Val::Px(12.0)), ..default() }));
                    p.spawn(label("Controles", 16.0, Color::srgba(1.0, 1.0, 1.0, 0.5)));
                    option_row(p, "Sensibilidad del ratón", format!("{:.2}", s.sensitivity), Opt::Sensitivity);
                    option_row(p, "Campo de visión", format!("{:.0}°", s.fov), Opt::Fov);
                    option_row(p, "Invertir eje Y", yes_no(s.invert_y), Opt::InvertY);
                    option_row(p, "Volumen", format!("{:.0}%", s.volume * 100.0), Opt::Volume);
                    p.spawn((label("Gráficos", 16.0, Color::srgba(1.0, 1.0, 1.0, 0.5)), Node { margin: UiRect::top(Val::Px(8.0)), ..default() }));
                    option_row(p, "Calidad de texturas", TEXTURE_NAMES[s.texture_quality as usize].into(), Opt::Textures);
                    option_row(p, "Sombras", SHADOW_NAMES[s.shadows as usize].into(), Opt::Shadows);
                    option_row(p, "Antialiasing (MSAA 4x)", yes_no(s.msaa), Opt::Msaa);
                    option_row(p, "Resplandor (bloom)", yes_no(s.bloom), Opt::Bloom);
                    option_row(p, "Pantalla completa", yes_no(s.fullscreen), Opt::Fullscreen);
                    option_row(p, "Sincronización vertical", yes_no(s.vsync), Opt::Vsync);
                    option_row(p, "Mostrar FPS", yes_no(s.show_fps), Opt::ShowFps);
                    if *page == Page::PauseOptions {
                        p.spawn(label("Texturas, sombras, MSAA y bloom se aplican en la próxima partida.", 14.0, Color::srgba(1.0, 1.0, 1.0, 0.5)));
                    }
                    let back = if *page == Page::PauseOptions { Page::Pause } else { Page::Main };
                    p.spawn(Node { margin: UiRect::top(Val::Px(16.0)), ..default() }).with_children(|r| button(r, "VOLVER", Action::Go(back), 240.0));
                }
                Page::Controls => {
                    p.spawn((label("CONTROLES", 40.0, GOLD), Node { margin: UiRect::bottom(Val::Px(12.0)), ..default() }));
                    let rows = [
                        ("WASD", "Moverse"),
                        ("Ratón", "Mirar"),
                        ("Clic izquierdo", "Disparar / lanzar granada"),
                        ("Clic derecho", "Apuntar / lanzamiento corto / ataque fuerte"),
                        ("Espacio", "Saltar"),
                        ("Shift", "Correr"),
                        ("Ctrl o C", "Agacharse"),
                        ("Alt", "Andar en silencio"),
                        ("R", "Recargar"),
                        ("Q (mantener) / rueda central", "Rueda de armas (cámara lenta)"),
                        ("Rueda del ratón", "Cambiar de arma"),
                        ("1 / 2 / 3 / 4", "Principal / pistola / cuchillo / granadas"),
                        ("G / F", "Humo / molotov rápido"),
                        ("X", "Arma anterior"),
                        ("Tab", "Clasificación"),
                        ("Esc", "Pausa"),
                    ];
                    for (k, v) in rows {
                        p.spawn(Node { width: Val::Px(640.0), flex_direction: FlexDirection::Row, justify_content: JustifyContent::SpaceBetween, ..default() }).with_children(|r| {
                            r.spawn(label(k, 17.0, GOLD));
                            r.spawn(label(v, 17.0, Color::WHITE));
                        });
                    }
                    p.spawn(Node { margin: UiRect::top(Val::Px(16.0)), ..default() }).with_children(|r| button(r, "VOLVER", Action::Go(Page::Main), 240.0));
                }
                Page::Pause => {
                    p.spawn((label("PAUSA", 56.0, GOLD), Node { margin: UiRect::bottom(Val::Px(24.0)), ..default() }));
                    button(p, "CONTINUAR", Action::Resume, 320.0);
                    button(p, "OPCIONES", Action::Go(Page::PauseOptions), 320.0);
                    button(p, "REINICIAR PARTIDA", Action::Rematch, 320.0);
                    button(p, "SALIR AL MENÚ", Action::ToMenu, 320.0);
                }
                Page::Over => {
                    let (title, sub) = match &m {
                        Some(m) if m.mode == GameMode::Zombies => (
                            "HAS CAÍDO".to_string(),
                            format!("Oleada alcanzada: {}   ·   Puntos: {}   ·   Récord: {}", m.wave, m.score, m.best_score.max(m.score)),
                        ),
                        Some(m) => ("FIN DE LA PARTIDA".to_string(), format!("Ganador: {}", m.winner)),
                        None => ("FIN".to_string(), String::new()),
                    };
                    p.spawn(label(title, 56.0, GOLD));
                    p.spawn((label(sub, 22.0, Color::WHITE), Node { margin: UiRect::bottom(Val::Px(16.0)), ..default() }));
                    if m.as_ref().is_some_and(|m| m.mode == GameMode::Deathmatch) {
                        let mut rows: Vec<(String, i32, i32, bool)> = combatants.iter().map(|c| (c.name.clone(), c.kills, c.deaths, c.is_player)).collect();
                        rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.2.cmp(&b.2)));
                        score_table(p, &rows);
                    }
                    p.spawn(Node { flex_direction: FlexDirection::Row, column_gap: Val::Px(16.0), margin: UiRect::top(Val::Px(20.0)), ..default() }).with_children(|r| {
                        button(r, "MENÚ PRINCIPAL", Action::ToMenu, 260.0);
                        button(r, "REVANCHA", Action::Rematch, 260.0);
                    });
                }
            }
        });
}

fn cycle<T: Copy + PartialEq>(list: &[T], cur: T, d: i32) -> T {
    let i = list.iter().position(|x| *x == cur).unwrap_or(0) as i32;
    list[((i + d).rem_euclid(list.len() as i32)) as usize]
}

fn adjust(s: &mut Settings, opt: Opt, d: i32) {
    match opt {
        Opt::Mode => s.mode = if s.mode == GameMode::Deathmatch { GameMode::Zombies } else { GameMode::Deathmatch },
        Opt::Map => s.map = cycle(&MapId::ALL, s.map, d),
        Opt::Bots => s.bots = (s.bots as i32 + d).clamp(1, 15) as u32,
        Opt::Difficulty => s.difficulty = (s.difficulty as i32 + d).clamp(0, 3) as u8,
        Opt::FragLimit => s.frag_limit = (s.frag_limit as i32 + d * 5).clamp(5, 100) as u32,
        Opt::TimeLimit => s.time_limit = (s.time_limit as i32 + d).clamp(2, 30) as u32,
        Opt::Sensitivity => s.sensitivity = ((s.sensitivity + d as f32 * 0.05) * 100.0).round().clamp(5.0, 500.0) / 100.0,
        Opt::Fov => s.fov = (s.fov + d as f32 * 5.0).clamp(60.0, 110.0),
        Opt::InvertY => s.invert_y = !s.invert_y,
        Opt::Volume => s.volume = ((s.volume + d as f32 * 0.1) * 10.0).round().clamp(0.0, 10.0) / 10.0,
        Opt::Textures => s.texture_quality = (s.texture_quality as i32 + d).clamp(0, 3) as u8,
        Opt::Shadows => s.shadows = (s.shadows as i32 + d).clamp(0, 2) as u8,
        Opt::Msaa => s.msaa = !s.msaa,
        Opt::Bloom => s.bloom = !s.bloom,
        Opt::Fullscreen => s.fullscreen = !s.fullscreen,
        Opt::Vsync => s.vsync = !s.vsync,
        Opt::ShowFps => s.show_fps = !s.show_fps,
    }
}

#[allow(clippy::too_many_arguments)]
pub fn menu_interact(
    mut commands: Commands,
    mouse: Res<ButtonInput<MouseButton>>,
    window: Query<&Window, With<PrimaryWindow>>,
    mut buttons: Query<(&MenuButton, &ComputedNode, &UiGlobalTransform, &mut BackgroundColor)>,
    mut page: ResMut<Page>,
    mut settings: ResMut<Settings>,
    mut next: ResMut<NextState<AppState>>,
    mut exit: MessageWriter<AppExit>,
    sounds: Res<Sounds>,
    mut rematch: ResMut<crate::flow::RematchRequested>,
) {
    let Ok(win) = window.single() else { return };
    let cursor = win.physical_cursor_position();
    let mut clicked: Option<Action> = None;
    for (b, node, gt, mut bg) in &mut buttons {
        let center = gt.translation;
        let half = node.size * 0.5;
        let hot = cursor.is_some_and(|c| (c.x - center.x).abs() <= half.x && (c.y - center.y).abs() <= half.y);
        bg.0 = if hot { BTN_HOT } else { BTN };
        if hot && mouse.just_pressed(MouseButton::Left) {
            clicked = Some(b.0);
        }
    }
    let Some(action) = clicked else { return };
    sounds.play(&mut commands, Sfx::Click, settings.volume * 0.6);
    match action {
        Action::Go(p) => *page = p,
        Action::Start => {
            settings.save();
            next.set(AppState::Loading);
        }
        Action::Resume => next.set(AppState::Playing),
        Action::ToMenu => {
            *page = Page::Main;
            next.set(AppState::Menu);
        }
        Action::Rematch => {
            rematch.0 = true;
            next.set(AppState::Menu);
        }
        Action::Quit => {
            exit.write(AppExit::Success);
        }
        Action::Adjust(o, d) => {
            adjust(&mut settings, o, d);
            settings.save();
        }
    }
}

/// Esc toggles pause; Esc in sub-pages goes back.
pub fn menu_keys(keys: Res<ButtonInput<KeyCode>>, state: Res<State<AppState>>, mut next: ResMut<NextState<AppState>>, mut page: ResMut<Page>) {
    if !keys.just_pressed(KeyCode::Escape) {
        return;
    }
    match (state.get(), *page) {
        (AppState::Playing, _) => {
            *page = Page::Pause;
            next.set(AppState::Paused);
        }
        (AppState::Paused, Page::PauseOptions) => *page = Page::Pause,
        (AppState::Paused, _) => next.set(AppState::Playing),
        (AppState::Menu, Page::Main) => {}
        (AppState::Menu, _) => *page = Page::Main,
        _ => {}
    }
}
