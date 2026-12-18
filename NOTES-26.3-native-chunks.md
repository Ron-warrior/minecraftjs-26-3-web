# 26.3 native chunk storage and network delivery

## Summary

26.3 worlds now store chunk sections only in native 26.3 form:

- `sections263` (24 aligned slots, `Uint16Array` global block states per section)
- `biomes263` (`Uint8Array(1536)`, 24 x 4 x 4 x 4 native biome ids)
- `biomes` (`Uint8Array(256)` native surface biome ids)
- `minY` / `height` (`-64`/`384` Overworld, `0`/`256` Nether and End)
- `stateFormat: 'mc263'`

Legacy 1.8 cell copies (`sections` / `secs`) are removed from 26.3 storage, saves,
worker payloads, spawn cache records, and client storage after standard 26.3
network chunks are read. Legacy-shaped producer chunks entering a 26.3 world are
converted once at `LocalServer.storeChunk`; legacy 1.8 saves and worlds still use
the legacy path and keep y 0..255.

## Main changes

- Generator, Nether/End native generators, and worker paths emit native-only
  sections/biomes.
- Region NBT saves `Freebuff.sections263`, `minY`, `height`, `biomes263` without
  legacy `sections`; edited chunks reload byte-identically.
- Network `map_chunk` sends standard 26.3 chunk column data
  (`sectionCount`/`minY`/`height`, validated by `parseChunkColumnValidated`) with
  no raw `nativeData`/`nativeBitMap` u16 extra fields. The client still accepts
  old packet shapes.
- Rust codec/generator/light/mesh/physics paths are used by default; CSS/JS
  fallbacks remain for unavailable core or legacy inputs.
- Biome colours and climate use 26.3 biome ids; legacy producer biomes are mapped
  to 26.3 ids at the 26.3 storage boundary; Rust CDEC v2 decode preserves
  `biomes263` from saved NBT.
- World native heightmap and light opacity use 26.3 opacity tables.
- Rust diff tools updated for native sections/biomes; `mesh-diff` supports
  `--no-build`.

## Verification run

- `bash tests/test-263-all.sh` -> exit `0` (full gate log `/tmp/gate-final.log`)
- `node tests/test-gen263-harness.mjs` -> all checks passed
- `node tests/test-nether-end-save263.mjs` -> 37/37 passed
- `node tests/test-nether-end263.mjs` -> 165 checks passed
- `node tests/test-native263-path.mjs` -> all checks passed
- `node tests/test-gen263-adapter.mjs` -> all checks passed
- `node rustcore/tools/codec-diff.mjs` -> PASS, 352 chunks
  (342 generated + 10 edge), 0 mismatches; quick rerun after final decode
  biome tweak -> PASS
- `node rustcore/tools/states-diff.mjs` -> PASS, 303 chunks, 0 diffs
- `node rustcore/tools/structures2-diff.mjs` -> 280 placement checks, 0 failures
- Earlier in this session all other rustcore diff tools passed, including
  aquifer, carver, convert, d263, end, entity, entity-live-check, features,
  features2, fluids, mesh, nether, physics, redstone, staged, structures,
  surface, terrain. `mesh-diff`, `physics-diff`, and `entity-diff` were run with
  `--no-build` because `tools/build-rust.mjs` cannot install rustup in this
  environment (`curl: (23)`); shipped `mcjs_core.wasm` was used.

## Known limitation

- Native standard `map_chunk` packets carry no per-section light bytes. The
  client initializes native light to full sky / zero block light until relight;
  older packet paths still carry light as before. Save-side lighting uses native
  opacity/emission with the Rust light core when available.

## Notes

- No commits were pushed or deployed; all changes are in the working tree diff.
- The zip contains the 32 modified tracked files plus this notes file.
