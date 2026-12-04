import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BASE_FOV, GUNNER, PICKUPS, PLAYER, STARTING_WEAPON, UPGRADES, WAVES, ZOMBIE, ZOMBIE_TYPES } from '../config';
import { Input } from '../core/Input';
import { Sound } from '../audio/Sound';
import { HUD } from '../ui/HUD';
import { Arena, type SpawnPoint } from './Arena';
import { Effects } from './Effects';
import { PickupManager } from './Pickups';
import { Player } from './Player';
import { Progression } from './Progression';
import { Score } from './Score';
import { setMaxAnisotropy } from './Textures';
import { WaveManager } from './WaveManager';
import { WeaponSystem, type Shot } from './Weapon';
import type { RayHit } from './world/Collision';
import { EnemyProjectiles } from './zombie/Projectiles';
import { Zombie, type ZombieContext, type ZombiePart, type ZombieStats } from './zombie/Zombie';

export type GameState = 'menu' | 'playing' | 'paused' | 'gameover';

const PART_MULT: Record<ZombiePart, number> = { head: 1, body: 1, limb: 0.75 };
const NAV_INTERVAL = 0.3;

const _origin = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _end = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _n = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const worldHit: RayHit = { t: 0, nx: 0, ny: 0, nz: 0 };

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
  readonly projectiles: EnemyProjectiles;
  zombies: Zombie[] = [];
  /** Weapons the player has unlocked (switchable with number keys). */
  unlocked: string[] = [];

  private clock = new THREE.Clock();
  private raycaster = new THREE.Raycaster();
  private deathTimer = 0;
  private waveSurvived = 0;
  private navTimer = 0;
  private navNode = -1;
  private wasAiming = false;
  private aimingAtPlayer = new Set<Zombie>();
  private lasers: { from: THREE.Vector3; to: THREE.Vector3 }[] = [];
  private hitboxScratch: THREE.Object3D[] = [];
  private ctx: ZombieContext;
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
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);
    setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.05, 500);
    this.scene.add(this.camera);
    this.input = new Input(this.renderer.domElement);

    this.arena = new Arena(this.scene);
    this.player = new Player(this.camera, this.arena);
    this.weapons = new WeaponSystem(this.camera.aspect);
    this.progression = new Progression(this.weapons);
    this.pickups = new PickupManager(this.scene);
    this.effects = new Effects(this.scene);
    this.projectiles = new EnemyProjectiles(this.scene);

    // Image-based fill light: soft reflections on metal, wet blood and glass.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.35;
    this.weapons.viewScene.environment = env;
    this.weapons.viewScene.environmentIntensity = 0.7;
    pmrem.dispose();

    this.ctx = {
      world: this.arena.world,
      nav: this.arena.nav,
      zombies: this.zombies,
      playerPos: this.player.position,
      playerEye: this.camera.position,
      playerAlive: true,
      playerMove: 0,
      melee: (z, dmg) => this.onMelee(z, dmg),
      shoot: (z, from, dir) => this.onEnemyShot(z, from, dir),
    };

    this.wireEvents();
    this.weapons.reset(STARTING_WEAPON);
    this.updateNav(true);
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

    this.player.onDamaged = (amount, from) => {
      this.hud.damage(amount);
      this.hud.damageFrom(this.bearing(from));
      this.sound.playerHurt();
    };
    this.player.onDeath = () => {
      this.deathTimer = 1.8;
      this.waveSurvived = Math.max(0, this.waves.wave - 1);
      this.sound.death();
      this.hud.center('YOU DIED', '', 3);
    };
    this.player.onJump = () => this.sound.jump();
    this.player.onLand = (impact) => this.sound.land(impact);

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

    this.waves.requestSpawn = (batch) => this.spawnBatch(batch);
    this.waves.onWaveStart = (wave) => {
      const p = this.waves.params;
      let sub = `${p.count} zombies incoming`;
      if (wave === 1) sub = 'They are coming…';
      else if (p.maxGunners > 0 && WAVES.getParams(wave - 1).maxGunners === 0) sub = 'Armed infected spotted — watch for red lasers';
      else if (p.maxBrutes > 0 && WAVES.getParams(wave - 1).maxBrutes === 0) sub = 'Something big is coming…';
      this.hud.center(`WAVE ${wave}`, sub, 2.8);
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

    this.projectiles.onHitPlayer = (dmg, from) => {
      this.player.takeDamage(dmg, from, true);
    };
    this.projectiles.onHitWorld = (pos, normal) => {
      this.effects.impact(pos, normal);
      if (pos.distanceToSquared(this.player.position) < 16) this.sound.bulletImpactNear();
    };
    this.projectiles.onWhiz = (pos) => {
      this.sound.whiz();
      this.hud.damageFrom(this.bearing(pos), true);
    };
  }

  /** Bearing of a world point relative to the view direction (radians, + = right). */
  private bearing(p: THREE.Vector3): number {
    const y = this.player.yaw;
    const dx = p.x - this.player.position.x;
    const dz = p.z - this.player.position.z;
    const f = dx * -Math.sin(y) + dz * -Math.cos(y);
    const r = dx * Math.cos(y) + dz * -Math.sin(y);
    return Math.atan2(r, f);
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
    this.zombies.length = 0;
    this.aimingAtPlayer.clear();
    this.pickups.clear();
    this.effects.clear();
    this.projectiles.clear();
    this.player.reset();
    this.camera.rotation.z = 0;
    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();
    this.score.reset();
    this.progression.reset();
    this.weapons.reset(STARTING_WEAPON);
    this.unlocked = [STARTING_WEAPON];
    this.waves.reset();
    this.hud.reset();
    this.hud.setScore(0);
    this.deathTimer = 0;
    this.updateNav(true);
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

  /**
   * Choose a doorway the player can't currently see, far enough away and
   * connected to the player by the nav graph. Gunners prefer longer range.
   */
  private pickSpawn(gunner: boolean): SpawnPoint | null {
    const p = this.player.position;
    const eye = this.camera.position;
    const nav = this.arena.nav;
    const world = this.arena.world;
    let best: SpawnPoint | null = null;
    let bestScore = -Infinity;
    for (const sp of this.arena.spawnPoints) {
      const d = Math.hypot(sp.pos.x - p.x, sp.pos.z - p.z);
      if (d < ZOMBIE.minSpawnDistance) continue;
      // don't stack on a doorway that's still crowded
      let crowded = false;
      for (const z of this.zombies) {
        if (!z.dead && z.position.distanceToSquared(sp.pos) < 2.2) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
      const node = nav.nodeAt(sp.pos.x, sp.pos.y + 0.2, sp.pos.z);
      if (node < 0 || !Number.isFinite(nav.dist[node])) continue;
      const visible = world.lineOfSight(eye.x, eye.y, eye.z, sp.pos.x, sp.pos.y + 1.4, sp.pos.z);
      // close + visible doorways are unfair; far + visible is acceptable but discouraged
      if (visible && d < 30) continue;
      const ideal = gunner ? 34 : 26;
      let score = -Math.abs(nav.dist[node] - ideal) - (visible ? 25 : 0) + Math.random() * 14;
      if (d > 60) score -= (d - 60) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    return best;
  }

  private spawnBatch(batch: ZombieStats[]): number {
    const sp = this.pickSpawn(batch[0].kind === 'gunner');
    if (!sp) return 0;
    const world = this.arena.world;
    let placed = 0;
    for (let i = 0; i < batch.length; i++) {
      // fan the pack out through the doorway
      const side = new THREE.Vector3(-sp.out.z, 0, sp.out.x);
      const pos = sp.pos.clone()
        .addScaledVector(sp.out, Math.floor(i / 2) * 1.1)
        .addScaledVector(side, (i % 2 === 0 ? -1 : 1) * (i > 0 ? 0.7 : 0) + (Math.random() - 0.5) * 0.5);
      if (world.circleBlocked(pos.x, pos.z, ZOMBIE.radius, pos.y)) pos.copy(sp.pos);
      pos.y = world.groundHeight(pos.x, pos.z, pos.y + 0.5);
      const z = new Zombie(batch[i], pos, sp.out);
      world.resolveCircle(z.position, ZOMBIE.radius, 1.75);
      this.scene.add(z.group);
      this.zombies.push(z);
      placed++;
    }
    return placed;
  }

  // ------------------------------------------------------------ combat

  private fire(shot: Shot): void {
    const st = shot.stats;
    this.score.shotsFired++;
    this.sound.shoot(st.model);
    const recoilK = THREE.MathUtils.lerp(1, 0.75, shot.ads);
    this.player.addRecoil(st.recoil * recoilK, (Math.random() - 0.5) * 2 * st.recoilYaw * recoilK);

    // Hitscan follows the camera exactly (sights are aligned to its axis when aimed).
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(_origin);
    this.camera.getWorldDirection(_fwd);
    _right.crossVectors(_fwd, this.camera.up).normalize();
    _up.crossVectors(_right, _fwd).normalize();
    this.weapons.muzzleWorld(this.camera, _muzzle);
    this.effects.muzzleFlash(_muzzle);

    // Aggregate pellet damage per zombie so shotguns report one kill / hitmarker.
    const hits = new Map<Zombie, { damage: number; head: boolean }>();
    for (let i = 0; i < st.pellets; i++) {
      _dir.copy(_fwd);
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * shot.spread;
      _dir.addScaledVector(_right, Math.cos(a) * r).addScaledVector(_up, Math.sin(a) * r).normalize();

      let maxT = st.range;
      const hitWorld = this.arena.world.raycast(_origin.x, _origin.y, _origin.z, _dir.x, _dir.y, _dir.z, maxT, worldHit);
      if (hitWorld) maxT = worldHit.t;

      // zombies: cheap cylinder reject, then precise bone-attached hitboxes
      const cand = this.hitboxScratch;
      cand.length = 0;
      for (const z of this.zombies) {
        if (z.dead || !z.rayNear(_origin, _dir, maxT)) continue;
        z.group.updateMatrixWorld(true);
        for (const hb of z.hitboxes) cand.push(hb);
      }
      let zHit: THREE.Intersection | undefined;
      if (cand.length) {
        this.raycaster.set(_origin, _dir);
        this.raycaster.far = maxT;
        zHit = this.raycaster.intersectObjects(cand, false)[0];
      }

      const dist = zHit ? zHit.distance : maxT;
      _end.copy(_origin).addScaledVector(_dir, dist);
      if (i < 3 && (st.pellets > 1 ? Math.random() < 0.5 : Math.random() < 0.7)) {
        this.effects.tracer(_muzzle, _end, this.weapons.tracerColor, st.model === 'shotgun' ? 0.008 : 0.012);
      }

      if (zHit) {
        const zombie = zHit.object.userData.zombie as Zombie | null;
        if (!zombie) continue;
        const part = zHit.object.userData.part as ZombiePart;
        const head = part === 'head';
        const dmg = st.damage * (head ? st.headshotMultiplier : PART_MULT[part]);
        const entry = hits.get(zombie) ?? { damage: 0, head: false };
        entry.damage += dmg;
        entry.head ||= head;
        hits.set(zombie, entry);
        this.effects.blood(zHit.point, _tmp.copy(_dir).negate(), head);
      } else if (hitWorld) {
        _n.set(worldHit.nx, worldHit.ny, worldHit.nz);
        this.effects.impact(_end, _n);
      }
    }

    if (hits.size) this.score.shotsHit++;
    for (const [zombie, h] of hits) {
      this.hud.hitMarker(h.head);
      this.sound.hit(h.head);
      const killed = zombie.takeDamage(h.damage, _fwd, h.head ? 'head' : 'body', st.stagger);
      if (killed) this.onZombieKilled(zombie, h.head);
    }
  }

  private onZombieKilled(z: Zombie, headshot: boolean): void {
    this.waves.notifyDeath(z.kind);
    this.aimingAtPlayer.delete(z);
    const pts = this.score.kill(headshot, this.waves.wave, ZOMBIE_TYPES[z.kind].bonus);
    this.hud.kill(headshot, pts, z.label);
    this.sound.zombieDeath();
    this.effects.bloodSplat(z.position);
    this.pickups.rollDrop(z.position);
    // cap lingering corpses: the oldest start sinking early
    let dead = 0;
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const o = this.zombies[i];
      if (!o.dead) continue;
      if (++dead > ZOMBIE.maxCorpses && o.deathAge < ZOMBIE.corpseTime) o.deathAge = ZOMBIE.corpseTime;
    }
  }

  private onMelee(z: Zombie, dmg: number): void {
    if (this.player.takeDamage(dmg, z.position)) this.sound.zombieAttack();
  }

  private onEnemyShot(_z: Zombie, from: THREE.Vector3, dir: THREE.Vector3): void {
    this.projectiles.fire(from, dir);
    this.effects.enemyFlash(from);
    const d = from.distanceTo(this.player.position);
    this.sound.enemyShot(1 - d / (GUNNER.maxRange * 1.6));
  }

  // ------------------------------------------------------------ loop

  private frame(): void {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (this.state === 'playing') this.update(dt);
    else if (this.state === 'menu') this.menuCamera(dt);
    this.render();
    this.input.endFrame();
  }

  private updateNav(force = false): void {
    const g = this.player.lastGrounded;
    const node = this.arena.nav.nodeAt(g.x, g.y + 0.1, g.z);
    if (node >= 0 && (force || node !== this.navNode)) {
      this.navNode = node;
      this.arena.nav.update(node);
    }
  }

  private update(dt: number): void {
    const input = this.input;
    const player = this.player;
    const w = this.weapons;

    // ADS drives camera FOV, look sensitivity and move speed.
    const st = w.stats();
    const fov = THREE.MathUtils.lerp(BASE_FOV, st.adsFov, w.ads);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const zoom = Math.tan(THREE.MathUtils.degToRad(fov / 2)) / Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2));
    player.update(dt, input, {
      sensScale: zoom,
      speedScale: THREE.MathUtils.lerp(1, PLAYER.adsSpeed, w.ads),
      canSprint: !input.aimDown && !w.aiming,
    });

    if (player.alive) {
      if (input.wasPressed('KeyR')) w.startReload();
      for (let i = 0; i < this.unlocked.length; i++) {
        const id = this.unlocked[i];
        if (input.wasPressed(`Digit${i + 1}`) && w.current.id !== id) w.equip(id);
      }
      const shot = w.update(dt, input.mouseDown, input.aimDown, player.moveFactor, player.sprinting, !player.onGround);
      if (input.aimDown && !this.wasAiming) this.sound.aimIn();
      this.wasAiming = input.aimDown;
      if (shot) this.fire(shot);
      this.waves.update(dt);
    }
    w.animate(dt, input.mouseDX, input.mouseDY, player.bobPhase, player.moveFactor, player.sprinting);

    // AI: refresh the flow field toward the player periodically
    this.navTimer -= dt;
    if (this.navTimer <= 0) {
      this.navTimer = NAV_INTERVAL;
      this.updateNav();
    }

    // Zombies
    const ctx = this.ctx;
    ctx.playerAlive = player.alive;
    ctx.playerMove = player.moveFactor;
    this.lasers.length = 0;
    for (const z of this.zombies) {
      z.update(dt, ctx);
      if (!z.dead && z.groanTimer <= 0) {
        z.groanTimer = 4 + Math.random() * 7;
        const d = z.position.distanceTo(player.position);
        if (d < 28) this.sound.zombieGroan(1 - d / 28);
      }
      if (z.laser.on) {
        this.lasers.push(z.laser);
        if (!this.aimingAtPlayer.has(z)) {
          this.aimingAtPlayer.add(z);
          const d = z.position.distanceTo(player.position);
          this.sound.aimWarning(1 - d / (GUNNER.maxRange * 1.5));
        }
        this.hud.damageFrom(this.bearing(z.position), true);
      } else this.aimingAtPlayer.delete(z);
    }
    this.effects.setLasers(this.lasers);
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.remove) {
        this.scene.remove(z.group);
        z.dispose();
        this.zombies.splice(i, 1);
      }
    }

    this.projectiles.update(dt, this.arena.world, player.position, player.alive);
    this.pickups.update(dt, player.position);
    this.effects.update(dt);
    this.arena.updateShadow(player.position);
    this.updateHud(dt, fov);

    if (!player.alive) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.gameOver();
    }
  }

  private menuAngle = 0;
  /** Slow cinematic orbit over the fountain plaza behind the main menu. */
  private menuCamera(dt: number): void {
    this.menuAngle += dt * 0.05;
    const a = this.menuAngle;
    this.camera.position.set(4 + Math.sin(a) * 24, 9 + Math.sin(a * 0.7) * 1.5, 1 + Math.cos(a) * 24);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(4, 2.5, 1);
    this.arena.updateShadow(_tmp.set(4, 0, 1));
  }

  private updateHud(dt: number, fov: number): void {
    const w = this.weapons;
    const hud = this.hud;
    hud.setHealth(this.player.health);
    hud.setAmmo(w.mag, w.reserve, w.current.name, w.reloading, w.reloadProgress);
    hud.setSpread(w.displaySpread(this.player.moveFactor, this.player.sprinting, !this.player.onGround), fov);
    hud.setAds(w.ads);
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
