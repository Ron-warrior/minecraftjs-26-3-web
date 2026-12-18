//! `k_section_batch_*` — wasm ABI for `crate::mc_render::section_batch`.
//!
//! This is the buffer-building half of the draw-call fix: it takes the section
//! meshes the client already built and returns merged batches. It performs no
//! GL work; a consumer still needs a pipeline that honours `pos_scale` (see the
//! module docs in `mc-render/src/section_batch.rs`).
//!
//! Input blob (little-endian):
//! ```text
//! u32 mesh_count
//! u32 sections_per_axis
//! u32 max_vertices
//! repeat mesh_count:
//!   i32 ox, i32 oy, i32 oz      section origin (multiple of 16)
//!   u32 layer                   0 solid, 1 cutoutMipped, 2 cutout,
//!                               3 translucent, 4 tripwire
//!   u32 flags                   bit 0: LOD mesh; other bits must be 0
//!   u32 vertex_count
//!   u32 index_count             0 means non-indexed
//!   u8  vertices[vertex_count * 20]
//!   u32 indices[index_count]
//! ```
//!
//! Output blob:
//! ```text
//! u32 batch_count
//! repeat batch_count:
//!   u32 layer
//!   u32 flags                   bit 0: LOD batch (never mixed)
//!   i32 ox, i32 oy, i32 oz      batch origin
//!   f32 pos_scale               bits of the f32 divisor
//!   u32 section_count
//!   u32 vertex_count
//!   u32 index_count
//!   u8  vertices[vertex_count * 20]
//!   u32 indices[index_count]
//! ```
//!
//! The shader contract for `pos_scale` and `origin` is in the mc-render module
//! docs and `docs/section-batching.md`.
//!
//! `k_section_batch_size` parses the input and returns the exact output size
//! (or 0 on malformed input); `k_section_batch_build` parses again and writes
//! the blob, returning bytes written (0 when the output buffer is too small or
//! the input is invalid). Both are safe against truncated/oversized blobs and
//! never abort the wasm instance.

use crate::mc_render::section_batch::{batch_sections, Batch, BatchOptions, Layer, SectionMesh};

/// Refuse absurd inputs rather than attempting a huge allocation.
const MAX_INPUT_BYTES: usize = 64 << 20;
const MAX_OUTPUT_BYTES: usize = 128 << 20;
const BYTES_PER_VERTEX: usize = 20;
/// Input/output flag bit 0: the mesh belongs to the simplified LOD tier.
const FLAG_LOD: u32 = 1;

#[inline]
fn batch_flags(batch: &Batch) -> u32 {
    if batch.lod {
        FLAG_LOD
    } else {
        0
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Reader<'a> {
        Reader { bytes, at: 0 }
    }

    fn u32(&mut self) -> Option<u32> {
        let end = self.at.checked_add(4)?;
        let slice = self.bytes.get(self.at..end)?;
        self.at = end;
        Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn i32(&mut self) -> Option<i32> {
        self.u32().map(|v| v as i32)
    }

    fn bytes(&mut self, len: usize) -> Option<&'a [u8]> {
        let end = self.at.checked_add(len)?;
        let slice = self.bytes.get(self.at..end)?;
        self.at = end;
        Some(slice)
    }
}

fn layer_from_u32(value: u32) -> Option<Layer> {
    Some(match value {
        0 => Layer::Solid,
        1 => Layer::CutoutMipped,
        2 => Layer::Cutout,
        3 => Layer::Translucent,
        4 => Layer::Tripwire,
        _ => return None,
    })
}

fn parse(input: &[u8]) -> Option<(BatchOptions, Vec<SectionMesh>)> {
    if input.len() > MAX_INPUT_BYTES {
        return None;
    }
    let mut r = Reader::new(input);
    let count = r.u32()? as usize;
    let axis = r.u32()?;
    let max_vertices = r.u32()? as usize;
    // A 16^3 section has at most 4096 blocks; even a pathological mesh stays
    // far below this, and it keeps count * 20-byte reads bounded.
    if count > 100_000 || max_vertices == 0 || max_vertices > MAX_OUTPUT_BYTES {
        return None;
    }
    let mut meshes = Vec::with_capacity(count.min(4096));
    for _ in 0..count {
        let ox = r.i32()?;
        let oy = r.i32()?;
        let oz = r.i32()?;
        let layer = layer_from_u32(r.u32()?)?;
        let flags = r.u32()?;
        if flags & !FLAG_LOD != 0 {
            return None;
        }
        let lod = flags & FLAG_LOD != 0;
        let vertex_count = r.u32()? as usize;
        let index_count = r.u32()? as usize;
        if vertex_count > MAX_INPUT_BYTES / BYTES_PER_VERTEX || index_count > MAX_INPUT_BYTES / 4 {
            return None;
        }
        let vertices = r
            .bytes(vertex_count.checked_mul(BYTES_PER_VERTEX)?)?
            .to_vec();
        let mut indices = Vec::with_capacity(index_count);
        for _ in 0..index_count {
            indices.push(r.u32()?);
        }
        meshes.push(SectionMesh {
            origin: [ox, oy, oz],
            layer,
            lod,
            vertices,
            indices,
        });
    }
    Some((
        BatchOptions {
            sections_per_axis: axis,
            max_vertices,
        },
        meshes,
    ))
}

fn batch_bytes(batch: &Batch) -> usize {
    // layer 4 + flags 4 + origin 12 + pos_scale 4 + section_count 4 +
    // vertex_count 4 + index_count 4 = 36
    36 + batch.vertices.len() + batch.indices.len() * 4
}

fn batch_blob(batches: &[Batch]) -> Vec<u8> {
    let total = 4 + batches.iter().map(batch_bytes).sum::<usize>();
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(&(batches.len() as u32).to_le_bytes());
    for batch in batches {
        out.extend_from_slice(&(batch.layer as u32).to_le_bytes());
        out.extend_from_slice(&batch_flags(batch).to_le_bytes());
        for value in &batch.origin {
            out.extend_from_slice(&value.to_le_bytes());
        }
        out.extend_from_slice(&batch.pos_scale.to_bits().to_le_bytes());
        out.extend_from_slice(&(batch.section_count as u32).to_le_bytes());
        out.extend_from_slice(&(batch.vertex_count() as u32).to_le_bytes());
        out.extend_from_slice(&(batch.index_count() as u32).to_le_bytes());
        out.extend_from_slice(&batch.vertices);
        for &index in &batch.indices {
            out.extend_from_slice(&index.to_le_bytes());
        }
    }
    debug_assert_eq!(out.len(), total);
    out
}

/// Copy `src` to `dst` (wasm linear memory). Caller guarantees the range.
///
/// # Safety
/// `dst` must be valid for `src.len()` writes for the duration of the call.
unsafe fn copy_out(src: &[u8], dst: *mut u8) -> bool {
    if src.is_empty() {
        return true;
    }
    if dst.is_null() {
        return false;
    }
    // SAFETY: the caller of the exported function promises `dst..dst+len` is
    // writable, and the exported functions check `out_cap` against `len`.
    unsafe {
        core::ptr::copy_nonoverlapping(src.as_ptr(), dst, src.len());
    }
    true
}

/// Required output size in bytes for the given input, or 0 on bad input.
#[no_mangle]
pub extern "C" fn k_section_batch_size(input_ptr: u32, input_len: u32) -> u32 {
    if input_len as usize > MAX_INPUT_BYTES {
        return 0;
    }
    if input_ptr == 0 && input_len != 0 {
        return 0;
    }
    // SAFETY: wasm exports are called by our own driver; the pointer/len pair
    // is the buffer allocated with `mc_alloc` and checked against the cap.
    let input = unsafe { core::slice::from_raw_parts(input_ptr as *const u8, input_len as usize) };
    match parse(input) {
        Some((options, meshes)) => {
            let batches = batch_sections(&meshes, &options);
            let size = 4 + batches.iter().map(batch_bytes).sum::<usize>();
            if size > MAX_OUTPUT_BYTES {
                0
            } else {
                size as u32
            }
        }
        None => 0,
    }
}

/// Build batches and write them to `out_ptr`; returns bytes written, or 0 when
/// the input is invalid or `out_cap` is smaller than the required size.
#[no_mangle]
pub extern "C" fn k_section_batch_build(
    input_ptr: u32,
    input_len: u32,
    out_ptr: u32,
    out_cap: u32,
) -> u32 {
    if input_len as usize > MAX_INPUT_BYTES || out_cap as usize > MAX_OUTPUT_BYTES {
        return 0;
    }
    if (input_ptr == 0 && input_len != 0) || out_ptr == 0 {
        return 0;
    }
    // SAFETY: as above; lengths are caller-supplied and checked here.
    let input = unsafe { core::slice::from_raw_parts(input_ptr as *const u8, input_len as usize) };
    let Some((options, meshes)) = parse(input) else {
        return 0;
    };
    let batches = batch_sections(&meshes, &options);
    let blob = batch_blob(&batches);
    if blob.len() > out_cap as usize {
        return 0;
    }
    // SAFETY: `out_cap` is at least `blob.len()`, so the destination range is
    // writable under the same contract as `mc_alloc`.
    if !unsafe { copy_out(&blob, out_ptr as *mut u8) } {
        return 0;
    }
    blob.len() as u32
}
