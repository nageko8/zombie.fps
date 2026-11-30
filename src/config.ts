/**
 * All tunable gameplay data lives here. Systems read from these tables
 * instead of hard-coding numbers, so balancing never touches game logic.
 */

// ---------------------------------------------------------------- Player
export const PLAYER = {
  maxHealth: 100,
  eyeHeight: 1.65,
  radius: 0.4,
  walkSpeed: 5.2,
  sprintSpeed: 8.2,
  /** Higher = snappier acceleration / braking (exponential smoothing rate). */
  acceleration: 14,
  mouseSensitivity: 0.0022,
  /** Seconds of invulnerability after taking a hit (prevents instant shredding by a crowd). */
  hurtCooldown: 0.25,
};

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
  /** Radians of random cone when standing still. */
  spread: number;
  /** Extra spread added while moving at full speed. */
  moveSpread: number;
  /** Camera pitch kick per shot (radians). */
  recoil: number;
  /** Pellets per shot (shotguns). */
  pellets: number;
  range: number;
  headshotMultiplier: number;
  /** Ammo granted by an ammo pickup while holding this weapon. */
  ammoPickup: number;
  /** Viewmodel look. */
  model: 'pistol' | 'smg' | 'rifle' | 'shotgun';
}

export const WEAPONS: Record<string, WeaponDef> = {
  pistol: {
    id: 'pistol', name: 'P-9 COMPACT', fireMode: 'semi', model: 'pistol',
    damage: 28, rpm: 380, magSize: 12, startReserve: 48, maxReserve: 96,
    reloadTime: 1.35, spread: 0.006, moveSpread: 0.02, recoil: 0.018,
    pellets: 1, range: 120, headshotMultiplier: 2.5, ammoPickup: 24,
  },
  smg: {
    id: 'smg', name: 'MP-45', fireMode: 'auto', model: 'smg',
    damage: 21, rpm: 780, magSize: 30, startReserve: 120, maxReserve: 210,
    reloadTime: 1.8, spread: 0.014, moveSpread: 0.022, recoil: 0.011,
    pellets: 1, range: 100, headshotMultiplier: 2.2, ammoPickup: 45,
  },
  shotgun: {
    id: 'shotgun', name: 'NOVA-12', fireMode: 'semi', model: 'shotgun',
    damage: 16, rpm: 75, magSize: 6, startReserve: 30, maxReserve: 48,
    reloadTime: 2.2, spread: 0.06, moveSpread: 0.02, recoil: 0.05,
    pellets: 9, range: 40, headshotMultiplier: 1.6, ammoPickup: 12,
  },
  rifle: {
    id: 'rifle', name: 'AK-7', fireMode: 'auto', model: 'rifle',
    damage: 38, rpm: 600, magSize: 30, startReserve: 120, maxReserve: 240,
    reloadTime: 2.3, spread: 0.007, moveSpread: 0.035, recoil: 0.016,
    pellets: 1, range: 150, headshotMultiplier: 3, ammoPickup: 45,
  },
};

export const STARTING_WEAPON = 'pistol';

// ---------------------------------------------------------------- Score-driven upgrades
export type UpgradeEffect =
  | { type: 'damage'; multiplier: number }
  | { type: 'fireRate'; multiplier: number }
  | { type: 'magazine'; multiplier: number }
  | { type: 'reload'; multiplier: number }
  | { type: 'unlock'; weaponId: string };

export interface UpgradeDef {
  score: number;
  title: string;
  effect: UpgradeEffect;
}

/** Must be sorted by score. Multipliers stack and carry over to newly unlocked weapons. */
export const UPGRADES: UpgradeDef[] = [
  { score: 400,  title: 'HOLLOW POINTS — +20% damage', effect: { type: 'damage', multiplier: 1.2 } },
  { score: 900,  title: 'HAIR TRIGGER — +20% fire rate', effect: { type: 'fireRate', multiplier: 1.2 } },
  { score: 1500, title: 'MP-45 UNLOCKED', effect: { type: 'unlock', weaponId: 'smg' } },
  { score: 2200, title: 'EXTENDED MAGS — +50% capacity', effect: { type: 'magazine', multiplier: 1.5 } },
  { score: 3000, title: 'SPEED LOADER — 30% faster reload', effect: { type: 'reload', multiplier: 0.7 } },
  { score: 4000, title: 'NOVA-12 UNLOCKED', effect: { type: 'unlock', weaponId: 'shotgun' } },
  { score: 5200, title: 'AP ROUNDS — +25% damage', effect: { type: 'damage', multiplier: 1.25 } },
  { score: 6500, title: 'AK-7 UNLOCKED', effect: { type: 'unlock', weaponId: 'rifle' } },
  { score: 8500, title: 'MATCH GRADE — +15% damage', effect: { type: 'damage', multiplier: 1.15 } },
  { score: 11000, title: 'LIGHTWEIGHT BOLT — +15% fire rate', effect: { type: 'fireRate', multiplier: 1.15 } },
];

// ---------------------------------------------------------------- Scoring
export const SCORING = {
  kill: 60,
  headshotBonus: 40,
  /** Per-wave bonus multiplier applied to kill points: points * (1 + wave * this). */
  waveMultiplier: 0.05,
  waveClearBonus: 100,
};

// ---------------------------------------------------------------- Zombies & waves
export const ZOMBIE = {
  radius: 0.45,
  attackRange: 1.35,
  attackCooldown: 1.1,
  /** Fraction of attackCooldown spent winding up before the hit lands. */
  attackWindup: 0.35,
  baseHealth: 70,
  baseSpeed: 2.1,
  baseDamage: 10,
  /** Corpse lingers this long before removal. */
  corpseTime: 2.2,
  /** Never spawn closer than this to the player. */
  minSpawnDistance: 16,
};

export interface WaveParams {
  count: number;
  health: number;
  speed: number;
  damage: number;
  spawnInterval: number;
  maxAlive: number;
  /** Chance that a spawned zombie is a fast "runner". */
  runnerChance: number;
}

/** Soft-capped growth: approaches `cap` asymptotically instead of growing forever. */
function softCap(base: number, cap: number, wave: number, rate: number): number {
  return cap - (cap - base) * Math.exp(-rate * (wave - 1));
}

export const WAVES = {
  intermission: 7,
  firstWaveDelay: 3,
  getParams(wave: number): WaveParams {
    return {
      count: Math.round(softCap(6, 60, wave, 0.07)),
      health: Math.round(softCap(ZOMBIE.baseHealth, 420, wave, 0.06)),
      speed: softCap(ZOMBIE.baseSpeed, 4.4, wave, 0.09),
      damage: Math.round(softCap(ZOMBIE.baseDamage, 30, wave, 0.07)),
      spawnInterval: softCap(1.6, 0.35, wave, 0.15),
      maxAlive: Math.round(softCap(8, 28, wave, 0.15)),
      runnerChance: wave < 3 ? 0 : Math.min(0.4, (wave - 2) * 0.06),
    };
  },
};

export const RUNNER = { speedMultiplier: 1.55, healthMultiplier: 0.7 };

// ---------------------------------------------------------------- Pickups
export type PickupType = 'health' | 'ammo';

export const PICKUPS = {
  /** Rolled once per kill, in order; first success wins. */
  dropTable: [
    { type: 'health' as PickupType, chance: 0.12 },
    { type: 'ammo' as PickupType, chance: 0.22 },
  ],
  healthAmount: 30,
  lifetime: 20,
  /** Pickup starts blinking this many seconds before it expires. */
  blinkTime: 5,
  collectRadius: 1.25,
};
