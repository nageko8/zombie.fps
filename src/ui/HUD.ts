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
  private dmgDir = $('dmg-dir');
  private indicators: { el: HTMLElement; angle: number; life: number; threat: boolean }[] = [];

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
    for (const i of this.indicators) i.el.remove();
    this.indicators = [];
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
    // exact projection of the cone half-angle at the current (possibly zoomed) FOV
    const px = (Math.tan(spread) / Math.tan((fovDeg * Math.PI) / 360)) * (window.innerHeight / 2);
    const gap = Math.round(4 + px);
    if (this.cache.get('gap') === String(gap)) return;
    this.cache.set('gap', String(gap));
    this.crosshair.style.setProperty('--gap', `${gap}px`);
  }

  /** Fade the hip crosshair out while aiming down sights. */
  setAds(ads: number): void {
    const v = (1 - Math.min(1, ads * 1.6)).toFixed(2);
    if (this.cache.get('ads') === v) return;
    this.cache.set('ads', v);
    this.crosshair.style.opacity = v;
  }

  /**
   * Directional damage arc. `angle` is the attacker's bearing relative to
   * where the player looks (0 = straight ahead, positive = to the right).
   */
  damageFrom(angle: number, threat = false): void {
    let ind = this.indicators.find((i) => i.threat === threat && Math.abs(Math.atan2(Math.sin(i.angle - angle), Math.cos(i.angle - angle))) < 0.35);
    if (!ind) {
      if (this.indicators.length > 8) return;
      const el = document.createElement('div');
      el.className = threat ? 'dmg-arc threat' : 'dmg-arc';
      this.dmgDir.appendChild(el);
      ind = { el, angle, life: 0, threat };
      this.indicators.push(ind);
    }
    ind.angle = angle;
    ind.life = threat ? 0.25 : 1.2;
  }

  hitMarker(headshot: boolean): void {
    this.hitmarker.classList.toggle('head', headshot);
    this.hitTimer = 0.15;
  }

  damage(amount: number): void {
    this.vignetteLevel = Math.min(1, this.vignetteLevel + 0.3 + amount / 40);
  }

  kill(headshot: boolean, points: number, zname: string): void {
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

    for (let i = this.indicators.length - 1; i >= 0; i--) {
      const ind = this.indicators[i];
      ind.life -= dt;
      if (ind.life <= 0) {
        ind.el.remove();
        this.indicators.splice(i, 1);
        continue;
      }
      ind.el.style.transform = `rotate(${ind.angle}rad)`;
      ind.el.style.opacity = String(Math.min(1, ind.life * (ind.threat ? 4 : 1.5)));
    }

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
