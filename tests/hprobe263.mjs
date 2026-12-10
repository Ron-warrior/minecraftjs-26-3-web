// Heightmap probe inside FeatureWorld263 during decoration setup.
import fs from 'node:fs';
import path from 'node:path';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { loadBlockTags263, FeatureWorld263 } from '../app/js/local/vanilla26/features263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const tags = new Map();
const dir = 'tests/fixtures/263-data/data/minecraft/tags/block';
for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) tags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).values);
const blockNames = JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')).blocks.map((b) => b.name);
const resolved = loadBlockTags263(tags, blockNames);
console.log('resolved motion size', resolved.get('minecraft:blocks_motion_in_heightmap')?.size);
console.log('has grass', resolved.get('minecraft:blocks_motion_in_heightmap')?.has('grass_block'));
console.log('has stone', resolved.get('minecraft:blocks_motion_in_heightmap')?.has('stone'));
