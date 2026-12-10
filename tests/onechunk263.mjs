if (process.env.DBG_SQ) globalThis.__DBG_SQ = 1;
if (process.env.DECO_ORDER) globalThis.__MC263_DECO_ORDER = process.env.DECO_ORDER;
if (process.env.DECO_SEQ) globalThis.__MC263_DECO_SEQ = process.env.DECO_SEQ.split(';').map((p) => p.split(',').map(Number));
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
if (process.env.MC263_TRACE) {
  const t = process.env.MC263_TRACE;
  globalThis.__MC263_TRACE = t === 'all' ? 'all' : (t.includes('.*') ? new RegExp(t) : t);
}
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const gen = await createOurGenerator(Number(process.env.SEED || 42));
const t0 = Date.now();
const out = gen.generateDecoratedChunk(cx, cz);
console.log('generated', cx, cz, 'in', Date.now() - t0, 'ms');
if (process.env.PRINT) {
  const name = (s) => blockForState(s)?.name || String(s);
  for (const p of (process.env.PRINT || '').split(' ')) {
    const [x, y, z] = p.split(',').map(Number);
    const s = out.blocks[(x & 15) + ((z & 15) << 4) + ((y - out.minY) << 8)];
    console.log('AT', p, '=', name(s), s);
  }
}
