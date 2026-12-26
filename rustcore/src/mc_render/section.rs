//! Whole-section builder — `Mesher.buildSection` from
//! `client/js/render/mesher.js` (lines 392-491), for flat quads, ambient
//! occlusion, tint and fluids, writing the five layer buffers.
//!
//! The `lod` path is complete: like the JS it force-disables smooth lighting
//! at the caller and drops the [`crate::mc_render::scene::BlockProps::lod_skip`] plants
//! here, after their fluid has been emitted.

use core::sync::atomic::{AtomicUsize, Ordering};

use crate::mc_render::ao::{face_corners, light_of};
use crate::mc_render::fluid::render_fluid;
use crate::mc_render::mesher::{push10, BYTES_PER_VERTEX, DIR_OFFSETS, FACE_SHADE, SECTION_VOLUME};
use crate::mc_render::model::{block_model_offset, pick_model_tiled, should_render_face, tint_for};
use crate::mc_render::scene::{SectionInput, VertexSink};

/// `AO_AXES` from `client/js/render/mesher.js`.
const AO_AXES: [[[f64; 3]; 2]; 6] = [
    [[1.0, 0.0, 0.0], [0.0, 0.0, 1.0]], // down
    [[1.0, 0.0, 0.0], [0.0, 0.0, 1.0]], // up
    [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]], // north
    [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]], // south
    [[0.0, 0.0, 1.0], [0.0, 1.0, 0.0]], // west
    [[0.0, 0.0, 1.0], [0.0, 1.0, 0.0]], // east
];

/// The five destination buffers, in `Layer` order.
pub struct Outputs<'a> {
    pub bufs: [&'a mut [u8]; 5],
}

/// Vertices the last section build could not write because a caller layer
/// buffer was too small. The JS driver checks this after `k_section_build` and
/// falls back to its growing `VBuf` mesher, so a dense section shows no holes.
pub static DROPPED_VERTICES: AtomicUsize = AtomicUsize::new(0);

/// `VBuf`: appends packed vertices, ignoring writes past the end of the
/// caller's buffer and counting them in [`DROPPED_VERTICES`] (the ABI sizes
/// each buffer for the 4096-block worst case; a short buffer is a caller
/// error, not a reason to panic).
struct Sink<'a> {
    buf: &'a mut [u8],
    n: usize,
}

impl<'a> Sink<'a> {
    fn new(buf: &'a mut [u8]) -> Self {
        Self { buf, n: 0 }
    }

    fn bytes(&self) -> usize {
        self.n * BYTES_PER_VERTEX
    }
}

impl VertexSink for Sink<'_> {
    #[inline]
    fn push(&mut self, v: [f64; 11]) {
        let off = self.n * BYTES_PER_VERTEX;
        if off + BYTES_PER_VERTEX > self.buf.len() {
            DROPPED_VERTICES.fetch_add(1, Ordering::Relaxed);
            return;
        }
        push10(
            &mut self.buf[off..],
            v[0],
            v[1],
            v[2],
            v[3],
            v[4],
            v[5],
            v[6],
            v[7],
            v[8],
            v[9],
            v[10],
        );
        self.n += 1;
    }
}

/// Builds one section. Returns the byte length written to each buffer, in
/// `Layer` order.
pub fn build_section(input: &SectionInput, out: &mut Outputs) -> [usize; 5] {
    // The drop count describes this build only; reset it here so every entry
    // point (ABI, mesh service, tests) gets the same per-section contract.
    DROPPED_VERTICES.store(0, Ordering::Relaxed);
    // Detach the five buffers so each quad can pick its layer at run time.
    let mut sinks: [Sink<'_>; 5] = {
        let bufs = &mut out.bufs;
        core::array::from_fn(|i| {
            let b: &mut [u8] = core::mem::replace(&mut bufs[i], &mut [][..]);
            Sink::new(b)
        })
    };

    // 26.3 reads every corner from the world window (`faceCorners`); there is
    // no `_aoCells` / `_faceCornersCached` pair in the current mesher.
    let cells: Option<&()> = None;

    for i in 0..SECTION_VOLUME {
        let state = match input.section.get(i) {
            Some(&s) => s,
            None => break,
        };
        if state == 0 {
            continue;
        }
        let b = input.props_of(state);
        let lx_i = (i & 15) as i32;
        let lz_i = ((i >> 4) & 15) as i32;
        let ly_i = (i >> 8) as i32;
        let x = input.ox + lx_i;
        let y = input.oy + ly_i;
        let z = input.oz + lz_i;
        let (lx, ly, lz) = (f64::from(lx_i), f64::from(ly_i), f64::from(lz_i));

        // ItemBlockRenderTypes.getRenderLayer(FluidState): water is
        // translucent, lava (and anything else) solid.
        let fluid = input.fluid_of(state);
        if fluid.is_fluid {
            // Our `Mesher263` routes lava to the solid layer and water to the
            // translucent layer (visual source of truth for the live look).
            let sink_idx = if fluid.is_lava { 0 } else { 3 };
            render_fluid(input, state, x, y, z, lx, ly, lz, &mut sinks[sink_idx]);
        }
        if b.is_liquid || !b.has_model {
            continue;
        }
        // `if (this.options.lod && LOD_SKIP.has(b.name)) continue;` — after the
        // fluid, so a waterlogged plant still emits its water.
        if input.lod && b.lod_skip {
            continue;
        }

        let tile = input.tile_at(x, y, z);
        let model_index = pick_model_tiled(input, state, x, y, z, tile);
        if model_index < 0 {
            continue;
        }
        let model = match input.models.get(model_index as usize) {
            Some(m) => m,
            None => continue,
        };
        if model.quads.is_empty() {
            continue;
        }

        let offset = block_model_offset(input, state, x, y, z);
        let use_ao = input.smooth && model.ao && b.emit_light == 0;
        let fast_leaves = !input.fancy && b.is_leaves;

        let mut visible = [false; 6];
        for (d, slot) in visible.iter_mut().enumerate() {
            let o = DIR_OFFSETS[d];
            let n = input.state_at(x + o[0], y + o[1], z + o[2]);
            *slot = should_render_face(input, state, n, d);
        }
        // `this._cornerValid` / `this._tintCache`: per-block scratch.
        let mut corners = [[[0.0f64; 3]; 4]; 12];
        let mut corner_valid = [false; 12];
        let mut tint_cache: [Option<i32>; 16] = [None; 16];
        // `ownLight = this.lightAt(x, y, z)` once per block; `None` inside means
        // the JS `null` (opaque own cell).
        let mut own_light: Option<Option<u8>> = None;

        for q in &model.quads {
            if q.cull >= 0 && !visible[q.cull as usize] {
                continue;
            }
            // 26.3 `buildSection`: four drawn layers. Cutout-mipped blocks are
            // cutout (the 26.3 renderer has no separate mipped pass), so buffer
            // 1 stays unused and buffer 2 is the single cutout sink.
            let buf_idx = if q.layer <= 2 {
                // Explicit layer from our JS ModelStore bake: 0 solid,
                // 1 cutout (buffer 2 in the 26.3 five-layer order), 2 translucent.
                match q.layer {
                    0 => 0,
                    1 => if fast_leaves { 0 } else { 2 },
                    _ => 3,
                }
            } else if b.render_layer == 4 {
                4
            } else if b.translucent {
                3
            } else if q.alpha && !fast_leaves {
                2
            } else {
                0
            };

            let tint = if q.tint < 0 {
                0xff_ffff
            } else {
                let ti = q.tint as usize;
                if ti < tint_cache.len() {
                    match tint_cache[ti] {
                        Some(t) => t,
                        None => {
                            let t = tint_for(input, state, q.tint, x, y, z);
                            tint_cache[ti] = Some(t);
                            t
                        }
                    }
                } else {
                    tint_for(input, state, q.tint, x, y, z)
                }
            };
            let tr = f64::from((tint >> 16) & 255) / 255.0;
            let tg = f64::from((tint >> 8) & 255) / 255.0;
            let tb = f64::from(tint & 255) / 255.0;
            let shade = if q.shade {
                FACE_SHADE[q.dir as usize]
            } else {
                1.0
            };

            let p = &q.pos;
            let uv = &q.uv;
            // Per-quad constants (the JS caches them on the baked quad).
            let middle_v = (uv[1].min(uv[3]).min(uv[5]).min(uv[7])
                + uv[1].max(uv[3]).max(uv[5]).max(uv[7]))
                * 0.5;
            let ci = match q.dir >> 1 {
                0 => 1,
                1 => 2,
                _ => 0,
            };
            let pv = p[ci];
            let aligned = (p[3 + ci] - pv).abs() < 1e-4
                && (p[6 + ci] - pv).abs() < 1e-4
                && (p[9 + ci] - pv).abs() < 1e-4;
            let flush = aligned
                && if q.dir & 1 == 1 {
                    pv > 0.9999
                } else {
                    pv < 0.0001
                };

            if use_ao && aligned {
                let o = DIR_OFFSETS[q.dir as usize];
                let (cpx, cpy, cpz) = if flush {
                    (x + o[0], y + o[1], z + o[2])
                } else {
                    (x, y, z)
                };
                let ck = q.dir as usize * 2 + usize::from(flush);
                if !corner_valid[ck] {
                    corners[ck] = face_corners(
                        input.world,
                        input.props,
                        cells,
                        cpx,
                        cpy,
                        cpz,
                        q.dir as usize,
                        state,
                        x,
                        y,
                        z,
                        flush,
                    );
                    corner_valid[ck] = true;
                }
                let c = &corners[ck];
                let [e1, e2] = AO_AXES[q.dir as usize];
                for v in 0..4 {
                    let vx = p[v * 3];
                    let vy = p[v * 3 + 1];
                    let vz = p[v * 3 + 2];
                    let t1 = vx * e1[0] + vy * e1[1] + vz * e1[2];
                    let t2 = vx * e2[0] + vy * e2[1] + vz * e2[2];
                    let w0 = (1.0 - t1) * (1.0 - t2);
                    let w1 = t1 * (1.0 - t2);
                    let w2 = t1 * t2;
                    let w3 = (1.0 - t1) * t2;
                    let ao = c[0][0] * w0 + c[1][0] * w1 + c[2][0] * w2 + c[3][0] * w3;
                    let sky = c[0][1] * w0 + c[1][1] * w1 + c[2][1] * w2 + c[3][1] * w3;
                    let blk = c[0][2] * w0 + c[1][2] * w1 + c[2][2] * w2 + c[3][2] * w3;
                    let f = shade * ao;
                    // Our `Mesher263` writes the raw state id in the material word.
                    let _ = middle_v;
                    let anim = f64::from(state);
                    sinks[buf_idx].push([
                        lx + vx + offset.x,
                        ly + vy + offset.y,
                        lz + vz + offset.z,
                        uv[v * 2],
                        uv[v * 2 + 1],
                        tr * f,
                        tg * f,
                        tb * f,
                        sky,
                        blk,
                        anim,
                    ]);
                }
            } else {
                // ModelBlockRenderer.renderModelFlat, 26.3 rules: `lightAt` at the
                // culled neighbour when that returns a value, otherwise the
                // block's own light, otherwise the raw cell light. No emission
                // clamp on this path.
                let mut l = *own_light.get_or_insert_with(|| {
                    light_of(input.world, input.props, state, x, y, z)
                });
                if q.cull >= 0 {
                    let o = DIR_OFFSETS[q.cull as usize];
                    let (fx, fy, fz) = (x + o[0], y + o[1], z + o[2]);
                    let ns = input.state_at(fx, fy, fz);
                    if let Some(nl) = light_of(input.world, input.props, ns, fx, fy, fz) {
                        l = Some(nl);
                    }
                }
                let l = l.unwrap_or_else(|| input.light_at(x, y, z));
                let sky = f64::from(l >> 4);
                let blk = f64::from(l & 15);
                for v in 0..4 {
                    let anim = f64::from(state);
                    sinks[buf_idx].push([
                        lx + p[v * 3] + offset.x,
                        ly + p[v * 3 + 1] + offset.y,
                        lz + p[v * 3 + 2] + offset.z,
                        uv[v * 2],
                        uv[v * 2 + 1],
                        tr * shade,
                        tg * shade,
                        tb * shade,
                        sky,
                        blk,
                        anim,
                    ]);
                }
            }
        }
    }

    [
        sinks[0].bytes(),
        sinks[1].bytes(),
        sinks[2].bytes(),
        sinks[3].bytes(),
        sinks[4].bytes(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_layer_buffer_counts_dropped_vertices() {
        let mut buf = [0u8; BYTES_PER_VERTEX];
        let mut sink = Sink::new(&mut buf);
        DROPPED_VERTICES.store(0, Ordering::Relaxed);
        sink.push([1.0; 11]);
        sink.push([2.0; 11]);
        assert_eq!(sink.bytes(), BYTES_PER_VERTEX);
        assert_eq!(DROPPED_VERTICES.load(Ordering::Relaxed), 1);
    }
}
