# Terrain RT — one mod, one scene, two renderers

The most complex example in this set. LOD distance terrain and
software ray tracing in **one** mod, built on **one shared scene** —
not two mods bolted together. It mixes four languages on purpose:
JavaScript glue, a Rust core, a Python planner, and a Kotlin planner
as source.

## Files in the zip

```
manifest.json             name card (id terrain-rt, entry main.js)
main.js                   JavaScript glue: api, screens, drawing, budgets
terrain_rt_core.wasm      Rust core: avg_top, in_band, cell_ao,
                          shadow march, combined trace_batch
python/terrain_plan.py    Python planner: plans BOTH jobs, material table
kotlin/TerrainPlan.kt     Kotlin planner: source only (see below)
```

The zip root holds `manifest.json`, `main.js` and
`terrain_rt_core.wasm`. Subfolders hold the Python and Kotlin files.

## The shared scene

```
                    camera + yaw + day fraction
                              |
              +---------------+---------------+
              |                               |
        NEAR ZONE                        FAR ZONE
        exact voxels (48x32x48)          LOD heightfield cells
        rebuilt from chunk heightmaps    rings 2 / 4 / 8 blocks per
        + block states                   cell, scaled by render dist.
              |                               |
              +---------------+---------------+
                              |
                    one sector version stamp
```

Both views come from the same source reads (chunk heightmaps plus
block states) under one sector version stamp. When the camera
crosses a sector, both resolutions rebuild — the distance mesh and
the traced picture can never disagree about the world.

## How LOD and RT depend on each other

1. **Cells turn off inside the near zone.** The voxel grid there is
   exact, so the ring inner edge starts at the zone edge. One world,
   no double drawing.
2. **Every far cell is shaded by the ray tracer's maths.** Colour =
   material albedo (shared Python table) × (sky ambient + sun
   diffuse × visibility), where visibility is a heightfield shadow
   ray marched in Rust over the very cell tops the LOD builder just
   built, plus sky-visibility AO from neighbour heights. Far
   mountains cast real shadows on far valleys in the distance mesh.
3. **The traced picture reads the combined scene.** A small window
   drawn over the game view traces rays with a primary DDA in the
   near voxels; a ray that leaves the grid continues against the far
   heightfield columns, so distant LOD mountains appear in the
   background. One reflection bounce for shiny materials (water,
   glass, ice) reflects into the same combined scene, and shadow
   rays use it too.
4. **One budget, one planner.** A single tick budget manager splits
   milliseconds between LOD cell builds and RT image rows (settings
   slider, 50/50 default). One Python planner plans both jobs from
   the same camera pose: ring cells ordered in-view first, and the
   RT row bands.

## Who does what

| Part | Language | Job |
|---|---|---|
| `main.js` | JavaScript | Loads the pack, `/terrainrt` screens and commands, owns the tick budget, builds the shared scene, draws LOD meshes and the traced picture, stretches fog while on |
| `terrain_rt_core.wasm` | Rust | Fast maths: cell averages (`avg_top`), ring test (`in_band`), cell AO (`cell_ao`), the heightfield shadow march, and `trace_batch` over the combined scene |
| `python/terrain_plan.py` | Python | Plans LOD cells (in view first) and RT row bands (`py_plan`), owns the shared material table (`py_material`), one stats line (`py_stats`) |
| `kotlin/TerrainPlan.kt` | Kotlin | The same planner in Kotlin. Source only — it documents the shape; it is not loaded |

### Rust (`rust/terrain_rt_core.rs` → `terrain_rt_core.wasm`)

Plain numbers in, plain numbers out. The glue uploads the near voxel
grid and the far heightfield into module memory and calls
`trace_batch` for a band of picture rows. `shadow_heightfield`
marches a 2D ray over cell tops toward the sun and returns lit
percent. Every Rust function has an identical JS twin in the glue
(same rounding, same march order), so either engine produces the
same picture row for row.

Rebuild the wasm (needs rustc with the wasm target):

```
rustc --target wasm32-unknown-unknown --crate-type cdylib -O \
  -C panic=abort -C strip=symbols rust/terrain_rt_core.rs \
  -o terrain_rt_core.wasm
```

Without rustc for the wasm target, the checked-in
`terrain_rt_core.wasm` in this pack still works.

### Python (`python/terrain_plan.py`)

Runs in Pyodide inside the page. The glue calls `py_plan`,
`py_material` and `py_stats` with JSON text and reads JSON text
back. Python plans BOTH jobs from one camera pose, owns the shared
material table (albedo + reflectivity, so a block looks the same far
away as up close), and computes the one sun direction both engines
use. Python can call the game with `mc.call_host(name, json)`;
failures return `{"__error": ...}` data instead of throwing. This
planner needs no host calls — it is pure maths over data the glue
passes in. Edit the material table in Python to recolour and
re-shine the world.

### Kotlin (`kotlin/TerrainPlan.kt`)

Kotlin has no runtime in the browser page, so this file is **not
loaded**. It is the same planner as Python, written in Kotlin,
kept so readers can compare languages side by side in one pack. To
run it for real, compile it to JavaScript or WebAssembly first
(Kotlin/JS or a TeaVM/GWT-style toolchain), then ship that output
with a JS glue file that exports `activate(api)`. The data shapes
match `python/terrain_plan.py` on purpose: swap the planner
language without changing the glue.

## Fallbacks

- **No Pyodide** (offline): the glue plans, shades the sun, and
  colours in JavaScript (same ordering maths, same material table).
  `/terrainrt stats` says `Python js fallback`.
- **No Rust core**: the glue averages, shadows, AO-shades and traces
  in JavaScript with identical maths. `/terrainrt stats` says
  `Rust js fallback`.

Both fallbacks are full copies, not stubs. Try `/terrainrt off` to
see the plain game view return.

## Fog and the far plane

The game sets fog to the chunk edge and a far plane of
`max(256, renderDistanceBlocks * 2)` each frame. The mod wraps
`renderer.updateEnvironment` and `renderer.setCamera` while it is
on: fog end stretches to the far ring edge, and the projection gets
a longer far plane when the rings need it. `/terrainrt off`
restores the original methods and the saved fog values.

## Commands

- `/terrainrt` — settings screen
- `/terrainrt on` / `/terrainrt off` — turn the whole mod on or off
- `/terrainrt clear` — rebuild the shared scene
- `/terrainrt stats` — cells, triangles, rays, shadow hits, Rust and Python status
- `/terrainrt debug` — debug screen with budget split and per-ring numbers

`/trt` works as a short alias for `/terrainrt`.

## Settings worth knowing

- **Budget split** — percent of each tick for LOD builds vs traced
  rows. Leftover budget rolls over, so neither job stalls.
- **Near zone size** — the exact voxel box around the camera. Bigger
  means sharper reflections and shadows nearby, at more cost.
- **Shadows / bounces** — shadow rays and the reflection bounce can
  be turned off for speed.
- **Traced picture (PiP)** — the small traced window in the corner
  of the view.

## Rebuild the Rust core

Install rustc with the `wasm32-unknown-unknown` target. Then run the
rustc command above. Without rustc for the wasm target, the
checked-in `terrain_rt_core.wasm` in this pack still works.
