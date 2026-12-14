# Create Machines

A native Create-style machine mod: hand crank, shafts, cogwheels, belts and a
mechanical press. It is one `.js` pack on the modding API v1, so it needs no
build step. Install it on the Modules screen: the row **Create Machines
(example)** has an **Install** button. **Import Module** with
`examples/create-machines.js` does the same thing.

The Create jar can never convert — its machines are Java code. This mod shows
what our own API can do instead: real machines from ordinary JavaScript.

## Machines

| Block | What it does |
| --- | --- |
| Hand Crank | Rotational source. Right-click to start or stop it. One click runs at speed 4 for 10 s. |
| Shaft | Carries rotation to the shafts that touch it along its own axis. Placed along the axis you look at (up/down = Y, else X or Z). |
| Cogwheel | Turns the rotation by 90 degrees when two cogwheels (or a cogwheel and a shaft) touch. Its texture turns while it runs. |
| Belt | Conveyor. Items on it move along it at a speed set by the rotation and fall off the far end. Belts pass rotation on end to end. Its light top has stripes that move while it runs. |
| Mechanical Press | Sits above a belt, gets rotation from it, and presses the item that passes under it. The head moves down and up again. |

Press table: iron ingot → iron sheet, gold ingot → gold sheet, cobblestone →
gravel, gravel → sand.

Recipes: shafts from logs and iron, cogwheel from iron and planks, belts from
planks and iron, press from iron and cobblestone, crank from iron. Everything is
also in the creative **Redstone** tab.

## Rotation rules

- A crank drives everything that touches it.
- Shaft to shaft only along the shaft axis; side by side they do nothing.
- A cogwheel passes rotation to any machine that touches it — that is the 90
  degree turn.
- Belts and presses take rotation; belts pass it to the next belt in line and to
  the press above them.

## Save and reload

The block state meta carries the look and the orientation (shaft axis, cogwheel
frame, belt direction and stripe frame, press head), so it is part of the world
save. The crank
run time is block entity data, which the host saves with the mod's data. A
reload restores both, so a crank that still has time left keeps turning.

## For other mods

```js
const rotation = api.service('rotation');
rotation.speedAt(x, y, z);        // rotation speed at a machine
rotation.setSpeed(x, y, z, 8);    // force a speed on a machine
rotation.clearSpeed(x, y, z);
rotation.networkSize();
rotation.stats();                 // { pressed, moved }
```

## Chat commands

- `/machines` — network size and counters.
- `/machines speed <x> <y> <z> <n>` — force a speed on one machine.

## Notes

- Textures are drawn inside the pack (a small PNG writer), so the pack is one
  file with no assets.
- The tick cost per machine is one Map lookup. The network is rebuilt only when
  a machine is placed or broken and every 40 ticks, and no machine work runs
  when the player is more than 48 blocks away.
