# Modules

The game ships in parts. The core page holds the title screen, options,
graphics and shared data. Two larger parts load on first use:

- **Singleplayer** — worlds, world generation and mobs. It downloads the
  first time you click Singleplayer.
- **Multiplayer** — server connections, proxies and skins. It downloads the
  first time you click Multiplayer.

After the first download, a part works offline. The browser saves it in
IndexedDB on this device.

Open the **Modules** button on the title screen to manage parts:

- **Download** fetches one part now.
- **Delete** removes the saved copy. It downloads again on first use.
- **Sounds** works the same way. Delete stops all sound reads and clears
  the saved sound files. Download turns sounds back on. Sound files then
  return as the game uses them.
- **Import Module** installs a pack you choose (`.js`, `.py`, `.wasm` or
  `.zip`). The game reads the manifest, then asks you to confirm. A module
  runs code in this tab, so only import files from people you trust.
- **Make with AI** helps you build a module with the AI you like. The game
  never calls AI and needs no AI key. Read the next part.

## Make a module with AI (copy-paste)

1. On the Modules screen, press **Make with AI**.
2. Type your idea in box 1. You can also paste extra text or code in box 2.
3. Press **Copy Prompt**.
4. Paste the prompt into any AI chat (ChatGPT, Claude, Gemini, a local
   model, any AI you trust).
5. Copy the AI reply. Paste it into box 3 here. Press **Check Reply**.
6. Press **Install Module**. The module starts right away, or on next use
   if it only adds hooks for a world.

In chat, type `/make` plus your idea to open the same screen with the idea
already filled in.

The game checks the reply before it installs: the first line must be a
valid manifest, and JavaScript modules must have `activate(api)`. Text
before or after the code, and markdown code fences, are fine.

## Module packs and languages

A module pack is one of four shapes:

- `.js` — one JavaScript file. This is the normal shape.
- `.py` — one Python file. It runs through Pyodide, which the page loads
  from a CDN on first Python module use. If you are offline and Pyodide is
  not cached, the load fails with a clear error.
- `.wasm` — only inside a zip pack, with a small JavaScript glue file.
- `.zip` — `manifest.json` at the root, plus the entry file and any extra
  files. The entry may be JavaScript, Python, or WASM with glue.

Other languages join by compiling first:

- TypeScript → compile to JavaScript (esbuild or tsc), then ship `.js`.
- Rust, C, C++ → compile to WebAssembly, ship a zip pack with
  `manifest.json`, the `.wasm` file, and a JS glue file that exports
  `activate(api)`.
- Java, Kotlin, C# → compile to JavaScript or WASM with a tool for the
  browser (for example TeaVM, GWT, CheerpJ or a WASM port), then ship as
  above. The game does not bundle those compilers.

Cross-language calls between the game and a module use JSON text. Errors
come back as data (`{"__error": ...}`), never as crashes in the game.
JavaScript and WASM glue get the real `api` object in `activate(api)`.
Python modules talk through the host shim (`mc.call_host(name, json)`).

## Make a module by hand

A JavaScript module is one file. The first line names it:

```js
//mcjs-module {"id":"my-mod","name":"My Mod","version":"1","core":"core@1","entry":"my-mod","description":"Does a thing"}
```

A Python module uses the same line with `#` instead of `//`, and its type
is `python`. Zip packs put the same JSON in `manifest.json` instead.

Rules:

- `id` uses letters, numbers and `-`. It is the file name without the
  extension.
- `entry` is the file name in the pack, or the same name as `id` for a
  single file.
- `core` must be `core@1` for this build.
- The game checks the manifest before it runs any code in the pack.

When the module loads, the game calls `activate(api)`:

```js
export function activate(api) {
  api.registerScreen('my-screen', (game, parent) => new MyScreen(game, parent));
  api.onWorldStart(() => {});
  api.onWorldStop(() => {});
}
```

## The api (v2)

`api.game()` gives the running game or `null`. `api.platform()` gives
files, audio and sockets. On top of that, a module can use the whole game:

- `api.world()` — `getBlock`, `getState`, `setBlock`, `setBlockId`,
  `heightAt`, `raycast`, `biomeAt`, `lightAt`, `isLoaded`, `getChunk`.
- `api.player()` — `pos`, `yaw`, `pitch`, `velocity`, `teleport`,
  `setVelocity`, `heldItem`.
- `api.camera()`, `api.input()` — current view and key state.
- `api.onFrame(fn)`, `api.onTick(fn)`, `api.onKey(fn)`,
  `api.onChat(fn)`, `api.onBlockBreak(fn)`, `api.onBlockPlace(fn)` —
  hooks. Return `true` to consume the key, swallow the chat line, or cancel
  the break or place. Each hook call returns an unsubscribe function.
- `api.chat(text)`, `api.actionBar(text)` — show text to the player.
- `api.sound(name, { volume, pitch })`, `api.soundAt(...)` — play sounds.
- `api.storage.get/set/remove` — small JSON store for this module only.
- `api.log/warn/error`, `api.every/after/once`, `api.now()`.
- `api.shared()` and `api.blocks` — the core tables.
- `api.registerScreen(name, factory)`, `api.openScreen(name, parent)`,
  `api.closeScreen()` — screens, like the game screens.
- `api.onWorldStart(fn)`, `api.onWorldStop(fn)` — run when a world starts
  or ends.

Screens use the same classes as the game screens. Import them at the top
of your module:

```js
import { Screen, Button, tr } from '__mc_shared__';
```

In a built module bundle the game swaps `__mc_shared__` for the core
objects, so your module uses the one shared copy of each class.

## Replace the renderer, or the game

`api.renderer()` returns the real renderer. `api.setRenderer(custom)`
replaces it. A custom renderer is a plain object. Give any of these
methods; methods you leave out keep the built-in behaviour:

`render`, `renderBlank`, `renderPanorama`, `setCamera`,
`updateEnvironment`, `cull`, `tick`, `resize`, `setSectionMesh`,
`removeSection`, `removeChunk`, `clearSections`, `invalidateVisibility`,
`setOutline`, `setBreakProgress`, `setBreakProgresses`.

Each method gets the same arguments the game passes to the built-in
renderer, and runs with your object as `this`. The game also writes plain
fields on the renderer (`renderDistance`, `gamma`, `camPos`, `sections`,
and hooks like `drawEntities` and `opaqueAt`); those stay on the built-in
instance, so read them there if you need them. Pass `null` to
`api.setRenderer` to restore the built-in renderer.

A module can go further: use the hooks and the raw game object from
`api.game()` to change play itself — new input rules, new world edits,
chat commands, per-frame drawing. The api is a door, not a cage. Guard
world and player access: they may not exist when a hook fires.

Example — save a line to a file when a world starts:

```js
//mcjs-module {"id":"world-log","name":"World Log","version":"1","core":"core@1","entry":"world-log"}
export function activate(api) {
  api.onWorldStart(() => {
    const g = api.game();
    if (g) api.platform().saveFile('chat.txt', new TextEncoder().encode('started\n'));
  });
}
```

## Share a module

1. Write the pack (`.js`, `.py`, or `.zip`).
2. Test it.
3. Send the file.

Players install it with **Import Module** on the Modules screen. Installed
third-party modules start on their own when the game boots.

## Working examples

Six packs show each shape. Each one works as it is. Download one,
then use **Import Module** on the Modules screen to install it.

- [JavaScript example](/examples/hello-js.js) — one file, `hello-js.js`.
- [Python example](/examples/hello-python.py) — one file,
  `hello-python.py`. Python runs through Pyodide.
- [WASM zip example](/examples/wasm-add.zip) — one zip pack with three
  files at the zip root: `manifest.json`, `main.js`, and `main.wasm`.
- [LOD Levels example](/examples/lod-levels.zip) — one zip pack, four
  languages together. JavaScript glue, Rust WASM maths, a Python
  planner, and a Kotlin planner as source. See the next part.
- [Raytracer example](/examples/raytracer.zip) — one zip pack that traces
  real light rays through the blocks around you. Rust WASM tracing core,
  Python sun/plan helpers, Kotlin mirror. See the next part.
- [Terrain RT example](/examples/terrain-rt.zip) — the full example. One
  mod where LOD distance terrain and ray tracing share one scene and
  need each other. See the next part.

### JavaScript example

One file. The `id` is `hello-js`. The file name is `hello-js.js`.

```js
//mcjs-module {"id":"hello-js","name":"Hello JS","version":"1","core":"core@1","entry":"hello-js.js","type":"js","description":"Says hello in chat when a world starts."}

export function activate(api) {
  api.onWorldStart(() => {
    api.chat('Hello from the hello-js module.');
  });
}
```

### Python example

One file. The `id` is `hello-python`. The file name is
`hello-python.py`. The first line uses `#` in place of `//`.

```python
# mcjs-module {"id":"hello-python","name":"Hello Python","version":"1","core":"core@1","entry":"hello-python.py","type":"py","description":"Says hello in chat when a world starts. Python runs through Pyodide."}

import json

from mc_api import mc


@mc.register("mc_activate")
def activate(api_json):
    mc.call_host("log", json.dumps("hello-python loaded"))
    return "ok"
```

Python code calls the game with `mc.call_host(name, json)`. It gets JSON
text back. A failed call returns `{"__error": "..."}`.

### WASM zip example

One zip file. Three files sit at the zip root. There is no folder inside
the zip.

```
manifest.json
main.js
main.wasm
```

`manifest.json` names the other two files. `entry` is the `.wasm` file.
`main` is the glue file.

```json
{
  "id": "wasm-add",
  "name": "WASM Add",
  "version": "1",
  "core": "core@1",
  "type": "wasm",
  "entry": "main.wasm",
  "main": "main.js",
  "description": "Adds two numbers in WebAssembly and says the answer in chat."
}
```

`main.js` is the glue file. It starts the `.wasm` file, calls its `add`
function once, and writes the answer in chat when a world starts.

```js
const imports = window.__mcWasmImports;
const bytes = window.__mcWasmBytes;

let wasm = null;
async function start() {
  if (!wasm) {
    const { instance } = await WebAssembly.instantiate(bytes, imports);
    wasm = instance.exports;
  }
  return wasm;
}

export async function activate(api) {
  const core = await start();
  const answer = core.add(20, 22);
  api.log('wasm-add: add(20, 22) = ' + answer);
  api.onWorldStart(() => {
    api.chat('WASM Add: 20 + 22 = ' + answer);
  });
}
```

The `.wasm` file exports one function: `add(a, b)`. It returns `a + b`.

### LOD Levels example (multi-language)

One zip pack. Four languages work together in one mod. Download
[lod-levels.zip](/examples/lod-levels.zip), then use **Import Module**
on the Modules screen to install it. Start a world. Terrain past the
chunk edge stays visible: flat-shaded columns at 2 blocks per cell,
then 4, then 8.

Files in the zip:

```
manifest.json          name card (id lod-levels, entry main.js)
main.js                JavaScript glue
lod_core.wasm          Rust core
python/lod_plan.py     Python planner
kotlin/LodPlan.kt      Kotlin planner (source only)
```

Who does what:

- **JavaScript** (`main.js`) — the glue. It gets the real `api`, opens
  the `/lod` screens, owns the tick budget, builds meshes and draws
  them. It stretches fog and the far plane while it is on.
- **Rust** (`rust/lod_core.rs` → `lod_core.wasm`) — fast maths.
  `avg_top` returns the rounded average of a cell's heights.
  `in_band` tests whether a cell sits in a ring. Numbers in, numbers
  out.
- **Python** (`python/lod_plan.py`) — the planner. `py_plan` decides
  which cells each ring covers. `py_color` holds the colour table.
  `py_stats` writes one status line. It runs in Pyodide and talks to
  the glue with JSON text.
- **Kotlin** (`kotlin/LodPlan.kt`) — the same planner in Kotlin.
  Kotlin has no runtime in the browser page, so this file is **not
  loaded**. It is source you can compare and compile later. To run it,
  compile it to JavaScript or WebAssembly first (Kotlin/JS or a
  TeaVM-style tool), then ship that output with a glue file.

Cross-language rules in this pack:

- JavaScript calls Rust with plain numbers. It calls Python with JSON
  text and reads JSON text back.
- Python calls the game with `mc.call_host(name, json)`. A failed call
  returns `{"__error": "..."}`. It never throws across the bridge.
- If Pyodide cannot load, the glue plans in JavaScript. If the Rust
  core cannot start, the glue averages heights in JavaScript. Both
  fallbacks are full copies, not stubs.

Commands: type `/lod` in chat for settings. `/lod on` and `/lod off`
turn the rings on or off. `/lod clear` rebuilds. `/lod stats` shows
cells, triangles, uploads, and the Rust and Python status.
`/lod debug` opens a debug screen. `/lod off` restores the plain game
view, fog and far plane included.

TypeScript and C, C++ join the same way. TypeScript compiles to
JavaScript. Rust, C and C++ compile to WebAssembly. Java, Kotlin and
C# compile to JavaScript or WebAssembly with a browser tool. To
rebuild the Rust core yourself, compile `rust/lod_core.rs` with rustc
for `wasm32-unknown-unknown` (see the example README).

### Raytracer example

One zip pack. It traces light rays through the blocks around you and
shows the picture in a small window in the corner of your screen.
Download [raytracer.zip](/examples/raytracer.zip), then use
**Import Module** on the Modules screen to install it.

Files in the zip:

```
manifest.json          name card (id raytracer, entry main.js)
main.js                JavaScript glue
rt_core.wasm           Rust ray tracing core
rust/rt_core.rs        Rust core source
python/rt_plan.py      Python sun, plan and material helpers
kotlin/RtPlan.kt       Kotlin planner (source only)
```

Who does what:

- **JavaScript** (`main.js`) — copies the blocks around you into a
  small grid, traces the picture in slices, and draws it in the corner
  window. It also holds the settings, the debug screen, and the
  `/rt` commands.
- **Rust** (`rt_core.wasm`) — the fast trace. It walks each ray
  through the grid, adds sun light and real shadows, and bounces one
  ray off shiny blocks like water and glass.
- **Python** (`python/rt_plan.py`) — the sun path, the row order for
  each frame, and the block material table. It talks to the glue
  with JSON text.
- **Kotlin** (`kotlin/RtPlan.kt`) — the same helpers in Kotlin.
  Source only, not loaded. See its header for how to compile it.

Commands: type `/rt` in chat for settings. `/rt on` and `/rt off`
show or hide the window. `/rt rebuild` re-copies the blocks.
`/rt stats` shows rays traced and frame cost. `/rt debug` opens the
debug screen.

If the Rust core cannot start, the glue traces in JavaScript with
the same maths. If Pyodide cannot load, the glue plans in
JavaScript. The stats screen says which path ran.

### Terrain RT example

One zip pack. One mod. LOD distance terrain and ray tracing in a
single shared scene, where each needs the other. This is the full
example: it shows how far a module can go. Download
[terrain-rt.zip](/examples/terrain-rt.zip), then use
**Import Module** on the Modules screen to install it.

Files in the zip:

```
manifest.json              name card (id terrain-rt, entry main.js)
main.js                    JavaScript glue
terrain_rt_core.wasm       Rust core (LOD + tracing)
rust/terrain_rt_core.rs    Rust core source
python/terrain_plan.py     Python planner + material table
kotlin/TerrainPlan.kt      Kotlin planner (source only)
```

How the two halves depend on each other:

1. **One scene, two views.** The pack reads each column of blocks
   once. Near the player it keeps every block. Farther away it keeps
   one height per coarse cell. Both views come from the same reads,
   so a block you break or place updates both.
2. **LOD cells get traced light.** Each distance cell is shaded with
   real traced sun visibility: a shadow ray marches over the cell
   tops toward the sun, so a far mountain shadows the valley behind
   it in the distance terrain itself. Neighbour height steps add
   small ambient occlusion.
3. **Rays see the distance terrain.** The traced picture in the
   corner window starts in the near blocks. A ray that leaves the
   near grid keeps going over the far heightfield, so distant
   mountains show in the picture and in water reflections. Shadows
   use the same combined scene.
4. **One budget, one planner.** A single per-tick time budget is
   split between building distance cells and tracing picture rows
   (you set the split). One Python planner orders both jobs: cells
   you are looking at are built first, then picture rows. One
   material table colours both halves.

Commands: type `/terrainrt` in chat for settings. `/terrainrt on`
and `/terrainrt off` turn the whole mod on or off. `/terrainrt
clear` rebuilds everything. `/terrainrt stats` shows cells, rays,
shadow hits, and which language paths ran. `/terrainrt debug` opens
the debug screen.

Fog and the far plane stretch while the mod is on, and come back
when it is off — the same rule as the LOD Levels example. If the
Rust core cannot start, the glue uses its JavaScript copies of the
same maths. If Pyodide cannot load, the glue plans in JavaScript.

## Safety

A module runs code in the tab. The manifest check cannot stop bad code.
The AI prompt tells the AI not to fetch remote code, but check the code
before you install it. Share the source. Check it before you import.
