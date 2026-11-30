import { PLAYER } from '../config';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Thin DOM layer. Only writes when values change to avoid layout churn. */
export class HUD {
  private root = $('hud');
  private hp = $('hp');
  private hpBox = $('hp-box');
  private hpFill = $('hp-fill');
  private mag = $('ammo-mag');
  private reserve = $('ammo-reserve');
  private ammoBox = $('ammo-box');
  private weaponName = $('weapon-name');
  private reloadBar = $('reload-bar');
  private reloadFill = $('reload-fill');
  private score = $('score');
  private waveLabel = $('wave-label');
  private waveSub = $('wave-sub');
  private crosshair = $('crosshair');
  private hitmarker = $('hitmarker');
  private vignette = $('damage-vignette');
  private killfeed = $('killfeed');
  private centerMsg = $('center-msg');
  private upgradeMsg = $('upgrade-msg');

  private cache = new Map<string, string>();
  private vignetteLevel = 0;
  private hitTimer = 0;
  private centerTimer = 0;
  private upgradeQueue: string[] = [];
  private upgradeTimer = 0;

  private set(el: HTMLElement, key: string, value: string, html = false): void {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    if (html) el.innerHTML = value;
    else el.textContent = value;
  }

  show(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  reset(): void {
    this.killfeed.innerHTML = '';
    this.cache.clear();
    this.vignetteLevel = 0;
    this.centerTimer = 0;
    this.upgradeQueue = [];
    this.upgradeTimer = 0;
    this.centerMsg.classList.remove('show');
    this.upgradeMsg.classList.remove('show');
  }

  setHealth(hp: number): void {
    const v = Math.ceil(hp);
    this.set(this.hp, 'hp', String(v));
    this.hpFill.style.width = `${(v / PLAYER.maxHealth) * 100}%`;
    this.hpBox.classList.toggle('low', v <= 25);
  }

  setAmmo(mag: number, reserve: number, name: string, reloading: boolean, reloadProgress: number): void {
    this.set(this.mag, 'mag', String(mag));
    this.set(this.reserve, 'res', String(reserve));
    this.set(this.weaponName, 'wn', name);
    this.ammoBox.classList.toggle('empty', mag === 0);
    this.reloadBar.classList.toggle('active', reloading);
    if (reloading) this.reloadFill.style.width = `${reloadProgress * 100}%`;
  }

  setScore(points: number): void {
    this.set(this.score, 'score', points.toLocaleString('en-US'));
  }

  setWave(wave: number, sub: string): void {
    this.set(this.waveLabel, 'wave', wave > 0 ? `WAVE ${wave}` : 'GET READY');
    this.set(this.waveSub, 'wsub', sub);
  }

  /** Spread in radians → crosshair gap in px. */
  setSpread(spread: number, fovDeg: number): void {
    const px = (spread / ((fovDeg * Math.PI) / 180)) * window.innerHeight;
    const gap = Math.round(4 + px);
    if (this.cache.get('gap') === String(gap)) return;
    this.cache.set('gap', String(gap));
    this.crosshair.style.setProperty('--gap', `${gap}px`);
  }

  hitMarker(headshot: boolean): void {
    this.hitmarker.classList.toggle('head', headshot);
    this.hitTimer = 0.15;
  }

  damage(amount: number): void {
    this.vignetteLevel = Math.min(1, this.vignetteLevel + 0.3 + amount / 40);
  }

  kill(headshot: boolean, points: number, runner: boolean): void {
    const zname = runner ? 'Runner' : 'Zombie';
    this.feed(
      `<span class="you">You</span> ▸ <span class="zed">${zname}</span>${headshot ? ' <span class="hs">◉ HS</span>' : ''}<span class="pts">+$${points}</span>`,
    );
  }

  feed(html: string, cls = ''): void {
    const el = document.createElement('div');
    el.className = `kf ${cls}`;
    el.innerHTML = html;
    this.killfeed.prepend(el);
    while (this.killfeed.children.length > 6) this.killfeed.lastChild!.remove();
    setTimeout(() => el.remove(), 4500);
  }

  center(title: string, sub = '', duration = 2.5): void {
    this.centerMsg.innerHTML = sub ? `${title}<small>${sub}</small>` : title;
    this.centerMsg.classList.add('show');
    this.centerTimer = duration;
  }

  upgrade(title: string): void {
    this.upgradeQueue.push(title);
  }

  update(dt: number, health: number): void {
    // Vignette: transient flash + persistent tint at low health.
    this.vignetteLevel = Math.max(0, this.vignetteLevel - dt * 1.8);
    const lowHp = health < 35 ? (1 - health / 35) * 0.45 : 0;
    this.vignette.style.opacity = String(Math.max(this.vignetteLevel, lowHp));

    this.hitTimer -= dt;
    this.hitmarker.style.opacity = this.hitTimer > 0 ? '1' : '0';

    if (this.centerTimer > 0) {
      this.centerTimer -= dt;
      if (this.centerTimer <= 0) this.centerMsg.classList.remove('show');
    }

    if (this.upgradeTimer > 0) {
      this.upgradeTimer -= dt;
      if (this.upgradeTimer <= 0) this.upgradeMsg.classList.remove('show');
    } else if (this.upgradeQueue.length) {
      const t = this.upgradeQueue.shift()!;
      this.upgradeMsg.innerHTML = `UPGRADE UNLOCKED<small>${t}</small>`;
      this.upgradeMsg.classList.add('show');
      this.upgradeTimer = 2.8;
    }
  }
}
