// Focused test: 26.3 block/item/entity registry consistency.
// Run: node tests/test-registry-consistency263.mjs
//
// Locks the captured 26.3 registry facts and the rule that no live mapping
// emits a block that is absent from the registry (mossy_deepslate_bricks is
// not a 26.3 block; the real blocks are deepslate_bricks / deepslate_tiles
// and their cracked forms). Every legacy item row and variation must map to
// a real 26.3 item name; the structural registry check must have 0 errors.
import fs from 'node:fs';
import { checkRegistry263, ABSENT_BLOCK_263 } from '../tools/check-registry263.mjs';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const r = checkRegistry263();
const f = r.facts;

check('1286 26.3 blocks', f.blocks === 1286, String(f.blocks));
check('35723 26.3 states', f.states === 35723, String(f.states));
check('1658 26.3 items', f.items === 1658, String(f.items));
check('1658 item default entries', f.itemDefaults === 1658, String(f.itemDefaults));
check('161 26.3 entities', f.entities === 161, String(f.entities));
check('1129 block items', f.blockItems === 1129, String(f.blockItems));
check('states table has all 1286 blocks', f.stateBlocks === 1286, String(f.stateBlocks));
check('blocktable263 emits only registered blocks', r.errors.filter((e) => e.includes('blocktable263 emits')).length === 0,
  r.errors.filter((e) => e.includes('blocktable263 emits'))[0] || '');
check('blocktable263 covers legacy block ids', r.errors.filter((e) => e.includes('blocktable263 entry')).length === 0,
  r.errors.filter((e) => e.includes('blocktable263 entry'))[0] || '');
check('post-1.8 legacy blocks resolve to 26.3', r.errors.filter((e) => e.includes('post-1.8')).length === 0,
  r.errors.filter((e) => e.includes('post-1.8'))[0] || '');
check(ABSENT_BLOCK_263 + ' is absent from 26.3 blocks', f.mossyDeepslateBricksAbsent === true);
check('blocktable263 never emits ' + ABSENT_BLOCK_263, !r.errors.some((e) => e.includes('maps a state to ' + ABSENT_BLOCK_263)));
check('structural registry check passes', r.ok, r.errors.slice(0, 3).join(' | '));

// Direct data assertions (independent of the checker code path).
const blocks263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')).blocks;
const items263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-items.json', 'utf8')).items;
const entities263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-entities.json', 'utf8')).entities;
const defs263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-item-defaults.json', 'utf8')).items;
const names = new Set(blocks263.map((b) => b.name));
const inames = new Set(items263.map((i) => i.name));
check('blocks names unique', names.size === blocks263.length, `${names.size} != ${blocks263.length}`);
check('items names unique', inames.size === items263.length, `${inames.size} != ${items263.length}`);
check('entities names unique', new Set(entities263.map((e) => e.name)).size === entities263.length);
check('item defaults names match items exactly', defs263.length === items263.length && defs263.every((d, i) => d.name === items263[i].name));
check('cracked_deepslate_bricks exists', names.has('cracked_deepslate_bricks'));
check('cracked_deepslate_tiles exists', names.has('cracked_deepslate_tiles'));
check('deepslate_bricks exists', names.has('deepslate_bricks'));
check('deepslate_tiles exists', names.has('deepslate_tiles'));
check('mossy_deepslate_bricks absent from blocks', !names.has(ABSENT_BLOCK_263));
check('mossy_deepslate_bricks absent from items', !inames.has(ABSENT_BLOCK_263));
check('mossy_cobblestone still exists', names.has('mossy_cobblestone') && inames.has('mossy_cobblestone'));

// ---- legacy item names: every row and variation maps to a real 26.3 item --
check('475 legacy item rows', f.legacyRows === 475, String(f.legacyRows));
check('every legacy item row has a real 26.3 name263', f.legacyRowsWithName263 === f.legacyRows,
  `${f.legacyRowsWithName263}/${f.legacyRows}`);
check('every legacy item variation has a real 26.3 name263',
  f.legacyVariationsWithName263 === f.legacyVariations,
  `${f.legacyVariationsWithName263}/${f.legacyVariations}`);
check('0 legacy item name gaps', r.legacyGaps.length === 0 && f.legacyNameGaps === 0,
  r.legacyGaps.slice(0, 5).join(' | '));
check('server RENAME table stays valid', f.serverRenameKeys === 81 &&
  !r.errors.some((e) => e.includes('server RENAME')), String(f.serverRenameKeys));
{
  const rows = JSON.parse(fs.readFileSync(root + 'app/data/items.json', 'utf8'));
  const legacy = rows.filter((x) => x.itemId263 === undefined);
  check('all 475 legacy rows carry name263 in items.json',
    legacy.length === 475 && legacy.every((x) => typeof x.name263 === 'string' && inames.has(x.name263)));
  check('all legacy variations carry name263 in items.json',
    legacy.every((x) => (x.variations || []).every((v) => typeof v.name263 === 'string' && inames.has(v.name263))));
}

console.log(`registry-consistency263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const e of r.errors.slice(0, 15)) console.log('  ERROR ' + e);
  for (const x of failures.slice(0, 20)) console.log('  FAIL ' + x);
  process.exit(1);
}
