//! Radial weapon wheel: hold Q (or Tab-free middle mouse) to slow time, point the mouse
//! at a category slice, scroll to cycle guns inside it, release to equip.

use crate::audio::{Sfx, Sounds};
use crate::game::{Combatant, InMatch};
use crate::player::Player;
use crate::settings::Settings;
use crate::weapons::{def, in_category, Category, WeaponId};
use bevy::input::mouse::{AccumulatedMouseMotion, AccumulatedMouseScroll};
use bevy::prelude::*;

#[derive(Resource, Default)]
pub struct WheelState {
    pub open: bool,
    pub cursor: Vec2,
    pub hovered: Option<usize>,
    pub selection: [usize; 8],
    /// Scripted runs hold the wheel open without a keyboard.
    pub force: bool,
}

#[derive(Component)]
pub struct WheelRoot;
#[derive(Component)]
pub struct WheelSlice(usize);
#[derive(Component)]
pub struct WheelSliceText(usize);
#[derive(Component)]
pub struct WheelCenterText;
#[derive(Component)]
pub struct WheelCursor;

const RADIUS: f32 = 230.0;
const SLICE_W: f32 = 190.0;
const SLICE_H: f32 = 92.0;

fn owned_in(p: &Player, cat: Category) -> Vec<WeaponId> {
    in_category(cat).into_iter().filter(|w| p.inv.has(*w)).collect()
}

#[allow(clippy::too_many_arguments)]
pub fn wheel_input(
    mut commands: Commands,
    keys: Res<ButtonInput<KeyCode>>,
    mouse: Res<ButtonInput<MouseButton>>,
    motion: Res<AccumulatedMouseMotion>,
    scroll: Res<AccumulatedMouseScroll>,
    mut state: ResMut<WheelState>,
    mut vtime: ResMut<Time<Virtual>>,
    mut q: Query<(&mut Player, &Combatant)>,
    roots: Query<Entity, With<WheelRoot>>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
) {
    let Ok((mut p, c)) = q.single_mut() else { return };
    let held = keys.pressed(KeyCode::KeyQ) || mouse.pressed(MouseButton::Middle) || state.force;
    if !state.open && held && (keys.just_pressed(KeyCode::KeyQ) || mouse.just_pressed(MouseButton::Middle) || state.force) && c.alive {
        state.open = true;
        state.cursor = Vec2::ZERO;
        state.hovered = None;
        // preselect what we hold now
        let cur = p.inv.cur().id;
        let cat = def(cur).cat;
        if let Some(i) = Category::WHEEL.iter().position(|c| *c == cat) {
            if let Some(k) = owned_in(&p, cat).iter().position(|w| *w == cur) {
                state.selection[i] = k;
            }
        }
        p.wheel_open = true;
        vtime.set_relative_speed(0.25);
        spawn_wheel(&mut commands);
        sounds.play(&mut commands, Sfx::Click, settings.volume * 0.5);
        return;
    }
    if !state.open {
        return;
    }
    if !held || !c.alive {
        // close and equip
        if let Some(i) = state.hovered {
            let owned = owned_in(&p, Category::WHEEL[i]);
            if !owned.is_empty() {
                let id = owned[state.selection[i] % owned.len()];
                p.equip_id(id);
                sounds.play(&mut commands, Sfx::Draw, settings.volume * 0.5);
            }
        }
        state.open = false;
        p.wheel_open = false;
        vtime.set_relative_speed(1.0);
        for e in &roots {
            commands.entity(e).despawn();
        }
        return;
    }
    state.cursor += motion.delta * 1.2;
    if state.cursor.length() > RADIUS {
        state.cursor = state.cursor.normalize() * RADIUS;
    }
    let prev = state.hovered;
    if state.cursor.length() > 40.0 {
        // angle clockwise from the top
        let a = state.cursor.x.atan2(-state.cursor.y).rem_euclid(std::f32::consts::TAU);
        let i = ((a / (std::f32::consts::TAU / 8.0)) + 0.5).floor() as usize % 8;
        state.hovered = Some(i);
    }
    if state.hovered != prev && state.hovered.is_some() {
        sounds.play(&mut commands, Sfx::Click, settings.volume * 0.3);
    }
    if let Some(i) = state.hovered {
        if scroll.delta.y.abs() > 0.1 {
            let n = owned_in(&p, Category::WHEEL[i]).len().max(1);
            let s = &mut state.selection[i];
            *s = if scroll.delta.y > 0.0 { (*s + n - 1) % n } else { (*s + 1) % n };
            sounds.play(&mut commands, Sfx::Click, settings.volume * 0.3);
        }
    }
}

fn spawn_wheel(commands: &mut Commands) {
    let root = commands
        .spawn((
            Node { width: Val::Percent(100.0), height: Val::Percent(100.0), position_type: PositionType::Absolute, ..default() },
            BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.45)),
            GlobalZIndex(10),
            WheelRoot,
            InMatch,
        ))
        .id();
    let center = commands.spawn(Node { position_type: PositionType::Absolute, left: Val::Percent(50.0), top: Val::Percent(50.0), ..default() }).id();
    commands.entity(root).add_child(center);
    // central disc
    let disc = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                left: Val::Px(-120.0),
                top: Val::Px(-120.0),
                width: Val::Px(240.0),
                height: Val::Px(240.0),
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                border: UiRect::all(Val::Px(2.0)),
                border_radius: BorderRadius::all(Val::Percent(50.0)),
                padding: UiRect::all(Val::Px(18.0)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.02, 0.02, 0.03, 0.85)),
            BorderColor::all(Color::srgba(1.0, 1.0, 1.0, 0.15)),
        ))
        .with_children(|p| {
            p.spawn((
                Text::new(""),
                TextFont { font_size: 17.0.into(), ..default() },
                TextColor(Color::srgb(0.95, 0.95, 0.9)),
                TextLayout::justify(Justify::Center),
                WheelCenterText,
            ));
        })
        .id();
    commands.entity(center).add_child(disc);
    for i in 0..8 {
        let a = i as f32 * std::f32::consts::TAU / 8.0;
        // an ellipse: wide enough that the diagonal slices clear the top and bottom ones
        let x = a.sin() * RADIUS * 1.3;
        let y = -a.cos() * RADIUS * 1.05;
        let s = commands
            .spawn((
                Node {
                    position_type: PositionType::Absolute,
                    left: Val::Px(x - SLICE_W / 2.0),
                    top: Val::Px(y - SLICE_H / 2.0),
                    width: Val::Px(SLICE_W),
                    height: Val::Px(SLICE_H),
                    flex_direction: FlexDirection::Column,
                    justify_content: JustifyContent::Center,
                    align_items: AlignItems::Center,
                    border: UiRect::all(Val::Px(2.0)),
                    border_radius: BorderRadius::all(Val::Px(10.0)),
                    ..default()
                },
                BackgroundColor(Color::srgba(0.05, 0.05, 0.06, 0.8)),
                BorderColor::all(Color::srgba(1.0, 1.0, 1.0, 0.1)),
                WheelSlice(i),
            ))
            .with_children(|p| {
                p.spawn((
                    Text::new(Category::WHEEL[i].name()),
                    TextFont { font_size: 13.0.into(), ..default() },
                    TextColor(Color::srgba(1.0, 0.85, 0.4, 0.9)),
                ));
                p.spawn((
                    Text::new(""),
                    TextFont { font_size: 16.0.into(), ..default() },
                    TextColor(Color::WHITE),
                    TextLayout::justify(Justify::Center),
                    WheelSliceText(i),
                ));
            })
            .id();
        commands.entity(center).add_child(s);
    }
    let cursor = commands
        .spawn((
            Node { position_type: PositionType::Absolute, width: Val::Px(12.0), height: Val::Px(12.0), border_radius: BorderRadius::all(Val::Percent(50.0)), ..default() },
            BackgroundColor(Color::srgb(1.0, 0.85, 0.4)),
            WheelCursor,
        ))
        .id();
    commands.entity(center).add_child(cursor);
}

#[allow(clippy::too_many_arguments)]
pub fn wheel_ui(
    state: Res<WheelState>,
    q: Query<&Player>,
    mut slices: Query<(&WheelSlice, &mut BackgroundColor, &mut BorderColor)>,
    mut texts: Query<(&WheelSliceText, &mut Text), Without<WheelCenterText>>,
    mut center: Query<&mut Text, With<WheelCenterText>>,
    mut cursor: Query<&mut Node, With<WheelCursor>>,
) {
    if !state.open {
        return;
    }
    let Ok(p) = q.single() else { return };
    for (s, mut bg, mut bc) in &mut slices {
        let owned = owned_in(p, Category::WHEEL[s.0]);
        let hot = state.hovered == Some(s.0);
        bg.0 = if hot { Color::srgba(0.85, 0.65, 0.2, 0.9) } else if owned.is_empty() { Color::srgba(0.05, 0.05, 0.06, 0.45) } else { Color::srgba(0.05, 0.05, 0.06, 0.8) };
        *bc = BorderColor::all(if hot { Color::WHITE } else { Color::srgba(1.0, 1.0, 1.0, 0.1) });
    }
    for (t, mut text) in &mut texts {
        let owned = owned_in(p, Category::WHEEL[t.0]);
        let s = if owned.is_empty() {
            "—".to_string()
        } else {
            let id = owned[state.selection[t.0] % owned.len()];
            let more = if owned.len() > 1 { format!("\n{}/{}", state.selection[t.0] % owned.len() + 1, owned.len()) } else { String::new() };
            format!("{}{}", def(id).name, more)
        };
        if text.0 != s {
            text.0 = s;
        }
    }
    if let Ok(mut t) = center.single_mut() {
        let s = match state.hovered {
            Some(i) => {
                let owned = owned_in(p, Category::WHEEL[i]);
                if owned.is_empty() {
                    format!("{}\n\nSin armas", Category::WHEEL[i].name())
                } else {
                    let id = owned[state.selection[i] % owned.len()];
                    let d = def(id);
                    let slot = p.inv.slots.iter().find(|s| s.id == id);
                    let ammo = match (d.cat, slot) {
                        (Category::Melee, _) => String::new(),
                        (Category::Throwable, Some(s)) => format!("Cantidad: {}", s.mag),
                        (_, Some(s)) => format!("{} / {}", s.mag, s.reserve),
                        _ => String::new(),
                    };
                    let stats = if d.cat == Category::Throwable || d.cat == Category::Melee {
                        String::new()
                    } else {
                        format!("\nDaño {:.0} · {} dpm", d.damage * d.pellets as f32, d.rpm as i32)
                    };
                    format!("{}\n{}{}\n\nRueda: cambiar", d.name.to_uppercase(), ammo, stats)
                }
            }
            None => "Mueve el ratón\npara elegir".to_string(),
        };
        if t.0 != s {
            t.0 = s;
        }
    }
    if let Ok(mut n) = cursor.single_mut() {
        n.left = Val::Px(state.cursor.x - 6.0);
        n.top = Val::Px(state.cursor.y - 6.0);
    }
}

pub fn close_wheel_on_exit(mut commands: Commands, mut state: ResMut<WheelState>, mut vtime: ResMut<Time<Virtual>>, roots: Query<Entity, With<WheelRoot>>, mut q: Query<&mut Player>) {
    state.open = false;
    vtime.set_relative_speed(1.0);
    for e in &roots {
        commands.entity(e).despawn();
    }
    for mut p in &mut q {
        p.wheel_open = false;
    }
}
