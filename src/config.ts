/**
 * All tunable gameplay data lives here. Systems read from these tables
 * instead of hard-coding numbers, so balancing never touches game logic.
 */

// ---------------------------------------------------------------- Player
export const PLAYER = {
  maxHealth: 100,
  eyeHeight: 1.62,
  /** Collision capsule height. */
  height: 1.75,
  radius: 0.38,
  walkSpeed: 5.2,
  sprintSpeed: 8.0,
  /** Higher = snappier acceleration / braking (exponential smoothing rate). */
  acceleration: 14,
  jumpSpeed: 5.3,
  gravity: 16,
  mouseSensitivity: 0.0022,
  /** Seconds of invulnerability after a melee hit (prevents instant shredding by a crowd). */
  hurtCooldown: 0.25,
  /** Movement speed multiplier while aiming down sights. */
  adsSpeed: 0.62,
};

/** Hip-fire camera field of view (degrees). */
export const BASE_FOV = 75;

// ---------------------------------------------------------------- Weapons
export type FireMode = 'semi' | 'auto';

export interface WeaponDef {
  id: string;
  name: string;
  fireMode: FireMode;
  damage: number;
  /** Rounds per minute. */
  rpm: number;
  magSize: number;
  startReserve: number;
  maxReserve: number;
  reloadTime: number;
  /** Radians of random cone when standing still (hip fire). */
  spread: number;
  /** Extra spread added while moving at full speed. */
  moveSpread: number;
  /** Multiplier applied to all spread while fully aimed down sights. */
  adsSpread: number;
  /** Camera FOV when fully aimed (degrees). */
  adsFov: number;
  /** Seconds to go from hip to fully aimed. */
  adsTime: number;
  /** Camera pitch kick per shot (radians). */
  recoil: number;
  /** Random horizontal kick per shot (radians, ±). */
  recoilYaw: number;
  /** Pellets per shot (shotguns). */
  pellets: number;
  range: number;
  headshotMultiplier: number;
  /** Ammo granted by an ammo pickup while holding this weapon. */
  ammoPickup: number;
  /** Stagger strength applied to zombies (0..1). */
  stagger: number;
  /** Viewmodel look. */
  model: 'pistol' | 'smg' | 'rifle' | 'shotgun';
}

export const WEAPONS: Record<string, WeaponDef> = {
  pistol: {
    id: 'pistol', name: 'P-9 COMPACT', fireMode: 'semi', model: 'pistol',
    damage: 30, rpm: 400, magSize: 12, startReserve: 60, maxReserve: 120,
    reloadTime: 1.35, spread: 0.009, moveSpread: 0.022, adsSpread: 0.35, adsFov: 62, adsTime: 0.14,
    recoil: 0.02, recoilYaw: 0.004, pellets: 1, range: 120, headshotMultiplier: 2.6, ammoPickup: 24, stagger: 0.35,
  },
  smg: {
    id: 'smg', name: 'MP-45', fireMode: 'auto', model: 'smg',
    damage: 22, rpm: 800, magSize: 30, startReserve: 150, maxReserve: 240,
    reloadTime: 1.8, spread: 0.016, moveSpread: 0.02, adsSpread: 0.4, adsFov: 58, adsTime: 0.17,
    recoil: 0.011, recoilYaw: 0.006, pellets: 1, range: 100, headshotMultiplier: 2.2, ammoPickup: 45, stagger: 0.25,
  },
  shotgun: {
    id: 'shotgun', name: 'NOVA-12', fireMode: 'semi', model: 'shotgun',
    damage: 17, rpm: 72, magSize: 6, startReserve: 30, maxReserve: 54,
    reloadTime: 2.2, spread: 0.065, moveSpread: 0.02, adsSpread: 0.7, adsFov: 64, adsTime: 0.2,
    recoil: 0.055, recoilYaw: 0.012, pellets: 9, range: 40, headshotMultiplier: 1.6, ammoPickup: 12, stagger: 1,
  },
  rifle: {
    id: 'rifle', name: 'AK-7', fireMode: 'auto', model: 'rifle',
    damage: 38, rpm: 600, magSize: 30, startReserve: 120, maxReserve: 270,
    reloadTime: 2.3, spread: 0.009, moveSpread: 0.04, adsSpread: 0.3, adsFov: 52, adsTime: 0.22,
    recoil: 0.017, recoilYaw: 0.008, pellets: 1, range: 160, headshotMultiplier: 3, ammoPickup: 45, stagger: 0.55,
  },
};

export const STARTING_WEAPON = 'pistol';

// ---------------------------------------------------------------- Score-driven upgrades
export type UpgradeEffect =
  | { type: 'damage'; multiplier: number }
  | { type: 'fireRate'; multiplier: number }
  | { type: 'magazine'; multiplier: number }
  | { type: 'reload'; multiplier: number }
  | { type: 'optic' }
  | { type: 'unlock'; weaponId: string };

export interface UpgradeDef {
  score: number;
  title: string;
  effect: UpgradeEffect;
}

/**
 * Must be sorted by score. Multipliers stack and carry over to newly unlocked weapons.
 * Visual: magazine → longer mags, fireRate → muzzle brake, damage → hotter tracers, optic → red-dot sights.
 */
export const UPGRADES: UpgradeDef[] = [
  { score: 400,  title: 'HOLLOW POINTS — +20% damage', effect: { type: 'damage', multiplier: 1.2 } },
  { score: 900,  title: 'HAIR TRIGGER — +20% fire rate', effect: { type: 'fireRate', multiplier: 1.2 } },
  { score: 1500, title: 'MP-45 UNLOCKED', effect: { type: 'unlock', weaponId: 'smg' } },
  { score: 2200, title: 'EXTENDED MAGS — +50% capacity', effect: { type: 'magazine', multiplier: 1.5 } },
  { score: 2900, title: 'REFLEX SIGHTS — red-dot optics, tighter ADS', effect: { type: 'optic' } },
  { score: 3600, title: 'SPEED LOADER — 30% faster reload', effect: { type: 'reload', multiplier: 0.7 } },
  { score: 4500, title: 'NOVA-12 UNLOCKED', effect: { type: 'unlock', weaponId: 'shotgun' } },
  { score: 5800, title: 'AP ROUNDS — +25% damage', effect: { type: 'damage', multiplier: 1.25 } },
  { score: 7200, title: 'AK-7 UNLOCKED', effect: { type: 'unlock', weaponId: 'rifle' } },
  { score: 9200, title: 'MATCH GRADE — +15% damage', effect: { type: 'damage', multiplier: 1.15 } },
  { score: 12000, title: 'LIGHTWEIGHT BOLT — +15% fire rate', effect: { type: 'fireRate', multiplier: 1.15 } },
];

// ---------------------------------------------------------------- Scoring
export const SCORING = {
  kill: 50,
  headshotBonus: 35,
  /** Per-wave bonus multiplier applied to kill points: points * (1 + wave * this). */
  waveMultiplier: 0.05,
  waveClearBonus: 100,
};

// ---------------------------------------------------------------- Zombies & waves
export type ZombieKind = 'walker' | 'runner' | 'brute' | 'gunner';

export interface ZombieArchetype {
  /** Multipliers on the wave's base stats. */
  health: number;
  speed: number;
  damage: number;
  /** Melee reach (m). */
  reach: number;
  /** Bonus kill points. */
  bonus: number;
  /** Stagger resistance 0..1. */
  poise: number;
  label: string;
}

export const ZOMBIE_TYPES: Record<ZombieKind, ZombieArchetype> = {
  walker: { health: 1, speed: 1, damage: 1, reach: 1.35, bonus: 0, poise: 0, label: 'Zombie' },
  runner: { health: 0.65, speed: 1.65, damage: 0.8, reach: 1.3, bonus: 10, poise: 0, label: 'Runner' },
  brute: { health: 3.2, speed: 0.8, damage: 2.2, reach: 1.7, bonus: 60, poise: 0.75, label: 'Brute' },
  gunner: { health: 0.9, speed: 0.9, damage: 1, reach: 1.3, bonus: 30, poise: 0.2, label: 'Gunner' },
};

export const ZOMBIE = {
  radius: 0.42,
  attackCooldown: 1.1,
  /** Fraction of attackCooldown spent winding up before the hit lands. */
  attackWindup: 0.4,
  baseHealth: 70,
  baseSpeed: 2.2,
  baseDamage: 10,
  /** Corpse lingers this long before sinking away. */
  corpseTime: 6,
  maxCorpses: 14,
  /** Never spawn closer than this to the player. */
  minSpawnDistance: 18,
};

/** Armed zombie behaviour. Bullets are visible tracers that can be dodged or blocked by cover. */
export const GUNNER = {
  preferredRange: 15,
  minRange: 7,
  maxRange: 34,
  /** Telegraph (red laser) before the first shot of a burst. */
  aimTime: 0.75,
  burst: 3,
  burstInterval: 0.16,
  burstCooldown: [1.6, 2.6] as [number, number],
  magSize: 12,
  reloadTime: 2.6,
  /** Base aim error (radians) — grows with distance and with how fast the player moves. */
  spread: 0.035,
  moveSpreadBonus: 0.05,
  bulletSpeed: 55,
  bulletDamage: 7,
};

export interface WaveParams {
  count: number;
  health: number;
  speed: number;
  damage: number;
  spawnInterval: number;
  maxAlive: number;
  /** Relative weights for the spawn mix. */
  mix: Record<ZombieKind, number>;
  maxGunners: number;
  maxBrutes: number;
  /** Chance a spawn comes as a small group from one doorway (coordinated pressure). */
  groupChance: number;
  /** Gunner accuracy multiplier (lower = more accurate). */
  gunnerSpread: number;
}

/** Soft-capped growth: approaches `cap` asymptotically instead of growing forever. */
function softCap(base: number, cap: number, wave: number, rate: number): number {
  return cap - (cap - base) * Math.exp(-rate * (wave - 1));
}

export const WAVES = {
  intermission: 8,
  firstWaveDelay: 4,
  getParams(wave: number): WaveParams {
    const w = wave;
    return {
      count: Math.round(softCap(16, 110, w, 0.075)),
      // health grows gently — difficulty comes from numbers, speed and the enemy mix
      health: Math.round(softCap(ZOMBIE.baseHealth, 190, w, 0.05)),
      speed: softCap(ZOMBIE.baseSpeed, 3.6, w, 0.08),
      damage: Math.round(softCap(ZOMBIE.baseDamage, 24, w, 0.07)),
      spawnInterval: softCap(0.9, 0.28, w, 0.13),
      maxAlive: Math.round(softCap(14, 38, w, 0.12)),
      mix: {
        walker: 1,
        runner: w < 2 ? 0 : Math.min(0.55, 0.12 + (w - 2) * 0.06),
        gunner: w < 4 ? 0 : Math.min(0.45, 0.08 + (w - 4) * 0.05),
        brute: w < 6 ? 0 : Math.min(0.14, 0.04 + (w - 6) * 0.015),
      },
      maxGunners: w < 4 ? 0 : Math.min(9, 1 + Math.floor((w - 4) * 0.8)),
      maxBrutes: w < 6 ? 0 : Math.min(4, 1 + Math.floor((w - 6) / 3)),
      groupChance: Math.min(0.55, 0.1 + w * 0.04),
      gunnerSpread: Math.max(0.6, 1.15 - w * 0.03),
    };
  },
};

// ---------------------------------------------------------------- Pickups
export type PickupType = 'health' | 'ammo';

export const PICKUPS = {
  /** Rolled once per kill, in order; first success wins. */
  dropTable: [
    { type: 'health' as PickupType, chance: 0.1 },
    { type: 'ammo' as PickupType, chance: 0.2 },
  ],
  healthAmount: 30,
  lifetime: 25,
  /** Pickup starts blinking this many seconds before it expires. */
  blinkTime: 5,
  collectRadius: 1.3,
};
