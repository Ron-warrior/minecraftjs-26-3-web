// Generate app/data/mc263-biomes.json from B's jar-derived 26.3 biomes.
import fs from 'node:fs';

const B = JSON.parse(fs.readFileSync(new URL('../external/remote/MINECRAFT/client/data/biomes.json', import.meta.url), 'utf8'));
const biomes = B.slice().sort((a, b) => a.id - b.id).map((b) => ({
  id: b.id,
  name: b.name,
  displayName: b.displayName,
  category: b.category,
  dimension: b.dimension,
  temperature: b.temperature,
  rainfall: b.rainfall,
  has_precipitation: b.has_precipitation,
  precipitation: b.precipitation,
  color: b.color,
  effects: b.effects,
}));
const out = {
  version: '26.3',
  protocol: 777,
  source: '26.3 jar biome report (B client/data/biomes.json)',
  biomes,
};
const path = new URL('../app/data/mc263-biomes.json', import.meta.url);
fs.writeFileSync(path, JSON.stringify(out));
console.log(JSON.stringify({
  biomes: biomes.length,
  bytes: fs.statSync(path).size,
  ids: [biomes[0].id, biomes[biomes.length - 1].id],
  dimensions: Object.fromEntries([...new Set(biomes.map((b) => b.dimension))].map((d) => [d, biomes.filter((b) => b.dimension === d).length])),
  plains: biomes.find((b) => b.name === 'plains'),
}, null, 1));
