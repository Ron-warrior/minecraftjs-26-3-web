// Generate app/data/mc263-items.json and mc263-entities.json from B's
// jar-derived 26.3 tables. Compact fields only; components/rigs stay in their
// own generated modules.
import fs from 'node:fs';
import { BLOCK_ENTITY_TYPES_26_3 } from '../external/remote/MINECRAFT/client/js/net/block-entity-types-26.3.js';
import { ENTITY_DATA_SERIALIZERS_26_3 } from '../external/remote/MINECRAFT/client/js/net/entity-data-26.3.js';

const items = JSON.parse(fs.readFileSync(new URL('../external/remote/MINECRAFT/client/data/items.json', import.meta.url), 'utf8'))
  .slice().sort((a, b) => a.id - b.id)
  .map((i) => ({ id: i.id, name: i.name, displayName: i.displayName, stackSize: i.stackSize }));

const entities = JSON.parse(fs.readFileSync(new URL('../external/remote/MINECRAFT/client/data/entities.json', import.meta.url), 'utf8'))
  .slice().sort((a, b) => a.id - b.id)
  .map((e) => ({
    id: e.id, name: e.name, displayName: e.displayName,
    width: e.width, height: e.height, type: e.type, category: e.category,
  }));

const itemsOut = { version: '26.3', protocol: 777, source: '26.3 jar item report (B client/data/items.json)', items };
const entitiesOut = { version: '26.3', protocol: 777, source: '26.3 jar EntityTypes report (B client/data/entities.json)', entities };
fs.writeFileSync(new URL('../app/data/mc263-items.json', import.meta.url), JSON.stringify(itemsOut));
fs.writeFileSync(new URL('../app/data/mc263-entities.json', import.meta.url), JSON.stringify(entitiesOut));
const blockEntityTypes = { version: '26.3', protocol: 777, source: '26.3 BLOCK_ENTITY_TYPE registry (B block-entity-types-26.3.js)', types: BLOCK_ENTITY_TYPES_26_3.slice() };
const entityDataSerializers = {
  version: '26.3', protocol: 777,
  source: '26.3 EntityDataSerializers registry (B entity-data-26.3.js)',
  serializers: Object.entries(ENTITY_DATA_SERIALIZERS_26_3).sort((a, b) => +a[0] - +b[0]).map(([id, name]) => ({ id: +id, name })),
};
fs.writeFileSync(new URL('../app/data/mc263-block-entity-types.json', import.meta.url), JSON.stringify(blockEntityTypes));
fs.writeFileSync(new URL('../app/data/mc263-entity-data-serializers.json', import.meta.url), JSON.stringify(entityDataSerializers));
console.log(JSON.stringify({
  blockEntityTypes: blockEntityTypes.types.length,
  entityDataSerializers: entityDataSerializers.serializers.length,
  items: items.length,
  itemBytes: fs.statSync(new URL('../app/data/mc263-items.json', import.meta.url)).size,
  entities: entities.length,
  entityBytes: fs.statSync(new URL('../app/data/mc263-entities.json', import.meta.url)).size,
  firstItem: items[0], lastItem: items[items.length - 1],
  firstEntity: entities[0], lastEntity: entities[entities.length - 1],
}, null, 1));
