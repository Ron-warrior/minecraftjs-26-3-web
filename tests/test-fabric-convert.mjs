// Fabric converter checks: fabric.mod.json parsing, blocks, items, recipes,
// loot, tag/unsupported reporting, mixins, Sodium/Iris detection, shader pack
// mapping, an empty jar, a real mod jar and determinism. Plain Node.
import { existsSync, readFileSync } from 'node:fs';
import { convertJar, readFabricMod, detectSpecial, shaderPackReport, packZip, SODIUM_PROFILE, applySodiumProfile, buildManifest, forgeMarkOf } from '../app/js/modules/fabric.js';
import { registerSmelting, modSmeltingFor, clearModState } from '../app/js/modules/mod-api.js';
import { unzip, zipStored } from '../app/js/modules/zip.js';
import { validateApiManifest } from '../app/js/modules/mod-api.js';
import { buildFixtureJar, fixtureFiles } from '../tools/make-fabric-fixture.mjs';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const has = (s, part) => String(s).includes(part);
const jarOf = (files) => zipStored(files);
const enc = new TextEncoder();
const jsonOf = (obj) => JSON.stringify(obj);

const fixture = buildFixtureJar();

// ---- 1. fabric.mod.json ----------------------------------------------------
const base = fixtureFiles();
const parsed = readFabricMod(base);
ok('fabric.mod.json: id is read', parsed.mod && parsed.mod.id === 'fixture-mod');
ok('fabric.mod.json: name is read', parsed.mod.name === 'Fixture Mod');
ok('fabric.mod.json: version is read', parsed.mod.version === '1.2.3');
ok('fabric.mod.json: environment is read', parsed.mod.environment === '*');
ok('fabric.mod.json: depends are read', Object.keys(parsed.mod.depends).includes('minecraft'));
ok('fabric.mod.json: mixins are read', parsed.mod.mixins.includes('fixturemod.mixins.json'));

const missing = new Map([['assets/x/lang/en_us.json', '{}']]);
ok('missing fabric.mod.json is an error', readFabricMod(missing).error.includes('no fabric.mod.json'));

const badJson = new Map([['fabric.mod.json', '{ nope']]);
ok('broken fabric.mod.json is an error', readFabricMod(badJson).error.includes('not valid JSON'));

const badVersion = new Map([['fabric.mod.json', jsonOf({ id: 'x', name: 'X', version: { a: 1 } })]]);
ok('a non-string version is an error', readFabricMod(badVersion).error.includes('no usable version'));

const badId = new Map([['fabric.mod.json', jsonOf({ id: 'Bad Id!', name: 'X', version: '1' })]]);
ok('a bad id is an error', readFabricMod(badId).error.includes('no usable id'));

// ---- 2. the fixture jar ----------------------------------------------------
const r = await convertJar(fixture);
ok('fixture converts', r.ok === true && r.kind === 'fabric');
ok('fixture summary counts the content', r.summary === '1 block, 1 item, 3 recipes, 1 smelting recipe, 1 drop');

// block
ok('block comes from the blockstate', r.report.blocks.length === 1 && r.report.blocks[0].name === 'ruby_block');
ok('block texture is the jar PNG', r.report.blocks[0].texture === 'assets/fixturemod/textures/block/ruby_block.png');
ok('block name comes from the lang file', r.report.blocks[0].displayName === 'Ruby Block');
ok('block texture bytes are a PNG', r.report.blocks[0].textureBytes[0] === 0x89 && r.report.blocks[0].textureBytes[1] === 0x50);

// item
ok('item comes from the item model', r.report.items.length === 1 && r.report.items[0].name === 'ruby');
ok('item name comes from the lang file', r.report.items[0].displayName === 'Ruby');
ok('item texture is the jar PNG', r.report.items[0].texture === 'assets/fixturemod/textures/item/ruby.png');

// recipes
const shaped = r.report.recipes.find((x) => x.path.endsWith('ruby_block.json'));
ok('shaped recipe is converted', !!shaped && shaped.shape.length === 3 && shaped.shape[0] === 'RRR');
ok('shaped recipe result is the converted block', shaped && shaped.result.expr === 'b_ruby_block.id');
const shapeless = r.report.recipes.find((x) => x.path.endsWith('ruby_from_block.json'));
ok('shapeless recipe is converted', !!shapeless && shapeless.ingredients.length === 1);
ok('shapeless result count is kept', shapeless && shapeless.result.count === 9);

// tags
const tagged = r.report.recipes.find((u) => u.path.endsWith('ruby_with_logs.json'));
ok('a tag ingredient becomes a tag recipe', !!tagged && tagged.keys.S.tag === 'minecraft:logs');
ok('the tag expands to the game\'s own log ids', tagged && tagged.keys.S.ids.includes(17) && tagged.keys.S.ids.includes(162));
ok('a tag recipe is not reported as unsupported', !r.report.unsupported.some((u) => u.path.endsWith('ruby_with_logs.json')));
const smelting = r.report.smelting.find((s) => s.path.endsWith('ruby_smelting.json'));
ok('a smelting recipe goes to the furnace list', !!smelting);
ok('smelting input is the converted item', smelting && smelting.input.expr === 'i_ruby.id');
ok('smelting result and count are kept', smelting && smelting.result.expr === 'i_ruby.id' && smelting.result.count === 1);
ok('smelting cook time comes from the jar', smelting && smelting.cookTime === 140);
ok('smelting is not also reported as unsupported', !r.report.unsupported.some((u) => u.path.endsWith('ruby_smelting.json')));
const mixin = r.report.unsupported.find((u) => u.path === 'fixturemod.mixins.json');
ok('mixin config is reported with its path', !!mixin && has(mixin.reason, 'mixin'));
const entry = r.report.unsupported.find((u) => u.path === 'example.fixture.FixtureMod');
ok('entrypoint class is reported', !!entry && has(entry.reason, 'entrypoint'));

// loot
ok('loot table becomes a drop', r.report.loot.length === 1 && r.report.loot[0].drop.name === 'fixturemod:ruby_block');
ok('the drop is tied to its block', r.report.loot[0].blockKey === 'fixturemod:ruby_block');

// ignored
ok('compiled classes are reported', r.report.ignored.some((g) => g.reason === 'compiled Java code' && g.count === 2));
ok('tags and advancements are reported', r.report.ignored.some((g) => has(g.reason, 'data pack content')));
const named = new Set([...r.report.unsupported.map((u) => u.path), ...r.report.ignored.flatMap((g) => g.path.split(/, /).map((s) => s.replace(/ \(\+\d+ more\)$/, '')))]);
ok('a mixin file is named exactly once in the report', r.report.unsupported.filter((u) => u.path === 'fixturemod.mixins.json').length === 1
  && !r.report.ignored.some((g) => g.path.split(', ').includes('fixturemod.mixins.json')));
ok('report names at least one ignored file', named.size > 0);

// ---- 3. the generated pack ------------------------------------------------
ok('source registers the block', has(r.source, 'api.registerBlock({'));
ok('source registers the item', has(r.source, 'api.registerItem({'));
ok('source registers all three recipes', (r.source.match(/api\.registerRecipe\(/g) || []).length === 3);
ok('source emits the tag ingredient with its ids', has(r.source, "{ tag: \"minecraft:logs\", ids: [17, 162] }"));
ok('source registers the smelting recipe', has(r.source, 'api.registerSmelting({ input: { id: i_ruby.id }, result: { id: i_ruby.id, count: 1 }, cookTime: 140 })'));
ok('source registers the drop', has(r.source, 'api.registerLoot({ block: b_ruby_block.id'));
ok('source carries the texture as a PNG data URL', has(r.source, "texture: 'data:image/png;base64,iVBOR"));
ok('manifest id is the mod id', r.manifest.id === 'fixture-mod');
ok('manifest carries name and version', r.manifest.name === 'Fixture Mod' && r.manifest.version === '1.2.3');
let manifestOk = false;
try { const m = validateApiManifest(r.manifest, { installed: [] }); manifestOk = m.apiVersion === 1 && m.permissions.includes('content'); } catch { manifestOk = false; }
ok('manifest is API v1 and validates', manifestOk);
ok('manifest asks for content', r.manifest.permissions.includes('content'));

// export
const zip = packZip(r);
const out = await unzip(zip);
ok('export zip has the pack file', out.has('fixture-mod.js'));
ok('export zip has the report', out.has('report.txt'));
const reportText = new TextDecoder().decode(out.get('report.txt'));
ok('export report names the tag recipe', has(reportText, 'ruby_with_logs.json'));
ok('export report names the mixin', has(reportText, 'fixturemod.mixins.json'));
ok('export report lists the drop', has(reportText, 'ruby_block x1'));
ok('export report lists the smelting recipe', has(reportText, 'Smelting (1):') && has(reportText, '140 ticks'));
ok('export pack file starts with the module line', new TextDecoder().decode(out.get('fixture-mod.js')).startsWith('//mcjs-module {'));

// ---- 3b. the API smelting list -------------------------------------------
clearModState();
registerSmelting({ id: 'furnacetest', permissions: ['content'] }, { input: { id: 15 }, result: { id: 265, count: 1 }, cookTime: 120 });
ok('API: a smelting recipe is stored', modSmeltingFor({ id: 15, damage: 0 }) !== null);
ok('API: the cook time is stored', modSmeltingFor({ id: 15, damage: 0 }).cookTime === 120);
ok('API: another input has no recipe', modSmeltingFor({ id: 16, damage: 0 }) === null);
clearModState();

// ---- 4. determinism -------------------------------------------------------
const r2 = await convertJar(fixture);
ok('two runs give the same source', r.source === r2.source);
ok('two runs give the same export zip', packZip(r).length === packZip(r2).length && Buffer.compare(Buffer.from(packZip(r)), Buffer.from(packZip(r2))) === 0);

// ---- 5. Sodium and Iris ---------------------------------------------------
const sodium = new Map([
  ['fabric.mod.json', jsonOf({ id: 'sodium', name: 'Sodium', version: '0.5.8', environment: 'client', entrypoints: { client: ['net.caffeinemc.mods.sodium.SodiumClientMod'] }, mixins: ['sodium-common.mixins.json'] })],
  ['sodium-common.mixins.json', '{}'],
  ['net/caffeinemc/mods/sodium/SodiumClientMod.class', new Uint8Array([1])],
  ['assets/sodium/shaders/blocks/block_layer_opaque.fsh', 'void main() {}'],
]);
ok('Sodium is detected by mod id', detectSpecial({ id: 'sodium', name: 'Sodium' }, sodium).sodium === true);
const s = await convertJar(jarOf(sodium));
ok('a Sodium jar has no block, item or recipe to convert', s.report.blocks.length + s.report.items.length + s.report.recipes.length === 0);
ok('the Sodium report says what Sodium is', s.report.notes.some((n) => has(n, 'replaces the chunk renderer')));
ok('the Sodium report names the renderer profile', s.report.notes.some((n) => has(n, 'renderer profile')));
ok('the Sodium report lists its Java classes', s.report.ignored.some((g) => g.reason === 'compiled Java code' && g.count >= 1));
ok('no Sodium file is silently dropped', s.report.unsupported.some((u) => u.path === 'sodium-common.mixins.json'));

ok('the Sodium profile changes real settings', (() => {
  const settings = { renderDistance: 32, mipmapLevels: 0, fancyGraphics: true, smoothLighting: 1, clouds: 1, entityShadows: true, particles: 2, chatOpacity: 0.9 };
  const applied = applySodiumProfile(settings);
  return applied.renderDistance === SODIUM_PROFILE.settings.renderDistance && settings.renderDistance === SODIUM_PROFILE.settings.renderDistance && settings.chatOpacity === 0.9;
})());
ok('the profile only lists real settings', Object.keys(SODIUM_PROFILE.settings).every((k) => ['renderDistance', 'mipmapLevels', 'fancyGraphics', 'smoothLighting', 'clouds', 'entityShadows', 'particles'].includes(k)));

const iris = new Map([
  ['fabric.mod.json', jsonOf({ id: 'iris', name: 'Iris', version: '1.7.0', environment: 'client', mixins: ['mixins.iris.json'] })],
  ['mixins.iris.json', '{}'],
  ['net/irisshaders/iris/Iris.class', new Uint8Array([1])],
]);
ok('Iris is detected by mod id', detectSpecial({ id: 'iris', name: 'Iris' }, iris).iris === true);
const i = await convertJar(jarOf(iris));
ok('the Iris report says what Iris is', i.report.notes.some((n) => has(n, 'GLSL shader packs')));
ok('the Iris report points at the shader pipeline', i.report.notes.some((n) => has(n, 'shader pack zip')));

// ---- 6. shader pack mapping ----------------------------------------------
const pack = new Map([
  ['shaders/shaders.properties', 'profile=HIGH\n'],
  ['shaders/final.fsh', 'void main() {}'],
  ['shaders/composite1.fsh', 'void main() {}'],
  ['shaders/gbuffers_terrain.fsh', 'void main() {}'],
  ['shaders/shadow.fsh', 'void main() {}'],
  ['shaders/lib/common.glsl', '// lib'],
  ['shaders/lang/en_us.lang', 'profile.HIGH=High'],
]);
const sp = shaderPackReport(pack);
ok('shader pack finds the final pass', sp.programs.final === 1);
ok('shader pack counts composite and geometry', sp.programs.composite === 1 && sp.programs.geometry === 1);
ok('shader pack reports the shadow pass as ignored', sp.ignored.some((x) => has(x.reason, 'shadow map')));
ok('shader pack reports geometry programs as ignored', sp.ignored.some((x) => has(x.reason, 'geometry programs')));
const spZip = await convertJar(jarOf(pack));
ok('a shader pack zip converts as a shader pack', spZip.kind === 'shader' && spZip.ok === true);
const noFinal = shaderPackReport(new Map([['shaders/composite1.fsh', 'x']]));
ok('a pack without final.fsh cannot run and says so', noFinal.programs.final === 0 && noFinal.ignored.some((x) => has(x.reason, 'no final pass')));
ok('a plain shader pack is not called a Forge jar', spZip.forge === false);

// ---- 6b. a Forge jar that carries shaders ---------------------------------
const forgeJar = new Map([
  ['META-INF/mods.toml', 'modLoader="javafml"'],
  ['META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\nFMLModType: MOD\n'],
  ['com/simibubi/create/Create.class', new Uint8Array([1])],
  ['shaders/shaders.properties', 'profile=HIGH\n'],
  ['shaders/final.fsh', 'void main() {}'],
  ['shaders/composite1.fsh', 'void main() {}'],
]);
const fj = await convertJar(forgeJar);
ok('a Forge jar with shaders is recognised as Forge', fj.kind === 'shader' && fj.forge === true);
ok('the Forge jar keeps the shader import working', fj.ok === true && fj.shader.programs.final === 1);
ok('the Forge jar says it is not a Fabric mod', fj.report[0] === 'This is a Forge jar, not a Fabric mod. Only its shaders were imported.');
ok('the Forge jar still lists its programs', fj.report.some((l) => has(l, 'Programs: final 1')));
const mfOnly = await convertJar(new Map([
  ['META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\nFMLModType: MOD\n'],
  ['shaders/final.fsh', 'void main() {}'],
]));
ok('an FML manifest alone marks the jar as Forge', mfOnly.forge === true && mfOnly.report[0] === 'This is a Forge jar, not a Fabric mod. Only its shaders were imported.');
ok('forgeMarkOf names the marker it found', forgeMarkOf(['META-INF/mods.toml']) === 'META-INF/mods.toml' && forgeMarkOf(['mcmod.info']) === 'mcmod.info');

// ---- 7. an empty jar ------------------------------------------------------
let emptyError = '';
try {
  const e = await convertJar(new Uint8Array(0));
  emptyError = (e.report && e.report.error) || '';
} catch (err) { emptyError = err.message; }
ok('an empty jar fails with a message', !!emptyError);

// ---- 8. a real mod jar, when it is here ----------------------------------
const realJar = 'out/jars/hammers.jar';
if (existsSync(realJar)) {
  const real = await convertJar(new Uint8Array(readFileSync(realJar)));
  ok('real jar: items convert', real.report.items.length === 19);
  ok('real jar: shapeless/shaped/tag recipes convert', real.report.recipes.length === 23);
  ok('real jar: item names come from its lang file', real.report.items.some((x) => x.name === 'wooden_hammer' && x.displayName === 'Wooden Hammer'));
  ok('real jar: the tag recipes now convert', real.report.recipes.some((x) => JSON.stringify(x).includes('"tag"')));
  ok('real jar: smithing recipes are converted or named', real.report.recipes.some((r) => /smithing/.test(r.type))
    || real.report.unsupported.some((u) => /smithing/.test(String(u.type))));
  ok('real jar: its mixin is reported', real.report.unsupported.some((u) => u.path === 'fabrichammers.mixins.json'));
} else {
  console.log('skip real jar checks (out/jars/hammers.jar is not here)');
}

const realSodium = 'out/jars/sodium.jar';
if (existsSync(realSodium)) {
  const real = await convertJar(new Uint8Array(readFileSync(realSodium)));
  ok('real Sodium jar is detected', real.special.sodium === true && real.report.jar.id === 'sodium');
  ok('real Sodium jar is fully accounted for', real.report.ignored.reduce((n, g) => n + g.count, 0) + real.report.unsupported.length >= 700);
}

const realIris = 'out/jars/iris.jar';
if (existsSync(realIris)) {
  const real = await convertJar(new Uint8Array(readFileSync(realIris)));
  ok('real Iris jar is detected', real.special.iris === true && real.report.jar.id === 'iris');
}

const realPack = 'out/jars/complementary.zip';
if (existsSync(realPack)) {
  const files = await unzip(new Uint8Array(readFileSync(realPack)));
  const real = shaderPackReport(files);
  ok('real shader pack maps its post chain', real.programs.final > 0 && real.programs.composite > 10);
  ok('real shader pack lists what it ignores', real.ignored.length >= 2);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
