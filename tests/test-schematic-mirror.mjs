// Mirror checks: X and Z mirror of every directed block state the importer
// supports, plus the top/bottom and delay/power bits that must not change.
// Plain Node, no DOM.
import { readFileSync } from 'node:fs';
import { initBlocks, blocks } from '../app/js/world/blocks.js';
import { mapEntry, mapPalette, mirrorBlocks, mirrorProps, rotateBlocks, transformEntities } from '../app/js/modules/schematic.js';

initBlocks(JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')), null);

let checks = 0, fails = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const one = (name, props) => [{ x: 0, y: 0, z: 0, name, props }];
const mir = (name, props, axis) => mirrorBlocks(one(name, props), { x: 1, y: 1, z: 1 }, axis).blocks[0].props;

// ---------------------------------------------------------------- facing flips
ok('stairs facing east mirror X -> west', mir('oak_stairs', { facing: 'east', half: 'bottom' }, 'x').facing === 'west');
ok('stairs facing east mirror Z stays east', mir('oak_stairs', { facing: 'east', half: 'bottom' }, 'z').facing === 'east');
ok('stairs facing north mirror Z -> south', mir('oak_stairs', { facing: 'north', half: 'bottom' }, 'z').facing === 'south');
ok('stairs half top stays top', mir('oak_stairs', { facing: 'east', half: 'top' }, 'x').half === 'top');
ok('stairs shape outer_left mirrors to outer_right', mir('oak_stairs', { facing: 'north', shape: 'outer_left' }, 'x').shape === 'outer_right');
ok('stairs shape inner_right mirrors to inner_left', mir('oak_stairs', { facing: 'north', shape: 'inner_right' }, 'z').shape === 'inner_left');

// doors: both halves flip facing; hinge swaps so the halves stay in step
const lower = mir('oak_door', { facing: 'east', half: 'lower', hinge: 'left', open: 'false' }, 'x');
const upper = mir('oak_door', { facing: 'east', half: 'upper', hinge: 'left', open: 'false' }, 'x');
ok('door lower facing flips', lower.facing === 'west');
ok('door upper facing matches lower half', upper.facing === lower.facing);
ok('door upper hinge flips', upper.hinge === 'right' && lower.hinge === 'left');
ok('door open stays', upper.open === 'false');

// beds: facing plus head/foot stays with the mirrored position
const bedHead = mir('red_bed', { facing: 'south', part: 'head', occupied: 'false' }, 'z');
ok('bed facing flips on Z', bedHead.facing === 'north');
ok('bed head stays head', bedHead.part === 'head');

// torches, ladders and wall mounts
ok('wall torch east mirrors to west', mir('wall_torch', { facing: 'east' }, 'x').facing === 'west');
ok('torch floor has no facing to flip', mirrorProps({}, 'x').facing === undefined);
ok('ladder north mirrors to south on Z', mir('ladder', { facing: 'north' }, 'z').facing === 'south');
ok('lever wall facing flips', mir('lever', { face: 'wall', facing: 'west', powered: 'true' }, 'x').facing === 'east');
ok('lever powered stays', mir('lever', { face: 'wall', facing: 'west', powered: 'true' }, 'x').powered === 'true');
ok('lever floor face stays', mir('lever', { face: 'floor', facing: 'north' }, 'x').face === 'floor');
ok('button wall facing flips', mir('oak_button', { face: 'wall', facing: 'south', powered: 'false' }, 'x').facing === 'south');
ok('button face ceiling stays', mir('oak_button', { face: 'ceiling', powered: 'false' }, 'x').face === 'ceiling');

// containers and pistons
ok('chest facing east mirrors to west', mir('chest', { facing: 'east' }, 'x').facing === 'west');
ok('furnace facing north mirrors to south', mir('furnace', { facing: 'north', lit: 'true' }, 'z').facing === 'south');
ok('piston facing east mirrors to west', mir('piston', { facing: 'east', extended: 'true' }, 'x').facing === 'west');
ok('piston extended stays', mir('piston', { facing: 'east', extended: 'true' }, 'x').extended === 'true');

// repeaters and comparators: facing flips, delay/mode stay
const rep = mir('repeater', { facing: 'east', delay: '3', powered: 'true' }, 'x');
ok('repeater facing flips', rep.facing === 'west');
ok('repeater delay stays', rep.delay === '3');
ok('repeater powered stays', rep.powered === 'true');
const comp = mir('comparator', { facing: 'south', mode: 'subtract', powered: 'false' }, 'z');
ok('comparator facing flips on Z', comp.facing === 'north');
ok('comparator mode stays', comp.mode === 'subtract');

// signs and banners use rotation 0..15
ok('standing sign rotation mirrors', mir('oak_sign', { rotation: '4', waterlogged: 'false' }, 'x').rotation === '12');
ok('standing sign rotation 0 stays 0', mir('oak_sign', { rotation: '0' }, 'z').rotation === '0');
ok('wall banner facing flips', mir('white_wall_banner', { facing: 'east' }, 'x').facing === 'west');

// slabs keep their half/type, logs swap their axis
ok('top slab stays top', mir('stone_slab', { type: 'top' }, 'x').type === 'top');
ok('bottom slab stays bottom', mir('stone_slab', { type: 'bottom' }, 'z').type === 'bottom');
ok('a top slab maps to meta 8', (mapEntry('stone_slab', { type: 'top' }, []) || {}).meta === 8);
ok('a top wooden slab maps to meta 8', (mapEntry('oak_slab', { type: 'top' }, []) || {}).meta === 8);
ok('a bottom slab maps to meta 0', (mapEntry('stone_slab', { type: 'bottom' }, []) || {}).meta === 0);
ok('log axis x mirrors to z', mir('oak_log', { axis: 'x' }, 'x').axis === 'z');
ok('log axis y stays y', mir('oak_log', { axis: 'y' }, 'z').axis === 'y');

// fence/wire connections follow the axis
const fence = mir('oak_fence', { east: 'true', west: 'false', north: 'true', south: 'false' }, 'x');
ok('fence east/west flags swap on X', fence.east === 'false' && fence.west === 'true');
ok('fence north/south flags stay on X', fence.north === 'true' && fence.south === 'false');

// ---------------------------------------------------------------- coordinates
const list = [
  { x: 0, y: 0, z: 0, name: 'stone', props: {} },
  { x: 2, y: 0, z: 0, name: 'oak_stairs', props: { facing: 'east' } },
  { x: 0, y: 0, z: 1, name: 'chest', props: { facing: 'north' } },
];
const size = { x: 3, y: 1, z: 2 };
const mx = mirrorBlocks(list, size, 'x');
ok('mirror X keeps the footprint', mx.size.x === 3 && mx.size.z === 2);
ok('mirror X flips x in place', mx.blocks[1].x === 0 && mx.blocks[1].z === 0);
ok('mirror X keeps z', mx.blocks[2].x === 2 && mx.blocks[2].z === 1);
const mz = mirrorBlocks(list, size, 'z');
ok('mirror Z flips z', mz.blocks[2].z === 0 && mz.blocks[2].x === 0);
ok('mirror twice returns the start', mirrorBlocks(mirrorBlocks(list, size, 'x').blocks, size, 'x').blocks.every((b, i) =>
  b.x === list[i].x && b.z === list[i].z));
ok('a bad axis is named', (() => { try { mirrorBlocks(list, size, 'y'); return false; } catch (e) { return /axis/.test(e.message); } })());

// ---------------------------------------------------------------- mapping
const stairWest = mapEntry('oak_stairs', { facing: 'west', half: 'bottom' }, []);
ok('mapEntry maps a mirrored stair facing', stairWest && stairWest.meta === 1);
const doorUpperMirrored = mapEntry('oak_door', { facing: 'west', half: 'upper', hinge: 'right', open: 'false' }, []);
ok('mapEntry keeps the door upper bit', (doorUpperMirrored.meta & 8) === 8);
const bedMapped = mapEntry('red_bed', { facing: 'north', part: 'head' }, []);
ok('mapEntry maps a bed with its head bit', (bedMapped.meta & 8) === 8);
const ladderMapped = mapEntry('ladder', { facing: 'south' }, []);
ok('mapEntry maps a ladder facing south to meta 3', ladderMapped && ladderMapped.meta === 3);
const leverMapped = mapEntry('lever', { face: 'wall', facing: 'east', powered: 'true' }, []);
ok('mapEntry maps a lever wall mount with power', leverMapped && leverMapped.meta === 9);
const repMapped = mapEntry('repeater', { facing: 'north', delay: '4', powered: 'false' }, []);
ok('mapEntry maps a repeater delay into bits 2-3', repMapped && repMapped.meta === (2 | (3 << 2)));
const signMapped = mapEntry('oak_sign', { rotation: '7' }, []);
ok('mapEntry maps a standing sign rotation', signMapped && signMapped.block === 'standing_sign' && signMapped.meta === 7);
const wallSignMapped = mapEntry('oak_wall_sign', { facing: 'east' }, []);
ok('mapEntry maps a wall sign facing east to meta 5', wallSignMapped && wallSignMapped.meta === 5);
const barrel = mapEntry('barrel', { facing: 'south' }, []);
ok('barrel maps to a chest and says so', barrel && barrel.block === 'chest');
const shulker = mapEntry('red_shulker_box', {}, []);
ok('a coloured shulker box maps to the shulker block', shulker && shulker.block === 'shulker_box');
const unknown = mapEntry('not_a_real_block', {}, []);
ok('an unknown name stays unmapped', unknown === null);

// qualifying mod names map only when the mod is loaded
const modList = [{ x: 0, y: 0, z: 0, name: 'create:cogwheel', props: {} }];
const withMod = mapPalette(modList, { modBlocks: new Map([['create:cogwheel', 5000]]) });
ok('a mod block maps by qualified name', withMod.placeable.length === 1 && (withMod.placeable[0].state >> 4) === 5000);
const noMod = mapPalette(modList);
ok('a mod block without its mod is named, not invented', noMod.placeable.length === 0 && noMod.unmapped[0].name === 'create:cogwheel');

// block entity and air cells follow the rotation and the mirror
const ents = [{ x: 0, y: 0, z: 0, id: 'chest' }];
const afterRot = transformEntities(ents, { x: 3, y: 1, z: 2 }, 90, null);
ok('a block entity turns with a 90 degree rotation', afterRot[0].x === 1 && afterRot[0].z === 0);
const afterMirror = transformEntities(afterRot, { x: 2, y: 1, z: 3 }, 0, 'x');
ok('a block entity mirrors with the build', afterMirror[0].x === 0 && afterMirror[0].z === 0);
const rot = rotateBlocks([{ x: 0, y: 0, z: 0, name: 'stone', props: {} }], { x: 3, y: 1, z: 2 }, 90);
ok('rotation still swaps the footprint', rot.size.x === 2 && rot.size.z === 3);

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
