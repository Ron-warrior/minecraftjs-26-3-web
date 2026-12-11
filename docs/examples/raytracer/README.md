# Raytracer example mod

Pure software ray tracing of the voxel world around you, in one zip
pack with four languages. A small picture-in-picture view in the
corner of the screen shows what the tracer sees: sun-lit and shaded
faces, cast shadows, sky where rays miss, and one reflection bounce
on water, glass and ice.

Download `raytracer.zip`, then use **Import Module** on the Modules
screen to install it. Start a world. The view appears in the
bottom-right corner. Type `/rt` in chat for settings.

Files in the zip:

```
manifest.json          name card (id raytracer, entry main.js)
main.js                JavaScript glue
rt_core.wasm           Rust core
python/rt_plan.py      Python planner
kotlin/RtPlan.kt       Kotlin planner (source only)
```

## Who does what

| Language | File | Job |
|---|---|---|
| JavaScript | `main.js` | The glue. Copies the blocks around the player into a small grid, traces rays with a per-frame time budget, builds the picture progressively, and draws it in the corner. Owns the screens and chat commands. |
| Rust | `rust/rt_core.rs` → `rt_core.wasm` | Fast ray walking. Voxel traversal over the grid, sun shading, one shadow ray per hit, one reflection bounce on shiny materials. Numbers in, colours out. |
| Python | `python/rt_plan.py` | The planner. `py_sun` gives the sun direction and exposure from the world clock. `py_plan` sizes the row bands for the frame budget. `py_material` holds the block material table. `py_stats` writes one status line. Runs in Pyodide, talks JSON. |
| Kotlin | `kotlin/RtPlan.kt` | The same planner in Kotlin: sun, bands, materials, status line. Kotlin has no runtime in the browser page, so this file is **not loaded**. It is source you can compare and compile later. |

Cross-language rules in this pack:

- JavaScript calls Rust with plain numbers: the grid and ray arrays
  are written into the core memory, colour triples come back.
- JavaScript calls Python with JSON text and reads JSON text back.
- Python calls the game with `mc.call_host(name, json)`. A failed
  call returns `{"__error": ...}`. It never throws across the bridge.
- If the Rust core cannot start, the glue traces the same rays with
  the same maths in JavaScript. If Pyodide cannot load, the glue
  plans in JavaScript. Both fallbacks are full copies, not stubs.
  The debug screen says which path ran.

## The traced view

- One jittered ray per pixel. Pixels accumulate over frames, so the
  view sharpens while you stand still and resets when you move.
- The grid copy is 56 × 36 × 56 blocks by default (40 × 28 × 40 on
  the small preset). It rebuilds in slices across frames, and again
  when you walk more than 8 blocks from its centre.
- Glass, water and leaves trace as solid cubes, a deliberate
  simplification to keep rays fast.
- Shadows come from one extra ray per hit toward the sun. Water,
  glass and ice bounce one reflected ray.

## Commands

Type in chat:

- `/rt` — settings screen
- `/rt on` / `/rt off` — turn tracing on or off
- `/rt view pip` / `/rt view off` — show or hide the corner view
- `/rt rebuild` — copy a fresh grid now
- `/rt stats` — rays, hits, shadows, frame time, Rust and Python status
- `/rt debug` — debug screen
- `/rt help` — list commands

Settings (image width, frame budget, grid size, shadows,
reflections, picture view) live in the settings screen and save to
the browser.

## Rebuild the Rust core

Install rustc with the `wasm32-unknown-unknown` target. Then run:

```
rustc --target wasm32-unknown-unknown --crate-type cdylib \
  -O -C panic=abort -C strip=symbols \
  rust/rt_core.rs -o rt_core.wasm
```

Without rustc for the wasm target, the checked-in `rt_core.wasm`
in this pack still works.

## Kotlin notes

Kotlin is source only. To run it, compile it to JavaScript or
WebAssembly first (Kotlin/JS or a similar tool), then ship that
output in a zip pack with a glue file. The data shapes in
`RtPlan.kt` match `python/rt_plan.py` on purpose, so the planner
language can be swapped without changing the glue.
