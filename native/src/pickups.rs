//! Health, armour, ammo and grenade pickups: fixed map spawns that respawn, plus drops.

use crate::audio::{Sfx, Sounds};
use crate::bots::Bot;
use crate::game::{Combatant, InMatch};
use crate::player::Player;
use crate::settings::Settings;
use crate::weapons::{def, Category, WeaponId};
use bevy::light::NotShadowCaster;
use bevy::prelude::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PickupKind {
    Health,
    Armor,
    Ammo,
    Grenade(WeaponId),
}

#[derive(Component)]
pub struct Pickup {
    pub kind: PickupKind,
    pub base: Vec3,
    /// Map pickups respawn: seconds until available again (0 = available).
    pub respawn: Option<f32>,
    /// Dropped pickups expire.
    pub life: Option<f32>,
}

#[derive(Resource)]
pub struct PickupAssets {
    cube: Handle<Mesh>,
    white: Handle<StandardMaterial>,
    red: Handle<StandardMaterial>,
    blue: Handle<StandardMaterial>,
    olive: Handle<StandardMaterial>,
    green: Handle<StandardMaterial>,
}

pub fn init_pickup_assets(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>) {
    let em = |mats: &mut Assets<StandardMaterial>, c: Color, e: LinearRgba| mats.add(StandardMaterial { base_color: c, emissive: e, perceptual_roughness: 0.5, ..default() });
    commands.insert_resource(PickupAssets {
        cube: meshes.add(Cuboid::new(1.0, 1.0, 1.0)),
        white: em(&mut mats, Color::srgb(0.95, 0.95, 0.95), LinearRgba::rgb(0.3, 0.3, 0.3)),
        red: em(&mut mats, Color::srgb(0.85, 0.1, 0.1), LinearRgba::rgb(2.0, 0.1, 0.1)),
        blue: em(&mut mats, Color::srgb(0.15, 0.35, 0.8), LinearRgba::rgb(0.2, 0.5, 1.5)),
        olive: em(&mut mats, Color::srgb(0.35, 0.38, 0.2), LinearRgba::rgb(0.4, 0.35, 0.05)),
        green: em(&mut mats, Color::srgb(0.25, 0.35, 0.2), LinearRgba::rgb(0.2, 0.6, 0.1)),
    });
}

pub fn spawn_pickup(commands: &mut Commands, a: &PickupAssets, kind: PickupKind, pos: Vec3, respawn: bool, life: Option<f32>) {
    let root = commands
        .spawn((
            Transform::from_translation(pos + Vec3::Y * 0.5),
            Visibility::default(),
            Pickup { kind, base: pos + Vec3::Y * 0.5, respawn: if respawn { Some(0.0) } else { None }, life },
            InMatch,
        ))
        .id();
    let mut part = |m: &Handle<StandardMaterial>, t: Transform| {
        let e = commands.spawn((Mesh3d(a.cube.clone()), MeshMaterial3d(m.clone()), t, NotShadowCaster)).id();
        commands.entity(root).add_child(e);
    };
    match kind {
        PickupKind::Health => {
            part(&a.white, Transform::from_scale(Vec3::new(0.45, 0.3, 0.3)));
            part(&a.red, Transform::from_xyz(0.0, 0.0, 0.151).with_scale(Vec3::new(0.25, 0.07, 0.01)));
            part(&a.red, Transform::from_xyz(0.0, 0.0, 0.151).with_scale(Vec3::new(0.07, 0.22, 0.01)));
        }
        PickupKind::Armor => {
            part(&a.blue, Transform::from_scale(Vec3::new(0.45, 0.5, 0.15)));
            part(&a.blue, Transform::from_xyz(0.0, 0.3, 0.0).with_scale(Vec3::new(0.25, 0.1, 0.15)));
        }
        PickupKind::Ammo => {
            part(&a.olive, Transform::from_scale(Vec3::new(0.5, 0.28, 0.3)));
            part(&a.white, Transform::from_xyz(0.0, 0.0, 0.151).with_scale(Vec3::new(0.3, 0.06, 0.01)));
        }
        PickupKind::Grenade(_) => {
            part(&a.green, Transform::from_scale(Vec3::new(0.16, 0.22, 0.16)));
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn update_pickups(
    mut commands: Commands,
    time: Res<Time>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
    mut q: Query<(Entity, &mut Transform, &mut Pickup, &mut Visibility)>,
    mut players: Query<(&Transform, &mut Combatant, &mut Player), Without<Pickup>>,
    mut bots: Query<(&Transform, &mut Combatant, &mut Bot), (Without<Pickup>, Without<Player>)>,
) {
    let dt = time.delta_secs();
    let now = time.elapsed_secs();
    for (e, mut t, mut p, mut vis) in &mut q {
        if let Some(l) = &mut p.life {
            *l -= dt;
            if *l <= 0.0 {
                commands.entity(e).despawn();
                continue;
            }
        }
        if let Some(r) = &mut p.respawn {
            if *r > 0.0 {
                *r -= dt;
                *vis = Visibility::Hidden;
                continue;
            }
        }
        *vis = Visibility::Visible;
        t.translation = p.base + Vec3::Y * ((now * 2.0).sin() * 0.08);
        t.rotation = Quat::from_rotation_y(now * 1.5);

        let mut taken = false;
        for (pt, mut c, mut pl) in &mut players {
            if !c.alive || pt.translation.distance(p.base - Vec3::Y * 0.5) > 1.3 {
                continue;
            }
            taken = match p.kind {
                PickupKind::Health if c.health < c.max_health => {
                    c.health = (c.health + 40.0).min(c.max_health);
                    true
                }
                PickupKind::Armor if c.armor < 100.0 => {
                    c.armor = (c.armor + 50.0).min(100.0);
                    true
                }
                PickupKind::Ammo => {
                    let mut any = false;
                    for s in &mut pl.inv.slots {
                        let d = def(s.id);
                        if d.cat != Category::Throwable && d.cat != Category::Melee && s.reserve < d.reserve * 2 {
                            s.reserve = (s.reserve + d.mag).min(d.reserve * 2);
                            any = true;
                        }
                    }
                    any
                }
                PickupKind::Grenade(id) => {
                    pl.inv.give(id);
                    true
                }
                _ => false,
            };
            if taken {
                sounds.play(&mut commands, Sfx::Pickup, settings.volume * 0.8);
                break;
            }
        }
        if !taken {
            for (bt, mut c, mut b) in &mut bots {
                if !c.alive || bt.translation.distance(p.base - Vec3::Y * 0.5) > 1.3 {
                    continue;
                }
                taken = match p.kind {
                    PickupKind::Health if c.health < c.max_health => {
                        c.health = (c.health + 40.0).min(c.max_health);
                        true
                    }
                    PickupKind::Armor if c.armor < 100.0 => {
                        c.armor = (c.armor + 50.0).min(100.0);
                        true
                    }
                    PickupKind::Ammo => {
                        b.reserve += def(b.weapon).mag;
                        true
                    }
                    _ => false,
                };
                if taken {
                    break;
                }
            }
        }
        if taken {
            match &mut p.respawn {
                Some(r) => *r = 20.0,
                None => commands.entity(e).despawn(),
            }
        }
    }
}
