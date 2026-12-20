// Block registry for 1.8.9: physical/visual properties per block id.
// Worker-safe (no DOM). Call initBlocks(blocksJson, shapesJson) once.

export const DIR = { DOWN: 0, UP: 1, NORTH: 2, SOUTH: 3, WEST: 4, EAST: 5 };
export const DIR_OFFSETS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
export const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
export const OPPOSITE = [1, 0, 3, 2, 5, 4];

export const blocks = new Array(4096).fill(null);
export const blocksByName = {};

// Highest block id the engine data file carries (1.8.9 plus this build's
// post-1.8 blocks). Mod blocks sit above it, so an engine update can never
// hand a new block an id that a mod already uses.
let engineMaxId = 342;
export function engineMaxBlockId() { return engineMaxId; }

// Register a block that does not come from the engine data file (modding API
// v1, see modules/mod-api.js). The id must sit above the engine range: engine
// ids are fixed and a mod id inside that range could collide with a future
// engine block. A second registration of the same id and name is a resource
// reload and replaces the def; the same id with another name is a collision
// and throws, so two mods can never take each other's block.
export function registerBlockDef(def) {
  if (!def || typeof def.id !== 'number' || !Number.isFinite(def.id)) throw new Error('registerBlockDef needs a numeric id');
  if (def.id <= engineMaxId) throw new Error('Block id ' + def.id + ' is inside the engine range (' + (engineMaxId + 1) + ' and up only)');
  if (def.id >= blocks.length) throw new Error('Block id ' + def.id + ' is above the block table (' + (blocks.length - 1) + ')');
  if (typeof def.name !== 'string' || !def.name) throw new Error('registerBlockDef needs a name');
  const prev = blocks[def.id];
  if (prev && prev.name !== def.name) throw new Error('Block id ' + def.id + ' already holds ' + prev.name + ', cannot register ' + def.name);
  blocks[def.id] = def;
  blocksByName[def.name] = def;
  return def;
}

const STAIRS = new Set(['oak_stairs', 'stone_stairs', 'brick_stairs', 'stone_brick_stairs', 'nether_brick_stairs',
  'sandstone_stairs', 'spruce_stairs', 'birch_stairs', 'jungle_stairs', 'quartz_stairs', 'acacia_stairs',
  'dark_oak_stairs', 'red_sandstone_stairs', 'purpur_stairs', 'prismarine_stairs']);

// Blocks with a full "block" bounding box that are NOT opaque cubes in vanilla
const NOT_OPAQUE = new Set([
  'leaves', 'leaves2', 'glass', 'stained_glass', 'ice', 'stone_slab', 'wooden_slab', 'stone_slab2',
  'chest', 'trapped_chest', 'ender_chest', 'wooden_door', 'iron_door', 'spruce_door', 'birch_door', 'jungle_door',
  'acacia_door', 'dark_oak_door', 'fence', 'nether_brick_fence', 'spruce_fence', 'birch_fence', 'jungle_fence',
  'dark_oak_fence', 'acacia_fence', 'fence_gate', 'spruce_fence_gate', 'birch_fence_gate', 'jungle_fence_gate',
  'dark_oak_fence_gate', 'acacia_fence_gate', 'glass_pane', 'stained_glass_pane', 'iron_bars', 'cobblestone_wall',
  'slime', 'barrier', 'beacon', 'mob_spawner', 'cactus', 'cake', 'bed', 'white_bed', 'orange_bed', 'magenta_bed', 'light_blue_bed', 'yellow_bed', 'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'cyan_bed', 'purple_bed', 'blue_bed', 'brown_bed', 'green_bed', 'red_bed', 'black_bed', 'snow_layer', 'farmland',
  'enchanting_table', 'end_portal_frame', 'brewing_stand', 'cauldron', 'hopper', 'anvil', 'daylight_detector',
  'daylight_detector_inverted', 'carpet', 'skull', 'flower_pot', 'trapdoor', 'iron_trapdoor', 'spruce_trapdoor', 'birch_trapdoor',
  'jungle_trapdoor', 'acacia_trapdoor', 'dark_oak_trapdoor', 'ladder', 'piston_head',
  'dragon_egg', 'cocoa', 'unpowered_repeater', 'powered_repeater', 'unpowered_comparator', 'powered_comparator',
  'waterlily', 'web', 'end_portal', 'portal', 'tripwire', 'tripwire_hook', 'vine', 'redstone_wire',
  'piston', 'sticky_piston', 'chorus_plant', 'end_rod', 'end_gateway',
  'shulker_box',
  ...STAIRS,
]);

const TRANSLUCENT = new Set(['water', 'flowing_water', 'ice', 'frosted_ice', 'stained_glass', 'stained_glass_pane', 'slime', 'portal']);

// Blocks without a block model (rendered by special renderers or invisible)
const NO_MODEL = new Set([
  'air', 'water', 'flowing_water', 'lava', 'flowing_lava', 'chest', 'trapped_chest', 'ender_chest',
  'standing_sign', 'wall_sign', 'skull', 'standing_banner', 'wall_banner', 'piston_extension', 'barrier', 'end_portal',
  'shulker_box',
]);

const FENCES = new Set(['fence', 'nether_brick_fence', 'spruce_fence', 'birch_fence', 'jungle_fence', 'dark_oak_fence', 'acacia_fence']);
const FENCE_GATES = new Set(['fence_gate', 'spruce_fence_gate', 'birch_fence_gate', 'jungle_fence_gate', 'dark_oak_fence_gate', 'acacia_fence_gate']);
const PANES = new Set(['glass_pane', 'stained_glass_pane', 'iron_bars']);
const DOORS = new Set(['wooden_door', 'iron_door', 'spruce_door', 'birch_door', 'jungle_door', 'acacia_door', 'dark_oak_door']);

// Blocks that can be replaced by placing a block into them
const REPLACEABLE = new Set(['air', 'water', 'flowing_water', 'lava', 'flowing_lava', 'tallgrass', 'deadbush', 'vine',
  'fire', 'snow_layer', 'double_plant', 'chorus_flower']);

let shapesData = null;
let bedBox = null; // 1 x 9/16 x 1 selection box shared by every bed colour

// 26.3 BlockTurtleEgg shapes, taken from the 26.3 jar table: one egg is a
// narrow 7/16-tall box, two or more eggs fill the cell. The 1.8 shape tables
// have no id 257, so both the collision and selection box live here.
const TURTLE_EGG_ONE = [[0.1875, 0, 0.1875, 0.75, 0.4375, 0.75]];
const TURTLE_EGG_MANY = [[0.0625, 0, 0.0625, 0.9375, 0.4375, 0.9375]];

// minecraft-data's shape table has a few post-1.8 values; restore the 1.8.9 collision boxes
function patchShapes(s) {
  if (!s || s._patched18) return;
  s._patched18 = true;
  const add = (boxes) => { const id = 'mk' + Object.keys(s.shapes).length; s.shapes[id] = boxes; return id; };
  const f = 0.125;
  // BlockLadder: 0.125 thick (meta 2 north, 3 south, 4 west, 5 east)
  const n = add([[0, 0, 1 - f, 1, 1, 1]]), so = add([[0, 0, 0, 1, 1, f]]), w = add([[1 - f, 0, 0, 1, 1, 1]]), e = add([[0, 0, 0, f, 1, 1]]);
  s.blocks.ladder = [n, n, n, so, w, e, n, n, n, so, w, e, n, n, n, so];
  // BlockFarmland.getCollisionBoundingBox is a full cube in 1.8
  s.blocks.farmland = add([[0, 0, 0, 1, 1, 1]]);
  // BlockLilyPad: full width, 1/64 tall
  s.blocks.waterlily = add([[0, 0, 0, 1, 0.015625, 1]]);
}

export function initBlocks(blocksJson, shapesJson) {
  patchShapes(shapesJson);
  shapesData = shapesJson;
  engineMaxId = 0;
  if(shapesJson?.modelOffsets&&shapesJson.modelOffsets.source.blockCount>blocksJson.length)throw Error("Incomplete native model offset data");
  for (const b of blocksJson) {
    // Track the engine range, so the mod table can start above it.
    if (b && b.id > engineMaxId) engineMaxId = b.id;
    const name = b.name;
    const rich = b.name263 !== undefined || b.block263Id !== undefined;
    const def = {
      id: b.id,
      name,
      name263: b.name263 || undefined,
      block263Id: b.block263Id,
      defaultState: b.defaultState,
      state0: b.state0,
      minStateId: b.minStateId,
      maxStateId: b.maxStateId,
      states263: b.states,
      metaStates: b.metaStates,
      displayName: b.displayName,
      // A mod block: the renderer looks its look up by the state meta.
      modBlock: b.modBlock === true,
      hardness: b.hardness === null || b.hardness === undefined ? -1 : b.hardness,
      resistance: b.resistance,
      material: b.material || null,
      harvestTools: b.harvestTools || null,
      harvestLevel: b.harvestLevel,
      tool: b.tool,
      sound: b.sound || null,
      shapeBoxes: Array.isArray(b.shapeBoxes) ? b.shapeBoxes : undefined,
      drops: b.drops || null,
      noDrop: b.noDrop === true,
      dropSelf: b.dropSelf === true,
      silkSelf: b.silkSelf === true,
      variations: b.variations || null,
      emitLight: b.emitLight || 0,
      filterLight: b.filterLight === undefined ? 15 : b.filterLight,
      // Real 26.3 lightBlock (BlockState.getLightBlock) for legacy rows from
      // mc263-render.json. opacityMeta holds the per-meta values when the
      // mapped 26.3 variants differ (piston/sticky_piston, snow layers).
      opacity: typeof b.opacity === 'number' ? b.opacity : undefined,
      opacityMeta: Array.isArray(b.opacityMeta) ? b.opacityMeta.slice() : null,
      boundingBox: b.boundingBox,
      opaque: rich
        ? (b.transparent === false && b.boundingBox === 'block' && b.id !== 0 && !NOT_OPAQUE.has(name))
        : (b.boundingBox === 'block' && !NOT_OPAQUE.has(name) && b.id !== 0),
      translucent: TRANSLUCENT.has(name),
      hasModel: !NO_MODEL.has(name),
      isStairs: STAIRS.has(name) || /_stairs$/.test(name),
      isFence: FENCES.has(name) || /_fence$/.test(name),
      isFenceGate: FENCE_GATES.has(name) || /_fence_gate$/.test(name),
      isPane: PANES.has(name) || /_pane$/.test(name),
      isWall: name === 'cobblestone_wall' || /_wall$/.test(name),
      isDoor: DOORS.has(name) || /_door$/.test(name),
      isLiquid: name === 'water' || name === 'flowing_water' || name === 'lava' || name === 'flowing_lava' || name === 'bubble_column',
      isWater: name === 'water' || name === 'flowing_water' || name === 'bubble_column',
      isLava: name === 'lava' || name === 'flowing_lava',
      replaceable: REPLACEABLE.has(name) || (b.material === 'plant' && b.boundingBox === 'empty' && name !== 'reeds' && name !== 'cactus' && name !== 'waterlily' && !/sapling|wheat|carrots|potatoes|beetroots|stem|wart|flower|mushroom/.test(name)),
      slipperiness: name === 'ice' || name === 'packed_ice' || name === 'frosted_ice' ? 0.98 : name === 'slime' ? 0.8 : 0.6,
      modelOffset:shapesJson?.modelOffsets?.blocks[name],
      // post-1.8 stairs/slabs reuse the 1.8 collision shapes (same meta layout)
      shapes: shapesJson ? (shapesJson.blocks[name] || slabStairShapeAlias(shapesJson, name)) : null,
      // AO: opaque full cubes darken neighbours
      aoLight: 0,
    };
    def.aoLight = def.opaque ? 0.2 : 1.0;
    // Vanilla: light-blocking blocks that aren't full cubes still count as "normal cube" for AO
    blocks[b.id] = def;
    blocksByName[name] = def;
  }
  // Light opacity as in vanilla 1.8 (the data file disagrees for several blocks)
  for (const def of Object.values(blocksByName)) {
    // Non-solid plants, crops, portals, piston heads...: Block default opacity is 0 unless it is an opaque cube
    if (!def.opaque && def.boundingBox === 'empty' && !def.isLiquid) def.filterLight = 0;
  }
  for (const n of ['leaves', 'leaves2', 'web']) if (blocksByName[n]) blocksByName[n].filterLight = 1;
  for (const n of ['water', 'flowing_water', 'ice', 'bubble_column']) if (blocksByName[n]) blocksByName[n].filterLight = 3;
  // Every bed colour uses the jar's single bed box: 1 x 9/16 x 1, head and
  // foot alike (BlockBed.getBoundingBox/getCollisionBoundingBox). The 1.8
  // extraction has the geometry under "bed" only.
  if (blocksByName.bed && shapesData?.selection) {
    const i = shapesData.selection.states[(blocksByName.bed.id << 4)];
    if (typeof i === 'number') bedBox = shapesData.selection.boxes[i] || null;
  }
  // Slabs, stairs and farmland block light completely in 1.8 but render with their neighbours' brightness
  for (const n of ['stone_slab', 'wooden_slab', 'stone_slab2', 'farmland', ...STAIRS]) {
    if (blocksByName[n]) { blocksByName[n].filterLight = 15; blocksByName[n].useNeighborBrightness = true; }
  }
  if(blocksByName.grass_path)blocksByName.grass_path.useNeighborBrightness=true;
}

// post-1.8 stairs/slabs share the 1.8 meta layout, so they can reuse the
// extracted 1.8 collision shapes (the shapes data has no post-1.8 entries).
function slabStairShapeAlias(shapesJson, name) {
  if (!shapesJson || !shapesJson.blocks) return null;
  if (STAIRS.has(name)) return shapesJson.blocks['oak_stairs'] || null;
  if (name === 'purpur_slab') return shapesJson.blocks['stone_slab'] || null;
  if (name === 'double_purpur_slab') return shapesJson.blocks['double_stone_slab'] || null;
  if (name === 'prismarine_slab') return shapesJson.blocks['stone_slab'] || null;
  if (name === 'double_prismarine_slab') return shapesJson.blocks['double_stone_slab'] || null;
  // B4c4: 1.13 wood variants reuse the 1.8 meta layouts
  if (name.endsWith('_bed')) return shapesJson.blocks['bed'] || null;
  if (name.endsWith('_trapdoor')) return shapesJson.blocks['trapdoor'] || null;
  if (name.endsWith('_pressure_plate')) return shapesJson.blocks['stone_pressure_plate'] || null;
  if (name.endsWith('_button')) return shapesJson.blocks['stone_button'] || null;
  return null;
}

export function getBlock(id) { return blocks[id] || blocks[0]; }

// Static collision boxes (relative 0..1) for a state, ignoring neighbour-dependent shapes.
export function staticCollisionBoxes(id, meta) {
  const b = blocks[id];
  if (b && b.name === 'turtle_egg') return (meta & 3) === 0 ? TURTLE_EGG_ONE : TURTLE_EGG_MANY;
  if (b && Array.isArray(b.shapeBoxes)) return b.shapeBoxes.length ? b.shapeBoxes : (b.boundingBox === 'block' ? [[0, 0, 0, 1, 1, 1]] : []);
  if (!b || !b.shapes && b.shapes !== 0) return b && b.boundingBox === 'block' ? [[0, 0, 0, 1, 1, 1]] : [];
  let shapeId = b.shapes;
  if (Array.isArray(shapeId)) shapeId = shapeId[meta] !== undefined ? shapeId[meta] : shapeId[0];
  return shapesData.shapes[shapeId] || [];
}

export function isFullOpaque(state) {
  const b = blocks[state >> 4];
  return !!(b && b.opaque);
}

// Undefined means the shape needs the live-neighbour resolver; null means no selectable volume.
export function jarSelectionBox(state,x=0,y=0,z=0) {
  const bed = blocks[state >> 4];
  if (bed) {
    if (bed.name === 'straw_bed' && Array.isArray(bed.shapeBoxes) && bed.shapeBoxes.length) return bed.shapeBoxes[0];
    if (bed.name.endsWith('_bed') && bedBox) return bedBox;
    if (bed.name === 'turtle_egg') return (state & 3) === 0 ? TURTLE_EGG_ONE[0] : TURTLE_EGG_MANY[0];
    if (Array.isArray(bed.shapeBoxes)) return bed.shapeBoxes.length ? bed.shapeBoxes[0] : undefined;
  }
  const selection = shapesData?.selection, index = selection?.states[state];
  if (typeof index !== 'number') {
    const def = blocks[state >> 4];
    // Blocks with no extracted shape data at all (post-1.8 additions with a
    // full-cube bounding box) select as a full cube; native blocks keep the
    // legacy resolver path for states without an entry.
    if (def && !def.shapes && def.boundingBox === 'block') return [0, 0, 0, 1, 1, 1];
    return undefined;
  }
  const box=selection.boxes[index],delta=shapeOffsetDelta(blocks[state>>4],'selection',x,y,z);
  return box&&delta?box.map((v,i)=>v+delta[i%3]):box;
}

const NO_MODEL_OFFSET=Object.freeze([0,0,0]);
// Native Block/BlockBehaviour offsets. null retains the older renderer fallback
// only when a target has no extracted policy at all.
export function nativeModelOffset(name,x,y,z){
 if(!shapesData?.modelOffsets)return null;
 const policy=blocksByName[name]?.modelOffset;if(!policy)return NO_MODEL_OFFSET;
 const seed=Math.imul(x,3129871)^Math.imul(z,116129781)^(shapesData.modelOffsets.source.seedY?y:0),r=(Math.imul(Math.imul(seed,seed),42317861)+Math.imul(seed,11))|0,h=policy.horizontal;
 return [Math.max(-h,Math.min(h,(Math.fround(((r>>>16)&15)/15)-.5)*.5)),policy.type===2?(Math.fround(((r>>>20)&15)/15)-1)*policy.vertical:0,Math.max(-h,Math.min(h,(Math.fround(((r>>>24)&15)/15)-.5)*.5))];
}
function shapeOffsetDelta(block,kind,x,y,z){
 const policy=block?.modelOffset;if(!policy?.[kind])return null;
 const offset=nativeModelOffset(block.name,x,y,z),delta=offset.map((v,i)=>v-policy.origin[i]);
 return delta.some(v=>v!==0)?delta:null;
}
