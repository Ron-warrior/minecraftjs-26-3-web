# Parity gap list: this build vs vanilla Minecraft Java 26.3

Written 2026-12-12. Updated 2026-12-16 for the 26.3 world-height and native
block-state path. This is the honest map of what exists, what partly exists,
and what does not exist yet. Job sizes: S = hours, M = days, L = one to two
weeks, XL = a month or more of focused work.

Status key: **Exists** = works close to vanilla. **Partly** = works but
differs from vanilla in ways a player can feel. **Missing** = not built.

★ = matters most for a player being able to actually play a survival world.

## The one big fact first

The live singleplayer game now generates **26.3 worlds** through the 26.3
generator (`app/js/local/gen263.js` and Rust `terrain26_*`/`features26_*`/
`structures2_*`). Those chunks cover **y = -64..319 (24 sections, 384 tall)**
and carry a native `sections263` copy of real 26.3 global block-state ids
from the 35,723-state palette (`app/data/mc263-blocks.json`: deepslate and
its variants/ores, copper, amethyst, tuff, calcite, dripstone, moss, azalea,
sculk, sculk vein, plus block properties). That native copy is sent over
`map_chunk` (`nativeData`/`nativeBitMap`), stored on the server chunk and
client `Chunk`, sliced over the full height, and drawn with the native
26.3 mesher/Rust `mesher26_chunk`. Server lighting covers the same 24
sections (`lights_compute24` in Rust).

The engine underneath still keeps the legacy 1.8 cell store (`id << 4`,
0..255 semantics widened to 24 sections for bounds) for gameplay and old
saves. For a chunk with no native copy (an old 1.8 save, or a column edited
locally) the slice, mesher and editable bounds fall back to that legacy path.
Old 1.8 worlds keep the 0..255 1.8 generator. The same is still true of the
protocol-777 multiplayer codec: code exists, wired up only in tests.

What is **still not 26.3** on the live path:
- The native packet sends raw uncompressed u16 states for each present section
  (correct real ids, but bigger `map_chunk` packets than palette-compressed
  26.3), and the native path reuses the legacy light arrays. The live wire
  is the 1.8-style `map_chunk` layout with two extra native fields, not
  protocol 777 chunk packets.
- Gameplay, inventory, mobs, drops and most interactions still read legacy
  1.8 block ids from the legacy cells. Player place/mine works at -64..319,
  but 26.3-only blocks and state properties mostly map to legacy stand-ins
  for those systems rather than full 26.3 behaviour.
- Saves store the 24-section legacy cell form. The native `sections263` copy
  is attached when a chunk is generated; after reload an unedited chunk
  renders through the legacy fallback until it is regenerated.
- `mossy_deepslate_bricks` is absent from the captured 26.3 block registry
  (`app/data/mc263-blocks.json`), so that block has no native state id here.
- The 26.3 generator is not fully vanilla: structure coverage is still
  limited (see the table), the Nether/End remain approximate/fixed, and live
  biome colour/effect selection still uses the legacy biome table.

Almost every gap below is one of two kinds:

1. "The 26.3 height/state path is wired but the game around it is still 1.8"
   — closing it means moving gameplay and protocol to native states. Job: XL.
2. "The 1.8 game itself has holes a survival player feels today" — these
   are fixable now, one by one. Several were fixed alongside this document
   (see the last section).

## World generation

| Area | Status | Size | Note |
|---|---|---|---|
| Live terrain/biomes | Partly ★ | XL | 26.3 worlds use the 26.3 generator over y -64..319 (24 sections) through Rust, with native state ids (deepslate below y=0, copper, amethyst, sculk and the rest of the 26.3 palette) in `sections263`; 1.8 saves keep the 1.8 GenLayer and 0..255. Live biome colour/effects still use the legacy biome table, and structures are incomplete (below). |
| Biomes (26.3 registry) | Partly | M | `app/js/world/biomes263.js` has all 67 biomes with exact ids and passes its test. Nothing in live play uses it. |
| Structures | Partly ★ | L | Live: 1.8 mineshafts, villages, strongholds, scattered temples, ocean monuments. Missing even in 1.8 terms: pillager outposts, mansions, ocean ruins, shipwrecks, buried treasure, igloos, ruined portals. 26.3 adds bastions, end cities, ancient cities, trail ruins, trial chambers. The 26.3 structure code covers mineshafts only; the rest return null. |
| Caves | Partly | M | 1.8 saves keep seed-exact worm caves + ravines. 26.3 worlds run the 26.3 carvers/aquifers across the full -64..319 range in Rust (`terrain26_*`); exact cross-version parity is covered by the terrain/aquifer/carver diff harnesses. |
| Ores | Partly | M | 1.8 saves keep old ore sets/heights. 26.3 worlds use the 26.3 feature stage, and native sections carry deepslate variants/ores below y=0; drops and interactions still resolve through legacy block ids. |
| Seeds | Partly ★ | S | Was: typed seeds were cut to 32 bits at server start, so two different big seeds made the same world. Fixed with this document (see last section). Text-seed hashing already matched vanilla. |
| Spawn point | Partly | S | Current spawn find is a look-alike spiral within radius 96. Vanilla 26.3 keeps spawning until it finds a valid surface point near 0,0 with biome viability rules. Players feel this only as "spawn sometimes in an ocean". |
| Nether / End | Partly | L | Nether is invented noise, not seed-exact (fortress placement is a hash approximation). End is a fixed disc. Vanilla-exact Nether/End generation does not exist for either version. |

## Lighting and sky

| Area | Status | Size | Note |
|---|---|---|---|
| Block/sky light | Partly ★ | L | Server-side generation lighting is clamped to one chunk; the client relights across loaded chunks, so seams can show as wrong darkness at chunk borders until relight catches up. A full cross-chunk server light engine is missing. |
| Sky, sun, moon, stars | Partly | M | Live sky uses the 1.8 formula. Stars, moon phases and clouds work. 26.3 per-biome sky/fog/water colours exist as data but the live renderer does not use them. |
| Smooth lighting / AO | Exists | — | Client mesher does smooth light + ambient occlusion. |

## Mobs and their AI

| Area | Status | Size | Note |
|---|---|---|---|
| Mob roster | Partly ★ | L | The 1.8 mob set exists with drops, breeding, taming. 26.3-only mobs (allay, warden, sniffer, breeze, bogged, armadillo, camel, frog/tadpole as grown forms, etc.) are missing. |
| AI behaviour | Partly ★ | M | Pathfinding, targeting, fleeing, wandering exist in 1.8 form. 26.3 AI differs in details (e.g. mobs avoid powder snow, goats ram, wardens hunt by sound/vibration). |
| Spawn rules | Partly | M | Caps are hard small numbers (<6 hostile, <8 passive) instead of vanilla density-scaled caps; there is no general light-level <= 7 spawn rule. Nights feel emptier than vanilla. |
| Mob persistence | Missing ★ | M | Mobs are **not saved**. Named mobs, pets and farm animals vanish on world reload. This is one of the most felt survival gaps. |
| Bosses | Partly | M | Ender dragon and wither exist in 1.8 form; 26.3 dragon fight phases, crystals perched logic and respawn differ. |

## Combat and damage

| Area | Status | Size | Note |
|---|---|---|---|
| Melee / bow / armor math | Partly ★ | S-M | Damage pipeline exists (hurt resistance 10 ticks, armor points, Protection EPF random pick, Resistance, thorns, totem). Bows and arrows now use vanilla numbers end to end: charge curve, `ceil(speed × 2.0)` damage, Power, Punch, Flame, Infinity, crits, and one flight path for bow/skeleton/dispenser arrows with 0.99 drag and 0.05 gravity. Remaining gap: no attack-cooldown sweep for 1.9+ combat feel because the live game is 1.8 combat. |
| Fall damage | Partly ★ | S | Server used `floor(dist-3)` and ignored landing block. Fixed with this document: slime (0 unless sneaking), hay (x0.2), water and bubble columns (0), Jump Boost reduce, ceil rounding like the client. |
| Contact damage | Missing ★ | S | Cactus and magma block contact damage did not exist. Fixed with this document (1 damage per hurt-resistance cycle, vanilla messages). |
| Explosions | Partly | M | TNT/creeper explosions are spheres that skip only bedrock/obsidian. Vanilla uses blast resistance per block plus exposure raycasts, so buildings break in wrong shapes and mobs behind walls take wrong damage. |
| Fire / lava / drowning / suffocation / void / lightning / anvil | Exists | — | All present with vanilla-ish numbers. |

## Health, hunger and food

| Area | Status | Size | Note |
|---|---|---|---|
| Hunger drain | Partly ★ | M | Drain is coarse (movement-based steps). Vanilla exhaustion sources (sprinting, jumping, mining, healing, swimming) each add their own amounts. Players feel "hunger goes down at odd times". |
| Regeneration / starvation | Partly | S | Fast regen at food >= 18 (1 HP / 80 ticks) and starvation floors per difficulty (Easy stops at 10 HP, Normal at 1 HP, Hard kills) exist. 26.3 saturation-based fast regen timing differs. |
| Food values | Partly ★ | S | The server eat table missed golden apple, spider eye, pumpkin pie, raw chicken and steak, and had wrong values for several foods (e.g. mushroom stew, cooked porkchop). Saturation was capped at 20 instead of at the food level. Golden apples gave no regeneration/absorption. Fixed with this document. |
| XP orbs | Missing | M | Singleplayer grants XP directly; no orbs spawn, so the orb pickup sound/look and magnet behaviour are absent. Death XP loss is now implemented as a direct reset (closest real thing without orbs). |
| Smelting XP | Missing ★ | S | Taking smelted output granted no XP. Fixed with this document (fractional bank per vanilla recipe values; output must be taken, like vanilla). |

## Inventory

| Area | Status | Size | Note |
|---|---|---|---|
| Main/armor/cursor | Partly ★ | M | 36 main + 4 armor + cursor exist and persist. Death used to drop only main slots: armor and cursor items survived death for free. Fixed with this document. |
| Ender chest, offhand | Partly | M | Ender inventory exists and persists. Offhand slot is a 1.9+ feature; the live 1.8 inventory has none, so shields/totems in offhand (26.3 combat) cannot exist yet. |
| Death drops of XP | Missing ★ | S | Was: XP level/bar/total were **kept** through death. Fixed with this document (reset on death unless keepInventory). |
| Item durability, enchantments, anvils | Exists | — | Present in 1.8 form, including prior-work cost and enchant merging. |

## Crafting and furnaces

| Area | Status | Size | Note |
|---|---|---|---|
| Crafting | Partly ★ | M | 2x2 and 3x3 crafting work with the 1.8 recipe book (shaped/shapeless, banners, firework recipes). Missing: 26.3 recipe additions (smithing templates, new wood sets, decorated pots, etc.) and the recipe-book UI of modern versions. |
| Furnace | Exists | — | Smelting/fuel tables, 200-tick cook, lit state, hopper interaction exist. |
| Blast furnace / smoker | Missing | M | No block ids, recipes (2x speed, half XP), or GUI. Players who build a smoker in 26.3 style get nothing. |
| Brewing / enchanting | Partly | M | Brewing stands and enchanting tables work in 1.8 form. 26.3 changes (e.g. enchantment tags, new enchantments like Swift Sneak, Mending differences) are missing. |
| Fortune / Silk Touch | Missing ★ | M | Block drops ignore enchantments: Fortune does not multiply ore drops, Silk Touch does not preserve blocks (glass, grass block, ice). Very felt in survival mining. |

## Redstone

| Area | Status | Size | Note |
|---|---|---|---|
| Core components | Partly ★ | M | Wire (strong/weak power), torches with burnout, repeaters 1-4 ticks, comparators, lamps, observer, pistons with quasi-connectivity, rails, sensors all exist in 1.8 semantics. |
| Tick order | Partly | M | Redstone settles within the same tick instead of vanilla's scheduled tick order, so fast clocks and same-tick contraptions behave differently. |
| Persistence | Partly | S | Diode/torch/lamp scheduled queues are not saved; a half-built clock can wake up wrong after reload. Several registries (rails, sensors, analog levels) do persist. |

## Farming and growth

| Area | Status | Size | Note |
|---|---|---|---|
| Crops | Partly ★ | M | Wheat, carrots, potatoes, beetroots, reeds, cactus, vines, saplings, cocoa, nether wart, kelp and stems grow (1.8 set). Missing: 26.3 crops/heroes (sweet berries, glow berries, chorus), crop-specific light/age rules, and farmland trampling by falling entities. |
| Random ticks | Partly | M | There is no generic random-tick engine; growth runs on per-system queues. Fine for what exists, but new growth features each need a new queue. |
| Animals/plants interaction | Partly | S | Breeding/taming exist. Bee pollination, fox crop behaviour, turtle eggs hatching rules are 26.3-era details not built. |

## Water and lava flow

| Area | Status | Size | Note |
|---|---|---|---|
| Flow | Partly ★ | M | Fluids flow in 1.8 rules (water 5 ticks/step, lava 30, levels 7/3, infinity checks) and mostly hold shapes. 26.3 changed some flow details (cauldrons, powder snow buckets, waterlogged blocks are post-1.13 systems). |
| Waterlogging | Missing | L | Blocks cannot hold water inside them (fences, stairs, slabs underwater). Post-1.13 system; comes free only with the 26.3 state model. |
| Bubble columns / magma | Exists | — | Bubble columns, soul sand drag and magma push exist. |

## Weather

| Area | Status | Size | Note |
|---|---|---|---|
| Rain/thunder cycle | Partly ★ | M | Timers, rain rendering, lightning strikes and rain quenching fire exist. Missing: snow accumulation on the ground (snow is visual only), rain effects on crops/fire spread timing details, and 26.3 weather (powder snow, axolotl rain rules). |
| Sleep through night | Exists | — | Singleplayer sleep works (beds, time skip, spawn set). |

## Sounds and music

| Area | Status | Size | Note |
|---|---|---|---|
| Sound effects | Partly | M | 1.8 sound names are mapped to 26.3 asset names and play from Mojang CDN files. Coverage is good for blocks/breaks/steps/entities; newer 26.3 sounds (warden, sniffers, new music discs) are missing with their mobs. |
| Music | Partly | S | Menu/creative/nether/end music rotation and jukebox records exist via the same name mapping. 26.3 added tracks (e.g. new disc "5" variants, "Creator" music) that do not exist yet. |

## Particles

| Area | Status | Size | Note |
|---|---|---|---|
| Particles | Partly | S | Block break, crits, potion swirls, portal, splash and many entity particles exist. 26.3 particle types for new blocks/mobs are missing with their content. |

## Chat and commands

| Area | Status | Size | Note |
|---|---|---|---|
| Chat | Partly ★ | M | Chat, death messages, achievements, `/make` mod shortcut exist. 26.3 chat signing/system messages and clickable components are partial. |
| Commands | Partly ★ | L | A large 1.8-era command set exists (gamemode, time, weather, gamerule, give, kill, tp with selectors, scoreboard, worldborder, title...). Missing: most 26.3 commands and syntax (execute redesign, data/loot/function, tellraw JSON components as in modern, attribute, item components). Commands also use compact custom replies instead of vanilla translatable messages in places. |
| `/seed` | Exists | — | Now prints the full 64-bit seed. |

## Save format and world loading

| Area | Status | Size | Note |
|---|---|---|---|
| Save format | Missing ★ | XL | Worlds save as IndexedDB JSON edits (`spWorlds` store), not `level.dat`/NBT/Anvil. A vanilla Java 26.3 world cannot be opened here, and our worlds cannot be opened in vanilla. Loading an existing world works fine within this build. |
| Saved state | Partly ★ | M | Saved: meta, time, player (pos/health/food/XP/inventory/stats), edits per dimension, signs, chests, furnaces/hoppers/brews/beacons/anvils/enchants, redstone registries, scoreboard, maps. **Not** saved: mobs/entities, lighting, fluid/redstone tick queues, dropped items on the ground. |
| Seed storage | Partly ★ | S | Was: seed cut to 32 bits in the server and saved cut. Fixed with this document: the full signed 64-bit seed is kept as a string end to end (create screen, world index, save data, generator worker). Old worlds keep working: their saved 32-bit value widens to the same world. |

## Survival vs creative

| Area | Status | Size | Note |
|---|---|---|---|
| Game modes | Partly ★ | M | Create-world screen offers survival (hardcore optional) and creative. Adventure and spectator exist via `/gamemode`. Creative inventory, instant break and flying work; survival hunger/damage gating works. |
| Difficulty | Partly | S | Peaceful/Easy/Normal/Hard exist with starvation floors and Peaceful fast regen. Mob damage scaling per difficulty is only partly vanilla. |
| Advancements | Partly | M | 1.8 achievements exist. 26.3 advancements (the full modern tree) do not; an achievements screen in modern form is missing. |
| Death/respawn | Partly ★ | S | Death screen, hardcore spectator lock, bed/world-spawn respawn exist. Was: armor/cursor/XP kept through death. Fixed with this document. |

## Two players in one world

| Area | Status | Size | Note |
|---|---|---|---|
| Open to LAN | Missing ★ | L | "Open to LAN" today only flips local flags and chat messages; a browser client cannot bind a listening port, so **no second player can actually join** a singleplayer world. |
| Multiplayer client | Partly | L | The connect-to-a-server path exists (eagler/wisp transports, proxies) and the protocol-777 codec exists for real Java 26.3 servers, but it is not verified against a live server with real credentials, and there is no relay a second browser tab can use to join a friend's world. |
| What is needed | — | L | A reachable relay: host runs the world server in one tab, guests connect over WebRTC data channels (signalling via a tiny public endpoint or manual copy-paste codes), packets relayed both ways, second player gets its own entity, inventory and health on the server. The server code already speaks the packet shapes a second client needs; the transport and per-player state split are the missing work. |

## Priority order for survival play

1. **Mob persistence** — pets and named mobs vanishing on reload is the most felt loss after death rules. (M)
2. **Fortune / Silk Touch drops** — mining progression feels wrong without them. (M)
3. **Hunger drain sources** — sprint/mining/healing exhaustion per vanilla. (M)
4. **Blast furnace / smoker** — small content, big survival QoL. (M)
5. **Spawn caps and light rules** — nights at vanilla density. (M)
6. **Snow accumulation + weather details.** (M)
7. **The 26.3 world swap itself** — wire `generator263` + 26.3 states/items/biomes into live play, with save migration. Everything labelled "1.8 form" closes at once. (XL)
8. **Two-player transport** — WebRTC relay for open-to-LAN. (L)
9. **Vanilla save format (NBT/Anvil)** — interop with real Java worlds. (XL)

## Fixed alongside this document (2026-12-12)

These player-felt gaps were implemented with this document, in
`app/js/local/server.js`, with tests in `tests/test-survival-parity.mjs`:

- **Food**: complete 1.8 food table (golden apple, spider eye, pumpkin
  pie, raw chicken, golden carrot, steak, melon slice, carrot, raw
  potato, beetroot soup...), correct values, saturation capped by food
  level, golden apple regeneration/absorption (and the enchanted
  apple's resistance/fire-resistance), raw chicken hunger chance.
- **Contact damage**: cactus (1 damage, "was pricked to death") and
  magma block (1 damage, "was melted") when feet/head touch them.
- **Fall damage**: landing block matters — slime block 0 (unless
  sneaking), hay bale x0.2, water/bubble columns 0, Jump Boost reduces;
  ceil rounding matches the client physics.
- **Death**: armor and cursor items now drop too; XP level/bar/total
  reset on death (unless keepInventory).
- **Smelting XP**: taking output from a furnace grants recipe XP
  (iron 0.7, gold 1.0, cooked foods 0.35, charcoal 0.15, glass/stone
  0.1, ...) through a fractional bank that persists in the save.
- **Seeds**: full signed 64-bit seeds end to end. Typed numeric seeds
  beyond 32 bits (and within int64) now make different worlds, `/seed`
  prints the whole value, and the world index + save store it as a
  string so nothing is rounded.

Since that audit, six more priority items have landed and been
checked: mob persistence (pack/restore with stable UUIDs), Fortune /
Silk Touch drop tables, the vanilla hunger drain table with saturation,
regeneration tiers and starving, blast furnace and smoker (half-time
smelting, 2x blast XP, own GUI state, saved with the world), vanilla
spawn caps with light-0 hostile spawns and 128-block despawn, and XP
orbs as real entities (split by the vanilla denominations, fly to the
player, merge, save with the world). Ancient debris (1-in-5 bloom,
Fortune/Silk Touch scrap), nether gold ore, basalt and blackstone are
in the block data with real drops. Note: vanilla XP cost is 352 points
at level 16 and 1,395 at level 30 (the brief's "352 for level 30" does
not match vanilla), and orb values are 1/3/7/17/37... — built to real
vanilla.

**Bows and arrows, checked against real vanilla (2026-12-12).** The brief
numbers were copied from memory in three places and the vanilla source
wins each time: the base damage table is 1 / 3 / 6 by charge, not "1 to
5" (charge 0.9 already gives 6); Power is `+0.5 per level + 0.5` (so
+50% at Power I, base damage 3.0), not "+25% per level plus 1 at full
draw"; and Punch pushes `0.6 × level` blocks/tick horizontally plus 0.1
up (the wiki measures about 3.5 blocks for Punch I and +3.3 per further
level), not a flat 3 blocks per level. Everything else matched: charge
`(t²+2t)/3` with full draw at 20 ticks and abort under 0.1, launch
speed `3.0 × charge`, `ceil(speed × baseDamage)` at impact, crit only at
exactly full draw with a uniform `0..damage/2+1` bonus (not a 1.5x
multiplier), Flame 100 ticks with endermen immune, and Infinity keeping
the last plain arrow while tipped and spectral arrows are consumed.
Skeletons fire at 1.6 blocks/tick with the vanilla 10/6/2 uncertainty and
mob damage roll; dispensers at 1.1 with inaccuracy 6. All three now go
through one `fireArrow`/`shotsTick` path in `app/js/local/server.js`.
Tipped arrows (id 440) carry a potion in their damage value, because this
engine's potions are 1.8 damage-value potions; their effects last 1/8 of
the potion duration. Spectral arrows (id 439) give Glowing for 10 s. The
criterion: both work because the new generic effects map holds any 1.8
potion id with a duration and amplifier, ticks it, saves it with the
mob/player, and is what Slowness, Speed, Poison, Wither and Regeneration
read.

## Explosions, farmland, snow, redstone persistence (2026-12-12)

Explosions now use the vanilla `Explosion` maths in
`app/js/local/vanilla/explosion.js`. Every block in reach is found by one
ray per cell of the 16³ shell with the 0.3 random jitter, each ray starting
at `power × (0.7 + rand × 0.6)` energy and losing `0.225` per 0.3-block step;
a non-air block costs `(resistance + 0.3) × 0.3`, with the resistance read
from `blocks.json` (stone 6, dirt 0.5, obsidian 1200, bedrock 3.6e6). That
replaces the old sphere, the old 0.3 drop chance (now `1/power`) and the old
flat damage. Entity damage is `((d² + d) / 2) × 8 × power + 1` with
`d = (1 − distance / (2 × power)) × exposure`, where exposure is
`Explosion.getBlockDensity` (rays from the centre to eight points of the
entity box). It goes through the normal `damage()` path, so armour and
Resistance apply, and the same `d` term is the knockback along the
centre-to-entity direction. Water sets the damage to zero but keeps that
knockback, as the brief asked.

TNT is now a primed entity with an 80-tick fuse that is saved with the
dimension (`tnts` in the dimension state, entity id kept) and re-sent to the
client on boot and on dimension travel. Creeper (power 3, charged 6), the
ghast/blaze fireballs, TNT and the bed explosion outside the overworld all
call the same `LocalServer.explode`; `Mobs.blast` is now a thin delegate.

Farmland tramples on a fall over 0.5 blocks (vanilla
`BlockFarmland.onFallenUpon`): the crop above pops, the block becomes dirt
and the gravel break sound plays. Snowfall builds snow layers in cold biomes
while it rains (`snowTick` samples columns near the player through
`gen.biomeAt`), and an existing layer deepens to 7 before stopping.

Redstone pending work now survives a save: repeater/diode edges
(`rsQueue`), observer edges (`rsObsQ`), torch flips (`rsTorchQ`), lamp ON
delays (`rsLampQ`) and held buttons (`rsButtons`) are packed with the ticks
left in their delay plus their extra fields (`on`, `want`, `m`, `id`,
`meta`), and unpacked against the fresh tick clock. Torch burnout history
(`rsTorchTog`) keeps its ages. A repeater or piston caught mid-cycle now
finishes its cycle after a reload.

Tipped arrows are brewable: splash potion + dragon's breath gives a
lingering potion (id 441), and one arrow + one lingering potion gives eight
tipped arrows carrying that potion in the damage value (dragon's breath is
id 437). Spectral arrows now send `entity_effect` 24 for the hit mob so the
client can draw its glow; the renderer has no stencil target (WebGPU
depth24plus, no mask pass) or second expanded hull per model, so the
closest real path is a spectral model tint plus an always-visible outline
box, not a true silhouette.

Tests: `tests/test-blast-farm-redstone.mjs` (falloff, resistance, exposure,
water vs knockback, TNT persistence, redstone reload, trampling, snow,
brewing).
