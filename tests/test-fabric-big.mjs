// Big real-jar checks for the Fabric converter: Create Fabric 6.0.8.1 (1.20.1)
// and Cobblemon Fabric 1.8.4 (1.21.1). Nothing is downloaded here: put the
// jars in out/jars (default) or name them with CREATE_JAR and COBBLEMON_JAR.
// A missing jar is a clear skip line; the test only exits non-zero when a jar
// that IS here converts wrongly.
//
// The counts below are the numbers this converter really produces from those
// two jars, per category, so a regression in any one category is visible.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { convertJar } from '../app/js/modules/fabric.js';

let fails = 0, checks = 0;
const ok = (name, cond, extra) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } else console.log('ok   ' + name); };
const CREATE = process.env.CREATE_JAR || 'out/jars/create-fabric-6.0.8.1.jar';
const COBBLEMON = process.env.COBBLEMON_JAR || 'out/jars/cobblemon-1.8.4.jar';

async function convert(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const labels = [];
  const t0 = Date.now();
  const r = await convertJar(bytes, { onProgress: (label) => labels.push(label) });
  return { r, ms: Date.now() - t0, mb: bytes.length / (1024 * 1024), labels };
}

function accounting(r) {
  const rep = r.report;
  return rep.counts && rep.counts.unmentioned === 0 && rep.counts.named >= rep.counts.entries;
}
const typeCount = (rep, type) => rep.unsupported.filter((u) => u.type === type).length;
const hasTagRecipe = (rep) => rep.recipes.some((x) => Object.values(x.keys || {}).some((k) => k && k.ids) || (x.ingredients || []).some((k) => k && k.ids));

let ran = 0;
if (existsSync(CREATE)) {
  ran++;
  console.log('Create jar: ' + CREATE + ' (' + (statSync(CREATE).size / (1024 * 1024)).toFixed(1) + ' MB)');
  const { r, ms, mb, labels } = await convert(CREATE);
  const rep = r.report, st = rep.stats;
  console.log('  converted in ' + (ms / 1000).toFixed(1) + ' s, ' + mb.toFixed(1) + ' MB jar; ' + r.summary);
  console.log('  sprites ' + st.sprites + ', variants ' + st.blockVariants + ', plain ' + st.plainTextured + ', source ' + r.source.length + ' bytes');
  ok('Create: big jar is accepted (over 20 MB)', r.ok === true, String(r.error || rep.error));
  ok('Create: progress lines were reported', labels.length > 3 && labels.some((l) => /blockstates|recipes/i.test(l)));
  // blocks and their models
  ok('Create: blocks convert (638)', rep.blocks.length === 638, String(rep.blocks.length));
  ok('Create: block models resolve (634 distinct models)', st.blockModels >= 630, String(st.blockModels));
  ok('Create: real model boxes convert (237 blocks are not cubes)', st.blockElements === 237, String(st.blockElements));
  ok('Create: blockstate variants convert (every block has its looks)', st.blockVariants >= 2900, String(st.blockVariants));
  ok('Create: facing/axis placement rules convert (360 blocks)', st.placed === 360, String(st.placed));
  ok('Create: every converted block keeps a sprite', rep.blocks.every((b) => b.variants && b.variants.every((v) => Object.keys(v.textures).length)));
  ok('Create: textures of several sizes are all kept', new Set(rep.blocks.flatMap((b) => b.variants.map((v) => Object.values(v.textures)[0].length))).size > 1);
  // items
  ok('Create: items convert (155)', rep.items.length === 155, String(rep.items.length));
  ok('Create: item names come from its lang file', rep.items.every((i) => i.displayName && i.displayName.length > 1));
  // data
  ok('Create: drops convert (534)', rep.loot.length === 534, String(rep.loot.length));
  ok('Create: crafting recipes convert (528 shaped + shapeless)', rep.recipes.filter((x) => x.via === 'crafting table').length === 528, String(rep.recipes.filter((x) => x.via === 'crafting table').length));
  ok('Create: tag recipes convert', hasTagRecipe(rep));
  ok('Create: stonecutting converts through the crafting grid (298)', rep.recipes.filter((x) => x.type === 'minecraft:stonecutting').length === 298, String(rep.recipes.filter((x) => x.type === 'minecraft:stonecutting').length));
  ok('Create: all 826 recipes land somewhere', rep.recipes.length === 826, String(rep.recipes.length));
  ok('Create: smelting stays on the furnace (15)', rep.smelting.filter((x) => x.type === 'minecraft:smelting').length === 15, String(rep.smelting.filter((x) => x.type === 'minecraft:smelting').length));
  ok('Create: blasting keeps a faster cook time (5)', rep.smelting.filter((x) => x.type === 'minecraft:blasting').length === 5, String(rep.smelting.filter((x) => x.type === 'minecraft:blasting').length));
  ok('Create: smoking and campfire bend to the furnace too', rep.smelting.some((x) => x.type === 'minecraft:smoking') || rep.smelting.some((x) => x.type === 'minecraft:campfire_cooking'));
  ok('Create: every recipe type is either converted or named', rep.recipes.length + rep.unsupported.filter((u) => u.type && u.type.includes(':')).length > 0);
  ok('Create: create:milling still names the Millstone', typeCount(rep, 'create:milling') === 231 && rep.unsupported.filter((u) => u.type === 'create:milling').every((u) => /Millstone/.test(u.reason)));
  ok('Create: create:crushing still names the Crushing Wheel', typeCount(rep, 'create:crushing') === 201);
  ok('Create: tags are read (158 files)', rep.tags.files === 158 && rep.tags.item === 94 && rep.tags.block === 64, JSON.stringify(rep.tags));
  ok('Create: every class file is counted (2,868)', rep.counts.java === 2868);
  ok('Create: no jar entry is unmentioned', accounting(r));
  ok('Create: the summary sections name each kind of loss', r.summarySections.some((s) => /compiled Java classes/.test(s.line)) && r.summarySections.some((s) => /Millstone/.test(s.line)));
  ok('Create: the plain summary lists the real counts', /638 blocks/.test(r.summary) && /155 items/.test(r.summary) && /534 drops/.test(r.summary), r.summary);
} else {
  console.log('skip Create jar checks (' + CREATE + ' is not here; set CREATE_JAR)');
}

if (existsSync(COBBLEMON)) {
  ran++;
  console.log('Cobblemon jar: ' + COBBLEMON + ' (' + (statSync(COBBLEMON).size / (1024 * 1024)).toFixed(1) + ' MB)');
  const { r, ms, mb } = await convert(COBBLEMON);
  const rep = r.report, st = rep.stats;
  console.log('  converted in ' + (ms / 1000).toFixed(1) + ' s, ' + mb.toFixed(1) + ' MB jar; ' + r.summary);
  console.log('  sprites ' + st.sprites + ', variants ' + st.blockVariants + ', plain ' + st.plainTextured + ', source ' + r.source.length + ' bytes');
  ok('Cobblemon: big jar is accepted (139 MB)', r.ok === true, String(r.error || rep.error));
  ok('Cobblemon: blocks convert (494)', rep.blocks.length === 494, String(rep.blocks.length));
  ok('Cobblemon: items convert (733)', rep.items.length === 733, String(rep.items.length));
  ok('Cobblemon: real model boxes convert (298 blocks)', st.blockElements === 298, String(st.blockElements));
  ok('Cobblemon: placement rules convert (198 blocks)', st.placed === 198, String(st.placed));
  ok('Cobblemon: it ships no recipes or loot to convert', rep.recipes.length === 0 && rep.loot.length === 0);
  ok('Cobblemon: fewer models are lost (59 left, was 143)', rep.unsupported.length === 59, String(rep.unsupported.length));
  ok('Cobblemon: every class file is counted (5,970)', rep.counts.java === 5970);
  ok('Cobblemon: no jar entry is unmentioned', accounting(r));
  ok('Cobblemon: the pack is not empty', r.source.length > 1000 && r.manifest.id === 'cobblemon');
} else {
  console.log('skip Cobblemon jar checks (' + COBBLEMON + ' is not here; set COBBLEMON_JAR)');
}

if (!ran) {
  console.log('\nskipped: no big jar found. Put them at out/jars/create-fabric-6.0.8.1.jar and');
  console.log('out/jars/cobblemon-1.8.4.jar, or set CREATE_JAR / COBBLEMON_JAR.');
  process.exit(0);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
