// audit.js — vanilla 1:1 conformance checks, runnable headlessly.
// Trigger: open the page with #audit in the URL hash (mc-boot detects it).
// Every check measures the real jar + the real vendored code paths; nothing is
// asserted from memory. Results print to console and render into #loading-text.

import { buildSource } from "./mojang-source.js";
import { Reader, Writer } from "../js/protocol/buffer.js";
import { TAG, readNbtRoot, writeNbtRoot, simplify } from "../js/protocol/nbt.js";
import { decodePacket } from "../js/protocol/packets.js";
import { World } from "../js/world/world.js";
import { initBlocks, blocks } from "../js/world/blocks.js";
import { initBiomes } from "../js/world/biomes.js";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

function texPath(t) {
  // model texture ref -> jar texture path (without .png)
  let p = String(t);
  if (p.startsWith("#")) return null; // variable ref, resolved per-model
  if (p.includes(":")) p = p.slice(p.indexOf(":") + 1);
  return p;
}

export async function runAudit(root, onStep) {
  const step = (m) => { try { onStep(m); } catch {} console.log("[audit]", m); };
  const src = await buildSource(root, () => {});
  const jar = src.jar;
  const readJson = (n) => JSON.parse(new TextDecoder().decode(jar.read(n)));

  // A1. jar blockstates parse
  step("blockstates…");
  const bsNames = jar.list("assets/minecraft/blockstates/").filter((n) => n.endsWith(".json"));
  let bsErr = 0;
  const bsMap = {};
  for (const n of bsNames) {
    try { bsMap[n.slice(31, -5)] = readJson(n); } catch { bsErr++; }
  }
  check("jar-blockstates-parse", bsErr === 0, `${bsNames.length} files, ${bsErr} errors`);

  // A2. model graph: every variant model resolves, every texture resolves
  step("model graph…");
  const modelCache = {};
  const getModel = (p) => {
    if (modelCache[p] !== undefined) return modelCache[p];
    const raw = jar.read(`assets/minecraft/models/${p}.json`);
    if (!raw) return (modelCache[p] = null);
    try { return (modelCache[p] = JSON.parse(new TextDecoder().decode(raw))); }
    catch { return (modelCache[p] = null); }
  };
  const missingModels = new Set(), missingTex = new Set();
  let variantCount = 0;
  const variantsOf = (bs) => {
    const out = [];
    if (bs.variants) for (const v of Object.values(bs.variants)) out.push(...(Array.isArray(v) ? v : [v]));
    if (bs.multipart) for (const p of bs.multipart) out.push(...(Array.isArray(p.apply) ? p.apply : [p.apply]));
    return out;
  };
  for (const [name, bs] of Object.entries(bsMap)) {
    for (const v of variantsOf(bs)) {
      if (!v || !v.model) continue;
      variantCount++;
      const mp = v.model.includes(":") ? v.model.slice(v.model.indexOf(":") + 1) : v.model;
      const m = getModel(mp.startsWith("block/") || mp.startsWith("item/") ? mp : "block/" + mp);
      if (!m) { missingModels.add(v.model); continue; }
      // walk parent chain for textures
      const chain = [m];
      let guard = 0, cur = m;
      while (cur && cur.parent && guard++ < 8) {
        const pp = cur.parent.includes(":") ? cur.parent.slice(cur.parent.indexOf(":") + 1) : cur.parent;
        cur = getModel(pp);
        if (cur) chain.push(cur);
      }
      const texs = {};
      for (const c of chain.reverse()) Object.assign(texs, c.textures || {});
      for (const t of Object.values(texs)) {
        const tp = texPath(t);
        if (!tp) continue;
        const cand = tp.includes("/") ? tp : "blocks/" + tp;
        if (!jar.read(`assets/minecraft/textures/${cand}.png`)) missingTex.add(tp);
      }
    }
  }
  check("model-graph-models", missingModels.size === 0, `${variantCount} variants, missing: ${[...missingModels].slice(0, 8).join(",") || "none"}`);
  check("model-graph-textures", missingTex.size === 0, `missing: ${[...missingTex].slice(0, 8).join(",") || "none"}`);

  // A3. data tables sanity
  step("data tables…");
  const byId = new Map(src.dataJsons.blocks.map((b) => [b.id, b]));
  check("data-stone-grass-bedrock", byId.get(1)?.name === "stone" && byId.get(2)?.name === "grass" && byId.get(7)?.name === "bedrock",
    `1=${byId.get(1)?.name} 2=${byId.get(2)?.name} 7=${byId.get(7)?.name}`);

  // A4. sounds: events resolve via asset index (sounds.json itself streams
  // from the resources CDN — it is not in the 1.8.9 jar)
  step("sounds…");
  const soundsJson = JSON.parse(new TextDecoder().decode(await src.bytes("minecraft/sounds.json")));
  const events = Object.keys(soundsJson);
  let sndMissing = 0, sndChecked = 0;
  const idx = src.indexByPath;
  outer: for (const ev of events) {
    const sounds = soundsJson[ev].sounds || [];
    for (const s of sounds) {
      const nm = typeof s === "string" ? s : s.name;
      if (!nm || nm.includes(":")) continue;
      sndChecked++;
      if (!idx[`minecraft/sounds/${nm}.ogg`]) { sndMissing++; if (sndMissing > 10) break outer; }
    }
    if (sndChecked > 400) break;
  }
  check("sounds-index", sndMissing === 0, `${events.length} events, checked ${sndChecked}, missing ${sndMissing}`);

  // A5. entity models from JVM extraction (bare models map, as setJarModels wants)
  step("entity models…");
  const em = await src.entityModels();
  const keys = Object.keys(em.models || em);
  const need = ["zombie", "skeleton", "creeper", "spider", "pig", "cow", "sheep", "player", "biped", "chest", "boat", "minecart", "sign", "enderman", "slime", "ghast", "blaze"];
  const missingEm = need.filter((k) => !(em.models || em)[k]);
  check("entity-models", missingEm.length === 0 && !!(em.player || (em.models && em.models.player)),
    `${keys.length} models, missing: ${missingEm.join(",") || "none"}`);

  // A6. varint round-trip through the real packet buffer
  step("varint…");
  const vals = [0, 1, 127, 128, 255, 300, 16384, 2097151, 2147483647, -1, -2147483648];
  const w = new Writer();
  for (const v of vals) w.varint(v);
  const bytes = w.build();
  const r = new Reader(bytes);
  const back = vals.map(() => r.varint());
  check("protocol-varint", back.every((v, i) => v === (vals[i] | 0)), back.join(","));

  // A7. NBT round-trip (all tag types the client uses)
  step("nbt…");
  const tag = {
    t: TAG.COMPOUND, name: "", v: {
      b: { t: TAG.BYTE, v: -5 }, s: { t: TAG.SHORT, v: 300 }, i: { t: TAG.INT, v: -70000 },
      l: { t: TAG.LONG, v: 123456789012345n }, f: { t: TAG.FLOAT, v: 1.5 }, d: { t: TAG.DOUBLE, v: -2.25 },
      str: { t: TAG.STRING, v: "héllo ✓" }, ba: { t: TAG.BYTE_ARRAY, v: [1, 2, 250] },
      list: { t: TAG.LIST, v: { et: TAG.INT, items: [1, 2, 3] } },
      comp: { t: TAG.COMPOUND, v: { x: { t: TAG.INT, v: 7 } } },
      ia: { t: TAG.INT_ARRAY, v: [9, -9] },
    },
  };
  const w2 = new Writer();
  writeNbtRoot(w2, tag);
  const back2 = simplify(readNbtRoot(new Reader(w2.build())));
  check("protocol-nbt", back2.b === -5 && back2.s === 300 && back2.i === -70000 && back2.str === "héllo ✓" &&
    JSON.stringify(back2.list) === "[1,2,3]" && back2.comp.x === 7 && back2.f === 1.5,
    JSON.stringify(back2).slice(0, 160));

  // A8. vanilla 1.8 Chunk Data section (shorts: id<<4|meta) -> world state
  step("chunk parse…");
  initBlocks(src.dataJsons.blocks, src.dataJsons.blockCollisionShapes);
  try { initBiomes(src.dataJsons.biomes, new Uint8Array(256 * 256 * 3), new Uint8Array(256 * 256 * 3)); } catch {}
  const world = new World();
  const sec = new Uint8Array(8192 + 2048 + 2048 + 256);
  const dv = new DataView(sec.buffer);
  const setBlock = (x, y, z, id, meta) => { dv.setUint16((y << 8 | z << 4 | x) * 2, (id << 4) | meta, true); };
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    setBlock(x, 0, z, 7, 0);
    setBlock(x, 1, z, 1, 0); setBlock(x, 2, z, 1, 0); setBlock(x, 3, z, 3, 0); setBlock(x, 4, z, 2, 0);
  }
  sec.fill(0xff, 8192 + 2048, 8192 + 2048 + 2048); // full skylight
  sec.fill(1, 8192 + 2048 + 2048); // plains biome (right after skylight)
  world.loadChunk(0, 0, true, 1, sec, 0, true);
  check("chunk-parse-blocks", world.getBlockId(3, 4, 5) === 2 && world.getBlockId(3, 3, 5) === 3 &&
    world.getBlockId(0, 0, 0) === 7 && world.getBlockId(3, 5, 5) === 0,
    `y4=${world.getBlockId(3, 4, 5)} y3=${world.getBlockId(3, 3, 5)} y0=${world.getBlockId(0, 0, 0)}`);
  check("chunk-parse-light-biome", world.getSkyLight(3, 4, 5) === 15 && world.getBiome(3, 5) === 1,
    `sky=${world.getSkyLight(3, 4, 5)} biome=${world.getBiome(3, 5)}`);

  // A9. packet decoder: Join Game (0x01) from raw vanilla bytes
  step("join packet…");
  const w3 = new Writer();
  w3.varint(0x01);
  w3.i32(144); w3.u8(1); w3.i8(0); w3.u8(0); w3.u8(0); w3.string("default"); w3.bool(false);
  const pkt = decodePacket(w3.build());
  check("packet-join", pkt && pkt.entityId === 144 && pkt.levelType === "default", JSON.stringify(pkt).slice(0, 120));

  const passed1 = results.filter((x) => x.ok).length;

  // A10-A13. ported 1.20.6-lifecycle rung (777-native, synthetic, no network).
  step("777 lifecycle…");
  try {
    const { runConfigSession777SelfTest } = await import("../js/protocol/config-session-777.js");
    const r = runConfigSession777SelfTest();
    check("777-config-session", r.failed.length === 0, `${r.passed}/${r.total}${r.failed.length ? " failed: " + r.failed.slice(0, 4).join("; ") : ""}`);
  } catch (e) { check("777-config-session", false, String(e.message || e).slice(0, 160)); }
  try {
    const { parseChunkColumnValidated } = await import("../js/protocol/chunk-modern.js");
    // 1 section, all-air singles (bpe0 blocks + bpe0 biomes), then trailing check
    const bytes = new Uint8Array([0, 1, 0, 2, 0, 0, 0, 3]);
    const col = parseChunkColumnValidated(bytes, 1, { registrySize: 35723, biomeSize: 128 });
    let badLen = false, badTrail = false;
    try {
      // palette length 0 with bpe 2 is invalid
      parseChunkColumnValidated(new Uint8Array([0, 0, 0, 0, 2, 0, 0, 1]), 1);
    } catch { badLen = true; }
    try {
      const t2 = new Uint8Array([...bytes, 0x00]);
      parseChunkColumnValidated(t2, 1);
    } catch { badTrail = true; }
    check("777-chunk-validated", col.count === 1 && col.sections[0].blocks.value === 0 && badLen && badTrail,
      `sections=${col.count} badLen=${badLen} badTrail=${badTrail}`);
  } catch (e) { check("777-chunk-validated", false, String(e.message || e).slice(0, 160)); }
  try {
    const { runSlot777SelfTest } = await import("../js/protocol/item-slot-777.js");
    const r = runSlot777SelfTest();
    check("777-slot", r.failed.length === 0, `${r.passed}/${r.total}${r.failed.length ? " failed: " + r.failed.slice(0, 4).join("; ") : ""}`);
  } catch (e) { check("777-slot", false, String(e.message || e).slice(0, 160)); }
  try {
    const [{ runPlayCodec777SelfTest }, cap] = await Promise.all([
      import("../js/protocol/play-codec-777.js"),
      import("../js/debug/capture-777.js"),
    ]);
    const r = runPlayCodec777SelfTest();
    const cov = cap.runCoverage(cap.seedSamples());
    check("777-play-codec", r.failed.length === 0, `${r.passed}/${r.total}${r.failed.length ? " failed: " + r.failed.slice(0, 4).join("; ") : ""}`);
    check("777-corpus", cov.errors.length === 0,
      `play ${cov.playCovered}/${cov.playTotal} cfg ${cov.configCovered}/${cov.configTotal}` +
      (cov.errors.length ? " errs: " + cov.errors.slice(0, 3).join("; ") : "") +
      ` missing-play-sample=${cov.missingPlay.length} (decoders land with samples)`);
  } catch (e) { check("777-play-codec", false, String(e.message || e).slice(0, 160)); }
  try {
    const { runMetadata777SelfTest } = await import("../js/game/entity-metadata-777.js");
    const r = runMetadata777SelfTest();
    check("777-metadata", r.failed.length === 0, `${r.passed}/${r.total}${r.failed.length ? " failed: " + r.failed.slice(0, 4).join("; ") : ""}`);
  } catch (e) { check("777-metadata", false, String(e.message || e).slice(0, 160)); }

  const passed = results.filter((x) => x.ok).length;
  step(`done: ${passed}/${results.length} passed (base ${passed1})`);
  return { passed, total: results.length, results };
}
