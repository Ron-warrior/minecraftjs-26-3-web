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

## Safety

A module runs code in the tab. The manifest check cannot stop bad code.
The AI prompt tells the AI not to fetch remote code, but check the code
before you install it. Share the source. Check it before you import.
