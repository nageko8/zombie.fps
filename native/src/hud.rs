//! In-game HUD built with Bevy UI: crosshair, hit markers, health/armour, ammo,
//! kill feed, match info, announcements, damage vignette, scope and scoreboard.

use crate::bots::Bot;
use crate::game::{AppState, Combatant, InMatch, Match, Mover};
use crate::player::Player;
use crate::settings::{GameMode, Settings};
use crate::weapons::{def, Category, WeaponId};
use crate::zombies::Waves;
use bevy::diagnostic::{DiagnosticsStore, FrameTimeDiagnosticsPlugin};
use bevy::prelude::*;
use bevy::ui::UiTransform;

#[derive(Component)]
pub struct HudRoot;
#[derive(Component)]
pub struct CrossBar(u8);
#[derive(Component, Clone, Copy, PartialEq, Eq)]
pub enum HudText {
    Health,
    Armor,
    Ammo,
    Weapon,
    Nades,
    Top,
    SubTop,
    Feed,
    Center,
    Respawn,
    ScoreNames,
    ScoreKills,
    ScoreDeaths,
    ScoreFooter,
    Fps,
    Kill,
}
#[derive(Component, Clone, Copy, PartialEq, Eq)]
pub enum HudVis {
    Cross,
    Hit,
    Scope,
    Scoreboard,
}
#[derive(Component, Clone, Copy, PartialEq, Eq)]
pub enum HudFill {
    Health,
    Armor,
}
#[derive(Component)]
pub struct HitBar;
#[derive(Component)]
pub struct Vignette;

#[derive(Resource)]
pub struct HudAssets {
    pub scope: Handle<Image>,
    pub vignette: Handle<Image>,
}

pub fn init_hud_assets(mut commands: Commands, mut images: ResMut<Assets<Image>>) {
    // scope: transparent disc with crosshair lines and a black surround
    let n = 512u32;
    let mut d = Vec::with_capacity((n * n * 4) as usize);
    for y in 0..n {
        for x in 0..n {
            let u = (x as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let r = (u * u + v * v).sqrt();
            let mut a = ((r - 0.97) / 0.02).clamp(0.0, 1.0);
            let line = (u.abs() < 0.0035 && v.abs() < 0.97) || (v.abs() < 0.0035 && u.abs() < 0.97);
            let thick = (u.abs() < 0.012 && v.abs() > 0.45 && v.abs() < 0.97) || (v.abs() < 0.012 && u.abs() > 0.45 && u.abs() < 0.97);
            if line || thick {
                a = 1.0;
            }
            // subtle lens darkening toward the edge
            if !line && !thick && r < 0.97 {
                a = a.max(((r - 0.75) / 0.22).clamp(0.0, 1.0) * 0.35);
            }
            d.extend_from_slice(&[0, 0, 0, (a * 255.0) as u8]);
        }
    }
    // soft radial vignette (white, tinted at runtime)
    let vn = 256u32;
    let mut vd = Vec::with_capacity((vn * vn * 4) as usize);
    for y in 0..vn {
        for x in 0..vn {
            let u = (x as f32 + 0.5) / vn as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / vn as f32 * 2.0 - 1.0;
            let t = (((u * u + v * v).sqrt() - 0.5) / 0.9).clamp(0.0, 1.0);
            let a = t * t * (3.0 - 2.0 * t);
            vd.extend_from_slice(&[255, 255, 255, (a * 255.0) as u8]);
        }
    }
    commands.insert_resource(HudAssets {
        scope: images.add(crate::textures::make_plain_image(d, n, n)),
        vignette: images.add(crate::textures::make_plain_image(vd, vn, vn)),
    });
}

fn text(s: &str, size: f32, color: Color) -> (Text, TextFont, TextColor) {
    let font = if size >= 24.0 { crate::bold().into() } else { default() };
    (Text::new(s), TextFont { font, font_size: size.into(), ..default() }, TextColor(color))
}

fn shadowed() -> TextShadow {
    TextShadow { offset: Vec2::new(1.5, 1.5), color: Color::srgba(0.0, 0.0, 0.0, 0.8) }
}

pub fn spawn_hud(mut commands: Commands, existing: Query<(), With<HudRoot>>, assets: Res<HudAssets>) {
    if !existing.is_empty() {
        return;
    }
    let root = commands
        .spawn((
            Node { width: Val::Percent(100.0), height: Val::Percent(100.0), position_type: PositionType::Absolute, ..default() },
            HudRoot,
            InMatch,
        ))
        .id();
    let white = Color::srgb(0.95, 0.95, 0.92);

    // damage vignette
    let vig = commands
        .spawn((
            Node { width: Val::Percent(100.0), height: Val::Percent(100.0), left: Val::Px(0.0), top: Val::Px(0.0), position_type: PositionType::Absolute, ..default() },
            ImageNode { image: assets.vignette.clone(), color: Color::srgba(0.6, 0.0, 0.0, 0.0), image_mode: bevy::ui::widget::NodeImageMode::Stretch, ..default() },
            BackgroundColor(Color::srgba(0.5, 0.0, 0.0, 0.0)),
            Vignette,
        ))
        .id();
    commands.entity(root).add_child(vig);

    // scope overlay: centred square image with black side bars
    let scope = commands
        .spawn((
            Node {
                width: Val::Percent(100.0),
                height: Val::Percent(100.0),
                position_type: PositionType::Absolute,
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                ..default()
            },
            Visibility::Hidden,
            HudVis::Scope,
        ))
        .with_children(|p| {
            p.spawn((Node { flex_grow: 1.0, height: Val::Percent(100.0), ..default() }, BackgroundColor(Color::BLACK)));
            p.spawn((Node { height: Val::Percent(100.0), aspect_ratio: Some(1.0), ..default() }, ImageNode::new(assets.scope.clone())));
            p.spawn((Node { flex_grow: 1.0, height: Val::Percent(100.0), ..default() }, BackgroundColor(Color::BLACK)));
        })
        .id();
    commands.entity(root).add_child(scope);

    // crosshair
    let cross = commands
        .spawn(Node { position_type: PositionType::Absolute, left: Val::Percent(50.0), top: Val::Percent(50.0), width: Val::Px(0.0), height: Val::Px(0.0), ..default() })
        .with_children(|p| {
            for i in 0..4u8 {
                p.spawn((
                    Node { position_type: PositionType::Absolute, width: Val::Px(2.0), height: Val::Px(8.0), ..default() },
                    BackgroundColor(Color::srgba(0.6, 1.0, 0.6, 0.9)),
                    Outline { width: Val::Px(1.0), offset: Val::Px(0.0), color: Color::srgba(0.0, 0.0, 0.0, 0.6) },
                    CrossBar(i),
                    HudVis::Cross,
                ));
            }
            p.spawn((
                Node { position_type: PositionType::Absolute, left: Val::Px(-1.0), top: Val::Px(-1.0), width: Val::Px(2.0), height: Val::Px(2.0), ..default() },
                BackgroundColor(Color::srgba(0.6, 1.0, 0.6, 0.9)),
                CrossBar(4),
                HudVis::Cross,
            ));
            for (i, ang) in [45.0f32, 135.0, 225.0, 315.0].iter().enumerate() {
                let a = ang.to_radians();
                let r = 12.0;
                p.spawn((
                    Node {
                        position_type: PositionType::Absolute,
                        left: Val::Px(a.sin() * r - 1.5),
                        top: Val::Px(-a.cos() * r - 6.0),
                        width: Val::Px(3.0),
                        height: Val::Px(12.0),
                        ..default()
                    },
                    UiTransform { rotation: Rot2::radians(-a), ..default() },
                    BackgroundColor(Color::WHITE),
                    Visibility::Hidden,
                    HitBar,
                    HudVis::Hit,
                    Name::new(format!("hit{i}")),
                ));
            }
        })
        .id();
    commands.entity(root).add_child(cross);

    // bottom-left: health & armour
    let bl = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                left: Val::Px(28.0),
                bottom: Val::Px(24.0),
                flex_direction: FlexDirection::Column,
                row_gap: Val::Px(6.0),
                padding: UiRect::all(Val::Px(12.0)),
                border_radius: BorderRadius::all(Val::Px(6.0)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.35)),
        ))
        .with_children(|p| {
            for (label, armor) in [("VIDA", false), ("BLINDAJE", true)] {
                p.spawn(Node { flex_direction: FlexDirection::Row, align_items: AlignItems::Center, column_gap: Val::Px(10.0), ..default() }).with_children(|r| {
                    r.spawn((text(label, 13.0, Color::srgba(1.0, 1.0, 1.0, 0.6)), Node { width: Val::Px(70.0), ..default() }));
                    let mut t = r.spawn((text("100", if armor { 20.0 } else { 30.0 }, white), shadowed(), Node { width: Val::Px(60.0), ..default() }));
                    if armor {
                        t.insert(HudText::Armor);
                    } else {
                        t.insert(HudText::Health);
                    }
                    r.spawn((Node { width: Val::Px(160.0), height: Val::Px(if armor { 6.0 } else { 9.0 }), ..default() }, BackgroundColor(Color::srgba(1.0, 1.0, 1.0, 0.15))))
                        .with_children(|b| {
                            let mut f = b.spawn((
                                Node { width: Val::Percent(100.0), height: Val::Percent(100.0), ..default() },
                                BackgroundColor(if armor { Color::srgb(0.35, 0.6, 1.0) } else { Color::srgb(0.9, 0.95, 0.9) }),
                            ));
                            if armor {
                                f.insert(HudFill::Armor);
                            } else {
                                f.insert(HudFill::Health);
                            }
                        });
                });
            }
        })
        .id();
    commands.entity(root).add_child(bl);

    // bottom-right: weapon & ammo
    let br = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                right: Val::Px(28.0),
                bottom: Val::Px(24.0),
                flex_direction: FlexDirection::Column,
                align_items: AlignItems::FlexEnd,
                padding: UiRect::all(Val::Px(12.0)),
                border_radius: BorderRadius::all(Val::Px(6.0)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.35)),
        ))
        .with_children(|p| {
            p.spawn((text("", 15.0, Color::srgba(1.0, 1.0, 1.0, 0.75)), HudText::Weapon));
            p.spawn((text("30 / 120", 34.0, white), shadowed(), HudText::Ammo));
            p.spawn((text("", 13.0, Color::srgba(1.0, 1.0, 1.0, 0.6)), HudText::Nades));
        })
        .id();
    commands.entity(root).add_child(br);

    // top centre: match info
    let top = commands
        .spawn(Node {
            position_type: PositionType::Absolute,
            top: Val::Px(16.0),
            width: Val::Percent(100.0),
            flex_direction: FlexDirection::Column,
            align_items: AlignItems::Center,
            ..default()
        })
        .with_children(|p| {
            p.spawn((text("", 26.0, white), shadowed(), HudText::Top));
            p.spawn((text("", 15.0, Color::srgba(1.0, 1.0, 1.0, 0.8)), shadowed(), HudText::SubTop));
        })
        .id();
    commands.entity(root).add_child(top);

    // kill feed
    let feed = commands
        .spawn((
            Node { position_type: PositionType::Absolute, right: Val::Px(24.0), top: Val::Px(20.0), ..default() },
            text("", 15.0, white),
            TextLayout::justify(Justify::Right),
            shadowed(),
            HudText::Feed,
        ))
        .id();
    commands.entity(root).add_child(feed);

    // centre announcement & respawn
    let center = commands
        .spawn(Node {
            position_type: PositionType::Absolute,
            top: Val::Percent(28.0),
            width: Val::Percent(100.0),
            flex_direction: FlexDirection::Column,
            align_items: AlignItems::Center,
            row_gap: Val::Px(10.0),
            ..default()
        })
        .with_children(|p| {
            p.spawn((text("", 34.0, Color::srgb(1.0, 0.85, 0.4)), shadowed(), HudText::Center));
            p.spawn((text("", 24.0, white), shadowed(), HudText::Respawn));
            p.spawn((text("", 22.0, Color::srgb(1.0, 0.3, 0.25)), shadowed(), HudText::Kill));
        })
        .id();
    commands.entity(root).add_child(center);

    // FPS
    let fps = commands
        .spawn((Node { position_type: PositionType::Absolute, left: Val::Px(8.0), top: Val::Px(6.0), ..default() }, text("", 13.0, Color::srgb(0.6, 1.0, 0.6)), HudText::Fps))
        .id();
    commands.entity(root).add_child(fps);

    // scoreboard (hidden until Tab)
    let sb = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                left: Val::Percent(25.0),
                width: Val::Percent(50.0),
                top: Val::Percent(14.0),
                padding: UiRect::all(Val::Px(20.0)),
                flex_direction: FlexDirection::Column,
                border_radius: BorderRadius::all(Val::Px(8.0)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.03, 0.04, 0.05, 0.85)),
            Visibility::Hidden,
            HudVis::Scoreboard,
        ))
        .with_children(|p| {
            p.spawn(text("CLASIFICACIÓN", 22.0, Color::srgb(1.0, 0.85, 0.4)));
            p.spawn(Node { flex_direction: FlexDirection::Row, column_gap: Val::Px(30.0), margin: UiRect::top(Val::Px(12.0)), ..default() }).with_children(|r| {
                r.spawn((text("", 19.0, white), HudText::ScoreNames, Node { flex_grow: 1.0, ..default() }));
                r.spawn((text("", 19.0, Color::srgb(1.0, 0.85, 0.4)), HudText::ScoreKills, TextLayout::justify(Justify::Right), Node { width: Val::Px(70.0), ..default() }));
                r.spawn((text("", 19.0, white), HudText::ScoreDeaths, TextLayout::justify(Justify::Right), Node { width: Val::Px(90.0), ..default() }));
            });
            p.spawn((text("", 17.0, Color::srgba(1.0, 1.0, 1.0, 0.7)), HudText::ScoreFooter, Node { margin: UiRect::top(Val::Px(10.0)), ..default() }));
        })
        .id();
    commands.entity(root).add_child(sb);
}

pub fn weapon_icon(id: WeaponId) -> &'static str {
    match def(id).cat {
        Category::Melee => "[cuchillo]",
        Category::Pistol => "[pistola]",
        Category::Smg => "[subfusil]",
        Category::Shotgun => "[escopeta]",
        Category::Rifle => "[fusil]",
        Category::Sniper => "[franco]",
        Category::Heavy => "[pesada]",
        Category::Throwable => match id {
            WeaponId::Molotov => "[fuego]",
            _ => "[granada]",
        },
    }
}

fn mmss(t: f32) -> String {
    let s = t.max(0.0) as i32;
    format!("{}:{:02}", s / 60, s % 60)
}

#[allow(clippy::too_many_arguments)]
pub fn update_hud(
    m: Res<Match>,
    settings: Res<Settings>,
    keys: Res<ButtonInput<KeyCode>>,
    waves: Option<Res<Waves>>,
    diag: Res<DiagnosticsStore>,
    player: Query<(&Player, &Combatant, &Mover)>,
    all: Query<(&Combatant, Option<&Bot>)>,
    mut texts: Query<(&mut Text, &HudText)>,
    mut fills: Query<(&mut Node, &HudFill), Without<CrossBar>>,
    mut cross: Query<(&mut Node, &CrossBar)>,
    mut vis: Query<(&mut Visibility, &HudVis)>,
    mut hit_colors: Query<&mut BackgroundColor, (With<HitBar>, Without<Vignette>)>,
    mut vignette: Query<(&mut ImageNode, &mut BackgroundColor), With<Vignette>>,
) {
    let Ok((p, c, mv)) = player.single() else { return };
    let w = def(p.inv.cur().id);
    let mut out: Vec<(HudText, String)> = Vec::with_capacity(13);
    out.push((HudText::Health, format!("{}", c.health.ceil() as i32)));
    out.push((HudText::Armor, format!("{}", c.armor.ceil() as i32)));
    let slot = p.inv.cur();
    let ammo = match w.cat {
        Category::Melee => "—".to_string(),
        Category::Throwable => format!("x{}", slot.mag),
        _ => {
            if p.reload_t > 0.0 {
                "RECARGANDO".to_string()
            } else {
                format!("{} / {}", slot.mag, slot.reserve)
            }
        }
    };
    out.push((HudText::Ammo, ammo));
    out.push((HudText::Weapon, w.name.to_uppercase()));
    let count = |id| p.inv.slots.iter().find(|s| s.id == id).map(|s| s.mag).unwrap_or(0);
    out.push((HudText::Nades, format!("FRAG {}   HUMO {}   MOLOTOV {}", count(WeaponId::Frag), count(WeaponId::Smoke), count(WeaponId::Molotov))));

    match m.mode {
        GameMode::Deathmatch => {
            let leader = all.iter().max_by_key(|(c, _)| c.kills).map(|(c, _)| (c.name.clone(), c.kills)).unwrap_or_default();
            out.push((HudText::Top, mmss(m.time_left)));
            out.push((HudText::SubTop, format!("Tus bajas: {}  ·  Líder: {} ({})  ·  Límite: {}", c.kills, leader.0, leader.1, m.frag_limit)));
        }
        GameMode::Zombies => {
            let left = waves.map(|w| w.to_spawn + w.alive).unwrap_or(0);
            out.push((HudText::Top, format!("OLEADA {}", m.wave.max(1))));
            out.push((HudText::SubTop, format!("Puntos: {}  ·  Zombis restantes: {}", m.score, left)));
        }
    }
    let mut feed = String::new();
    for f in m.feed.iter().rev().take(6).rev() {
        let hs = if f.headshot { " (tiro a la cabeza)" } else { "" };
        let icon = if f.killer == "Zombi" { "[garras]" } else { weapon_icon(f.weapon) };
        feed.push_str(&format!("{}  {}  {}{}\n", f.killer, icon, f.victim, hs));
    }
    out.push((HudText::Feed, feed));
    out.push((HudText::Center, m.announcement.as_ref().map(|a| a.0.clone()).unwrap_or_default()));
    let respawn = if !c.alive {
        if m.mode == GameMode::Deathmatch {
            format!("Has caído. Reapareces en {:.0}…", c.respawn_in.ceil().max(0.0))
        } else {
            "HAS MUERTO".to_string()
        }
    } else {
        String::new()
    };
    out.push((HudText::Respawn, respawn));
    out.push((HudText::Kill, if m.kill_marker > 0.0 { "BAJA".to_string() } else { String::new() }));

    let show_sb = keys.pressed(KeyCode::Tab) || !c.alive;
    if show_sb {
        let mut rows: Vec<(String, i32, i32, bool)> =
            all.iter().filter(|(c, _)| c.faction != crate::game::Faction::Zombie).map(|(c, _)| (c.name.clone(), c.kills, c.deaths, c.is_player)).collect();
        rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.2.cmp(&b.2)));
        let (mut names, mut kills, mut deaths) = (String::from("JUGADOR\n"), String::from("BAJAS\n"), String::from("MUERTES\n"));
        for (i, r) in rows.iter().enumerate() {
            names.push_str(&format!("{}. {}{}\n", i + 1, r.0, if r.3 { "  «" } else { "" }));
            kills.push_str(&format!("{}\n", r.1));
            deaths.push_str(&format!("{}\n", r.2));
        }
        out.push((HudText::ScoreNames, names));
        out.push((HudText::ScoreKills, kills));
        out.push((HudText::ScoreDeaths, deaths));
        let footer = if m.mode == GameMode::Zombies { format!("Puntos: {}   ·   Oleada: {}   ·   Récord: {}", m.score, m.wave, m.best_score) } else { String::new() };
        out.push((HudText::ScoreFooter, footer));
    }
    let fps = if settings.show_fps {
        diag.get(&FrameTimeDiagnosticsPlugin::FPS).and_then(|d| d.smoothed()).map(|f| format!("{f:.0} FPS")).unwrap_or_default()
    } else {
        String::new()
    };
    out.push((HudText::Fps, fps));
    for (mut t, kind) in &mut texts {
        if let Some((_, s)) = out.iter().find(|(k, _)| k == kind) {
            if &t.0 != s {
                t.0 = s.clone();
            }
        }
    }

    for (mut n, f) in &mut fills {
        n.width = Val::Percent(match f {
            HudFill::Health => (c.health / c.max_health * 100.0).clamp(0.0, 100.0),
            HudFill::Armor => c.armor.clamp(0.0, 100.0),
        });
    }
    // dynamic crosshair gap from the current spread
    let speed = Vec2::new(mv.vel.x, mv.vel.z).length() / 5.4;
    let spread = (w.spread + w.move_spread * speed.min(1.3) + p.spray * w.spread * 1.5) * (1.0 + (w.ads_spread - 1.0) * p.ads);
    let gap = 4.0 + spread * 900.0;
    let hide_cross = (w.scope && p.ads > 0.3) || p.wheel_open || !c.alive || (p.ads > 0.6 && !w.scope && w.cat != Category::Shotgun);
    for (mut n, b) in &mut cross {
        let (l, t, wdt, h) = match b.0 {
            0 => (-1.0, -gap - 8.0, 2.0, 8.0),
            1 => (-1.0, gap, 2.0, 8.0),
            2 => (-gap - 8.0, -1.0, 8.0, 2.0),
            3 => (gap, -1.0, 8.0, 2.0),
            _ => (-1.0, -1.0, 2.0, 2.0),
        };
        n.left = Val::Px(l);
        n.top = Val::Px(t);
        n.width = Val::Px(wdt);
        n.height = Val::Px(h);
    }
    let scoped = w.scope && p.ads > 0.85 && c.alive;
    for (mut v, kind) in &mut vis {
        let on = match kind {
            HudVis::Cross => !hide_cross,
            HudVis::Hit => m.hitmarker > 0.0,
            HudVis::Scope => scoped,
            HudVis::Scoreboard => show_sb,
        };
        let want = if on { Visibility::Inherited } else { Visibility::Hidden };
        if *v != want {
            *v = want;
        }
    }
    for mut bg in &mut hit_colors {
        bg.0 = if m.hit_head { Color::srgb(1.0, 0.3, 0.25) } else { Color::WHITE };
    }
    if let Ok((mut img, mut bg)) = vignette.single_mut() {
        let low = if c.alive && c.health < 30.0 { 0.45 } else { 0.0 };
        let a = (m.damage_flash * 0.95).max(low).min(1.0);
        img.color = Color::srgba(0.6, 0.0, 0.0, a);
        bg.0 = Color::srgba(0.4, 0.0, 0.0, if c.alive { m.damage_flash * 0.1 } else { 0.35 });
    }
}

/// The HUD only shows while actually playing; menus (pause, match over) draw on their own.
pub fn hud_visibility(state: Res<State<AppState>>, mut q: Query<&mut Visibility, With<HudRoot>>) {
    let want = if *state.get() == AppState::Playing { Visibility::Inherited } else { Visibility::Hidden };
    for mut v in &mut q {
        if *v != want {
            *v = want;
        }
    }
}
