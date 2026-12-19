// Harvest/tool-gating parity for the 341 frozen legacy block rows.
//
// Part 1 (data): derive tool class, harvest tier, tool ids/names and
// requires-tool invariants for every mapped 26.3 block name from the real
// 26.3 block tags in app/assets/minecraft/tags/block (same rules as
// tools/build-live-blocks263.mjs toolInfo) and compare all 16 legacy metas
// of every legacy row (blocks.json rows without name263) against them. It
// also checks that harvestTools only holds tools of the right class and
// tier and that known real 26.3 hand-drop blocks (cobweb, planks, dirt,
// logs, leaves, crops, wool, ...) do not require a tool while tool-gated
// blocks (stone, ores, snow with a shovel, ...) do.
//
// Part 2 (server): drive the real LocalServer.onDig in a legacy (non-native)
// world cell for every legacy row and all 16 metas with no tool, an
// opposite-class wrong tool, and the right legacy + canonical 26.3 tool ids
// from row.harvestTools, and check whether dropForBlock is called.
// dropForBlock is stubbed so this test is independent of the loot-rule data
// work.
//
// Run: node tests/test-legacy-harvest263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (s) => String(s || '').replace(/^minecraft:/, '');

// ---- real 26.3 block tags (recursive) --------------------------------------
const TAG_DIR = root + 'app/assets/minecraft/tags/block/';
const tagCache = new Map();
function tagValues(name, seen = new Set()) {
  const key = bare(name);
  if (tagCache.has(key)) return tagCache.get(key);
  if (seen.has(key)) return new Set();
  seen.add(key);
  const file = TAG_DIR + key + '.json';
  const out = new Set();
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const raw of j.values || []) {
      const v = typeof raw === 'string' ? raw : raw && raw.id;
      if (!v) continue;
      if (v.startsWith('#')) for (const n of tagValues(v.slice(1), seen)) out.add(n);
      else out.add(bare(v));
    }
  }
  seen.delete(key);
  tagCache.set(key, out);
  return out;
}

const tags = {
  pickaxe: tagValues('mineable/pickaxe'),
  axe: tagValues('mineable/axe'),
  shovel: tagValues('mineable/shovel'),
  hoe: tagValues('mineable/hoe'),
  shears: new Set([
    ...tagValues('shears_extreme_breaking_speed'),
    ...tagValues('shears_major_breaking_speed'),
    ...tagValues('shears_minor_breaking_speed'),
  ]),
  sword: new Set([...tagValues('sword_efficient'), ...tagValues('sword_instantly_mines')]),
  needsStone: tagValues('needs_stone_tool'),
  needsIron: tagValues('needs_iron_tool'),
  needsDiamond: tagValues('needs_diamond_tool'),
  // Tags whose blocks drop by hand in real 26.3 (no correct-tool gate).
  hand: new Set([
    ...tagValues('leaves'), ...tagValues('saplings'), ...tagValues('crops'),
    ...tagValues('flowers'), ...tagValues('wool'), ...tagValues('planks'),
    ...tagValues('logs'), ...tagValues('logs_that_burn'),
    ...tagValues('wooden_doors'), ...tagValues('wooden_trapdoors'),
    ...tagValues('wooden_fences'), ...tagValues('fence_gates'),
    ...tagValues('wooden_buttons'), ...tagValues('wooden_pressure_plates'),
  ]),
};

ok('pickaxe tag resolved from app/assets block tags', tags.pickaxe.size > 500, String(tags.pickaxe.size));
ok('needs diamond tool tag resolved', tags.needsDiamond.size >= 5, String(tags.needsDiamond.size));

// ---- toolInfo: same rules as tools/build-live-blocks263.mjs -----------------
const TIER = { wooden: 0, golden: 0, copper: 1, stone: 1, iron: 2, diamond: 3, netherite: 4 };
const TOOLS = new Map(); // name -> {id, tier, kind}
for (const it of items18) {
  if (!it || !it.name) continue;
  if (it.name === 'shears') { TOOLS.set('shears', { id: it.id, tier: 0, kind: 'shears' }); continue; }
  const m = /^(wooden|golden|copper|stone|iron|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/.exec(it.name);
  if (m) TOOLS.set(it.name, { id: it.id, tier: TIER[m[1]], kind: m[2] });
}
const TOOL_BY_ID = new Map();
for (const [name, t] of TOOLS) TOOL_BY_ID.set(t.id, { name, ...t });

function toolInfo(name) {
  // 26.3 tool rules: cobweb is correct_for_drops for all swords + shears.
  if (name === 'cobweb') {
    const harvestTools = {};
    const harvestToolNames = new Set();
    for (const [n, t] of TOOLS) {
      if (t.kind !== 'sword' && t.kind !== 'shears') continue;
      harvestTools[String(t.id)] = true;
      harvestToolNames.add(n);
    }
    return { tool: 'sword', harvestLevel: 0, harvestTools, harvestToolNames: [...harvestToolNames].sort() };
  }
  let primary = 'none';
  let harvestLevel = -1;
  if (tags.pickaxe.has(name)) primary = 'pickaxe';
  else if (tags.axe.has(name)) primary = 'axe';
  else if (tags.shovel.has(name)) primary = 'shovel';
  else if (tags.hoe.has(name)) primary = 'hoe';
  if (primary === 'none' && tags.shears.has(name)) primary = 'shears';
  if (primary === 'none' && tags.sword.has(name)) primary = 'sword';

  if (tags.needsDiamond.has(name)) harvestLevel = 3;
  else if (tags.needsIron.has(name)) harvestLevel = 2;
  else if (tags.needsStone.has(name)) harvestLevel = 1;
  else if (primary !== 'none') harvestLevel = 0;

  const harvestTools = {};
  const harvestToolNames = new Set();
  if (primary !== 'none' && primary !== 'shears' && primary !== 'sword') {
    const need = Math.max(0, harvestLevel);
    for (const [n, t] of TOOLS) {
      if (t.kind !== primary || t.tier < need) continue;
      harvestTools[String(t.id)] = true;
      harvestToolNames.add(n);
    }
    for (const tier of Object.keys(TIER)) {
      if (TIER[tier] >= need) harvestToolNames.add(tier + '_' + primary);
    }
  }
  return { tool: primary, harvestLevel, harvestTools, harvestToolNames: [...harvestToolNames].sort() };
}

const legacy = blocks18.filter((r) => r && r.name263 === undefined);
ok('legacy row count stays 341', legacy.length === 341, String(legacy.length));
ok('legacy rows are boolean-gated', legacy.every((r) => typeof r.requiresTool === 'boolean'));

// ---- Part 1: data parity for all 341 rows / 16 metas ------------------------
const toolClasses = new Set(['pickaxe', 'axe', 'shovel', 'hoe', 'sword']);
let mappedChecks = 0;
for (const row of legacy) {
  const byMeta = [];
  for (let m = 0; m < 16; m++) {
    const s = blockStateFor(row.id, m);
    const name = s ? bare(s.name) : null;
    const info = name ? toolInfo(name) : null;
    byMeta.push({ m, name, info });
    ok(`row ${row.id} ${row.name} meta ${m} maps to a 26.3 block`, !!name, String(name));
    if (!info) continue;
    mappedChecks++;
    ok(`row ${row.id} ${row.name} meta ${m} (${name}) tool`, row.tool === info.tool,
      `got ${row.tool}, want ${info.tool}`);
    ok(`row ${row.id} ${row.name} meta ${m} (${name}) harvestLevel`, row.harvestLevel === info.harvestLevel,
      `got ${row.harvestLevel}, want ${info.harvestLevel}`);
  }
  const names = [...new Set(byMeta.map((x) => x.name).filter(Boolean))];
  const infos = byMeta.filter((x) => x.info).map((x) => x.info);

  // harvestTools: expected union over every mapped 26.3 name.
  const wantTools = {};
  for (const i of infos) Object.assign(wantTools, i.harvestTools);
  const gotTools = row.harvestTools || {};
  const wantKeys = Object.keys(wantTools).sort();
  const gotKeys = Object.keys(gotTools).sort();
  const missingTools = wantKeys.filter((k) => !(k in gotTools));
  const extraTools = gotKeys.filter((k) => !(k in wantTools));
  const describeExtra = extraTools.map((k) => {
    const t = TOOL_BY_ID.get(Number(k));
    return t ? `${k}(${t.name} ${t.kind} tier${t.tier})` : `${k}(non-tool)`;
  });
  ok(`row ${row.id} ${row.name} harvestTools match mapped 26.3 names`, missingTools.length === 0 && extraTools.length === 0,
    `missing [${missingTools.join(',')}] extra [${describeExtra.join(',')}] mapped=${names.join('|')}`);

  // harvestToolNames: expected union over every mapped 26.3 name.
  const wantNames = new Set();
  for (const i of infos) for (const n of i.harvestToolNames) wantNames.add(n);
  const gotNames = [...new Set(row.harvestToolNames || [])].sort();
  const wantNameList = [...wantNames].sort();
  ok(`row ${row.id} ${row.name} harvestToolNames match mapped 26.3 names`,
    JSON.stringify(gotNames) === JSON.stringify(wantNameList),
    `got [${gotNames.join(',')}] want [${wantNameList.join(',')}] mapped=${names.join('|')}`);

  // harvestTools kind/tier: every id must be a real tool of the row's tool
  // class at or above its harvest level; non-gathering tool rows must have
  // no harvestTools (catches stale 1.8 swords on cobweb / low pickaxes on
  // ancient debris style bugs).
  if (toolClasses.has(row.tool)) {
    const allowedKinds = row.tool === 'sword' ? new Set(['sword', 'shears']) : new Set([row.tool]);
    for (const k of gotKeys) {
      const t = TOOL_BY_ID.get(Number(k));
      ok(`row ${row.id} ${row.name} harvestTools ${k} is ${row.tool} tier >= ${Math.max(0, row.harvestLevel)}`,
        !!t && allowedKinds.has(t.kind) && (t.kind === 'shears' || t.tier >= Math.max(0, row.harvestLevel)),
        t ? `${t.name} kind=${t.kind} tier=${t.tier}` : 'unknown tool id');
    }
  } else {
    ok(`row ${row.id} ${row.name} has no harvestTools for tool=${row.tool}`,
      gotKeys.length === 0, `got [${describeExtra.join(',')}]`);
  }

  // Every mapped name in a real hand-drop tag must not require a tool.
  const handNames = byMeta.filter((x) => x.name && x.info && tags.hand.has(x.name));
  if (handNames.length && handNames.length === byMeta.filter((x) => x.name).length) {
    ok(`row ${row.id} ${row.name} hand-drop tag blocks do not require a tool`,
      row.requiresTool === false, `mapped=${names.join('|')}`);
  }

  // requiresTool invariants against the mapped 26.3 names.
  if (row.requiresTool) {
    const classes = new Set();
    for (const n of names) classes.add(toolInfo(n).tool);
    const hasToolClass = [...classes].some((t) => toolClasses.has(t));
    ok(`row ${row.id} ${row.name} requiresTool maps to a 26.3 harvest tool class`,
      hasToolClass && row.tool !== 'none',
      `tool=${row.tool} classes=${[...classes].join(',')} mapped=${names.join('|')}`);
    ok(`row ${row.id} ${row.name} requiresTool has harvestTools`,
      Object.keys(gotTools).length > 0, JSON.stringify(gotTools));
  } else {
    const needTier = byMeta.filter((x) => x.info && x.info.harvestLevel > 0);
    ok(`row ${row.id} ${row.name} without requiresTool has no needs_*_tool mapped name`,
      needTier.length === 0,
      needTier.slice(0, 4).map((x) => `${x.m}:${x.name}:${x.info.harvestLevel}`).join(','));
  }
}
ok('all 341 legacy rows map all 16 metas to tool info', mappedChecks === legacy.length * 16,
  String(mappedChecks));

// ---- real 26.3 requires-tool anchors ----------------------------------------
const rowById = new Map(legacy.map((r) => [r.id, r]));
const rowLabel = (id) => {
  const r = rowById.get(id);
  return r ? `row ${id} ${r.name}` : `row ${id}`;
};
// Blocks that real 26.3 drops by hand (no requiresCorrectToolForDrops):
// dirt, grass, planks, sapling, sand, gravel, log, leaves, glass, tall
// grass, wool, wheat, ice, cactus, clay, sugar cane, pumpkin, glowstone,
// melon, vine, flower pot, tall plants, beetroots, pressure plates, iron
// door, brewing stand, ender chest, shulker boxes, conduit.
// (Snow layers and snow blocks are NOT here: in Java edition only a shovel
// yields snowballs/snow, hand and other tools drop nothing. Cobweb is NOT
// here either: 26.3 requires a sword or shears for drops.)
for (const id of [2, 3, 5, 6, 12, 13, 17, 18, 20, 31, 35, 59, 70, 71, 79,
  81, 82, 83, 86, 89, 103, 106, 117, 130, 140, 147, 148, 175, 212, 219, 278]) {
  const r = rowById.get(id);
  ok(`${rowLabel(id)} exists for requiresTool anchor`, !!r);
  if (r) ok(`${rowLabel(id)} does not require a tool`, r.requiresTool === false,
    `requiresTool=${r.requiresTool} tool=${r.tool} harvestTools=${JSON.stringify(r.harvestTools || null)}`);
}
// Blocks that real 26.3 does require a correct tool for drops.
for (const id of [1, 4, 14, 15, 16, 21, 30, 42, 43, 44, 49, 56, 57, 73, 74, 78, 80, 129,
  153, 159, 172, 173, 198, 207, 215, 263, 264, 265, 266, 267, 273, 274, 275, 276, 277,
  314, 315, 316, 317, 318, 329, 330, 331, 332, 333, 340, 341]) {
  const r = rowById.get(id);
  ok(`${rowLabel(id)} exists for requiresTool anchor`, !!r);
  if (r) ok(`${rowLabel(id)} requires a tool`, r.requiresTool === true,
    `requiresTool=${r.requiresTool} tool=${r.tool} harvestLevel=${r.harvestLevel}`);
}
for (const id of [263, 264, 265, 266, 267, 273, 274, 275, 276, 277, 314, 315, 316, 317, 318]) {
  const r = rowById.get(id);
  if (r) ok(`${rowLabel(id)} requires a pickaxe`, r.tool === 'pickaxe' && r.harvestLevel === 0 &&
    !!r.harvestTools && Object.keys(r.harvestTools).length > 0, `tool=${r.tool} lvl=${r.harvestLevel}`);
}
{
  const ad = rowById.get(329);
  const adKeys = ad ? Object.keys(ad.harvestTools || {}).sort() : [];
  const wantNames = ['diamond_pickaxe', 'netherite_pickaxe'];
  const wantIds = wantNames.map((n) => TOOLS.get(n) && String(TOOLS.get(n).id)).sort();
  ok('ancient_debris harvestTools are only diamond + netherite pickaxes',
    !!ad && JSON.stringify(adKeys) === JSON.stringify(wantIds) && ad.harvestLevel === 3 && ad.requiresTool === true,
    `got [${adKeys.join(',')}] want [${wantIds.join(',')}]`);
  const obs = rowById.get(49);
  ok('obsidian requires diamond tier with diamond + netherite pickaxes',
    !!obs && obs.requiresTool === true && obs.harvestLevel === 3 &&
    wantIds.every((id) => obs.harvestTools && obs.harvestTools[id]) &&
    !Object.keys(obs.harvestTools || {}).some((id) => {
      const t = TOOL_BY_ID.get(Number(id));
      return !t || t.kind !== 'pickaxe' || t.tier < 3;
    }), JSON.stringify(obs && obs.harvestTools));
  const stone = rowById.get(1);
  ok('stone requires any pickaxe tier 0',
    !!stone && stone.requiresTool === true && stone.harvestLevel === 0 && stone.tool === 'pickaxe' &&
    ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'golden_pickaxe', 'copper_pickaxe', 'netherite_pickaxe']
      .every((n) => TOOLS.get(n) && stone.harvestTools && stone.harvestTools[String(TOOLS.get(n).id)]),
    JSON.stringify(stone && stone.harvestTools));
  const web = rowById.get(30);
  const wantWebNames = ['copper_sword', 'diamond_sword', 'golden_sword', 'iron_sword',
    'netherite_sword', 'shears', 'stone_sword', 'wooden_sword'];
  const wantWebIds = wantWebNames.map((n) => TOOLS.get(n) && String(TOOLS.get(n).id)).sort();
  ok('cobweb requires a sword or shears with the 26.3 tool ids',
    !!web && web.requiresTool === true && web.tool === 'sword' && web.harvestLevel === 0 &&
    JSON.stringify(Object.keys(web.harvestTools || {}).sort()) === JSON.stringify(wantWebIds) &&
    JSON.stringify([...(web.harvestToolNames || [])].sort()) === JSON.stringify([...wantWebNames].sort()),
    JSON.stringify(web && { tool: web.tool, lvl: web.harvestLevel, tools: web.harvestTools, names: web.harvestToolNames }));
}

// ---- Part 2: onDig harvest gating in a legacy world -------------------------
const itemsById = new Map(items18.map((r) => [r.id, r]));
const toolStack = (id) => ({ id, count: 1, damage: 0, nbt: null });

function makeGateServer() {
  const s = Object.create(LocalServer.prototype);
  s.generator = 'legacy';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.drops = new Map(); s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {}; s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map();
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.trySpongeAbsorb = () => {}; s.tryPowderHarden = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {};
  s.isOpaqueCube = () => true; s.supportFaceOk = () => true;
  s.mod = { loot: new Map() };
  s.nativeBlock263At = () => null; // legacy world: no native sections
  // In-memory legacy cells keyed by "x,y,z"; setBlock clears/updates the cell.
  s._cells = new Map();
  s.getBlock = (x, y, z) => s._cells.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, state) => {
    const k = x + ',' + y + ',' + z;
    if ((state | 0) === 0) s._cells.delete(k); else s._cells.set(k, state | 0);
    return true;
  };
  s._dropCalls = [];
  s.dropForBlock = (...args) => { s._dropCalls.push(args); };
  return s;
}

const gateServer = makeGateServer();

function digOnce(row, meta, held, creative = false) {
  const s = gateServer;
  s._cells.clear();
  s._dropCalls.length = 0;
  s.sent.length = 0;
  s._cells.set('0,64,0', ((row.id << 4) | (meta & 15)) & 0xffff);
  s.gameMode = creative ? 1 : 0;
  s.sinv.main[0] = held;
  s.onDig({ status: creative ? 0 : 2, location: { x: 0, y: 64, z: 0 } });
  return s._dropCalls.length;
}

// Opposite-class wrong tool: an axe for pickaxe/shovel/hoe/none rows and a
// pickaxe for axe rows. It is never a valid harvest tool for a requiresTool
// row and is always present in items.json.
function wrongToolFor(row, htIds) {
  const kind = row.tool === 'pickaxe' ? 'axe' : 'pickaxe';
  let best = null;
  for (const [, t] of TOOLS) {
    if (t.kind !== kind || htIds.includes(t.id) || !itemsById.has(t.id)) continue;
    if (!best || t.tier < best.tier) best = t;
  }
  if (best) return best.id;
  for (const [, t] of TOOLS) {
    if (!htIds.includes(t.id) && itemsById.has(t.id)) return t.id;
  }
  return undefined;
}

let gateCases = 0;
let variantPairs = 0;
for (const row of legacy) {
  const htIds = Object.keys(row.harvestTools || {}).map(Number).sort((a, b) => a - b);
  const isCanonical263 = (id) => {
    const it = itemsById.get(id);
    return !!(it && it.itemId263 !== undefined);
  };
  const rightLegacy = htIds.find((id) => itemsById.has(id) && !isCanonical263(id));
  const rightCanon = htIds.find((id) => isCanonical263(id));
  const wrongId = wrongToolFor(row, htIds);
  // onDig refuses air (cell 0) and bedrock in breakable(), and the dragon egg
  // (id 122) teleports on the first punch and returns before any drop call.
  const unbreakable = row.id === 0 || row.id === 7 || row.id === 122;
  // Every legacy row's 16 metadata states, not only the named variations.
  for (let meta = 0; meta < 16; meta++) {
    variantPairs++;
    const cases = [
      ['no-tool', null],
      ['wrong-tool', wrongId !== undefined ? toolStack(wrongId) : null],
    ];
    if (rightLegacy !== undefined) cases.push([`right-legacy-tool(${rightLegacy})`, toolStack(rightLegacy)]);
    if (rightCanon !== undefined) cases.push([`right-263-tool(${rightCanon})`, toolStack(rightCanon)]);
    for (const [label, held] of cases) {
      const calls = digOnce(row, meta, held, false);
      let want;
      if (unbreakable) want = 0;
      else if (label.startsWith('right-')) want = 1;
      else if (row.requiresTool) want = 0;
      else want = 1;
      gateCases++;
      ok(`gating row ${row.id} ${row.name} meta ${meta} ${label} dropForBlock calls`,
        calls === want, `got ${calls}, want ${want}`);
    }
  }
}
ok('every legacy row was gated for all 16 metas', variantPairs === legacy.length * 16, String(variantPairs));
ok('gating covers all 341 rows', gateCases > legacy.length * 2, String(gateCases));

// Explicit no-tool vs right-tool anchors through the real onDig gate.
{
  const calls = (id, meta, heldId) => digOnce(rowById.get(id), meta, heldId === null ? null : toolStack(heldId), false);
  ok('web by hand is blocked by the harvest gate (needs a sword or shears)', calls(30, 0, null) === 0, String(calls(30, 0, null)));
  ok('web with a sword passes the harvest gate', calls(30, 0, 267) === 1, String(calls(30, 0, 267)));
  ok('web with shears passes the harvest gate', calls(30, 0, 359) === 1, String(calls(30, 0, 359)));
  ok('dead coral by hand is blocked by the harvest gate (needs a pickaxe)', calls(263, 0, null) === 0, String(calls(263, 0, null)));
  ok('dead coral with a wooden pickaxe passes the harvest gate', calls(263, 0, 270) === 1, String(calls(263, 0, 270)));
  ok('iron door by hand is not gated (26.3 does not require a tool)', calls(71, 0, null) === 1, String(calls(71, 0, null)));
  ok('stone pressure plate by hand is not gated (26.3 does not require a tool)', calls(70, 0, null) === 1, String(calls(70, 0, null)));
  ok('snow_layer by hand is blocked by the harvest gate (needs a shovel)', calls(78, 0, null) === 0, String(calls(78, 0, null)));
  ok('snow_layer with a wooden shovel passes the harvest gate', calls(78, 0, 256) === 1, String(calls(78, 0, 256)));
  ok('snow block by hand is blocked by the harvest gate (needs a shovel)', calls(80, 0, null) === 0, String(calls(80, 0, null)));
  ok('snow block with a wooden shovel passes the harvest gate', calls(80, 0, 256) === 1, String(calls(80, 0, 256)));
  ok('stone by hand is blocked by the harvest gate', calls(1, 0, null) === 0, String(calls(1, 0, null)));
  ok('stone with an axe is blocked by the harvest gate', calls(1, 0, 258) === 0, String(calls(1, 0, 258)));
  ok('stone with a wooden pickaxe passes the harvest gate', calls(1, 0, 270) === 1, String(calls(1, 0, 270)));
  for (const [tid, label] of [[270, 'wooden'], [274, 'stone'], [257, 'iron']]) {
    ok(`ancient_debris with a ${label} pickaxe is blocked by the harvest gate`,
      calls(329, 0, tid) === 0, String(calls(329, 0, tid)));
  }
  ok('ancient_debris with a diamond pickaxe passes the harvest gate', calls(329, 0, 278) === 1, String(calls(329, 0, 278)));
  ok('ancient_debris with a netherite pickaxe passes the harvest gate', calls(329, 0, 6057) === 1, String(calls(329, 0, 6057)));
  ok('obsidian with an iron pickaxe is blocked by the harvest gate', calls(49, 0, 257) === 0, String(calls(49, 0, 257)));
  ok('obsidian with a diamond pickaxe passes the harvest gate', calls(49, 0, 278) === 1, String(calls(49, 0, 278)));
}

// Creative mode (current server semantics, inspected in onDig): the survival
// harvest gate is skipped and onDig still calls dropForBlock. Checked on a
// tool-required pickaxe block and a hand block, not every row.
for (const [id, label] of [[1, 'stone'], [3, 'dirt']]) {
  const row = legacy.find((r) => r.id === id);
  ok(`creative row ${id} ${label} exists`, !!row);
  if (!row) continue;
  const calls = digOnce(row, 0, null, true);
  ok(`creative ${label} by hand still calls dropForBlock (current server semantics)`,
    calls === 1, `got ${calls}, want 1`);
}

if (failed) {
  console.error(`${failed} failed, ${passed} passed (341 legacy rows, ${variantPairs} variant pairs, ${gateCases} gating cases)`);
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
console.log(`ok   ${passed} checks passed (${legacy.length} legacy rows, ${variantPairs} variant pairs, ${gateCases} gating cases)`);
