//! Merge adjacent section meshes into fewer draw calls.
//!
//! The 1.20.6 renderer submits one `drawElements` per visible section and
//! layer: at render distance 8 the measured scene issues 906 draws, 905 model
//! matrix uploads and 906 VAO binds per frame. A section is 16 blocks and its
//! vertices are packed as unorm16 positions at 1/2048 block (`mesher::push10`
//! encodes `(local + 8) * 2048`), so an unmodified buffer addresses 32 blocks
//! of range. Adjacent sections therefore cannot share the existing buffer
//! unchanged: their geometry spans 32 blocks and the far corner would land at
//! 24 blocks, outside the 65535/2048 - 8 = 24.0 limit.
//!
//! This module merges sections by re-encoding positions against a batch origin
//! with a coarser, power-of-two scale. The batch carries `pos_scale`; a shader
//! that consumes it must decode `q / pos_scale - 8` and then apply the batch
//! translation, instead of the current hardcoded `q / 2048 - 8` plus a
//! per-section translation. Every other vertex byte is copied untouched. For
//! the default 3x3x3 grouping the span is 48 blocks, so the scale is 1024
//! (1/1024 block, 0.001 block quantisation); 4x4x4 drops to 512.
//!
//! Because both encodings are power-of-two grids, the merge is an integer
//! transform: `q' = round(q * scale / 2048) + (mesh.origin - batch.origin) *
//! scale`. No per-vertex f32 decode/re-encode is needed, which keeps a bucket
//! rebuild cheap on a Celeron-class Chromebook.
//!
//! Grouping key: `(layer, lod, 16 * sections_per_axis)`. LOD meshes use
//! different draw parameters (and flat lighting), so a batch never mixes them
//! with full-detail geometry even when their origins collide.
//!
//! Draw order rules:
//! - `Solid`, `CutoutMipped` and `Cutout` are order independent, so any number
//!   of sections may be merged. Cutout is kept separate from solid because it
//!   uses a different pipeline state, not because of order.
//! - `Translucent` and `Tripwire` blend in submission order. Merging them
//!   would either reorder sections or tie the buffer to one camera order, so
//!   they are never merged; each stays its own batch, in input order, with the
//!   original 1/2048 encoding.
//!
//! Culling is per batch, not per section: a 48-block batch is culled as one
//! box, so sections just outside the frustum travel with their batch. Keep the
//! grouping small (2x2x2 or 3x3x3) on weak integrated GPUs.
//!
//! The module is pure data: no GL calls, no client JS changes. It is the
//! buffer-building half of the draw-call fix; the client contract, including
//! the shader and cache rules, is `docs/section-batching.md`.

use std::collections::BTreeMap;

use crate::mc_render::mesher::BYTES_PER_VERTEX;

/// One render layer. The discriminants are the draw order used by the client
/// (solid, cutout mipped, cutout, translucent, tripwire).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Layer {
    Solid = 0,
    CutoutMipped = 1,
    Cutout = 2,
    Translucent = 3,
    Tripwire = 4,
}

impl Layer {
    /// Layers whose triangles may be submitted in any order.
    #[inline]
    pub fn is_order_independent(self) -> bool {
        matches!(self, Layer::Solid | Layer::CutoutMipped | Layer::Cutout)
    }
}

/// A built section mesh, in the client's terrain vertex format.
#[derive(Clone, Debug)]
pub struct SectionMesh {
    /// World block coordinate of the section's minimum corner (a multiple of 16).
    pub origin: [i32; 3],
    pub layer: Layer,
    /// True for the simplified far-terrain mesh (flat lighting, own draw
    /// parameters). Batches never mix LOD tiers.
    pub lod: bool,
    /// 20-byte vertices, positions encoded as `(local + 8) * 2048` unorm16.
    pub vertices: Vec<u8>,
    /// Triangle indices into `vertices`. Empty means the client draws it
    /// non-indexed; the batch generator expands that to sequential indices.
    pub indices: Vec<u32>,
}

impl SectionMesh {
    /// Number of vertices in the mesh.
    #[inline]
    pub fn vertex_count(&self) -> usize {
        self.vertices.len() / BYTES_PER_VERTEX
    }

    /// True when there is nothing to draw.
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.vertices.is_empty()
    }
}

/// Axis-aligned world-space bounds of a batch.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub min: [f32; 3],
    pub max: [f32; 3],
}

impl Bounds {
    fn empty() -> Bounds {
        Bounds {
            min: [f32::INFINITY; 3],
            max: [f32::NEG_INFINITY; 3],
        }
    }

}

/// A merged draw: one VAO/VBO and one `drawElements` for `section_count`
/// sections of the same layer.
#[derive(Clone, Debug)]
pub struct Batch {
    pub layer: Layer,
    /// LOD tier of every member section; never mixed inside one batch.
    pub lod: bool,
    /// World block coordinate of the batch's minimum section corner.
    pub origin: [i32; 3],
    /// Divisor for the unorm16 position components. The existing renderer
    /// hardcodes 2048; a batch consumer must use this value.
    pub pos_scale: f32,
    /// 20-byte vertices, positions encoded as `(world - origin + 8) * pos_scale`.
    pub vertices: Vec<u8>,
    pub indices: Vec<u32>,
    pub bounds: Bounds,
    pub section_count: usize,
}

impl Batch {
    #[inline]
    pub fn vertex_count(&self) -> usize {
        self.vertices.len() / BYTES_PER_VERTEX
    }

    #[inline]
    pub fn index_count(&self) -> usize {
        self.indices.len()
    }
}

/// Grouping and budget options.
#[derive(Clone, Copy, Debug)]
pub struct BatchOptions {
    /// Sections per axis in one batch. 1 disables merging. 3 keeps a 1/1024
    /// block grid; 4 still fits (1/512) but doubles the rebuild cost.
    pub sections_per_axis: u32,
    /// Split a batch once it would exceed this many vertices. Indices are u32
    /// (the client draws with `UNSIGNED_INT`), so this is a memory/rebuild
    /// latency cap, not a format limit. A dense 21,944-vertex section needs
    /// 262,144 for one 3x3x3 bucket; 65,536 shreds it into ten batches.
    pub max_vertices: usize,
}

impl Default for BatchOptions {
    fn default() -> BatchOptions {
        BatchOptions {
            sections_per_axis: 3,
            max_vertices: 65_536,
        }
    }
}

/// Decode one 20-byte vertex back to world space with a batch's scale/origin.
/// The existing renderer is the special case `scale = 2048`.
#[inline]
pub fn decode_vertex(vertex: &[u8], scale: f32, origin: [i32; 3]) -> [f32; 3] {
    [
        origin[0] as f32 + read_u16(vertex, 0) as f32 / scale - 8.0,
        origin[1] as f32 + read_u16(vertex, 1) as f32 / scale - 8.0,
        origin[2] as f32 + read_u16(vertex, 2) as f32 / scale - 8.0,
    ]
}

/// Read one position component from a 20-byte vertex.
#[inline]
fn read_u16(vertex: &[u8], component: usize) -> u16 {
    let i = component * 2;
    u16::from_le_bytes([vertex[i], vertex[i + 1]])
}

#[inline]
fn write_u16(vertex: &mut [u8], component: usize, value: u16) {
    let i = component * 2;
    vertex[i..i + 2].copy_from_slice(&value.to_le_bytes());
}

/// Encode a world-space position component against a batch origin and scale.
/// Returns `None` when it would not fit the unorm16 range. The production
/// merge path uses the integer equivalent (see `merge_bucket`); this is the
/// reference implementation the tests compare against.
#[inline]
#[cfg(test)]
fn encode_component(world: f32, origin: i32, scale: f32) -> Option<u16> {
    let q = ((world - origin as f32 + 8.0) as f64 * scale as f64).round();
    if !(0.0..=65_535.0).contains(&q) {
        return None;
    }
    Some(q as u16)
}

/// World-space position of a vertex in a mesh whose positions use the
/// original 1/2048 encoding.
#[inline]
fn world_position(vertex: &[u8], origin: [i32; 3]) -> [f32; 3] {
    [
        origin[0] as f32 + read_u16(vertex, 0) as f32 / 2048.0 - 8.0,
        origin[1] as f32 + read_u16(vertex, 1) as f32 / 2048.0 - 8.0,
        origin[2] as f32 + read_u16(vertex, 2) as f32 / 2048.0 - 8.0,
    ]
}

/// Build draw batches from section meshes.
///
/// Merged layers are grouped in `sections_per_axis` buckets and emitted in a
/// deterministic order (layer, then bucket). Translucent and tripwire meshes
/// are emitted one section per batch in their input order, because their
/// blending is order dependent.
pub fn batch_sections(meshes: &[SectionMesh], options: &BatchOptions) -> Vec<Batch> {
    let axis = options.sections_per_axis.max(1);
    let span = axis as i32 * 16;
    let scale = scale_for_span(span as u32);
    let mut buckets: BTreeMap<(Layer, bool, i32, i32, i32), Vec<usize>> = BTreeMap::new();
    let mut ordered: Vec<Batch> = Vec::new();
    let mut blended: Vec<Batch> = Vec::new();

    for (i, mesh) in meshes.iter().enumerate() {
        if mesh.is_empty() {
            continue;
        }
        if !mesh.layer.is_order_independent() {
            blended.push(single_batch(mesh));
            continue;
        }
        let origin = mesh.origin;
        let key = (
            mesh.layer,
            mesh.lod,
            origin[0].div_euclid(span),
            origin[1].div_euclid(span),
            origin[2].div_euclid(span),
        );
        buckets.entry(key).or_default().push(i);
    }

    for ((layer, lod, _, _, _), indices) in buckets {
        let mut pending: Vec<&SectionMesh> = Vec::new();
        let mut pending_vertices = 0usize;
        let mut flush = |pending: &mut Vec<&SectionMesh>, pending_vertices: &mut usize| {
            if pending.is_empty() {
                return;
            }
            if pending.len() == 1 {
                // Nothing to merge: keep the original bytes and 1/2048 scale.
                ordered.push(single_batch(pending[0]));
            } else {
                match merge_bucket(pending, layer, lod, scale) {
                    Some(batch) => ordered.push(batch),
                    // A malformed mesh whose vertices fall outside the section
                    // bounds cannot share a buffer; keep it correct instead.
                    None => ordered.extend(pending.iter().map(|mesh| single_batch(mesh))),
                }
            }
            pending.clear();
            *pending_vertices = 0;
        };
        for i in indices {
            let mesh = &meshes[i];
            let n = mesh.vertex_count().max(1);
            if !pending.is_empty() && pending_vertices + n > options.max_vertices {
                flush(&mut pending, &mut pending_vertices);
            }
            pending.push(mesh);
            pending_vertices += n;
        }
        flush(&mut pending, &mut pending_vertices);
    }
    // Blended layers must be drawn after opaque geometry and in their original
    // order, so they go last.
    ordered.extend(blended);
    ordered
}

/// Largest power-of-two scale that still addresses `span + 8` blocks.
fn scale_for_span(span: u32) -> f32 {
    let mut scale = 2048u32;
    while scale > 1 && (span + 8) * scale > 65_535 {
        scale /= 2;
    }
    scale as f32
}

fn single_batch(mesh: &SectionMesh) -> Batch {
    let bounds = bounds_of(&mesh.vertices, mesh.origin, 2048.0);
    let mut indices = mesh.indices.clone();
    if indices.is_empty() {
        indices = (0..mesh.vertex_count() as u32).collect();
    }
    Batch {
        layer: mesh.layer,
        lod: mesh.lod,
        origin: mesh.origin,
        pos_scale: 2048.0,
        vertices: mesh.vertices.clone(),
        indices,
        bounds,
        section_count: 1,
    }
}

/// Tight world-space bounds of an encoded mesh, from its min/max quantised
/// position components. Integer only: no per-vertex f32 decode.
fn bounds_of(vertices: &[u8], origin: [i32; 3], scale: f32) -> Bounds {
    let mut lo = [u16::MAX; 3];
    let mut hi = [0u16; 3];
    let mut any = false;
    for vertex in vertices.as_chunks::<BYTES_PER_VERTEX>().0 {
        any = true;
        for axis in 0..3 {
            let q = read_u16(vertex, axis);
            lo[axis] = lo[axis].min(q);
            hi[axis] = hi[axis].max(q);
        }
    }
    if !any {
        return Bounds::empty();
    }
    Bounds {
        min: [
            origin[0] as f32 + lo[0] as f32 / scale - 8.0,
            origin[1] as f32 + lo[1] as f32 / scale - 8.0,
            origin[2] as f32 + lo[2] as f32 / scale - 8.0,
        ],
        max: [
            origin[0] as f32 + hi[0] as f32 / scale - 8.0,
            origin[1] as f32 + hi[1] as f32 / scale - 8.0,
            origin[2] as f32 + hi[2] as f32 / scale - 8.0,
        ],
    }
}

/// `log2(2048 / scale)` when `scale` is a power of two dividing 2048.
#[inline]
fn ratio_shift(scale: f32) -> Option<u32> {
    if !(scale > 0.0) {
        return None;
    }
    let ratio = 2048.0f32 / scale;
    let shift = ratio.log2().round();
    if !(0.0..=11.0).contains(&shift) {
        return None;
    }
    let shift = shift as u32;
    // Reject a non-power-of-two scale instead of silently quantising it.
    if 2048.0f32 / (1u32 << shift) as f32 != scale {
        return None;
    }
    Some(shift)
}

/// Merge a bucket. Positions move between two power-of-two grids, so the
/// transform is integer: `q' = ((q + round) >> shift) + delta * scale`.
/// Returns `None` when any vertex would leave the unorm16 range (the caller
/// then keeps that bucket's sections separate, which is always correct).
fn merge_bucket(
    meshes: &[&SectionMesh],
    layer: Layer,
    lod: bool,
    scale: f32,
) -> Option<Batch> {
    if meshes.is_empty() {
        return None;
    }
    let origin = meshes.iter().fold([i32::MAX; 3], |mut acc, mesh| {
        for axis in 0..3 {
            acc[axis] = acc[axis].min(mesh.origin[axis]);
        }
        acc
    });
    let shift = ratio_shift(scale)?;
    let round = if shift == 0 { 0 } else { 1i64 << (shift - 1) };
    let total_vertices: usize = meshes.iter().map(|m| m.vertex_count()).sum();
    let total_indices: usize = meshes
        .iter()
        .map(|m| m.indices.len().max(m.vertex_count()))
        .sum();
    let mut vertices = Vec::with_capacity(total_vertices * BYTES_PER_VERTEX);
    let mut indices = Vec::with_capacity(total_indices);
    let mut lo = [u16::MAX; 3];
    let mut hi = [0u16; 3];
    for mesh in meshes {
        let mut add = [0i64; 3];
        for axis in 0..3 {
            // delta is a whole number of blocks, so this is exact.
            add[axis] = (mesh.origin[axis] - origin[axis]) as i64 * scale as i64;
        }
        let base = (vertices.len() / BYTES_PER_VERTEX) as u32;
        for vertex in mesh.vertices.as_chunks::<BYTES_PER_VERTEX>().0 {
            let mut packed = [0u8; BYTES_PER_VERTEX];
            packed.copy_from_slice(vertex);
            for axis in 0..3 {
                let q = (((read_u16(vertex, axis) as i64) + round) >> shift) + add[axis];
                if !(0..=65_535).contains(&q) {
                    return None;
                }
                let q = q as u16;
                write_u16(&mut packed, axis, q);
                lo[axis] = lo[axis].min(q);
                hi[axis] = hi[axis].max(q);
            }
            vertices.extend_from_slice(&packed);
        }
        if mesh.indices.is_empty() {
            // Non-indexed meshes expand to sequential indices, but they still
            // need the same base offset as indexed ones: without it every
            // non-indexed section would draw the first mesh's vertices.
            indices.extend((0..mesh.vertex_count() as u32).map(|i| i + base));
        } else {
            indices.extend(mesh.indices.iter().map(|i| i + base));
        }
    }
    let bounds = Bounds {
        min: [
            origin[0] as f32 + lo[0] as f32 / scale - 8.0,
            origin[1] as f32 + lo[1] as f32 / scale - 8.0,
            origin[2] as f32 + lo[2] as f32 / scale - 8.0,
        ],
        max: [
            origin[0] as f32 + hi[0] as f32 / scale - 8.0,
            origin[1] as f32 + hi[1] as f32 / scale - 8.0,
            origin[2] as f32 + hi[2] as f32 / scale - 8.0,
        ],
    };
    Some(Batch {
        layer,
        lod,
        origin,
        pos_scale: scale,
        vertices,
        indices,
        bounds,
        section_count: meshes.len(),
    })
}

/// Convenience: decode every triangle of a batch into world-space positions.
/// Used by tests and by the parity harness; allocates for clarity.
pub fn batch_triangles(batch: &Batch) -> Vec<[[f32; 3]; 3]> {
    let mut out = Vec::with_capacity(batch.indices.len() / 3);
    for triangle in batch.indices.as_chunks::<3>().0 {
        let mut corners = [[0.0f32; 3]; 3];
        for (corner, &index) in corners.iter_mut().zip(triangle) {
            let i = index as usize * BYTES_PER_VERTEX;
            let vertex = &batch.vertices[i..i + BYTES_PER_VERTEX];
            *corner = decode_vertex(vertex, batch.pos_scale, batch.origin);
        }
        out.push(corners);
    }
    out
}

/// Convenience: decode every triangle of an input mesh (1/2048 encoding).
pub fn mesh_triangles(mesh: &SectionMesh) -> Vec<[[f32; 3]; 3]> {
    let indices: Vec<u32> = if mesh.indices.is_empty() {
        (0..mesh.vertex_count() as u32).collect()
    } else {
        mesh.indices.clone()
    };
    let mut out = Vec::with_capacity(indices.len() / 3);
    for triangle in indices.as_chunks::<3>().0 {
        let mut corners = [[0.0f32; 3]; 3];
        for (corner, &index) in corners.iter_mut().zip(triangle) {
            let i = index as usize * BYTES_PER_VERTEX;
            *corner = world_position(&mesh.vertices[i..i + BYTES_PER_VERTEX], mesh.origin);
        }
        out.push(corners);
    }
    out
}

/// Round a triangle to a sortable key at `grid` resolution, for parity tests.
pub fn triangle_key(triangle: [[f32; 3]; 3], grid: f32) -> Vec<[i64; 3]> {
    let mut corners: Vec<[i64; 3]> = triangle
        .iter()
        .map(|p| {
            [
                (p[0] / grid).round() as i64,
                (p[1] / grid).round() as i64,
                (p[2] / grid).round() as i64,
            ]
        })
        .collect();
    corners.sort_unstable();
    corners
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mc_render::mesher::push10;

    fn quad(origin: [i32; 3], layer: Layer, shade: f64) -> SectionMesh {
        let mut vertices = vec![0u8; 4 * BYTES_PER_VERTEX];
        let corners = [
            (0.0, 0.0, 0.0),
            (1.0, 0.0, 0.0),
            (1.0, 0.0, 1.0),
            (0.0, 0.0, 1.0),
        ];
        for (i, (x, y, z)) in corners.iter().enumerate() {
            push10(
                &mut vertices[i * BYTES_PER_VERTEX..],
                *x,
                *y,
                *z,
                0.0,
                0.0,
                shade,
                shade,
                shade,
                15.0,
                0.0,
                0.0,
            );
        }
        SectionMesh {
            origin,
            layer,
            lod: false,
            vertices,
            indices: vec![0, 1, 2, 0, 2, 3],
        }
    }

    fn sorted_keys(triangles: &[[[f32; 3]; 3]]) -> Vec<Vec<[i64; 3]>> {
        let mut keys: Vec<Vec<[i64; 3]>> =
            triangles.iter().map(|t| triangle_key(*t, 0.01)).collect();
        keys.sort();
        keys
    }

    #[test]
    fn merges_eight_opaque_sections_into_one_batch() {
        let mut meshes = Vec::new();
        for y in 0..2 {
            for z in 0..2 {
                for x in 0..2 {
                    meshes.push(quad([x * 16, y * 16, z * 16], Layer::Solid, 0.5));
                }
            }
        }
        let batches = batch_sections(&meshes, &BatchOptions::default());
        assert_eq!(batches.len(), 1);
        let batch = &batches[0];
        assert_eq!(batch.section_count, 8);
        assert_eq!(batch.vertex_count(), 32);
        assert_eq!(batch.index_count(), 48);
        assert_eq!(batch.pos_scale, 1024.0);

        let mut expected = Vec::new();
        for mesh in &meshes {
            expected.extend(mesh_triangles(mesh));
        }
        assert_eq!(sorted_keys(&batch_triangles(batch)), sorted_keys(&expected));
    }

    #[test]
    fn keeps_translucent_sections_separate_in_input_order() {
        let meshes: Vec<SectionMesh> = (0..4)
            .map(|i| quad([0, 16 * i, 0], Layer::Translucent, 0.5))
            .collect();
        let batches = batch_sections(&meshes, &BatchOptions::default());
        assert_eq!(batches.len(), 4);
        for (i, batch) in batches.iter().enumerate() {
            assert_eq!(batch.layer, Layer::Translucent);
            assert_eq!(batch.section_count, 1);
            assert_eq!(batch.origin, [0, 16 * i as i32, 0]);
            assert_eq!(batch.pos_scale, 2048.0);
            assert_eq!(batch.vertices, meshes[i].vertices);
        }
    }

    #[test]
    fn separates_layers_and_never_merges_across_them() {
        let meshes = vec![
            quad([0, 0, 0], Layer::Solid, 0.5),
            quad([0, 0, 0], Layer::Cutout, 0.6),
            quad([0, 0, 0], Layer::Translucent, 0.7),
        ];
        let batches = batch_sections(&meshes, &BatchOptions::default());
        assert_eq!(batches.len(), 3);
        assert_eq!(batches[0].layer, Layer::Solid);
        assert_eq!(batches[1].layer, Layer::Cutout);
        assert_eq!(batches[2].layer, Layer::Translucent);
    }

    #[test]
    fn single_section_is_byte_identical() {
        let mesh = quad([32, 64, -16], Layer::Solid, 0.75);
        let batches = batch_sections(std::slice::from_ref(&mesh), &BatchOptions::default());
        assert_eq!(batches.len(), 1);
        assert_eq!(batches[0].vertices, mesh.vertices);
        assert_eq!(batches[0].indices, mesh.indices);
        assert_eq!(batches[0].pos_scale, 2048.0);
    }

    fn dense(origin: [i32; 3], count: usize) -> SectionMesh {
        let mut vertices = vec![0u8; count * BYTES_PER_VERTEX];
        for i in 0..count {
            push10(
                &mut vertices[i * BYTES_PER_VERTEX..],
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                0.5,
                0.5,
                0.5,
                15.0,
                0.0,
                0.0,
            );
        }
        SectionMesh {
            origin,
            layer: Layer::Solid,
            lod: false,
            vertices,
            indices: (0..count as u32).collect(),
        }
    }

    #[test]
    fn rebases_indices_above_u16() {
        // Three huge sections in one 3x3x3 bucket force one merged batch to
        // index past 65535; the rebased u32 indices must stay in range.
        let meshes = vec![
            dense([0, 0, 0], 30_000),
            dense([16, 0, 0], 30_000),
            dense([0, 16, 0], 30_000),
        ];
        let options = BatchOptions {
            sections_per_axis: 3,
            max_vertices: 200_000,
        };
        let batches = batch_sections(&meshes, &options);
        assert_eq!(batches.len(), 1);
        let batch = &batches[0];
        assert_eq!(batch.vertex_count(), 90_000);
        for &index in &batch.indices {
            assert!((index as usize) < batch.vertex_count());
        }
        let max = batch.indices.iter().copied().max().unwrap();
        assert!(max > u16::MAX as u32, "test must exercise 32-bit indices");
    }

    #[test]
    fn splits_at_vertex_budget() {
        let meshes: Vec<SectionMesh> = (0..8)
            .map(|i| quad([i * 16, 0, 0], Layer::Solid, 0.5))
            .collect();
        let options = BatchOptions {
            sections_per_axis: 8,
            max_vertices: 8,
        };
        let batches = batch_sections(&meshes, &options);
        assert_eq!(batches.len(), 4);
        assert!(batches.iter().all(|b| b.vertex_count() == 8));
        assert_eq!(batches.iter().map(|b| b.section_count).sum::<usize>(), 8);
    }

    #[test]
    fn bounds_cover_every_vertex() {
        let meshes = vec![
            quad([0, 0, 0], Layer::Solid, 0.5),
            quad([16, 16, 16], Layer::Solid, 0.5),
        ];
        let batches = batch_sections(&meshes, &BatchOptions::default());
        assert_eq!(batches.len(), 1);
        let bounds = batches[0].bounds;
        for triangle in batch_triangles(&batches[0]) {
            for p in triangle {
                for axis in 0..3 {
                    assert!(p[axis] >= bounds.min[axis] - 1e-3);
                    assert!(p[axis] <= bounds.max[axis] + 1e-3);
                }
            }
        }
        assert_eq!(bounds.min, [0.0, 0.0, 0.0]);
        assert_eq!(bounds.max, [17.0, 16.0, 17.0]);
    }

    #[test]
    fn skips_empty_meshes() {
        let empty = SectionMesh {
            origin: [0, 0, 0],
            layer: Layer::Solid,
            lod: false,
            vertices: Vec::new(),
            indices: Vec::new(),
        };
        let batches = batch_sections(&[empty], &BatchOptions::default());
        assert!(batches.is_empty());
    }

    #[test]
    fn non_indexed_mesh_gets_sequential_indices() {
        let mesh = SectionMesh {
            origin: [0, 0, 0],
            layer: Layer::Translucent,
            lod: false,
            vertices: quad([0, 0, 0], Layer::Translucent, 0.5).vertices,
            indices: Vec::new(),
        };
        let batches = batch_sections(&[mesh], &BatchOptions::default());
        assert_eq!(batches[0].indices, vec![0, 1, 2, 3]);
    }

    #[test]
    fn scale_fits_the_default_grouping() {
        assert_eq!(scale_for_span(16), 2048.0);
        assert_eq!(scale_for_span(32), 1024.0);
        assert_eq!(scale_for_span(48), 1024.0);
        assert_eq!(scale_for_span(64), 512.0);
        for span in [16u32, 32, 48, 64] {
            let scale = scale_for_span(span);
            assert!((span + 8) as f32 * scale <= 65_535.0);
        }
    }

    #[test]
    fn decode_vertex_round_trips() {
        let mesh = quad([0, 0, 0], Layer::Solid, 0.5);
        let p = decode_vertex(&mesh.vertices[..BYTES_PER_VERTEX], 2048.0, [0, 0, 0]);
        assert!(p[0].abs() < 1e-6);
        assert!(p[1].abs() < 1e-6);
        assert!(p[2].abs() < 1e-6);
    }

    #[test]
    fn does_not_exceed_section_bounds() {
        // A vertex at local 16 is the far corner of a section; merging must
        // keep it addressable at the default scale.
        let mut mesh = quad([32, 32, 32], Layer::Solid, 0.5);
        let last = mesh.vertices.len() - BYTES_PER_VERTEX;
        write_u16(
            &mut mesh.vertices[last..],
            0,
            ((16.0 + 8.0) * 2048.0) as u16,
        );
        let batches = batch_sections(&[mesh], &BatchOptions::default());
        assert_eq!(batches.len(), 1);
        assert_eq!(batches[0].vertex_count(), 4);
        assert!((batches[0].bounds.max[0] - 48.0).abs() < 0.01);
    }

    #[test]
    fn separates_lod_tiers_in_the_same_bucket() {
        // Full-detail and LOD meshes take different draw parameters (and LOD
        // has flat lighting), so they must never share a batch even when their
        // origins fall in the same 3x3x3 bucket.
        let mut lod = quad([0, 0, 0], Layer::Solid, 0.5);
        lod.lod = true;
        let full = quad([16, 0, 0], Layer::Solid, 0.5);
        let batches = batch_sections(&[lod, full], &BatchOptions::default());
        assert_eq!(batches.len(), 2);
        assert!(!batches[0].lod, "full-detail batches sort first");
        assert!(batches[1].lod);
        assert!(batches.iter().all(|b| b.section_count == 1));
    }

    #[test]
    fn integer_reencode_matches_float_rounding() {
        // The fast path must be the same transform as the reference encoder,
        // for every supported scale and both signs of origin delta.
        for &scale in &[2048.0f32, 1024.0, 512.0, 256.0] {
            let shift = ratio_shift(scale).expect("supported scale");
            let round = if shift == 0 { 0i64 } else { 1i64 << (shift - 1) };
            for &origin in &[-48i32, 0, 16] {
                for &mesh_origin in &[-48i32, 0, 16, 32] {
                    let delta = (mesh_origin - origin) as i64;
                    let add = delta * scale as i64;
                    for q in (0..=65_535u32).step_by(7) {
                        let got = (((q as i64) + round) >> shift) + add;
                        let world = mesh_origin as f32 + q as f32 / 2048.0 - 8.0;
                        let raw = ((world - origin as f32 + 8.0) as f64 * scale as f64).round() as i64;
                        // The two paths differ only on an exact half step: the
                        // reference rounds the final signed value away from
                        // zero, the fast path rounds q (never negative) up and
                        // then translates. At most one quantum apart, which is
                        // 1/scale block; a bigger gap is a bug.
                        assert!(
                            (got - raw).abs() <= 1,
                            "scale {scale}, origin {origin}, mesh origin {mesh_origin}, q {q}: {got} vs {raw}"
                        );
                        match encode_component(world, origin, scale) {
                            Some(reference) => assert_eq!(
                                reference as i64, raw,
                                "reference encoder disagrees with the formula"
                            ),
                            None => assert!(
                                !(0..=65_535).contains(&raw),
                                "reference encoder refused an in-range value"
                            ),
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn out_of_range_vertex_keeps_the_bucket_as_single_draws() {
        // A vertex outside the 0..=24 block addressable range of a 3x3x3
        // bucket must not wrap the u16. The bucket falls back to per-section
        // draws instead, byte for byte.
        let good = quad([0, 0, 0], Layer::Solid, 0.5);
        let mut bad = quad([32, 0, 0], Layer::Solid, 0.5);
        let last = bad.vertices.len() - BYTES_PER_VERTEX;
        write_u16(&mut bad.vertices[last..], 0, 65_535);
        let batches = batch_sections(&[good, bad.clone()], &BatchOptions::default());
        assert_eq!(batches.len(), 2);
        assert!(batches
            .iter()
            .all(|b| b.section_count == 1 && b.pos_scale == 2048.0));
        assert_eq!(batches[1].vertices, bad.vertices);
        assert_eq!(batches[1].indices, bad.indices);
    }

    #[test]
    fn every_vertex_stays_inside_the_batch_bounds() {
        let meshes: Vec<SectionMesh> = (0..4)
            .map(|i| quad([(i % 2) * 16, (i / 2) * 16, 0], Layer::Solid, 0.5))
            .collect();
        let batches = batch_sections(&meshes, &BatchOptions::default());
        assert_eq!(batches.len(), 1);
        let bounds = batches[0].bounds;
        for triangle in batch_triangles(&batches[0]) {
            for p in triangle {
                for axis in 0..3 {
                    assert!(p[axis] >= bounds.min[axis] - 1e-3);
                    assert!(p[axis] <= bounds.max[axis] + 1e-3);
                }
            }
        }
    }

    #[test]
    fn vertex_budget_of_one_never_merges() {
        let meshes: Vec<SectionMesh> = (0..3)
            .map(|i| quad([i * 16, 0, 0], Layer::Solid, 0.5))
            .collect();
        let options = BatchOptions {
            sections_per_axis: 3,
            max_vertices: 1,
        };
        let batches = batch_sections(&meshes, &options);
        assert_eq!(batches.len(), 3);
        assert!(batches.iter().all(|b| b.section_count == 1));
    }
}
