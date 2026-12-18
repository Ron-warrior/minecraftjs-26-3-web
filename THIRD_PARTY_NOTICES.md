# Third-party notices

MCJS 26.3 is distributed under GPL-3.0 (see [`LICENSE`](LICENSE)). The
components and data listed here keep their own terms. See [`NOTICE`](NOTICE) for
the full provenance note.

## Bundled Minecraft 26.3 assets (not open source)

- **Files:** `app/assets/` (textures, models, blockstates, items, recipes,
  font, particles, atlases, equipment, sounds, language files, touch icons),
  plus 26.3 game data tables derived from the official jar and Java captures.
- **Source:** official Minecraft: Java Edition 26.3 client jar, SHA-1
  `e877b6a07acd633fb3bb475002175cec036e7b87`, asset index `34`, imported by
  `tools/import-assets263.mjs`; manifest in `app/assets/asset-manifest.json`.
- **Owner:** Mojang Studios / Microsoft. Not covered by GPL-3.0. Use is subject
  to the Minecraft End User License Agreement and Mojang's asset usage terms.
  This project is not affiliated with or endorsed by Mojang or Microsoft.
- **Lazy loading:** `app/assets/minecraft/lang/*.json.gz` is gzip (146 files,
  94,278,991 bytes raw -> 18,477,664 bytes compressed); sounds remain loose
  `.ogg` files (4,961 files, 188,274,558 bytes) and load on demand.

## GPL-3.0 source components

### MinecraftJS 1.8.9 base

- Vendored base client from
  <https://github.com/Reb0rnEnder/MinecraftJS/tree/1.8.9> (GPL-3.0).
- License text: [`app/LICENSE-MinecraftJS`](app/LICENSE-MinecraftJS) and
  [`LICENSE`](LICENSE).

### minecraftjs-1.20.6 parity notes

- Portions derived from the MinecraftJS 1.20.6 client port (GPL-3.0):
  measured vanilla behaviours re-expressed in this project's modules and
  pinned by `tests/test-parity-*.mjs`. No assets or game data from it are used.

### Gravrust 26.3 (friend repository)

- Checkout provided for this task: Gravrust 26.3, commit `01c724b1`.
- `package.json` declares `"license": "GPL-3.0-only"`. No standalone LICENSE
  file was present in the provided checkout; this project is GPL-3.0.
- Ported/adapted code: `rustcore/src/mc_render/` (section builder, visibility
  graph, section batching), `rustcore/src/section_abi.rs`,
  `rustcore/src/section_batch_abi.rs`, `rustcore/src/models_abi.rs`,
  `app/js/render/mesh-wasm263.js`, `app/js/render/section-batches.js` (adapted
  from `client/js/render/section-batches.js`), and the 26.3 worker batch
  routing in `app/js/render/mesh-service.js`. `rustcore/src/chunk26_abi.rs` and
  `app/js/protocol/chunk-wasm263.js` follow the friend's chunk ABI layout with
  our own strict 26.3 validation.
- The friend repository's `THIRD_PARTY_NOTICES.md` lists qrcode-generator
  2.0.4 (MIT); this repository does not bundle or use that library.

### Pumpkin worldgen design

- Design reference only for the flat-array density router (no source files,
  assets or datapacks copied): <https://github.com/Pumpkin-MC/Pumpkin>
  (GPL-3.0).

## JavaScript libraries

### pako 2.2.0

- File: `app/js/lib/pako.esm.mjs`
- License: MIT AND Zlib (header retained in the file)
- Copyright: (C) 1995-2013 Jean-loup Gailly and Mark Adler; (C) 2014-2017
  Vitaly Puzrin and Andrey Tupitsin
- Source: <https://github.com/nodeca/pako>
- Used to decompress bundled gzip language files. The zlib-style permission
  notice and warranty disclaimer are in the file header. For the MIT portion,
  permission is granted free of charge to use, copy, modify and distribute this
  software, provided the copyright and permission notice are retained; the
  software is provided "as is" without warranty of any kind.

## Pumpkin 26.3 WASM server

- Project: Pumpkin, https://github.com/Pumpkin-MC/Pumpkin
- Pinned release: `0.2.2+26.3-26.60` (protocol 777)
- License: GNU General Public License v3.0 (GPL-3.0), full text in [`LICENSE`](LICENSE)
- Included binary: `app/pumpkin/parts/server-0.bin`, `server-1.bin`, `server-2.bin`
  (joined total 57,404,329 bytes, SHA-256
  `c3e36191badcff2c2f5e6970e591643eb115e3c40b36f13bc3abe551552855fe`)
- Included source snapshot: `third_party/pumpkin-wasm/` (build script, wrapper
  crate, compatibility patch and test probes). See
  `third_party/pumpkin-wasm/SOURCE-NOTE.md`.
- Port source: friend repository `MINECRAFT` branches `gravrust-26.3` and `my-work`
  (`client/js/net/pumpkin-*.js`, `tools/pumpkin-wasm/`).

**Source availability note:** the friend repository's `tools/pumpkin-wasm/server/`
crate is absent (it was ignored by a `server/` rule in `.gitignore`). The prebuilt
WASM parts are usable and tested, but the exact server-crate source is needed to
make the distributed binary correspond fully to its source. The missing crate must
be supplied before public distribution to complete GPL-3.0 compliance.

## @bjorn3/browser_wasi_shim 0.4.2

- Source: https://github.com/bjorn3/browser_wasi_shim
- Copyright: bjorn3 and contributors
- License: MIT OR Apache-2.0
- Vendored at `app/vendor/browser_wasi_shim/`
- License texts: `app/vendor/browser_wasi_shim/LICENSE-MIT` and
  `app/vendor/browser_wasi_shim/LICENSE-APACHE`

## Build-time tools (not redistributed)

- `esbuild` (MIT) is a dev dependency used only to build bundles; it is not
  included in the deliverable zip.
