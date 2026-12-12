//! First-person weapon models, built from primitives and rendered by a dedicated
//! camera on render layer 1 so guns never clip into walls.

use crate::weapons::Model;
use bevy::camera::visibility::RenderLayers;
use bevy::light::NotShadowCaster;
use bevy::prelude::*;

pub const VIEW_LAYER: usize = 1;

#[derive(Resource)]
pub struct GunAssets {
    cube: Handle<Mesh>,
    cyl: Handle<Mesh>,
    gunmetal: Handle<StandardMaterial>,
    polymer: Handle<StandardMaterial>,
    wood: Handle<StandardMaterial>,
    tan: Handle<StandardMaterial>,
    glove: Handle<StandardMaterial>,
    sleeve: Handle<StandardMaterial>,
    glass: Handle<StandardMaterial>,
    steel: Handle<StandardMaterial>,
    green: Handle<StandardMaterial>,
    bottle: Handle<StandardMaterial>,
    rag: Handle<StandardMaterial>,
    pub flash: Handle<StandardMaterial>,
    pub flash_mesh: Handle<Mesh>,
}

pub fn init_gun_assets(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>) {
    let m = |mats: &mut Assets<StandardMaterial>, c: Color, r: f32, metal: f32| {
        mats.add(StandardMaterial { base_color: c, perceptual_roughness: r, metallic: metal, ..default() })
    };
    commands.insert_resource(GunAssets {
        cube: meshes.add(Cuboid::new(1.0, 1.0, 1.0)),
        cyl: meshes.add(Cylinder::new(0.5, 1.0).mesh().resolution(14)),
        gunmetal: m(&mut mats, Color::srgb(0.13, 0.13, 0.14), 0.38, 0.85),
        polymer: m(&mut mats, Color::srgb(0.05, 0.05, 0.055), 0.7, 0.0),
        wood: m(&mut mats, Color::srgb(0.42, 0.22, 0.1), 0.55, 0.0),
        tan: m(&mut mats, Color::srgb(0.55, 0.47, 0.33), 0.75, 0.0),
        glove: m(&mut mats, Color::srgb(0.09, 0.08, 0.07), 0.85, 0.0),
        sleeve: m(&mut mats, Color::srgb(0.26, 0.3, 0.22), 0.95, 0.0),
        glass: mats.add(StandardMaterial { base_color: Color::srgb(0.1, 0.2, 0.25), perceptual_roughness: 0.05, metallic: 0.3, emissive: LinearRgba::rgb(0.02, 0.05, 0.06), ..default() }),
        steel: m(&mut mats, Color::srgb(0.6, 0.6, 0.62), 0.25, 1.0),
        green: m(&mut mats, Color::srgb(0.2, 0.27, 0.15), 0.6, 0.1),
        bottle: mats.add(StandardMaterial { base_color: Color::srgba(0.25, 0.45, 0.2, 0.75), perceptual_roughness: 0.1, alpha_mode: AlphaMode::Blend, ..default() }),
        rag: m(&mut mats, Color::srgb(0.75, 0.68, 0.55), 0.95, 0.0),
        flash: mats.add(StandardMaterial {
            base_color: Color::srgba(1.0, 0.8, 0.4, 0.9),
            emissive: LinearRgba::rgb(30.0, 18.0, 6.0),
            unlit: true,
            alpha_mode: AlphaMode::Add,
            ..default()
        }),
        flash_mesh: meshes.add(Cuboid::new(1.0, 1.0, 1.0)),
    });
}

#[derive(Clone, Copy)]
enum P {
    Box,
    Cyl,
}

#[derive(Clone, Copy)]
enum M {
    Metal,
    Poly,
    Wood,
    Tan,
    Glass,
    Steel,
    Green,
    Bottle,
    Rag,
}

struct Part(P, M, Vec3, Vec3, f32);

fn b(m: M, pos: [f32; 3], size: [f32; 3]) -> Part {
    Part(P::Box, m, Vec3::from(pos), Vec3::from(size), 0.0)
}
/// Cylinder along Z.
fn c(m: M, pos: [f32; 3], r: f32, len: f32) -> Part {
    Part(P::Cyl, m, Vec3::from(pos), Vec3::new(r * 2.0, len, r * 2.0), 1.0)
}
fn tilt(mut p: Part, x: f32) -> Part {
    p.4 = x;
    p
}

pub struct GunInfo {
    pub muzzle: Vec3,
    /// Height of the sight line above the gun origin (for ADS alignment).
    pub sight_y: f32,
}

fn parts(model: Model) -> (Vec<Part>, GunInfo) {
    use M::*;
    match model {
        Model::Knife => (
            vec![b(Poly, [0.0, 0.0, 0.0], [0.03, 0.035, 0.12]), b(Steel, [0.0, 0.01, -0.14], [0.006, 0.03, 0.17]), b(Metal, [0.0, 0.0, -0.06], [0.05, 0.05, 0.012])],
            GunInfo { muzzle: Vec3::new(0.0, 0.0, -0.25), sight_y: 0.05 },
        ),
        Model::Pistol => (
            vec![
                b(Metal, [0.0, 0.055, -0.07], [0.034, 0.04, 0.2]),
                b(Poly, [0.0, 0.025, -0.06], [0.03, 0.025, 0.17]),
                tilt(b(Poly, [0.0, -0.04, 0.0], [0.03, 0.11, 0.045]), 0.25),
                b(Metal, [0.0, 0.08, -0.16], [0.008, 0.012, 0.01]),
                b(Metal, [0.0, 0.08, 0.02], [0.02, 0.012, 0.01]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.055, -0.18), sight_y: 0.088 },
        ),
        Model::Revolver => (
            vec![
                c(Metal, [0.0, 0.06, -0.15], 0.016, 0.2),
                c(Steel, [0.0, 0.05, -0.03], 0.032, 0.06),
                b(Metal, [0.0, 0.04, -0.01], [0.028, 0.05, 0.1]),
                tilt(b(Wood, [0.0, -0.04, 0.04], [0.032, 0.12, 0.05]), 0.35),
                b(Metal, [0.0, 0.085, -0.24], [0.006, 0.015, 0.01]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.26), sight_y: 0.093 },
        ),
        Model::Smg => (
            vec![
                b(Metal, [0.0, 0.04, -0.12], [0.05, 0.07, 0.32]),
                c(Metal, [0.0, 0.045, -0.33], 0.014, 0.12),
                tilt(b(Poly, [0.0, -0.05, 0.0], [0.035, 0.1, 0.045]), 0.2),
                b(Poly, [0.0, -0.06, -0.12], [0.03, 0.16, 0.04]),
                b(Poly, [0.0, 0.03, 0.15], [0.03, 0.05, 0.16]),
                b(Metal, [0.0, 0.09, -0.02], [0.03, 0.025, 0.06]),
                b(Metal, [0.0, 0.09, -0.26], [0.01, 0.02, 0.01]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.045, -0.4), sight_y: 0.1 },
        ),
        Model::Pdw => (
            vec![
                b(Tan, [0.0, 0.04, -0.08], [0.06, 0.1, 0.4]),
                b(Poly, [0.0, 0.1, -0.1], [0.04, 0.02, 0.3]),
                c(Metal, [0.0, 0.04, -0.31], 0.012, 0.08),
                tilt(b(Poly, [0.0, -0.04, -0.02], [0.035, 0.09, 0.04]), 0.15),
                b(Glass, [0.0, 0.13, -0.08], [0.035, 0.035, 0.07]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.04, -0.36), sight_y: 0.13 },
        ),
        Model::Shotgun => (
            vec![
                c(Metal, [0.0, 0.06, -0.3], 0.018, 0.62),
                c(Metal, [0.0, 0.025, -0.25], 0.016, 0.45),
                b(Wood, [0.0, 0.02, -0.28], [0.05, 0.05, 0.18]),
                b(Metal, [0.0, 0.05, 0.0], [0.05, 0.07, 0.16]),
                tilt(b(Wood, [0.0, -0.02, 0.2], [0.045, 0.1, 0.3]), -0.15),
                b(Metal, [0.0, 0.085, -0.6], [0.008, 0.012, 0.008]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.62), sight_y: 0.09 },
        ),
        Model::AutoShotgun => (
            vec![
                c(Metal, [0.0, 0.06, -0.28], 0.02, 0.5),
                b(Poly, [0.0, 0.04, -0.02], [0.06, 0.1, 0.3]),
                b(Poly, [0.0, -0.06, -0.08], [0.06, 0.12, 0.1]),
                tilt(b(Poly, [0.0, -0.05, 0.06], [0.035, 0.1, 0.045]), 0.2),
                b(Poly, [0.0, 0.03, 0.26], [0.04, 0.08, 0.22]),
                b(Metal, [0.0, 0.11, -0.05], [0.03, 0.02, 0.18]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.54), sight_y: 0.125 },
        ),
        Model::Rifle => (
            vec![
                b(Metal, [0.0, 0.045, -0.08], [0.05, 0.08, 0.36]),
                c(Metal, [0.0, 0.06, -0.48], 0.012, 0.36),
                b(Wood, [0.0, 0.04, -0.36], [0.052, 0.06, 0.22]),
                tilt(b(Metal, [0.0, -0.07, -0.13], [0.03, 0.17, 0.06]), -0.35),
                tilt(b(Wood, [0.0, -0.04, 0.03], [0.035, 0.1, 0.045]), 0.25),
                tilt(b(Wood, [0.0, 0.01, 0.26], [0.045, 0.09, 0.28]), -0.08),
                b(Metal, [0.0, 0.1, -0.56], [0.008, 0.03, 0.01]),
                b(Metal, [0.0, 0.1, -0.02], [0.03, 0.02, 0.03]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.66), sight_y: 0.112 },
        ),
        Model::Carbine => (
            vec![
                b(Metal, [0.0, 0.045, -0.06], [0.05, 0.08, 0.32]),
                b(Poly, [0.0, 0.05, -0.34], [0.06, 0.07, 0.26]),
                c(Metal, [0.0, 0.055, -0.55], 0.011, 0.2),
                b(Poly, [0.0, 0.1, -0.12], [0.022, 0.025, 0.42]),
                tilt(b(Poly, [0.0, -0.07, -0.1], [0.028, 0.15, 0.055]), -0.2),
                tilt(b(Poly, [0.0, -0.04, 0.05], [0.035, 0.1, 0.045]), 0.25),
                b(Poly, [0.0, 0.03, 0.24], [0.045, 0.07, 0.22]),
                b(Metal, [0.0, 0.14, -0.08], [0.04, 0.05, 0.06]),
                b(Glass, [0.0, 0.145, -0.08], [0.03, 0.035, 0.065]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.055, -0.65), sight_y: 0.148 },
        ),
        Model::Bullpup => (
            vec![
                b(Green, [0.0, 0.04, 0.0], [0.06, 0.12, 0.5]),
                c(Metal, [0.0, 0.05, -0.32], 0.012, 0.18),
                b(Green, [0.0, 0.14, -0.05], [0.03, 0.06, 0.32]),
                tilt(b(Poly, [0.0, -0.06, -0.12], [0.035, 0.1, 0.045]), 0.15),
                b(Poly, [0.0, -0.05, 0.12], [0.03, 0.12, 0.06]),
                b(Glass, [0.0, 0.17, -0.05], [0.02, 0.02, 0.08]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.05, -0.42), sight_y: 0.17 },
        ),
        Model::Scout | Model::Sniper => {
            let big = matches!(model, Model::Sniper);
            let len = if big { 0.7 } else { 0.55 };
            let stock = if big { Green } else { Poly };
            (
                vec![
                    b(stock, [0.0, 0.03, -0.12], [0.06, 0.09, 0.5]),
                    c(Metal, [0.0, 0.06, -0.37 - len * 0.5], 0.014, len),
                    b(Metal, [0.0, 0.07, -0.05], [0.045, 0.05, 0.22]),
                    c(Metal, [0.0, 0.14, -0.08], 0.026, 0.34),
                    c(Glass, [0.0, 0.14, -0.255], 0.03, 0.02),
                    b(Metal, [0.0, 0.105, -0.08], [0.02, 0.04, 0.06]),
                    tilt(b(stock, [0.0, -0.04, 0.06], [0.04, 0.1, 0.05]), 0.25),
                    b(stock, [0.0, 0.02, 0.27], [0.05, 0.12, 0.25]),
                    b(Steel, [0.035, 0.07, 0.0], [0.03, 0.012, 0.012]),
                ],
                GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.37 - len), sight_y: 0.14 },
            )
        }
        Model::Lmg => (
            vec![
                b(Metal, [0.0, 0.05, -0.08], [0.07, 0.1, 0.45]),
                c(Metal, [0.0, 0.06, -0.52], 0.016, 0.42),
                c(Metal, [0.0, 0.06, -0.45], 0.024, 0.2),
                b(Green, [0.03, -0.05, -0.1], [0.11, 0.12, 0.14]),
                tilt(b(Poly, [0.0, -0.05, 0.05], [0.035, 0.1, 0.045]), 0.25),
                b(Poly, [0.0, 0.03, 0.28], [0.05, 0.1, 0.24]),
                b(Metal, [0.0, 0.12, -0.08], [0.06, 0.03, 0.18]),
                b(Metal, [0.0, 0.13, -0.6], [0.01, 0.03, 0.01]),
            ],
            GunInfo { muzzle: Vec3::new(0.0, 0.06, -0.74), sight_y: 0.14 },
        ),
        Model::Grenade => (
            vec![c(Green, [0.0, 0.0, 0.0], 0.04, 0.09), b(Metal, [0.0, 0.0, -0.055], [0.03, 0.03, 0.03]), b(Steel, [0.03, 0.0, -0.04], [0.01, 0.01, 0.05])],
            GunInfo { muzzle: Vec3::new(0.0, 0.0, -0.1), sight_y: 0.05 },
        ),
        Model::Bottle => (
            vec![c(Bottle, [0.0, 0.0, 0.0], 0.04, 0.16), c(Bottle, [0.0, 0.0, -0.12], 0.014, 0.08), b(Rag, [0.0, 0.0, -0.18], [0.03, 0.03, 0.06])],
            GunInfo { muzzle: Vec3::new(0.0, 0.0, -0.2), sight_y: 0.05 },
        ),
    }
}

#[derive(Component)]
pub struct ViewGun;

#[derive(Component)]
pub struct MuzzleFlash;

/// Spawn a gun (with gloved hands and sleeves) as a child of `parent`.
pub fn spawn_gun(commands: &mut Commands, a: &GunAssets, parent: Entity, model: Model) -> (Entity, GunInfo) {
    let layer = RenderLayers::layer(VIEW_LAYER);
    let root = commands.spawn((Transform::default(), Visibility::default(), ViewGun, layer.clone())).id();
    commands.entity(parent).add_child(root);
    let (ps, info) = parts(model);
    for p in ps {
        let mesh = match p.0 {
            P::Box => a.cube.clone(),
            P::Cyl => a.cyl.clone(),
        };
        let mat = match p.1 {
            M::Metal => a.gunmetal.clone(),
            M::Poly => a.polymer.clone(),
            M::Wood => a.wood.clone(),
            M::Tan => a.tan.clone(),
            M::Glass => a.glass.clone(),
            M::Steel => a.steel.clone(),
            M::Green => a.green.clone(),
            M::Bottle => a.bottle.clone(),
            M::Rag => a.rag.clone(),
        };
        let rot = if matches!(p.0, P::Cyl) { Quat::from_rotation_x(std::f32::consts::FRAC_PI_2) } else { Quat::from_rotation_x(p.4) };
        let e = commands.spawn((Mesh3d(mesh), MeshMaterial3d(mat), Transform::from_translation(p.2).with_rotation(rot).with_scale(p.3), NotShadowCaster, layer.clone())).id();
        commands.entity(root).add_child(e);
    }
    // hands: right on the grip, left on the fore-end
    let two_handed = !matches!(model, Model::Knife | Model::Grenade | Model::Bottle | Model::Pistol | Model::Revolver);
    let hand = |commands: &mut Commands, pos: Vec3, rot: Quat| {
        let h = commands.spawn((Mesh3d(a.cube.clone()), MeshMaterial3d(a.glove.clone()), Transform::from_translation(pos).with_rotation(rot).with_scale(Vec3::new(0.055, 0.06, 0.1)), NotShadowCaster, layer.clone())).id();
        let s = commands
            .spawn((
                Mesh3d(a.cube.clone()),
                MeshMaterial3d(a.sleeve.clone()),
                Transform::from_translation(pos + rot * Vec3::new(0.0, -0.02, 0.22)).with_rotation(rot).with_scale(Vec3::new(0.075, 0.075, 0.34)),
                NotShadowCaster,
                layer.clone(),
            ))
            .id();
        commands.entity(root).add_child(h);
        commands.entity(root).add_child(s);
    };
    hand(commands, Vec3::new(0.015, -0.05, 0.03), Quat::from_rotation_x(0.35) * Quat::from_rotation_y(-0.15));
    if two_handed {
        let fz = (info.muzzle.z * 0.55).max(-0.4);
        hand(commands, Vec3::new(-0.03, 0.0, fz), Quat::from_rotation_y(0.5) * Quat::from_rotation_x(0.25));
    } else if matches!(model, Model::Pistol | Model::Revolver) {
        hand(commands, Vec3::new(-0.025, -0.05, 0.02), Quat::from_rotation_y(0.4) * Quat::from_rotation_x(0.35));
    }
    // muzzle flash (hidden until firing)
    let f = commands
        .spawn((
            Mesh3d(a.flash_mesh.clone()),
            MeshMaterial3d(a.flash.clone()),
            Transform::from_translation(info.muzzle + Vec3::new(0.0, 0.0, -0.04)).with_scale(Vec3::new(0.09, 0.09, 0.14)),
            Visibility::Hidden,
            NotShadowCaster,
            MuzzleFlash,
            layer.clone(),
        ))
        .id();
    commands.entity(root).add_child(f);
    (root, info)
}
