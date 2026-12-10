// Native 26.3 block-entity type / entity data serializer registry tests.
// Run: node tests/test-data263.mjs
import fs from 'node:fs';
import {
  initBlockEntityTypes263, blockEntityType263, blockEntityTypeId263,
  blockEntityTypeCount263, blockEntityTypes263,
} from '../app/js/world/blockEntities263.js';
import {
  initEntityDataSerializers263, entityDataSerializer263, entityDataSerializerId263,
  entityDataSerializerCount263, entityDataSerializers263,
} from '../app/js/world/entityData263.js';

const root = new URL('../', import.meta.url).pathname;
initBlockEntityTypes263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-block-entity-types.json', 'utf8')));
initEntityDataSerializers263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-entity-data-serializers.json', 'utf8')));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('block entity type count', blockEntityTypeCount263() === 49, String(blockEntityTypeCount263()));
check('block entity names unique', new Set(blockEntityTypes263).size === 49);
for (let i = 0; i < blockEntityTypes263.length; i++) {
  check('block entity id ' + i, blockEntityType263(i) === blockEntityTypes263[i]);
  check('block entity name ' + i, blockEntityTypeId263(blockEntityTypes263[i]) === i);
}
check('furnace', blockEntityTypeId263('furnace') === 0);
check('chest', blockEntityTypeId263('chest') === 1);
check('copper golem statue', blockEntityType263(47) === 'copper_golem_statue');
check('potent sulfur', blockEntityType263(48) === 'potent_sulfur');
check('missing block entity', blockEntityType263(49) === null && blockEntityTypeId263('not_a_block_entity_263') === null);

check('serializer count', entityDataSerializerCount263() === 44, String(entityDataSerializerCount263()));
check('serializer ids contiguous', entityDataSerializers263.every((s, i) => s.id === i));
check('serializer names unique', new Set(entityDataSerializers263.map((s) => s.name)).size === 44);
for (let i = 0; i < 44; i++) {
  check('serializer id ' + i, entityDataSerializer263(i) === entityDataSerializers263[i].name);
  check('serializer name ' + i, entityDataSerializerId263(entityDataSerializers263[i].name) === i);
}
check('byte', entityDataSerializer263(0) === 'BYTE');
check('item stack', entityDataSerializerId263('ITEM_STACK') === 7);
check('block state', entityDataSerializerId263('BLOCK_STATE') === 14);
check('dye colour', entityDataSerializer263(43) === 'DYE_COLOR');
check('missing serializer', entityDataSerializer263(44) === null && entityDataSerializerId263('NOT_A_SERIALIZER') === null);

console.log(`data263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
