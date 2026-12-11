//! The local player: FPS controller, weapon handling (hitscan, spread, recoil, ADS,
//! reload, knife, grenades), first-person view model animation and respawning.

use crate::audio::{Sfx, Sounds};
use crate::collision::CollisionWorld;
use crate::effects::{self, DecalQueue, FxAssets, Shake};
use crate::game::*;
use crate::grenades::{self, GrenadeAssets, GrenadeKind};
use crate::settings::{GameMode, Settings};
use crate::viewmodel::{self, GunAssets, MuzzleFlash, VIEW_LAYER};
use crate::weapons::{self, def, Category, Inventory, Model, WeaponId};
use bevy::anti_alias::smaa::Smaa;
use bevy::camera::visibility::RenderLayers;
use bevy::core_pipeline::tonemapping::{DebandDither, Tonemapping};
use bevy::input::mouse::{AccumulatedMouseMotion, AccumulatedMouseScroll};
use bevy::pbr::{DistanceFog, FogFalloff};
use bevy::post_process::bloom::Bloom;
use bevy::prelude::*;
use bevy::camera::Hdr;
use bevy::render::view::Msaa;
use bevy::window::{CursorGrabMode, CursorOptions, PrimaryWindow};
use rand::Rng;

#[derive(Component)]
pub struct MainCamera;

/// Inputs injected by scripted test runs.
#[derive(Resource, Default)]
pub struct TestInput {
    pub ads: bool,
}

/// View-model scale: guns are modelled at real size, then shrunk to sit nicely on screen.
const VM_SCALE: f32 = 0.72;

#[derive(Component)]
pub struct ViewCamera;

#[derive(Component)]
pub struct ViewAnchor;

#[derive(Component)]
pub struct Player {
    pub inv: Inventory,
    pub fire_cd: f32,
    pub reload_t: f32,
    pub draw_t: f32,
    pub ads: f32,
    pub recoil: Vec2,
    pub spray: f32,
    pub bob: f32,
    pub kick: f32,
    pub gun: Option<Entity>,
    pub gun_model: Option<Model>,
    pub sight_y: f32,
    pub melee_t: f32,
    pub throw_t: f32,
    pub pending_throw: Option<(GrenadeKind, f32)>,
    pub flash_t: f32,
    pub wheel_open: bool,
    pub last_primary: WeaponId,
    pub sprinting: bool,
    pub crouch: f32,
    pub land_dip: f32,
    pub sway: Vec2,
}

impl Player {
    pub fn new(inv: Inventory) -> Self {
        Self {
            inv,
            fire_cd: 0.0,
            reload_t: 0.0,
            draw_t: 0.4,
            ads: 0.0,
            recoil: Vec2::ZERO,
            spray: 0.0,
            bob: 0.0,
            kick: 0.0,
            gun: None,
            gun_model: None,
            sight_y: 0.1,
            melee_t: 0.0,
            throw_t: 0.0,
            pending_throw: None,
            flash_t: 0.0,
            wheel_open: false,
            last_primary: WeaponId::Ak7,
            sprinting: false,
            crouch: 0.0,
            land_dip: 0.0,
            sway: Vec2::ZERO,
        }
    }

    pub fn weapon(&self) -> weapons::WeaponDef {
        def(self.inv.cur().id)
    }

    pub fn equip(&mut self, idx: usize) {
        if idx == self.inv.current || idx >= self.inv.slots.len() {
            return;
        }
        let id = self.inv.slots[idx].id;
        if !self.inv.has(id) {
            return;
        }
        self.inv.previous = self.inv.current;
        self.inv.current = idx;
        self.reload_t = 0.0;
        self.draw_t = def(id).draw;
        self.ads = 0.0;
        self.pending_throw = None;
        if matches!(def(id).cat, Category::Rifle | Category::Smg | Category::Shotgun | Category::Sniper | Category::Heavy) {
            self.last_primary = id;
        }
    }

    pub fn equip_id(&mut self, id: WeaponId) {
        if let Some(i) = self.inv.index_of(id) {
            self.equip(i);
        }
    }
}

pub fn spawn_player(commands: &mut Commands, settings: &Settings, map: &crate::maps::MapDef, pos: Vec3, mode: GameMode) -> Entity {
    let inv = match mode {
        GameMode::Deathmatch => Inventory::full_deathmatch(),
        GameMode::Zombies => {
            let mut i = Inventory::new(&[WeaponId::Knife, WeaponId::P9, WeaponId::Frag, WeaponId::Smoke, WeaponId::Molotov]);
            for s in &mut i.slots {
                if def(s.id).cat == Category::Throwable {
                    s.mag = 1;
                }
            }
            i.current = 1;
            i
        }
    };
    let faction = if mode == GameMode::Zombies { Faction::Human } else { Faction::Solo };
    let mut c = Combatant::new("Tú", faction, true);
    c.spawn_protect = 1.5;
    let player = commands
        .spawn((
            Transform::from_translation(pos),
            Visibility::default(),
            c,
            Mover::new(PLAYER_RADIUS, PLAYER_HEIGHT),
            Player::new(inv),
            InMatch,
        ))
        .id();

    let fog = DistanceFog { color: map.fog, directional_light_color: Color::NONE, directional_light_exponent: 8.0, falloff: FogFalloff::Linear { start: map.fog_start, end: map.fog_end } };
    let msaa = if settings.msaa { Msaa::Sample4 } else { Msaa::Off };
    let cam = commands
        .spawn((
            Camera3d::default(),
            Camera { order: 0, ..default() },
            Projection::Perspective(PerspectiveProjection { fov: settings.fov.to_radians(), near: 0.05, far: 2000.0, ..default() }),
            Transform::from_xyz(0.0, EYE_HEIGHT, 0.0),
            fog,
            msaa,
            Hdr,
            Tonemapping::TonyMcMapface,
            SpatialListener::new(0.3),
            MainCamera,
            InMatch,
        ))
        .id();
    if settings.bloom {
        commands.entity(cam).insert(Bloom { intensity: 0.12, ..Bloom::NATURAL });
    }
    if !settings.msaa {
        commands.entity(cam).insert(Smaa::default());
    }
    commands.entity(player).add_child(cam);

    let view = commands
        .spawn((
            Camera3d::default(),
            Camera { order: 1, clear_color: ClearColorConfig::None, ..default() },
            Projection::Perspective(PerspectiveProjection { fov: 62f32.to_radians(), near: 0.01, far: 10.0, ..default() }),
            Transform::default(),
            msaa,
            Hdr,
            // the scene is already tonemapped by the main camera (shared target)
            Tonemapping::None,
            DebandDither::Disabled,
            RenderLayers::layer(VIEW_LAYER),
            IsDefaultUiCamera,
            ViewCamera,
        ))
        .id();
    commands.entity(cam).add_child(view);
    let anchor = commands.spawn((Transform::default(), Visibility::default(), ViewAnchor)).id();
    commands.entity(view).add_child(anchor);
    player
}

pub fn grab_cursor(mut q: Query<&mut CursorOptions, With<PrimaryWindow>>) {
    if let Ok(mut c) = q.single_mut() {
        c.grab_mode = CursorGrabMode::Locked;
        c.visible = false;
    }
}

pub fn release_cursor(mut q: Query<&mut CursorOptions, With<PrimaryWindow>>) {
    if let Ok(mut c) = q.single_mut() {
        c.grab_mode = CursorGrabMode::None;
        c.visible = true;
    }
}

// ------------------------------------------------------------------ look & move

pub fn player_look(
    motion: Res<AccumulatedMouseMotion>,
    settings: Res<Settings>,
    mut q: Query<(&mut Mover, &mut Player, &mut Transform, &Combatant)>,
    mut cam: Query<&mut Transform, (With<MainCamera>, Without<Player>)>,
    time: Res<Time>,
    shake: Res<Shake>,
) {
    let Ok((mut m, mut p, mut t, c)) = q.single_mut() else { return };
    let dt = time.delta_secs();
    if !p.wheel_open && c.alive {
        let zoom = if p.ads > 0.5 { (def(p.inv.cur().id).ads_fov / settings.fov).clamp(0.25, 1.0) } else { 1.0 };
        let sens = 0.0022 * settings.sensitivity * zoom;
        let inv = if settings.invert_y { -1.0 } else { 1.0 };
        m.yaw -= motion.delta.x * sens;
        m.pitch = (m.pitch - motion.delta.y * sens * inv).clamp(-1.5, 1.5);
        p.sway = p.sway * 0.85 + Vec2::new(motion.delta.x, motion.delta.y) * 0.00025;
    }
    // recoil recovers toward zero
    let rec = 1.0 - (-6.0 * dt).exp();
    let r = p.recoil;
    p.recoil = r - r * rec;
    t.rotation = Quat::from_rotation_y(m.yaw);
    if let Ok(mut ct) = cam.single_mut() {
        let mut rng = rand::rng();
        let sh = shake.0 * shake.0 * 0.05;
        let eye = if c.alive { EYE_HEIGHT - p.crouch * 0.5 - p.land_dip * 0.08 } else { 0.35 };
        ct.translation = Vec3::new(rng.random_range(-sh..=sh.max(1e-6)), eye + rng.random_range(-sh..=sh.max(1e-6)), 0.0);
        let roll = if c.alive { 0.0 } else { 0.6 };
        ct.rotation = Quat::from_rotation_x(m.pitch + p.recoil.x) * Quat::from_rotation_y(p.recoil.y) * Quat::from_rotation_z(roll);
    }
}

pub fn player_move(
    keys: Res<ButtonInput<KeyCode>>,
    time: Res<Time>,
    world: Res<CollisionWorld>,
    sounds: Res<Sounds>,
    settings: Res<Settings>,
    mut commands: Commands,
    mut q: Query<(&mut Transform, &mut Mover, &mut Player, &Combatant)>,
) {
    let Ok((mut t, mut m, mut p, c)) = q.single_mut() else { return };
    let dt = time.delta_secs();
    if !c.alive {
        let mut feet = t.translation;
        step_mover(&world, &mut feet, &mut m, Vec3::ZERO, 8.0, false, dt);
        t.translation = feet;
        return;
    }
    let mut input = Vec2::ZERO;
    if keys.pressed(KeyCode::KeyW) {
        input.y += 1.0;
    }
    if keys.pressed(KeyCode::KeyS) {
        input.y -= 1.0;
    }
    if keys.pressed(KeyCode::KeyA) {
        input.x -= 1.0;
    }
    if keys.pressed(KeyCode::KeyD) {
        input.x += 1.0;
    }
    let input = input.normalize_or_zero();
    let crouching = keys.pressed(KeyCode::ControlLeft) || keys.pressed(KeyCode::KeyC);
    p.crouch += ((if crouching { 1.0 } else { 0.0 }) - p.crouch) * (1.0 - (-12.0 * dt).exp());
    m.height = PLAYER_HEIGHT - p.crouch * 0.5;
    let walking = keys.pressed(KeyCode::AltLeft);
    p.sprinting = keys.pressed(KeyCode::ShiftLeft) && input.y > 0.5 && !crouching && p.ads < 0.2;
    let w = p.weapon();
    let mut speed = if p.sprinting { SPRINT_SPEED } else { WALK_SPEED };
    speed *= w.speed;
    speed *= 1.0 - p.ads * 0.4;
    if crouching {
        speed *= 0.45;
    }
    if walking {
        speed *= 0.5;
    }
    let fwd = m.forward();
    let right = Vec3::new(-fwd.z, 0.0, fwd.x);
    let wish = (fwd * input.y + right * input.x) * speed;
    let was_ground = m.on_ground;
    let fall_speed = m.vel.y;
    let mut feet = t.translation;
    let jump = keys.just_pressed(KeyCode::Space) && !crouching;
    step_mover(&world, &mut feet, &mut m, wish, 12.0, jump, dt);
    t.translation = feet;
    if !was_ground && m.on_ground && fall_speed < -4.0 {
        p.land_dip = 1.0;
        sounds.play(&mut commands, Sfx::Step, settings.volume * 0.6);
    }
    p.land_dip = (p.land_dip - dt * 4.0).max(0.0);
    let hs = Vec2::new(m.vel.x, m.vel.z).length();
    if m.on_ground && hs > 1.0 {
        p.bob += dt * hs * 1.25;
        m.step_timer -= dt * hs;
        if m.step_timer <= 0.0 {
            m.step_timer = 2.6;
            if !walking && !crouching {
                sounds.play(&mut commands, Sfx::Step, settings.volume * 0.28);
            }
        }
    }
}

// ------------------------------------------------------------------ weapons

#[allow(clippy::too_many_arguments)]
pub fn player_weapons(
    mut commands: Commands,
    time: Res<Time>,
    keys: Res<ButtonInput<KeyCode>>,
    mouse: Res<ButtonInput<MouseButton>>,
    scroll: Res<AccumulatedMouseScroll>,
    res: (Res<CollisionWorld>, Res<Actors>, Res<Sounds>, Res<Settings>, Res<FxAssets>, Res<GrenadeAssets>),
    mut q: Query<(Entity, &Transform, &Mover, &mut Player, &Combatant)>,
    cam: Query<&GlobalTransform, With<MainCamera>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut dmg: MessageWriter<Damage>,
    mut noises: ResMut<Noises>,
    mut decals: ResMut<DecalQueue>,
    test: Res<TestInput>,
) {
    let (world, actors, sounds, settings, fx, ga) = res;
    let Ok((me, t, m, mut p, c)) = q.single_mut() else { return };
    let Ok(cam_t) = cam.single() else { return };
    let dt = time.delta_secs();
    let vol = settings.volume;
    p.fire_cd = (p.fire_cd - dt).max(0.0);
    p.draw_t = (p.draw_t - dt).max(0.0);
    p.melee_t = (p.melee_t - dt).max(0.0);
    p.throw_t = (p.throw_t - dt).max(0.0);
    p.flash_t = (p.flash_t - dt).max(0.0);
    p.kick = (p.kick - dt * 9.0).max(0.0);
    p.spray = (p.spray - dt * 2.5).max(0.0);
    if !c.alive || p.wheel_open {
        p.ads = (p.ads - dt * 8.0).max(0.0);
        return;
    }

    // --- switching
    let mut switch_to: Option<usize> = None;
    let digit = [KeyCode::Digit1, KeyCode::Digit2, KeyCode::Digit3, KeyCode::Digit4, KeyCode::Digit5];
    if keys.just_pressed(digit[0]) {
        switch_to = p.inv.index_of(p.last_primary);
    }
    if keys.just_pressed(digit[1]) {
        let cur = p.inv.cur().id;
        let pick = if cur == WeaponId::P9 && p.inv.has(WeaponId::D50) { WeaponId::D50 } else if p.inv.has(WeaponId::P9) { WeaponId::P9 } else { WeaponId::D50 };
        switch_to = p.inv.index_of(pick);
    }
    if keys.just_pressed(digit[2]) {
        switch_to = p.inv.index_of(WeaponId::Knife);
    }
    if keys.just_pressed(digit[3]) {
        // cycle through grenades we have
        let order = [WeaponId::Frag, WeaponId::Smoke, WeaponId::Molotov];
        let cur = p.inv.cur().id;
        let start = order.iter().position(|w| *w == cur).map(|i| i + 1).unwrap_or(0);
        for k in 0..3 {
            let id = order[(start + k) % 3];
            if p.inv.has(id) {
                switch_to = p.inv.index_of(id);
                break;
            }
        }
    }
    if keys.just_pressed(KeyCode::KeyG) {
        // quick smoke
        switch_to = p.inv.index_of(WeaponId::Smoke).filter(|_| p.inv.has(WeaponId::Smoke));
    }
    if keys.just_pressed(KeyCode::KeyF) {
        switch_to = p.inv.index_of(WeaponId::Molotov).filter(|_| p.inv.has(WeaponId::Molotov));
    }
    if scroll.delta.y.abs() > 0.1 {
        let n = p.inv.slots.len();
        let dir: i32 = if scroll.delta.y > 0.0 { -1 } else { 1 };
        let mut i = p.inv.current as i32;
        for _ in 0..n {
            i = (i + dir).rem_euclid(n as i32);
            if p.inv.has(p.inv.slots[i as usize].id) {
                break;
            }
        }
        switch_to = Some(i as usize);
    }
    if keys.just_pressed(KeyCode::KeyX) {
        switch_to = Some(p.inv.previous);
    }
    if let Some(i) = switch_to {
        let before = p.inv.current;
        p.equip(i);
        if p.inv.current != before {
            sounds.play(&mut commands, Sfx::Draw, vol * 0.5);
        }
    }

    let w = p.weapon();
    let eye = cam_t.translation();
    let fwd = cam_t.forward().as_vec3();
    let right = cam_t.right().as_vec3();
    let up = cam_t.up().as_vec3();
    let muzzle_world = eye + fwd * 0.7 + right * (0.18 * (1.0 - p.ads)) - up * (0.14 * (1.0 - p.ads) + 0.04);

    // --- grenades
    if w.cat == Category::Throwable {
        p.ads = 0.0;
        let kind = GrenadeKind::from_weapon(w.id).unwrap();
        if p.pending_throw.is_none() && p.draw_t <= 0.0 && p.throw_t <= 0.0 && p.inv.cur().mag > 0 {
            if mouse.just_pressed(MouseButton::Left) {
                p.pending_throw = Some((kind, 1.0));
            } else if mouse.just_pressed(MouseButton::Right) {
                p.pending_throw = Some((kind, 0.45));
            }
        }
        // throw on release (or immediately if already released)
        if let Some((k, power)) = p.pending_throw {
            let held = if power > 0.9 { mouse.pressed(MouseButton::Left) } else { mouse.pressed(MouseButton::Right) };
            if !held {
                let vel = (fwd + Vec3::Y * 0.12).normalize() * (17.0 * power) + m.vel * 0.6;
                grenades::throw(&mut commands, &ga, k, eye + fwd * 0.5 - up * 0.1, vel, Some(me));
                sounds.play(&mut commands, Sfx::Knife, vol * 0.4);
                p.pending_throw = None;
                p.throw_t = 0.55;
                p.kick = 1.0;
                let s = p.inv.cur_mut();
                s.mag = s.mag.saturating_sub(1);
            }
        }
        if p.throw_t > 0.0 && p.throw_t < 0.25 && p.inv.cur().mag == 0 {
            p.inv.fallback();
            p.draw_t = p.weapon().draw;
        }
        return;
    }

    // --- knife
    if w.cat == Category::Melee {
        p.ads = 0.0;
        if (mouse.pressed(MouseButton::Left) || mouse.just_pressed(MouseButton::Right)) && p.melee_t <= 0.0 && p.draw_t <= 0.0 {
            let heavy = mouse.just_pressed(MouseButton::Right);
            p.melee_t = if heavy { 1.0 } else { 0.5 };
            sounds.play(&mut commands, Sfx::Knife, vol * 0.7);
            let dmg_amt = if heavy { 90.0 } else { w.damage };
            let mut hit_any = false;
            for yaw in [-0.25f32, 0.0, 0.25] {
                let d = Quat::from_axis_angle(up, yaw) * fwd;
                if let Some(h) = trace_shot(&world, &actors, me, eye, d, w.range) {
                    if let Some((target, _)) = h.actor {
                        dmg.write(Damage { target, attacker: Some(me), amount: dmg_amt, headshot: false, weapon: w.id, pen: 0.8, point: h.point, dir: d });
                        effects::blood(&mut commands, &fx, &mut mats, h.point, d, true);
                        sounds.play(&mut commands, Sfx::Hit, vol * 0.6);
                        hit_any = true;
                        break;
                    }
                }
            }
            if !hit_any {
                if let Some(h) = trace_shot(&world, &actors, me, eye, fwd, w.range) {
                    effects::impact(&mut commands, &fx, &mut mats, h.point, h.normal, &mut decals);
                }
            }
        }
        return;
    }

    // --- reload
    let slot = p.inv.cur().clone();
    let want_reload = keys.just_pressed(KeyCode::KeyR) && slot.mag < w.mag && slot.reserve > 0;
    if p.reload_t <= 0.0 && (want_reload || (slot.mag == 0 && slot.reserve > 0 && mouse.pressed(MouseButton::Left) && p.fire_cd <= 0.0)) && p.draw_t <= 0.0 {
        p.reload_t = w.reload;
        sounds.play(&mut commands, Sfx::Reload, vol * 0.6);
    }
    if p.reload_t > 0.0 {
        p.reload_t -= dt;
        if p.reload_t <= 0.0 {
            p.reload_t = 0.0;
            let s = p.inv.cur_mut();
            let need = w.mag - s.mag;
            let take = need.min(s.reserve);
            s.mag += take;
            s.reserve -= take;
        }
    }

    // --- aim down sights
    let ads_target = if (mouse.pressed(MouseButton::Right) || test.ads) && p.reload_t <= 0.0 && !p.sprinting { 1.0 } else { 0.0 };
    let ads_speed = if w.scope { 5.0 } else { 7.0 };
    p.ads += (ads_target - p.ads).clamp(-dt * ads_speed * 1.5, dt * ads_speed);

    // --- fire
    let trigger = if w.auto { mouse.pressed(MouseButton::Left) } else { mouse.just_pressed(MouseButton::Left) };
    if trigger && p.fire_cd <= 0.0 && p.draw_t <= 0.0 && p.reload_t <= 0.0 && !p.sprinting {
        if slot.mag == 0 {
            if mouse.just_pressed(MouseButton::Left) {
                sounds.play(&mut commands, Sfx::Empty, vol * 0.6);
            }
            p.fire_cd = 0.2;
        } else {
            p.inv.cur_mut().mag -= 1;
            p.fire_cd = 60.0 / w.rpm;
            let mut rng = rand::rng();
            let speed = Vec2::new(m.vel.x, m.vel.z).length();
            let moving = (speed / WALK_SPEED).min(1.3);
            let airborne = if m.on_ground { 0.0 } else { 0.08 };
            let mut spread = w.spread + w.move_spread * moving + airborne + p.spray * w.spread * 1.5;
            spread *= 1.0 - p.crouch * 0.3;
            spread *= 1.0 + (w.ads_spread - 1.0) * p.ads;
            if w.scope && p.ads < 0.9 {
                spread = spread.max(0.04); // no-scope penalty
            }
            for _ in 0..w.pellets {
                let a = rng.random_range(0.0..std::f32::consts::TAU);
                let r = spread * rng.random::<f32>().sqrt();
                let dir = (fwd + right * (a.cos() * r) + up * (a.sin() * r)).normalize();
                let hit = trace_shot(&world, &actors, me, eye, dir, w.range);
                let end = hit.as_ref().map(|h| h.point).unwrap_or(eye + dir * w.range);
                if w.pellets == 1 || rng.random::<f32>() < 0.35 {
                    effects::tracer(&mut commands, &fx, muzzle_world, end);
                }
                if let Some(h) = hit {
                    if let Some((target, head)) = h.actor {
                        let falloff = (1.0 - (h.t / w.range).powi(2) * 0.4).max(0.5);
                        let amount = w.damage * falloff * if head { w.headshot } else { 1.0 };
                        dmg.write(Damage { target, attacker: Some(me), amount, headshot: head, weapon: w.id, pen: w.pen, point: h.point, dir });
                        effects::blood(&mut commands, &fx, &mut mats, h.point, dir, head);
                    } else {
                        effects::impact(&mut commands, &fx, &mut mats, h.point, h.normal, &mut decals);
                    }
                }
            }
            // recoil: climbing pattern with growing horizontal wander
            let climb = w.recoil * (1.0 + p.spray * 0.35) * (1.0 - p.ads * 0.3) * (1.0 - p.crouch * 0.2);
            p.recoil.x += climb;
            p.recoil.y += rng.random_range(-w.recoil_yaw..w.recoil_yaw) * (1.0 + p.spray * 0.5);
            p.spray = (p.spray + 1.0).min(10.0);
            p.kick = 1.0;
            p.flash_t = 0.05;
            sounds.play(&mut commands, Sfx::Shot(w.sound), vol * 0.75);
            effects::muzzle_light(&mut commands, muzzle_world);
            noises.0.push((t.translation, me, 0.0));
        }
    }
}

// ------------------------------------------------------------------ view model

#[allow(clippy::too_many_arguments)]
pub fn update_viewmodel(
    mut commands: Commands,
    time: Res<Time>,
    settings: Res<Settings>,
    ga: Res<GunAssets>,
    mut q: Query<(&mut Player, &Mover, &Combatant)>,
    anchor: Query<Entity, With<ViewAnchor>>,
    mut tq: Query<&mut Transform, (Without<Player>, Without<MainCamera>)>,
    mut flashes: Query<&mut Visibility, With<MuzzleFlash>>,
    mut proj: Query<&mut Projection, With<MainCamera>>,
    mut view_proj: Query<&mut Projection, (With<ViewCamera>, Without<MainCamera>)>,
) {
    let Ok((mut p, m, c)) = q.single_mut() else { return };
    let Ok(anchor) = anchor.single() else { return };
    let w = p.weapon();
    let now = time.elapsed_secs();

    if p.gun_model != Some(w.model) || (p.gun.is_none()) {
        if let Some(g) = p.gun.take() {
            commands.entity(g).despawn();
        }
        let (g, info) = viewmodel::spawn_gun(&mut commands, &ga, anchor, w.model);
        p.gun = Some(g);
        p.gun_model = Some(w.model);
        p.sight_y = info.sight_y;
    }
    let scoped = w.scope && p.ads > 0.85;
    let Some(g) = p.gun else { return };
    if let Ok(mut gt) = tq.get_mut(g) {
        let ads = p.ads * p.ads * (3.0 - 2.0 * p.ads);
        let hip = Vec3::new(0.15, -0.155, -0.34);
        let aim = Vec3::new(0.0, -p.sight_y * VM_SCALE, -0.25);
        let mut pos = hip.lerp(aim, ads);
        let speed = Vec2::new(m.vel.x, m.vel.z).length();
        let bob_amt = (speed / WALK_SPEED).min(1.4) * (1.0 - ads * 0.85) * if m.on_ground { 1.0 } else { 0.2 };
        pos.x += (p.bob).sin() * 0.012 * bob_amt;
        pos.y += (p.bob * 2.0).sin().abs() * -0.012 * bob_amt - p.land_dip * 0.03;
        pos.y += (now * 1.6).sin() * 0.002 * (1.0 - ads);
        let mut rot = Quat::IDENTITY;
        // sway against mouse motion
        pos.x -= p.sway.x * 0.6 * (1.0 - ads * 0.7);
        pos.y += p.sway.y * 0.6 * (1.0 - ads * 0.7);
        rot *= Quat::from_rotation_z(-p.sway.x * 3.0);
        // recoil kick
        pos.z += p.kick * 0.05 * (1.0 - ads * 0.5);
        rot *= Quat::from_rotation_x(p.kick * 0.06);
        // sprint pose
        if p.sprinting {
            pos += Vec3::new(-0.05, -0.04, 0.04);
            rot *= Quat::from_rotation_y(0.6) * Quat::from_rotation_x(-0.25);
        }
        // reload dip
        if p.reload_t > 0.0 {
            let k = (p.reload_t / w.reload).clamp(0.0, 1.0);
            let dip = (k * std::f32::consts::PI).sin();
            pos.y -= dip * 0.12;
            rot *= Quat::from_rotation_z(dip * 0.6) * Quat::from_rotation_x(dip * 0.3);
        }
        // draw
        if p.draw_t > 0.0 {
            let k = (p.draw_t / w.draw.max(0.01)).clamp(0.0, 1.0);
            pos.y -= k * k * 0.3;
            rot *= Quat::from_rotation_x(-k * 0.8);
        }
        // knife swing
        if w.cat == Category::Melee && p.melee_t > 0.0 {
            let k = 1.0 - (p.melee_t / 0.5).min(1.0);
            let s = (k * std::f32::consts::PI).sin();
            pos += Vec3::new(-0.15 * s, 0.05 * s, -0.15 * s);
            rot *= Quat::from_rotation_y(1.2 * s) * Quat::from_rotation_z(0.5 * s);
        }
        // throw arc
        if w.cat == Category::Throwable {
            if p.pending_throw.is_some() {
                pos += Vec3::new(0.05, 0.1, 0.15);
                rot *= Quat::from_rotation_x(0.7);
            }
            if p.throw_t > 0.0 {
                let k = p.throw_t / 0.55;
                pos += Vec3::new(0.0, -0.3 * (1.0 - k), -0.2 * k);
            }
        }
        if !c.alive {
            pos.y -= 1.0;
        }
        gt.translation = pos;
        gt.rotation = rot;
        gt.scale = if scoped { Vec3::ZERO } else { Vec3::splat(VM_SCALE) };
    }
    for mut v in &mut flashes {
        *v = if p.flash_t > 0.0 && !scoped { Visibility::Visible } else { Visibility::Hidden };
    }
    if let Ok(mut pr) = proj.single_mut() {
        if let Projection::Perspective(pp) = pr.as_mut() {
            let target = settings.fov + (w.ads_fov - settings.fov) * p.ads;
            let target = if w.scope && p.ads > 0.85 { w.ads_fov } else { target.max(w.ads_fov.max(40.0)) };
            pp.fov = target.to_radians();
        }
    }
    if let Ok(mut pr) = view_proj.single_mut() {
        if let Projection::Perspective(pp) = pr.as_mut() {
            pp.fov = (62.0 - p.ads * 8.0f32).to_radians();
        }
    }
}

/// Decays screen shake.
pub fn decay_shake(time: Res<Time>, mut s: ResMut<Shake>) {
    s.0 = (s.0 - time.delta_secs() * 1.6).max(0.0);
}
