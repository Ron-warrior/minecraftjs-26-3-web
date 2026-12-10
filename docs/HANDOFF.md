# HANDOFF — Iris shaders on WebGPU (MakeUp-UltraFast) — 2026-12-05

Read `docs/CURRENT_TASK.md` first (detailed task record), then this note.
User cleared browser storage; worlds/kv/settings are GONE from the browser
but everything needed to resume is in this zip + the notes below.

## Goal
Run Iris/OptiFine shader packs on the WebGPU backend, using
MakeUp-UltraFast as the example pack. Translator milestone DONE; phase-1
runtime (translated-WGSL single-target post chain: composite1 + final over
the vanilla scene) DONE and VERIFIED in-page 2026-12-05 (day + night shots).

## What works (all in this zip, live-verified before handoff)
- `app/js/render/iris-translate.js` — full-program GLSL→WGSL translator
  (unchanged this session; 74/74 MakeUp programs x world0/-1/1 translate).
- `app/js/render/iris-webgpu.js` — runtime: `translatePostChain`
  (bloomSources auto-detection via the `FragData x bloom_luma` idiom +
  DRAWBUFFERS map), `IrisWebGPUChain` (per-pass scene seeding, threshold
  seed blit for bloom sources, gaux3=[1,0,0,0] seed => fixed exposure 1.0,
  GL-convention flip blit), `createIrisPass`.
- `app/js/render/shader-pack.js` — async WebGPU compile
  (`ensureIrisWebGPU`), bloomSources wiring, Phase-1 warning text.
  WebGL2 final-pass + waving path untouched.
- `app/js/gfx/webgpu.js` — `withRawEncoder`, `copyColor` blit,
  COPY_SRC on render targets.
- Verified result: composite1 -> colortex1 + final -> screen, zero console
  errors, zero GPU validation errors; day shot = tone-mapped detail +
  subtle bloom; night shot = stars + moonlit snow. Reference screenshots in
  `external/iris/work/` (day-pack3.png, night-pack.png, day-vanilla.png,
  final-day.png).

## Session's two root-cause fixes (do NOT regress these)
1. Per-pass scene seeding (not "never-written"): composite1 reads AND
   writes colortex1, so it must be seeded every frame or bloom accumulates
   to a white blowout.
2. Bloom-source threshold seed: the skipped `composite` wrote
   `ct0 = scene x smoothstep(0.85,1.0,luma)*0.5`, NOT the scene. Raw seeding
   washed all detail out. Threshold blit replicates the pack formula.

## To resume after clearing storage
1. Unzip; workspace = main.pjs + app/index.html + app/ (see README.md layout; docs/ holds notes).
   `imports/` copies are read-only references, regenerable — included anyway.
2. Pack zip (permanent URL, no expiry):
   https://user.uploads.dev/file/706a97adec43e6d96674718c4ec50518.zip
   (also at `external/iris/work/makeup.zip`). In-game: shader library -> add.
3. Test world: key `iris-test`, seed 42 (recreate via
   `app/js/local/screens.js` `playWorld`), set
   `world.timeOfDay` (2000 = day, 18000 = night) right before capture.
   Player spot: (-76.5, 110, -191.5), yaw 0.6, pitch -0.45.
4. Capture: direct `canvas.toDataURL()` + `resultPath` works. NEVER
   snapshot.js (hangs on cross-origin iframe). GPU readback is unreliable
   in automation browsers; use 2D-canvas getImageData for pixel numbers.
5. Boot: game boots async (assets from Mojang CDN); poll for
   `game.assets.data.blocks` before `playWorld`. Keep page_evals small.

## Next (phase 2, NOT started)
Geometry routing through gbuffers programs, shadow pass, depthtex via
texture_depth_2d rewrite, MRT/deferred chains (multi-target passes),
block.properties entity ids, auto-exposure (currently fixed 1.0 — nights
stay dark, which still looks right), colortex/depth sizing from
shaders.properties.

## Misc notes
- Pack option defaults used: BLOOM on (config), AA_TYPE 2, DOF off.
- The shader library / worlds / settings lived in kv (IndexedDB) and are
  wiped by the user's storage clear — re-add pack + recreate world.
- `docs/operator-notes.md` Iris section is current as of 2026-12-05.
- Automation machine is throttle-noisy: trust back-to-back A/B only, keep
  evals small, world streaming can be very slow (73-400 sections).
