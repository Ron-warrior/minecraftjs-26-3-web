# LOD Levels — one pack, four languages

A working example mod that adds three coarser distance rings on top of
the game's own terrain. Real chunks stay at full detail. Past the chunk
edge the mod draws flat-shaded columns: 2 blocks per cell first, then
4, then 8. Distances scale with the render distance so the rings
always start where chunks end.

This pack mixes languages on purpose. It shows how a real mod splits
work across JavaScript, Rust, Python and Kotlin — and where each
language has to stop.

## Files in the zip

```
manifest.json          name card (id lod-levels, entry main.js)
main.js                JavaScript glue: api, screens, drawing, budgets
lod_core.wasm          Rust core: in_band(), avg_top(), alloc()
python/lod_plan.py     Python planner: py_plan, py_color, py_stats
kotlin/LodPlan.kt      Kotlin planner: source only (see below)
```

The zip root holds `manifest.json`, `main.js` and `lod_core.wasm`.
Subfolders hold the Python and Kotlin files. That is the whole pack.

## Who does what

| Part | Language | Job |
|---|---|---|
| `main.js` | JavaScript | Loads the pack, opens `/lod` screens, owns the tick budget, builds meshes, draws them, stretches fog while on |
| `lod_core.wasm` | Rust | Fast maths: rounded average of a cell's heights (`avg_top`), ring band test (`in_band`) |
| `python/lod_plan.py` | Python | Plans which cells each ring covers (`py_plan`), block colours (`py_color`), one stats line (`py_stats`) |
| `kotlin/LodPlan.kt` | Kotlin | The same planner in Kotlin. Source only — it documents the shape; it is not loaded |

### JavaScript (main.js)

The glue gets the real module `api` in `activate(api)`. It registers
two screens (`lod-levels-settings`, `lod-levels-debug`), the `/lod`
chat command, tick/frame/world hooks, and a draw callback in
`renderer.extraDraws`. It reads chunk heightmaps and builds
`FORMAT.color` meshes (9 floats per vertex: position, uv, rgb, alpha).

### Rust (rust/lod_core.rs → lod_core.wasm)

Plain numbers in, plain numbers out. `avg_top(ptr, len)` returns the
rounded average of `len` signed values at `ptr` in module memory
(negative values are skipped, empty runs return -1). The glue writes
one cell's heights with `alloc()` and reads the answer back.
`in_band(x, z, cell, px, pz, inner, outer)` returns 1 when a cell sits
in a ring. No host calls happen from Rust: all JSON stays in JS/Python.

Rebuild the wasm (needs rustc with the wasm target):

```
rustc --target wasm32-unknown-unknown --crate-type cdylib -O \
  -C panic=abort -C strip=symbols rust/lod_core.rs -o lod_core.wasm
```

`tools/build-example-packs.mjs` runs that build for you when rustc is
present. Without rustc it packs the checked-in `lod_core.wasm`.

### Python (python/lod_plan.py)

Runs in Pyodide inside the page. The host writes every pack file into
the Pyodide file system and gives Python the `mc_api` shim. The glue
calls `py_plan`, `py_color` and `py_stats` with JSON text and reads
JSON text back. Python can call the game with
`mc.call_host(name, json)`; failures return `{"__error": ...}` data
instead of throwing across the bridge. This planner needs no host
calls at all — it is pure maths over data the glue passes in. Edit the
colour table in Python to recolour the distance terrain.

### Kotlin (kotlin/LodPlan.kt)

Kotlin has no runtime in the browser page, so this file is **not
loaded**. It is the same planner as Python, written in Kotlin, kept so
readers can compare languages side by side in one pack. To run it for
real, compile it to JavaScript or WebAssembly first (Kotlin/JS or a
TeaVM/GWT-style toolchain), then ship that output with a JS glue file
that exports `activate(api)`. The data shapes match
`python/lod_plan.py` on purpose: swap the planner language without
changing the glue.

## Fallbacks

- **No Pyodide** (offline): the glue plans and colours in JavaScript
  (`planCellsJs`, `fallbackColorForName`). `/lod stats` says
  `Python js fallback`.
- **No Rust core**: the glue averages heights in JavaScript
  (`avgTopJs`), the same rounded maths. `/lod stats` says
  `Rust js fallback`.

Both fallbacks are full copies, not stubs. Try `/lod off` to see the
plain game view return.

## Fog and the far plane

The game sets fog to the chunk edge and a far plane of
`max(256, renderDistanceBlocks * 2)` each frame. The mod wraps
`renderer.updateEnvironment` and `renderer.setCamera` while it is on:
fog end stretches to the far ring edge, and the projection gets a
longer far plane when the rings need it. `/lod off` restores the
original methods and the saved fog values.

## Commands

- `/lod` — settings screen
- `/lod on` / `/lod off` — turn the rings (and long fog) on or off
- `/lod clear` — rebuild the rings
- `/lod stats` — cells, triangles, uploads, Rust and Python status
- `/lod debug` — debug screen with per-ring numbers

## Keys

- `F8` is not used. Type `/lod` in chat (press `T` for chat).

## Build the download zip

From the repo root:

```
node tools/build-example-packs.mjs
```

It writes `site-wasm/examples/lod-levels.zip`. To rebuild the Rust
core first, install rustup with the wasm target; the pack builder runs
rustc when it finds it and packs the checked-in wasm otherwise.
