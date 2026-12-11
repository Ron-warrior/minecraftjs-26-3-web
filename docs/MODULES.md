# Modules

The game ships in parts. The core page holds the title screen, options,
graphics and shared data. Two larger parts load on first use:

- **Singleplayer** — worlds, world generation and mobs. It downloads the
  first time you click Singleplayer.
- **Multiplayer** — server connections, proxies and skins. It downloads
  the first time you click Multiplayer.

After the first download, a part works offline. The browser saves it in
IndexedDB on this device.

Open the **Modules** button on the title screen to manage parts:

- **Download** fetches one part now.
- **Delete** removes the saved copy. It downloads again on first use.
- **Sounds** works the same way. Delete stops all sound reads and clears
  the saved sound files. Download turns sounds back on. Sound files then
  return as the game uses them.
- **Import Module** installs a `.js` file you choose. The game reads the
  manifest, then asks you to confirm. A module runs code in this tab, so
  only import files from people you trust.

## Make a module

A module is one JavaScript file. The first line names it:

```js
//mcjs-module {"id":"my-mod","name":"My Mod","version":"1","core":"core@1","entry":"my-mod","description":"Does a thing"}
```

Rules:

- `id` uses letters, numbers and `-`. It is the file name without `.js`.
- `entry` is the same name. This build loads the file by `id`.
- `core` must be `core@1` for this build.
- The game checks this line before it runs any code in the file.

When the module loads, the game calls `activate(api)`:

```js
export function activate(api) {
  api.registerScreen('my-screen', (game, parent) => new MyScreen(game, parent));
  api.onWorldStart(() => {});
  api.onWorldStop(() => {});
}
```

The api gives you:

- `api.game()` — the running game, or `null`.
- `api.platform()` — files, audio and sockets.
- `api.registerScreen(name, factory)` — add a screen other code can open.
- `api.openScreen(name, parent)` — open a registered screen.
- `api.onWorldStart(fn)` — run `fn` when a world starts.
- `api.onWorldStop(fn)` — run `fn` when a world ends.

Screens use the same classes as the game screens. Import them at the top
of your module:

```js
import { Screen, Button, tr } from '__mc_shared__';
```

In a built module bundle the game swaps `__mc_shared__` for the core
objects, so your module uses the one shared copy of each class.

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

1. Write the `.js` file.
2. Test it.
3. Send the file.

Players install it with **Import Module** on the Modules screen.

## Safety

A module runs code in the tab. The manifest check cannot stop bad code.
Share the source. Check it before you import.
