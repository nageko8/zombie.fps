//! Weapon data. All balance numbers live in `def()` so tuning never touches logic.

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Category {
    Melee,
    Pistol,
    Smg,
    Shotgun,
    Rifle,
    Sniper,
    Heavy,
    Throwable,
}

impl Category {
    /// Order of the slices on the weapon wheel, clockwise from the top.
    pub const WHEEL: [Category; 8] = [
        Category::Rifle,
        Category::Sniper,
        Category::Heavy,
        Category::Throwable,
        Category::Melee,
        Category::Pistol,
        Category::Smg,
        Category::Shotgun,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Category::Melee => "Cuerpo a cuerpo",
            Category::Pistol => "Pistolas",
            Category::Smg => "Subfusiles",
            Category::Shotgun => "Escopetas",
            Category::Rifle => "Fusiles",
            Category::Sniper => "Francotirador",
            Category::Heavy => "Pesadas",
            Category::Throwable => "Arrojadizas",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum WeaponId {
    Knife,
    P9,
    D50,
    Mp45,
    Avispa,
    Nova12,
    Toro,
    Ak7,
    M4,
    Galgo,
    Gorrion,
    Halcon,
    Martillo,
    Smoke,
    Molotov,
    Frag,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Model {
    Knife,
    Pistol,
    Revolver,
    Smg,
    Pdw,
    Shotgun,
    AutoShotgun,
    Rifle,
    Carbine,
    Bullpup,
    Scout,
    Sniper,
    Lmg,
    Grenade,
    Bottle,
}

#[derive(Clone, Copy, Debug)]
pub struct WeaponDef {
    pub id: WeaponId,
    pub name: &'static str,
    pub cat: Category,
    pub model: Model,
    pub auto: bool,
    pub damage: f32,
    pub rpm: f32,
    pub mag: u32,
    pub reserve: u32,
    pub reload: f32,
    /// Hip-fire cone (radians) standing still.
    pub spread: f32,
    /// Extra cone at full run.
    pub move_spread: f32,
    /// Multiplier on spread while aiming.
    pub ads_spread: f32,
    pub ads_fov: f32,
    /// Camera kick per shot (radians).
    pub recoil: f32,
    pub recoil_yaw: f32,
    pub pellets: u32,
    pub range: f32,
    pub headshot: f32,
    /// Fraction of damage that ignores armour.
    pub pen: f32,
    /// Movement speed multiplier while held.
    pub speed: f32,
    pub scope: bool,
    /// Sound pitch / body for the synthesized shot.
    pub sound: u8,
    pub draw: f32,
}

const BASE: WeaponDef = WeaponDef {
    id: WeaponId::Knife,
    name: "",
    cat: Category::Melee,
    model: Model::Knife,
    auto: false,
    damage: 0.0,
    rpm: 60.0,
    mag: 0,
    reserve: 0,
    reload: 1.0,
    spread: 0.0,
    move_spread: 0.0,
    ads_spread: 1.0,
    ads_fov: 70.0,
    recoil: 0.0,
    recoil_yaw: 0.0,
    pellets: 1,
    range: 100.0,
    headshot: 2.0,
    pen: 0.5,
    speed: 1.0,
    scope: false,
    sound: 0,
    draw: 0.45,
};

pub const ALL: [WeaponId; 16] = [
    WeaponId::Knife,
    WeaponId::P9,
    WeaponId::D50,
    WeaponId::Mp45,
    WeaponId::Avispa,
    WeaponId::Nova12,
    WeaponId::Toro,
    WeaponId::Ak7,
    WeaponId::M4,
    WeaponId::Galgo,
    WeaponId::Gorrion,
    WeaponId::Halcon,
    WeaponId::Martillo,
    WeaponId::Smoke,
    WeaponId::Molotov,
    WeaponId::Frag,
];

pub fn def(id: WeaponId) -> WeaponDef {
    use Category::*;
    use WeaponId::*;
    match id {
        Knife => WeaponDef { id, name: "Cuchillo", cat: Melee, model: Model::Knife, damage: 55.0, rpm: 110.0, range: 1.9, headshot: 1.0, speed: 1.08, draw: 0.3, ..BASE },
        P9 => WeaponDef {
            id, name: "P-9 Compacta", cat: Pistol, model: Model::Pistol, damage: 30.0, rpm: 400.0, mag: 15, reserve: 90, reload: 1.35,
            spread: 0.008, move_spread: 0.02, ads_spread: 0.4, ads_fov: 64.0, recoil: 0.02, recoil_yaw: 0.004, range: 120.0,
            headshot: 2.8, pen: 0.45, speed: 1.0, sound: 1, ..BASE
        },
        D50 => WeaponDef {
            id, name: "D-50 Magnum", cat: Pistol, model: Model::Revolver, damage: 62.0, rpm: 160.0, mag: 7, reserve: 35, reload: 2.0,
            spread: 0.006, move_spread: 0.05, ads_spread: 0.3, ads_fov: 58.0, recoil: 0.06, recoil_yaw: 0.012, range: 150.0,
            headshot: 3.2, pen: 0.85, speed: 0.98, sound: 2, ..BASE
        },
        Mp45 => WeaponDef {
            id, name: "MP-45", cat: Smg, model: Model::Smg, auto: true, damage: 24.0, rpm: 800.0, mag: 30, reserve: 150, reload: 1.8,
            spread: 0.014, move_spread: 0.016, ads_spread: 0.45, ads_fov: 60.0, recoil: 0.011, recoil_yaw: 0.006, range: 90.0,
            headshot: 2.2, pen: 0.5, speed: 0.97, sound: 3, ..BASE
        },
        Avispa => WeaponDef {
            id, name: "Avispa PDW", cat: Smg, model: Model::Pdw, auto: true, damage: 20.0, rpm: 950.0, mag: 50, reserve: 200, reload: 2.3,
            spread: 0.016, move_spread: 0.014, ads_spread: 0.5, ads_fov: 60.0, recoil: 0.008, recoil_yaw: 0.007, range: 80.0,
            headshot: 2.1, pen: 0.55, speed: 0.98, sound: 3, ..BASE
        },
        Nova12 => WeaponDef {
            id, name: "Nova-12", cat: Shotgun, model: Model::Shotgun, damage: 18.0, rpm: 70.0, mag: 7, reserve: 35, reload: 2.4,
            spread: 0.065, move_spread: 0.015, ads_spread: 0.75, ads_fov: 66.0, recoil: 0.06, recoil_yaw: 0.012, pellets: 9, range: 35.0,
            headshot: 1.5, pen: 0.5, speed: 0.94, sound: 4, ..BASE
        },
        Toro => WeaponDef {
            id, name: "Toro Auto-12", cat: Shotgun, model: Model::AutoShotgun, auto: true, damage: 14.0, rpm: 220.0, mag: 8, reserve: 40, reload: 2.8,
            spread: 0.075, move_spread: 0.02, ads_spread: 0.8, ads_fov: 66.0, recoil: 0.045, recoil_yaw: 0.014, pellets: 8, range: 30.0,
            headshot: 1.4, pen: 0.5, speed: 0.92, sound: 4, ..BASE
        },
        Ak7 => WeaponDef {
            id, name: "AK-7", cat: Rifle, model: Model::Rifle, auto: true, damage: 36.0, rpm: 600.0, mag: 30, reserve: 120, reload: 2.4,
            spread: 0.008, move_spread: 0.045, ads_spread: 0.3, ads_fov: 54.0, recoil: 0.018, recoil_yaw: 0.009, range: 170.0,
            headshot: 3.6, pen: 0.78, speed: 0.9, sound: 5, ..BASE
        },
        M4 => WeaponDef {
            id, name: "M4-A Carabina", cat: Rifle, model: Model::Carbine, auto: true, damage: 31.0, rpm: 690.0, mag: 30, reserve: 120, reload: 2.1,
            spread: 0.007, move_spread: 0.04, ads_spread: 0.28, ads_fov: 54.0, recoil: 0.013, recoil_yaw: 0.006, range: 170.0,
            headshot: 3.6, pen: 0.7, speed: 0.92, sound: 6, ..BASE
        },
        Galgo => WeaponDef {
            id, name: "Galgo Bullpup", cat: Rifle, model: Model::Bullpup, auto: true, damage: 29.0, rpm: 750.0, mag: 25, reserve: 125, reload: 2.6,
            spread: 0.009, move_spread: 0.035, ads_spread: 0.3, ads_fov: 50.0, recoil: 0.012, recoil_yaw: 0.008, range: 150.0,
            headshot: 3.4, pen: 0.68, speed: 0.93, sound: 6, ..BASE
        },
        Gorrion => WeaponDef {
            id, name: "Gorrión SSG", cat: Sniper, model: Model::Scout, damage: 85.0, rpm: 50.0, mag: 10, reserve: 40, reload: 2.2,
            spread: 0.025, move_spread: 0.04, ads_spread: 0.02, ads_fov: 32.0, recoil: 0.05, recoil_yaw: 0.008, range: 300.0,
            headshot: 2.5, pen: 0.85, speed: 0.98, scope: true, sound: 7, ..BASE
        },
        Halcon => WeaponDef {
            id, name: "Halcón AWM", cat: Sniper, model: Model::Sniper, damage: 115.0, rpm: 40.0, mag: 5, reserve: 25, reload: 3.4,
            spread: 0.05, move_spread: 0.08, ads_spread: 0.01, ads_fov: 22.0, recoil: 0.09, recoil_yaw: 0.01, range: 400.0,
            headshot: 2.5, pen: 0.97, speed: 0.84, scope: true, sound: 8, draw: 0.8, ..BASE
        },
        Martillo => WeaponDef {
            id, name: "Martillo M-249", cat: Heavy, model: Model::Lmg, auto: true, damage: 33.0, rpm: 720.0, mag: 100, reserve: 200, reload: 5.0,
            spread: 0.014, move_spread: 0.06, ads_spread: 0.45, ads_fov: 58.0, recoil: 0.012, recoil_yaw: 0.011, range: 160.0,
            headshot: 3.0, pen: 0.8, speed: 0.82, sound: 5, draw: 0.9, ..BASE
        },
        Smoke => WeaponDef { id, name: "Granada de humo", cat: Throwable, model: Model::Grenade, mag: 1, reserve: 0, rpm: 60.0, speed: 1.0, draw: 0.35, ..BASE },
        Molotov => WeaponDef { id, name: "Cóctel molotov", cat: Throwable, model: Model::Bottle, mag: 1, reserve: 0, rpm: 60.0, speed: 1.0, draw: 0.35, ..BASE },
        Frag => WeaponDef { id, name: "Granada de fragmentación", cat: Throwable, model: Model::Grenade, mag: 1, reserve: 0, rpm: 60.0, speed: 1.0, draw: 0.35, ..BASE },
    }
}

pub fn in_category(cat: Category) -> Vec<WeaponId> {
    ALL.into_iter().filter(|w| def(*w).cat == cat).collect()
}

#[derive(Clone, Debug)]
pub struct Slot {
    pub id: WeaponId,
    pub mag: u32,
    pub reserve: u32,
}

/// What a combatant carries. Grenades are slots whose `mag` is the count.
#[derive(Clone, Debug)]
pub struct Inventory {
    pub slots: Vec<Slot>,
    pub current: usize,
    pub previous: usize,
}

impl Inventory {
    pub fn new(ids: &[WeaponId]) -> Self {
        let slots = ids.iter().map(|&id| {
            let d = def(id);
            Slot { id, mag: d.mag, reserve: d.reserve }
        });
        Self { slots: slots.collect(), current: 0, previous: 0 }
    }

    pub fn full_deathmatch() -> Self {
        let mut inv = Self::new(&ALL);
        for s in &mut inv.slots {
            if def(s.id).cat == Category::Throwable {
                s.mag = if s.id == WeaponId::Smoke { 2 } else { 1 };
            }
        }
        inv.current = inv.index_of(WeaponId::Ak7).unwrap_or(0);
        inv
    }

    pub fn index_of(&self, id: WeaponId) -> Option<usize> {
        self.slots.iter().position(|s| s.id == id)
    }

    pub fn has(&self, id: WeaponId) -> bool {
        self.slots.iter().any(|s| s.id == id && (def(id).cat != Category::Throwable || s.mag > 0))
    }

    pub fn cur(&self) -> &Slot {
        &self.slots[self.current]
    }

    pub fn cur_mut(&mut self) -> &mut Slot {
        &mut self.slots[self.current]
    }

    pub fn give(&mut self, id: WeaponId) {
        if let Some(i) = self.index_of(id) {
            let d = def(id);
            let s = &mut self.slots[i];
            if d.cat == Category::Throwable {
                s.mag = (s.mag + 1).min(3);
            } else {
                s.reserve = (s.reserve + d.mag * 2).min(d.reserve * 2);
            }
        } else {
            let d = def(id);
            self.slots.push(Slot { id, mag: d.mag.max(1), reserve: d.reserve });
        }
    }

    /// Switch to the best usable gun (used after a grenade runs out).
    pub fn fallback(&mut self) {
        let order = [
            WeaponId::Ak7,
            WeaponId::M4,
            WeaponId::Galgo,
            WeaponId::Martillo,
            WeaponId::Mp45,
            WeaponId::Avispa,
            WeaponId::Nova12,
            WeaponId::Toro,
            WeaponId::Halcon,
            WeaponId::Gorrion,
            WeaponId::D50,
            WeaponId::P9,
            WeaponId::Knife,
        ];
        if self.previous < self.slots.len() && self.has(self.slots[self.previous].id) && def(self.slots[self.previous].id).cat != Category::Throwable {
            self.current = self.previous;
            return;
        }
        for id in order {
            if let Some(i) = self.index_of(id) {
                self.current = i;
                return;
            }
        }
    }
}
