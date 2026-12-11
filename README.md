# de_dead — FPS zombie survival

Browser first-person wave survival in Three.js + TypeScript + Vite, set in a sun-bleached
Mediterranean market town in the style of classic competitive desert maps. It uses no
external assets: PBR textures and normal maps are painted on canvases at startup, sounds
are synthesized with Web Audio, and the zombies and guns are modelled procedurally.

> **Native edition**: [`native/`](native/README.md) has a native Linux port written in
> Rust + Bevy. It adds a deathmatch mode against bots, 16 weapons, a weapon wheel, smoke,
> molotov and frag grenades, four maps and a full options menu.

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
| RMB (hold) | Aim down sights: zoom, tighter spread, less sway, slower movement |
| Space | Jump |
| R | Reload |
| Shift | Sprint (forward only, widens spread, cancels aiming) |
| 1–4 | Switch between unlocked guns |
| Esc | Release mouse / pause |

## What's in the game

- **Map**: a multi-level town about 100 × 100 m. Areas include the souk bazaar, an
  arcaded market hall with a walkable roof, a two-storey hotel with a balcony, interior
  stairs and a roof reached by an exterior stair tower, a raised terrace with a tunnel
  underneath and a bridge to the market roof, a fountain plaza with a clock tower, a gas
  station, an old courtyard, a ruined house with a collapsed floor ramp, and a container
  depot with a warehouse, a climbable container stack and a water tower. Cover comes from
  cars, containers, sandbags, jersey barriers and stalls. Several routes connect every area.
- **Zombies**: skinned humanoids with a 20-bone skeleton, sculpted heads with jaws,
  and per-outfit clothing (office, worker, police, soldier, scrubs, hoodie and more).
  Skin, blood and build vary per zombie. Animation is procedural:
  - idle sway and shamble
  - walk and run gaits blended by speed, plus limps
  - per-type melee swings
  - additive hit reactions with stagger
  - several death falls

  Head, body and limb hitboxes are attached to the bones.
- **Enemy types**: walkers, runners (from wave 2), armed gunners (from wave 4) and
  brutes (from wave 6). Gunners carry visible rifles, keep their distance, need line of
  sight, show a red laser before each burst, fire visible tracer rounds that cover blocks,
  and have to reload. You hear an aim chirp and near-miss whizzes, and a directional
  indicator shows where shots come from.
- **AI**: a multi-level navigation graph (stairs, ramps, roofs, ledge drops) with a
  Dijkstra flow field toward the player, refreshed a few times per second and shared by
  all zombies. Spawns pick doorways that are out of the player's sight and far enough away.
- **Weapons**: modelled pistol, SMG, pump shotgun and rifle with gloved hands, iron
  sights, ejected casings and a muzzle flash. Aiming lines the sights up on the camera
  axis, so hitscan hits exactly where the sights point. Upgrades change the guns visibly:
  - red-dot optics
  - extended magazines
  - a muzzle brake, which also reduces recoil
  - hotter tracers as damage upgrades stack

## Layout

```
src/
  config.ts              Balance data: player, weapons (incl. ADS), upgrades, zombie types, gunners, waves, pickups
  main.ts                Entry point
  core/Input.ts          Keyboard/mouse + pointer lock (LMB fire, RMB aim)
  audio/Sound.ts         Synthesized SFX
  ui/HUD.ts              DOM HUD (writes only on change), damage direction arcs
  game/
    Game.ts              Orchestrator: state machine, wiring, hit resolution, spawning, loop
    Arena.ts             Level layout, sky, lighting, shadow follow, spawn doorways
    Player.ts            FPS controller with gravity/jump/steps, health, recoil
    Weapon.ts            Ammo/fire-rate/reload/ADS state + viewmodel (gun, hands, arms)
    WaveManager.ts       Wave state machine with enemy mix, caps and pack spawns
    Score.ts / Progression.ts / Pickups.ts / Effects.ts / Textures.ts
    weapons/Models.ts    Procedural gun models + attachments
    zombie/Body.ts       Skinned humanoid generator (cached per outfit/skin/build)
    zombie/Zombie.ts     Zombie AI, gunner behaviour, procedural animation
    zombie/Projectiles.ts Enemy bullets (instanced, collide with world and player capsule)
    world/Collision.ts   Boxes, ramps and cylinders: ground/ceiling queries, circle resolve, raycasts, LOS
    world/Nav.ts         Multi-level nav graph + flow field
    world/Builder.ts     Merges static geometry into one mesh per material
    world/Kit.ts         Architecture kit: walls with doors/windows, slabs, stairs, arches, railings
    world/Props.ts       Vehicles, containers, stalls, palms, lamps, furniture, landmarks
```

## Tuning

Everything balance-related lives in `src/config.ts`:

- **Weapons**: `WEAPONS` entries hold damage, rpm, magazine, reserve, reload, spread,
  move spread, ADS spread multiplier, ADS FOV and ADS time, recoil, pellets, headshot
  multiplier and stagger.
- **Upgrades**: `UPGRADES` is a score-sorted list of `damage`, `fireRate`, `magazine`,
  `reload`, `optic` or `unlock` effects. Multipliers stack and carry over to newly
  unlocked guns.
- **Zombies**: `ZOMBIE_TYPES` holds the health, speed, damage, reach, bonus and poise
  multipliers per type. `GUNNER` holds range bands, telegraph time, burst, magazine,
  reload, accuracy and bullet speed.
- **Waves**: `WAVES.getParams(wave)` uses soft caps for count, health, speed, damage,
  spawn interval and concurrent cap. It also sets the enemy mix, per-type caps, pack
  chance and gunner accuracy, so difficulty grows through numbers and composition
  instead of only health.
- **Pickups**: `PICKUPS.dropTable` chances, heal amount, lifetime and blink time.
  Health isn't picked up at full HP, and ammo isn't picked up when the reserve is full.

In dev builds the game instance is exposed as `window.game` for debugging.
