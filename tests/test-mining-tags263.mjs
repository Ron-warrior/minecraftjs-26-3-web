// 26.3 mining rules: block break speed, tool-tier gating and can-harvest from
// the real 26.3 block tags (mineable/pickaxe|axe|shovel|hoe, needs_*_tool)
// and the item `tool` data component rules.
//
// Part 1: hand/stone, every tool material and tier, wrong tool classes,
//         swords/shears special rules, efficiency/haste/fatigue/water/air.
// Part 2: sweep all 1286 real 26.3 blocks from app/data/mc263-blocks.json:
//         every mineable/* block has its class, every needs_* block its tier,
//         each pickaxe tier gets the right speed + drops, and blocks outside
//         the 4 mined-with tags never get sped up by a tool.
//
// Run: node tests/test-mining-tags263.mjs
import fs from 'node:fs';
import {
  TOOL_TIERS263, MINED_WITH_TAGS263, toolInfo263, requiredToolClass263, requiredTier263,
  blockRequiresTool263, blockNeedsTool263, REQUIRES_TOOL263, HAND_FREE_PICKAXE263,
  EXTRA_REQUIRES_TOOL263, miningSpeed263, canHarvest263, relativeHardness263,
  blockBreakTicksExact263, blockBreakTicks263, miningInfo263,
} from '../app/js/local/vanilla26/mining263.js';
import { tag263, hasTag263 } from '../app/js/local/vanilla26/tags263.js';

const root = process.cwd() + '/';
const blocks263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')).blocks;
const blocks18 = JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const PICK_SPEED = { wooden: 2, golden: 12, copper: 5, stone: 4, iron: 6, diamond: 8, netherite: 9 };

// ---- tool info -------------------------------------------------------------
ok('tool tiers: wood/gold 0, copper/stone 1, iron 2, diamond 3, netherite 4',
  TOOL_TIERS263.wooden === 0 && TOOL_TIERS263.golden === 0 && TOOL_TIERS263.copper === 1 && TOOL_TIERS263.stone === 1 && TOOL_TIERS263.iron === 2 && TOOL_TIERS263.diamond === 3 && TOOL_TIERS263.netherite === 4);
for (const mat of Object.keys(PICK_SPEED)) {
  for (const kind of ['pickaxe', 'axe', 'shovel', 'hoe', 'sword']) {
    const ti = toolInfo263(`${mat}_${kind}`);
    if (!(ti && ti.kind === kind && ti.tier === TOOL_TIERS263[mat] && ti.material === mat)) ok(`toolInfo263 ${mat}_${kind}`, false, JSON.stringify(ti));
  }
}
ok('all 35 material tools classify', Object.keys(TOOL_TIERS263).every((m) => ['pickaxe', 'axe', 'shovel', 'hoe', 'sword'].every((k) => toolInfo263(`${m}_${k}`)?.kind === k)));
ok('shears classify as kind shears tier 0', toolInfo263('shears')?.kind === 'shears' && toolInfo263('shears')?.isShears === true && toolInfo263('shears')?.tier === 0);
ok('swords flagged isSword', toolInfo263('diamond_sword').isSword === true && toolInfo263('diamond_pickaxe').isSword === false);
ok('non-tools and mace return null', toolInfo263('diamond') === null && toolInfo263('stick') === null && toolInfo263('mace') === null && toolInfo263('') === null);
ok('namespaced name accepted', toolInfo263('minecraft:diamond_pickaxe')?.kind === 'pickaxe');
ok('unknown-material tool name still classifies by suffix with tier -1', toolInfo263('mythril_axe')?.kind === 'axe' && toolInfo263('mythril_axe')?.tier === -1);

// ---- the 4 mined-with tags drive the class ---------------------------------
const CLASS_OF = new Map();
for (const kind of MINED_WITH_TAGS263) for (const b of tag263('block', 'mineable/' + kind)) CLASS_OF.set(b, kind);
ok('the 4 mined-with tags are disjoint', (() => {
  let n = 0;
  for (const kind of MINED_WITH_TAGS263) n += tag263('block', 'mineable/' + kind).length;
  return n === CLASS_OF.size;
})());
ok('requiredToolClass263 reads the 4 tags', requiredToolClass263('stone') === 'pickaxe' && requiredToolClass263('oak_log') === 'axe' && requiredToolClass263('dirt') === 'shovel' && requiredToolClass263('oak_leaves') === 'hoe' && requiredToolClass263('glass') === null);
ok('requiredTier263 reads needs_stone/iron/diamond tags', requiredTier263('iron_ore') === 1 && requiredTier263('gold_ore') === 2 && requiredTier263('diamond_ore') === 2 && requiredTier263('obsidian') === 3 && requiredTier263('stone') === 0 && requiredTier263('dirt') === 0);
ok('blockRequiresTool263: real property default + opts.requiresTool override', blockRequiresTool263('obsidian') === true && blockRequiresTool263('iron_ore') === true && blockRequiresTool263('dirt') === false && blockRequiresTool263('stone') === true && blockRequiresTool263('oak_log') === false && blockRequiresTool263('deepslate') === true && blockRequiresTool263('snow_block') === true && blockRequiresTool263('cobweb') === true && blockRequiresTool263('stone', { requiresTool: true }) === true && blockRequiresTool263('stone', { requiresTool: false }) === false && blockRequiresTool263('iron_ore', { requiresTool: false }) === false);

// ---- requires-correct-tool-for-drops property ------------------------------
{
  const legacy = blocks18.filter((r) => r.name263 === undefined);
  ok('341 legacy rows: blockNeedsTool263(name, row) matches row.requiresTool',
    legacy.length === 341 && legacy.every((r) => blockNeedsTool263(r.name, r) === r.requiresTool));
  const richRow = (n) => blocks18.find((r) => r.name263 === n);
  ok('rich rows (no row.requiresTool) fall back to the real name rule',
    blockNeedsTool263('deepslate', richRow('deepslate')) === true && blockNeedsTool263('oak_log', richRow('oak_log')) === false);
  // Real 26.3 blocks that require the right tool for drops.
  for (const n of ['deepslate', 'cobbled_deepslate', 'tuff', 'calcite', 'dripstone_block', 'stone_bricks',
    'granite', 'nether_bricks', 'white_concrete', 'white_concrete_slab', 'grindstone',
    'stonecutter', 'cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron',
    'amethyst_block', 'snow_block', 'snow', 'cobweb', 'spawner',
    'budding_amethyst', 'copper_grate', 'copper_bulb',
    'stone', 'iron_ore', 'gold_ore', 'diamond_ore', 'obsidian', 'ancient_debris']) {
    ok(`requires tool: ${n}`, blockNeedsTool263(n) === true);
  }
  // Exact 26.3 Blocks.java property: copper doors are hand-free like iron
  // doors, while copper trapdoors require a tool.
  for (const n of ['copper_door', 'exposed_copper_door', 'weathered_copper_door', 'oxidized_copper_door', 'waxed_copper_door', 'waxed_exposed_copper_door', 'waxed_weathered_copper_door', 'waxed_oxidized_copper_door']) ok(`drops by hand (copper door): ${n}`, blockNeedsTool263(n) === false);
  for (const n of ['copper_trapdoor', 'exposed_copper_trapdoor', 'weathered_copper_trapdoor', 'oxidized_copper_trapdoor', 'waxed_copper_trapdoor', 'waxed_exposed_copper_trapdoor', 'waxed_weathered_copper_trapdoor', 'waxed_oxidized_copper_trapdoor']) ok(`requires tool (copper trapdoor): ${n}`, blockNeedsTool263(n) === true);
  // Real 26.3 blocks that drop by hand.
  for (const n of ['oak_log', 'dirt', 'sand', 'gravel', 'white_wool', 'oak_planks', 'oak_slab', 'oak_stairs',
    'white_carpet', 'wheat', 'sugar_cane', 'vine', 'glass', 'torch', 'stone_button',
    'stone_pressure_plate', 'polished_blackstone_button', 'polished_blackstone_pressure_plate',
    'shulker_box', 'purple_shulker_box', 'white_shulker_box', 'ice', 'packed_ice', 'blue_ice',
    'piston', 'ender_chest', 'brewing_stand', 'infested_stone', 'infested_deepslate', 'rail',
    'powered_rail', 'iron_door', 'scaffolding', 'white_concrete_powder', 'white_wool_slab',
    'lantern', 'soul_lantern', 'bell', 'pointed_dripstone', 'packed_mud', 'amethyst_cluster',
    'large_amethyst_bud', 'medium_amethyst_bud', 'small_amethyst_bud', 'crafter', 'heavy_core']) {
    ok(`drops by hand: ${n}`, blockNeedsTool263(n) === false);
  }
  ok('HAND_FREE_PICKAXE263 entries are real hand-free blocks',
    HAND_FREE_PICKAXE263.every((n) => blockNeedsTool263(n) === false && hasTag263('block', 'mineable/pickaxe', n)));
  ok('EXTRA_REQUIRES_TOOL263 entries require a tool', EXTRA_REQUIRES_TOOL263.every((n) => blockNeedsTool263(n) === true));
  ok('REQUIRES_TOOL263 matches blockNeedsTool263 for all 1286 real 26.3 blocks (470 true)',
    blocks263.every((b) => blockNeedsTool263(b.name) === REQUIRES_TOOL263.includes(b.name)) && REQUIRES_TOOL263.length === 470);
  // Every legacy pickaxe row that requires a tool is a pickaxe block in real 26.3.
  const badLegacyPick = legacy.filter((r) => r.requiresTool && r.tool !== 'pickaxe' && r.tool !== 'shovel' && r.tool !== 'sword');
  ok('legacy requiresTool rows are only pickaxe/shovel/sword blocks', badLegacyPick.length === 0, badLegacyPick.map((r) => r.name).join(','));
  // Hand-free pickaxe blocks: every non-hand-free mineable/pickaxe block needs a tool.
  const pickNames = tag263('block', 'mineable/pickaxe');
  const badPick = pickNames.filter((n) => {
    const free = /_button$|_pressure_plate$|^infested_|(^|_)shulker_box$/.test(n) || HAND_FREE_PICKAXE263.includes(n);
    return blockNeedsTool263(n) === free;
  });
  ok('every mineable/pickaxe block: needs a tool unless it is in the hand-free family', badPick.length === 0, badPick.slice(0, 8).join(','));
}

// ---- Part 1: hand, tools, tiers, drops -------------------------------------
{
  const i = miningInfo263({ blockName: 'stone', itemName: null, hardness: 1.5, requiresTool: true });
  ok('stone by hand: speed 1, 150 ticks (7.5 s), no drops', i.speed === 1 && i.canHarvest === false && i.exactTicks === 150 && i.ticks === 150 && i.requiredTier === 0 && i.requiresTool === true, JSON.stringify(i));
  ok('stone relative hardness by hand = 1/150', near(relativeHardness263(null, 'stone', { hardness: 1.5, requiresTool: true }), 1 / 150));
}
{
  const i = miningInfo263({ blockName: 'stone', itemName: 'wooden_pickaxe', hardness: 1.5, requiresTool: true });
  ok('wooden pickaxe on stone: speed 2, drops, 22.5 ticks exact (23 whole ticks)', i.speed === 2 && i.canHarvest === true && near(i.exactTicks, 22.5) && i.ticks === 23, JSON.stringify(i));
  ok('wooden pickaxe is a tier-0 tool', i.tier === 0 && i.toolKind === 'pickaxe' && i.toolClass === 'pickaxe');
}
{
  const s = miningInfo263({ blockName: 'iron_ore', itemName: 'stone_pickaxe', hardness: 3 });
  ok('stone pickaxe on iron_ore: speed 4, drops, 22.5 ticks exact', s.speed === 4 && s.canHarvest === true && near(s.exactTicks, 22.5) && s.requiredTier === 1, JSON.stringify(s));
  const w = miningInfo263({ blockName: 'iron_ore', itemName: 'wooden_pickaxe', hardness: 3 });
  ok('wooden pickaxe on iron_ore: wrong tier -> speed 1, no drops, 300 ticks', w.speed === 1 && w.canHarvest === false && w.ticks === 300, JSON.stringify(w));
  const c = miningInfo263({ blockName: 'iron_ore', itemName: 'copper_pickaxe', hardness: 3 });
  ok('copper pickaxe is tier 1 and harvests iron_ore (speed 5)', c.tier === 1 && c.canHarvest === true && c.speed === 5);
  const g = miningInfo263({ blockName: 'iron_ore', itemName: 'golden_pickaxe', hardness: 3 });
  ok('golden pickaxe is tier 0 -> no drops on iron_ore', g.tier === 0 && g.canHarvest === false && g.speed === 1);
  const d = miningInfo263({ blockName: 'iron_ore', itemName: 'diamond_pickaxe', hardness: 3 });
  ok('diamond pickaxe on iron_ore: speed 8, drops', d.speed === 8 && d.canHarvest === true);
  const n = miningInfo263({ blockName: 'iron_ore', itemName: 'netherite_pickaxe', hardness: 3 });
  ok('netherite pickaxe on iron_ore: speed 9, drops', n.speed === 9 && n.canHarvest === true);
}
{
  const hand = miningInfo263({ blockName: 'obsidian', itemName: null, hardness: 50 });
  ok('obsidian by hand: 5000 ticks, no drops (needs_diamond_tool forces a tool)', hand.canHarvest === false && hand.ticks === 5000 && hand.requiredTier === 3, JSON.stringify(hand));
  const w = miningInfo263({ blockName: 'obsidian', itemName: 'wooden_pickaxe', hardness: 50 });
  ok('wooden pickaxe on obsidian: speed 1, no drops', w.speed === 1 && w.canHarvest === false && w.ticks === 5000);
  const st = miningInfo263({ blockName: 'obsidian', itemName: 'stone_pickaxe', hardness: 50 });
  ok('stone pickaxe on obsidian: speed 1, no drops', st.speed === 1 && st.canHarvest === false);
  const ir = miningInfo263({ blockName: 'obsidian', itemName: 'iron_pickaxe', hardness: 50 });
  ok('iron pickaxe on obsidian (needs diamond): speed 1, no drops', ir.speed === 1 && ir.canHarvest === false && ir.requiredTier === 3);
  const di = miningInfo263({ blockName: 'obsidian', itemName: 'diamond_pickaxe', hardness: 50 });
  ok('diamond pickaxe on obsidian: speed 8, drops, 187.5 ticks exact', di.speed === 8 && di.canHarvest === true && near(di.exactTicks, 187.5) && di.ticks === 188, JSON.stringify(di));
  const ne = miningInfo263({ blockName: 'obsidian', itemName: 'netherite_pickaxe', hardness: 50 });
  ok('netherite pickaxe on obsidian: speed 9, drops', ne.speed === 9 && ne.canHarvest === true);
}
{
  const c = miningInfo263({ blockName: 'diamond_ore', itemName: 'copper_pickaxe', hardness: 3 });
  ok('copper pickaxe on diamond_ore (needs iron): speed 1, no drops', c.speed === 1 && c.canHarvest === false && c.requiredTier === 2);
  const s = miningInfo263({ blockName: 'diamond_ore', itemName: 'stone_pickaxe', hardness: 3 });
  ok('stone pickaxe on diamond_ore: speed 1, no drops', s.speed === 1 && s.canHarvest === false);
  const ir = miningInfo263({ blockName: 'diamond_ore', itemName: 'iron_pickaxe', hardness: 3 });
  ok('iron pickaxe on diamond_ore: speed 6, drops', ir.speed === 6 && ir.canHarvest === true);
  const em = miningInfo263({ blockName: 'emerald_ore', itemName: 'iron_pickaxe', hardness: 3 });
  ok('iron pickaxe on emerald_ore: speed 6, drops', em.speed === 6 && em.canHarvest === true);
}
{
  // Axe, shovel, hoe blocks.
  const ax = miningInfo263({ blockName: 'oak_log', itemName: 'diamond_axe', hardness: 2 });
  ok('diamond axe on oak_log: speed 8, drops, 7.5 ticks exact', ax.speed === 8 && ax.canHarvest === true && near(ax.exactTicks, 7.5) && ax.ticks === 8, JSON.stringify(ax));
  const axw = miningInfo263({ blockName: 'oak_log', itemName: 'wooden_axe', hardness: 2 });
  ok('wooden axe on oak_log: speed 2, drops', axw.speed === 2 && axw.canHarvest === true);
  const axp = miningInfo263({ blockName: 'oak_log', itemName: 'diamond_pickaxe', hardness: 2 });
  ok('pickaxe on oak_log: wrong class -> speed 1, still drops (log needs no tool)', axp.speed === 1 && axp.canHarvest === true);
  const axh = miningInfo263({ blockName: 'oak_log', itemName: null, hardness: 2 });
  ok('oak_log by hand: speed 1, drops', axh.speed === 1 && axh.canHarvest === true && axh.ticks === 60);

  const sh = miningInfo263({ blockName: 'dirt', itemName: 'diamond_shovel', hardness: 0.5 });
  ok('diamond shovel on dirt: speed 8, drops, 1.875 ticks exact', sh.speed === 8 && sh.canHarvest === true && near(sh.exactTicks, 1.875) && sh.ticks === 2, JSON.stringify(sh));
  const shn = miningInfo263({ blockName: 'snow_block', itemName: 'iron_shovel', hardness: 0.2, requiresTool: true });
  ok('iron shovel on snow_block (shovel-required legacy flag): speed 6, drops', shn.speed === 6 && shn.canHarvest === true);
  const shw = miningInfo263({ blockName: 'snow_block', itemName: 'iron_pickaxe', hardness: 0.2, requiresTool: true });
  ok('pickaxe on snow_block (shovel-required): speed 1, no drops', shw.speed === 1 && shw.canHarvest === false);

  const ho = miningInfo263({ blockName: 'oak_leaves', itemName: 'diamond_hoe', hardness: 0.2 });
  ok('diamond hoe on oak_leaves: speed 8, drops', ho.speed === 8 && ho.canHarvest === true);
  const hb = miningInfo263({ blockName: 'hay_block', itemName: 'golden_hoe', hardness: 0.5 });
  ok('golden hoe on hay_block: speed 12, drops (hay needs no tool)', hb.speed === 12 && hb.canHarvest === true);
  const hw = miningInfo263({ blockName: 'oak_leaves', itemName: 'diamond_shovel', hardness: 0.2 });
  ok('shovel on oak_leaves: wrong class -> speed 1, still drops', hw.speed === 1 && hw.canHarvest === true);
}
{
  // Swords and shears.
  const sc = miningInfo263({ blockName: 'cobweb', itemName: 'diamond_sword', hardness: 4, requiresTool: true });
  ok('sword on cobweb: speed 15, drops', sc.speed === 15 && sc.canHarvest === true);
  const shc = miningInfo263({ blockName: 'cobweb', itemName: 'shears', hardness: 4, requiresTool: true });
  ok('shears on cobweb: speed 15, drops', shc.speed === 15 && shc.canHarvest === true);
  const pa = miningInfo263({ blockName: 'cobweb', itemName: null, hardness: 4, requiresTool: true });
  ok('cobweb by hand (requires tool): no drops', pa.canHarvest === false);
  const sl = miningInfo263({ blockName: 'oak_leaves', itemName: 'diamond_sword', hardness: 0.2 });
  ok('sword on oak_leaves: sword_efficient speed 1.5, drops', sl.speed === 1.5 && sl.canHarvest === true);
  const sb = miningInfo263({ blockName: 'bamboo', itemName: 'diamond_sword', hardness: 1 });
  ok('sword on bamboo: sword_instantly_mines -> breaks in 1 tick', sb.speed > 1e30 && sb.ticks === 1);
  const sw = miningInfo263({ blockName: 'white_wool', itemName: 'shears', hardness: 0.8 });
  ok('shears on white_wool: speed 5, drops (wool needs no tool)', sw.speed === 5 && sw.canHarvest === true);
  const sv = miningInfo263({ blockName: 'vine', itemName: 'shears', hardness: 0.2 });
  ok('shears on vine: minor speed 2, drops', sv.speed === 2 && sv.canHarvest === true);
  const sst = miningInfo263({ blockName: 'stone', itemName: 'shears', hardness: 1.5, requiresTool: true });
  ok('shears on stone: speed 1, no drops', sst.speed === 1 && sst.canHarvest === false);
}
{
  // Non-tools and unknown tools.
  const d = miningInfo263({ blockName: 'stone', itemName: 'diamond', hardness: 1.5, requiresTool: true });
  ok('diamond item on stone: speed 1, no drops', d.speed === 1 && d.canHarvest === false && d.toolKind === null && d.tier === -1);
  const my = miningInfo263({ blockName: 'iron_ore', itemName: 'mythril_pickaxe', hardness: 3 });
  ok('unknown-material pickaxe (no 26.3 tool component) cannot harvest iron_ore', my.speed === 1 && my.canHarvest === false);
  const rough = miningInfo263({ blockName: 'stone', itemName: 'mythril_pickaxe', hardness: 1.5, requiresTool: true });
  ok('unknown-material pickaxe stays at speed 1 (no tier rule)', rough.speed === 1 && rough.canHarvest === false);
}

// ---- speed modifiers -------------------------------------------------------
{
  const base = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true });
  const eff = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, efficiency: 5 });
  ok('efficiency 5 adds 5*5+1 to speed 8 -> 34', near(eff, 34 / 1.5 / 30) && near(base, 8 / 1.5 / 30));
  const eff0 = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, efficiency: 0 });
  ok('efficiency 0 changes nothing', near(eff0, base));
  const effWrong = relativeHardness263('diamond_axe', 'stone', { hardness: 1.5, requiresTool: true, efficiency: 5 });
  ok('efficiency never boosts speed below/equal 1', near(effWrong, 1 / 1.5 / 100));
  const haste = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, haste: 2 });
  ok('haste II multiplies speed by 1 + 0.2*3 = 1.6', near(haste, 8 * 1.6 / 1.5 / 30));
  const fatigue = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, fatigue: 0 });
  ok('mining fatigue I multiplies speed by 0.3', near(fatigue, 8 * 0.3 / 1.5 / 30));
  const fatigue3 = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, fatigue: 9 });
  ok('mining fatigue amplifier clamps at 8.1e-4', near(fatigue3, 8 * 8.1e-4 / 1.5 / 30));
  const wet = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, inWater: true });
  ok('underwater without aqua affinity divides speed by 5', near(wet, 8 / 5 / 1.5 / 30));
  const wetA = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, inWater: true, aquaAffinity: true });
  ok('aqua affinity keeps full speed underwater', near(wetA, 8 / 1.5 / 30));
  const air = relativeHardness263('diamond_pickaxe', 'stone', { hardness: 1.5, requiresTool: true, onGround: false });
  ok('airborne divides speed by 5', near(air, 8 / 5 / 1.5 / 30));
  ok('hardness 0 is instant (Infinity relative hardness, 0 ticks)',
    relativeHardness263(null, 'torch', { hardness: 0 }) === Infinity && blockBreakTicks263(null, 'torch', { hardness: 0 }) === 0 && blockBreakTicksExact263(null, 'torch', { hardness: 0 }) === 0);
  ok('negative hardness is unbreakable (0 relative hardness, Infinity ticks)',
    relativeHardness263('diamond_pickaxe', 'bedrock', { hardness: -1 }) === 0 && blockBreakTicks263('diamond_pickaxe', 'bedrock', { hardness: -1 }) === Infinity && blockBreakTicksExact263('diamond_pickaxe', 'bedrock', { hardness: -1 }) === Infinity);
}

// ---- Part 2: sweep all 1286 real 26.3 blocks -------------------------------
{
  ok('real block table has 1286 blocks', blocks263.length === 1286, String(blocks263.length));
  let badClass = 0, badTier = 0, badOutside = 0, badGating = 0, badSpeed = 0, missingNeeds = 0;
  for (const b of blocks263) {
    const tagClass = CLASS_OF.get(b.name) || null;
    if (requiredToolClass263(b.name) !== tagClass) badClass++;
    const wantTier = hasTag263('block', 'needs_diamond_tool', b.name) ? 3 : hasTag263('block', 'needs_iron_tool', b.name) ? 2 : hasTag263('block', 'needs_stone_tool', b.name) ? 1 : 0;
    if (requiredTier263(b.name) !== wantTier) badTier++;
    if (wantTier > 0 && tagClass !== 'pickaxe') missingNeeds++;
    if (!tagClass) {
      // Not mined with any of the 4 tags: no tool gets a speed bonus.
      for (const mat of ['wooden', 'iron', 'diamond', 'netherite']) {
        for (const kind of MINED_WITH_TAGS263) {
          if (miningSpeed263(`${mat}_${kind}`, b.name) !== 1) badOutside++;
        }
      }
    }
    // Pickaxe tiers against every pickaxe-mined block (real 26.3 rules).
    if (tagClass === 'pickaxe') {
      for (const mat of Object.keys(PICK_SPEED)) {
        const tier = TOOL_TIERS263[mat];
        const tool = `${mat}_pickaxe`;
        const okTier = tier >= wantTier;
        const wantSpeed = okTier ? PICK_SPEED[mat] : 1;
        if (miningSpeed263(tool, b.name) !== wantSpeed) badSpeed++;
        const require = blockRequiresTool263(b.name, { requiresTool: true });
        const harvested = canHarvest263(tool, b.name, { requiresTool: require });
        if (harvested !== okTier) badGating++;
      }
    }
  }
  ok('all 1286 blocks: requiredToolClass263 matches the 4 mineable tags', badClass === 0, String(badClass));
  ok('all 1286 blocks: requiredTier263 matches needs_stone/iron/diamond tags', badTier === 0, String(badTier));
  ok('every needs_*_tool block is in mineable/pickaxe', missingNeeds === 0, String(missingNeeds));
  ok('blocks outside the 4 mined-with tags are never sped up by any of the 4 tool classes', badOutside === 0, String(badOutside));
  ok('all pickaxe tiers get the exact 26.3 speed on every mineable/pickaxe block (wrong tier = 1)', badSpeed === 0, String(badSpeed));
  ok('all pickaxe tiers harvest every needs_* block iff tier >= required tier (542 blocks x 7 tiers)', badGating === 0, String(badGating));
}
{
  // Axe/shovel/hoe sweeps: correct class gets the material speed, others 1.
  let badAxe = 0, badShovel = 0, badHoe = 0, badWrong = 0;
  for (const mat of Object.keys(PICK_SPEED)) {
    for (const b of tag263('block', 'mineable/axe')) if (miningSpeed263(`${mat}_axe`, b) !== PICK_SPEED[mat]) badAxe++;
    for (const b of tag263('block', 'mineable/shovel')) if (miningSpeed263(`${mat}_shovel`, b) !== PICK_SPEED[mat]) badShovel++;
    for (const b of tag263('block', 'mineable/hoe')) if (miningSpeed263(`${mat}_hoe`, b) !== PICK_SPEED[mat]) badHoe++;
  }
  for (const b of tag263('block', 'mineable/axe')) {
    if (miningSpeed263('diamond_pickaxe', b) !== 1 || miningSpeed263('diamond_shovel', b) !== 1 || miningSpeed263('diamond_hoe', b) !== 1) badWrong++;
  }
  for (const b of tag263('block', 'mineable/shovel')) {
    if (miningSpeed263('diamond_pickaxe', b) !== 1 || miningSpeed263('diamond_axe', b) !== 1 || miningSpeed263('diamond_hoe', b) !== 1) badWrong++;
  }
  for (const b of tag263('block', 'mineable/hoe')) {
    if (miningSpeed263('diamond_pickaxe', b) !== 1 || miningSpeed263('diamond_axe', b) !== 1 || miningSpeed263('diamond_shovel', b) !== 1) badWrong++;
  }
  ok('all 7 axe materials mine every mineable/axe block at their speed', badAxe === 0, String(badAxe));
  ok('all 7 shovel materials mine every mineable/shovel block at their speed', badShovel === 0, String(badShovel));
  ok('all 7 hoe materials mine every mineable/hoe block at their speed', badHoe === 0, String(badHoe));
  ok('wrong tool classes get speed 1 on every axe/shovel/hoe block', badWrong === 0, String(badWrong));
  ok('non-mineable blocks drop with any tool; real requires-tool blocks do not (stone, deepslate, cobweb, snow_block)',
    canHarvest263('wooden_pickaxe', 'oak_log') === true && canHarvest263(null, 'oak_log') === true && canHarvest263(null, 'stone') === false &&
    canHarvest263('wooden_pickaxe', 'stone') === true && canHarvest263(null, 'deepslate') === false && canHarvest263('wooden_pickaxe', 'deepslate') === true &&
    canHarvest263(null, 'stone', { requiresTool: false }) === true && canHarvest263(null, 'stone', { requiresTool: true }) === false &&
    canHarvest263(null, 'cobweb') === false && canHarvest263('shears', 'cobweb') === true && canHarvest263('wooden_sword', 'cobweb') === true &&
    canHarvest263(null, 'snow_block') === false && canHarvest263('wooden_shovel', 'snow_block') === true && canHarvest263('stone_shovel', 'snow_block') === true && canHarvest263('iron_pickaxe', 'snow_block') === false);
  ok('miningInfo263 uses the real requires-tool property when not overridden',
    miningInfo263({ blockName: 'deepslate', itemName: 'wooden_pickaxe', hardness: 3 }).canHarvest === true &&
    miningInfo263({ blockName: 'deepslate', itemName: null, hardness: 3 }).canHarvest === false &&
    miningInfo263({ blockName: 'oak_log', itemName: null, hardness: 2 }).canHarvest === true &&
    miningInfo263({ blockName: 'snow_block', itemName: null, hardness: 0.2 }).requiresTool === true &&
    miningInfo263({ blockName: 'stone', itemName: null, hardness: 1.5 }).canHarvest === false &&
    miningInfo263({ blockName: 'stone', itemName: 'wooden_pickaxe', hardness: 1.5 }).canHarvest === true);
}

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
