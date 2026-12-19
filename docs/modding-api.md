# Modding API

This file has two parts.

1. **Inventory** — what the mod system was before this change, with file paths and function names.
2. **API spec v1** — the versioned API this change adds, and exactly how it works.

Part 1 is the contract for what must keep working. Part 2 is the contract for mods.

The rules for every piece here:

- Nothing that works today may break.
- The live site must boot and play after every deploy.
- A new id always sits above the engine ids and never renumbers an old one.
- Starting the same module again in one session (install, delete, install) is safe: `registerBlock`, `registerItem`, `registerRecipe`, `registerCreativeItem` and `registerBlockEntity` keep the entries the module already has, so the ids in a saved world stay valid and nothing ticks twice. `createEventBus` starts each activation with an empty listener list.

---

# Part 1 — Inventory of the mod system (before this change)

## 1.1 Module packs and the loader

`app/js/modules/module-types.js` — the pack shapes and the manifest check. Pure: no DOM, no I/O.

| Item | What it does |
| --- | --- |
| `MODULE_TYPES` | `['js', 'wasm', 'py', 'zip']` |
| `DEFAULT_CORE` | `'core@1'` |
| `normalizeId(name)` | display name -> legal module id slug |
| `detectPack(bytes, name)` | magic bytes win (`PK..` zip, `\0asm` wasm, `//mcjs-module`), extension is only a fallback |
| `sniffManifestComment(bytes)` | reads the first-line manifest of a `.js` (`//mcjs-module`) or `.py` (`# mcjs-module`) file |
| `validateManifest(obj)` | checks and normalises `id`, `name`, `version`, `core`, `type`, `entry`, `description`, `main`, `assets`, `capabilities`; unknown fields are copied through |
| `parseManifestFromBytes(bytes)` | single-file manifests |
| `parseManifestAsync` (in `runtime.js`) | adds the zip form (`manifest.json` at the zip root) |
| `manifestToLine(manifest, lang)` | writes the first-line comment back |

Before this change the manifest had **no** `apiVersion`, **no** `dependencies` and **no** `permissions`. `core` was the only version field, and it accepted `core@1` only.

`app/js/modules/runtime.js` — loading, storing and starting modules.

| Item | What it does |
| --- | --- |
| `MODULE_PREFIX = 'mods/'` | every installed pack is one file under this key in the platform file store |
| `BUILTIN_IDS` | `singleplayer`, `multiplayer` — shipped parts, not third-party mods |
| `listInstalled()` | file names under `mods/` |
| `storedModuleFile(id)`, `isInstalled(id)`, `installedBytes(id)`, `installedManifest(id)` | lookups |
| `listModules()` | every stored pack with its manifest (the Modules screen lists this) |
| `fetchModuleBytes(id, onProgress)` | stored copy first, then the network, then the in-file inline registry |
| `moduleUrl(id)` | where a shipped part lives |
| `parseManifest(bytes)`, `parseManifestAsync(bytes, name)` | manifest read |
| `coreVersion()`, `checkCore(manifest)` | `core@1` gate |
| `installBytes(id, bytes, name)` | save the raw pack (no code runs), remove older shapes of the same id |
| `uninstall(id)` | remove every shape of an id |
| `loadModule(id, onProgress)` | read bytes -> manifest -> build the base `api` -> `augmentApi(api, deps)` -> run `activate(api)`; caches the promise per id |
| `loadInstalledModules()` | starts every installed third-party pack at boot; failures are logged and skipped |
| `moduleApi()` | the base api object for a module |
| `clearSoundCache()` | deletes the sound cache |

## 1.2 The module api (v2) and its hooks

`app/js/modules/game-api.js` — `augmentApi(api, deps)` extends the base api in place:

- `api.game()`, `api.platform()`, `api.registerScreen(name, factory)`, `api.openScreen(name, ...)`, `api.closeScreen()`, `api.onWorldStart(fn)`, `api.onWorldStop(fn)`
- `api.world()` — `getState`, `getBlock`, `getBlockId`, `setBlock`, `setBlockId`, `heightAt`, `raycast`, `biomeAt`, `lightAt`, `isLoaded`, `getChunk`, `raw`
- `api.player()` — `pos`, `yaw`, `pitch`, `velocity`, `onGround`, `sneaking`, `sprinting`, `teleport`, `setVelocity`, `addVelocity`, `heldItem`, `effect`, `clearEffect`, `raw`
- `api.camera()`, `api.input()`, `api.renderer()`, `api.setRenderer(custom|null)`
- `api.onFrame`, `api.onTick`, `api.onKey`, `api.onChat`, `api.onBlockBreak`, `api.onBlockPlace` — each returns an unsubscribe function; returning `true` from a key/chat/break/place hook consumes or cancels
- `api.chat`, `api.actionBar`, `api.sound`, `api.soundAt`
- `api.storage.get/set/remove` — a small per-module JSON store in the settings store (`mcjs.mod.<id>.` prefix)
- `api.log/warn/error`, `api.once`, `api.every`, `api.after`, `api.now`
- `api.shared()`, `api.blocks`

Hook runners, called by the game: `runFrameHooks`, `runTickHooks`, `runKeyHooks`, `runChatHooks`, `runBlockBreakHooks`, `runBlockPlaceHooks`, `runWorldStartHooks`, `runWorldStopHooks`, plus `clearHooks()` and `hookCount()`.

`app/js/modules/shared.js` — one copy of the core classes for the core and the module bundles (`window.__mcShared`, with `pick(name, local)`), so the screen stack, the block tables and the block tables of the worker do not split in two.

## 1.3 The current mod generator

`app/js/modules/ai-maker.js` — the copy-paste AI flow. The game never calls an AI service.

- `suggestId(title)` — title -> slug
- `buildCopyPastePrompt({ idea, pasted })` — one prompt, made of `buildSystemPrompt()` plus the idea and pasted text
- `extractModuleCode(text)` — pulls the code out of an AI reply (markdown fences, chat text)
- `parseAiReply(text, parseManifest)` — checks the first line is a manifest, that JS packs have `activate(api)`, and returns `{ code, manifest }`
- The install step is `installBytes()` from `runtime.js`.

`app/js/modules/prompt.js` — `API_SUMMARY` (the api text inside the prompt) and `buildSystemPrompt(opts)`.

`app/js/gui/screens/modules.js` — `ModulesScreen` (Download / Delete / Install example / Import Module / Make with AI / guide), `importModule()`, `installExample()`, `EXAMPLE_MODULES`, `AiMakerScreen`, `ImportConfirmScreen`, `ModuleGuideScreen`. A shipped example shows as a row with an **Install** button; it goes through the same `parseManifestAsync` → `ImportConfirmScreen` → `installBytes` → `loadModule` path as Import. The bytes come from `window.__mcExamplePacks` (the single-file build inlines `examples/*.js`) or from `examples/<file>` on a dev server. After a module starts, `applyModContent()` runs `game.reloadResources()` and adds the module's recipes, the same step `app/js/main.js` takes for a module installed before the boot, so a block placed from the creative tab works in the same session.

## 1.4 Resource packs (textures, models, language)

`app/js/gui/screens/packs.js` — `ResourcePacksScreen`: two lists, add a pack with `platform().pickFiles({ accept: '.zip' })`, `game.assets.addPack(name, bytes)`, `game.assets.activatePacks(ids)`, then `game.reloadResources()`.

`app/js/assets.js` — the asset pipeline.

| Item | What it does |
| --- | --- |
| `load(progress)` | reads the data tables (`blocks`, `items`, `entities`, …), fills `itemsById` / `itemsByName`, then calls `loadResources` |
| `loadResources(progress)` | the whole resource reload: models, blockstates, textures, atlas, colour maps, `initBlocks`, `initBiomes`, language, GUI atlases, `ModelStore`, then `startMeshWorker()` |
| `addPack(name, bytes)`, `removePack(id)`, `listPacks()`, `activatePacks(ids)` | pack management |
| `startMeshWorker()` | sends `models`, `blockstates`, `atlas.exportLookup()`, `blocksJson`, `shapesJson` to the mesh workers |

`app/js/render/atlas.js` — `Atlas.build(textures, mcmeta)` packs every decoded texture into one RGBA atlas; `atlas.uv(name)` and `AtlasLookup` give the uv rect for a texture name; `exportLookup()` is what the workers get.

`app/js/render/models.js` — `ModelStore(models, blockstates, atlas)`; `resolveModel(name)` walks parent chains, `bakeModel` / `bakeVariant` bake quads, and every face resolves a texture name to an atlas uv. So the render path is:

```
block state (id << 4 | meta)  ->  blockstate JSON  ->  model JSON  ->  texture name  ->  atlas uv
```

## 1.5 Blocks, items, recipes

`app/js/world/blocks.js`

- `blocks` — a dense `Array(4096)` of block defs, indexed by block id; `blocksByName` — name -> def
- `initBlocks(blocksJson, shapesJson)` — fills both tables from the data files
- `getBlock(id)`, `staticCollisionBoxes(id, meta)`, `isFullOpaque(state)`, `jarSelectionBox(state, …)`, `nativeModelOffset(name, x, y, z)`
- **Last engine block id: 342.**

`app/js/game/items.js` — `Items` with `def(id)`, `name(id)`, `maxStack(id)`, `maxDurability(id)`, `displayName(item)`, `tooltip(item)`, `useAction(item)`, `strVsBlock(item, blockDef)`, `canHarvest(item, blockDef)`, `isBlockItem(id)`. The tables come from `assets.itemsById` / `itemsByName`, which `assets.load()` fills from the `blocks` and `items` data files.

- **Last engine item id: 441** (the lingering potion).
- Block items reuse the block id; post-1.8 block `N >= 200` also answers to item id `N + 2100`.

`app/js/game/crafting.js` — `initRecipes(json)` builds `allShaped` / `allShapeless` from the `recipes` data file; `craftResult(grid, n, items)` matches a grid. Banners, fireworks, maps and repair are computed in code, not from the table.

## 1.6 What the mod system did NOT have

- No block registration. No item registration. No recipe registration. No block-entity registration. No loot registration.
- No namespaced ids: a pack could not claim a name or a numeric id, and two packs could never be told apart.
- No texture or model hook: a mod could not add a block texture to the atlas or a model to the model store.
- No per-mod save data tied to a world (only `api.storage`, a settings-store key, not a world).
- No permission surface: a pack got the whole api.
- No `apiVersion` and no `dependencies` in the manifest.
- The generator (`ai-maker.js`) produced code against api v2 only, with no content registration to describe.

---

# Part 2 — Modding API v1

New file: `app/js/modules/mod-api.js` (577 lines, no DOM, safe to import in plain Node).

## 2.1 The manifest

The manifest is the same first-line comment (or `manifest.json` inside a zip) that exists today, with three new fields: `apiVersion`, `dependencies`, `permissions`.

```json
{
  "id": "api-test",
  "name": "API Test",
  "version": "1.0.0",
  "apiVersion": 1,
  "core": "core@1",
  "type": "js",
  "entry": "main.js",
  "description": "Adds one block, one item, one recipe and a tick counter.",
  "permissions": ["content", "world", "player", "storage", "chat", "commands", "render"]
}
```

| Field | Rule |
| --- | --- |
| `id` | `^[a-z0-9][a-z0-9-]*$`; `minecraft`, `core`, `singleplayer`, `multiplayer` are reserved |
| `apiVersion` | whole number, 1 or more, default 1; a pack that asks for more than this build has is refused with `Mod <id> needs modding api <n>, this build is 1` |
| `dependencies` | array of mod ids; each must be installed, or the pack is refused with `Mod <id> needs mod <dep>, which is not installed` |
| `permissions` | array of permission names; default is every permission except `render` |
| `core` | unchanged: must be `core@1` |

`validateApiManifest(manifest, { installed })` returns `{ apiVersion, dependencies, permissions }` and throws a plain `Error` with a clear message on any problem.

## 2.2 Ids and names

| Constant | Value | Why |
| --- | --- | --- |
| `MOD_API_VERSION` | `1` | the api level |
| `MOD_BLOCK_BASE` | `1000` | engine block ids end at 342 |
| `MOD_BLOCK_MAX` | `4095` | block ids are packed as `id << 4 | meta` |
| `MOD_ITEM_BASE` | `10000` | engine item ids end at 441 |
| `MOD_ITEM_MAX` | `32767` | |

- `allocBlockId(ref)` / `allocItemId(ref)` are **monotonic**: they never hand out the same id twice and never move down. Uninstalling a mod does not free its ids, so nothing ever renumbers.
- `flatName(modId, name)` -> `api_test_api_block`: lowercase, `a-z0-9_` only — safe as a file-shaped key for blockstates, models and textures.
- `qualifiedId(modId, name)` -> `api-test:api_block`. This is what a mod sees and what the registry uses to refuse a duplicate.
- A duplicate `qualified` id throws; a collision with an existing model or blockstate name throws.

## 2.3 The registry

`registry` (also returned by `modContent()`), one object for the whole game:

```js
{
  mods: Map,          // mod id -> manifest
  blocks: [],         // { id, name, qualified, modId, displayName, hardness, light, opaque, textureKey }
  items: [],          // { id, name, qualified, modId, displayName, stackSize, textureKey }
  recipes: [],        // { modId, result, shape, keys, ingredients }
  blockEntities: [],  // { name, blockId, modId, onTick, onCreate, onDestroy }
  loot: [],           // { blockId, modId, fn }
  textures: Map,      // 'block/<flat>' | 'item/<flat>' -> { bytes, modId }
  models: {},         // model name -> model JSON
  blockstates: {},    // flat block name -> blockstate JSON
  nextBlockId, nextItemId,
  reset(),
}
```

`clearModState()` empties the registry, the event buses, the commands and the save data (tests use it).

## 2.4 What a mod can register

All of these need the `content` permission.

### `api.registerBlock(opts)` -> `{ id, name, qualified, modId, displayName, hardness, light, opaque, textureKey, itemId }`

```js
const block = api.registerBlock({
  name: 'api_block',                 // -> api-test:api_block, flat name api_test_api_block
  displayName: 'API Block',
  texture: pngBytes,                 // Uint8Array | ArrayBuffer | data: URL
  hardness: 2,                       // default 1.5
  light: 0,                          // 0..15
  opaque: true,                      // full cube
});
```

The block is always a full cube (`block/cube_all`) and it is its own item (`itemId === id`), so it can be placed from the hotbar like a vanilla block.

### `api.registerItem(opts)` -> `{ id, name, qualified, modId, displayName, stackSize, textureKey }`

```js
const gem = api.registerItem({ name: 'api_gem', displayName: 'API Gem', texture: pngBytes, stackSize: 64 });
```

### `api.registerRecipe(opts)`

```js
api.registerRecipe({ result: { id: block.id, count: 1 }, shape: ['GGG', 'GGG', 'GGG'], keys: { G: { id: gem.id } } });
// or: api.registerRecipe({ result: { id: gem.id, count: 1 }, ingredients: [{ id: 264 }, { id: 264 }] });
```

- Shaped: `shape` rows of equal length, 3x3 at most; every used character needs a `keys` entry `{ id, meta }`; `meta` `-1` means any damage.
- Shapeless: `ingredients` up to 9, same `{ id, meta }` shape.
- `result`: `{ id, count, damage }`.

### `api.registerSmelting(opts)`

```js
api.registerSmelting({ input: { id: 15 }, result: { id: gem.id, count: 1 }, cookTime: 200 });
```

- `input`: `{ id, meta }` — the item a furnace takes; `meta` `-1` (default) matches any damage.
- `result`: `{ id, count, damage }` — what the furnace puts out.
- `cookTime`: ticks for one item, default 200.
- The recipe joins the furnace list; a mod recipe for the same input wins over the
  vanilla ore-to-ingot table. The furnace screen, the burn timer and saving all use it.

### `api.registerDispenserBehavior(opts)`

```js
api.registerDispenserBehavior({
  item: gem.id,              // one id, or items: [gem.id, 264], or a mod name 'api-test:api_gem'
  fn(ctx) {
    ctx.drop({ id: 264, count: 1, damage: 0, nbt: null }); // throw an item into the world
    return true;             // true: the mod used the item
  },
});
```

When a dispenser points at open air and fires, the game takes one item from a random
filled slot. If a mod owns that item id, its `fn` runs first.

- `ctx.itemId` and `ctx.item`: the item that was taken.
- `ctx.x, y, z`: the dispenser block. `ctx.facing`: the facing number.
- `ctx.direction`: `{ x, y, z }`, the way the item must go.
- `ctx.target`: the block in front; `ctx.targetBlock`: that block's id (0 = air).
- `ctx.drop(item)`: throw an item out of the dispenser mouth.
- Return `true` only when the mod used the item. Return `false` and the game runs
  its own behaviour with the same item.
- It runs once per rising redstone edge, 2 redstone ticks later, and only for
  dispensers. Droppers ignore it. A throw inside `fn` is logged and the game's
  own behaviour runs.
- The registry entry is `registry.dispensers`; it needs the `content` permission.

### `api.world().hopper(x, y, z)`

Read a hopper without changing it. Returns `null` when no hopper is there, else:

```js
{
  slots: [null, { id: 264, count: 32, damage: 0, nbt: null }, null, null, null], // 5 copies
  facing: { x: 0, y: -1, z: 0 },  // the way it pushes
  facingIndex: 0,                 // 0 down, 2 north, 3 south, 4 west, 5 east
  locked: false,                  // true while redstone power holds it
  cooldown: 0,                    // ticks left before its next move
}
```

The stacks are copies, so changing them does not change the real hopper. This needs
the `world` permission.

### `api.registerBlockEntity(opts)` and `api.registerLoot(opts)`

```js
api.registerBlockEntity({ block: 'api-test:api_block', onTick(be, payload) {}, onCreate(be) {}, onDestroy(be) {} });
api.registerLoot({ block: 'api-test:api_block', fn(event) { return [{ id: 336, count: 1 }]; } });
```

Both are validated (the block must be a registered mod block) and both are kept in `registry.blockEntities` / `registry.loot`. **The host does not dispatch them yet** — see "What is left" at the end.

## 2.5 Textures and models from the pack

A block or item carries texture **bytes**, not a file name. The bytes become an atlas sprite under a flat name:

- block: sprite `block/api_test_api_block`, blockstate `api_test_api_block` = `{ variants: { normal: { model: 'block/api_test_api_block' } } }`, model `{ parent: 'block/cube_all', textures: { all: 'block/api_test_api_block' } }`
- item: sprite `item/api_test_api_gem`, model `{ parent: 'item/generated', textures: { layer0: 'item/api_test_api_gem' } }`

So a mod ships a 16×16 PNG anywhere in its own zip and names it in the `registerBlock` / `registerItem` call. The pack can also list files under `assets` in the manifest; v1 reads them with `api.packFiles().get(path)` (the raw pack map). `api.assets` does not exist yet — the sample mod tries it first and falls back to `api.packFiles()`.

## 2.6 The event bus

```js
const off = api.on('server:tick', (payload) => {});
off();          // or api.off('server:tick', fn)
```

| Event | Payload | Fired from |
| --- | --- | --- |
| `server:tick` | `{ tick }` | `runTickHooks()` in `game-api.js` |
| `block:place` | `{ x, y, z, state }` | `runBlockPlaceHooks()` |
| `block:break` | `{ x, y, z, state }` | `runBlockBreakHooks()` |
| `entity:hurt` | `{ id, type, amount, source, x, y, z }` | `runEntityHurtHooks(entity, amount, source)` (exported; the host must call it) |
| `player:join`, `player:leave` | payload object | reserved for the host |
| `world:load` | `{ game, world }` | `callWorldStart()` in `runtime.js` |
| `world:save` | `{ game, world }` | `callWorldStop()` in `runtime.js` |
| `command` | `{ name, args, reply }` | reserved for the host |

One hook covers right-clicks on entities (creatures, capture items):
`api.onUseEntity(fn)` runs `fn(api, game, entity, ctx)` before the vanilla
interact packet, and `true` consumes the click, like `api.onUseBlock` for
blocks. `ctx.held` is the stack in the hand and `ctx.sneaking` the sneak state.

Three more calls serve mod items and mod panels:

- `api.consumeHeldItem(count = 1)` takes `count` items from the stack in the
  hand and returns the count left, or `false` when the hand is empty. A mod
  item that is used up calls it once per use; both the client slot and the
  singleplayer server copy change, so the hotbar and the saved inventory agree.
- `api.onHud(fn)` runs `fn(api, game, gui)` every frame after the vanilla HUD
  and before any screen. `gui` is the game's own `Gui`: `rect(x0, y0, x1, y1,
  argb)`, `text(s, x, y, rgb, shadow)`, `textWidth(s)`, `width` and `height` in
  GUI units. A frame hook is not needed; a hook that throws is logged and
  skipped.
- `api.registerScreen(name, factory)` and `api.openScreen(name, ...args)` open
  a module screen: the factory gets the game and returns an object with
  `init()`, `render(gui, mx, my)`, `mouseDown(mx, my, button)` and `close()`,
  the same shape a built-in `Screen` uses. The box screen in the creatures
  example is built that way.

```js
api.onUseEntity((api, game, entity, ctx) => {
  if (!ctx.held || ctx.held.id !== myItemId) return false;
  api.consumeHeldItem(1);          // the item is used up
  api.actionBar('one left: ' + 3);
  return true;                     // the game does nothing else with the click
});
api.onHud((api, game, gui) => {
  gui.rect(2, 2, 100, 20, 0xa0000000);
  gui.text('ok', 5, 5, 0xffffff, false);
});
```

Rules: an unknown event name throws at `api.on`. A listener that throws is logged (`[mcjs-mod] <id> event <name> failed: …`) and skipped; it never breaks the game loop. A listener's return value cannot cancel a place or a break — only the older hooks can do that.

## 2.7 Per-mod save data

```js
api.data.set('ticks', 12);
api.data.get('ticks', 0);   // 12
api.data.keys();            // ['ticks']
api.data.delete('ticks');
api.data.flush();           // write it out now
```

Needs the `storage` permission.

- One JSON object per mod, held under the mod's own id.
- The runtime installs the host: `setDataHost({ load(modId), save(modId, obj) })`, backed by the platform file store at `mod-data/<modId>.json` (JSON text, `TextEncoder` / `TextDecoder`). Two mods can never share a key.
- `api.data.set` writes through at once. `flushModData()` writes every loaded mod.

## 2.8 Permissions

| Permission | What it allows | Api calls |
| --- | --- | --- |
| `content` | add blocks, items, recipes, block entities, loot | `registerBlock`, `registerItem`, `registerRecipe`, `registerBlockEntity`, `registerLoot` |
| `world` | read and write blocks, chunks, light, biomes | `api.world()` |
| `player` | read and move the player, apply a status effect to it | `api.player()` including `effect` and `clearEffect` |
| `storage` | keep save data | `api.data.*` |
| `chat` | print to chat and the action bar | `api.chat`, `api.actionBar` |
| `commands` | add chat commands | `api.command` |
| `render` | replace the renderer | declared and accepted in a manifest; nothing checks it yet, because `api.setRenderer` is not wrapped (see "What is left") |

`checkPermission(manifest, perm)` throws `Mod <id> is not allowed to use <perm>: add it to the manifest permissions`. The wrappers cover `world`, `player` and `chat` when those calls exist on the api object already, and the content and data calls check `content` and `storage` directly. Events (`api.on`) need no permission. `render` is reserved for the renderer swap; the wrapper is not in place yet, so say so in a report rather than assume it is enforced.

## 2.9 Chat commands

```js
api.command('apitest', ({ args, reply }) => reply('hello'));
```

Kept in `mod-api.js` (`listModCommands()`, `runModCommand(name, args, reply)`), returns `true` when a mod handled the name. The chat screen does not call `runModCommand` yet — see "What is left".

## 2.9.1 Status effects a mod can apply

```js
const p = api.player();
p.effect('jump_boost', 1, 1);   // name, seconds, amplifier (0 = level I)
p.clearEffect('jump_boost');    // remove it again
```

The effect goes through the local server, so the client's own physics sees it: a jump boost really raises the jump, a speed effect really makes the player faster. It is a normal vanilla effect, so it shows in the effect list with its own timer.

- `effect(name, seconds = 5, amplifier = 0)` returns `false` when there is no local server (a LAN client), so a mod can tell the player instead of doing nothing. An unknown name throws.
- `clearEffect(name)` removes the effect and returns `false` without a local server.
- Names: `speed`, `slowness`, `haste`, `mining_fatigue`, `strength`, `instant_health`, `instant_damage`, `jump_boost`, `nausea`, `regeneration`, `resistance`, `fire_resistance`, `water_breathing`, `invisibility`, `blindness`, `night_vision`, `hunger`, `weakness`, `poison`, `wither`, `health_boost`, `absorption`, `saturation`, `glowing`, `levitation`, `luck`, `unluck`.
- Needs the `player` permission.

## 2.9.2 The Mod Generator (local, offline)

Modules screen -> **Generate**. The user types a plain description, the app builds a real pack from it and installs it. No AI service, no network call, no key, no cost.

`app/js/modules/generator.js` is pure JavaScript (no DOM), so the tests import it in Node:

- `parseDescription(text)` -> a spec: `kind`, `colour`, `light`, `hardness`, `drops`, `effect`, `recipe`, `events`, `command`, `config`, `unsupported`, `understood`.
- `parseClause(clause)` -> the features of one clause plus `residue` (the words no construct used).
- `generateMod(text, opts)` -> `{ ok, manifest, source, pixels, dataUrl, unsupported, summary, notes }`, or `{ ok: false, nothing: true, unsupported }` when no part of the text can be expressed. Only empty text throws.
- `packBytes(result)` -> the pack file: the `//mcjs-module {...}` manifest line, then the module source.
- `pixelsToPng(pixels)`, `dataUrlFor(pixels)` -> the 16x16 texture as a PNG data URL (stored-deflate IDAT with correct CRC and Adler-32).

Vocabulary: colours (`COLOURS`), block words (`block`, `cube`), item words (`gem`, `crystal`, `shard`, `ingot`, `item`, `orb`, `charm`, `amulet`, `ring`, `token`, `pearl`), light words (`glow`, `glowing`, `shines`, `lamp`, ...), hardness (`hard`, `soft`, ...), effects (`jump`, `higher`, `speed`, `faster`, ...), `command <name>`, `config <key> <value>`, drops (`drops`, `breaks into`, `gives`), `when broken`, `when placed`, recipes (`turns 4 stone into a gold ingot`, `crafted from 4 stone`), and the vanilla item and block names in `VANILLA`.

Rule: every part of the description the grammar cannot express is returned verbatim in `unsupported` and shown on the screen in the "Makes:" line. A clause is only silent when a construct used all of its words. Examples from the tests:

| Description | `unsupported` |
| --- | --- |
| `a purple block that sets you on fire` | `["sets you on fire"]` |
| `a block that gives you 5 diamonds` | `["gives you 5 diamonds"]` |
| `a blue block that flies and shoots lasers` | `["flies", "shoots lasers"]` |
| `make a rocket that flies to the moon` | `["rocket that flies to the moon"]`, and nothing is built |

The manifest is checked with `validateApiManifest` before it is returned, so a generated pack can never fail to install. A block mod asks for `content`; an effect mod also asks for `player` and `chat`; a command mod asks for `commands` and `chat`; a config mod asks for `storage`.

`app/js/gui/screens/mod-generator.js` (`ModGeneratorScreen`) shows the idea field, the editable name, a 3x preview of the generated texture, the "Makes:" line, and a scrollable source viewer. **Install** writes the pack through `installBytes()` and reloads the page.

`tests/test-generator.mjs` covers it: 84 checks (vocabulary, every template, the unsupported rule, a bad manifest, PNG/zlib, determinism).

## 2.10 How the game uses the registry

`app/js/assets.js`, inside `loadResources` (so a pack reload picks mod content up again):

- after `applyPackModels`: `Object.assign(this.models, modContent().models)` and the same for `blockstates` (add only, never replace an engine name)
- after `applyPackTextures`, before `atlas.build`: every `modContent().textures` entry is added to `files` as `name -> () => bytes`, so the normal decode -> atlas path builds the sprite
- before `initBlocks`: `pushModBlockRows(this)` adds engine-shaped rows to `this.data.blocks` (guarded by id, so a second load cannot duplicate them)
- after `initBlocks`: `registerModBlocks()` calls `registerBlockDef(...)` for each mod block with the full renderer def (full cube, no model offset, opaque). The def carries `modBlock: true`, and `app/js/game/interaction.js` `_itemBlockId` accepts a mod block id as its own placing item, so the player places the block from the creative tab with a normal right-click
- `mergeModItems(this)` puts mod items into `itemsById` / `itemsByName` (guarded by `has`)

Every helper returns at once when `modContent()` is empty, so vanilla and existing packs are untouched.

`app/js/world/blocks.js`:

- `registerBlockDef(def)` — writes `blocks[def.id]` and `blocksByName[def.name]`; throws for an id below 343, above the table, or the same id with a different name. A same-name re-register replaces the def (that is a resource reload).
- `engineMaxBlockId()` — the highest engine id `initBlocks` saw (342 today).

`app/js/game/crafting.js`:

- `addShapedRecipe({ result, shape, keys })` and `addShapelessRecipe({ result, ingredients })` — build the exact entry shapes `initRecipes` builds and push into `allShaped` / `allShapeless`, so `craftResult` matches them with no other change
- `initRecipes` re-applies the mod recipes after a resource reload, so a pack change cannot wipe them
- `modRecipeCount()` — shaped + shapeless count (for tests)

`app/js/modules/runtime.js`:

- `installModDataHost()` (called once at module load) installs the `setDataHost` host over `platform().files`
- in `loadModule`, after `checkCore`: `validateApiManifest(manifest, { installed })`, then `api.apiVersion`, `api.manifest` (frozen) and `attachContentApi(api, manifest)` — before any pack code runs. The built-in ids skip these checks so the shipped parts keep their old path.
- `callWorldStart()` emits `world:load`; `callWorldStop()` emits `world:save`

`app/js/main.js` — after `loadInstalledModules()` resolves, if the registry holds any block, item or texture, it runs `game.reloadResources()` once and adds every `modContent().recipes` entry through `addShapedRecipe` / `addShapelessRecipe` (each entry is marked `_added`, so a second pass cannot duplicate it). With no mod content the block does nothing, so the boot is unchanged.

## 2.11 The worked example

`examples/api-test.zip` (built by `tools/make-api-test.mjs`, sources in `examples/api-test/main.js` and `examples/api-test/manifest.json`) adds one block with its own texture, one item with its own texture, one recipe, a tick counter and a `/apitest` command.

```js
export function activate(api) {
  const asset = (path) => {
    if (api.assets && typeof api.assets.bytes === 'function') return api.assets.bytes(path);
    const files = api.packFiles && api.packFiles();
    const hit = files && files.get(path);
    if (!hit) throw new Error('api-test: missing pack asset ' + path);
    return hit;
  };

  const block = api.registerBlock({
    name: 'api_block', displayName: 'API Block',
    texture: asset('assets/block/api_block.png'), hardness: 2, light: 0, opaque: true,
  });

  const gem = api.registerItem({
    name: 'api_gem', displayName: 'API Gem',
    texture: asset('assets/item/api_gem.png'), stackSize: 64,
  });

  api.registerRecipe({ result: { id: block.id, count: 1 }, shape: ['GGG', 'GGG', 'GGG'], keys: { G: { id: gem.id } } });

  api.data.set('ticks', api.data.get('ticks', 0));
  api.on('server:tick', () => {
    const n = api.data.get('ticks', 0) + 1;
    api.data.set('ticks', n);
    if (n % 100 === 0) { api.data.flush(); api.chat('api-test: ' + n + ' ticks'); }
  });

  api.command('apitest', () => {
    api.chat('api-test ticks=' + api.data.get('ticks', 0) + ' block=' + block.id + ' item=' + gem.id);
  });
}
```

## 2.12 Tests

- `tests/test-mod-api.mjs` — 116 checks: manifest version, dependencies, permissions, id allocation above 342 and 441, no id reuse (a second registration of the same name reuses the first id), flat names, blockstate/model/texture records, item models, recipe validation, event delivery and listener isolation, per-mod data namespaces, permission denial, `clearModState`, the multi-state `variants` block models, creative entries and cross-mod services.
- `tests/test-machines-mod.mjs` — 75 checks: the real `examples/create-machines.js` pack on the real registry with a fake world — shaft chains along the axis, the 90 degree cogwheel turn, belt item movement at the rotation speed, the belt's light top and its moving stripe frames (decoded from the pack's own PNGs), the press conversions, save and resume of the block states and block entity data, the rotation service, no work with no player near, and a second activation that keeps its ids and adds no duplicate content.
- `tests/test-mod-regression.mjs` — 91 checks: every shipped example pack (`hello-js.js`, `hello-python.py`, `wasm-add.zip`, `lod-levels.zip`, `raytracer.zip`, `terrain-rt.zip`) still detects and parses the same (id, name, version, type, entry, zip contents and `assets` list), still passes the old `validateManifest`, and passes the new v1 validator with `apiVersion` defaulting to 1.
- `tools/make-api-test.mjs` — builds `examples/api-test.zip` (2,785 bytes) from source, with its own PNG writer and the game's own zip writer.
- `tests/test-generator.mjs` — 84 checks: the vocabulary, every generator template, the "every part reported" rule (unknown verbs, adjectives and whole clauses), a bad manifest, the PNG writer and determinism.

## 2.12.1 Machines: multi-state blocks, creative entries, services

The Create Machines example (`examples/create-machines.js`) needed four small
things the v1 api did not have. Each one is additive: a pack that does not use
it behaves exactly as before.

### Multi-state block models

`api.registerBlock` takes an optional `variants` array: one entry per block
state meta value, index = meta `0..15` (a 17th entry is ignored). Each entry is
`{ textures, model?, elements?, meta? }`.

- `textures`: a map of the face keys the model names (`all`, `top`, `bottom`,
  `side`, `north`, `south`, `east`, `west`, or any key of your own) to PNG
  bytes. Each key becomes its own atlas sprite `block/<flat>_<i>_<key>`.
- `model`: the parent model, e.g. `block/cube_all` or `block/cube`.
- `elements`: model boxes, the same JSON a resource pack model uses. Face
  textures refer to the keys as `#side`. With `elements` the model has no
  parent. A face named `all` in an element is expanded to the other five
  faces, so `{ up: { texture: 'top' }, all: { texture: 'side' } }` textures a
  whole cube.

The blockstate gets one variant per entry, keyed `meta=0`, `meta=1`, ... The
renderer fills in a `meta` property for every block registered here
(`app/js/world/blockstates.js`), so the block state itself — which the world
save keeps — decides the look. A plain `texture` still makes the old full cube
with the `normal` variant.

```js
api.registerBlock({
  name: 'shaft', displayName: 'Shaft', opaque: false,
  variants: [
    { textures: { side: sidePng, end: endPng },
      elements: [{ from: [7,0,7], to: [9,16,9], faces: {
        up: { texture: '#end' }, down: { texture: '#end' },
        north: { texture: '#side' }, south: { texture: '#side' },
        west: { texture: '#side' }, east: { texture: '#side' } } }] },
  ],
});
```

### Creative entries

`api.registerCreativeItem({ item, tab?, damage? })` puts a registered mod block
or item into a creative tab. The 14 vanilla 26.3 tab labels, in display order,
are `buildingBlocks`, `coloredBlocks`, `natural`, `functional`, `redstone`,
`hotbar`, `search`, `tools`, `combat`, `foodAndDrink`, `ingredients`,
`spawnEggs`, `op` and `inventory`; the default is `functional`. Legacy 1.8
labels are still accepted as aliases (`decorations` and `misc` map to
`functional`, `transportation` to `tools`, `food` to `foodAndDrink`, `brewing`
and `materials` to `ingredients`). The entry also joins the search tab. It
needs the `content` permission and works on a name (`'my-mod:gem'`) or an id.

### Services between mods

One mod can offer a named object and another can use it:

```js
api.provide('rotation', { speedAt, setSpeed, networkSize });
const rotation = api.service('rotation');   // null when nobody provides it
api.services();                             // names on offer
```

`api.provide` returns a function that withdraws the service. Services need no
permission and are cleared with the rest of the mod state.

### Block right-click, and items in the world

`api.onUseBlock(fn)` runs on a right-click on a block before the game uses or
places anything. `fn(api, game, x, y, z, state, ctx)` gets `ctx.face` and
`ctx.sneaking`; return `true` to consume the click (no use packet, no block
placed). This is how the hand crank starts and a machine reports its speed.

`api.world()` gained four calls for machines that move items:

| Call | What it does |
| --- | --- |
| `drops(x, y, z, r)` | copies of the items lying within `r` blocks: `{ id, x, y, z, item }` |
| `moveDrop(id, x, y, z)` | move a drop to a spot; the client sees it at once |
| `setDropItem(id, item)` | replace the stack a drop carries |
| `dropItem(x, y, z, item, motion)` | throw an item into the world; returns the drop id |

`setBlock` now writes through the local server in singleplayer, so the change
is saved and reaches the client; `setBlockClient` writes the client world only
(a look that needs no save). On a LAN client there is no local server, so both
write the client world and say so in the docs.

## 2.12.2 Converted blocks: placement, shapes and behaviour

The Fabric converter (`app/js/modules/fabric.js`, Convert screen) emits packs
that use one more option of `api.registerBlock`:

```js
api.registerBlock({
  name: 'gantry_shaft', displayName: 'Gantry Shaft',
  placement: 'facing',            // 'facing' | 'axis' | 'half' | 'both'
  variants: [{ textures: { side: png, end: png }, elements: [ ... ] }],
});
```

- `placement` picks the meta value when the player places the block, from the
  look direction (or the clicked face for `axis`/`half`). Meta 0 is the first
  blockstate variant the converter registered, then 1, 2, 3 … so a machine
  faces the player and a pillar stands up. The singleplayer server reads the
  rule through `modPlacementOf(id)` (`modules/shared.js`).
- `elements` are the jar's own model boxes, so a slab is a slab and a fence is
  a fence, not a cube. Their face textures come from the jar's own PNGs.
- `light` comes from the block's name (a lamp or lantern lights the room).
- A block whose blockstate has a `lit`/`powered` key toggles on a right-click
  (`api.onUseBlock`), so the two looks the jar ships both show.

## 2.13 What is left for the next pieces

Registered but not driven by the host yet — do these next, in this order:

1. **Block-entity dispatch.** `registry.blockEntities` holds the callbacks, but nothing calls `onCreate` / `onTick` / `onDestroy` yet. The host must keep a per-world position table (in the mod's own save data) and call them from the tick and break paths.
2. **Loot dispatch.** `registry.loot` holds the rules; the block-break path must ask them for the drops before the vanilla drop table runs.
3. **Chat command dispatch.** `runModCommand` / `listModCommands` exist; the chat screen must call them (and show the name in `/help`).
4. **`player:join`, `player:leave` and `entity:hurt`** events: `runEntityHurtHooks` is exported but no host code calls it yet.
5. **`api.assets.bytes(path)`** — the sample mod uses `api.packFiles()` today; add the small reader so packs have one obvious call.
6. **Mob AI hooks** — a mod cannot change mob goals or spawn rules yet. This needs a goal registry on `local/mobs.js` and an event to add goals.
7. **Client render hooks** — no per-frame draw or block-entity renderer hook; `api.setRenderer` replaces the whole renderer, which is too coarse for a block model.
8. **The mod generator on top of this API** — `prompt.js` (`API_SUMMARY`) and `ai-maker.js` still describe api v2 only. They must describe `registerBlock` / `registerItem` / `registerRecipe` / `api.on` / `api.data` and the manifest fields `apiVersion`, `dependencies`, `permissions`, so the AI flow can make a content mod.
