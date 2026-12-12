//! Every sound is synthesized at startup into in-memory WAV files: no external assets.

use bevy::audio::{AudioSource, PlaybackMode, Volume};
use bevy::prelude::*;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Sfx {
    Shot(u8),
    Reload,
    Empty,
    Draw,
    Knife,
    Hit,
    Headshot,
    Kill,
    Hurt,
    Step,
    Bounce,
    Explosion,
    Fire,
    Smoke,
    Glass,
    Groan,
    ZombieAttack,
    Pickup,
    Click,
    Whiz,
}

#[derive(Resource, Default)]
pub struct Sounds {
    map: HashMap<Sfx, Handle<AudioSource>>,
}

const RATE: u32 = 44100;

struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (self.0 as f32 / u32::MAX as f32) * 2.0 - 1.0
    }
}

fn wav(samples: &[f32]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&RATE.to_le_bytes());
    out.extend_from_slice(&(RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    let peak = samples.iter().fold(0.0f32, |a, s| a.max(s.abs())).max(1e-6);
    let gain = if peak > 0.98 { 0.98 / peak } else { 1.0 };
    for s in samples {
        let v = ((s * gain).clamp(-1.0, 1.0) * 32767.0) as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// One-pole low-pass filter in place.
fn lowpass(s: &mut [f32], cutoff: f32) {
    let a = (-std::f32::consts::TAU * cutoff / RATE as f32).exp();
    let mut y = 0.0;
    for x in s.iter_mut() {
        y = (1.0 - a) * *x + a * y;
        *x = y;
    }
}

fn highpass(s: &mut [f32], cutoff: f32) {
    let mut lp = s.to_vec();
    lowpass(&mut lp, cutoff);
    for (x, l) in s.iter_mut().zip(lp) {
        *x -= l;
    }
}

fn len(sec: f32) -> usize {
    (sec * RATE as f32) as usize
}

fn gunshot(kind: u8) -> Vec<f32> {
    // (duration, crack cutoff, body freq, body amount, tail, gain)
    let (dur, cut, body, body_amt, tail, gain) = match kind {
        1 => (0.35, 5000.0, 160.0, 0.6, 9.0, 0.8),
        2 => (0.7, 3500.0, 90.0, 1.0, 5.0, 1.0),
        3 => (0.3, 6000.0, 170.0, 0.5, 11.0, 0.7),
        4 => (0.8, 2600.0, 70.0, 1.2, 5.0, 1.0),
        5 => (0.55, 4200.0, 110.0, 0.9, 7.0, 0.9),
        6 => (0.45, 5200.0, 130.0, 0.7, 8.0, 0.85),
        7 => (0.9, 3800.0, 85.0, 1.0, 4.0, 1.0),
        8 => (1.2, 3000.0, 60.0, 1.3, 3.0, 1.0),
        _ => (0.4, 4000.0, 120.0, 0.8, 8.0, 0.8),
    };
    let n = len(dur);
    let mut rng = Rng(0x1234 + kind as u32 * 77);
    let mut crack: Vec<f32> = (0..n).map(|_| rng.next()).collect();
    lowpass(&mut crack, cut);
    let mut out = vec![0.0; n];
    for i in 0..n {
        let t = i as f32 / RATE as f32;
        let env_c = (-t * 60.0).exp() + 0.25 * (-t * tail).exp();
        let env_b = (-t * 18.0).exp();
        let f = body * (1.0 + 2.0 * (-t * 40.0).exp());
        let b = (std::f32::consts::TAU * f * t).sin() * env_b * body_amt;
        out[i] = (crack[i] * env_c * 1.6 + b) * gain;
    }
    // room echo
    let d = len(0.07);
    for i in d..n {
        out[i] += out[i - d] * 0.18;
    }
    out
}

fn noise_burst(sec: f32, cut: f32, decay: f32, seed: u32) -> Vec<f32> {
    let n = len(sec);
    let mut rng = Rng(seed);
    let mut s: Vec<f32> = (0..n).map(|_| rng.next()).collect();
    lowpass(&mut s, cut);
    for (i, x) in s.iter_mut().enumerate() {
        let t = i as f32 / RATE as f32;
        *x *= (-t * decay).exp();
    }
    s
}

fn tone(freq: f32, sec: f32, decay: f32) -> Vec<f32> {
    (0..len(sec))
        .map(|i| {
            let t = i as f32 / RATE as f32;
            (std::f32::consts::TAU * freq * t).sin() * (-t * decay).exp()
        })
        .collect()
}

fn clicks(times: &[(f32, f32)], total: f32) -> Vec<f32> {
    let mut out = vec![0.0; len(total)];
    for (k, &(at, pitch)) in times.iter().enumerate() {
        let c = noise_burst(0.05, 3000.0 * pitch, 90.0, 99 + k as u32);
        let m = tone(900.0 * pitch, 0.04, 120.0);
        let o = len(at);
        for i in 0..c.len() {
            if o + i < out.len() {
                out[o + i] += c[i] * 0.8 + m[i.min(m.len() - 1)] * 0.3;
            }
        }
    }
    out
}

fn synth(s: Sfx) -> Vec<f32> {
    match s {
        Sfx::Shot(k) => gunshot(k),
        Sfx::Reload => clicks(&[(0.0, 1.0), (0.25, 0.8), (0.7, 1.2), (0.85, 0.9)], 1.0),
        Sfx::Empty => clicks(&[(0.0, 1.5)], 0.08),
        Sfx::Draw => clicks(&[(0.0, 0.7), (0.12, 1.1)], 0.25),
        Sfx::Knife => {
            let mut s = noise_burst(0.25, 6000.0, 14.0, 5);
            highpass(&mut s, 1500.0);
            for (i, x) in s.iter_mut().enumerate() {
                let t = i as f32 / RATE as f32;
                *x *= (t * 40.0).min(1.0);
            }
            s
        }
        Sfx::Hit => {
            let mut s = tone(1800.0, 0.06, 60.0);
            let n = noise_burst(0.06, 4000.0, 80.0, 7);
            for (a, b) in s.iter_mut().zip(n) {
                *a = *a * 0.5 + b * 0.5;
            }
            s
        }
        Sfx::Headshot => {
            let mut a = tone(2600.0, 0.2, 18.0);
            let b = tone(3900.0, 0.2, 25.0);
            for (x, y) in a.iter_mut().zip(b) {
                *x = *x * 0.6 + y * 0.4;
            }
            a
        }
        Sfx::Kill => {
            let mut a = tone(880.0, 0.25, 10.0);
            let b = tone(1320.0, 0.25, 10.0);
            for (i, (x, y)) in a.iter_mut().zip(b).enumerate() {
                *x = if i < len(0.08) { *x } else { y };
            }
            a
        }
        Sfx::Hurt => {
            let mut s = noise_burst(0.3, 700.0, 10.0, 11);
            let t = tone(140.0, 0.3, 9.0);
            for (a, b) in s.iter_mut().zip(t) {
                *a = *a * 0.8 + b * 0.5;
            }
            s
        }
        Sfx::Step => {
            let mut s = noise_burst(0.12, 900.0, 35.0, 13);
            highpass(&mut s, 80.0);
            s
        }
        Sfx::Bounce => {
            let mut a = tone(620.0, 0.15, 30.0);
            let b = noise_burst(0.15, 2500.0, 45.0, 17);
            for (x, y) in a.iter_mut().zip(b) {
                *x = *x * 0.5 + y;
            }
            a
        }
        Sfx::Explosion => {
            let n = len(2.2);
            let mut rng = Rng(23);
            let mut s: Vec<f32> = (0..n).map(|_| rng.next()).collect();
            lowpass(&mut s, 900.0);
            for (i, x) in s.iter_mut().enumerate() {
                let t = i as f32 / RATE as f32;
                let boom = (std::f32::consts::TAU * (45.0 + 60.0 * (-t * 8.0).exp()) * t).sin() * (-t * 3.0).exp();
                *x = *x * ((-t * 2.2).exp() * 1.8) + boom * 1.2;
            }
            s
        }
        Sfx::Fire => {
            // seamless-ish crackling loop
            let n = len(2.0);
            let mut rng = Rng(29);
            let mut s: Vec<f32> = (0..n).map(|_| rng.next() * 0.25).collect();
            lowpass(&mut s, 1800.0);
            let mut r2 = Rng(31);
            for i in 0..n {
                if r2.next() > 0.9985 {
                    for k in 0..200.min(n - i) {
                        s[i + k] += r2.next() * (-(k as f32) / 40.0).exp() * 0.9;
                    }
                }
            }
            // fade the edges so the loop seam is soft
            let f = len(0.05);
            for i in 0..f {
                let g = i as f32 / f as f32;
                s[i] *= g;
                s[n - 1 - i] *= g;
            }
            s
        }
        Sfx::Smoke => {
            let mut s = noise_burst(2.5, 5000.0, 1.2, 37);
            highpass(&mut s, 800.0);
            for (i, x) in s.iter_mut().enumerate() {
                let t = i as f32 / RATE as f32;
                *x *= (t * 8.0).min(1.0) * 0.6;
            }
            s
        }
        Sfx::Glass => {
            let mut s = noise_burst(0.6, 9000.0, 7.0, 41);
            highpass(&mut s, 2500.0);
            let t1 = tone(3100.0, 0.6, 9.0);
            let t2 = tone(4700.0, 0.6, 12.0);
            for ((a, b), c) in s.iter_mut().zip(t1).zip(t2) {
                *a += b * 0.3 + c * 0.2;
            }
            s
        }
        Sfx::Groan => {
            let n = len(1.2);
            let mut rng = Rng(43);
            let mut s = vec![0.0; n];
            let mut ph = 0.0f32;
            for (i, x) in s.iter_mut().enumerate() {
                let t = i as f32 / RATE as f32;
                let f = 95.0 + 25.0 * (t * 3.0).sin() + rng.next() * 6.0;
                ph += f / RATE as f32;
                let saw = (ph.fract() * 2.0 - 1.0) * 0.6;
                let env = (t * 5.0).min(1.0) * (1.0 - t / 1.2).max(0.0);
                *x = (saw + rng.next() * 0.25) * env;
            }
            lowpass(&mut s, 900.0);
            s
        }
        Sfx::ZombieAttack => {
            let mut s = noise_burst(0.4, 1400.0, 8.0, 47);
            let t = tone(110.0, 0.4, 6.0);
            for (a, b) in s.iter_mut().zip(t) {
                *a = *a + b * 0.6;
            }
            s
        }
        Sfx::Pickup => {
            let mut a = tone(660.0, 0.2, 12.0);
            let b = tone(990.0, 0.2, 12.0);
            let h = len(0.07);
            for i in 0..a.len() {
                a[i] = if i < h { a[i] } else { b[i] };
            }
            a
        }
        Sfx::Click => tone(1200.0, 0.05, 80.0),
        Sfx::Whiz => {
            let mut s = noise_burst(0.18, 7000.0, 1.0, 53);
            highpass(&mut s, 2000.0);
            let n = s.len();
            for (i, x) in s.iter_mut().enumerate() {
                let t = i as f32 / n as f32;
                *x *= (std::f32::consts::PI * t).sin() * 0.6;
            }
            s
        }
    }
}

pub fn build_sounds(mut sounds: ResMut<Sounds>, mut assets: ResMut<Assets<AudioSource>>) {
    for s in all_sfx() {
        let bytes = wav(&synth(s));
        let h = assets.add(AudioSource { bytes: Arc::from(bytes.into_boxed_slice()) });
        sounds.map.insert(s, h);
    }
}

fn all_sfx() -> Vec<Sfx> {
    let mut all = vec![
        Sfx::Reload,
        Sfx::Empty,
        Sfx::Draw,
        Sfx::Knife,
        Sfx::Hit,
        Sfx::Headshot,
        Sfx::Kill,
        Sfx::Hurt,
        Sfx::Step,
        Sfx::Bounce,
        Sfx::Explosion,
        Sfx::Fire,
        Sfx::Smoke,
        Sfx::Glass,
        Sfx::Groan,
        Sfx::ZombieAttack,
        Sfx::Pickup,
        Sfx::Click,
        Sfx::Whiz,
    ];
    for k in 0..=8 {
        all.push(Sfx::Shot(k));
    }
    all
}

#[derive(Component)]
pub struct GameAudio;

impl Sounds {
    pub fn handle(&self, s: Sfx) -> Option<Handle<AudioSource>> {
        self.map.get(&s).cloned()
    }

    /// Non-positional (UI / own weapon).
    pub fn play(&self, commands: &mut Commands, s: Sfx, volume: f32) {
        if let Some(h) = self.handle(s) {
            commands.spawn((
                AudioPlayer::new(h),
                PlaybackSettings { mode: PlaybackMode::Despawn, volume: Volume::Linear(volume), ..default() },
                GameAudio,
            ));
        }
    }

    /// Positional, with a simple distance falloff and slight pitch variation.
    pub fn play_at(&self, commands: &mut Commands, s: Sfx, pos: Vec3, volume: f32, listener: Vec3) {
        let d = pos.distance(listener);
        let att = (1.0 / (1.0 + d * d * 0.004)).min(1.0);
        if att * volume < 0.01 {
            return;
        }
        if let Some(h) = self.handle(s) {
            let speed = 0.94 + (pos.x * 13.37 + pos.z * 7.1).sin().abs() * 0.12;
            commands.spawn((
                AudioPlayer::new(h),
                PlaybackSettings { mode: PlaybackMode::Despawn, volume: Volume::Linear(volume * att), speed, spatial: true, ..default() },
                Transform::from_translation(pos),
                GameAudio,
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::audio::Decodable;

    /// Every synthesized sound must decode with the audio formats compiled into Bevy
    /// (it panics at playback otherwise, and only on machines with a sound card).
    #[test]
    fn every_sound_decodes() {
        for s in all_sfx() {
            let src = AudioSource { bytes: Arc::from(wav(&synth(s)).into_boxed_slice()) };
            let samples = src.decoder().count();
            assert!(samples > 0, "{s:?} decoded to nothing");
        }
    }
}
