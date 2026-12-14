# MCJS 26.3 — handoff for the next AI

You are taking over a browser Minecraft 26.3 clone written in JavaScript. This file is the whole context: what it is, how to run it, what is done, what is broken right now, and the rules the owner cares about.

Read this file first, then the code. Do not trust any claim here about the live site: check the live site yourself.

## What this is

- A Minecraft Java 26.3 client and world in one page. No Java, no server: it runs in the browser.
- Singleplayer: its own world generator on 26.3 data, its own authoritative game server inside the page, real Minecraft save files (level.dat plus region files) with zip export and import.
- Multiplayer: "Open to LAN" - host in one tab, guest joins from a second tab on the same machine. Playing from a different device is not done yet.
- A mod API and an AI-assisted mod generator exist in a basic form.
- Live site: https://minecraftjs-26-3-web-7nnkbz.freebuff.site - the game is on /play.
- The repo is Ron-warrior/minecraftjs-26-3-web, branch main.

## Owner's rules - follow these exactly

1. Never break what works. The live site must boot, load a world and play after every deploy.
2. The goal is parity with vanilla Minecraft Java 26.3: features first, then the look.
3. No scope cuts. If a thing is truly impossible, say why in plain words and give the closest real alternative. Never quietly reduce the goal.
4. Write plain English, short sentences, active voice. He reads on a phone.
5. Check the live site in a real browser before you say something works. A local build passing is not proof.

## How to build and test

    npm install          # first time only
    npm test             # the full suite (long; it prints a pass/fail count)
    npm run build:share  # builds the single shareable HTML
    npm run dev          # local dev server on port 3000

Where things live:

- app/js/local/ - the singleplayer side. server.js is the big authoritative in-page server. gen263.js is the 26.3 generator adapter. gen-bundle.js is the built generator worker bundle: do not hand-edit it, run the build. worldgen.js is the older 1.8 generator, still the fallback. anvil.js is the save format (level.dat, region files, NBT, light, block entities). mobs.js. LAN lives in the lan-*.js files plus app/js/net/. Vanilla rules are in vanilla/ (arrows, effects, explosions, decorate).
- app/js/render/ - renderer, mesher, culling.
- app/js/net/ - protocol, packets, LAN transport.
- tests/ - the suite, run by bash tests/test-263-all.sh.
- out/ - notes from the previous AI. out/join-run.md holds the two-player test tables.

There is a dev console on window.mcjsserver (dev build only): server, generator, state(), block(x,y,z), give, testplace, testpos, health, god, creative, explode, tick, save, saveFormat, exportZip, importZip, chunkHash, decorateChunk, findBiome, setTime, countBlocks. Use it for checks. It is far faster than clicking through menus.

To get into a world from a script: the screens are on window.game.screens.current.buttons, and each button has a label and an onClick(). That is the quickest way in.

## World data model - get this right

- The world runs y = -64 to 319, which is 24 sections per chunk. MIN_Y = -64.
- A chunk holds secs: an array of 24 arrays of block ids. -1 means "not allocated". It does not mean air.
- Section index sy 0 is base y = -64, so base y = sy * 16 - 64. Two serious bugs came from this. The culler used floor(camY / 16) instead of floor((camY + 64) / 16), and the renderer placed sections at sy * 16 instead of sy * 16 - 64. Both are fixed now. If the world looks empty, or terrain floats in the sky, check those two lines first.
- Chunks are keyed "dim:cx,cz".

## What is already done

Combat and survival: bow and arrow to vanilla rules with all bow enchantments, tipped arrows, real explosion maths for TNT, creeper, ghast, bed and anchor, mob damage with armour, Sharpness/Smite/Bane, food and hunger, fall damage, XP orbs with the real level curve, Fortune and Silk Touch drops, blast furnace and smoker, farmland trampling, and redstone that survives save and reload.

World: the 26.3 generator (a chunk went from 6,721 ms to 264 ms), per-section biomes, SkyLight and BlockLight nibble-packed, five block entities round-trip (spawner, banner, skull, jukebox, daylight detector), and the world height -64 to 319.

Saving: real level.dat and region files, zip export and import, and the game reads its own export back block by block.

Two players: Open to LAN in two tabs, one host session with a swappable peer so a guest can rejoin, shared blocks, chat, time, mobs, items, arrows and explosions, guest melee with real enchant damage, death animation, a dead-guest watchdog, and a strict 20 ticks per second clock.

## Broken right now - fix these first

1. A large grey, untextured, stair-shaped mass floats in the sky, in the top third of the screen in a fresh survival world. The ground draws fine. It looks like a few sections drawn at the wrong height, or drawn without their texture.
2. Looking up and down does not work. Mouse movement changes yaw but pitch stays 0, so the player can never look at the ground or the sky. Find where pitch is written and where it is clamped.

## Still missing, in priority order

1. Full item NBT, then scoreboard, advancements, maps and POI data in the save format.
2. Two texture gaps: the lingering potion icon, and a true glowing silhouette for spectral arrows (the renderer has no stencil pass).
3. Play across different devices. This needs a hosted signalling room plus a relay. It cannot work on a static site alone, and the owner has not chosen a host or paid for one. Do not fake it.
4. The mod API rebuild.
5. A Fabric mod converter, with a real attempt at Sodium and Iris.

Done since: real structure starts in world generation. The 26.3 and 1.8
generators keep a `structureStarts` map per chunk (type name, id, chunk x/z,
bounding box), the region writer saves it in the vanilla `structures.starts`
shape, and `structuresAt(cx, cz)` lists it after save and reload.
`tests/test-structure-starts.mjs` holds 34 checks; see section 4a of
`docs/vanilla-gaps-26.3.md`.

## Tried and rejected - do not redo these

- The Rust/WASM section mesh queue: measured 0.17x down to 0.01x the speed of the JavaScript. The JS queue stays.
- Rust/WASM particles: slower than the JS loop. The JS loop stays.

## Known limits, stated plainly

- Modern blocks map to the nearest old block id where the engine has no id for them.
- There is no stencil pass, so a real glowing outline is not possible yet.
- The GitHub copy of the 645 KB app/js/local/server.js has been hard to push at times. Push one file per call and read it back to confirm the size.
