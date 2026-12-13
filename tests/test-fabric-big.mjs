// Big real-jar checks for the Fabric converter: Create Fabric 6.0.8.1 (1.20.1)
// and Cobblemon Fabric 1.8.4 (1.21.1). Nothing is downloaded here: put the
// jars in out/jars (default) or name them with CREATE_JAR and COBBLEMON_JAR.
// A missing jar is a clear skip line; the test only exits non-zero when a jar
// that IS here converts wrongly.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { convertJar } from '../app/js/modules/fabric.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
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
  console.log('  converted in ' + (ms / 1000).toFixed(1) + ' s, ' + mb.toFixed(1) + ' MB jar');
  ok('Create: big jar is accepted (over 20 MB)', r.ok === true);
  ok('Create: progress lines were reported', labels.length > 3 && labels.some((l) => /blockstates|recipes/i.test(l)));
  ok('Create: blocks convert (610)', r.report.blocks.length === 610);
  ok('Create: items convert (164)', r.report.items.length === 164);
  ok('Create: drops convert (504)', r.report.loot.length === 504);
  ok('Create: crafting recipes convert (at least the old 330)', r.report.recipes.length >= 330);
  ok('Create: tag recipes convert (the 169 tag refusals shrink)', hasTagRecipe(r.report));
  ok('Create: smelting stays on the furnace', r.report.smelting.length >= 8);
  ok('Create: every class file is counted (2,868)', r.report.counts.java === 2868);
  ok('Create: stonecutting recipes name the Stonecutter', typeCount(r.report, 'minecraft:stonecutting') === 311
    && r.report.unsupported.filter((u) => u.type === 'minecraft:stonecutting').every((u) => /Stonecutter/.test(u.reason)));
  ok('Create: create:milling recipes name the Millstone', typeCount(r.report, 'create:milling') === 231
    && r.report.unsupported.filter((u) => u.type === 'create:milling').every((u) => /Millstone/.test(u.reason)));
  ok('Create: create:crushing recipes name the Crushing Wheel', typeCount(r.report, 'create:crushing') === 201
    && r.report.unsupported.filter((u) => u.type === 'create:crushing').every((u) => /Crushing Wheel/.test(u.reason)));
  ok('Create: create:deploying recipes name the Deployer', typeCount(r.report, 'create:deploying') === 112);
  ok('Create: create:splashing recipes name the Encased Fan', typeCount(r.report, 'create:splashing') === 68);
  ok('Create: blasting recipes name the Blast Furnace', typeCount(r.report, 'minecraft:blasting') === 43
    && r.report.unsupported.filter((u) => u.type === 'minecraft:blasting').every((u) => /Blast Furnace/.test(u.reason)));
  ok('Create: create:pressing recipes name the Mechanical Press', typeCount(r.report, 'create:pressing') === 39);
  ok('Create: no jar entry is unmentioned', accounting(r));
  ok('Create: the summary sections name each kind of loss',
    r.summarySections.some((s) => /compiled Java classes/.test(s.line))
    && r.summarySections.some((s) => /Millstone/.test(s.line)));
  ok('Create: the plain summary lists the real counts',
    /610 blocks/.test(r.summary) && /164 items/.test(r.summary) && /504 drops/.test(r.summary));
} else {
  console.log('skip Create jar checks (' + CREATE + ' is not here; set CREATE_JAR)');
}

if (existsSync(COBBLEMON)) {
  ran++;
  console.log('Cobblemon jar: ' + COBBLEMON + ' (' + (statSync(COBBLEMON).size / (1024 * 1024)).toFixed(1) + ' MB)');
  const { r, ms, mb } = await convert(COBBLEMON);
  console.log('  converted in ' + (ms / 1000).toFixed(1) + ' s, ' + mb.toFixed(1) + ' MB jar');
  ok('Cobblemon: big jar is accepted (139 MB)', r.ok === true);
  ok('Cobblemon: blocks convert (391)', r.report.blocks.length === 391);
  ok('Cobblemon: items convert (801)', r.report.items.length === 801);
  ok('Cobblemon: it ships no recipes or loot to convert', r.report.recipes.length === 0 && r.report.loot.length === 0);
  ok('Cobblemon: the 143 unsupported entries are kept (models with no PNG)', r.report.unsupported.length === 143
    && r.report.unsupported.filter((u) => u.type === 'model').length >= 130);
  ok('Cobblemon: every class file is counted (5,970)', r.report.counts.java === 5970);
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
