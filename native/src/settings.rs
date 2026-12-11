//! Player-facing options, persisted to ~/.config/de_dead/settings.cfg as key=value lines.

use crate::maps::MapId;
use bevy::prelude::*;
use std::path::PathBuf;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum GameMode {
    #[default]
    Deathmatch,
    Zombies,
}

impl GameMode {
    pub fn name(self) -> &'static str {
        match self {
            GameMode::Deathmatch => "Deathmatch con bots",
            GameMode::Zombies => "Supervivencia zombi",
        }
    }
}

#[derive(Resource, Clone, Debug)]
pub struct Settings {
    // controls
    pub sensitivity: f32,
    pub invert_y: bool,
    pub fov: f32,
    // audio
    pub volume: f32,
    // video
    pub texture_quality: u8, // 0 low, 1 medium, 2 high, 3 ultra
    pub shadows: u8,         // 0 off, 1 low, 2 high
    pub msaa: bool,
    pub bloom: bool,
    pub fullscreen: bool,
    pub vsync: bool,
    pub show_fps: bool,
    // match
    pub mode: GameMode,
    pub map: MapId,
    pub bots: u32,
    pub difficulty: u8, // 0 easy .. 3 expert
    pub frag_limit: u32,
    pub time_limit: u32, // minutes
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            sensitivity: 1.0,
            invert_y: false,
            fov: 80.0,
            volume: 0.7,
            texture_quality: 2,
            shadows: 2,
            msaa: true,
            bloom: true,
            fullscreen: false,
            vsync: true,
            show_fps: false,
            mode: GameMode::Deathmatch,
            map: MapId::Mercado,
            bots: 7,
            difficulty: 1,
            frag_limit: 30,
            time_limit: 10,
        }
    }
}

pub const DIFFICULTY_NAMES: [&str; 4] = ["Fácil", "Normal", "Difícil", "Experto"];
pub const TEXTURE_NAMES: [&str; 4] = ["Baja (256)", "Media (512)", "Alta (1024)", "Ultra (2048)"];
pub const SHADOW_NAMES: [&str; 3] = ["Desactivadas", "Bajas", "Altas"];

impl Settings {
    pub fn texture_size(&self) -> u32 {
        [256, 512, 1024, 2048][self.texture_quality.min(3) as usize]
    }

    fn path() -> Option<PathBuf> {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
        Some(base.join("de_dead").join("settings.cfg"))
    }

    pub fn load() -> Self {
        let mut s = Self::default();
        let Some(path) = Self::path() else { return s };
        let Ok(text) = std::fs::read_to_string(path) else { return s };
        for line in text.lines() {
            let Some((k, v)) = line.split_once('=') else { continue };
            let (k, v) = (k.trim(), v.trim());
            let f = v.parse::<f32>().ok();
            let u = v.parse::<u32>().ok();
            let b = v == "true";
            match k {
                "sensitivity" => s.sensitivity = f.unwrap_or(s.sensitivity).clamp(0.1, 5.0),
                "invert_y" => s.invert_y = b,
                "fov" => s.fov = f.unwrap_or(s.fov).clamp(60.0, 110.0),
                "volume" => s.volume = f.unwrap_or(s.volume).clamp(0.0, 1.0),
                "texture_quality" => s.texture_quality = u.unwrap_or(2).min(3) as u8,
                "shadows" => s.shadows = u.unwrap_or(2).min(2) as u8,
                "msaa" => s.msaa = b,
                "bloom" => s.bloom = b,
                "fullscreen" => s.fullscreen = b,
                "vsync" => s.vsync = b,
                "show_fps" => s.show_fps = b,
                "mode" => s.mode = if v == "zombies" { GameMode::Zombies } else { GameMode::Deathmatch },
                "map" => s.map = MapId::from_key(v),
                "bots" => s.bots = u.unwrap_or(7).clamp(1, 15),
                "difficulty" => s.difficulty = u.unwrap_or(1).min(3) as u8,
                "frag_limit" => s.frag_limit = u.unwrap_or(30).clamp(5, 100),
                "time_limit" => s.time_limit = u.unwrap_or(10).clamp(2, 30),
                _ => {}
            }
        }
        s
    }

    pub fn save(&self) {
        let Some(path) = Self::path() else { return };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let text = format!(
            "sensitivity={}\ninvert_y={}\nfov={}\nvolume={}\ntexture_quality={}\nshadows={}\nmsaa={}\nbloom={}\nfullscreen={}\nvsync={}\nshow_fps={}\nmode={}\nmap={}\nbots={}\ndifficulty={}\nfrag_limit={}\ntime_limit={}\n",
            self.sensitivity,
            self.invert_y,
            self.fov,
            self.volume,
            self.texture_quality,
            self.shadows,
            self.msaa,
            self.bloom,
            self.fullscreen,
            self.vsync,
            self.show_fps,
            if self.mode == GameMode::Zombies { "zombies" } else { "deathmatch" },
            self.map.key(),
            self.bots,
            self.difficulty,
            self.frag_limit,
            self.time_limit,
        );
        let _ = std::fs::write(path, text);
    }
}
