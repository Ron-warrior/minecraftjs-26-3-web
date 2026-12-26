# Vanilla gaps: his 26.3 parity notes against this build

Written 2026-12-14. Every row is one behaviour that the friend's parity notes
record with measured numbers (`docs/*.md` in his repository) beside what this
engine actually does today.

The "our state" column is not a guess. For each row an owner file and its callers
were read first; the rows marked **matches** are now pinned by a test that
asserts his number, so a future change that breaks parity fails
(`tests/test-parity-*.mjs`, 30 files, 1,184 checks, re-run 2026-12-20).

Updated 2026-12-21: parity lock count, chiseled bookshelf, hanging signs,
armadillo and 26.3 item names below reflect the current tree at main `7d965f37`
with item 14 complete (map packets, per-mob spawn groups and `SpawnPlacements`,
real structure cube tags/properties and palette random, minecart AABB and
furnace slowdown, persistent fishing RandomSequence, all leash holders and
component state, exact hex display text, random-disc area-cloud particles,
uncapped waterlogging with an opt-in overload safety net, real 26.3 sign-edit
packets and Rust support for all 373 placed entries). Item 15 adds LAN relay
world sharing with lock, whitelist and Ask to Join, settings search, the Fuzzy
Leaves toggle, boats breaking lily pads, server-completed eating/drinking and
biome-tinted water cauldrons (`test-lan-relay263` 92,
`test-item15-gameplay263` 36). The fresh combined item 14 + item 15 full gate
suite (2026-12-26T03:07:28Z) passed exit 0 with 211 sections and 690,343
reported checks. Remaining limits with
plain reasons are listed below and in `docs/parity-audit-26.3.md`.
Item 10 (structure template fidelity) makes the structure templates, jigsaw
assembly, processor lists, template chest loot/entities and biome gates real;
the remaining approximations are listed in section 4b.

Status key:

- **fixed** — a real gap; the code now uses his measured number.
- **matches** — already at his number; a test now locks it.
- **close but wrong** — the engine does something in the same family, with a
  different number or rule. The difference is stated.
- **cannot** — the behaviour needs content or a system this engine does not have.
  The plain reason is in the row.

Player visibility: **high** = a survival player notices it in the first hour,
**medium** = noticeable when it happens, **low** = only in a corner case.

## 1. The twelve gaps fixed this turn

| # | Behaviour (his doc) | His number | Our state before | Player visibility | Owner now |
|---|---|---|---|---|---|
| 1 | A block's support face comes from real face geometry, not a broad "opaque" flag: a torch, ladder, lever, rail, wire, plate, carpet, snow layer or cake may sit on a top slab (`placement-support-1.20.6.md`) | `Block.canSupportCenter` / `isFaceSturdy`; top slab box `[0,0.5,0,1,1,1]` supports, bottom slab and stairs do not | `block.opaque` was false for both slab halves, so every floor and wall attachment was refused on a top slab | high — you build a lamp post on a top slab and the game says no | `app/js/game/interaction.js` `faceSturdy()` |
| 2 | Creative swords must not break blocks; the authoritative server enforces it (`sword-mining-fixes-2026-10-25.md`) | survival swords mine (cobweb fast, stone slow), Creative swords do not | the client refused, but `onDig` broke the block for any Creative status-0/2 request whatever was held, so a LAN guest or a stray packet could break with a sword | high — Creative play | `app/js/local/server.js` `onDig` + `isSwordStack` |
| 3 | Bed selection/collision box is 9/16 high; turtle egg is 7/16 high, not opaque, light opacity 0 (`bed-selection-fixes`, `egg-lighting-labels`) | `1 × 0.5625 × 1` bed, `0.4375` egg, opacity 0 | the single `bed` id matched, but the 16 coloured beds had **no** shape (a full cube you could not aim at) and the turtle egg had **no** box at all (you fell through it) | high — beds are everywhere in 26.3 | `app/js/world/blocks.js` |
| 4 | Bubble column motion (`input-and-shader-compatibility.md`) | down `0.03` to `-0.3`; up `0.06` to `0.7`; with air above, limits `-0.9` / `1.8` with a `0.1` lift | flat `-0.04`/`-0.9` and `+0.7`/`1.8`: a column under a ceiling never stopped at `-0.3`, a magma column jumped to `1.8` at once, and the air above changed nothing | high — elevators | `app/js/game/physics.js` `bubbleMotionY` |
| 5 | Living entities push each other (`pushing-leads-and-shader-settings.md`) | box grown `0.2` in x/z, `0.01` centre threshold, axis normalised by the float sqrt of the larger difference, `1/d` capped at `1.0`, scale `0.05` | the local player walked straight **through** cows and a second LAN player; only boats collided | high — walking into a mob | `app/js/game/entities.js` |
| 6 | The same impulse on the authoritative server (`pushing-leads-and-shader-settings.md`) | same constants | mobs stacked on one spot and never stepped off each other | high — every herd | `app/js/local/mobs.js` `separateMobs` |
| 7 | A mining hit plays the **break** sound, in the Neutral category before 1.15.2 (`sound-native-followup.md`) | `SoundType.getBreakSound()`, `(volume + 1) / 8`, pitch `volume * 0.5`, Neutral | `playBlockHit` played `st[0]`, the **step** sound, with no category: mining stone sounded like a footstep | high — every block you mine | `app/js/audio/sound.js` `MINING_HIT_CATEGORY` |
| 8 | Creative travels on portal contact; Survival waits 80 ticks (`portal-recipe-nbt-particle-fixes.md`) | 80 ticks Survival, immediate Creative | the server counted 80 ticks for every game mode | medium — Creative building through portals | `app/js/local/server.js` portal dwell |
| 9 | One explosion, one sound: volume 4, block category, pitch `(1 + (r - r) * .2) * .7` (`explosion-fire-fixes.md`) | as stated | the client played it correctly **and** the server sent a second `named_sound_effect` at volume 1 pitch 1, so every explosion was heard twice at the wrong level | high — every creeper | `app/js/local/server.js`, `app/js/local/mobs.js` |
| 10 | Entity pick radius (`entity-pick-radius-parity.md`) | default **0**, item frame 0, hurting projectile 1 | default `0.1` (the 1.8.9 widened float); a mob's edge was clickable 0.1 blocks early | medium — aiming at an entity's edge | `app/js/game/entity-pick-radius.js` |
| 11 | Item collection flight targets half eye height (`item-pickup-flight.md`) | 1.19.4+ interpolates toward feet + eyeHeight/2, squared progress, three-tick life | feet + 0.5 (the 1.14.4–1.18.2 rule) | medium — where the pickup flies | `app/js/game/item-pickup.js` |
| 12 | "Reduce Distant Mob Animations" is on by default (`distant-rendering-controls.md`) | default on, 2/4-tick distant pose throttle | the default was off in both settings lists | medium — distant mobs animate every frame | `app/js/game/settings.js` |

## 1a. The three "close but wrong" rows, closed (2026-12-14)

### 1a.1 World border legacy bounds: the legacy path already is 1.8.9's

The row said our legacy path clamps both sides. It does not. With
`legacyBounds: true` (the only mode `game.js` builds) `WorldBorder.bounds()`
raises the west/south edge only when it is below `-29999984` and lowers the
east/north edge only when it is above `+29999984`. That is the 1.8.9 source,
edge for edge:

    minX = centerX - diameter / 2;  if (minX < -worldSize) minX = -worldSize;
    maxX = centerX + diameter / 2;  if (maxX >  worldSize) maxX =  worldSize;

The two-sided clamp (`clamp(v, -max, max)`) is the modern path, and this build
never constructs it. `tests/test-worldborder-189-bounds.mjs` runs the 1.8.9
formula beside our border on nine cases and prints both. The numbers, and what
they mean for a player, are in section 5.

### 1a.2 Swim pose near the surface: the pose is real now

`app/js/game/swim-pose.js` decides the state from the eye and the water surface
(the `BlockLiquid.getLiquidHeightPercent` rule), the local player sets it every
tick (`LocalPlayer.updateSwimming`), the entity mirror carries it to the model,
and `animateBiped` draws the 1.13 pose: the whole model lies flat along the look
direction, the arms sweep back along the body, the legs kick with the limb swing.
The water branch of `physics.js` is untouched, so the movement numbers stay the
1.8 numbers. `tests/test-swim-pose.mjs` (27 checks) holds the surface numbers,
the eye cases and an identical one-tick water move with and without the pose.

### 1a.3 Held item: the tooltip reads components

`Items.stackComponents(item)` reads `custom_name`, `item_name`, `lore`,
`damage` and `max_damage` from a 26.3 stack (any stack with a `getComponent`
method). `displayName`, the tooltip lore rows and the advanced durability row
all go through it. A 1.8 stack has no components, so it keeps `item.damage` and
`item.nbt` exactly as before. The 26.3 name comes from the real 26.3 language table
(`app/assets/minecraft/lang/en_us.json.gz`); the 475 legacy item rows and 316
variations carry real 26.3 names since audit item 7.
`tests/test-item-components-ui.mjs` (27 checks) locks both paths.

## 2. Behaviours the notes specify that already match (now locked by a test)

| Behaviour (his doc) | His number | Our state | Visibility |
|---|---|---|---|
| Item pickup: squared progress, three-tick lifetime, own render copy surviving a same-batch destroy (`item-pickup-flight.md`) | `(age/3)²`, 3 ticks | matches (`item-pickup.js`, `tickPickupVisuals`) | medium |
| Dropped item collision (`dropped-item-collision.md`) | swept AABB against real block shapes, not the feet cell's opacity | matches (`dropped-item.js`) | medium |
| Climbing (`climbing-parity.md`) | horizontal cap `0.15`, descent `-0.15`, hold `0`, wall ascent `0.2`, spectators excluded | matches (`physics.js` `_moveWithHeading`) | high |
| Spectator flight (`spectator-flight-fixes.md`) | noclip and `onGround` cleared before movement, vertical damping `0.6`, sneak factor `0.3` while flying | matches | medium |
| Sleeping pose and camera (`sleeping-camera-fixes`) | bed centre, `y + 0.6875`, `0.2 × 0.2` pose, yaw = facing + 180 | matches (`bed-sleep.js`) | medium |
| Failed placement says nothing (`dripleaf-placement-parity.md`) | no success, no sound, no swing, no stack use, no predicted block | matches (`interaction.js` `_onItemUse`) | high |
| Successful placement plays the sound at the destination (`placement-riding-fixes.md`) | one call, at the placed cell | matches | medium |
| Growing-plant survival before placement (`placement-tooltip-sprint-parity.md`) | reeds need sand/dirt + water, sapling grass/dirt, cactus sand and no solid neighbour | matches (`server.js` use-item gate) | medium |
| Fluid-preserving break (`fluid-breaking-parity.md`) | 1.13+ replaces the cell with the fluid already there | **close but wrong by target**: this engine uses the 1.8 rule (air, then the flow fills in); the one water exception (kelp) already matches | low |
| Leash and fence knot (`entity-lighting-and-fence-knots`, `leash-spawn`) | two crossed strips, 24 segments, `0.7`/`1.0` alternation, knot at block centre, eye height `-0.0625` | matches (`render/leash.js`, `game/leash-knot.js`) | medium |
| Squid tentacles (`squid-animation-parity.md`) | per-entity phase, clamp at one cycle `2π`, `(p/π)²` swim curve | matches (`game/squid-animation.js`) | low |
| Bat pose (`bat-shield-parity.md`) | hanging: body `π`, head `π`, wings `-0.15707964` / `-2π/5`, tip `-1.7278761`, scale `0.35` | matches for the 1.8.9 row; the 1.20.6 full-scale model and shield pose are excluded by the doc itself | low |
| Inventory player lighting (`chest-inventory-lighting-parity.md`) | standard lights under the GUI flip and `RY(135)`: `(-0.514495755, -0.808452083, 0.285830975)`, mirrored in x and z | matches (`gfx/inventory-lighting.js`, used by all three backends) | medium |
| Hearts and hunger (`hud-health-fix.md`) | absorption from metadata index 17, `max(10-(rows-2),3)` row spacing | matches (`gui/hud.js`) | high |
| Breaking overlay follows the model (`breaking-model-fixes`) | cracks drawn from the baked model quads with model UVs | matches (`render/breaking.js`) | high |
| Chest geometry (`chest-inventory-lighting-parity.md`) | base `0.625`, lid top `0.875`, latch on the front plane, no yaw in the no-world fallback, one model for a double chest | matches for the 1.8.9 row | medium |
| Sign text (`shared-sign-ui-audit`, `sign-banner-parity`) | first wrapped 90-pixel line, four rows `(i-2)*10`, integer-division centring, no depth offset | matches (`render/sign-text-layout.js`); the 15-character field limit is the later rule, the 90-pixel rule is this engine's | medium |
| Doors (`server-switch-door-gui-parity.md`) | power bit, hinge, support pop, both halves restored, 128 group cap | matches (`door-prediction.js`) | high |
| Respawn (`respawn-parity.md`) | new body even in the same dimension, metadata kept, attributes not, motion and camera reset | matches for the 1.8.9 row (`player-native.js` policy `copyMetadata:true, keepAttributes:false`, health index 6) | high |
| F3 chords (`controls-gui-fixes`) | F3+F4 survives pointer unlock until F3 release, Escape cancels | matches (`function-keys.js`, `input.js`) | low |
| Zoom (`scroll-zoom`, `zoom-frametime`) | wheel consumed before hotbar/spectator scroll, magnification `1/32..0.75`, 150 ms smoothstep both ways | matches (`zoom.js`) | medium |
| Sound attenuation (`seeded-sound-attenuation-parity.md`) | radius `max(volume,1) * 16`, no seed field before 1.19.4 | matches (`audio/sound.js`) | medium |
| Terrain particle tint (`quick-visual-fixes`) | colour provider tint index 0, grass block untinted, fixed leaf colours | matches (`render/particles.js` `_blockTint`) | medium |
| Crystal beam, guardian charge, dragon death (`entity-effects-2026-10-24.md`) | 8-sided taper 0.15/0.75, `-age * 0.01` scroll, charge 80 (60 elder), 60 seeded rays over 200 ticks | matches (`render/entity-effects.js`) | medium |
| Entity light order (`entity-lighting-and-fence-knots`) | `p[8]` sky, `p[9]` block, sampled at eye height, GUI modes do not leak | matches (`render/entity-renderer.js`, `gfx/device.js`) | low |
| Distant atlas mip patch (`distant-rendering-controls.md`) | patch equals a rebuild at levels 0–4, no whole-atlas CPU rebuild | matches (`gfx/dirty-mips.js`) | low |
| Fire overlay (`gui-sleep-fire`, `explosion-fire-fixes`) | local fire/lava contact with no server flag, Creative included, spectators excluded | matches (`gui/hud.js` `_isBurning`) | medium |
| Iron golem cracks (`iron-golem-cracks.md`) | `<25%` high, `<50%` medium, `<75%` low | **cannot by target**: the feature arrived in 1.15 and the doc excludes 1.8.9; this engine shows the hurt flash only | low |

## 3. Close but wrong, left as they are

Nothing is left in this section. All three rows closed on 2026-12-14: two are
fixed (section 1a), and one was wrong about our code and became a number table
in section 5. Two rows elsewhere still carry the words "close but wrong by
target" (the fluid-preserving break and the iron golem cracks), but both live in
section 2, each with its own reason and its own locked number.

## 4. Behaviours this engine cannot do or has not built, and why

| Behaviour (his doc) | Why not | Closest real alternative |
|---|---|---|
| Fabulous graphics: separate colour/depth layers per category, premultiplied composition (`fabulous-rendering.md`) | the renderer has one colour target and one depth target per frame; there is no layer split, no per-layer depth copy and no composition program | Fast and Fancy exist and are correct; a third mode needs the layer system first |
| Chiseled bookshelf: six slots, hit-point to slot mapping, `bookshelf_books` tag (`bookshelf-parity.md`) | item 12 wires the chiseled bookshelf (`chiseled_bookshelf` id 512): six-slot block entity, click insert/remove with the real `bookshelf_books` tag, sounds and drops, comparator output, NBT save/load and renderer (`bookshelfSigns263.js`, `server.js`, `tile-renderer.js`). Item 13 renders per-item spine textures and models for `book`, `enchanted_book`, `written_book`, `writable_book` and `knowledge_book` (`chiseled-bookshelf263.js`, `gen-textures.js`); vanilla 26.3 ships only generic occupied/empty slot sprites, so the five sprites are generated at the atlas from real 26.3 item palettes. No browser visual check was run for the new meshes | 258-check gate `tests/test-bookshelf-signs263.mjs` plus 297-check `tests/test-chiseled-bookshelf263.mjs`; owner files `app/js/render/chiseled-bookshelf263.js`, `app/js/render/gen-textures.js`, `app/js/world/bookshelfSigns263.js`, `app/js/local/server.js`, `app/js/render/tile-renderer.js` |
| Decorated pot: sherd sides, placement, wobble, brushing (`archaeology-pot-parity.md`) | Fixed in audit item 7: `decorated_pot` is live; the 3x3 cross recipe stores the four faces (back/left/right/front) with all 23 real sherds, placement stores/syncs/saves the block entity `sherds` tag, the break drop keeps `pot_decorations`, and the client renders the real body plus pattern textures. Item 12 wires wobble animation, item insert/remove clicks/sounds, comparator output by item, brushing and the 6 archaeology loot tables | 103-check gate `tests/test-pot-behaviours263.mjs`; the `7`/`10`-tick wobble, `200`-tick brush and every-tenth-tick particle constants stay tested |
| Hanging signs: 60-pixel wrap, chains (`sign-banner-parity-1.20.6.md`) | item 12 wires the hanging-sign block entity and renderer (`oak_hanging_sign`, `crimson_hanging_sign`, etc.): wall/ceiling attach, support drop, editor, wax/glow/color, front/back text, NBT save/load and text rendering. Item 13 uses the real 26.3 hanging-sign blockstate models for all 13 wood types (ceiling unattached `rot_0..3`, ceiling attached `attached_rot_0..3`, wall `wall_hanging_sign`; boards, wall brackets and chain links with real atlas textures and exact text transform, 60 px width, 9 px line height), and the editor edits four lines on both front and back faces (`hanging-sign263.js`, `sign.js`, `server.js`; item 14 carries the side slot in the real 26.3 `sign_update` 0x3E packet and keeps the legacy 1.8 format for old clients). The native chunk mesher emits the hanging-sign model and the tile renderer draws text plus a fallback model only, guarded against double-draw (all 936 states have MODEL shape); no browser visual check was run for the new meshes | 258-check gate `tests/test-bookshelf-signs263.mjs` plus 330-check `tests/test-hanging-signs263.mjs` and 96-check `tests/test-sign-edit263.mjs`; owner files `app/js/render/hanging-sign263.js`, `app/js/gui/screens/sign.js`, `app/js/local/server.js`, `app/js/render/tile-renderer.js` |
| Armadillo, wolf variants, snake plant, bat full-scale model (`armored-paws-parity.md`) | armadillo, camel, sniffer and the other 26.3-era mobs are live now (87/87 mobs), and item 9 added per-mob AI including armadillo rolling/scute, sniffer digging and warden sensing; wolf variants keep the legacy index tables and the bat full-scale model stays 1.8 form; no snake plant content | the existing wolf/cat/ocelot models and dye colours; this is the remaining open gap tracked in section 4 |
| Chat signing, reporting, trust indicators (`chat-*` docs) | there is no Mojang session server and no signed-chat endpoint; singleplayer has no chat signature at all | plain chat and the LAN chat channel |
| Protocol 766/762 packet audits (`packet-parity-1.20.6`, `protocol-758`) | this client speaks its own LAN transport plus a protocol-777 codec; those audits are for a different wire version | the 777 codec and the LAN transport keep working |
| Proxy, Eagler and Wisp transports (`eagler-protocol`, `wisp-v1-fixes`) | no outbound proxy in this build | LAN in two tabs on one machine |
| Distributions, manifests, checksums, release HTML (`native-inputs`, `release-*`) | this repository ships one shareable HTML built by `tools/build-share.mjs`; there is no multi-version distribution tree | `npm run build:share` and the site deploy |
| FPS/host/scheduler measurements (`fps-ceiling/*`, `perf-map`, `g10ee-sim`) | those files measure his machine and his client loop; they contain no behaviour to port | this build's own `tests/bench-*` scripts |
| Jigsaw editor (`jigsaw-parity-audit.md`) | no jigsaw screen, no jigsaw block, no generation controls | structure files generated by the 26.3 structure code |
| Score/Tab modern formats (`score-format-parity`, `tab-hearts`) | the scoreboard here is the 1.8 one | the existing sidebar and list |

## 4a. Structure starts are in the save now (2026-12-14)

A saved chunk used to carry an empty `structures: { References: {}, starts: {} }`,
so the file did not match a vanilla save and nothing recorded that a village,
temple or monument had been placed. Both generators now keep a structure start
per chunk and the region writer saves it in the vanilla shape:

    structures: {
      References: {},
      starts: {
        "minecraft:mineshaft": {
          id: "minecraft:mineshaft", ChunkX: 2, ChunkZ: 20,
          BB: [-29, 13, 237, 127, 31, 388], Children: [], pieces: [], reference: { x, y, z }
        }
      }
    }

- The map is keyed by the structure type name. It holds the id, the start chunk
  x/z and the bounding box the structure occupies.
- A start lives in the chunk it starts in, like vanilla; neighbouring chunks do
  not copy it.
- The 26.3 generator records every set it places: mineshafts, buried treasure,
  desert and jungle pyramids, igloos, swamp huts, monuments, ocean ruins,
  shipwrecks, ruined portals, pillager outposts and all five village kinds.
- The 1.8 generator records mineshafts, villages, strongholds, temples (desert,
  jungle, swamp hut), monuments and desert wells. The flat 1.8 world records
  the same structures it places, and the Nether records its fortresses.
- Dev helper: the server's `structuresAt(cx, cz)` lists the starts of a chunk,
  before and after a save and a reload.

Measured (seed 42): 1.8 chunk 2,20 saves `minecraft:mineshaft` with
`BB: [-29, 13, 237, 127, 31, 388]` and reads the same six numbers back after
`save()` and after a new server restores the region. 26.3 chunk 1,130 saves
`minecraft:shipwreck` with `BB: [28, 56, 2092, 35, 63, 2099]` and reads the same
box back. The new test is `tests/test-structure-starts.mjs` (34 checks).

## 4b. Structure templates and jigsaw are real 26.3 now (2026-12-20)

Item 10 replaced the approximated structure pass with the real 26.3 data and
rules:

- **Template engine.** The 1,511 real `.nbt` templates (1,170,664 blocks
  including 607,252 air blocks and 4,272 jigsaw blocks) load through
  `app/js/local/vanilla26/template263.js`, with vanilla mirror (`LEFT_RIGHT`
  flips Z, `FRONT_BACK` flips X, mirror before rotation), rotation over all
  35,723 states × 12 transforms, all palettes, template air placed by default,
  `structure_void` dropped, `structure_block` skipped, all 40 real processor
  lists with vanilla positional RNG and block entity modifiers, and
  `LootTableSeed` set from the placement random.
- **Jigsaw.** `jigsaw263.js` is a full `JigsawPlacement` port: pool shuffles,
  weighted template expansion, pool aliases, placement priorities,
  VoxelShape 0.25 deflate, expansion hack, groundLevelDelta, junctions,
  list/feature/empty pools, terrain-matching height, `start_jigsaw_name`
  anchor and vanilla RNG order. Non-jigsaw families (shipwreck, ocean ruin,
  ruined portal, igloo, nether fossil, end city, woodland mansion) use their
  real vanilla layouts; 26.3 `ocean_monument` is procedural
  `OceanMonumentPieces`, so it has no NBT templates.
- **Worldgen data.** Starts come from the 52 real 26.3 structure JSONs and 21
  real structure sets. Every type is gated by its own `biomes` tag and
  dimension: `bastion_remnant`, `nether_fossil` and `ruined_portal_nether`
  are Nether-only (dim 1), `end_city` is End-only (dim 2).
- **Template records and loot.** Chests, barrels, pots, dispensers and other
  containers with NBT become `structureChests`/`structureBlockEntities`
  records on the chunk; spawner blocks become `structureSpawners`; template
  entities become `structureEntities`. Loot rolls from 137 real 26.3 loot
  tables (`app/data/mc263-structure-loot.json`), not a hand-coded pool; the
  old `genChestLoot` pool is replaced by a real `chests/simple_dungeon` roll.
  Decorated pots with `LootTable` roll their real `pots/trial_chambers/*`
  table (1 slot) into the single-slot `chestLoot` map, `clearBlockEntityAt`
  removes `structureBlockEntities` entries when a block is cleared, and the
  stronghold set keeps its `preferred_biomes`.
  Spawn overrides follow the real JSON: `pillager_outpost` (monster, full box,
  pillager), `fortress` (monster, piece box, blaze/zombified_piglin/
  wither_skeleton/skeleton/magma_cube), `monument` (guardian; empty axolotls
  and underground_water_creature), `swamp_hut` (cat/witch), `ancient_city`
  and `trial_chambers` (all categories empty).
- **Rust template painter.** `rustcore/src/templates.rs` paints precompiled
templates from `app/assets/minecraft/structure-templates-paint.bin`
  (1,507,116 bytes; wasm 1,619,927 bytes) and returns a fallback flag when a
  piece is painted in JS. Its parity test compares Rust and JS block sets on
  all 1,511 templates at rotation 0 and 250+ templates × 4 rotations × 3
  mirrors (4,553 checks, 0 differences).
- **Terrain adaptation (item 11).** Terrain adaptation is now a real
  Beardifier density pass in the terrain path: `final_density`'s
  `minecraft:beardifier` node runs in both JS and Rust with vanilla
  `beard_thin`/`beard_box` (`getBeardContribution`, 24³ kernel, affected box
  inflated by 24), `bury` and `encapsulate` (`getBuryContribution`) and
  jigsaw junction terms (0.4); pieces come from the assembled starts
  (including concentric-ring strongholds via `structures2_ring_positions`,
  as non-pool rigid pieces with `groundLevelDelta` 0 and `bury`) and start
  heights use base terrain without beardifier. The Nether/End stages set
  and clear the shared d263 Beardifier per chunk (End always clears; Nether
  feeds assembled `nether_fossil` pieces and uses base raw terrain without
  beardifier for structure heights). The old post-paint terrain-fit pass is
  removed. Gates: `tests/test-beardifier263.mjs`,
  `tests/test-beardifier-structures263.mjs`,
  `tests/test-rust-beardifier263.mjs`, `tests/test-webcraft-gaps263.mjs`.
  Item 11 also closes the ore/sculk/aquifer approximations from the webcraft
  reference: real `ScatteredOreFeature` offsets/`RuleTest`/`isAir()` adjacency
  (JS prefix bug fixed; `cave_air`/`void_air` adjacency in JS and Rust), a
  real `SculkSpreader`/`SculkBlock`/`SculkVeinBlock` port in JS and Rust, and
  the aquifer global fluid picker `y < Math.min(-54, sea_level)`.
- **Item 12 and item 13 closure.** Item 12 saved the server structure
  block-entity maps (`structureBlockEntities`, `structureEntitiesAll`,
  `structureEntitiesSpawned`, `blockEntityExtra`) with the world. Item 13
  replaces the bounded waterlogging neighbour pass with the real scheduled
  fluid tick queue: waterlogged cells are water sources at the 5-tick water
  delay, spread one hop per scheduled tick, keep `wl` flags across
  `rebaseQueue` and dimension state packing, fall back to JS for
  waterlog-relevant Rust fluid batches, and template placement follows
  `StructureTemplate.APPLY_WATERLOGGING` (`template263.js`,
  `templates-pass263.js`, `server.js`; the 150-entry / 8 ms cap is removed,
  with the deferred path only as the opt-in overload safety net). Item 13
  also ports the real 26.3 `OceanMonumentPieces` generator
  (`app/js/local/vanilla26/ocean-monument263.js`): full room-definition graph
  and RNG order, all 12 piece IDs, all fitters, N/E/S/W orientation order,
  every `postProcess` block/write order, sea-level handling, the gold core,
  wet-sponge clusters and the three elder guardian spawns.   `structures263.js` returns the real start, applies the real 29-block
  `required_ocean_monument_surrounding` quart cube around `chunkMin+9` at sea
  level and checks `has_structure/ocean_monument` at the real
  `onTopOfChunkCenter` stub height (`getFirstOccupiedHeight = getBaseHeight -
  1`, chunk middle) before creating a start; `generator263.js` merges the
  guardian structure entities, and the Rust structures facade delegates
  monument starts, painting and entity records to the shared JS exact
  generator; the deterministic shell stays only as the exception fallback.
  Item 14: 373 placed entries now run in the Rust kernel, including all 16
  template/fossil entries (`rustcore/src/features_tpl.rs`, 28 real `.nbt`
  templates and 20 orientation rows; `mc263-features.bin` has 373/373
  supported), with the exact JS path as fallback. Item 13 carries
  piglin barter NBT through Rust `EV_SPAWN_DROP` fields 8-11 so enchanted
  books use `StoredEnchantments` and iron boots use `ench` at the rolled soul
  speed level, matching the JS roll, and closes gap-1 loot/spawn details:
  full 26.3 `EnchantmentHelper` behaviour for
  `enchant_with_levels`/`enchant_randomly` (costs, primary/supported item
  tags, weights, compatibility, book transmutation, multiple compatible
  enchants and real levels), fractional `set_damage`, exact `LootTable.fill`
  slot shuffle/split, `LootPool` condition filtering, `alternatives`
  selection and single-entry no-RNG draws, `exploration_map` real server map
  allocation (`MapItemSavedData.createFresh` grid snap, `map_id` NBT and
  legacy damage field), the real `ChunkGenerator.findNearestMapStructure`
  locator with target `MapItemSavedData` decoration and map-packet/client
  save/draw, spawn-override pack chance/RNG order (old 1/3 gate and presence
  RNG consumption removed), and the real
  `NaturalSpawner.spawnCategoryForPosition` group placement loop on surface,
  water and Nether paths. Item 13 also carries Rust piglin barter NBT through
  `EV_SPAWN_DROP` and adds real other-entity physics/interpolation. Leashes,
  fishing, boats,
  minecarts, conduit particles and displays now use real 26.3
  physics/interpolation; display base NBT/flags are carried and display
  silence is exact because 26.3 has zero display sound events. Gates:
  `tests/test-ocean-monument263.mjs` 78,
  `tests/test-template-features263.mjs` 106,
  `tests/test-fluid-tick-queue263.mjs` 55,
  `tests/test-piglin-rust-nbt263.mjs` 102,
  `tests/test-remaining-gaps263.mjs` 68, updated
  `tests/test-item12-part9-263.mjs` 50; updated related gates:
  `tests/test-spawn-overrides263.mjs` 337, `tests/test-minecarts263.mjs` 294,
  `tests/test-leash263.mjs` 129,
  `tests/test-fishing263.mjs` 612, `tests/test-conduit263.mjs` 99,
  `tests/test-displays263.mjs` 136, `tests/test-hanging-signs263.mjs` 330,
  `tests/test-area-cloud263.mjs` 145; item 14 adds
  `tests/test-map-packets263.mjs` 44, `tests/test-sign-edit263.mjs` 96,
  `tests/test-minecart-physics263.mjs` 37,
  `tests/test-fishing-randomsequence263.mjs` 35 and
  `tests/test-item14-rust263.mjs` 90.
- **Limits with plain reasons that remain.** Tag numeric ids are not stored:
  the 26.3 client jar has no numeric tag-id report (`registries.json`) and
  `TagNetworkSerialization.NetworkPayload` maps tag names to registry entry
  ids, not tag ids; resource-name tags with resolved member lists are the
  closest real alternative. Concentric-ring strongholds use the separate
  eye-of-ender locator (no exploration-map destination tag targets
  strongholds). Rust does not duplicate the ocean monument room graph: its
  facade delegates one `placeStructureStep` call per decorated chunk to the
  shared exact JS generator (seed-42 5x5 native window paints identical
  13,774 blocks in 12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%; 9 calls
  cover a 3x3 decorated region). The fishing sequence persists in browser-JSON
  save (`fishingRandomSequence263`) rather than vanilla `random_sequences.dat`;
  chunk-entity NBT has no leash tag writer. Jar-dependent data tools need the
  client jar; no browser visual check was run for the new hanging-sign,
  bookshelf, display hex-text, area-cloud or vehicle rendering. Item 14 closes
  the item 13 limits: the legacy 1.8 binary map-packet decoder and minimal
  proto-modern decoder now decode and encode the exact 26.3 map-data layout
  with target decorations; natural spawning uses per-mob cluster/group sizes
  and weights with real `SpawnPlacements`/collision checks; structure cube
  checks use real block tag/property checks and vanilla positional palette
  random; minecart collision uses full `Entity.move` AABB resolution and
  `MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
  persistent world `gameplay/fishing` RandomSequence; leash holders persist
  for every 26.3 holder type including HappyGhast and controlled/aggravated
  state uses real component state; arbitrary hex display text colours render
  exactly; area-cloud packets send vanilla random-disc particle positions,
  one point per packet; the 150-entry / 8 ms cap is removed; sign edits use
  the real `sign_update` 0x3E packet with the side slot and a legacy 1.8
  fallback; 373 placed entries now run in the Rust kernel (`features_tpl.rs`).
  Item 15 adds LAN relay sharing with host lock, whitelist and Ask to Join
  (`lan-access.js`, `lan-relay.js`, `tools/lan-relay-server.mjs`), search on
  the Video, Controls and Extras screens (`setting-search.js`), the Fuzzy
  Leaves toggle using JS and Rust fast-leaf culling (`mesher26_set_fancy`),
  boats breaking lily pads they touch, eating/drinking finishing on server
  completion, and biome-tinted water cauldrons. Gates:
  `tests/test-lan-relay263.mjs` 92 and `tests/test-item15-gameplay263.mjs` 36.

## 5. What the numbers mean for a player

### The world border: the legacy path reads 1.8.9's numbers
The numbers of `tests/test-worldborder-189-bounds.mjs`, `[west, south, east,
north]`, all with the world cap of 29,999,984:

| centre, size | 1.8.9 source | our legacy path | our modern path |
|---|---|---|---|
| 0, 0, 59,999,968 | -29999984, -29999984, 29999984, 29999984 | same | same |
| 0, 0, 60,000,000 | -29999984, -29999984, 29999984, 29999984 | same | same |
| 10, -10, 100 | -40, -60, 60, 40 | same | same |
| -29,999,900, 0, 1,000 | -29999984, -500, -29999400, 500 | same | same |
| 40,000,000, 0, 100 | 39999950, -50, 29999984, 50 | same | 29999984, -50, 29999984, 50 |

A player never meets a difference: the generated world is the first row, and
there both rules give the same box. The fifth row is the only place the rules
part, and it needs a border centred beyond the world edge — no terrain exists
there (this generator keeps `|block| < 30,000,000`), and only a hand-typed
`/worldborder center 40000000 0` can put a border there. At that place the
legacy game itself draws an inside-out box; our legacy path copies it exactly.

### The swim pose and the held-item tooltip
The swim pose changes what you see, not how you move: a water tick with the pose
on and off is `motionZ 0.016, motionY -0.02` either way. Your eye starts the
pose at 63.5 in a source whose surface is 63.888889, and stops it at 63.95. The
tooltip reads the stack it is given: a 26.3 diamond sword at `damage 100` shows
`Durability: 1461 / 1561` from its `max_damage` and `damage` components, and an
old 1.8 sword at damage 5 with a custom name still shows `Durability: 1556 /
1561` and its NBT name.

The twelve fixes are the ones a player feels: building on a top slab, Creative
sword clicks, all 16 bed colours, standing and aiming at a turtle egg, bubble
elevators, walking into a mob, a herd that spreads out, the sound of mining,
Creative portal travel, one explosion instead of two at the wrong volume, aiming
at an entity's edge, where a picked-up item flies, and distant mobs that calm
down.

Everything else in his notes either already held (section 2, 28 rows), was
closed on 2026-12-14 (section 1a), or is listed in section 4 (12 rows): 8 are
outside this engine, 3 were closed by item 12 (chiseled bookshelf, decorated
pot behaviours, hanging signs), and 1 remains a current open gap (armadillo
and wolf variants) tracked in `docs/parity-audit-26.3.md`. Nothing is left in
section 3.

## 6. How to check

    bash tests/test-263-all.sh        # the full gate, parity locks included
    node tests/test-parity-*.mjs      # the 30 parity files on their own

Each parity file prints `N checks, 0 failed` and names the number it holds, for
example `typing stops at the native 90-pixel line width` or
`server travels at 80 ticks in Survival and on contact in Creative`.
