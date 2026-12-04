import { SCORING } from '../config';

/** Session score and stats. Pure data — no UI or rendering. */
export class Score {
  points = 0;
  kills = 0;
  headshots = 0;
  shotsFired = 0;
  shotsHit = 0;

  onChange: (points: number, delta: number) => void = () => {};

  reset(): void {
    this.points = this.kills = this.headshots = this.shotsFired = this.shotsHit = 0;
  }

  /** Award a kill and return the points granted. */
  kill(headshot: boolean, wave: number, bonus = 0): number {
    this.kills++;
    if (headshot) this.headshots++;
    const base = SCORING.kill + bonus + (headshot ? SCORING.headshotBonus : 0);
    const pts = Math.round(base * (1 + wave * SCORING.waveMultiplier));
    this.add(pts);
    return pts;
  }

  waveCleared(wave: number): number {
    const pts = SCORING.waveClearBonus * wave;
    this.add(pts);
    return pts;
  }

  private add(pts: number): void {
    this.points += pts;
    this.onChange(this.points, pts);
  }

  get accuracy(): number {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }
}
