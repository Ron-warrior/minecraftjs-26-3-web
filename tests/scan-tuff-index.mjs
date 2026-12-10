// Find which feature-index seed produces the extra vanilla tuff blobs.
// Compares first-blob placements for step-6 indices against the datapack
// emerald capture (tests/fixtures/263-oracle-tuffprobe.bin).
import fs from "node:fs";
import { makeOreFeature } from "../app/js/local/vanilla26/features263.js";
import { WorldgenRandom263 } from "../app/js/local/vanilla26/random.js";
import { initBlocks263, defaultState263 } from "../app/js/world/blocks263.js";

initBlocks263(JSON.parse(fs.readFileSync("app/data/mc263-blocks.json", "utf8")));
const stone = defaultState263("stone");
const tags = new Map([["minecraft:base_stone_overworld", new Set(["stone", "granite", "diorite", "andesite", "tuff", "deepslate"])]]);
const cfg = JSON.parse(fs.readFileSync("tests/fixtures/263-data/data/minecraft/worldgen/feature/ore_tuff.json", "utf8"));
const j = JSON.parse(fs.readFileSync("app/data/mc263-blocks.json", "utf8"));
const em = j.blocks.find((b) => b.name === "emerald_block").minStateId;
const bin = fs.readFileSync("tests/fixtures/263-oracle-tuffprobe.bin");
let o = 12;
const chunks = new Map();
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const cx = bin.readInt32LE(o); o += 4;
  const cz = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const b = new Uint16Array(4096);
    for (let q = 0; q < 4096; q++, o += 2) b[q] = bin.readUInt16LE(o);
    o += 64;
    secs.push(b);
  }
  chunks.set(cx + "," + cz, secs);
}
function vanillaSet(cx, cz) {
  const secs = chunks.get(cx + "," + cz);
  const set = new Set();
  for (let k = 0; k < 24; k++) for (let q = 0; q < 4096; q++) if (secs[k][q] === em) set.add((cx * 16 + (q & 15)) + "," + (-64 + k * 16 + (q >> 8)) + "," + (cz * 16 + ((q >> 4) & 15)));
  return set;
}
const r = new WorldgenRandom263(0n);
for (const [cx, cz] of [[0, 0], [0, 1], [1, 1], [1, 0], [0, -1]]) {
  const van = vanillaSet(cx, cz);
  r.setSeed(42n);
  const xs = r.nextLong() | 1n, zs = r.nextLong() | 1n;
  const dec = BigInt.asIntN(64, ((BigInt(cx * 16) * xs + BigInt(cz * 16) * zs) ^ 42n));
  const rows = [];
  for (let idx = 0; idx < 64; idx++) {
    r.setSeed(BigInt.asIntN(64, dec + BigInt(idx) + 60000n));
    const world = { tags, heightAt: () => 320, ensureCanWrite: () => true, isOutsideBuildHeight: (y) => y < -64 || y >= 320, stateAt: () => stone, setState: (a, b, c) => world.s.add(a + "," + b + "," + c) };
    const feat = makeOreFeature(cfg, (n) => defaultState263(n));
    const stats = [];
    for (let i = 0; i < 2; i++) {
      const x = cx * 16 + r.nextInt(16), z = cz * 16 + r.nextInt(16), y = -64 + r.nextInt(65);
      world.s = new Set();
      feat.place({ world }, r, { x, y, z });
      let hit = 0;
      for (const k of world.s) if (van.has(k)) hit++;
      stats.push({ origin: [x, y, z], size: world.s.size, hit });
    }
    const total = stats.reduce((n, s) => n + s.size, 0);
    const hit = stats.reduce((n, s) => n + s.hit, 0);
    rows.push({ idx, total, hit, rate: +(hit / Math.max(1, total)).toFixed(3), stats });
  }
  rows.sort((a, b) => b.hit - a.hit);
  console.log(`chunk ${cx},${cz} vanilla ${van.size}`);
  for (const row of rows.slice(0, 4)) console.log("  " + JSON.stringify(row));
}
