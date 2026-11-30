import { RUNNER, WAVES, type WaveParams } from '../config';
import type { ZombieStats } from './Zombie';

export type WaveState = 'intermission' | 'active';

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

  /** Return false if a spawn could not happen (no valid point) so it is retried. */
  requestSpawn: (stats: ZombieStats) => boolean = () => true;
  onWaveStart: (wave: number) => void = () => {};
  onWaveComplete: (wave: number) => void = () => {};

  reset(): void {
    this.wave = 0;
    this.pending = 0;
    this.alive = 0;
    this.killedThisWave = 0;
    this.state = 'intermission';
    this.timer = WAVES.firstWaveDelay;
  }

  get total(): number {
    return this.params?.count ?? 0;
  }

  update(dt: number): void {
    if (this.state === 'intermission') {
      this.timer -= dt;
      if (this.timer <= 0) this.startNextWave();
      return;
    }

    // Active: trickle-spawn while respecting the concurrent cap.
    this.spawnTimer -= dt;
    if (this.pending > 0 && this.spawnTimer <= 0 && this.alive < this.params.maxAlive) {
      const runner = Math.random() < this.params.runnerChance;
      const stats: ZombieStats = {
        health: Math.round(this.params.health * (runner ? RUNNER.healthMultiplier : 1)),
        speed: this.params.speed * (runner ? RUNNER.speedMultiplier : 1),
        damage: this.params.damage,
        runner,
      };
      if (this.requestSpawn(stats)) {
        this.pending--;
        this.alive++;
        this.spawnTimer = this.params.spawnInterval;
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

  notifyDeath(): void {
    if (this.alive > 0) this.alive--;
    this.killedThisWave++;
  }

  private startNextWave(): void {
    this.wave++;
    this.params = WAVES.getParams(this.wave);
    this.pending = this.params.count;
    this.alive = 0;
    this.killedThisWave = 0;
    this.spawnTimer = 0.5;
    this.state = 'active';
    this.onWaveStart(this.wave);
  }
}
