// API Test: the modding API v1 sample.
//
// It registers one block with its own texture, one item with its own texture,
// one crafting recipe (3x3 of the item makes one block), and a server tick
// counter that is kept in the mod's own save data.
export function activate(api) {
  // Read a file out of this pack. api.assets.bytes(path) is the v1 call;
  // api.packFiles() is the raw pack map, used when the runtime has no
  // assets reader.
  const asset = (path) => {
    if (api.assets && typeof api.assets.bytes === 'function') return api.assets.bytes(path);
    const files = api.packFiles && api.packFiles();
    const hit = files && files.get(path);
    if (!hit) throw new Error('api-test: missing pack asset ' + path);
    return hit;
  };

  const block = api.registerBlock({
    name: 'api_block',
    displayName: 'API Block',
    texture: asset('assets/block/api_block.png'),
    hardness: 2,
    light: 0,
    opaque: true,
  });

  const gem = api.registerItem({
    name: 'api_gem',
    displayName: 'API Gem',
    texture: asset('assets/item/api_gem.png'),
    stackSize: 64,
  });

  api.registerRecipe({
    result: { id: block.id, count: 1 },
    shape: ['GGG', 'GGG', 'GGG'],
    keys: { G: { id: gem.id } },
  });

  // A block entity on the api block: it counts its own ticks in be.data, and
  // the count is written to this mod's save data every 20 ticks.
  api.registerBlockEntity({
    block: block.id,
    name: 'counter',
    onCreate: (be) => { be.data.created = true; api.data.flush(); },
    onTick: (be) => {
      be.data.ticks = (be.data.ticks | 0) + 1;
      if (be.data.ticks % 20 === 0) api.data.flush();
    },
    onDestroy: (be) => { api.chat('api-test: block entity gone at ' + be.x + ',' + be.y + ',' + be.z); api.data.flush(); },
  });

  // Loot: breaking the api block drops one gem and one block.
  api.registerLoot({
    block: block.id,
    fn: () => [{ id: gem.id, count: 1 }, { id: block.id, count: 1 }],
  });

  api.data.set('ticks', api.data.get('ticks', 0));
  api.on('server:tick', () => {
    const n = api.data.get('ticks', 0) + 1;
    api.data.set('ticks', n);
    if (n % 100 === 0) {
      api.data.flush();
      api.chat('api-test: ' + n + ' ticks');
    }
  });

  // One chat line about the whole mod. "apitest probe <value>" stores a value
  // through the mod save data so the reload check can read it back.
  api.on('entity:hurt', (p) => { api.chat('api-test: hurt ' + p.id + ' ' + p.amount); });
  api.on('player:join', (p) => { api.chat('api-test: join ' + (p && (p.name || p.id) || '?')); });
  api.on('player:leave', (p) => { api.chat('api-test: leave ' + (p && (p.name || p.id) || '?')); });

  api.command('apitest', ({ args, reply }) => {
    if (args[0] === 'probe') {
      api.data.set('probe', String(args[1] === undefined ? 'unset' : args[1]));
      api.data.flush();
      reply('api-test: probe=' + api.data.get('probe'));
      return;
    }
    const be = api.data.keys().filter((k) => k.indexOf('be:') === 0).length;
    reply('api-test ticks=' + api.data.get('ticks', 0) + ' be=' + be + ' data=' + api.data.get('probe', '-') + ' block=' + block.id + ' item=' + gem.id);
  });

  api.log('api-test ready: block ' + block.id + ', gem ' + gem.id);
}
