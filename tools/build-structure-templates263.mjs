#!/usr/bin/env node
// build-structure-templates263.mjs — compile the copied native 26.3 structure
// data (NBT templates, template pools, processor lists, structure defs and
// block tags) into one runtime pack:
//
//   app/assets/minecraft/structure-templates.bin
//
// Binary layout (little endian):
//   magic       8 ASCII bytes "MCT263P1"
//   headerLen   uint32 LE
//   header      UTF-8 JSON {"version":1,"entries":{"<relPath>":[off,len],...}}
//   data        raw file bytes concatenated in sorted relPath order
//
// <relPath> is relative to app/assets/minecraft, e.g.
//   structure/plains/houses/plains_small_house_1.nbt
//   worldgen/template_pool/village/plains/town_centers.json
//   worldgen/processor_list/fossil_processors.json
//   tags/block/doors.json
// Offsets are relative to the first byte of the data section. NBT files stay
// gzip-compressed as shipped by Mojang.
//
// Run: node tools/build-structure-templates263.mjs [--out=path]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MC = path.join(ROOT, 'app/assets/minecraft');
const argHit = process.argv.slice(2).find((a) => a.startsWith('--out='));
const OUT = argHit ? path.resolve(ROOT, argHit.slice(6)) : path.join(MC, 'structure-templates.bin');

const FOLDERS = [
  'structure',
  'worldgen/template_pool',
  'worldgen/processor_list',
  'worldgen/structure',
  'worldgen/structure_set',
  'tags/block',
];

function walk(dir, base, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, base, out);
    else if (ent.isFile()) out.push(path.relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

const files = [];
for (const rel of FOLDERS) {
  const dir = path.join(MC, rel);
  if (!fs.existsSync(dir)) {
    console.error(`missing asset folder: ${dir}`);
    process.exit(1);
  }
  for (const f of walk(dir, MC, [])) files.push(f);
}
files.sort();
if (files.length === 0) {
  console.error('no structure data files found under ' + MC);
  process.exit(1);
}

const seen = new Set();
const chunks = [];
const entries = {};
const counts = {};
let offset = 0;
let nbtBad = 0;
let jsonBad = 0;
let dataBytes = 0;

for (const rel of files) {
  if (seen.has(rel)) {
    console.error('duplicate rel path: ' + rel);
    process.exit(1);
  }
  seen.add(rel);
  const buf = fs.readFileSync(path.join(MC, rel));
  if (rel.endsWith('.nbt')) {
    if (buf.length < 10 || buf[0] !== 0x1f || buf[1] !== 0x8b) {
      console.error(`structure NBT is not gzip: ${rel}`);
      nbtBad++;
      continue;
    }
    try {
      const raw = zlib.gunzipSync(buf);
      if (raw.length < 3 || raw[0] !== 0x0a) throw new Error('root tag is not a compound');
    } catch (e) {
      console.error(`structure NBT bad gzip/root: ${rel}: ${e.message}`);
      nbtBad++;
      continue;
    }
  } else if (rel.endsWith('.json')) {
    try {
      JSON.parse(buf.toString('utf8'));
    } catch (e) {
      console.error(`bad JSON: ${rel}: ${e.message}`);
      jsonBad++;
      continue;
    }
  }
  entries[rel] = [offset, buf.length];
  chunks.push(buf);
  offset += buf.length;
  dataBytes += buf.length;
  const prefix = rel.startsWith('structure/') ? 'structure' : rel.split('/').slice(0, 2).join('/');
  counts[prefix] = (counts[prefix] || 0) + 1;
}
if (nbtBad || jsonBad) {
  console.error(`validation failed: ${nbtBad} bad NBT, ${jsonBad} bad JSON`);
  process.exit(1);
}

const header = Buffer.from(JSON.stringify({ version: 1, entries }), 'utf8');
const magic = Buffer.from('MCT263P1', 'ascii');
const prefix = Buffer.alloc(12);
magic.copy(prefix, 0);
prefix.writeUInt32LE(header.length, 8);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.concat([prefix, header, ...chunks]));

const total = 12 + header.length + dataBytes;
console.log(`structure templates pack: ${OUT}`);
console.log(`  files ${files.length} (${counts['structure'] || 0} NBT, ${files.length - (counts['structure'] || 0)} JSON)`);
console.log(`  header ${header.length} bytes, data ${dataBytes} bytes, total ${total} bytes (${(total / 1048576).toFixed(2)} MB)`);
console.log('  entries by prefix: ' + Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(', '));
