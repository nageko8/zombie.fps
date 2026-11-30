import * as THREE from 'three';
import { PICKUPS, STARTING_WEAPON, UPGRADES, WAVES, ZOMBIE } from '../config';
import { Input } from '../core/Input';
import { Sound } from '../audio/Sound';
import { HUD } from '../ui/HUD';
import { Arena } from './Arena';
import { Effects } from './Effects';
import { PickupManager } from './Pickups';
import { Player } from './Player';
import { Progression } from './Progression';
import { Score } from './Score';
import { setMaxAnisotropy } from './Textures';
import { WaveManager } from './WaveManager';
import { WeaponSystem, type Shot } from './Weapon';
import { Zombie, type ZombiePart, type ZombieStats } from './Zombie';

export type GameState = 'menu' | 'playing' | 'paused' | 'gameover';

const FOV = 75;
const PART_MULT: Record<ZombiePart, number> = { head: 1, body: 1, limb: 0.75 };

/** Top-level orchestrator: owns systems, wires events, runs the loop. */
export class Game {
  state: GameState = 'menu';
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly input: Input;
  readonly sound = new Sound();
  readonly hud = new HUD();
  readonly arena: Arena;
  readonly player: Player;
  readonly weapons: WeaponSystem;
  readonly waves = new WaveManager();
  readonly score = new Score();
  readonly progression: Progression;
  readonly pickups: PickupManager;
  readonly effects: Effects;
  zombies: Zombie[] = [];
  /** Weapons the player has unlocked (switchable with number keys). */
  unlocked: string[] = [];

  private clock = new THREE.Clock();
  private raycaster = new THREE.Raycaster();
  private deathTimer = 0;
  private waveSurvived = 0;
  private ui = {
    menu: document.getElementById('menu')!,
    pause: document.getElementById('pause')!,
    gameover: document.getElementById('gameover')!,
    goStats: document.getElementById('go-stats')!,
  };

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);
    setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 0.05, 500);
    this.scene.add(this.camera);
    this.input = new Input(this.renderer.domElement);

    this.arena = new Arena(this.scene);
    this.player = new Player(this.camera, this.arena);
    this.weapons = new WeaponSystem(this.camera.aspect);
    this.progression = new Progression(this.weapons);
    this.pickups = new PickupManager(this.scene);
    this.effects = new Effects(this.scene);

    this.wireEvents();
    this.weapons.reset(STARTING_WEAPON);
    window.addEventListener('resize', () => this.onResize());
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ------------------------------------------------------------ wiring

  private wireEvents(): void {
    const byId = (id: string) => document.getElementById(id)!;
    byId('btn-start').addEventListener('click', () => this.startFromMenu());
    byId('btn-restart').addEventListener('click', () => this.startFromMenu());
    byId('btn-resume').addEventListener('click', () => this.resume());
    byId('btn-quit').addEventListener('click', () => this.toMenu());
    byId('btn-menu').addEventListener('click', () => this.toMenu());
    // Clicking the game canvas while paused also resumes.
    this.renderer.domElement.addEventListener('click', () => {
      if (this.state === 'paused') this.resume();
    });

    this.input.onLockChange = (locked) => {
      if (locked && this.state === 'paused') this.setState('playing');
      else if (!locked && this.state === 'playing') this.setState('paused');
    };
    document.addEventListener('pointerlockerror', () => {
      if (this.state === 'playing') this.setState('paused');
    });

    this.player.onDamaged = (amount) => {
      this.hud.damage(amount);
      this.sound.playerHurt();
    };
    this.player.onDeath = () => {
      this.deathTimer = 1.8;
      this.waveSurvived = Math.max(0, this.waves.wave - 1);
      this.sound.death();
      this.hud.center('YOU DIED', '', 3);
    };

    this.weapons.onEmpty = () => this.sound.dryFire();
    this.weapons.onReloadStart = (d) => this.sound.reload(d);

    this.score.onChange = (points) => {
      this.hud.setScore(points);
      this.progression.check(points);
    };

    this.progression.onUpgrade = (up) => {
      this.hud.upgrade(up.title);
      this.sound.upgrade();
      if (up.effect.type === 'unlock' && !this.unlocked.includes(up.effect.weaponId)) {
        this.unlocked.push(up.effect.weaponId);
      }
    };

    this.waves.requestSpawn = (stats) => this.spawnZombie(stats);
    this.waves.onWaveStart = (wave) => {
      this.hud.center(`WAVE ${wave}`, wave === 1 ? 'They are coming…' : `${this.waves.params.count} zombies incoming`, 2.5);
      this.sound.waveStart();
    };
    this.waves.onWaveComplete = (wave) => {
      const bonus = this.score.waveCleared(wave);
      this.hud.center('WAVE CLEARED', `+$${bonus} bonus · next wave in ${Math.round(this.waves.timer)}s`, 3.5);
      this.sound.waveClear();
      // A little recovery between waves.
      this.player.heal(15);
    };

    this.pickups.onCollect = (type) => {
      if (type === 'health') {
        if (!this.player.needsHealth) return false;
        const healed = this.player.heal(PICKUPS.healthAmount);
        this.hud.feed(`<span style="color:#e05a4a">+${healed} HP</span>`, 'pick');
      } else {
        if (this.weapons.ammoFull) return false;
        const got = this.weapons.addAmmo(this.weapons.current.ammoPickup);
        this.hud.feed(`<span style="color:#9cc35a">+${got} ammo</span>`, 'pick');
      }
      this.sound.pickup(type);
      return true;
    };
  }

  // ------------------------------------------------------------ state

  private setState(s: GameState): void {
    this.state = s;
    this.ui.menu.classList.toggle('hidden', s !== 'menu');
    this.ui.pause.classList.toggle('hidden', s !== 'paused');
    this.ui.gameover.classList.toggle('hidden', s !== 'gameover');
    this.hud.show(s === 'playing' || s === 'paused');
  }

  private startFromMenu(): void {
    this.sound.unlock();
    this.newGame();
    this.input.requestLock();
  }

  /** Reset everything for a fresh run (no page reload). */
  newGame(): void {
    for (const z of this.zombies) {
      this.scene.remove(z.group);
      z.dispose();
    }
    this.zombies = [];
    this.pickups.clear();
    this.effects.clear();
    this.player.reset();
    this.camera.rotation.z = 0;
    this.score.reset();
    this.progression.reset();
    this.weapons.reset(STARTING_WEAPON);
    this.unlocked = [STARTING_WEAPON];
    this.waves.reset();
    this.hud.reset();
    this.hud.setScore(0);
    this.deathTimer = 0;
    this.setState('playing');
    this.hud.center('GET READY', 'Survive as long as you can', WAVES.firstWaveDelay);
    this.clock.getDelta();
  }

  private resume(): void {
    this.sound.unlock();
    this.input.requestLock();
  }

  private toMenu(): void {
    this.input.exitLock();
    this.setState('menu');
  }

  private gameOver(): void {
    this.input.exitLock();
    const s = this.score;
    const rows: [string, string][] = [
      ['Waves survived', String(this.waveSurvived)],
      ['Final cash', `$${s.points.toLocaleString('en-US')}`],
      ['Kills', String(s.kills)],
      ['Headshots', String(s.headshots)],
      ['Accuracy', `${Math.round(s.accuracy * 100)}%`],
      ['Upgrades', `${UPGRADES.filter((u) => u.score <= s.points).length} / ${UPGRADES.length}`],
    ];
    this.ui.goStats.innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
    this.setState('gameover');
  }

  // ------------------------------------------------------------ spawning

  private spawnZombie(stats: ZombieStats): boolean {
    const p = this.player.position;
    const valid = this.arena.spawnPoints.filter((sp) => {
      if (sp.distanceTo(p) < ZOMBIE.minSpawnDistance) return false;
      // Don't stack zombies on the same spawn point.
      return !this.zombies.some((z) => !z.dead && z.position.distanceToSquared(sp) < 1.2);
    });
    if (!valid.length) return false;
    const sp = valid[Math.floor(Math.random() * valid.length)];
    const jitter = new THREE.Vector3((Math.random() - 0.5) * 1.5, 0, (Math.random() - 0.5) * 1.5);
    const z = new Zombie(stats, sp.clone().add(jitter));
    this.arena.resolveCircle(z.position, ZOMBIE.radius);
    this.scene.add(z.group);
    this.zombies.push(z);
    return true;
  }

  // ------------------------------------------------------------ combat

  private fire(shot: Shot): void {
    const st = shot.stats;
    this.score.shotsFired++;
    this.sound.shoot(st.model);
    this.player.addRecoil(st.recoil);

    const origin = new THREE.Vector3();
    this.camera.getWorldPosition(origin);
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    const muzzle = origin.clone().addScaledVector(forward, 0.6).addScaledVector(right, 0.15).addScaledVector(up, -0.1);
    this.effects.muzzleFlash(muzzle);

    const targets: THREE.Object3D[] = [...this.arena.solidMeshes];
    for (const z of this.zombies) if (!z.dead) targets.push(...z.hitboxes);

    // Aggregate pellet damage per zombie so shotguns report one kill / hitmarker.
    const hits = new Map<Zombie, { damage: number; head: boolean; point: THREE.Vector3 }>();
    for (let i = 0; i < st.pellets; i++) {
      const dir = forward.clone();
      // Uniform random point in a cone.
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * shot.spread;
      dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
      this.raycaster.set(origin, dir);
      this.raycaster.far = st.range;
      const hit = this.raycaster.intersectObjects(targets, false)[0];
      const end = hit ? hit.point : origin.clone().addScaledVector(dir, st.range);
      if (i < 3 && Math.random() < 0.5) this.effects.tracer(muzzle, end);
      if (!hit) continue;

      const zombie = hit.object.userData.zombie as Zombie | undefined;
      if (zombie) {
        const part = hit.object.userData.part as ZombiePart;
        const head = part === 'head';
        const dmg = st.damage * (head ? st.headshotMultiplier : PART_MULT[part]);
        const entry = hits.get(zombie) ?? { damage: 0, head: false, point: hit.point };
        entry.damage += dmg;
        entry.head ||= head;
        hits.set(zombie, entry);
        this.effects.blood(hit.point, dir.clone().negate(), head);
      } else {
        const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
        this.effects.impact(hit.point, n);
      }
    }

    if (hits.size) this.score.shotsHit++;
    for (const [zombie, h] of hits) {
      this.hud.hitMarker(h.head);
      this.sound.hit(h.head);
      const killed = zombie.takeDamage(h.damage, forward);
      if (killed) this.onZombieKilled(zombie, h.head);
    }
  }

  private onZombieKilled(z: Zombie, headshot: boolean): void {
    this.waves.notifyDeath();
    const pts = this.score.kill(headshot, this.waves.wave);
    this.hud.kill(headshot, pts, z.runner);
    this.sound.zombieDeath();
    this.effects.bloodSplat(z.position);
    this.pickups.rollDrop(z.position);
  }

  // ------------------------------------------------------------ loop

  private frame(): void {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (this.state === 'playing') this.update(dt);
    else if (this.state === 'menu') this.menuCamera(dt);
    this.render();
    this.input.endFrame();
  }

  private update(dt: number): void {
    const input = this.input;
    const player = this.player;

    player.update(dt, input);

    if (player.alive) {
      if (input.wasPressed('KeyR')) this.weapons.startReload();
      for (let i = 0; i < this.unlocked.length; i++) {
        const id = this.unlocked[i];
        if (input.wasPressed(`Digit${i + 1}`) && this.weapons.current.id !== id) this.weapons.equip(id);
      }
      const shot = this.weapons.update(dt, input.mouseDown, player.moveFactor, player.sprinting);
      if (shot) this.fire(shot);
      this.waves.update(dt);
    }
    this.weapons.animate(dt, input.mouseDX, input.mouseDY, player.bobPhase, player.moveFactor, player.sprinting);

    // Zombies
    for (const z of this.zombies) {
      const dmg = z.update(dt, player.position, this.arena, this.zombies);
      if (dmg > 0 && player.alive) {
        player.takeDamage(dmg, z.position);
        this.sound.zombieAttack();
      }
      if (!z.dead && z.groanTimer <= 0) {
        z.groanTimer = 4 + Math.random() * 7;
        const d = z.position.distanceTo(player.position);
        if (d < 28) this.sound.zombieGroan(1 - d / 28);
      }
    }
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.remove) {
        this.scene.remove(z.group);
        z.dispose();
        this.zombies.splice(i, 1);
      }
    }

    this.pickups.update(dt, player.position);
    this.effects.update(dt);
    this.updateHud(dt);

    if (!player.alive) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.gameOver();
    }
  }

  private menuAngle = 0;
  /** Slow cinematic orbit behind the main menu. */
  private menuCamera(dt: number): void {
    this.menuAngle += dt * 0.06;
    const a = this.menuAngle;
    this.camera.position.set(Math.sin(a) * 18, 6, Math.cos(a) * 18);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(0, 1.5, 0);
  }

  private updateHud(dt: number): void {
    const w = this.weapons;
    const hud = this.hud;
    hud.setHealth(this.player.health);
    hud.setAmmo(w.mag, w.reserve, w.current.name, w.reloading, w.reloadProgress);
    hud.setSpread(w.displaySpread(this.player.moveFactor, this.player.sprinting), FOV);
    const wm = this.waves;
    if (wm.state === 'active') {
      hud.setWave(wm.wave, `${wm.killedThisWave} / ${wm.total} killed`);
    } else {
      hud.setWave(wm.wave, `next wave in ${Math.max(0, Math.ceil(wm.timer))}s`);
    }
    hud.update(dt, this.player.health);
  }

  private render(): void {
    const r = this.renderer;
    r.clear();
    r.render(this.scene, this.camera);
    if (this.state !== 'menu' && this.player.alive) {
      r.clearDepth();
      r.render(this.weapons.viewScene, this.weapons.viewCamera);
    }
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.weapons.viewCamera.aspect = w / h;
    this.weapons.viewCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
