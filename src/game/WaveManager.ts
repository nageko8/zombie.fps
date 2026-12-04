import { WAVES, ZOMBIE_TYPES, type WaveParams, type ZombieKind } from '../config';
import type { ZombieStats } from './zombie/Zombie';

export type WaveState = 'intermission' | 'active';

const KINDS: ZombieKind[] = ['walker', 'runner', 'gunner', 'brute'];

/**
 * Pure wave bookkeeping. Knows nothing about rendering; asks the game to
 * spawn via `requestSpawn`, and is told about deaths via `notifyDeath`.
 */
export class WaveManager {
  wave = 0;
  state: WaveState = 'intermission';
  params!: WaveParams;
  /** Zombies still to be spawned this wave. */
  pending = 0;
  /** Zombies spawned this wave and still alive. */
  alive = 0;
  killedThisWave = 0;
  timer = 0;
  private spawnTimer = 0;
  private aliveByKind: Record<ZombieKind, number> = { walker: 0, runner: 0, gunner: 0, brute: 0 };

  /**
   * Spawn a batch together (all from the same area). Returns how many were
   * placed; 0 means no fair spawn point was available, so it is retried.
   */
  requestSpawn: (batch: ZombieStats[]) => number = (b) => b.length;
  onWaveStart: (wave: number) => void = () => {};
  onWaveComplete: (wave: number) => void = () => {};

  reset(): void {
    this.wave = 0;
    this.pending = 0;
    this.alive = 0;
    this.killedThisWave = 0;
    this.state = 'intermission';
    this.timer = WAVES.firstWaveDelay;
    for (const k of KINDS) this.aliveByKind[k] = 0;
  }

  get total(): number {
    return this.params?.count ?? 0;
  }

  private pickKind(): ZombieKind {
    const p = this.params;
    const caps: Record<ZombieKind, number> = { walker: Infinity, runner: Infinity, gunner: p.maxGunners, brute: p.maxBrutes };
    let sum = 0;
    for (const k of KINDS) if (this.aliveByKind[k] < caps[k]) sum += p.mix[k];
    let r = Math.random() * sum;
    for (const k of KINDS) {
      if (this.aliveByKind[k] >= caps[k]) continue;
      r -= p.mix[k];
      if (r <= 0) return k;
    }
    return 'walker';
  }

  private stats(kind: ZombieKind): ZombieStats {
    const a = ZOMBIE_TYPES[kind];
    const p = this.params;
    return {
      kind,
      health: Math.round(p.health * a.health),
      speed: p.speed * a.speed,
      damage: Math.round(p.damage * a.damage),
      spread: p.gunnerSpread,
    };
  }

  update(dt: number): void {
    if (this.state === 'intermission') {
      this.timer -= dt;
      if (this.timer <= 0) this.startNextWave();
      return;
    }

    // Active: trickle-spawn (sometimes as a pack) while respecting the concurrent cap.
    this.spawnTimer -= dt;
    const room = this.params.maxAlive - this.alive;
    if (this.pending > 0 && this.spawnTimer <= 0 && room > 0) {
      const batch: ZombieStats[] = [this.stats(this.pickKind())];
      if (batch[0].kind !== 'gunner' && Math.random() < this.params.groupChance) {
        const extra = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < extra && batch.length < Math.min(room, this.pending); i++) {
          batch.push(this.stats(Math.random() < this.params.mix.runner / (1 + this.params.mix.runner) ? 'runner' : 'walker'));
        }
      }
      const placed = this.requestSpawn(batch);
      if (placed > 0) {
        for (let i = 0; i < placed; i++) this.aliveByKind[batch[i].kind]++;
        this.pending -= placed;
        this.alive += placed;
        this.spawnTimer = this.params.spawnInterval * (placed > 1 ? 1.6 : 1);
      } else {
        this.spawnTimer = 0.25;
      }
    }

    if (this.pending === 0 && this.alive === 0) {
      this.state = 'intermission';
      this.timer = WAVES.intermission;
      this.onWaveComplete(this.wave);
    }
  }

  notifyDeath(kind: ZombieKind): void {
    if (this.alive > 0) this.alive--;
    if (this.aliveByKind[kind] > 0) this.aliveByKind[kind]--;
    this.killedThisWave++;
  }

  private startNextWave(): void {
    this.wave++;
    this.params = WAVES.getParams(this.wave);
    this.pending = this.params.count;
    this.alive = 0;
    for (const k of KINDS) this.aliveByKind[k] = 0;
    this.killedThisWave = 0;
    this.spawnTimer = 0.3;
    this.state = 'active';
    this.onWaveStart(this.wave);
  }
}
