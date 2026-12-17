// codec.rs — chunk save/load (Anvil chunk NBT) and NBT encode/decode in Rust.
//
// Port of the JS save path that stays the ground truth:
//   * app/js/world/nbt.js    writeNbt / readNbt (all tag types, big-endian)
//   * app/js/world/anvil.js  chunkToNbt / nbtToChunk (the modern 1.16+ chunk
//     shape plus our own `Freebuff` compound, paletted block_states, 4x4x4
//     section biomes, heightmaps, nibble lights, block entities, structures)
// The bytes this crate writes are identical to the bytes the JS writer writes
// for the same chunk and context. The save format does not change.
//
// Reference codec design: horizon-rust/horizon, crate horizon-chunk-codec
// (https://github.com/horizon-rust/horizon), LGPL-3.0-or-later. That crate
// uses its own native record format, so only its structure (paletted
// containers, NBT export, bit packed longs) was used as a guide; no code was
// copied. This file is part of MCJS and is licensed under the repo LICENSE.
//
// The table binary (block state names + properties, biome names, heightmap
// flags and light filter/emit tables) is built by the JS side from the same
// block and biome data the JS writer uses and loaded with codec_setup().
//
// Exports (all inputs/outputs are caller buffers in linear memory):
//   codec_version() -> i32                                     (1)
//   codec_alloc(len) -> ptr        reserves the input scratch buffer
//   codec_setup(ptr, len) -> rc    loads the table binary (0 ok)
//   codec_out_ptr() -> ptr         result of the last call
//   codec_out_len() -> len
//   codec_nbt_encode(ptr, len) -> rc
//        input:  u32 name_len, name utf8, TDF value (root compound)
//        output: NBT bytes, same as JS writeNbt(name, value)
//   codec_nbt_decode(ptr, len) -> rc
//        input:  NBT bytes (raw, big-endian)
//        output: u32 name_len, name utf8, TDF value
//   codec_chunk_encode(ptr, len) -> rc
//        input:  chunk blob (see parse_enc_input)
//        output: chunk NBT bytes, same as JS writeNbt('', chunkToNbt(chunk))
//   codec_chunk_decode(ptr, len) -> rc
//        input:  chunk NBT bytes
//        output: decoded chunk blob (see write_dec_output)
// Negative return values are errors (-1 bad input, -2 NBT string > 65535
// bytes, -3 bad tag, -4 table missing, -5 tag type mismatch).
#![allow(static_mut_refs)]

use std::collections::HashMap;

const TAG_BYTE: u8 = 1;
const TAG_SHORT: u8 = 2;
const TAG_INT: u8 = 3;
const TAG_LONG: u8 = 4;
const TAG_FLOAT: u8 = 5;
const TAG_DOUBLE: u8 = 6;
const TAG_BYTE_ARRAY: u8 = 7;
const TAG_STRING: u8 = 8;
const TAG_LIST: u8 = 9;
const TAG_COMPOUND: u8 = 10;
const TAG_INT_ARRAY: u8 = 11;
const TAG_LONG_ARRAY: u8 = 12;

#[derive(Clone, Debug, PartialEq)]
enum Val {
    Byte(i8),
    Short(i16),
    Int(i32),
    Long(i64),
    Float(f32),
    Double(f64),
    ByteArray(Vec<u8>),
    String(String),
    List(u8, Vec<Val>),
    Compound(Vec<(String, Val)>),
    IntArray(Vec<i32>),
    LongArray(Vec<i64>),
}

fn type_of(v: &Val) -> u8 {
    match v {
        Val::Byte(_) => TAG_BYTE,
        Val::Short(_) => TAG_SHORT,
        Val::Int(_) => TAG_INT,
        Val::Long(_) => TAG_LONG,
        Val::Float(_) => TAG_FLOAT,
        Val::Double(_) => TAG_DOUBLE,
        Val::ByteArray(_) => TAG_BYTE_ARRAY,
        Val::String(_) => TAG_STRING,
        Val::List(_, _) => TAG_LIST,
        Val::Compound(_) => TAG_COMPOUND,
        Val::IntArray(_) => TAG_INT_ARRAY,
        Val::LongArray(_) => TAG_LONG_ARRAY,
    }
}

fn comp(entries: Vec<(&str, Val)>) -> Val {
    Val::Compound(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

// ---------------------------------------------------------------------------
// little/big endian byte reader

struct Rdr<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Rdr<'a> {
    fn new(b: &'a [u8]) -> Self {
        Rdr { b, p: 0 }
    }
    fn remaining(&self) -> usize {
        self.b.len() - self.p
    }
    fn need(&self, n: usize) -> Result<(), i32> {
        if n > self.remaining() {
            Err(-1)
        } else {
            Ok(())
        }
    }
    fn u8(&mut self) -> Result<u8, i32> {
        self.need(1)?;
        let v = self.b[self.p];
        self.p += 1;
        Ok(v)
    }
    fn bytes(&mut self, n: usize) -> Result<&'a [u8], i32> {
        self.need(n)?;
        let s = &self.b[self.p..self.p + n];
        self.p += n;
        Ok(s)
    }
    // little-endian (TDF / JDF / blobs)
    fn u16le(&mut self) -> Result<u16, i32> {
        let s = self.bytes(2)?;
        Ok(u16::from_le_bytes([s[0], s[1]]))
    }
    fn i32le(&mut self) -> Result<i32, i32> {
        let s = self.bytes(4)?;
        Ok(i32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn u32le(&mut self) -> Result<u32, i32> {
        let s = self.bytes(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn i64le(&mut self) -> Result<i64, i32> {
        let s = self.bytes(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(s);
        Ok(i64::from_le_bytes(a))
    }
    fn usize_le(&mut self) -> Result<usize, i32> {
        let n = self.u32le()? as usize;
        if n > self.remaining() + 1 {
            // cheap guard: counts larger than the rest of the buffer are bad
            return Err(-1);
        }
        Ok(n)
    }
    fn str32(&mut self) -> Result<String, i32> {
        let n = self.u32le()? as usize;
        if n > self.remaining() {
            return Err(-1);
        }
        let s = self.bytes(n)?;
        Ok(String::from_utf8_lossy(s).into_owned())
    }
    // big-endian (NBT / JDF numbers)
    fn u16be(&mut self) -> Result<u16, i32> {
        let s = self.bytes(2)?;
        Ok(u16::from_be_bytes([s[0], s[1]]))
    }
    fn i16be(&mut self) -> Result<i16, i32> {
        Ok(self.u16be()? as i16)
    }
    fn i32be(&mut self) -> Result<i32, i32> {
        let s = self.bytes(4)?;
        Ok(i32::from_be_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn i64be(&mut self) -> Result<i64, i32> {
        let s = self.bytes(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(s);
        Ok(i64::from_be_bytes(a))
    }
    fn f64be(&mut self) -> Result<f64, i32> {
        Ok(f64::from_bits(self.i64be()? as u64))
    }
}

struct Wtr {
    o: Vec<u8>,
}
impl Wtr {
    fn new(cap: usize) -> Self {
        Wtr { o: Vec::with_capacity(cap) }
    }
    fn u8(&mut self, v: u8) {
        self.o.push(v);
    }
    fn bytes(&mut self, b: &[u8]) {
        self.o.extend_from_slice(b);
    }
    fn u16be(&mut self, v: u16) {
        self.o.extend_from_slice(&v.to_be_bytes());
    }
    fn u16le(&mut self, v: u16) {
        self.o.extend_from_slice(&v.to_le_bytes());
    }
    fn i32be(&mut self, v: i32) {
        self.o.extend_from_slice(&v.to_be_bytes());
    }
    fn u32le(&mut self, v: u32) {
        self.o.extend_from_slice(&v.to_le_bytes());
    }
    fn i64be(&mut self, v: i64) {
        self.o.extend_from_slice(&v.to_be_bytes());
    }
    fn f32be(&mut self, v: f32) {
        self.o.extend_from_slice(&v.to_bits().to_be_bytes());
    }
    fn f64be(&mut self, v: f64) {
        self.o.extend_from_slice(&v.to_bits().to_be_bytes());
    }
    fn f32le(&mut self, v: f32) {
        self.o.extend_from_slice(&v.to_bits().to_le_bytes());
    }
    fn f64le(&mut self, v: f64) {
        self.o.extend_from_slice(&v.to_bits().to_le_bytes());
    }
    fn str32(&mut self, s: &str) {
        self.u32le(s.len() as u32);
        self.bytes(s.as_bytes());
    }
    fn str16be(&mut self, s: &str) -> Result<(), i32> {
        let b = s.as_bytes();
        if b.len() > 65535 {
            return Err(-2);
        }
        self.u16be(b.len() as u16);
        self.bytes(b);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// NBT writer (big-endian, identical to app/js/world/nbt.js writePayload)

fn nbt_write_payload(w: &mut Wtr, t: u8, v: &Val) -> Result<(), i32> {
    match t {
        TAG_BYTE => match v {
            Val::Byte(x) => {
                w.u8(*x as u8);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_SHORT => match v {
            Val::Short(x) => {
                w.u16be(*x as u16);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_INT => match v {
            Val::Int(x) => {
                w.i32be(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_LONG => match v {
            Val::Long(x) => {
                w.i64be(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_FLOAT => match v {
            Val::Float(x) => {
                w.f32be(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_DOUBLE => match v {
            Val::Double(x) => {
                w.f64be(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_BYTE_ARRAY => match v {
            Val::ByteArray(a) => {
                w.i32be(a.len() as i32);
                w.bytes(a);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_STRING => match v {
            Val::String(s) => w.str16be(s),
            _ => Err(-5),
        },
        TAG_LIST => match v {
            Val::List(et, items) => {
                let et = *et;
                if et != 0 && et > TAG_LONG_ARRAY {
                    return Err(-3);
                }
                w.u8(et);
                w.i32be(items.len() as i32);
                for it in items {
                    if et == 0 {
                        // a list of END can only be empty (JS: bad tag type)
                        return Err(-3);
                    }
                    nbt_write_payload(w, et, it)?;
                }
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_COMPOUND => match v {
            Val::Compound(entries) => {
                for (name, val) in entries {
                    let tt = type_of(val);
                    w.u8(tt);
                    w.str16be(name)?;
                    nbt_write_payload(w, tt, val)?;
                }
                w.u8(0);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_INT_ARRAY => match v {
            Val::IntArray(a) => {
                w.i32be(a.len() as i32);
                for x in a {
                    w.i32be(*x);
                }
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_LONG_ARRAY => match v {
            Val::LongArray(a) => {
                w.i32be(a.len() as i32);
                for x in a {
                    w.i64be(*x);
                }
                Ok(())
            }
            _ => Err(-5),
        },
        _ => Err(-3),
    }
}

fn nbt_write_root(name: &str, root: &Val) -> Result<Vec<u8>, i32> {
    if type_of(root) != TAG_COMPOUND {
        return Err(-5);
    }
    let mut w = Wtr::new(4096);
    w.u8(TAG_COMPOUND);
    w.str16be(name)?;
    nbt_write_payload(&mut w, TAG_COMPOUND, root)?;
    Ok(w.o)
}

// ---------------------------------------------------------------------------
// NBT reader (big-endian), mirroring app/js/world/nbt.js readPayload

fn nbt_str(r: &mut Rdr) -> Result<String, i32> {
    let n = r.u16be()? as usize;
    let b = r.bytes(n)?;
    Ok(String::from_utf8_lossy(b).into_owned())
}

fn nbt_read_payload(r: &mut Rdr, t: u8, depth: u32) -> Result<Val, i32> {
    if depth > 512 {
        return Err(-3);
    }
    match t {
        TAG_BYTE => Ok(Val::Byte(r.u8()? as i8)),
        TAG_SHORT => Ok(Val::Short(r.i16be()?)),
        TAG_INT => Ok(Val::Int(r.i32be()?)),
        TAG_LONG => Ok(Val::Long(r.i64be()?)),
        TAG_FLOAT => {
            let s = r.bytes(4)?;
            Ok(Val::Float(f32::from_bits(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))))
        }
        TAG_DOUBLE => Ok(Val::Double(r.f64be()?)),
        TAG_BYTE_ARRAY => {
            let n = r.i32be()?;
            if n < 0 {
                return Err(-1);
            }
            let n = n as usize;
            Ok(Val::ByteArray(r.bytes(n)?.to_vec()))
        }
        TAG_STRING => Ok(Val::String(nbt_str(r)?)),
        TAG_LIST => {
            let et = r.u8()?;
            let n = r.i32be()?;
            if n < 0 {
                return Err(-1);
            }
            let n = n as usize;
            if et > TAG_LONG_ARRAY {
                return Err(-3);
            }
            if et == 0 {
                if n != 0 {
                    return Err(-3);
                }
                return Ok(Val::List(0, Vec::new()));
            }
            if n > r.remaining() {
                return Err(-1);
            }
            let mut items = Vec::with_capacity(n);
            for _ in 0..n {
                items.push(nbt_read_payload(r, et, depth + 1)?);
            }
            Ok(Val::List(et, items))
        }
        TAG_COMPOUND => {
            let mut entries = Vec::new();
            loop {
                let tt = r.u8()?;
                if tt == 0 {
                    break;
                }
                if tt > TAG_LONG_ARRAY {
                    return Err(-3);
                }
                let name = nbt_str(r)?;
                let val = nbt_read_payload(r, tt, depth + 1)?;
                entries.push((name, val));
            }
            Ok(Val::Compound(entries))
        }
        TAG_INT_ARRAY => {
            let n = r.i32be()?;
            if n < 0 {
                return Err(-1);
            }
            let n = n as usize;
            if n.saturating_mul(4) > r.remaining() {
                return Err(-1);
            }
            let mut a = Vec::with_capacity(n);
            for _ in 0..n {
                a.push(r.i32be()?);
            }
            Ok(Val::IntArray(a))
        }
        TAG_LONG_ARRAY => {
            let n = r.i32be()?;
            if n < 0 {
                return Err(-1);
            }
            let n = n as usize;
            if n.saturating_mul(8) > r.remaining() {
                return Err(-1);
            }
            let mut a = Vec::with_capacity(n);
            for _ in 0..n {
                a.push(r.i64be()?);
            }
            Ok(Val::LongArray(a))
        }
        _ => Err(-3),
    }
}

fn nbt_read_root(b: &[u8]) -> Result<(String, Val), i32> {
    let mut r = Rdr::new(b);
    let t = r.u8()?;
    if t != TAG_COMPOUND {
        return Err(-3);
    }
    let name = nbt_str(&mut r)?;
    let v = nbt_read_payload(&mut r, TAG_COMPOUND, 0)?;
    Ok((name, v))
}

// ---------------------------------------------------------------------------
// TDF: neutral typed tree format between JS and Rust (little-endian).
//   value: u8 tag, then payload:
//     1 i8 | 2 i16 le | 3 i32 le | 4 i64 le | 5 f32 le | 6 f64 le
//     7 u32 len + bytes | 8 u32 len + utf8
//     9 u8 elem_type, u32 count, count full values
//     10 u32 count, (string name, full value)*
//     11 u32 count + i32 le* | 12 u32 count + i64 le*

fn tdf_payload(r: &mut Rdr, t: u8) -> Result<Val, i32> {
    match t {
        TAG_BYTE => Ok(Val::Byte(r.u8()? as i8)),
        TAG_SHORT => Ok(Val::Short(r.u16le()? as i16)),
        TAG_INT => Ok(Val::Int(r.i32le()?)),
        TAG_LONG => Ok(Val::Long(r.i64le()?)),
        TAG_FLOAT => {
            let s = r.bytes(4)?;
            Ok(Val::Float(f32::from_bits(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))))
        }
        TAG_DOUBLE => {
            let s = r.bytes(8)?;
            let mut a = [0u8; 8];
            a.copy_from_slice(s);
            Ok(Val::Double(f64::from_bits(u64::from_le_bytes(a))))
        }
        TAG_BYTE_ARRAY => {
            let n = r.usize_le()?;
            Ok(Val::ByteArray(r.bytes(n)?.to_vec()))
        }
        TAG_STRING => Ok(Val::String(r.str32()?)),
        TAG_LIST => {
            let et = r.u8()?;
            let n = r.usize_le()?;
            if et > TAG_LONG_ARRAY {
                return Err(-3);
            }
            if n > r.remaining() {
                return Err(-1);
            }
            let mut items = Vec::with_capacity(n);
            for _ in 0..n {
                let it = tdf_read(r)?;
                if type_of(&it) != et {
                    return Err(-5);
                }
                items.push(it);
            }
            Ok(Val::List(et, items))
        }
        TAG_COMPOUND => {
            let n = r.usize_le()?;
            let mut entries = Vec::with_capacity(n.min(4096));
            for _ in 0..n {
                let name = r.str32()?;
                let val = tdf_read(r)?;
                entries.push((name, val));
            }
            Ok(Val::Compound(entries))
        }
        TAG_INT_ARRAY => {
            let n = r.usize_le()?;
            if n.saturating_mul(4) > r.remaining() {
                return Err(-1);
            }
            let mut a = Vec::with_capacity(n);
            for _ in 0..n {
                a.push(r.i32le()?);
            }
            Ok(Val::IntArray(a))
        }
        TAG_LONG_ARRAY => {
            let n = r.usize_le()?;
            if n.saturating_mul(8) > r.remaining() {
                return Err(-1);
            }
            let mut a = Vec::with_capacity(n);
            for _ in 0..n {
                a.push(r.i64le()?);
            }
            Ok(Val::LongArray(a))
        }
        _ => Err(-3),
    }
}

fn tdf_read(r: &mut Rdr) -> Result<Val, i32> {
    let t = r.u8()?;
    tdf_payload(r, t)
}

fn tdf_write_payload(w: &mut Wtr, t: u8, v: &Val) -> Result<(), i32> {
    match t {
        TAG_BYTE => match v {
            Val::Byte(x) => {
                w.u8(*x as u8);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_SHORT => match v {
            Val::Short(x) => {
                w.u16le(*x as u16);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_INT => match v {
            Val::Int(x) => {
                w.o.extend_from_slice(&x.to_le_bytes());
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_LONG => match v {
            Val::Long(x) => {
                w.o.extend_from_slice(&x.to_le_bytes());
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_FLOAT => match v {
            Val::Float(x) => {
                w.f32le(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_DOUBLE => match v {
            Val::Double(x) => {
                w.f64le(*x);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_BYTE_ARRAY => match v {
            Val::ByteArray(a) => {
                w.u32le(a.len() as u32);
                w.bytes(a);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_STRING => match v {
            Val::String(s) => {
                w.str32(s);
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_LIST => match v {
            Val::List(et, items) => {
                w.u8(*et);
                w.u32le(items.len() as u32);
                for it in items {
                    let tt = type_of(it);
                    if tt != *et {
                        return Err(-5);
                    }
                    w.u8(tt);
                    tdf_write_payload(w, tt, it)?;
                }
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_COMPOUND => match v {
            Val::Compound(entries) => {
                w.u32le(entries.len() as u32);
                for (name, val) in entries {
                    w.str32(name);
                    let tt = type_of(val);
                    w.u8(tt);
                    tdf_write_payload(w, tt, val)?;
                }
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_INT_ARRAY => match v {
            Val::IntArray(a) => {
                w.u32le(a.len() as u32);
                for x in a {
                    w.o.extend_from_slice(&x.to_le_bytes());
                }
                Ok(())
            }
            _ => Err(-5),
        },
        TAG_LONG_ARRAY => match v {
            Val::LongArray(a) => {
                w.u32le(a.len() as u32);
                for x in a {
                    w.o.extend_from_slice(&x.to_le_bytes());
                }
                Ok(())
            }
            _ => Err(-5),
        },
        _ => Err(-3),
    }
}

fn tdf_write_val(w: &mut Wtr, v: &Val) -> Result<(), i32> {
    let t = type_of(v);
    w.u8(t);
    tdf_write_payload(w, t, v)
}

// ---------------------------------------------------------------------------
// JDF: plain JS data tree (structures before NBT typing), read side only.
//   0 null | 1 false | 2 true | 3 i64 be | 4 f64 be | 5 str32
//   6 u32 count + items | 7 u32 count + (str32 key, item)*
//   100+n: typed NBT value, payload in TDF layout

#[derive(Clone, Debug)]
enum J {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
    Typed(Val),
}

fn jdf_read(r: &mut Rdr, depth: u32) -> Result<J, i32> {
    if depth > 256 {
        return Err(-3);
    }
    let tag = r.u8()?;
    match tag {
        0 => Ok(J::Null),
        1 => Ok(J::Bool(false)),
        2 => Ok(J::Bool(true)),
        3 => Ok(J::Int(r.i64be()?)),
        4 => Ok(J::Float(r.f64be()?)),
        5 => Ok(J::Str(r.str32()?)),
        6 => {
            let n = r.usize_le()?;
            if n > r.remaining() {
                return Err(-1);
            }
            let mut a = Vec::with_capacity(n);
            for _ in 0..n {
                a.push(jdf_read(r, depth + 1)?);
            }
            Ok(J::Arr(a))
        }
        7 => {
            let n = r.usize_le()?;
            let mut o = Vec::with_capacity(n.min(4096));
            for _ in 0..n {
                let k = r.str32()?;
                let v = jdf_read(r, depth + 1)?;
                o.push((k, v));
            }
            Ok(J::Obj(o))
        }
        t if t >= 100 => {
            let tt = t - 100;
            if tt < TAG_BYTE || tt > TAG_LONG_ARRAY {
                return Err(-3);
            }
            // typed payloads use the TDF (little-endian) layout
            let v = tdf_payload(r, tt)?;
            Ok(J::Typed(v))
        }
        _ => Err(-3),
    }
}

fn j_as_obj(j: &J) -> Option<&Vec<(String, J)>> {
    match j {
        J::Obj(o) => Some(o),
        _ => None,
    }
}

fn j_get<'a>(o: &'a [(String, J)], key: &str) -> Option<&'a J> {
    o.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

// numbers as JS would stringify them into an i64 for Long arrays
fn j_int64(j: &J) -> Option<i64> {
    match j {
        J::Int(n) => Some(*n),
        J::Float(f) => Some(*f as i64),
        _ => None,
    }
}

fn j_int_arr(a: &[J]) -> Result<Vec<i32>, i32> {
    let mut out = Vec::with_capacity(a.len());
    for it in a {
        match it {
            J::Int(n) => out.push(*n as i32),
            J::Float(f) => out.push(*f as i32),
            _ => return Err(-5),
        }
    }
    Ok(out)
}

fn j_long_arr(a: &[J]) -> Result<Vec<i64>, i32> {
    let mut out = Vec::with_capacity(a.len());
    for it in a {
        match j_int64(it) {
            Some(n) => out.push(n),
            None => return Err(-5),
        }
    }
    Ok(out)
}

// Generic conversion of a plain J value to NBT (typed wrappers stay typed).
fn conv_j(j: &J) -> Result<Val, i32> {
    match j {
        J::Str(s) => Ok(Val::String(s.clone())),
        J::Typed(v) => Ok(v.clone()),
        J::Int(n) => Ok(Val::Int(*n as i32)),
        J::Float(f) => Ok(Val::Double(*f)),
        J::Bool(b) => Ok(Val::Byte(if *b { 1 } else { 0 })),
        J::Null => Err(-5),
        J::Arr(a) => {
            let mut items = Vec::with_capacity(a.len());
            for it in a {
                items.push(conv_j(it)?);
            }
            let et = if items.is_empty() { 0 } else { type_of(&items[0]) };
            Ok(Val::List(et, items))
        }
        J::Obj(o) => {
            let mut entries = Vec::with_capacity(o.len());
            for (k, v) in o {
                entries.push((k.clone(), conv_j(v)?));
            }
            Ok(Val::Compound(entries))
        }
    }
}

fn norm_piece(j: &J) -> Result<Val, i32> {
    let o = j_as_obj(j).ok_or(-5)?;
    let mut entries: Vec<(String, Val)> = Vec::with_capacity(o.len());
    for (k, v) in o {
        let val = match k.as_str() {
            "BB" => match v {
                J::Arr(a) => Val::IntArray(j_int_arr(a)?),
                _ => conv_j(v)?,
            },
            "GD" | "Depth" | "depth" | "O" => match v {
                J::Int(n) => Val::Int(*n as i32),
                J::Float(f) => Val::Int(*f as i32),
                _ => conv_j(v)?,
            },
            "Entrances" => match v {
                J::Arr(a) => {
                    let mut items = Vec::with_capacity(a.len());
                    for e in a {
                        let ev = match e {
                            J::Arr(arr) => Val::IntArray(j_int_arr(arr)?),
                            _ => conv_j(e)?,
                        };
                        items.push(ev);
                    }
                    Val::List(TAG_COMPOUND, items)
                }
                _ => conv_j(v)?,
            },
            _ => conv_j(v)?,
        };
        entries.push((k.clone(), val));
    }
    Ok(Val::Compound(entries))
}

fn norm_start(j: &J) -> Result<Val, i32> {
    let o = j_as_obj(j).ok_or(-5)?;
    if let Some(J::Str(s)) = j_get(o, "id") {
        if s == "INVALID" {
            return Ok(comp(vec![("id", Val::String("INVALID".to_string()))]));
        }
    }
    let mut entries: Vec<(String, Val)> = Vec::with_capacity(o.len());
    for (k, v) in o {
        let val = match k.as_str() {
            "ChunkX" | "ChunkZ" => match v {
                J::Int(n) => Val::Int(*n as i32),
                J::Float(f) => Val::Int(*f as i32),
                _ => conv_j(v)?,
            },
            "BB" => match v {
                J::Arr(a) => Val::IntArray(j_int_arr(a)?),
                _ => conv_j(v)?,
            },
            "Children" | "pieces" => match v {
                J::Arr(a) => {
                    let mut items = Vec::with_capacity(a.len());
                    for p in a {
                        items.push(norm_piece(p)?);
                    }
                    Val::List(TAG_COMPOUND, items)
                }
                _ => conv_j(v)?,
            },
            "references" => match v {
                J::Arr(a) if !a.is_empty() && matches!(a[0], J::Int(_) | J::Float(_)) => {
                    Val::LongArray(j_long_arr(a)?)
                }
                _ => conv_j(v)?,
            },
            _ => {
                // nested plain compound: every numeric field becomes an Int
                if let J::Obj(inner) = v {
                    let mut changed = false;
                    let mut fields: Vec<(String, Val)> = Vec::with_capacity(inner.len());
                    for (kk, vv) in inner {
                        match vv {
                            J::Int(n) => {
                                changed = true;
                                fields.push((kk.clone(), Val::Int(*n as i32)));
                            }
                            J::Float(f) => {
                                changed = true;
                                fields.push((kk.clone(), Val::Int(*f as i32)));
                            }
                            _ => fields.push((kk.clone(), conv_j(vv)?)),
                        }
                    }
                    Val::Compound(fields)
                } else {
                    conv_j(v)?
                }
            }
        };
        entries.push((k.clone(), val));
    }
    Ok(Val::Compound(entries))
}

fn build_structures(raw_refs: &J, raw_starts: &J) -> Result<Val, i32> {
    let refs_obj = j_as_obj(raw_refs).ok_or(-5)?;
    let starts_obj = j_as_obj(raw_starts).ok_or(-5)?;
    let mut refs: Vec<(String, Val)> = Vec::with_capacity(refs_obj.len());
    for (k, v) in refs_obj {
        let val = match v {
            J::Arr(a) => Val::LongArray(j_long_arr(a)?),
            _ => conv_j(v)?,
        };
        refs.push((k.clone(), val));
    }
    let mut starts: Vec<(String, Val)> = Vec::with_capacity(starts_obj.len());
    for (k, v) in starts_obj {
        starts.push((k.clone(), norm_start(v)?));
    }
    Ok(comp(vec![
        ("References", Val::Compound(refs)),
        ("starts", Val::Compound(starts)),
    ]))
}

// ---------------------------------------------------------------------------
// table binary

struct Table {
    names: Vec<String>,
    props: Vec<Vec<(String, String)>>,
    state_name: Vec<u16>, // 65536
    state_props: Vec<u16>, // 65536 (0xffff = none)
    biome_names: Vec<String>, // 256 full names with minecraft:
    hm_motion: Vec<u8>,      // 4096
    hm_fluid: Vec<u8>,       // 4096
    light_filter: Vec<u8>,   // 65536
    light_emit: Vec<u8>,     // 65536
}

static mut INBUF: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut TABLE: Option<Table> = None;

fn parse_table(b: &[u8]) -> Result<Table, i32> {
    let mut r = Rdr::new(b);
    if r.u32le()? != 0x544a434d {
        return Err(-1); // "MCJT"
    }
    if r.u32le()? != 1 {
        return Err(-1);
    }
    let nn = r.u32le()? as usize;
    if nn > 65536 {
        return Err(-1);
    }
    let mut names = Vec::with_capacity(nn);
    for _ in 0..nn {
        names.push(r.str32()?);
    }
    let np = r.u32le()? as usize;
    if np > 65536 {
        return Err(-1);
    }
    let mut props = Vec::with_capacity(np);
    for _ in 0..np {
        let n = r.u32le()? as usize;
        if n > 4096 {
            return Err(-1);
        }
        let mut p = Vec::with_capacity(n);
        for _ in 0..n {
            let k = r.str32()?;
            let v = r.str32()?;
            p.push((k, v));
        }
        props.push(p);
    }
    let mut state_name = Vec::with_capacity(65536);
    let mut state_props = Vec::with_capacity(65536);
    for _ in 0..65536 {
        state_name.push(r.u16le()?);
        state_props.push(r.u16le()?);
    }
    let nb = r.u32le()? as usize;
    if nb != 256 {
        return Err(-1);
    }
    let mut biome_names = Vec::with_capacity(256);
    for _ in 0..nb {
        biome_names.push(r.str32()?);
    }
    let hm_motion = r.bytes(4096)?.to_vec();
    let hm_fluid = r.bytes(4096)?.to_vec();
    let light_filter = r.bytes(65536)?.to_vec();
    let light_emit = r.bytes(65536)?.to_vec();
    if r.remaining() != 0 {
        return Err(-1);
    }
    // sanity: state indices
    for i in 0..65536 {
        if (state_name[i] as usize) >= names.len() {
            return Err(-1);
        }
        if state_props[i] != 0xffff && (state_props[i] as usize) >= props.len() {
            return Err(-1);
        }
    }
    Ok(Table {
        names,
        props,
        state_name,
        state_props,
        biome_names,
        hm_motion,
        hm_fluid,
        light_filter,
        light_emit,
    })
}

// ---------------------------------------------------------------------------
// bit packing (most significant bit first inside each long, like packLongs)

fn bits_for(n: usize) -> u32 {
    let m = if n < 2 { 2 } else { n };
    let mut b = 0u32;
    while (1usize << b) < m {
        b += 1;
    }
    if b < 4 {
        4
    } else {
        b
    }
}

fn pack_longs(values: &[u16], bits: u32, count: usize) -> Vec<i64> {
    let per = 64 / bits as usize;
    let nlongs = (count + per - 1) / per;
    let mut longs = vec![0u64; nlongs];
    for i in 0..count {
        let v = values[i] as u64;
        let t = i * bits as usize;
        let li = t >> 6;
        let off = t & 63;
        if off + bits as usize <= 64 {
            let shift = 64 - off - bits as usize;
            longs[li] |= v << shift;
        } else {
            let hi = bits as usize - (64 - off);
            longs[li] |= v >> hi;
            let low = v & ((1u64 << hi) - 1);
            if li + 1 < nlongs {
                longs[li + 1] |= low << (64 - hi);
            }
        }
    }
    longs.into_iter().map(|x| x as i64).collect()
}

fn unpack_longs(longs: &[i64], bits: u32, count: usize) -> Result<Vec<u16>, i32> {
    if bits == 0 || bits > 32 {
        return Err(-1);
    }
    let mask: u64 = (1u64 << bits) - 1;
    let mut out = vec![0u16; count];
    for i in 0..count {
        let t = i * bits as usize;
        let li = t >> 6;
        let off = t & 63;
        if li >= longs.len() {
            return Err(-1);
        }
        let cur = longs[li] as u64;
        if off + bits as usize <= 64 {
            let shift = 64 - off - bits as usize;
            out[i] = ((cur >> shift) & mask) as u16;
        } else {
            let take = 64 - off;
            let hi_part = cur & ((1u64 << take) - 1);
            let next = if li + 1 < longs.len() {
                longs[li + 1] as u64
            } else {
                0
            };
            let rest = bits as usize - take;
            let lo_part = (next >> (64 - rest)) & ((1u64 << rest) - 1);
            out[i] = (((hi_part << rest) | lo_part) & mask) as u16;
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// lights: exact port of app/js/world/anvil.js computeLights with the table's
// filter/emit maps (indexed by the 16-bit engine state)

fn state_at(sections: &[u16], x: usize, y: i32, z: usize) -> u16 {
    let si = ((y + 64) >> 4) as usize;
    if si >= 24 {
        return 0;
    }
    sections[si * 4096 + ((((((y + 64) & 15) as usize) << 8) | (z << 4) | x))]
}

fn compute_lights(sections: &[u16], filter: &[u8], emit: &[u8]) -> (Vec<u8>, Vec<u8>) {
    let n = 16 * 16 * 384;
    let mut sky = vec![0u8; n];
    let mut blk = vec![0u8; n];
    let idx = |x: usize, y: i32, z: usize| -> usize { (((y + 64) as usize) << 8) | (z << 4) | x };
    let atten = |st: u16| -> i32 {
        let f = filter[st as usize] as i32;
        if f + 1 < 1 {
            1
        } else {
            f + 1
        }
    };
    let is_opaque = |st: u16| -> bool { filter[st as usize] >= 15 };
    const DIRS: [(i32, i32, i32); 6] = [
        (1, 0, 0),
        (-1, 0, 0),
        (0, 1, 0),
        (0, -1, 0),
        (0, 0, 1),
        (0, 0, -1),
    ];
    // sky light
    {
        let mut q: Vec<u32> = Vec::with_capacity(65536);
        for z in 0..16usize {
            for x in 0..16usize {
                let st = state_at(sections, x, 319, z);
                if !is_opaque(st) {
                    sky[idx(x, 319, z)] = 15;
                    q.push(((319 + 64) as u32) << 8 | ((z as u32) << 4) | x as u32 | (15u32 << 20));
                }
            }
        }
        let mut head = 0usize;
        while head < q.len() {
            let e = q[head];
            head += 1;
            let l = (e >> 20) as i32;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 4) & 15) as i32;
            let y = ((e >> 8) & 0x1ff) as i32 - 64;
            for d in 0..6 {
                let nx = x + DIRS[d].0;
                let ny = y + DIRS[d].1;
                let nz = z + DIRS[d].2;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < -64 || ny > 319 {
                    continue;
                }
                let nst = state_at(sections, nx as usize, ny, nz as usize);
                if is_opaque(nst) {
                    continue;
                }
                let nl = l - atten(nst);
                if nl <= 0 {
                    continue;
                }
                let i = idx(nx as usize, ny, nz as usize);
                if (nl as u8) > sky[i] {
                    sky[i] = nl as u8;
                    q.push(((ny + 64) as u32) << 8 | ((nz as u32) << 4) | nx as u32 | ((nl as u32) << 20));
                }
            }
        }
    }
    // block light
    {
        let mut q: Vec<u32> = Vec::with_capacity(65536);
        for y in -64..320i32 {
            for z in 0..16usize {
                for x in 0..16usize {
                    let st = state_at(sections, x, y, z);
                    let e = emit[st as usize] as i32;
                    if e > 0 {
                        blk[idx(x, y, z)] = e as u8;
                        q.push(((y + 64) as u32) << 8 | ((z as u32) << 4) | x as u32 | ((e as u32) << 20));
                    }
                }
            }
        }
        let mut head = 0usize;
        while head < q.len() {
            let e = q[head];
            head += 1;
            let l = (e >> 20) as i32;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 4) & 15) as i32;
            let y = ((e >> 8) & 0x1ff) as i32 - 64;
            for d in 0..6 {
                let nx = x + DIRS[d].0;
                let ny = y + DIRS[d].1;
                let nz = z + DIRS[d].2;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < -64 || ny > 319 {
                    continue;
                }
                let nst = state_at(sections, nx as usize, ny, nz as usize);
                if is_opaque(nst) {
                    continue;
                }
                let nl = l - atten(nst);
                if nl <= 0 {
                    continue;
                }
                let i = idx(nx as usize, ny, nz as usize);
                if (nl as u8) > blk[i] {
                    blk[i] = nl as u8;
                    q.push(((ny + 64) as u32) << 8 | ((nz as u32) << 4) | nx as u32 | ((nl as u32) << 20));
                }
            }
        }
    }
    (sky, blk)
}

// ---------------------------------------------------------------------------
// chunk encode

struct EncInput {
    cx: i32,
    cz: i32,
    data_version: i32,
    last_update: i64,
    inhabited: i64,
    present: [bool; 24],
    sections: Vec<u16>, // 24 * 4096
    biomes: Vec<u8>,    // 256
    props: HashMap<u32, Vec<(String, String)>>,
    block_entities: Val,
    entities: Val,
    scheduled: Val,
    fluid: Val,
    structures: Val,
}

fn parse_enc_input(b: &[u8]) -> Result<EncInput, i32> {
    let mut r = Rdr::new(b);
    if r.u32le()? != 0x434e4543 {
        return Err(-1); // "CENC"
    }
    if r.u32le()? != 1 {
        return Err(-1);
    }
    let cx = r.i32le()?;
    let cz = r.i32le()?;
    let data_version = r.i32le()?;
    let last_update = r.i64le()?;
    let inhabited = r.i64le()?;
    let mut present = [false; 24];
    let mut sections = vec![0u16; 24 * 4096];
    for s in 0..24 {
        let p = r.u8()?;
        present[s] = p != 0;
    }
    for s in 0..24 {
        if !present[s] {
            continue;
        }
        for i in 0..4096 {
            sections[s * 4096 + i] = r.u16le()?;
        }
    }
    let biomes = r.bytes(256)?.to_vec();
    let np = r.u32le()? as usize;
    let mut props: HashMap<u32, Vec<(String, String)>> = HashMap::new();
    for _ in 0..np {
        let cell = r.u32le()?;
        let n = r.u16le()? as usize;
        let mut list = Vec::with_capacity(n);
        for _ in 0..n {
            let k = r.str32()?;
            let v = r.str32()?;
            list.push((k, v));
        }
        props.insert(cell, list);
    }
    let block_entities = tdf_read(&mut r)?;
    let entities = tdf_read(&mut r)?;
    let scheduled = tdf_read(&mut r)?;
    let fluid = tdf_read(&mut r)?;
    let raw = jdf_read(&mut r, 0)?;
    let o = j_as_obj(&raw).ok_or(-1)?;
    let raw_refs = j_get(o, "References").ok_or(-1)?;
    let raw_starts = j_get(o, "starts").ok_or(-1)?;
    let structures = build_structures(raw_refs, raw_starts)?;
    if r.remaining() != 0 {
        return Err(-1);
    }
    Ok(EncInput {
        cx,
        cz,
        data_version,
        last_update,
        inhabited,
        present,
        sections,
        biomes,
        props,
        block_entities,
        entities,
        scheduled,
        fluid,
        structures,
    })
}

fn prop_key(props: &[(String, String)]) -> String {
    let mut idx: Vec<usize> = (0..props.len()).collect();
    idx.sort_by(|a, b| props[*a].0.cmp(&props[*b].0));
    let mut s = String::new();
    for (n, i) in idx.iter().enumerate() {
        if n > 0 {
            s.push(',');
        }
        s.push_str(&props[*i].0);
        s.push('=');
        s.push_str(&props[*i].1);
    }
    s
}

fn encode_chunk(t: &Table, inp: &EncInput) -> Result<Vec<u8>, i32> {
    let (sky, blk) = compute_lights(&inp.sections, &t.light_filter, &t.light_emit);

    let mut sections_v: Vec<Val> = Vec::with_capacity(24);
    let mut palettes_v: Vec<Val> = Vec::with_capacity(24);

    for sy in -4..=19i32 {
        let si = (sy + 4) as usize;
        struct Pal {
            name: String,
            meta: u8,
            id: u16,
            props: Vec<(String, String)>,
        }
        let mut palette: Vec<Pal> = vec![Pal {
            name: "minecraft:air".to_string(),
            meta: 0,
            id: 0,
            props: Vec::new(),
        }];
        let mut index: HashMap<String, usize> = HashMap::new();
        index.insert("minecraft:air@0".to_string(), 0);
        let mut values = vec![0u16; 4096];
        for i in 0..4096usize {
            let st = if inp.present[si] {
                inp.sections[si * 4096 + i]
            } else {
                0
            };
            if st == 0 {
                values[i] = 0;
                continue;
            }
            let id = st >> 4;
            let meta = (st & 15) as u8;
            let sd = ((id as usize) << 4) | meta as usize;
            let name = t.names[t.state_name[sd] as usize].clone();
            let mut props: Vec<(String, String)> = {
                let pi = t.state_props[sd];
                if pi == 0xffff {
                    Vec::new()
                } else {
                    t.props[pi as usize].clone()
                }
            };
            let cell = (si * 4096 + i) as u32;
            if let Some(ex) = inp.props.get(&cell) {
                for (k, v) in ex {
                    if let Some(slot) = props.iter_mut().find(|(pk, _)| pk.as_str() == k.as_str()) {
                        slot.1 = v.clone();
                    } else {
                        props.push((k.clone(), v.clone()));
                    }
                }
            }
            let key = format!("{}@{}|{}", name, meta, prop_key(&props));
            let pi = match index.get(&key) {
                Some(x) => *x,
                None => {
                    let x = palette.len();
                    index.insert(key, x);
                    palette.push(Pal {
                        name,
                        meta,
                        id,
                        props,
                    });
                    x
                }
            };
            values[i] = pi as u16;
        }
        let bits = bits_for(palette.len());
        let data = pack_longs(&values, bits, 4096);
        // per-section 4x4x4 biomes
        let mut biome_names: Vec<String> = Vec::new();
        let mut biome_index: HashMap<String, usize> = HashMap::new();
        let mut biome_values = vec![0u16; 64];
        for by in 0..4usize {
            for bz in 0..4usize {
                for bx in 0..4usize {
                    let cell = (by << 4) | (bz << 2) | bx;
                    let col = inp.biomes[(bz * 4) * 16 + (bx * 4)] as usize;
                    let name = t.biome_names[col].clone();
                    let pi = match biome_index.get(&name) {
                        Some(x) => *x,
                        None => {
                            let x = biome_names.len();
                            biome_index.insert(name.clone(), x);
                            biome_names.push(name);
                            x
                        }
                    };
                    biome_values[cell] = pi as u16;
                }
            }
        }
        let biome_bits = bits_for(biome_names.len());
        let biome_data = if biome_names.len() <= 1 {
            Vec::new()
        } else {
            pack_longs(&biome_values, biome_bits, 64)
        };
        // lights: nibble packed, exact JS index quirk for negative sections
        let mut sky_arr = vec![0u8; 2048];
        let mut blk_arr = vec![0u8; 2048];
        for ly in 0..16i32 {
            for z in 0..16usize {
                for x in 0..16usize {
                    let gy = (sy << 4) | ly;
                    let si_idx = ((ly as usize) << 8) | (z << 4) | x;
                    let byte_i = si_idx >> 1;
                    let (vsky, vblk) = if gy < 0 {
                        (0u8, 0u8)
                    } else {
                        let i = ((gy as usize) << 8) | (z << 4) | x;
                        (sky[i] & 15, blk[i] & 15)
                    };
                    if si_idx & 1 != 0 {
                        sky_arr[byte_i] |= vsky << 4;
                        blk_arr[byte_i] |= vblk << 4;
                    } else {
                        sky_arr[byte_i] = (sky_arr[byte_i] & 0xf0) | vsky;
                        blk_arr[byte_i] = (blk_arr[byte_i] & 0xf0) | vblk;
                    }
                }
            }
        }
        let pal_vals: Vec<Val> = palette
            .iter()
            .map(|p| {
                let mut e = vec![("Name".to_string(), Val::String(p.name.clone()))];
                if !p.props.is_empty() {
                    let pr: Vec<(String, Val)> = p
                        .props
                        .iter()
                        .map(|(k, v)| (k.clone(), Val::String(v.clone())))
                        .collect();
                    e.push(("Properties".to_string(), Val::Compound(pr)));
                }
                Val::Compound(e)
            })
            .collect();
        let bpal: Vec<Val> = biome_names
            .iter()
            .map(|n| comp(vec![("Name", Val::String(n.clone()))]))
            .collect();
        let sec_v = comp(vec![
            ("Y", Val::Byte(sy as i8)),
            (
                "block_states",
                comp(vec![
                    ("palette", Val::List(TAG_COMPOUND, pal_vals)),
                    (
                        "data",
                        Val::List(TAG_LONG, data.into_iter().map(Val::Long).collect()),
                    ),
                ]),
            ),
            (
                "biomes",
                comp(vec![
                    ("palette", Val::List(TAG_COMPOUND, bpal)),
                    (
                        "data",
                        Val::List(TAG_LONG, biome_data.into_iter().map(Val::Long).collect()),
                    ),
                ]),
            ),
            ("SkyLight", Val::ByteArray(sky_arr)),
            ("BlockLight", Val::ByteArray(blk_arr)),
        ]);
        sections_v.push(sec_v);
        let pvals: Vec<Val> = palette
            .iter()
            .map(|p| {
                comp(vec![
                    ("engineId", Val::Int(p.id as i32)),
                    ("meta", Val::Int(p.meta as i32)),
                ])
            })
            .collect();
        palettes_v.push(comp(vec![("entries", Val::List(TAG_COMPOUND, pvals))]));
    }

    // heightmaps
    let height_kind = |values: &mut [u16], kind: u8| {
        for z in 0..16usize {
            for x in 0..16usize {
                let mut h = 0u16;
                for y in (-64..=319i32).rev() {
                    let id = (state_at(&inp.sections, x, y, z) >> 4) as usize;
                    if id == 0 {
                        continue;
                    }
                    let ok = match kind {
                        0 => true,                                           // WORLD_SURFACE
                        1 => t.hm_motion[id] != 0,                            // MOTION_BLOCKING
                        _ => t.hm_motion[id] != 0 && t.hm_fluid[id] == 0,     // OCEAN_FLOOR
                    };
                    if ok {
                        h = (y + 1) as u16;
                        break;
                    }
                }
                values[z * 16 + x] = h;
            }
        }
    };
    let mut hm0 = vec![0u16; 256];
    let mut hm1 = vec![0u16; 256];
    let mut hm2 = vec![0u16; 256];
    height_kind(&mut hm0, 1);
    height_kind(&mut hm1, 0);
    height_kind(&mut hm2, 2);
    let hm_longs = |vals: &Vec<u16>| -> Val {
        Val::List(
            TAG_LONG,
            pack_longs(vals, 9, 256).into_iter().map(Val::Long).collect(),
        )
    };
    let heightmaps = comp(vec![
        ("MOTION_BLOCKING", hm_longs(&hm0)),
        ("WORLD_SURFACE", hm_longs(&hm1)),
        ("OCEAN_FLOOR", hm_longs(&hm2)),
    ]);

    let biomes_list: Vec<Val> = (0..256)
        .map(|i| Val::Byte(inp.biomes[i] as i8))
        .collect();
    let freebuff = comp(vec![
        ("format", Val::Int(2)),
        ("palettes", Val::List(TAG_COMPOUND, palettes_v)),
        ("biomes", Val::List(TAG_BYTE, biomes_list)),
    ]);

    let root = comp(vec![
        ("DataVersion", Val::Int(inp.data_version)),
        ("xPos", Val::Int(inp.cx)),
        ("zPos", Val::Int(inp.cz)),
        ("yPos", Val::Int(0)),
        ("Status", Val::String("minecraft:full".to_string())),
        ("LastUpdate", Val::Long(inp.last_update)),
        ("InhabitedTime", Val::Long(inp.inhabited)),
        ("sections", Val::List(TAG_COMPOUND, sections_v)),
        ("Heightmaps", heightmaps),
        ("block_entities", inp.block_entities.clone()),
        ("entities", inp.entities.clone()),
        ("scheduled_ticks", inp.scheduled.clone()),
        ("fluid_ticks", inp.fluid.clone()),
        ("PostProcessing", Val::List(TAG_LIST, Vec::new())),
        ("structures", inp.structures.clone()),
        ("Freebuff", freebuff),
    ]);
    nbt_write_root("", &root)
}

// ---------------------------------------------------------------------------
// chunk decode (port of nbtToChunk in app/js/world/anvil.js)

fn as_i64(v: &Val) -> Option<i64> {
    match v {
        Val::Byte(x) => Some(*x as i64),
        Val::Short(x) => Some(*x as i64),
        Val::Int(x) => Some(*x as i64),
        Val::Long(x) => Some(*x),
        Val::Float(x) => Some(*x as i64),
        Val::Double(x) => Some(*x as i64),
        _ => None,
    }
}

fn as_str(v: &Val) -> Option<&str> {
    match v {
        Val::String(s) => Some(s.as_str()),
        _ => None,
    }
}

fn cget<'a>(entries: &'a [(String, Val)], key: &str) -> Option<&'a Val> {
    entries.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn as_list(v: Option<&Val>) -> &[Val] {
    match v {
        Some(Val::List(_, items)) => items,
        _ => &[],
    }
}

struct DecProps {
    cell: u32,
    wl: bool,
    shape: Option<String>,
}

fn decode_chunk(b: &[u8]) -> Result<Vec<u8>, i32> {
    let (_, root) = nbt_read_root(b)?;
    let v = match &root {
        Val::Compound(e) => e,
        _ => return Err(-3),
    };
    let mut sections: Vec<Option<Vec<u16>>> = vec![None; 24];
    let mut props: Vec<DecProps> = Vec::new();
    let fb = match cget(v, "Freebuff") {
        Some(Val::Compound(e)) => Some(e),
        _ => None,
    };
    let palettes = as_list(fb.and_then(|e| cget(e, "palettes")));
    // Optional native 26.3 sections263 + matching dimension height. Chunks
    // without this tag keep the legacy 24-section decode and v1 CDEC bytes.
    let mut sections263: Vec<Option<Vec<u16>>> = vec![None; 24];
    let mut native_min_y: i32 = -64;
    let mut native_height: i32 = 384;
    if let Some(e) = fb {
        if let Some(x) = cget(e, "minY").and_then(as_i64) {
            native_min_y = x as i32;
        }
        if let Some(x) = cget(e, "height").and_then(as_i64) {
            native_height = x as i32;
        }
        let nlist = as_list(cget(e, "sections263"));
        for (si, item) in nlist.iter().enumerate().take(24) {
            let bytes = match item {
                Val::ByteArray(a) => a.as_slice(),
                _ => continue,
            };
            if bytes.len() != 8192 {
                continue;
            }
            let mut sec = vec![0u16; 4096];
            for i in 0..4096usize {
                sec[i] = (bytes[i * 2] as u16) | ((bytes[i * 2 + 1] as u16) << 8);
            }
            sections263[si] = Some(sec);
        }
    }
    let has_native = sections263.iter().any(|s| s.is_some());
    let list = as_list(cget(v, "sections"));
    for raw in list {
        let re = match raw {
            Val::Compound(e) => e,
            _ => {
                // JS treats a non-object raw as an empty section at Y 0
                sections[4] = None;
                continue;
            }
        };
        let sy = cget(re, "Y").and_then(as_i64).unwrap_or(0) as i32;
        if sy < -4 || sy > 19 {
            continue;
        }
        let bs = match cget(re, "block_states") {
            Some(Val::Compound(e)) => e,
            _ => &[][..],
        };
        let pal = as_list(cget(bs, "palette"));
        let ours = as_list(
            palettes
                .get((sy + 4) as usize)
                .and_then(|p| match p {
                    Val::Compound(e) => cget(e, "entries"),
                    _ => None,
                }),
        );
        let data_list = as_list(cget(bs, "data"));
        let data: Vec<i64> = data_list.iter().map(|x| as_i64(x).unwrap_or(0)).collect();
        let bits = bits_for(pal.len());
        let values = if !data.is_empty() {
            unpack_longs(&data, bits, 4096)?
        } else {
            vec![0u16; 4096]
        };
        let mut any = false;
        for i in 0..4096 {
            if values[i] != 0 {
                any = true;
                break;
            }
        }
        if !any {
            sections[(sy + 4) as usize] = None;
            continue;
        }
        let mut sec = vec![0u16; 4096];
        let mut my_props: Vec<(usize, bool, Option<String>)> = Vec::new();
        for (pi, entry) in pal.iter().enumerate() {
            let pr = match entry {
                Val::Compound(e) => cget(e, "Properties"),
                _ => None,
            };
            let pr = match pr {
                Some(Val::Compound(e)) => e,
                _ => continue,
            };
            let wl = matches!(cget(pr, "waterlogged"), Some(Val::String(s)) if s == "true");
            let shape = match cget(pr, "shape") {
                Some(Val::String(s)) => Some(s.clone()),
                _ => None,
            };
            if wl || shape.is_some() {
                my_props.push((pi, wl, shape));
            }
        }
        for i in 0..4096usize {
            let pi = values[i] as usize;
            let mine = ours.get(pi).and_then(|m| match m {
                Val::Compound(e) => Some(e),
                _ => None,
            });
            if let Some(m) = mine {
                let id = cget(m, "engineId").and_then(as_i64).unwrap_or(0) as i32;
                let meta = cget(m, "meta").and_then(as_i64).unwrap_or(0) as i32;
                sec[i] = (((id << 4) | (meta & 15)) & 0xffff) as u16;
            } else {
                sec[i] = 0;
            }
            if let Some((_, wl, shape)) = my_props.iter().find(|(p, _, _)| *p == pi) {
                props.push(DecProps {
                    cell: ((sy + 4) as u32) * 4096 + i as u32,
                    wl: *wl,
                    shape: shape.clone(),
                });
            }
        }
        sections[(sy + 4) as usize] = Some(sec);
    }
    // biomes
    let mut biomes = vec![0u8; 256];
    let bf = as_list(fb.and_then(|e| cget(e, "biomes")));
    for i in 0..256usize {
        if i < bf.len() {
            let x = as_i64(&bf[i]).unwrap_or(0);
            biomes[i] = (x & 0xff) as u8;
        }
    }
    // section biomes (raw list entries)
    let mut section_biomes: Vec<Option<Val>> = Vec::with_capacity(list.len());
    for raw in list {
        let bi = match raw {
            Val::Compound(e) => cget(e, "biomes").cloned(),
            _ => None,
        };
        section_biomes.push(bi);
    }
    let field_list = |key: &str| -> Vec<u8> {
        let val = match cget(v, key) {
            Some(x @ Val::List(_, _)) => x.clone(),
            _ => Val::List(TAG_COMPOUND, Vec::new()),
        };
        let mut w = Wtr::new(64);
        let _ = tdf_write_val(&mut w, &val);
        w.o
    };
    let block_entities = field_list("block_entities");
    let entities = field_list("entities");
    let scheduled = field_list("scheduled_ticks");
    let fluid = field_list("fluid_ticks");
    let structures = {
        let val = match cget(v, "structures") {
            Some(x) => x.clone(),
            None => comp(vec![
                ("References", Val::Compound(Vec::new())),
                ("starts", Val::Compound(Vec::new())),
            ]),
        };
        let mut w = Wtr::new(64);
        let _ = tdf_write_val(&mut w, &val);
        w.o
    };

    // output blob
    let mut w = Wtr::new(65536);
    w.bytes(b"CDEC");
    w.u32le(if has_native { 2 } else { 1 });
    let cx = cget(v, "xPos").and_then(as_i64).unwrap_or(0) as i32;
    let cz = cget(v, "zPos").and_then(as_i64).unwrap_or(0) as i32;
    w.bytes(&cx.to_le_bytes());
    w.bytes(&cz.to_le_bytes());
    // properties, sorted by cell for a stable order
    props.sort_by(|a, b| a.cell.cmp(&b.cell));
    if props.is_empty() {
        w.u8(0);
    } else {
        w.u8(1);
        w.u32le(props.len() as u32);
        for p in &props {
            w.u32le(p.cell);
            w.u8(if p.wl { 1 } else { 0 });
            match &p.shape {
                Some(s) => {
                    w.u8(1);
                    w.str32(s);
                }
                None => w.u8(0),
            }
        }
    }
    for s in 0..24 {
        match &sections[s] {
            Some(sec) => {
                w.u8(1);
                for x in sec {
                    w.u16le(*x);
                }
            }
            None => w.u8(0),
        }
    }
    w.bytes(&biomes);
    w.u32le(section_biomes.len() as u32);
    for sb in &section_biomes {
        match sb {
            Some(val) => {
                w.u8(1);
                let mut tw = Wtr::new(32);
                tdf_write_val(&mut tw, val)?;
                w.u32le(tw.o.len() as u32);
                w.bytes(&tw.o);
            }
            None => w.u8(0),
        }
    }
    for blob in [&block_entities, &entities, &scheduled, &fluid, &structures] {
        w.u32le(blob.len() as u32);
        w.bytes(blob);
    }
    if has_native {
        w.bytes(&native_min_y.to_le_bytes());
        w.bytes(&native_height.to_le_bytes());
        for s in 0..24 {
            match &sections263[s] {
                Some(sec) => {
                    w.u8(1);
                    for x in sec {
                        w.u16le(*x);
                    }
                }
                None => w.u8(0),
            }
        }
    }
    Ok(w.o)
}

// ---------------------------------------------------------------------------
// exports

fn slice_from<'a>(ptr: i32, len: i32) -> Result<&'a [u8], i32> {
    if ptr < 0 || len < 0 {
        return Err(-1);
    }
    let p = ptr as usize;
    let n = len as usize;
    // wasm32: linear memory addresses are < 4 GiB; trust the JS bridge
    Ok(unsafe { std::slice::from_raw_parts(p as *const u8, n) })
}

#[no_mangle]
pub extern "C" fn codec_version() -> i32 {
    1
}

#[no_mangle]
pub extern "C" fn codec_alloc(len: i32) -> i32 {
    if len < 0 {
        return 0;
    }
    unsafe {
        INBUF.clear();
        INBUF.resize(len as usize, 0);
        INBUF.as_ptr() as i32
    }
}

#[no_mangle]
pub extern "C" fn codec_out_ptr() -> i32 {
    unsafe { OUT.as_ptr() as i32 }
}

#[no_mangle]
pub extern "C" fn codec_out_len() -> i32 {
    unsafe { OUT.len() as i32 }
}

#[no_mangle]
pub extern "C" fn codec_setup(ptr: i32, len: i32) -> i32 {
    let b = match slice_from(ptr, len) {
        Ok(x) => x,
        Err(e) => return e,
    };
    match parse_table(b) {
        Ok(t) => {
            unsafe {
                TABLE = Some(t);
            }
            0
        }
        Err(e) => e,
    }
}

#[no_mangle]
pub extern "C" fn codec_nbt_encode(ptr: i32, len: i32) -> i32 {
    let b = match slice_from(ptr, len) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let mut r = Rdr::new(b);
    let res = (|| -> Result<Vec<u8>, i32> {
        let name = r.str32()?;
        let val = tdf_read(&mut r)?;
        if r.remaining() != 0 {
            return Err(-1);
        }
        nbt_write_root(&name, &val)
    })();
    match res {
        Ok(o) => {
            unsafe {
                OUT = o;
            }
            0
        }
        Err(e) => e,
    }
}

#[no_mangle]
pub extern "C" fn codec_nbt_decode(ptr: i32, len: i32) -> i32 {
    let b = match slice_from(ptr, len) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let res = (|| -> Result<Vec<u8>, i32> {
        let (name, val) = nbt_read_root(b)?;
        let mut w = Wtr::new(len as usize + 64);
        w.str32(&name);
        tdf_write_val(&mut w, &val)?;
        Ok(w.o)
    })();
    match res {
        Ok(o) => {
            unsafe {
                OUT = o;
            }
            0
        }
        Err(e) => e,
    }
}

#[no_mangle]
pub extern "C" fn codec_chunk_encode(ptr: i32, len: i32) -> i32 {
    let b = match slice_from(ptr, len) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let has_table = unsafe { TABLE.is_some() };
    if !has_table {
        return -4;
    }
    let res = (|| -> Result<Vec<u8>, i32> {
        let inp = parse_enc_input(b)?;
        let t = unsafe { TABLE.as_ref().unwrap() };
        encode_chunk(t, &inp)
    })();
    match res {
        Ok(o) => {
            unsafe {
                OUT = o;
            }
            0
        }
        Err(e) => e,
    }
}

#[no_mangle]
pub extern "C" fn codec_chunk_decode(ptr: i32, len: i32) -> i32 {
    let b = match slice_from(ptr, len) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let res = decode_chunk(b);
    match res {
        Ok(o) => {
            unsafe {
                OUT = o;
            }
            0
        }
        Err(e) => e,
    }
}
