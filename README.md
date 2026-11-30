# de_dead — FPS zombie survival prototype

Browser first-person wave survival in Three.js + TypeScript + Vite, with a sun-bleached
early-CS:GO "desert map" look. No external assets: textures are painted on canvases at
startup, sounds are synthesized with Web Audio, and the guns are built from boxes.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build to dist/
npm run preview    # serve dist/
```

## Controls

| Key | Action |
| --- | --- |
| WASD | Move |
| Mouse | Look (pointer lock) |
| LMB | Shoot |
| R | Reload |
| Shift | Sprint (forward only, widens spread) |
| 1–4 | Switch between unlocked guns |
| Esc | Release mouse / pause |

## Layout

```
src/
  config.ts            All balance data: player, weapons, upgrades, scoring, waves, pickups
  main.ts              Entry point
  core/Input.ts        Keyboard/mouse + pointer lock
  audio/Sound.ts       Synthesized SFX
  ui/HUD.ts            DOM HUD (writes only on change)
  game/
    Game.ts            Orchestrator: state machine, event wiring, hit resolution, loop
    Arena.ts           Level geometry, lighting, AABB collision, spawn points
    Player.ts          FPS controller, health, recoil, damage shake
    Weapon.ts          Ammo/fire-rate/reload state + first-person viewmodel
    Zombie.ts          Zombie model, AI (chase, steer around cover, separate, attack)
    WaveManager.ts     Wave state machine (pending / alive / complete)
    Score.ts           Score + stats
    Progression.ts     Score-threshold upgrades, each applied exactly once
    Pickups.ts         Drop rolls, bob/blink/expire, walk-over collection
    Effects.ts         Pooled particles, decals, tracers, muzzle light
    Textures.ts        Procedural canvas textures
```

## Tuning

Everything balance-related is in `src/config.ts`:

- **Weapons**: add an entry to `WEAPONS` (damage, rpm, mag, reserve, reload, spread,
  pellets, recoil, headshot multiplier). Unlock it by adding an `unlock` upgrade.
- **Upgrades**: `UPGRADES` is a score-sorted list of `damage` / `fireRate` / `magazine` /
  `reload` multipliers or `unlock` effects. Multipliers stack and carry over to new guns.
- **Waves**: `WAVES.getParams(wave)` uses soft caps, so each stat climbs toward a ceiling
  instead of growing forever. Runners (fast, fragile) start appearing from wave 3.
- **Pickups**: `PICKUPS.dropTable` chances, heal amount, lifetime and blink time.
  Health is not picked up at full HP; ammo is not picked up when reserve is full.

In dev builds the game instance is exposed as `window.game` for debugging.
