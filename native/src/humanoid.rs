//! Procedural humanoid bodies (bots and zombies): a pivot hierarchy of simple meshes
//! animated procedurally for walking, aiming, attacking, flinching and dying.

use crate::game::{Combatant, Mover};
use bevy::prelude::*;

#[derive(Resource)]
pub struct BodyAssets {
    pub cube: Handle<Mesh>,
    pub capsule: Handle<Mesh>,
    pub sphere: Handle<Mesh>,
    pub dark: Handle<StandardMaterial>,
    pub metal: Handle<StandardMaterial>,
    pub blood: Handle<StandardMaterial>,
}

pub fn init_body_assets(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>) {
    commands.insert_resource(BodyAssets {
        cube: meshes.add(Cuboid::new(1.0, 1.0, 1.0)),
        capsule: meshes.add(Capsule3d::new(0.5, 1.0)),
        sphere: meshes.add(Sphere::new(0.5).mesh().uv(16, 12)),
        dark: mats.add(StandardMaterial { base_color: Color::srgb(0.06, 0.06, 0.07), perceptual_roughness: 0.6, metallic: 0.5, ..default() }),
        metal: mats.add(StandardMaterial { base_color: Color::srgb(0.2, 0.2, 0.22), perceptual_roughness: 0.35, metallic: 0.8, ..default() }),
        blood: mats.add(StandardMaterial { base_color: Color::srgb(0.35, 0.02, 0.02), perceptual_roughness: 0.4, ..default() }),
    });
}

#[derive(Clone, Copy)]
pub struct Look {
    pub skin: Color,
    pub shirt: Color,
    pub pants: Color,
    pub boots: Color,
    pub vest: Option<Color>,
    pub helmet: Option<Color>,
    pub zombie: bool,
    pub bulk: f32,
}

#[derive(Component)]
pub struct Rig {
    pub body: Entity,
    pub hips: Entity,
    pub chest: Entity,
    pub head: Entity,
    pub arm_l: Entity,
    pub arm_r: Entity,
    pub fore_l: Entity,
    pub fore_r: Entity,
    pub leg_l: Entity,
    pub leg_r: Entity,
    pub shin_l: Entity,
    pub shin_r: Entity,
    pub gun: Option<Entity>,
}

#[derive(Component, Default)]
pub struct Anim {
    pub phase: f32,
    pub attack: f32,
    pub hit: f32,
    pub dead_t: f32,
    pub fire_kick: f32,
    pub fall_dir: f32,
    pub limp: f32,
}

fn mat(mats: &mut Assets<StandardMaterial>, c: Color, rough: f32) -> Handle<StandardMaterial> {
    mats.add(StandardMaterial { base_color: c, perceptual_roughness: rough, ..default() })
}

/// Spawns the body as children of `root` (whose transform sits at the feet).
pub fn build_body(commands: &mut Commands, root: Entity, a: &BodyAssets, mats: &mut Assets<StandardMaterial>, look: Look, with_gun: bool) -> Rig {
    let skin = mat(mats, look.skin, 0.75);
    let shirt = mat(mats, look.shirt, 0.9);
    let pants = mat(mats, look.pants, 0.9);
    let boots = mat(mats, look.boots, 0.7);
    let b = look.bulk;

    let part = |commands: &mut Commands, parent: Entity, mesh: &Handle<Mesh>, m: &Handle<StandardMaterial>, t: Transform| {
        let e = commands.spawn((Mesh3d(mesh.clone()), MeshMaterial3d(m.clone()), t)).id();
        commands.entity(parent).add_child(e);
        e
    };
    let pivot = |commands: &mut Commands, parent: Entity, at: Vec3| {
        let e = commands.spawn((Transform::from_translation(at), Visibility::default())).id();
        commands.entity(parent).add_child(e);
        e
    };

    let body = pivot(commands, root, Vec3::ZERO);
    let hips = pivot(commands, body, Vec3::new(0.0, 0.95, 0.0));
    part(commands, hips, &a.cube, &pants, Transform::from_xyz(0.0, 0.0, 0.0).with_scale(Vec3::new(0.36 * b, 0.2, 0.22 * b)));
    let chest = pivot(commands, hips, Vec3::new(0.0, 0.1, 0.0));
    part(commands, chest, &a.cube, &shirt, Transform::from_xyz(0.0, 0.3, 0.0).with_scale(Vec3::new(0.44 * b, 0.55, 0.25 * b)));
    if let Some(v) = look.vest {
        let vm = mat(mats, v, 0.85);
        part(commands, chest, &a.cube, &vm, Transform::from_xyz(0.0, 0.32, 0.0).with_scale(Vec3::new(0.47 * b, 0.42, 0.3 * b)));
    }
    if look.zombie {
        // torn, bloody shirt patches
        part(commands, chest, &a.cube, &a.blood, Transform::from_xyz(0.08, 0.25, -0.128 * b).with_scale(Vec3::new(0.18, 0.2, 0.01)));
    }
    let neck = pivot(commands, chest, Vec3::new(0.0, 0.6, 0.0));
    let head = pivot(commands, neck, Vec3::new(0.0, 0.0, 0.0));
    part(commands, head, &a.sphere, &skin, Transform::from_xyz(0.0, 0.14, 0.0).with_scale(Vec3::new(0.24, 0.29, 0.26)));
    part(commands, neck, &a.capsule, &skin, Transform::from_xyz(0.0, -0.02, 0.0).with_scale(Vec3::new(0.12, 0.06, 0.12)));
    // eyes / face hint
    let eye_c = if look.zombie { Color::srgb(0.9, 0.85, 0.3) } else { Color::srgb(0.05, 0.05, 0.05) };
    let eye = mats.add(StandardMaterial { base_color: eye_c, emissive: if look.zombie { LinearRgba::rgb(2.0, 1.6, 0.2) } else { LinearRgba::BLACK }, ..default() });
    for x in [-0.05, 0.05] {
        part(commands, head, &a.sphere, &eye, Transform::from_xyz(x, 0.17, -0.115).with_scale(Vec3::splat(0.035)));
    }
    if let Some(h) = look.helmet {
        let hm = mat(mats, h, 0.6);
        part(commands, head, &a.sphere, &hm, Transform::from_xyz(0.0, 0.2, 0.01).with_scale(Vec3::new(0.29, 0.22, 0.31)));
    }

    let arm = |commands: &mut Commands, side: f32| {
        let sh = pivot(commands, chest, Vec3::new(side * 0.27 * b, 0.53, 0.0));
        part(commands, sh, &a.capsule, &shirt, Transform::from_xyz(0.0, -0.15, 0.0).with_scale(Vec3::new(0.12 * b, 0.17, 0.12 * b)));
        let el = pivot(commands, sh, Vec3::new(0.0, -0.3, 0.0));
        let fore_m = if look.zombie { &skin } else { &shirt };
        part(commands, el, &a.capsule, fore_m, Transform::from_xyz(0.0, -0.13, 0.0).with_scale(Vec3::new(0.1 * b, 0.15, 0.1 * b)));
        part(commands, el, &a.cube, &skin, Transform::from_xyz(0.0, -0.31, 0.0).with_scale(Vec3::new(0.08, 0.1, 0.1)));
        (sh, el)
    };
    let (arm_l, fore_l) = arm(commands, -1.0);
    let (arm_r, fore_r) = arm(commands, 1.0);

    let leg = |commands: &mut Commands, side: f32| {
        let hp = pivot(commands, hips, Vec3::new(side * 0.1 * b, -0.05, 0.0));
        part(commands, hp, &a.capsule, &pants, Transform::from_xyz(0.0, -0.2, 0.0).with_scale(Vec3::new(0.15 * b, 0.22, 0.15 * b)));
        let kn = pivot(commands, hp, Vec3::new(0.0, -0.43, 0.0));
        part(commands, kn, &a.capsule, &pants, Transform::from_xyz(0.0, -0.2, 0.0).with_scale(Vec3::new(0.12 * b, 0.2, 0.12 * b)));
        part(commands, kn, &a.cube, &boots, Transform::from_xyz(0.0, -0.42, -0.04).with_scale(Vec3::new(0.12, 0.1, 0.26)));
        (hp, kn)
    };
    let (leg_l, shin_l) = leg(commands, -1.0);
    let (leg_r, shin_r) = leg(commands, 1.0);

    let gun = if with_gun {
        let g = pivot(commands, chest, Vec3::new(0.12, 0.32, -0.35));
        part(commands, g, &a.cube, &a.dark, Transform::from_xyz(0.0, 0.0, -0.1).with_scale(Vec3::new(0.06, 0.1, 0.7)));
        part(commands, g, &a.cube, &a.metal, Transform::from_xyz(0.0, -0.1, 0.02).with_scale(Vec3::new(0.05, 0.16, 0.08)));
        part(commands, g, &a.cube, &a.dark, Transform::from_xyz(0.0, -0.02, 0.32).with_scale(Vec3::new(0.06, 0.12, 0.22)));
        Some(g)
    } else {
        None
    };

    Rig { body, hips, chest, head, arm_l, arm_r, fore_l, fore_r, leg_l, leg_r, shin_l, shin_r, gun }
}

pub fn animate_rigs(time: Res<Time>, q: Query<(&Rig, &mut Anim, &Mover, &Combatant)>, mut tq: Query<&mut Transform>) {
    let dt = time.delta_secs();
    for (rig, mut an, mv, c) in q {
        let speed = Vec2::new(mv.vel.x, mv.vel.z).length();
        let zombie = c.faction == crate::game::Faction::Zombie;
        an.phase += dt * (speed * 1.7 + if zombie { 0.6 } else { 0.0 });
        an.attack = (an.attack - dt).max(0.0);
        an.hit = (an.hit - dt * 3.0).max(0.0);
        an.fire_kick = (an.fire_kick - dt * 8.0).max(0.0);
        if !c.alive {
            an.dead_t += dt;
        } else {
            an.dead_t = 0.0;
        }
        let swing = (speed / 5.0).min(1.2);
        let p = an.phase * 2.2;
        let s = p.sin();
        let limp = an.limp;

        let set = |tq: &mut Query<&mut Transform>, e: Entity, r: Quat| {
            if let Ok(mut t) = tq.get_mut(e) {
                t.rotation = r;
            }
        };

        // death fall: tip the whole body over
        if let Ok(mut t) = tq.get_mut(rig.body) {
            let k = (an.dead_t / 0.55).min(1.0);
            let ease = k * k * (3.0 - 2.0 * k);
            t.rotation = Quat::from_rotation_y(an.fall_dir) * Quat::from_rotation_x(ease * 1.5) * Quat::from_rotation_y(-an.fall_dir);
            t.translation.y = -ease * 0.1;
        }

        let leg_amp = 0.7 * swing;
        set(&mut tq, rig.leg_l, Quat::from_rotation_x(s * leg_amp * (1.0 - limp * 0.6)));
        set(&mut tq, rig.leg_r, Quat::from_rotation_x(-s * leg_amp));
        set(&mut tq, rig.shin_l, Quat::from_rotation_x(((-s).max(0.0) + 0.05) * 1.1 * swing));
        set(&mut tq, rig.shin_r, Quat::from_rotation_x((s.max(0.0) + 0.05) * 1.1 * swing));
        if let Ok(mut t) = tq.get_mut(rig.hips) {
            t.translation.y = 0.95 - (p * 2.0).cos().abs() * 0.04 * swing - if zombie { 0.05 } else { 0.0 };
        }

        let hit_tilt = an.hit * 0.4;
        if zombie {
            let lurch = (an.phase * 1.3).sin() * 0.08;
            set(&mut tq, rig.chest, Quat::from_rotation_x(-0.25 - hit_tilt * -1.0) * Quat::from_rotation_z(lurch));
            set(&mut tq, rig.head, Quat::from_rotation_z(0.25 + lurch) * Quat::from_rotation_x(0.2));
            let atk = if an.attack > 0.0 { (an.attack * 6.0).sin() * 1.2 } else { 0.0 };
            set(&mut tq, rig.arm_l, Quat::from_rotation_x(-1.35 + s * 0.15 - atk));
            set(&mut tq, rig.arm_r, Quat::from_rotation_x(-1.45 - s * 0.15 - atk * 0.8));
            set(&mut tq, rig.fore_l, Quat::from_rotation_x(-0.2));
            set(&mut tq, rig.fore_r, Quat::from_rotation_x(-0.3));
        } else {
            // soldiers: hold the gun up, pitch arms with aim
            let aim = mv.pitch.clamp(-0.8, 0.8);
            set(&mut tq, rig.chest, Quat::from_rotation_x(aim * 0.4 - hit_tilt) * Quat::from_rotation_y(s * 0.05 * swing));
            set(&mut tq, rig.head, Quat::from_rotation_x(aim * 0.5));
            let kick = an.fire_kick * 0.15;
            set(&mut tq, rig.arm_r, Quat::from_rotation_x(-1.25 + aim * 0.6 - kick) * Quat::from_rotation_z(0.15));
            set(&mut tq, rig.fore_r, Quat::from_rotation_x(-0.35));
            set(&mut tq, rig.arm_l, Quat::from_rotation_x(-1.35 + aim * 0.6 - kick) * Quat::from_rotation_z(-0.55));
            set(&mut tq, rig.fore_l, Quat::from_rotation_x(-0.5) * Quat::from_rotation_z(0.4));
            if let Some(g) = rig.gun {
                if let Ok(mut t) = tq.get_mut(g) {
                    t.rotation = Quat::from_rotation_x(aim * 0.6 + kick);
                    t.translation.z = -0.35 + kick;
                }
            }
        }
    }
}
