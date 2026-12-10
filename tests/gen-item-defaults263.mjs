// Generate app/data/mc263-item-defaults.json from B's generated 26.3
// item-default table (ITEM_DEFAULTS_26_3.items, 1,658 entries).
import fs from 'node:fs';
import { ITEM_DEFAULTS_26_3 as D } from '../external/remote/MINECRAFT/client/js/net/item-defaults-26.3.js';

const out = {
  version: '26.3',
  protocol: 777,
  source: '26.3 item component report (B client/js/net/item-defaults-26.3.js)',
  attributeNames: D.attributeNames,
  items: D.items,
};
const path = new URL('../app/data/mc263-item-defaults.json', import.meta.url);
fs.writeFileSync(path, JSON.stringify(out));
const comps = new Set();
for (const it of out.items) for (const k of Object.keys(it.defaults || {})) comps.add(k);
console.log(JSON.stringify({
  items: out.items.length,
  bytes: fs.statSync(path).size,
  components: comps.size,
  attributeNames: out.attributeNames.length,
  first: out.items[0].name,
  last: out.items[out.items.length - 1].name,
}, null, 1));
