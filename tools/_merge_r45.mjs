import fs from 'node:fs';

const r4Path = 'rustcore/src/lib.rs';
const r5Path = '/tmp/r5/rustcore/src/lib.rs';

const r4 = fs.readFileSync(r4Path, 'utf8');
const r5 = fs.readFileSync(r5Path, 'utf8');

if (r4.includes('mod physics;')) {
  console.log('physics module already present');
  process.exit(0);
}

const start = r5.indexOf('// R5: block collision');
const end = r5.indexOf('};', r5.indexOf('physics_boat_tick')) + 2;
if (start < 0 || end < 2) throw new Error('cannot find the R5 block');

const block = r5.slice(start, end);
const anchor = 'mod convert;';
const at = r4.indexOf(anchor) + anchor.length;
if (at < anchor.length) throw new Error('cannot find the convert module line');

fs.writeFileSync(r4Path, r4.slice(0, at) + '\n' + block + r4.slice(at));
console.log('merged lib.rs ok');
