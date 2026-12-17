# Legacy 1.8 ID audit of the live gameplay path

Date: 2026-12-17. Checkout: `761bfcf` (main) before the live ID/entity piece.
Read-only audit of live code; line numbers refer to that base revision (the
follow-up piece changed `server.js`/`mobs.js` and wired the central hooks in
section 8, but most simulation storage still uses the legacy cells described
here).
Scope: `app/js/local/server.js`, `app/js/local/mobs.js`, `app/js/local/gen263.js`,
`app/js/world/`, `app/js/game/`, `app/js/protocol/`, `app/js/lib/blocktable263.js`.

Summary: the live server, inventory, mobs, drops, projectiles and wire packets all
speak the legacy 1.8 encoding: blocks are `(blockId << 4) | meta` in 16-bit cells,
items are numeric 1.8 ids + damage, mobs/objects are 1.8 spawn types, and protocol
fields carry those numbers. The native 26.3 copies (`sections263`, `blocks263`,
`items263`, `entities263`, `ItemStack263`) exist but are only read by rendering,
worldgen and save-side helpers. There are a few central choke points (section 8)
where a 26.3 mapping layer can hook in without touching every call site.

## 1. Block reads and writes

### Central cell codec and store
- `app/js/local/server.js:177` `const idOf = (s) => s >> 4;`
- `app/js/local/server.js:178` `const metaOf = (s) => s & 15;`
- `app/js/local/server.js:176` `const st = (id, meta = 0) => (id << 4) | meta;`
- `app/js/local/server.js:1723` `rawSet(c, x, y, z, state)` writes legacy cell
  and at `:1726` does `if (c.sections263) c.sections263 = null;` — any edit
  discards the native 26.3 section copy.
- `app/js/local/server.js:1736` `rawGet(c, x, y, z)` reads `c.secs[(y + 64) >> 4]`.
- `app/js/local/server.js:1886-1893` `getBlock(x, y, z)` reads legacy `c.secs`.
- `app/js/local/server.js:1901-1936` `setBlock(x, y, z, state, opts)` compares and
  stores legacy states; `rawSet` at `:1919`; sends `block_change` with legacy
  `state` at `:1930`.
- `app/js/local/server.js:1582-1609` `storeChunk` keeps both `sections` (legacy)
  and `sections263` (native) from the generator; edits replay through `rawSet`.
- `app/js/local/server.js:5971` worker chunk completion carries both stores.
- `app/js/local/gen263.js:111-205` `familyId(name)` maps 26.3 block names onto
  legacy stand-in ids (deepslate/tuff/calcite -> stone, coral/flowers -> air,
  default -> stone); `buildStateTable` (`:167`) builds the state -> legacy cell
  table used by gameplay. This is where 26.3-only blocks lose their identity.
- `app/js/local/gen263.js:53,193` `blockForState`/`isAir263` imports are used
  only in the adapter, not in gameplay reads.

### Hard-coded legacy block ids (examples; ~342 `idOf(`/`>> 4` sites in server.js)
- `app/js/local/server.js:104-176` the `B = { ... }` table: `AIR: 0, STONE: 1,
  GRASS: 2, DIRT: 3, COBBLE: 4, BEDROCK: 7, WATER: 8, ... BLAST_FURNACE: 334,
  SMOKER: 336, ANCIENT_DEBRIS: 329, BASALT: 331, BLACKSTONE: 333, ...` plus
  post-1.8 ids (CONCRETE 198, POWDER 199, etc.).
- `app/js/local/server.js:91-102` sets of legacy ids (`STAIR_LIKE_IDS`,
  `FENCE_LIKE_IDS`, `WALL_IDS`, `PANE_IDS`, `TRAPDOOR_IDS`, `WATERLOG_IDS`,
  `FENCE_CONNECT_IDS`).
- Redstone/fluid/growth/ticks compare `id === B.X` throughout, for example
  `server.js:1713` (`id === 8 || id === 10`), `:2036-2043` bubble column `279`,
  `:2517` etc.
- Player mining/placing: `server.js:10279` `this.dropForBlock(id, meta, x, y, z)`
  and `:10268` log achievement checks on legacy ids 17/162; placement id sets are
  legacy ids.
- Client reads legacy slices for rendering/gameplay fallback:
  `app/js/world/slice.js`, `app/js/world/chunk.js`, `app/js/game/interaction.js`
  (21 `idOf`/`>> 4` hits), `app/js/game/physics.js` (15), `app/js/game/game.js` (7).

### Where `sections263` is consumed
- `app/js/local/server.js:5172-5176` `sendChunk`/`sendStoredChunk` serializes
  `c.sections263` with `serializeNativeSections` and adds raw native fields to
  `map_chunk`; the wire chunk body is still legacy 1.8 format.
- `app/js/world/chunk.js` `loadNative` stores `sections263`; `slice.js` uses it
  when present, otherwise legacy cells.

## 2. Drops and loot

- `app/js/local/server.js:10279` `dropForBlock(id, meta, x, y, z)` called after a
  block break; `:10306-10410` is the legacy id-driven drop table (numbers such
  as `73`, `74`, `82`, `89`, `103`, `31`, item ids `331`, `337`, `348`, `360`,
  `295`).
- `app/js/local/server.js:2929` `id: id >= 200 ? id + 2100 : id` (block -> item
  legacy convention); `:2947`, `:2983`, `:2518`, `:2885` (`356`), `:2896`
  (`404`), `:2635`, `:2997` (`B.HOOK`), `:3384-3410` (falling block drops),
  `:8020-8026` (crystal drops 328/54/61/46/154/137), `:8229` (eye of ender 381),
  `:1171` (structure drop 321), `:1272-1284` (389), `:1416` (416), `:7729-7730`
  (boat 5/280/333), `:9616+`.
- `app/js/local/mobs.js:654-677` mob loot rows use legacy item ids
  (`[[263, 0, 1]]` emerald, `[[352, 0, 2]]` bone, etc.) and `:677`
  `if (m.type === 51 && m.wither) rows = [[263,0,1],[352,0,2]]`.
- Generated chest/feature loot also arrives from worldgen as legacy slots
  (`server.js:1625-1635`, `:1788-1814`).

## 3. Inventory and item ids

- Inventory stacks are plain legacy objects `{ id, count, damage, nbt }`
  everywhere: load `server.js:3744-3749`, save `:4207`, container normalization
  `:1794`, `Inventory` client class `app/js/game/container.js:354`.
- `app/js/local/server.js:640-648` loads `this.itemsData` (1.8 `items.json`) and
  builds `stackSize` / `maxDura` maps from legacy ids.
- `app/js/local/server.js:4355-4374` `itemNameOf(id)` builds a legacy-id ->
  `minecraft:<name>` map from `this.itemsData` and applies a rename table
  (`fish: 'cod'`, `log: 'oak_log'`, `wool: 'white_wool'`, ...). This is the only
  place inventory items become 26.3 names, and it still reads 1.8 ids and has no
  registry validation (`mossy_deepslate_bricks` absent from the 26.3 registry is
  not prevented from being emitted by ad-hoc name strings).
- `app/js/local/server.js:4389-4402` `itemIdOf(name)` reverse map from the same
  legacy table.
- `app/js/local/server.js:4376-4386` `itemTag`/`itemFromTag` use `itemnbt.js`
  with those callbacks.
- Constant legacy item ids: `server.js:64` `ARROW_ITEM = 262,
  SPECTRAL_ARROW_ITEM = 439, TIPPED_ARROW_ITEM = 440`; `:76` `plainArrowItem`;
  `:6632,6643-6644,8334-8356,8921-8935` recipes/loot tables (261, 276, 331, 349,
  351, 403, 421, 441, 329, ...).
- Client item views read legacy stacks and map 26.3 names back:
  `app/js/game/items.js:69` "a 1.8 stack carries damage + NBT", `:111`
  "26.3 name -> the 1.8 item of the same name", `:313` block >= 200 -> item
  `N + 2100`.
- 26.3 item data modules exist but are not used live: `app/js/world/items263.js`,
  `app/js/world/itemDefaults263.js`, `app/js/world/itemStack263.js`.
  Only `app/js/world/itemnbt.js`/`leveldat.js`/`anvil.js` emit 26.3 names via
  `blocktable263.js` for saves.

## 4. Mobs and entity ids

- `app/js/local/mobs.js:11-31` `const T = { creeper: 50, skeleton: 51, ...
  pig: 90, ... villager: 120 }` — legacy 1.8 entity type ids are the live mob
  type key everywhere (`m.type`).
- `app/js/local/mobs.js:32-39` `HOSTILE`, `MELEE`, `MAXHP`, `SPEED` tables keyed
  by those legacy ids; `:41` `LOVE_FOOD` keyed by legacy ids and legacy item ids.
- `app/js/local/mobs.js:422-429` `spawn(type, x, y, z)` stores `m.type = type`
  and sends `spawn_entity_living` with `type` (legacy id).
- `app/js/local/mobs.js:1168-1188` `spawnByType` and special spawn helpers
  (`spawnVillager` 120, `spawnElder` 68, `spawnSlime` 55, etc.); `:3003+`
  `tick()` branches on `m.type === 104/105/106/107/108/109/112/114/115/116/117`
  and legacy pairs.
- Client sizes are keyed by legacy type: `app/js/game/entities.js:64-74`
  `MOB_SIZES = { 50: [0.6,1.8,1.62], ... }`, applied at `:179`.
- Object/entity spawn packets use legacy `type:` numeric ids in server.js:
  `:1055` (51 projectile-ish), `:1206,1229` (71 item frame), `:1322,1350` (78
  armor stand), `:1651` (10 minecart), `:4016,9616` (2 item), `:4024` (65 XP
  orb), `:4109,14071` (50 primed TNT), `:7398` (73 potion), `:7538` (1 boat),
  `:7805+` (10 cart), `:8139` (65 eye? projectile), `:8204` (72 eye of ender),
  `:8255` (76 firework), `:8287` (90 fish hook), `:8374` (61/62 snow/egg),
  `:8473` (60 arrow), `:14044` (64).
- Save/entity packing names mobs with a legacy-id map:
  `server.js:4403-4421` `entityName(type)` (object literal 50 -> 'creeper', ...
  120 -> 'villager'); used at `:4629` (spawner NBT) and `:4696` (entity NBT).
  `mobs.js:109-196` `packMob`/`restoreMob` persist `type` as the legacy id.

## 5. Projectiles

- `app/js/local/server.js:6926,6941,6945,6947,6949,6952` `tick()` calls
  `potionsTick`, `dropsTick`, `pearlsTick`, `rocketsTick`, `snowsTick`,
  `shotsTick`; each is a JS loop over maps of plain objects.
- `:7494-7523` `potionsTick` uses legacy block defs and sends entity teleport;
  `:8165-8200` `pearlsTick`; `:8260+` `rocketsTick` (item id 402 at `:8251`);
  `:8379-8415` `snowsTick`/`snowHit`; `:8457-8530` `fireArrow` builds arrow
  objects (`item: plainArrowItem()`, `:8523` tipped damage, `:8526` spectral).
- `:8598+` `shotsTick` moves arrows, checks legacy blocks through
  `mobs.solidAt`/`blockDef`, and calls `addToPlayer` with arrow item ids.
- `mobs.js:1410-1460` llama spit and `fireballsTick` (`~2820+`) are separate JS
  projectile maps; ghast/blaze/wither fireballs use object types 63/64/66.
- `app/js/local/vanilla/arrow.js` holds the JS arrow step shared by bow,
  skeleton, dispenser and the Rust harness.

## 6. Protocol packets and client wire

- Server sends legacy-shaped packets; block payloads are 16-bit legacy state:
  `server.js:1930` `block_change {state}`, `:3440-3462`
  `multi_block_change {records:[{x,y,z,state}]}`, `:5176` `map_chunk` legacy
  data plus optional `nativeData`/`nativeBitMap`; `:4511`, `:10215-10237`,
  `:11061`, `:12027`, `:12075` more `block_change`.
- Entity packets carry legacy spawn types (`spawn_entity_living`, `spawn_entity`,
  `entity_metadata` indices tied to 1.8 metadata ids, `entity_equipment` slots).
- Inventory packets carry legacy `{id, count, damage, nbt}` stacks:
  `server.js:7661-7673`, `:7900-7914`, `:9015` `window_items`.
- `app/js/protocol/` modern 777 codec exists for external servers
  (`proto-modern.js`, `play-codec-777.js`, `item-slot-777.js`) but the local
  singleplayer wire in `server.js` does not use it for gameplay chunks/items.
- Client `Chunk.load`/`slice.js` read legacy `map_chunk` bytes; `loadNative`
  reads the extra native fields; `app/js/game/entities.js` handles legacy spawn
  types.

## 7. Save format

- `server.js:4334-4374` `saveCtx()` uses legacy block names (`regBlocks[id].name`
  / `this.blocks[id].name`) and `itemNameOf`/`itemIdOf`; `:4549-4550` used by
  `chunkExtras`, `:5063-5065` `writeRegions` + `writeLevelDat`.
- `app/js/world/anvil.js:51-54,137-139,187-196,295-317` converts legacy cells to
  26.3 block names/properties through `blockStateFor(id, meta)` from
  `app/js/lib/blocktable263.js` (generated from 1.8 `blocks.json` ids, not from
  live 26.3 states).
- `app/js/world/codec-wasm263.js:461,497-501` same `blockStateFor` usage for
  the Rust NBT/chunk codec; native chunks (`sections263`) fall back to JS chunk
  encode.
- `app/js/world/leveldat.js:51-59,90,192-193` writes inventory with
  `itemToNbt` using `itemName`/`itemId` callbacks (legacy ids -> 26.3 names).
- `server.js:982,1034,3744-3749,3880,4067,4207` save/restore drops, inventory,
  mob packs (`mobs.js:109-196`) all in legacy shape.

## 8. Central choke points for a 26.3 mapping layer

1. **Legacy cell <-> 26.3 state conversion**: `server.js:177-178` `idOf`/`metaOf`,
   `server.js:1723-1740` `rawSet`/`rawGet`, `server.js:1886-1936`
   `getBlock`/`setBlock`. Hook a mapping module here so reads can return native
   26.3 states (`c.sections263`) and writes update both stores instead of
   nulling `sections263` at `:1726`.
2. **Block identity/family mapping**: `app/js/local/gen263.js:111-205`
   (`familyId`, `buildStateTable`) and `app/js/lib/blocktable263.js`
   (`blockStateFor`) — replace legacy stand-in mapping with real 26.3 state ids
   from `blocks263`, and enforce registry membership (no absent names such as
   `mossy_deepslate_bricks`).
3. **Item name/id translation**: `server.js:4355-4402` `itemNameOf`/`itemIdOf`
   — back this with `items263` + `itemDefaults263` + `ItemStack263` rather than
   `itemsData` rename guesses, so inventory, drops, NBT and packets share one
   validated 26.3 item identity.
4. **Drops/loot tables**: `server.js:10279-10410` `dropForBlock` and
   `mobs.js:654-677` loot rows — translate block/item ids through the same
   mapping and stop using `id >= 200 ? id + 2100 : id` (`server.js:2929`).
5. **Entity/mob type translation**: `mobs.js:11-41,422-429,3003+` and
   `server.js:4403-4421` `entityName`, plus `app/js/game/entities.js:64-74`
   `MOB_SIZES` — one bidirectional map legacy mob type <-> 26.3 entity name/id
   (`entities263`); likewise a projectile/object-kind map for `spawn_entity`
   type numbers in `server.js:1055..14071`.
6. **Tick loops for Rust entity kernels**: `server.js:6926-6952` tick calls,
   `server.js:7494` `potionsTick`, `:8165` `pearlsTick`, `:8260` `rocketsTick`,
   `:8394` `snowsTick`, `:8598` `shotsTick`, `:9615` `dropsTick`,
   `mobs.js:3003` `tick()` — wrap these behind `?mobs=js`/`?items=js`/
   `?proj=js` flags with JS fallback and counters reported in `genStats()`.
7. **Save/wire serialization**: `server.js:4334-4374` `saveCtx`,
   `anvil.js`/`codec-wasm263.js` `blockStateFor` call sites, `server.js:5172-5176`
   `sendChunk` native fields — keep legacy wire compatibility while the internal
   identity is 26.3.

## 9. Files touched by legacy ids (main list)

- `app/js/local/server.js` (largest: B table, get/setBlock, drops, inventory,
  mobs glue, projectiles, packets, save callbacks)
- `app/js/local/mobs.js` (T table, spawn/tick, loot, entity NBT)
- `app/js/local/gen263.js` (`familyId`, `buildStateTable`)
- `app/js/game/entities.js` (`MOB_SIZES`, packet handlers)
- `app/js/game/items.js` (legacy stack view, item name fallbacks)
- `app/js/game/container.js` (inventory stack handling)
- `app/js/game/interaction.js`, `physics.js`, `game.js` (legacy block id reads)
- `app/js/world/anvil.js`, `codec-wasm263.js`, `leveldat.js`, `itemnbt.js`
  (`blockStateFor`/`itemName` save bridges)
- `app/js/protocol/*` (modern 777 codec; separate from local wire)
- `app/js/lib/blocktable263.js` (generated 1.8 id -> 26.3 name table)
- `app/js/world/blocks263.js`, `items263.js`, `entities263.js`,
  `itemDefaults263.js`, `itemStack263.js` (26.3 tables, mostly unused by live
  gameplay today)
