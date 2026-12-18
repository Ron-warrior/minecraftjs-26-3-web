//! Strict 26.3 chunk-column decoder (`k_chunk26_decode_into`).
//!
//! Decodes the `ClientboundLevelChunkPacketData` section buffer with the same
//! wire layout and validation rules as `app/js/protocol/chunk-modern.js`
//! (`readPalettedContainer`, `parseChunkColumn`, `parseChunkColumnValidated`):
//!
//! * a byte bits-per-entry (0..=32), not a VarInt;
//! * single (bits==0), indirect (bits <= 8 blocks / 3 biomes) and direct
//!   palettes, with a fixed-size big-endian long array (no length prefix);
//! * exactly `section_count` sections and no trailing bytes;
//! * palette lengths in 1..=2^bits, local indices < palette length, VarInts
//!   in 0..=i32::MAX, optional registry bounds for state/biome ids.
//!
//! The decoder does not allocate: it reads the caller's input buffer and
//! writes a variable-size little-endian result directly into the caller's
//! output buffer. Lay it out as:
//!
//! ```text
//! u32 section_count
//! per section:
//!   i16 non_empty, i16 fluids,
//!   u8 block_kind (0 single, 1 indirect, 2 direct), u8 block_bits,
//!   u8 biome_kind, u8 biome_bits,
//!   u32 block_palette_len, u32 block_value,
//!   u32 biome_palette_len, u32 biome_value,
//!   u16 block_longs, u16 biome_longs,
//!   block_palette entries (u32 LE, indirect only),
//!   biome_palette entries (u32 LE, indirect only),
//!   4096 * u16 mapped block state ids (global; local indices already mapped),
//!   64 * u16 mapped biome ids.
//! ```
//!
//! Worst-case section size is `28 + 4*(256+8) + 8192 + 128 = 9404` bytes.
//! Return value is bytes written, or 0 on error (`k_chunk26_error`).

use core::ptr;

const MAX_INPUT_BYTES: usize = 16 << 20;
const MAX_SECTIONS: u32 = 64;
const BLOCK_ENTRIES: usize = 4096;
const BIOME_ENTRIES: usize = 64;
const BLOCK_DIRECT_LIMIT: u8 = 8;
const BIOME_DIRECT_LIMIT: u8 = 3;
const SECTION_HEADER: usize = 28;
pub const MAX_SECTION_STRIDE: usize = SECTION_HEADER + 4 * (256 + 8) + BLOCK_ENTRIES * 2 + BIOME_ENTRIES * 2;

const ERR_NONE: u32 = 0;
const ERR_CAPACITY: u32 = 1;
const ERR_BAD_INPUT: u32 = 2;
const ERR_UNDERFLOW: u32 = 3;
const ERR_VARINT_TOO_LONG: u32 = 4;
const ERR_PALETTE_WIDTH: u32 = 5;
const ERR_RANGE: u32 = 6;
const ERR_PALETTE_LENGTH: u32 = 11;
const ERR_LOCAL_INDEX: u32 = 12;
const ERR_TRAILING: u32 = 13;

static mut LAST_ERROR: u32 = ERR_NONE;

fn set_error(code: u32) {
    unsafe {
        ptr::write(ptr::addr_of_mut!(LAST_ERROR), code);
    }
}

fn get_error() -> u32 {
    unsafe { ptr::read(ptr::addr_of!(LAST_ERROR)) }
}

struct Cursor26<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Cursor26<'a> {
    fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.at)
    }

    fn u8(&mut self) -> Result<u8, u32> {
        if self.at >= self.bytes.len() {
            return Err(ERR_UNDERFLOW);
        }
        let v = self.bytes[self.at];
        self.at += 1;
        Ok(v)
    }

    fn i16(&mut self) -> Result<i16, u32> {
        if self.at + 2 > self.bytes.len() {
            return Err(ERR_UNDERFLOW);
        }
        let v = i16::from_be_bytes([self.bytes[self.at], self.bytes[self.at + 1]]);
        self.at += 2;
        Ok(v)
    }

    /// Mirrors `Reader.varint()` in `app/js/protocol/buffer.js`: 32-bit
    /// wrapping accumulation, at most five bytes accepted; a continuation on
    /// the fifth byte needs a sixth byte to exist before it is rejected as too
    /// long (a bare end of buffer is an underflow).
    fn varint(&mut self) -> Result<i32, u32> {
        let mut value: u32 = 0;
        let mut shift: u32 = 0;
        loop {
            let b = self.u8()?;
            let bits = u32::from(b & 0x7f);
            if shift < 32 {
                value |= bits << shift;
            } else {
                value |= bits.wrapping_shl(shift);
            }
            shift += 7;
            if shift > 35 {
                return Err(ERR_VARINT_TOO_LONG);
            }
            if b & 0x80 == 0 {
                break;
            }
        }
        Ok(value as i32)
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], u32> {
        let end = self.at.checked_add(n).ok_or(ERR_UNDERFLOW)?;
        if end > self.bytes.len() {
            return Err(ERR_UNDERFLOW);
        }
        let s = &self.bytes[self.at..end];
        self.at = end;
        Ok(s)
    }
}

struct Container26<'a> {
    bits: u8,
    /// 0 single, 1 indirect, 2 direct
    kind: u8,
    single: u32,
    palette_len: usize,
    longs: &'a [u8],
    long_count: usize,
}

fn read_container26<'a>(
    c: &mut Cursor26<'a>,
    direct_limit: u8,
    entries: usize,
    limit: u32,
    pal_out: &mut [u32],
) -> Result<Container26<'a>, u32> {
    let bits = c.u8()?;
    if bits > 32 {
        return Err(ERR_PALETTE_WIDTH);
    }
    if bits == 0 {
        let v = c.varint()?;
        if v < 0 {
            return Err(ERR_RANGE);
        }
        let v = v as u32;
        if limit > 0 && v >= limit {
            return Err(ERR_RANGE);
        }
        return Ok(Container26 {
            bits,
            kind: 0,
            single: v,
            palette_len: 0,
            longs: &[],
            long_count: 0,
        });
    }
    if bits <= direct_limit {
        let plen = c.varint()?;
        if plen < 1 || (plen as u32) > (1u32 << bits) {
            return Err(ERR_PALETTE_LENGTH);
        }
        let plen = plen as usize;
        if plen > pal_out.len() {
            return Err(ERR_PALETTE_LENGTH);
        }
        for slot in pal_out.iter_mut().take(plen) {
            let v = c.varint()?;
            if v < 0 {
                return Err(ERR_RANGE);
            }
            let v = v as u32;
            if limit > 0 && v >= limit {
                return Err(ERR_RANGE);
            }
            *slot = v;
        }
        let per = 64usize / usize::from(bits);
        let long_count = entries.div_ceil(per);
        let longs = c.take(long_count * 8)?;
        return Ok(Container26 {
            bits,
            kind: 1,
            single: 0,
            palette_len: plen,
            longs,
            long_count,
        });
    }
    let per = 64usize / usize::from(bits);
    let long_count = entries.div_ceil(per);
    let longs = c.take(long_count * 8)?;
    Ok(Container26 {
        bits,
        kind: 2,
        single: 0,
        palette_len: 0,
        longs,
        long_count,
    })
}

unsafe fn write_u16_le(dst: *mut u8, value: u16) {
    unsafe {
        ptr::write_unaligned(dst as *mut u16, value.to_le());
    }
}

fn write_u32_le(out: &mut [u8], at: usize, value: u32) {
    out[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

fn write_u8_at(out: &mut [u8], at: usize, value: u8) {
    out[at] = value;
}

fn write_i16_at(out: &mut [u8], at: usize, value: i16) {
    out[at..at + 2].copy_from_slice(&value.to_le_bytes());
}

fn write_u16_at(out: &mut [u8], at: usize, value: u16) {
    out[at..at + 2].copy_from_slice(&value.to_le_bytes());
}

/// Unpack one container into `entries` output u16 values (LE), mapping
/// indirect/local indices through `pal` and applying `limit` to direct values
/// after the same u16 truncation the JS `Uint16Array` path performs.
fn unpack26(
    container: &Container26<'_>,
    entries: usize,
    pal: &[u32],
    limit: u32,
    dst_ptr: *mut u8,
) -> Result<(), u32> {
    if container.kind == 0 {
        let v = container.single as u16;
        for i in 0..entries {
            unsafe { write_u16_le(dst_ptr.add(i * 2), v) };
        }
        return Ok(());
    }
    let bits = usize::from(container.bits);
    let per = 64usize / bits;
    let mask: u64 = if bits >= 32 {
        0xffff_ffff
    } else {
        (1u64 << bits) - 1
    };
    let mut index = 0usize;
    for i in 0..container.long_count {
        let o = i * 8;
        let high = u32::from_be_bytes([
            container.longs[o],
            container.longs[o + 1],
            container.longs[o + 2],
            container.longs[o + 3],
        ]);
        let low = u32::from_be_bytes([
            container.longs[o + 4],
            container.longs[o + 5],
            container.longs[o + 6],
            container.longs[o + 7],
        ]);
        let combined = (u64::from(high) << 32) | u64::from(low);
        let n = per.min(entries - index);
        for e in 0..n {
            let shift = e * bits;
            let raw = ((combined >> shift) & mask) as u32;
            let mapped = if container.kind == 1 {
                if raw as usize >= container.palette_len {
                    return Err(ERR_LOCAL_INDEX);
                }
                pal[raw as usize] as u16
            } else {
                let v = raw as u16;
                if limit > 0 && u32::from(v) >= limit {
                    return Err(ERR_RANGE);
                }
                v
            };
            unsafe { write_u16_le(dst_ptr.add(index * 2), mapped) };
            index += 1;
        }
        if index >= entries {
            break;
        }
    }
    Ok(())
}

fn decode_section26(
    c: &mut Cursor26<'_>,
    out: &mut [u8],
    at: usize,
    state_limit: u32,
    biome_limit: u32,
) -> Result<usize, u32> {
    let non_empty = c.i16()?;
    let fluids = c.i16()?;
    let mut block_pal = [0u32; 256];
    let mut biome_pal = [0u32; 8];
    let blocks = read_container26(
        c,
        BLOCK_DIRECT_LIMIT,
        BLOCK_ENTRIES,
        state_limit,
        &mut block_pal,
    )?;
    let biomes = read_container26(
        c,
        BIOME_DIRECT_LIMIT,
        BIOME_ENTRIES,
        biome_limit,
        &mut biome_pal,
    )?;

    let block_pal_bytes = blocks.palette_len * 4;
    let biome_pal_bytes = biomes.palette_len * 4;
    let states_off = at + SECTION_HEADER + block_pal_bytes + biome_pal_bytes;
    let biomes_off = states_off + BLOCK_ENTRIES * 2;
    let end = biomes_off + BIOME_ENTRIES * 2;
    if end > out.len() {
        return Err(ERR_CAPACITY);
    }

    write_i16_at(out, at, non_empty);
    write_i16_at(out, at + 2, fluids);
    write_u8_at(out, at + 4, blocks.kind);
    write_u8_at(out, at + 5, blocks.bits);
    write_u8_at(out, at + 6, biomes.kind);
    write_u8_at(out, at + 7, biomes.bits);
    write_u32_le(
        out,
        at + 8,
        if blocks.kind == 1 {
            blocks.palette_len as u32
        } else {
            0
        },
    );
    write_u32_le(
        out,
        at + 12,
        if blocks.kind == 0 { blocks.single } else { 0 },
    );
    write_u32_le(
        out,
        at + 16,
        if biomes.kind == 1 {
            biomes.palette_len as u32
        } else {
            0
        },
    );
    write_u32_le(
        out,
        at + 20,
        if biomes.kind == 0 { biomes.single } else { 0 },
    );
    write_u16_at(out, at + 24, blocks.long_count as u16);
    write_u16_at(out, at + 26, biomes.long_count as u16);

    let mut po = at + SECTION_HEADER;
    for &v in block_pal.iter().take(blocks.palette_len) {
        write_u32_le(out, po, v);
        po += 4;
    }
    for &v in biome_pal.iter().take(biomes.palette_len) {
        write_u32_le(out, po, v);
        po += 4;
    }

    let base_ptr = out.as_mut_ptr();
    unsafe {
        unpack26(
            &blocks,
            BLOCK_ENTRIES,
            &block_pal,
            state_limit,
            base_ptr.add(states_off),
        )?;
        unpack26(
            &biomes,
            BIOME_ENTRIES,
            &biome_pal,
            biome_limit,
            base_ptr.add(biomes_off),
        )?;
    }
    Ok(end - at)
}

/// Decode `section_count` 26.3 chunk sections from `input` into `out`.
///
/// `state_limit` and `biome_limit` are registry sizes; 0 disables that bound
/// (the plain `parseChunkColumn` path). Returns bytes written, or 0 on error.
#[no_mangle]
pub extern "C" fn k_chunk26_decode_into(
    input_ptr: u32,
    input_len: u32,
    out_ptr: u32,
    out_cap: u32,
    section_count: u32,
    state_limit: u32,
    biome_limit: u32,
) -> u32 {
    set_error(ERR_NONE);
    let input_len = input_len as usize;
    let out_cap = out_cap as usize;
    if input_len > MAX_INPUT_BYTES
        || section_count > MAX_SECTIONS
        || out_ptr == 0
        || (input_ptr == 0 && input_len > 0)
        || (input_ptr == 0 && section_count > 0)
        || out_cap < 4
    {
        set_error(ERR_BAD_INPUT);
        return 0;
    }
    let input: &[u8] = if input_len == 0 {
        &[]
    } else {
        // SAFETY: the JS caller allocated `input_ptr..input_ptr+input_len` in
        // this wasm instance's memory before calling.
        unsafe { core::slice::from_raw_parts(input_ptr as *const u8, input_len) }
    };
    // SAFETY: as above; every write below is bounds-checked against `out.len()`.
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr as *mut u8, out_cap) };
    if section_count == 0 {
        if input_len != 0 {
            set_error(ERR_TRAILING);
            return 0;
        }
        write_u32_le(out, 0, 0);
        return 4;
    }
    let mut cursor = Cursor26 { bytes: input, at: 0 };
    let mut at = 4usize;
    let mut count = 0u32;
    while count < section_count {
        match decode_section26(&mut cursor, out, at, state_limit, biome_limit) {
            Ok(n) => {
                at += n;
                count += 1;
            }
            Err(code) => {
                set_error(code);
                return 0;
            }
        }
    }
    if cursor.remaining() != 0 {
        set_error(ERR_TRAILING);
        return 0;
    }
    write_u32_le(out, 0, count);
    at as u32
}

/// Stable error code for the last `k_chunk26_decode_into` call.
#[no_mangle]
pub extern "C" fn k_chunk26_error() -> u32 {
    get_error()
}

#[no_mangle]
pub extern "C" fn k_chunk26_version() -> u32 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode_varint(mut v: u32, out: &mut Vec<u8>) {
        loop {
            let mut b = (v & 0x7f) as u8;
            v >>= 7;
            if v != 0 {
                b |= 0x80;
            }
            out.push(b);
            if v == 0 {
                break;
            }
        }
    }

    #[test]
    fn single_section_strict() {
        // nonEmpty=1, fluids=0, blocks single 5, biomes single 2.
        let input = vec![0, 1, 0, 0, 0, 5, 0, 2];
        let mut out = vec![0u8; 4 + MAX_SECTION_STRIDE];
        let n = k_chunk26_decode_into(
            input.as_ptr() as u32,
            input.len() as u32,
            out.as_mut_ptr() as u32,
            out.len() as u32,
            1,
            35723,
            67,
        );
        assert_eq!(n, (4 + SECTION_HEADER + BLOCK_ENTRIES * 2 + BIOME_ENTRIES * 2) as u32);
        assert_eq!(k_chunk26_error(), 0);
        assert_eq!(u32::from_le_bytes([out[0], out[1], out[2], out[3]]), 1);
        assert_eq!(i16::from_le_bytes([out[4], out[5]]), 1);
        assert_eq!(out[8], 0); // single
        assert_eq!(u32::from_le_bytes([out[16], out[17], out[18], out[19]]), 5);
        assert_eq!(out[10], 0); // biome single
        // states start at 4 + 28: all 5
        let st = u16::from_le_bytes([out[4 + 28], out[4 + 29]]);
        assert_eq!(st, 5);
    }

    #[test]
    fn rejects_trailing_and_bad_palette() {
        let mut input = vec![0, 0, 0, 0, 0, 0, 0, 0];
        input.push(1);
        let mut out = vec![0u8; 4 + MAX_SECTION_STRIDE];
        let n = k_chunk26_decode_into(
            input.as_ptr() as u32,
            input.len() as u32,
            out.as_mut_ptr() as u32,
            out.len() as u32,
            1,
            0,
            0,
        );
        assert_eq!(n, 0);
        assert_eq!(k_chunk26_error(), ERR_TRAILING);

        // blocks bpe=1, palette len 0 (invalid)
        let mut bad = vec![0, 0, 0, 0, 1, 0];
        encode_varint(0, &mut bad);
        let n = k_chunk26_decode_into(
            bad.as_ptr() as u32,
            bad.len() as u32,
            out.as_mut_ptr() as u32,
            out.len() as u32,
            1,
            0,
            0,
        );
        assert_eq!(n, 0);
        assert_eq!(k_chunk26_error(), ERR_PALETTE_LENGTH);
    }
}
