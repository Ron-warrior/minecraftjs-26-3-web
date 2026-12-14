# Create Machines

A native Create-style machine mod: windmill and crank power, shafts, cogwheels,
a gearbox, belts, a mechanical press, a mixer with a basin, a deployer, and
andesite casing and shaft brackets. It is one `.js` pack on the modding API v1,
so it needs no build step. Install it on the Modules screen: the row **Create
Machines (example)** has an **Install** button. **Import Module** with
`examples/create-machines.js` does the same thing.

The Create jar can never convert — its machines are Java code. This mod shows
what our own API can do instead: real machines from ordinary JavaScript.

## Machines

| Block | What it does |
| --- | --- |
| Hand Crank | Rotational source. Right-click to start or stop it. One click runs at speed 4 for 10 s. |
| Windmill Bearing | Rotational source with no click. Needs at least 4 Sail blocks within 4 blocks and open sky above it. Speed is 4, plus 1 for every sail over 4, up to 16. |
| Sail | The windmill's cloth. Place it touching the bearing. Its stripes move while the windmill turns. |
| Shaft | Carries rotation to the shafts that touch it along its own axis. Placed along the axis you look at (up/down = Y, else X or Z). |
| Cogwheel | Turns the rotation by 90 degrees when two machines touch along the wheel. Two cogwheels facing each other on one axle halve the speed. Its texture turns while it runs. |
| Gearbox | Sends rotation out of the face you look at and sets the output. Right-click to cycle the mode: same, opposite, double, half. |
| Belt | Conveyor. Items on it move along it at a speed set by the rotation and fall off the far end. Belts pass rotation on end to end. Its light top has stripes that move while it runs. |
| Mechanical Press | Sits above a belt, gets rotation from it, and presses the item that passes under it. The head moves down and up again. |
| Mechanical Mixer | Sits above a Basin. While it turns it mixes the basin's input items into one output after the recipe's ticks. |
| Basin | Holds the mixer's input and its output. Right-click with an item to put it in; right-click with an empty hand to take the output out. |
| Deployer | Turns on a shaft. Right-click with an item to give it that item; while it turns it uses the item on the block it faces (see `DEPLOY_RULES`). |
| Andesite Casing | A plain block with a riveted panel on one face. It hides machinery and makes a build look like a Create build. The panel faces you when you place it. |
| Shaft Bracket | A clamp that sits around a shaft and hides the joint. It takes the shaft axis from the way you look when you place it. |

Press table: iron ingot → iron sheet, gold ingot → gold sheet, cobblestone →
gravel, gravel → sand.

Mixer table (data driven, add a line to `MIXER_RECIPES`):

| Inputs | Ticks | Output |
| --- | --- | --- |
| Andesite + iron ingot | 60 | Andesite alloy |
| Wheat + water bucket | 40 | Dough |

Deployer table (data driven, add a line to `DEPLOY_RULES`): it can place
cobblestone, planks and sand into an empty cell in front of it, one item per 20
ticks of rotation.

Recipes: shafts from logs and iron, cogwheel from iron and planks, belts from
planks and iron, press from iron and cobblestone, crank from iron, bearing from
iron and a shaft, sails from planks, gearbox from iron, planks and a cogwheel,
mixer from iron and a shaft, basin from iron, deployer from iron and a cogwheel,
casing from stone, bracket from planks and iron. Everything is also in the
creative **Redstone** tab.

## Rotation rules

- A crank or a windmill bearing drives everything that touches it.
- Shaft to shaft only along the shaft axis; side by side they do nothing.
- A cogwheel passes rotation to any machine that touches it — that is the 90
  degree turn. Two cogwheels facing each other on one axle halve the speed.
- A gearbox sends rotation out of one face only, and its mode sets the speed:
  same, opposite (a negative number), double or half.
- Belts and presses take rotation; belts pass it to the next belt in line and to
  the press above them.
- A negative speed runs a belt backwards.
- Casing, brackets, sails and the basin carry no rotation.

## Save and reload

The block state meta carries the look and the orientation (shaft axis, cogwheel
frame, belt direction and stripe frame, press head and facing, gearbox facing
and mode, casing panel, bracket axis), so it is part of the world save. The
crank run time, the windmill's sail count and speed, the basin's input, timer
and output, and the deployer's held item are block entity data, which the host
saves with the mod's data. A reload restores both, so a crank that still has time
left keeps turning, a windmill with sails and open sky keeps turning, and a
basin keeps its output.

## For other mods

```js
const rotation = api.service('rotation');
rotation.speedAt(x, y, z);        // rotation speed at a machine (can be negative)
rotation.setSpeed(x, y, z, 8);    // force a speed on a machine
rotation.clearSpeed(x, y, z);
rotation.networkSize();
rotation.stats();                 // { pressed, moved, mixed, deployed }
rotation.blocks();                // every block id
rotation.mixerRecipes();          // the mixer table
rotation.deployRules();           // the deployer table
rotation.basin(x, y, z);          // input, timer and output of a basin
rotation.windmillAt(x, y, z);     // sails, speed and open-sky flag
```

## Chat commands

- `/machines` — network size, counters and every block id.
- `/machines speed <x> <y> <z> <n>` — force a speed on one machine.

## Notes

- Textures are drawn inside the pack (a small PNG writer), so the pack is one
  file with no assets.
- The tick cost per machine is one Map lookup. The network is rebuilt only when
  a machine is placed or broken and every 40 ticks, and no machine work runs
  when the player is more than 48 blocks away.
- A windmill counts its sails in a 9x9x9 box every 20 ticks.
