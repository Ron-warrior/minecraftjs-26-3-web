// mc-versions.js — single-mode modern client built on the 1.8.9 base.
//
// The 1.8.9 codebase is the scaffolding this client grew out of; there is no
// dual-mode and no legacy protocol support. The game boots 26.3 (proto 777)
// only — flattened block states, paletted chunks, -64..384 height — reusing
// the 1.8.9 engine structure (render/scene/physics/GUI) adapted to modern
// data. The 1.8.9 entry below stays for asset provenance only, never boots.
// Packet IDs are EXACT for 777 (horizon ids777.rs); state table is
// data/mc263-states.json (35,723 states).
//
// 26.3 assets are bundled under app/assets (extracted from the official
// client jar; see NOTICE and THIRD_PARTY_NOTICES.md). This adapter still
// loads jars and indexes at runtime from Mojang's CDNs, sha1-verified,
// cached in kv (IndexedDB), as the fallback when the bundle is absent.

export const MC_VERSIONS = {
  "1.8.9": {
    version: "1.8.9",
    protocol: 47,
    dataVersion: 74,
    jarUrl: "https://launcher.mojang.com/v1/objects/3870888a6c3d349d3771a3e9d16c9bf5e076b908/client.jar",
    jarSha1: "3870888a6c3d349d3771a3e9d16c9bf5e076b908",
    jarSize: 8461484,
    assetIndexUrl: "https://launchermeta.mojang.com/v1/packages/f6ad102bcaa53b1a58358f16e376d548d44933ec/1.8.json",
    assetIndexId: "1.8",
    // jar-layout notes for the asset source
    textureDirs: ["assets/minecraft/textures/blocks/", "assets/minecraft/textures/items/"],
    hasBlockIds: true,          // numeric block/item ids (data/*.json vendored)
    worldHeight: { minY: 0, height: 256, sections: 16 },
    status: "base-only",         // scaffolding the modern client is built on; never boots
  },
  "26.3": {
    version: "26.3",
    protocol: 777,
    dataVersion: 5023,
    jarUrl: "https://piston-data.mojang.com/v1/objects/e877b6a07acd633fb3bb475002175cec036e7b87/client.jar",
    jarSha1: "e877b6a07acd633fb3bb475002175cec036e7b87",
    jarSize: 41483720,
    assetIndexUrl: "https://piston-meta.mojang.com/v1/packages/52621d6c5cb22c73d3f4203b931ce8e5a1dbdf5d/34.json",
    assetIndexId: "34",
    // modern jar layout: block/item textures live under textures/block/,
    // textures/item/; entity models are data-driven (no JVM extraction needed)
    textureDirs: ["assets/minecraft/textures/block/", "assets/minecraft/textures/item/"],
    entityTextureDir: "assets/minecraft/textures/entity/",
    hasBlockIds: false,         // flattened: block states, min/max/defaultState tables
    worldHeight: { minY: -64, height: 384, sections: 24 },
    status: "playable",      // single-mode target: this is what boots
  },
};

export const BASELINE_VERSION = "26.3";  // single-mode: always boots modern
export const LATEST_VERSION = "26.3";

export function versionInfo(v) {
  const info = MC_VERSIONS[v];
  if (!info) throw new Error("unsupported Minecraft version: " + v);
  return info;
}

// localStorage key for the boot-time version choice (mc-boot.js reads it).
export const VERSION_STORAGE_KEY = "mc-version";
