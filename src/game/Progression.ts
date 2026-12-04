import { UPGRADES, type UpgradeDef } from '../config';
import type { WeaponSystem } from './Weapon';

/**
 * Applies score-threshold upgrades exactly once each, in order.
 * `nextIndex` is the single source of truth for what has been applied,
 * so an upgrade can never be granted twice.
 */
export class Progression {
  private nextIndex = 0;

  onUpgrade: (upgrade: UpgradeDef) => void = () => {};

  constructor(private weapons: WeaponSystem) {}

  reset(): void {
    this.nextIndex = 0;
  }

  get next(): UpgradeDef | undefined {
    return UPGRADES[this.nextIndex];
  }

  /** Check thresholds against the current score; may apply several at once. */
  check(score: number): void {
    while (this.nextIndex < UPGRADES.length && score >= UPGRADES[this.nextIndex].score) {
      const up = UPGRADES[this.nextIndex++];
      this.apply(up);
      this.onUpgrade(up);
    }
  }

  private apply(up: UpgradeDef): void {
    const w = this.weapons;
    const e = up.effect;
    switch (e.type) {
      case 'damage':
        w.mods.damage *= e.multiplier;
        break;
      case 'fireRate':
        w.mods.fireRate *= e.multiplier;
        w.rebuild();
        break;
      case 'reload':
        w.mods.reload *= e.multiplier;
        break;
      case 'magazine':
        w.mods.magazine *= e.multiplier;
        w.refreshMagazine();
        break;
      case 'optic':
        w.mods.optic = true;
        w.rebuild();
        break;
      case 'unlock':
        w.equip(e.weaponId, true);
        break;
    }
  }
}
