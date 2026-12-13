// Mod Generator checks: the vocabulary, every template, empty and unknown
// descriptions, the manifest and the pack bytes. Plain Node, no browser.
import {
  generateMod, parseDescription, parseClause, packBytes, buildManifest,
  COLOURS, VANILLA, resolveItem, colourOf, kindOf, blockPixels, gemPixels,
  pixelsToPng, toBase64, displayNameFor,
} from '../app/js/modules/generator.js';
import { validateApiManifest } from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const throws = (name, fn, re) => {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  ok(name, !!err && (!re || re.test(err.message)));
};

const gen = (t, o) => generateMod(t, o);
const has = (s, part) => String(s).includes(part);

// ---- 1. vocabulary ---------------------------------------------------------
ok('purple is a colour', !!COLOURS.purple && COLOURS.purple.length === 3);
ok('"purple" resolves through colourOf', (colourOf('a PURPLE block') || {}).name === 'purple');
ok('apple is a known item', VANILLA.apple === 260);
ok('gold ingot resolves with a space', (resolveItem('a gold ingot') || {}).id === 266);
ok('gold_ingot resolves with an underscore', (resolveItem('gold_ingot') || {}).id === 266);
ok('"apples" resolves to apple', (resolveItem('apples') || {}).id === 260);
ok('an unknown item resolves to null', resolveItem('unobtainium') === null);
ok('block is a block word', kindOf('a block') === 'block');
ok('gem is an item word', kindOf('a gem') === 'item');

// ---- 2. the block template ------------------------------------------------
const block = gen('a glowing purple block that drops apples');
ok('block description generates', block.ok === true);
ok('block name carries the colour', block.manifest.name === 'Purple Glow Block');
ok('block id is a slug', block.manifest.id === 'purple-glow-block');
ok('glowing sets light', has(block.source, 'light: 12'));
ok('block registers a block', has(block.source, 'api.registerBlock({'));
ok('the drop is an apple (id 260)', has(block.source, "id: 260"));
ok('a block mod asks for the content permission', block.manifest.permissions.includes('content'));
ok('no part of this description is unsupported', block.unsupported.length === 0);

const drop3 = gen('a purple block that drops 3 apples when broken');
ok('a counted drop is kept', has(drop3.source, 'count: 3') && has(drop3.source, 'id: 260'));
ok('"when broken" adds the break event', has(drop3.source, "api.on('block:break'"));

const hard = gen('a hard red block');
ok('"hard" raises hardness', has(hard.source, 'hardness: 5'));
const soft = gen('a soft blue block');
ok('"soft" lowers hardness', has(soft.source, 'hardness: 0.4'));

// ---- 3. the item template -------------------------------------------------
const item = gen('a gem that makes you jump higher when held');
ok('item description generates an item', has(item.source, 'api.registerItem({'));
ok('the jump effect is in the source', has(item.source, "p.effect('jump_boost'"));
ok('the effect is a real vanilla effect, not a raw field', !has(item.source, 'jumpBoost'));
ok('the effect runs on the server tick', has(item.source, "api.on('server:tick'"));
ok('the item name is a gem', item.manifest.name === 'Jump Gem');
ok('an effect mod asks for the player permission', item.manifest.permissions.includes('player'));
ok('an effect mod asks for the chat permission', item.manifest.permissions.includes('chat'));
const speed = gen('a gem that makes you faster when held');
ok('"faster" makes the speed effect', has(speed.source, "p.effect('speed'"));

// ---- 4. the recipe template -----------------------------------------------
const recipe = gen('a recipe that turns 4 stone into a gold ingot');
ok('recipe description generates', recipe.ok === true);
ok('the result is a gold ingot (266)', has(recipe.source, 'id: 266'));
ok('the ingredient is stone (1)', has(recipe.source, 'id: 1'));
ok('4 items make a 2x2 shaped recipe', has(recipe.source, "shape: ['XX', 'XX']"));
ok('a recipe mod adds no block or item', !has(recipe.source, 'api.registerBlock') && !has(recipe.source, 'api.registerItem'));
const recipe3 = gen('a recipe that turns 3 iron ingots into a diamond');
ok('3 ingredients make a shapeless recipe', has(recipe3.source, 'ingredients: ['));
const crafted = gen('a purple block crafted from 4 stone');
ok('"crafted from" makes the mod block the result', has(crafted.source, 'result: { id: block.id'));
ok('"crafted from" keeps the colour', crafted.manifest.name === 'Purple Block');

// ---- 5. events, commands, config ------------------------------------------
const placed = gen('a green block when placed');
ok('"when placed" adds the place event', has(placed.source, "api.on('block:place'"));
const cmd = gen('a blue block with command sparkle');
ok('a command is registered', has(cmd.source, "api.command('sparkle'"));
ok('a command mod asks for the commands permission', cmd.manifest.permissions.includes('commands'));
const conf = gen('a white block with config power = 3');
ok('a config value is generated', has(conf.source, 'CONFIG = { "power": 3 }'));
ok('a config mod asks for the storage permission', conf.manifest.permissions.includes('storage'));

// ---- 6. unsupported words -------------------------------------------------
const partial = gen('a purple block, and it should fly');
ok('the rest is still generated', partial.ok === true && partial.manifest.name === 'Purple Block');
ok('the unsupported part is named', partial.unsupported.length === 1 && /fly/.test(partial.unsupported[0]));
ok('the report says what it could not do', partial.notes.some((n) => /Could not do/.test(n) && /fly/.test(n)));
const clause = parseClause('it should fly');
ok('an unknown clause comes back as its own words', clause && clause.residue.join('|') === 'fly');
ok('an unknown clause has no features', clause && clause.features.length === 0);
const parsed = parseDescription('a purple block, and it should fly');
ok('parseDescription keeps the unknown part', parsed.unsupported[0] === 'fly');

// Every part must be reported verbatim, even when the rest of the clause is
// understood (this is the bug these checks exist for).
const onFire = gen('a purple block that sets you on fire');
ok('an unknown verb phrase is not dropped', onFire.unsupported.length === 1 && onFire.unsupported[0] === 'sets you on fire');
ok('the block around it is still built', onFire.manifest.name === 'Purple Block');
ok('the makes line carries the unsupported part', onFire.notes.some((n) => n.includes('sets you on fire')));
const diamonds = gen('a block that gives you 5 diamonds');
ok('an unknown give phrase is not dropped', diamonds.unsupported.length === 1 && diamonds.unsupported[0] === 'gives you 5 diamonds');
ok('that block is still built', diamonds.manifest.name === 'Block');
const flying = gen('a blue block that flies and shoots lasers');
ok('an unknown adjective is reported', flying.unsupported.includes('flies'));
ok('an unknown verb phrase in its own clause is reported', flying.unsupported.includes('shoots lasers'));
ok('the flying block is still built', flying.manifest.name === 'Blue Block');
ok('the reported parts keep their order', flying.unsupported.join('|') === 'flies|shoots lasers');
const shine = gen('a shiny purple block');
ok('a single unknown adjective is reported alone', shine.unsupported.join('|') === 'shiny');
const onlyUnknown = gen('make a rocket that flies to the moon');
ok('a fully unknown description does not throw', onlyUnknown.nothing === true && !onlyUnknown.manifest);
ok('a fully unknown description reports its words', onlyUnknown.unsupported.join('|') === 'rocket that flies to the moon');
const manyUnknown = gen('it should set you on fire and then explode');
ok('every unknown clause is listed', manyUnknown.nothing === true && manyUnknown.unsupported.join('|') === 'set you on fire|explode');
const mixedUnknown = parseDescription('a purple block that sets you on fire, a block that gives you 5 diamonds');
ok('two clauses each report their own part', mixedUnknown.unsupported.join('|') === 'sets you on fire|gives you 5 diamonds');

// ---- 7. empty and unknown descriptions ------------------------------------
throws('empty description throws', () => gen(''), /Nothing to generate/);
throws('a spaces-only description throws', () => gen('   '), /Nothing to generate/);
// A description with nothing this grammar can express returns a report, it
// does not throw: only empty text throws.
const unknown = gen('make a rocket that flies to the moon');
ok('an unknown description reports instead of throwing', unknown.ok === false && unknown.nothing === true);

// ---- 8. manifest and pack bytes ------------------------------------------
ok('the manifest validates with the API', (() => { try { validateApiManifest(block.manifest); return true; } catch { return false; } })());
throws('a bad id makes a bad manifest', () => gen('a purple block', { id: 'Bad Id' }), /Bad module manifest/);
const named = gen('a purple block', { name: 'My Purple Thing' });
ok('the name option renames the mod', named.manifest.name === 'My Purple Thing' && named.manifest.id === 'my-purple-thing');
const bytes = packBytes(block);
const text = new TextDecoder().decode(bytes);
const firstLine = text.split('\n')[0];
ok('the pack starts with the manifest line', firstLine.startsWith('//mcjs-module '));
ok('the manifest line is valid JSON', (() => { try { return !!JSON.parse(firstLine.slice('//mcjs-module '.length)).id; } catch { return false; } })());
ok('the bytes decode to the visible source', text.includes('export function activate(api)'));
const stripped = block.source.replace(/^export /gm, '');
ok('the generated source parses as JavaScript', (() => { try { new Function(stripped); return true; } catch { return false; } })());
ok('the manifest declares api version 1', block.manifest.apiVersion === 1 && block.manifest.core === 'core@1');

// ---- 9. textures and determinism -----------------------------------------
const png = pixelsToPng(blockPixels([138, 43, 226], 3));
ok('the texture is a real PNG', png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47);
ok('the inner PNG is a valid zlib stream', png[41] === 0x78 && png[42] === 0x01);
ok('the data URL carries base64 PNG', block.dataUrl.startsWith('data:image/png;base64,iVBOR'));
ok('the block icon has opaque pixels', (() => { let n = 0; for (const v of blockPixels([138, 43, 226], 3)) if ((v >>> 24) & 0xff) n++; return n === 256; })());
const gem = gemPixels([60, 200, 220], 2);
ok('the item icon is transparent at the corners', ((gem[0] >>> 24) & 0xff) === 0 && ((gem[255] >>> 24) & 0xff) === 0);
ok('base64 round trips a known string', toBase64(new TextEncoder().encode('abc')) === 'YWJj');
const a = gen('a purple block'), b = gen('a purple block');
ok('the same description gives the same source', a.source === b.source);
ok('different descriptions give different ids', gen('a red block').manifest.id !== gen('a green block').manifest.id);
ok('upper case is understood', gen('A PURPLE BLOCK').manifest.name === 'Purple Glow Block'.replace('Glow ', ''));
ok('displayNameFor falls back for a bare recipe', displayNameFor({ recipe: { result: { id: 266 } } }).startsWith('Recipe:'));
ok('a manifest can be built on its own', buildManifest({ kind: 'block', events: [] }, { name: 'Solo' }).id === 'solo');

console.log(fails ? `mod generator: ${fails} FAILED of ${checks}` : `mod generator: all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
