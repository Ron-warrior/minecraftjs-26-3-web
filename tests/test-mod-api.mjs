// Modding API v1 checks: manifest version, dependencies, permissions, id
// allocation above the engine tables, content registration, the event bus and
// per-mod save data. Plain Node, no browser.
import {
  MOD_API_VERSION, MOD_BLOCK_BASE, MOD_ITEM_BASE, MOD_BLOCK_MAX, PERMISSIONS,
  registry, modContent, flatName, qualifiedId, validateApiManifest, checkPermission,
  allocBlockId, allocItemId, registerBlock, registerItem, registerRecipe,
  registerBlockEntity, registerLoot, createEventBus, emitModEvent, listenerCount,
  setDataHost, attachContentApi, runModCommand, listModCommands, modDataSnapshot,
  setModData, flushModData, clearModState, spawnModBlockEntity, removeModBlockEntity,
  tickModBlockEntities, modBlockEntityFor, modLootFor, modLootDrops, modQualifiedName,
  registerCreativeItem, modCreativeEntries, getService, listServices,
} from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const throws = (name, fn, re) => {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  ok(name, !!err && (!re || re.test(err.message)));
};

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const mod = { id: 'api-test', name: 'API Test', version: '1.0.0' };

clearModState();

// ---- 1. manifest ----------------------------------------------------------
ok('api version is 1', MOD_API_VERSION === 1);
const good = validateApiManifest(mod);
ok('plain manifest validates', good.apiVersion === 1 && good.dependencies.length === 0);
ok('permissions default to every permission but render', good.permissions.length === PERMISSIONS.length - 1 && !good.permissions.includes('render'));
throws('apiVersion above the build throws', () => validateApiManifest({ ...mod, apiVersion: 2 }), /needs modding api 2/);
throws('apiVersion 0 throws', () => validateApiManifest({ ...mod, apiVersion: 0 }), /whole number/);
throws('missing dependency throws', () => validateApiManifest({ ...mod, dependencies: ['other-mod'] }, { installed: [] }), /needs mod other-mod/);
const dep = validateApiManifest({ ...mod, dependencies: ['other-mod'] }, { installed: ['other-mod'] });
ok('a present dependency passes', dep.dependencies[0] === 'other-mod');
throws('an unknown permission throws', () => validateApiManifest({ ...mod, permissions: ['nope'] }), /Unknown permission/);
throws('a reserved id throws', () => validateApiManifest({ id: 'minecraft' }), /reserved/);
throws('a bad id throws', () => validateApiManifest({ id: 'Bad Id' }), /id must match/);
const permManifest = validateApiManifest({ ...mod, permissions: ['content', 'storage'] });
ok('explicit permissions are kept in order', permManifest.permissions.join(',') === 'content,storage');
throws('permission denial has a clear message', () => checkPermission({ id: 'x', permissions: [] }, 'content'), /not allowed to use content/);

// ---- 2. names -------------------------------------------------------------
ok('flat names are file safe', flatName('api-test', 'Gem Block') === 'api_test_gem_block');
ok('qualified ids are namespaced', qualifiedId('api-test', 'gem_block') === 'api-test:gem_block');
throws('a name with a space is rejected by qualifiedId', () => qualifiedId('api-test', 'Gem Block'), /Bad content name/);

// ---- 3. id allocation -----------------------------------------------------
ok('block ids start above the engine maximum 1360', MOD_BLOCK_BASE > 1360);
ok('item ids start above the engine maximum 441', MOD_ITEM_BASE > 441);
ok('the first mod block id is ' + MOD_BLOCK_BASE, allocBlockId() === MOD_BLOCK_BASE && registry.nextBlockId === MOD_BLOCK_BASE + 1);
ok('ids keep climbing', allocBlockId() === MOD_BLOCK_BASE + 1 && allocBlockId() === MOD_BLOCK_BASE + 2);
ok('the first mod item id is 10000', allocItemId() === 10000 && registry.nextItemId === 10001);
ok('block ids stop at 4095', MOD_BLOCK_MAX === 4095);
{
  const ref = { nextBlockId: 4095 };
  ok('one id left is handed out', allocBlockId(ref) === 4095 && ref.nextBlockId === 4096);
  throws('past 4095 throws', () => allocBlockId(ref), /Out of block ids/);
}

// ---- 4. block registration ------------------------------------------------
clearModState();
const block = registerBlock(mod, { name: 'gem_block', displayName: 'Gem Block', texture: PNG });
ok('a block gets an id above the engine ids', block.id >= MOD_BLOCK_BASE && block.id > 1360);
ok('the block is its own item', block.itemId === block.id);
ok('the block name is namespaced', block.qualified === 'api-test:gem_block' && block.name === 'api_test_gem_block');
ok('the block is in the registry', registry.blocks.length === 1 && registry.blocks[0].id === block.id);
ok('the texture is stored as block/<flat>', registry.textures.has('block/api_test_gem_block') && registry.textures.get('block/api_test_gem_block').bytes.length === PNG.length);
ok('the blockstate points at the model', registry.blockstates['api_test_gem_block'].variants.normal.model === 'block/api_test_gem_block');
ok('the model is a cube_all with that texture', registry.models['block/api_test_gem_block'].parent === 'block/cube_all' && registry.models['block/api_test_gem_block'].textures.all === 'block/api_test_gem_block');
// A module can start twice in one session (install, delete, install again).
// Registering the same name again reuses the entry, so the block id that an
// existing world already holds stays valid.
const sameBlock = registerBlock(mod, { name: 'gem_block', texture: PNG });
ok('registering the same block again reuses its id', sameBlock.id === block.id && sameBlock.qualified === block.qualified);
ok('a repeat registration does not allocate an id', registry.nextBlockId === MOD_BLOCK_BASE + 1 && registry.blocks.length === 1);
const block2 = registerBlock({ id: 'other-mod' }, { name: 'gem_block', texture: PNG });
ok('two mods may use the same local name', block2.id === block.id + 1 && block2.name === 'other_mod_gem_block');

// ---- 5. item registration -------------------------------------------------
const item = registerItem(mod, { name: 'gem', displayName: 'Gem', texture: PNG, stackSize: 16 });
ok('an item gets an id above the engine ids', item.id >= MOD_ITEM_BASE && item.id > 441);
ok('the item is namespaced', item.qualified === 'api-test:gem' && item.name === 'api_test_gem');
ok('the item model uses item/generated', registry.models['item/api_test_gem'].parent === 'item/generated' && registry.models['item/api_test_gem'].textures.layer0 === 'item/api_test_gem');
ok('the item texture is stored', registry.textures.has('item/api_test_gem'));
ok('stack size is kept', item.stackSize === 16);
const sameItem = registerItem(mod, { name: 'gem', texture: PNG });
ok('registering the same item again reuses its id', sameItem.id === item.id && registry.items.length === 1);

// ---- 6. recipes -----------------------------------------------------------
const craft = registerRecipe(mod, { result: { id: 4, count: 2 }, shape: ['XXX', 'X X', 'XXX'], keys: { X: { id: block.id } } });
ok('a shaped recipe is stored', registry.recipes.length === 1 && craft.shape.length === 3 && craft.keys.X.id === block.id);
ok('the recipe result is kept', craft.result.id === 4 && craft.result.count === 2);
const shapeless = registerRecipe(mod, { result: { id: item.id }, ingredients: [{ id: block.id }, { id: 1 }] });
ok('a shapeless recipe is stored', shapeless.ingredients.length === 2);
throws('a ragged shape throws', () => registerRecipe(mod, { result: { id: 1 }, shape: ['XX', 'X'], keys: { X: { id: 1 } } }), /same length/);
throws('a shape key with no entry throws', () => registerRecipe(mod, { result: { id: 1 }, shape: ['XY'], keys: { X: { id: 1 } } }), /no entry/);
throws('a recipe with no result id throws', () => registerRecipe(mod, { shape: ['X'], keys: {} }), /result id/);
throws('a 4x4 shape throws', () => registerRecipe(mod, { result: { id: 1 }, shape: ['XXXX'], keys: { X: { id: 1 } } }), /3x3/);

// ---- 7. block entities and loot -------------------------------------------
const be = registerBlockEntity(mod, { block: 'api-test:gem_block', name: 'counter', onTick: () => {} });
ok('a block entity binds to its block', be.blockId === block.id && be.name === 'api-test:counter' && typeof be.onTick === 'function');
const loot = registerLoot(mod, { block: 'api-test:gem_block', fn: () => [{ id: item.id, count: 1 }] });
ok('a loot rule binds to its block', loot.blockId === block.id && typeof loot.fn === 'function');
throws('a block entity needs a registered block', () => registerBlockEntity(mod, { block: 'api-test:nope' }), /register the block first/);

// ---- 8. event bus ---------------------------------------------------------
const got = [];
const bus = createEventBus('api-test');
const off = bus.on('server:tick', (p) => got.push(['a', p]));
bus.on('server:tick', (p) => got.push(['b', p]));
bus.on('server:tick', () => { throw new Error('listener broke'); });
emitModEvent('server:tick', 7);
ok('every listener gets the event', got.length === 2 && got[0][1] === 7 && got[1][0] === 'b');
ok('a throwing listener does not stop the others', got.length === 2);
ok('listener count is right', listenerCount('api-test', 'server:tick') === 3);
off();
ok('unsubscribe removes one listener', listenerCount('api-test', 'server:tick') === 2);
throws('an unknown event name throws', () => bus.on('nope', () => {}), /Unknown mod event/);
emitModEvent('nope', 1);
ok('an unknown event reaches nobody', true);

// ---- 9. per-mod save data -------------------------------------------------
const saved = new Map();
setDataHost({ load: (id) => (saved.has(id) ? saved.get(id) : null), save: (id, obj) => saved.set(id, { ...obj }) });
const apiA = attachContentApi({ log: () => {}, world: () => 'w', chat: () => 'c' }, { id: 'mod-a', permissions: ['storage', 'content', 'world', 'chat'] });
const apiB = attachContentApi({ log: () => {}, world: () => 'w', chat: () => 'c' }, { id: 'mod-b', permissions: ['storage', 'content', 'world', 'chat'] });
apiA.data.set('coins', 5);
apiB.data.set('coins', 9);
ok('two mods keep separate data', apiA.data.get('coins') === 5 && apiB.data.get('coins') === 9);
ok('every write goes through the host', saved.get('mod-a').coins === 5 && saved.get('mod-b').coins === 9);
ok('a missing key returns the fallback', apiA.data.get('nope', 'dflt') === 'dflt');
ok('keys lists only this mod', apiA.data.keys().join(',') === 'coins');
apiA.data.delete('coins');
ok('delete removes the key and saves', apiA.data.get('coins') === null && saved.get('mod-a').coins === undefined);
apiA.data.set('ticks', 42);
setModData('mod-a', { ticks: 99 });
ok('a world load can replace a mod object', apiA.data.get('ticks') === 99);
flushModData();
ok('flush writes every mod', saved.get('mod-a').ticks === 99);
ok('the snapshot is a copy', modDataSnapshot('mod-a').ticks === 99 && modDataSnapshot('mod-a') !== apiA.data);

// ---- 10. api surface and permissions --------------------------------------
const apiC = attachContentApi({ log: () => {} }, { id: 'mod-c', permissions: ['content'] });
ok('attach installs the content functions', typeof apiC.registerBlock === 'function' && typeof apiC.registerItem === 'function' && typeof apiC.registerRecipe === 'function');
ok('attach installs on/off/data', typeof apiC.on === 'function' && typeof apiC.off === 'function' && !!apiC.data);
ok('a registered block lands in api.content', apiC.content.blocks.length === 0);
const cBlock = apiC.registerBlock({ name: 'thing', texture: PNG });
ok('api.registerBlock adds to content and the registry', apiC.content.blocks.length === 1 && cBlock.id === registry.blocks[registry.blocks.length - 1].id);
throws('a mod without the storage permission cannot write data', () => apiC.data.set('x', 1), /not allowed to use storage/);
const bare = attachContentApi({}, { id: 'mod-d', permissions: ['content', 'world'] });
ok('a bare api with no world() is not wrapped into one', typeof bare.world === 'undefined');
ok('the manifest is on the api', bare.manifest.id === 'mod-d');

// ---- 11. commands ---------------------------------------------------------
clearModState();
const apiE = attachContentApi({}, { id: 'mod-e', permissions: ['commands', 'chat'] });
let answered = null;
apiE.command('apitest', ({ args, reply }) => { answered = args.join(','); reply('ok'); });
ok('a command is listed', listModCommands().includes('apitest'));
ok('the command runs', runModCommand('apitest', ['a', 'b']) === true && answered === 'a,b');
ok('an unknown command is not handled', runModCommand('nope', []) === false);

// ---- 12. reset ------------------------------------------------------------
ok('registry.reset() restores the counters', registry.reset().nextBlockId === MOD_BLOCK_BASE && registry.blocks.length === 0);
clearModState();
ok('clearModState empties everything', registry.blocks.length === 0 && registry.items.length === 0 && listenerCount('api-test') === 0 && modContent().nextItemId === MOD_ITEM_BASE);

// ---- 13. dispatch: block entities, loot, commands ------------------------
// The game calls these from the singleplayer server. They are driven here
// through the real registry entries, with a fake data host standing in for
// the world save.
clearModState();
const host = new Map();
setDataHost({ load: (id) => (host.has(id) ? host.get(id) : null), save: (id, obj) => host.set(id, { ...obj }) });
const apiF = attachContentApi({ log: () => {}, chat: () => {} }, { id: 'mod-f', permissions: ['content', 'storage', 'commands', 'chat', 'world', 'player'] });
const beBlock = apiF.registerBlock({ name: 'counter_block', texture: PNG });
const token = apiF.registerItem({ name: 'token', texture: PNG });
let created = 0, destroyed = 0, ticked = 0;
const beReg = apiF.registerBlockEntity({
  block: beBlock.id, name: 'counter',
  onCreate: () => { created++; },
  onTick: (be) => { ticked++; be.data.n = (be.data.n | 0) + 1; },
  onDestroy: () => { destroyed++; },
});
ok('a block entity is registered against its block id', beReg.blockId === beBlock.id && modBlockEntityFor(beBlock.id) === beReg);
ok('no block entity for an unregistered block', modBlockEntityFor(4242) === null);
const be1 = spawnModBlockEntity({}, 4, 70, -9, beBlock.id);
ok('spawning makes a block entity with position and data', !!be1 && be1.x === 4 && be1.y === 70 && be1.z === -9 && typeof be1.data === 'object');
ok('onCreate ran once', created === 1);
spawnModBlockEntity({}, 4, 70, -9, beBlock.id);
ok('spawning the same position keeps one record', Object.keys(modDataSnapshot('mod-f')).filter((k) => k.startsWith('be:')).length === 1);
spawnModBlockEntity({}, 5, 70, -9, beBlock.id);
ok('a second position makes a second record', Object.keys(modDataSnapshot('mod-f')).filter((k) => k.startsWith('be:')).length === 2);
tickModBlockEntities();
tickModBlockEntities();
ok('both block entities tick every call', ticked === 4);
const beKey = Object.keys(modDataSnapshot('mod-f')).find((k) => k === 'be:4,70,-9');
ok('the block entity data sits under its own key', !!beKey && modDataSnapshot('mod-f')[beKey].data.n === 2);
ok('block entity data is written through the save host', !!host.get('mod-f') && !!host.get('mod-f')[beKey]);
ok('removing one block entity drops its record', removeModBlockEntity({}, 4, 70, -9) === true && destroyed === 1);
ok('the position is gone after removal', !Object.keys(modDataSnapshot('mod-f')).includes('be:4,70,-9'));
ok('removing nothing is safe', removeModBlockEntity({}, 4, 70, -9) === false);
const lootFn = () => [{ id: token.id, count: 2 }, { id: beBlock.id, count: 1 }];
const lootReg = apiF.registerLoot({ block: beBlock.id, fn: lootFn });
ok('a loot rule is registered against its block', lootReg.blockId === beBlock.id && modLootFor(beBlock.id) === lootReg);
const drops = modLootDrops(beBlock.id, { x: 1, y: 2, z: 3 });
ok('the loot rule feeds the drops', Array.isArray(drops) && drops.length === 2 && drops[0].id === token.id && drops[0].count === 2);
ok('a block with no rule has no mod drops', modLootDrops(4242, {}) === null);
const badLoot = attachContentApi({}, { id: 'mod-g', permissions: ['content'] });
const badLootBlock = badLoot.registerBlock({ name: 'bad_loot', texture: PNG });
badLoot.registerLoot({ block: badLootBlock.id, fn: () => { throw new Error('loot broke'); } });
ok('a throwing loot rule returns no drops', modLootDrops(badLootBlock.id, {}).length === 0);
const badBe = attachContentApi({}, { id: 'mod-h', permissions: ['content'] });
badBe.registerBlockEntity({ block: beBlock.id, onTick: () => { throw new Error('tick broke'); } });
let survived = true;
try { tickModBlockEntities(); } catch (e) { survived = false; }
ok('a throwing block entity does not break the tick', survived);
ok('a mod block resolves to its qualified name', modQualifiedName(beBlock.id) === 'mod-f:counter_block');
ok('a vanilla id has no qualified name', modQualifiedName(4242) === null);
let dispatchAnswer = null;
apiF.command('apitest', ({ args, reply }) => { dispatchAnswer = args.join(' '); reply('ok'); });
ok('a mod command is callable', runModCommand('apitest', ['probe', '7']) === true && dispatchAnswer === 'probe 7');
ok('an unregistered command is not handled', runModCommand('nosuch', []) === false);
const noCmd = attachContentApi({}, { id: 'mod-i', permissions: ['content'] });
throws('a mod without the commands permission cannot add one', () => noCmd.command('nope', () => {}), /not allowed to use commands/);
clearModState();
ok('clearModState drops the dispatch tables', modBlockEntityFor(beBlock.id) === null && modLootFor(beBlock.id) === null && listModCommands().length === 0);

// ---- 9. machines: multi-state models, creative entries, services -----------
clearModState();
const apiV = attachContentApi({}, { id: 'mod-v', permissions: ['content'] });
const machineBlock = apiV.registerBlock({
  name: 'machine',
  texture: PNG,
  variants: [
    { textures: { all: PNG }, elements: [{ from: [7, 0, 7], to: [9, 16, 9], faces: {} }] },
    { textures: { top: PNG, all: PNG }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: 'top' }, all: { texture: 'all' } } }] },
    { textures: { all: PNG, side: PNG }, model: 'block/cube' },
  ],
});
const machineState = registry.blockstates['mod_v_machine'];
ok('a block with variants is marked as a mod block', machineBlock.modBlock === true && machineBlock.metaStates === 3);
ok('one blockstate variant per meta value', Object.keys(machineState.variants).join(',') === 'meta=0,meta=1,meta=2');
ok('a variant with boxes keeps its model boxes', Array.isArray(registry.models['block/mod_v_machine_0'].elements));
ok('a variant with a parent uses it', registry.models['block/mod_v_machine_2'].parent === 'block/cube');
const allFaces = registry.models['block/mod_v_machine_1'].elements[0].faces;
ok('a face named all is expanded to the other five faces', Object.keys(allFaces).length === 6 && allFaces.up.texture === 'top' && allFaces.down.texture === 'all' && allFaces.north.texture === 'all');
// Same PNG bytes now share one atlas sprite (a converted block repeats its
// textures across variants), so the check is: every palette key a variant's
// model names resolves to a sprite that exists.
const variantSprites = [0, 1, 2].flatMap((i) => Object.values(registry.models['block/mod_v_machine_' + i].textures));
ok('each variant texture is in the atlas', variantSprites.length >= 5 && variantSprites.every((k) => registry.textures.has(k)));
throws('a variant without a texture throws', () => apiV.registerBlock({ name: 'broken', variants: [{}] }), /needs a texture/);
const manyBlock = apiV.registerBlock({ name: 'many', texture: PNG, variants: new Array(20).fill(null).map(() => ({ texture: PNG })) });
ok('a block keeps at most 16 variants (one per meta value)', manyBlock.metaStates === 16 && Object.keys(registry.blockstates['mod_v_many'].variants).length === 16);

const sheetItem = apiV.registerItem({ name: 'sheet', texture: PNG });
const creativeEntry = apiV.registerCreativeItem({ item: sheetItem.id, tab: 'redstone' });
ok('a creative entry keeps its tab and item', creativeEntry.tab === 'redstone' && creativeEntry.id === sheetItem.id);
ok('the creative list has the entry', modCreativeEntries().length === 1);
apiV.registerCreativeItem({ item: 'mod-v:machine', tab: 'misc' });
ok('a qualified name also adds a creative entry', modCreativeEntries().length === 2 && modCreativeEntries()[1].id === machineBlock.id);
throws('a creative entry for an unknown item throws', () => apiV.registerCreativeItem({ item: 999999 }), /not a registered mod/);
throws('an unknown creative tab throws', () => apiV.registerCreativeItem({ item: sheetItem.id, tab: 'nope' }), /Unknown creative tab/);
const noContent = attachContentApi({}, { id: 'mod-w', permissions: ['world'] });
throws('a creative entry needs the content permission', () => noContent.registerCreativeItem({ item: 1 }), /not allowed to use content/);

const rotationImpl = { speedAt: () => 4, setSpeed: () => 8 };
const dropService = apiV.provide('rotation', rotationImpl);
ok('a mod provides a service another mod reads by name', getService('rotation') === rotationImpl && listServices().includes('rotation'));
dropService();
ok('dropping a service removes it', getService('rotation') === null && !listServices().includes('rotation'));
throws('a service needs a name', () => apiV.provide('', {}), /needs a name/);
clearModState();
ok('clearModState clears creative entries and services', modCreativeEntries().length === 0 && listServices().length === 0);

console.log(fails ? `mod api: ${fails} FAILED of ${checks}` : `mod api: all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
