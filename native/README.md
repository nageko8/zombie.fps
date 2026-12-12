# de_dead nativo (Rust + Bevy)

La idea central de `de_dead` (FPS de supervivencia contra oleadas de zombis, todo
procedural y sin assets externos) reescrita como juego nativo para Linux con
**Rust + [Bevy](https://bevyengine.org) 0.20**. Añade un modo Deathmatch contra bots,
16 armas, una rueda de selección de armas, granadas (humo, molotov, fragmentación),
cuatro mapas y un menú de opciones completo.

Todo se genera al arrancar:

- texturas PBR (albedo y normal map) pintadas por CPU, con mipmaps y filtrado anisótropo;
- sonidos sintetizados;
- mapas, personajes y armas construidos con primitivas.

Los únicos ficheros incluidos son las fuentes Barlow Condensed (licencia OFL, en
`assets/fonts/`), y van embebidas en el binario.

## Compilar y jugar

Hace falta Rust estable reciente (1.97 o superior; `rustup update stable`) y las
dependencias de sistema de Bevy. En Debian/Ubuntu:

```bash
sudo apt install build-essential pkg-config libasound2-dev libudev-dev libxkbcommon-dev libwayland-dev libxkbcommon-x11-0 libxcursor-dev libxrandr-dev libxi-dev libvulkan1 mesa-vulkan-drivers
```

```bash
cd native
cargo run --release
```

La primera compilación tarda varios minutos. El binario queda en
`native/target/release/de_dead` y es autocontenido (se puede copiar a otro sitio).

Las opciones se guardan en `~/.config/de_dead/settings.cfg` y el récord del modo
zombis en `~/.config/de_dead/best_score`.

## Modos

- **Deathmatch con bots**: todos contra todos, con 1 a 15 bots y cuatro niveles de
  dificultad (Fácil, Normal, Difícil, Experto). Reapareces a los 3 s con todo el arsenal.
  La partida termina al llegar al límite de bajas o de tiempo.
  - Los bots navegan con A* sobre una malla de varios niveles: suben escaleras y saltan
    desde plataformas.
  - Te oyen disparar, reaccionan cuando les das y controlan el retroceso.
  - Lanzan granadas, huyen del fuego y no ven a través del humo.
- **Supervivencia zombi**: el modo original, con oleadas infinitas de caminantes,
  corredores y brutos.
  - Las armas se desbloquean por puntuación.
  - Los zombis siguen un campo de flujo hacia ti y esquivan el fuego.

## Mapas

| Mapa | Ambiente |
| --- | --- |
| de_dead · Mercado | Pueblo mediterráneo al mediodía: zoco, plaza, terraza y túnel |
| Puerto | Muelle de contenedores al atardecer, con almacén y grúas |
| Fábrica | Nave industrial cerrada con entreplantas, escaleras y maquinaria |
| Aldea nevada | Cabañas de madera entre pinos, con niebla y nieve cayendo |

## Armas

| Categoría | Armas |
| --- | --- |
| Cuerpo a cuerpo | Cuchillo |
| Pistolas | P-9 Compacta, D-50 Magnum |
| Subfusiles | MP-45, Avispa PDW |
| Escopetas | Nova-12, Toro Auto-12 |
| Fusiles | AK-7, M4-A Carabina, Galgo Bullpup |
| Francotirador | Gorrión SSG, Halcón AWM (con mira telescópica) |
| Pesadas | Martillo M-249 |
| Arrojadizas | Granada de humo, Cóctel molotov, Granada de fragmentación |

Cómo funcionan las granadas:

- **Humo**: una nube densa de unos 18 s que bloquea la visión de los bots y apaga los
  molotov.
- **Molotov**: se rompe al tocar el suelo y deja fuego durante 7 s. Hace daño continuo
  y los bots y zombis lo evitan.
- **Fragmentación**: explota a los 1,7 s y hace daño en área si hay línea de visión.

## Controles

| Tecla | Acción |
| --- | --- |
| WASD | Moverse |
| Ratón | Mirar |
| Clic izquierdo | Disparar; con granada, lanzamiento largo (se lanza al soltar) |
| Clic derecho | Apuntar o mira telescópica; con granada, lanzamiento corto |
| **Q** o botón central (mantener) | **Rueda de armas**: el tiempo se ralentiza, apuntas con el ratón a una categoría, la rueda cambia de arma dentro de ella y al soltar se equipa |
| 1 / 2 / 3 / 4 | Arma principal / pistola / cuchillo / recorrer granadas |
| G / F | Equipar humo / molotov |
| X | Arma anterior |
| Rueda del ratón | Arma siguiente o anterior |
| R | Recargar |
| Espacio | Saltar |
| Shift | Correr |
| Ctrl o C | Agacharse |
| Alt | Caminar en silencio |
| Tab | Clasificación |
| Esc | Pausa |

## Estructura del código

| Fichero | Contenido |
| --- | --- |
| `main.rs` | Montaje de la app, estados y orden de sistemas |
| `flow.rs` | Pantalla de carga, inicio y limpieza de partida, bajas, reapariciones, fin de partida |
| `menu.rs`, `settings.rs` | Menús y opciones persistentes |
| `maps.rs`, `world.rs` | Definición de los cuatro mapas y construcción de mallas, luces y cielo |
| `textures.rs` | Generador de texturas PBR procedurales |
| `collision.rs`, `nav.rs` | Colisiones AABB con rejilla, malla de navegación, A* y campos de flujo |
| `player.rs`, `viewmodel.rs` | Jugador, cámara, disparo y modelos de armas en primera persona |
| `weapons.rs`, `wheel.rs` | Estadísticas de armas, inventario y rueda de selección |
| `bots.rs`, `zombies.rs`, `humanoid.rs` | IA de bots y zombis, y personajes articulados y animados |
| `grenades.rs`, `effects.rs` | Granadas, humo, fuego, partículas, trazadoras y decals |
| `hud.rs`, `audio.rs`, `pickups.rs` | HUD, sonido sintetizado y objetos recogibles |

### Pruebas automáticas

`--auto` juega una partida guionizada y guarda capturas (útil con `xvfb-run` en un
servidor sin pantalla). Opciones: `--zombies`, `--map=mercado|puerto|fabrica|aldea`,
`--tex=0..3` y `--shots=<dir>`. `--menu-shot` captura los menús.
