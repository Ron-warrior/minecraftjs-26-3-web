const m = await import('/js/local/screens.js');
const list = await m.loadIndex(window.MCRoot);
const entry = list.find((e) => e.key === 'bench-gl2-seed42');
if (!entry) return 'NOT-FOUND keys=' + list.map((e) => e.key).join(',');
await m.playWorld(window.game, window.MCRoot, entry);
return 'in-world:bench-gl2-seed42';
