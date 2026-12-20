# CURRENT_TASK — Iris shaders on WebGPU, MakeUp-UltraFast example pack

> Historical record (2026-12-05): this file covers the Iris shader phase-1
> task only. For the current tree state and open gaps see
> `docs/parity-audit-26.3.md` and the audit section of `docs/operator-notes.md`.

User: run Iris/OptiFine shader packs on the WebGPU backend (redirected from
Complementary to MakeUp-UltraFast as the example pack). Translator milestone
is DONE; phase-1 runtime (translated-WGSL single-target post chain:
composite1 + final over the vanilla scene) is DONE and VERIFIED in-page
2026-12-05.

## Status: VERIFIED in-page (world0, seed-42 world `iris-test`)
- Running: composite1 -> colortex1, final -> screen. 22 stages skipped with
  reasons (geometry/shadow/MRT/depth — phase-2 work). Zero console errors,
  zero GPU validation errors, zero gpuWarnings.
- Day shot (timeOfDay 2000): tone-mapped snow/forest/ocean detail, subtle
  bloom. Night shot (18000): stars, moonlit snow, dark tree silhouette.
  Files were in `external/iris/work/` (gitignored; re-download the pack if
  missing). The pack is MakeUp-UltraFast (MakeUpUltraFast-master).

## Key fixes this session (all in workspace, all live-verified)
1. Per-pass scene seeding (iris-webgpu.js run()): any colortex input with no
   EARLIER running pass writing it is seeded with the scene each frame.
   The old "never-written" rule left composite1's self-read-write ct1
   unseeded -> bloom accumulated across frames -> white blowout.
2. Bloom-source threshold seed: the skipped composite wrote
   ct0 = scene x bloom_luma (smoothstep(0.85,1.0,luma)*0.5), NOT the scene.
   translatePostChain detects the FragData x bloom_luma idiom (+DRAWBUFFERS
   map, BLOOM on) -> bloomSources=['colortex0']; the chain seeds it with a
   threshold blit (blitThreshold, Rec.709 luma, exposure uniform, fixed 1.0).
   Raw seeding washed all detail out (verified before/after screenshots).
3. gaux3 seeded [1,0,0,0] at alloc -> final-vertex exposure = 1.0.
4. GL-convention flip blit (scene rows top-down, Iris texcoords bottom-up).
5. COPY_SRC on render targets + chain targets (snapshot copies).
6. uncapturederror listener era: an invalid WGSL debug shader once froze
   presentation (fixed: var<uniform>); not a live issue.

## Known Phase-1 limits (in the in-game warning text)
- Single-target post stages only; no geometry routing, no shadow pass, no
  depthtex/SSR, no MRT/deferred chains, no block.properties entity ids.
- Fixed exposure 1.0 (pack formula: exp(-L)*3.03+0.6 smoothed — needs the
  deferred luminance write; nights get boosted in the real pack, ours stay
  dark, which still looks right).
- colortex/depth target sizing from shaders.properties not done.

## Capture methodology (automation browser)
- Direct canvas.toDataURL() + resultPath works for the WebGPU canvas.
  NEVER snapshot.js (hangs on cross-origin asset iframe).
- GPU readback (copyTextureToBuffer/mapAsync) is unreliable here; for pixel
  numbers draw the dataURL into a 2D canvas in-page + getImageData.
- toDataURL brightness vs getImageData discrepancy seen once (stale canvas
  from an invalid-pass era?) — cross-check numbers when in doubt.
- Keep page_evals small; combined edit+teleport+capture evals can wedge.
- Test world: playWorld via app/js/local/screens.js, key 'iris-test',
  seed 42; set world.timeOfDay right before capture (time advances fast).

## Files that matter
- app/js/render/iris-webgpu.js — translatePostChain (bloomSources
  detection), IrisWebGPUChain (flip/threshold seeds, per-pass seeding,
  exposureEst, threshPipe destroy), createIrisPass.
- app/js/render/shader-pack.js — ensureIrisWebGPU (bloomSources wire),
  Phase-1 warning text. WebGL2 path untouched.
- app/js/gfx/webgpu.js — withRawEncoder, copyColor, COPY_SRC.
- app/js/render/iris-translate.js — unified translator (unchanged this
  session; extractDrawBuffers reused for bloom detection).
- docs/operator-notes.md Iris section current (verified 2026-12-05).
- Pack and screenshots lived in `external/iris/work/` (gitignored).

## Next (phase 2, NOT started)
Geometry routing (gbuffers), shadow pass, depthtex via texture_depth_2d
rewrite, MRT/deferred chains, block.properties entity ids, auto-exposure,
colortex/depth sizing from shaders.properties.
