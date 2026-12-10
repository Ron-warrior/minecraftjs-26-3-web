const api = window.game.device.name;
const tag = api.includes('WebGPU') ? 'gpu' : (api.includes('Software') ? 'sw' : 'gl2');
const m = await import('/js/local/screens.js');
const entry = {
  key: 'bench-' + tag + '-seed42', folder: 'Bench-' + tag, name: 'Bench ' + tag,
  seed: 42, gameMode: 'creative', difficulty: 0, hardcore: false, allowCheats: true,
  generateStructures: true, worldType: 'default', generatorOptions: '',
  bonusChest: false, updated: Date.now(),
};
await m.playWorld(window.game, window.MCRoot, entry);
return 'in-world:' + tag + ' key=' + entry.key;
