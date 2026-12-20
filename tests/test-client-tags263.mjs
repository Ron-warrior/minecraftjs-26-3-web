// Client side of item 6 (26.3 tags): 26.3 enchantment names in ENCH_NAMES +
// LANG_ALIAS (enchantment.minecraft.*), and tag-driven tool speed / harvest
// for live 26.3 blocks (mining263.js). Legacy 1.8 block defs and opts.legacy
// keep the old Items.strVsBlock/canHarvest path.
// Run: node tests/test-client-tags263.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Items } from '../app/js/game/items.js';
import { initLive263 } from '../app/js/world/live263.js';
import { LANG_ALIAS } from '../app/js/assets.js';
import { tableOffers263 } from '../app/js/local/vanilla26/enchant263.js';

const root = new URL('../', import.meta.url).pathname;
const readJson = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks = readJson('app/data/blocks.json');
const itemsData = readJson('app/data/items.json');
const enchData = readJson('app/data/mc263-enchantments.json');
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(root + 'app/assets/minecraft/lang/en_us.json.gz')).toString('utf8'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// ---- fake asset manager using the real 26.3 language table -----------------
const itemsById = new Map();
const itemsByName = new Map();
for (const it of itemsData) { itemsById.set(it.id, it); itemsByName.set(it.name, it); }
const translate = (key, args = []) => {
  let k = LANG_ALIAS[key] || key;
  let s = lang[k] !== undefined ? lang[k] : key;
  let i = 0;
  s = s.replace(/%(%|(\d+\$)?[sd])/g, (m, spec, pos) => {
    if (spec === '%') return '%';
    const idx = pos ? parseInt(pos, 10) - 1 : i++;
    return args[idx] !== undefined ? args[idx] : '';
  });
  return s;
};
const assets = {
  lang, translate, itemsById, itemsByName,
  data: { blocks, items: itemsData, materials: {}, foods: [] },
};
initLive263({ blocks, items: itemsData });
const items = new Items(assets);

// ---- 1. 26.3 enchantment names + lang aliases ------------------------------
ok('43 real enchantments loaded', enchData.enchantments.length === 43, String(enchData.enchantments.length));
ok('LANG_ALIAS maps classic 1.8 key to 26.3 key',
  LANG_ALIAS['enchantment.digging'] === 'enchantment.minecraft.efficiency' &&
  LANG_ALIAS['enchantment.protect.all'] === 'enchantment.minecraft.protection' &&
  LANG_ALIAS['enchantment.damage.arthropods'] === 'enchantment.minecraft.bane_of_arthropods' &&
  LANG_ALIAS['enchantment.waterWorker'] === 'enchantment.minecraft.aqua_affinity');
ok('LANG_ALIAS maps post-1.8 bare enchantment names',
  LANG_ALIAS['enchantment.sweeping_edge'] === 'enchantment.minecraft.sweeping_edge' &&
  LANG_ALIAS['enchantment.binding_curse'] === 'enchantment.minecraft.binding_curse' &&
  LANG_ALIAS['enchantment.wind_burst'] === 'enchantment.minecraft.wind_burst');

const enchById = new Map(enchData.enchantments.map((e) => [e.id, e]));
for (const e of enchData.enchantments) {
  const got = items.enchantmentName(e.id, 1);
  const want = lang['enchantment.minecraft.' + e.name] + ' I';
  ok(`enchantment ${e.id} ${e.name} translates`, got === want, `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
}
// classic ids unchanged
ok('classic 32 = Efficiency', items.enchantmentName(32, 3) === 'Efficiency III', items.enchantmentName(32, 3));
ok('classic 16 = Sharpness', items.enchantmentName(16, 1) === 'Sharpness I');
ok('classic 17 = Smite', items.enchantmentName(17, 1) === 'Smite I');
ok('classic 18 = Bane of Arthropods', items.enchantmentName(18, 1) === 'Bane of Arthropods I', items.enchantmentName(18, 1));
ok('classic 19 = Knockback', items.enchantmentName(19, 2) === 'Knockback II');
ok('classic 20 = Fire Aspect', items.enchantmentName(20, 1) === 'Fire Aspect I');
ok('classic 21 = Looting', items.enchantmentName(21, 1) === 'Looting I');
ok('classic 33 = Silk Touch', items.enchantmentName(33, 1) === 'Silk Touch I');
ok('classic 35 = Fortune', items.enchantmentName(35, 1) === 'Fortune I');
ok('classic 34 = Unbreaking', items.enchantmentName(34, 1) === 'Unbreaking I');
ok('new 70 = Curse of Binding', items.enchantmentName(70, 1) === 'Curse of Binding I', items.enchantmentName(70, 1));
ok('new 87 = Wind Burst', items.enchantmentName(87, 1) === 'Wind Burst I', items.enchantmentName(87, 1));
ok('unknown id 69 still returns null', items.enchantmentName(69, 1) === null);
ok('every 26.3 id has a unique name', new Set(enchData.enchantments.map((e) => items.enchantmentName(e.id, 1))).size === 43);

// Enchanting-table clues decode with items.enchantmentName(id & 255, id >> 8)
let clueCount = 0, newClue = 0;
for (const itemName of ['diamond_sword', 'diamond_pickaxe', 'book']) {
  for (let seed = 1; seed <= 40; seed++) {
    const res = tableOffers263({ seed, shelves: 15, itemName: itemName === 'book' ? '' : itemName, book: itemName === 'book' });
    for (const clue of res.clues) {
      if (clue < 0) continue;
      clueCount++;
      const id = clue & 255, lvl = (clue >> 8) & 255;
      const nm = items.enchantmentName(id, lvl);
      ok(`clue ${clue} (${itemName}) decodes to a real name`, nm !== null && !nm.includes('enchantment.'), String(nm));
      if (id >= 70) newClue++;
    }
  }
}
ok('table clues decoded', clueCount > 100, String(clueCount));
ok('post-1.8 table clues appear and decode', newClue > 0, String(newClue));

// tooltip shows the real 26.3 name for a new numeric id
{
  const stack = { id: 278, damage: 0, count: 1, nbt: {}, _simple: { ench: [{ id: 80, lvl: 2 }] } };
  const lines = items.tooltip(stack);
  ok('tooltip shows Piercing II', lines.includes('§7Piercing II'), JSON.stringify(lines));
  const stack2 = { id: 268, damage: 0, count: 1, nbt: {}, _simple: { ench: [{ id: 84, lvl: 3 }, { id: 32, lvl: 5 }] } };
  const lines2 = items.tooltip(stack2);
  ok('tooltip shows Sweeping Edge III', lines2.includes('§7Sweeping Edge III'), JSON.stringify(lines2));
  ok('tooltip shows classic Efficiency V', lines2.includes('§7Efficiency V'), JSON.stringify(lines2));
}

// ---- 2. tag-driven tool speed + harvest on live 26.3 block rows ------------
const findBlock = (n) => blocks.find((b) => b.name263 === n) || blocks.find((b) => b.name === n);
const item = (id) => ({ id, count: 1, damage: 0, nbt: null });
const block = (n) => {
  const b = findBlock(n);
  ok(`block ${n} exists in blocks.json`, !!b);
  return b;
};
{
  const stone = block('stone'), dirt = block('dirt'), obsidian = block('obsidian');
  const ironOre = block('iron_ore'), diamondOre = block('diamond_ore');
  const oakLog = block('oak_log'), cobweb = block('cobweb');

  const wp = item(270), dp = item(278), ip = item(257), wa = item(271), sh = item(359), ws = item(268);

  ok('wooden pickaxe on stone: speed 2', items.strVsBlock(wp, stone) === 2, String(items.strVsBlock(wp, stone)));
  ok('wooden pickaxe on stone: harvests', items.canHarvest(wp, stone) === true);
  ok('stone by hand: speed 1', items.strVsBlock(null, stone) === 1);
  ok('stone by hand: no drops (requires tool)', items.canHarvest(null, stone) === false);
  ok('dirt by hand: drops', items.canHarvest(null, dirt) === true);
  ok('diamond pickaxe on obsidian: speed 8 + harvest', items.strVsBlock(dp, obsidian) === 8 && items.canHarvest(dp, obsidian) === true,
    `${items.strVsBlock(dp, obsidian)}/${items.canHarvest(dp, obsidian)}`);
  ok('wooden pickaxe on obsidian: speed 1 + no harvest (tier gate)',
    items.strVsBlock(wp, obsidian) === 1 && items.canHarvest(wp, obsidian) === false,
    `${items.strVsBlock(wp, obsidian)}/${items.canHarvest(wp, obsidian)}`);
  ok('iron pickaxe on diamond ore: speed 6 + harvest', items.strVsBlock(ip, diamondOre) === 6 && items.canHarvest(ip, diamondOre) === true,
    `${items.strVsBlock(ip, diamondOre)}/${items.canHarvest(ip, diamondOre)}`);
  ok('stone pickaxe on diamond ore: speed 1, no harvest (needs iron)',
    items.strVsBlock(item(274), diamondOre) === 1 && items.canHarvest(item(274), diamondOre) === false,
    `${items.strVsBlock(item(274), diamondOre)}/${items.canHarvest(item(274), diamondOre)}`);
  ok('wooden pickaxe on iron ore: speed 1 + no harvest (tier gate)',
    items.strVsBlock(wp, ironOre) === 1 && items.canHarvest(wp, ironOre) === false,
    `${items.strVsBlock(wp, ironOre)}/${items.canHarvest(wp, ironOre)}`);
  ok('stone pickaxe on iron ore: speed 4 + harvest', items.strVsBlock(item(274), ironOre) === 4 && items.canHarvest(item(274), ironOre) === true);
  ok('wooden axe on oak log: speed 2 + harvest', items.strVsBlock(wa, oakLog) === 2 && items.canHarvest(wa, oakLog) === true,
    `${items.strVsBlock(wa, oakLog)}/${items.canHarvest(wa, oakLog)}`);
  ok('oak log by hand still drops', items.canHarvest(null, oakLog) === true);
  ok('shears on cobweb: speed 15 + harvest', items.strVsBlock(sh, cobweb) === 15 && items.canHarvest(sh, cobweb) === true,
    `${items.strVsBlock(sh, cobweb)}/${items.canHarvest(sh, cobweb)}`);
  ok('sword on cobweb: speed 15 + harvest', items.strVsBlock(ws, cobweb) === 15 && items.canHarvest(ws, cobweb) === true);
  ok('cobweb by hand: no drops', items.canHarvest(null, cobweb) === false);
  ok('matching tool class: pickaxe on oak log speed 1', items.strVsBlock(item(278), oakLog) === 1);

  // New 26.3 tool rows (defaults.tool rules in items.json)
  const np = itemsData.find((r) => r.name === 'netherite_pickaxe');
  ok('Netherite Pickaxe live row exists', !!np);
  if (np) {
    ok('netherite pickaxe on obsidian: speed 9 + harvest', items.strVsBlock(np, obsidian) === 9 && items.canHarvest(np, obsidian) === true,
      `${items.strVsBlock(np, obsidian)}/${items.canHarvest(np, obsidian)}`);
  }
  const mace = itemsData.find((r) => r.name === 'mace');
  if (mace) ok('mace on stone: speed 1', items.strVsBlock(mace, stone) === 1, String(items.strVsBlock(mace, stone)));

  // Legacy path stays for legacy calls.
  ok('legacy opt-in keeps old obsidian speed (tier-ignoring 1.8 path)',
    items.strVsBlock(wp, obsidian, { legacy: true }) === 2, String(items.strVsBlock(wp, obsidian, { legacy: true })));
  const plain18 = { id: 9001, name: 'modded_rock', material: 'rock', hardness: 1.5, harvestTools: { 257: true, 274: true } };
  ok('plain 1.8 block def (no 26.3 metadata) keeps old path: wooden pickaxe speed 2',
    items.strVsBlock(wp, plain18) === 2, String(items.strVsBlock(wp, plain18)));
  ok('plain 1.8 block def: stone pickaxe harvests via harvestTools', items.canHarvest(item(274), plain18) === true);
  ok('plain 1.8 block def: wooden pickaxe cannot harvest (old map)', items.canHarvest(wp, plain18) === false);
  // interactivity: miningInfo263 summary
  const info = items.miningInfo263(wp, stone);
  ok('miningInfo263 summary fields', info.blockName === 'stone' && info.itemName === 'wooden_pickaxe' &&
    info.speed === 2 && info.canHarvest === true && info.requiresTool === true, JSON.stringify(info));
  ok('miningInfo263 hand on dirt', (() => { const i = items.miningInfo263(null, dirt); return i.itemName === '' && i.speed === 1 && i.canHarvest === true && i.requiresTool === false; })());

  // Legacy row name mapping: legacy "web" row -> 26.3 "cobweb"
  const webRow = blocks.find((b) => !b.name263 && b.name === 'web');
  if (webRow) {
    ok('legacy web row maps to 26.3 cobweb for mining', items.miningInfo263(sh, webRow).blockName === 'cobweb' && items.miningInfo263(sh, webRow).speed === 15,
      JSON.stringify(items.miningInfo263(sh, webRow)));
  }
}

console.log(`client-tags263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
