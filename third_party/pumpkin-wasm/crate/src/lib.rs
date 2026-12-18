// Pumpkin's protocol core, compiled to WASM for the browser tab.
//
// This crate is grafted into a patched copy of Pumpkin at build time (see
// ../build.mjs) and links the real `pumpkin-protocol` / `pumpkin-data` /
// `pumpkin-util` crates. Every packet below is a Pumpkin type. Nothing here
// re-implements a packet layout.
//
// ABI: no wasm-bindgen. Same style as the client's other wasm modules.
//   pw_alloc(len) -> ptr        scratch bytes for the caller to fill
//   pw_out_ptr() -> ptr         bytes produced by the last call
//   pw_protocol_version()       Pumpkin's CURRENT_MC_VERSION (777 for 26.3)
//   pw_status(ptr,len)          handshake + status request in, status reply out
//   pw_read_handshake(ptr,len)  [next_state u8][protocol i32 le]
//   pw_reset()                  drop the session, start a new one
//   pw_feed(ptr,len)            one client packet in, framed server packets out
//
// `pw_feed` receives one packet body (VarInt id + body, no length prefix) and
// writes zero or more length-prefixed packets, which is exactly what a socket
// carries. The client's own `Splitter` reads them.
//
// World model: a deterministic height field is generated from the chunk
// coordinate (no state, no saving). The server sends a square of chunks around
// the player, forgets the ones that leave it, and follows the player as it
// walks, so the world stays loaded in every direction.

use core::cell::{Cell, RefCell};

use pumpkin_data::dimension::Dimension;
use pumpkin_data::packet::CURRENT_MC_VERSION;
use pumpkin_protocol::{
    codec::bit_set::BitSet,
    java::client::config::{CFinishConfig, CKnownPacks},
    java::client::login::CLoginSuccess,
    java::client::play::{
        CChunkBatchEnd, CChunkBatchStart, CChunkData, CCenterChunk, CLogin, CPlayerPosition,
        CUnloadChunk, ChunkBlockEntity, ChunkHeightmaps, LightData, PlayerSpawnData,
    },
    java::client::status::CStatusResponse,
    java::packet_encoder::serialize_packet,
    java::server::handshake::SHandShake,
    java::server::login::SLoginStart,
    java::server::status::SStatusRequest,
    ClientPacket, ServerPacket, VarInt,
};
use pumpkin_util::math::vector3::Vector3;
use uuid::Uuid;

thread_local! {
    static IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static PHASE: RefCell<Phase> = const { RefCell::new(Phase::Handshake) };
    static CENTER: Cell<(i32, i32)> = const { Cell::new((i32::MIN, i32::MIN)) };
    static LOADED: RefCell<Vec<(i32, i32)>> = const { RefCell::new(Vec::new()) };
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Handshake,
    Status,
    Login,
    LoginAcknowledged,
    Config,
    Play,
}

fn put_out(bytes: Vec<u8>) -> i32 {
    let len = bytes.len() as i32;
    OUT.with(|o| *o.borrow_mut() = bytes);
    len
}

fn input(ptr: *const u8, len: u32) -> Vec<u8> {
    if ptr.is_null() || len == 0 {
        return Vec::new();
    }
    unsafe { core::slice::from_raw_parts(ptr, len as usize).to_vec() }
}

/// Drop one leading VarInt: the packet id that precedes every packet body.
fn take_var_int(rest: &mut &[u8]) -> Option<i32> {
    let mut value = 0i32;
    let mut shift = 0;
    for _ in 0..5 {
        let &b = rest.first()?;
        *rest = &rest[1..];
        value |= i32::from(b & 0x7f) << shift;
        if b & 0x80 == 0 {
            return Some(value);
        }
        shift += 7;
    }
    None
}

fn take_f64(rest: &mut &[u8]) -> Option<f64> {
    let (head, tail) = rest.split_at_checked(8)?;
    *rest = tail;
    Some(f64::from_be_bytes(head.try_into().ok()?))
}

fn take_f32(rest: &mut &[u8]) -> Option<f32> {
    let (head, tail) = rest.split_at_checked(4)?;
    *rest = tail;
    Some(f32::from_be_bytes(head.try_into().ok()?))
}

/// Length-prefix a packet body, the way a socket carries it.
fn frame(out: &mut Vec<u8>, body: &[u8]) {
    let mut v = body.len() as u32;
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
    out.extend_from_slice(body);
}

fn write_var_int(out: &mut Vec<u8>, v: i32) {
    let mut value = v as u32;
    loop {
        let mut b = (value & 0x7f) as u8;
        value >>= 7;
        if value != 0 {
            b |= 0x80;
        }
        out.push(b);
        if value == 0 {
            return;
        }
    }
}

fn serialize<P: ClientPacket>(packet: &P) -> Result<Vec<u8>, ()> {
    serialize_packet(packet, &CURRENT_MC_VERSION)
        .map(|b| b.to_vec())
        .map_err(|_| ())
}

// ---------------------------------------------------------------- scratch + basics

#[no_mangle]
pub extern "C" fn pw_alloc(len: u32) -> *mut u8 {
    IN.with(|i| {
        let mut v = i.borrow_mut();
        v.clear();
        v.resize(len as usize, 0);
        v.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn pw_out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn pw_protocol_version() -> i32 {
    CURRENT_MC_VERSION.protocol_version()
}

#[no_mangle]
pub extern "C" fn pw_reset() {
    PHASE.with(|p| *p.borrow_mut() = Phase::Handshake);
    OUT.with(|o| o.borrow_mut().clear());
    CENTER.with(|c| c.set((i32::MIN, i32::MIN)));
    LOADED.with(|l| l.borrow_mut().clear());
}

// ---------------------------------------------------------------- status

fn status_reply(out: &mut Vec<u8>) -> Result<(), ()> {
    let json = serde_json::json!({
        "version": {
            "name": format!("Pumpkin {} (wasm, stock protocol)", CURRENT_MC_VERSION),
            "protocol": CURRENT_MC_VERSION.protocol_version()
        },
        "players": { "max": 8, "online": 1, "sample": [] },
        "description": { "text": "Pumpkin in the browser tab (WASM)" },
        "enforcesSecureChat": false
    })
    .to_string();
    let body = serialize(&CStatusResponse::new(json))?;
    frame(out, &body);
    Ok(())
}

/// Answer a server list ping. Input is the raw handshake + status request.
#[no_mangle]
pub extern "C" fn pw_status(ptr: *const u8, len: u32) -> i32 {
    let bytes = input(ptr, len);
    let mut rest: &[u8] = &bytes;
    if take_var_int(&mut rest).is_none()
        || SHandShake::read(&mut rest, &CURRENT_MC_VERSION).is_err()
        || take_var_int(&mut rest).is_none()
        || SStatusRequest::read(&mut rest, &CURRENT_MC_VERSION).is_err()
    {
        return -1;
    }
    let mut out = Vec::new();
    match status_reply(&mut out) {
        Ok(()) => put_out(out),
        Err(()) => -3,
    }
}

#[no_mangle]
pub extern "C" fn pw_read_handshake(ptr: *const u8, len: u32) -> i32 {
    let bytes = input(ptr, len);
    let mut rest: &[u8] = &bytes;
    if take_var_int(&mut rest).is_none() {
        return -1;
    }
    let hs = match SHandShake::read(&mut rest, &CURRENT_MC_VERSION) {
        Ok(hs) => hs,
        Err(_) => return -1,
    };
    let mut out = Vec::with_capacity(5);
    out.push(hs.next_state as u8);
    out.extend_from_slice(&hs.protocol_version.0.to_le_bytes());
    put_out(out)
}

// ---------------------------------------------------------------- terrain

const SECTIONS: usize = 24; // overworld -64..320, 384 blocks
const MIN_Y: i32 = -64;
const RADIUS: i32 = 4; // 9x9 chunks around the player

// Block state ids as the client's own block table numbers them.
const AIR: i32 = 0;
const STONE: i32 = 1;
const GRASS: i32 = 9;
const DIRT: i32 = 10;
const BEDROCK: i32 = 88;

/// Deterministic value in 0..1 for a lattice point.
fn hash2(x: i32, z: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x27d4_eb2d) ^ (z as u32).wrapping_mul(0x1656_67b1);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2545_f491);
    h ^= h >> 13;
    (h & 0xffff) as f32 / 65535.0
}

/// Smooth value noise in -1..1 over a unit lattice.
fn noise2(x: f32, z: f32) -> f32 {
    let x0 = x.floor();
    let z0 = z.floor();
    let fx = x - x0;
    let fz = z - z0;
    let sx = fx * fx * (3.0 - 2.0 * fx);
    let sz = fz * fz * (3.0 - 2.0 * fz);
    let (xi, zi) = (x0 as i32, z0 as i32);
    let a = hash2(xi, zi);
    let b = hash2(xi + 1, zi);
    let c = hash2(xi, zi + 1);
    let d = hash2(xi + 1, zi + 1);
    let top = a + (b - a) * sx;
    let bottom = c + (d - c) * sx;
    (top + (bottom - top) * sz) * 2.0 - 1.0
}

/// Height of the top solid block at a world column.
fn height_at(x: i32, z: i32) -> i32 {
    let hills = noise2(x as f32 * 0.0125, z as f32 * 0.0125);
    let bumps = noise2(x as f32 * 0.05 + 31.0, z as f32 * 0.05 + 17.0);
    let h = 64.0 + hills * 14.0 + bumps * 4.0;
    (h as i32).clamp(46, 92)
}

fn block_at(y: i32, h: i32) -> i32 {
    if y == MIN_Y {
        return BEDROCK;
    }
    if y < h - 3 {
        return STONE;
    }
    if y < h {
        return DIRT;
    }
    if y == h {
        return GRASS;
    }
    AIR
}

/// One section: counts, block container, biome container.
fn section_body(states: &[i32; 4096]) -> Vec<u8> {
    let mut palette: Vec<i32> = Vec::with_capacity(8);
    let mut non_empty = 0i16;
    for &state in states.iter() {
        if state != AIR {
            non_empty += 1;
        }
        if !palette.contains(&state) {
            palette.push(state);
        }
    }
    let mut out = Vec::with_capacity(2720);
    out.extend_from_slice(&non_empty.to_be_bytes());
    out.extend_from_slice(&0i16.to_be_bytes()); // fluid count
    if palette.len() == 1 {
        out.push(0);
        write_var_int(&mut out, palette[0]);
    } else {
        let bits = 4usize; // palette stays under 16 entries (air, stone, dirt, grass)
        out.push(bits as u8);
        write_var_int(&mut out, palette.len() as i32);
        for &state in &palette {
            write_var_int(&mut out, state);
        }
        const PER_LONG: usize = 16;
        for long in 0..(4096 / PER_LONG) {
            let mut value = 0u64;
            for entry in 0..PER_LONG {
                let index = palette
                    .iter()
                    .position(|&p| p == states[long * PER_LONG + entry])
                    .unwrap_or(0) as u64;
                value |= index << (entry * 4);
            }
            out.extend_from_slice(&value.to_be_bytes());
        }
    }
    out.push(0); // biome palette: single entry, 0 bits
    write_var_int(&mut out, 0); // minecraft:plains
    out
}

/// Section bytes, light and the lowest terrain height for one chunk.
fn chunk_payload(cx: i32, cz: i32) -> (Vec<u8>, LightData) {
    let mut heights = [[0i32; 16]; 16];
    let mut min_h = i32::MAX;
    for z in 0..16 {
        for x in 0..16 {
            let h = height_at(cx * 16 + x as i32, cz * 16 + z as i32);
            heights[z][x] = h;
            if h < min_h {
                min_h = h;
            }
        }
    }

    let mut data = Vec::with_capacity(SECTIONS * 2720);
    let mut states = [AIR; 4096];
    for section in 0..SECTIONS {
        let base = MIN_Y + (section as i32) * 16;
        for y in 0..16 {
            let wy = base + y;
            for z in 0..16 {
                for x in 0..16 {
                    let index = ((y as usize) << 8) | (z << 4) | x;
                    states[index] = block_at(wy, heights[z][x]);
                }
            }
        }
        data.extend_from_slice(&section_body(&states));
    }

    // Sky light for every section that can see the sky; lower sections stay dark.
    let first = (((min_h - 16) - MIN_Y) / 16).clamp(0, SECTIONS as i32) as usize;
    let mut mask = 0i64;
    for section in first..SECTIONS {
        // The client maps mask bit i to section i - 1.
        mask |= 1i64 << (section + 1);
    }
    let light = LightData {
        trust_edges: false,
        sky_light_mask: BitSet(Box::new([mask])),
        block_light_mask: BitSet(Box::new([])),
        empty_sky_light_mask: BitSet(Box::new([])),
        empty_block_light_mask: BitSet(Box::new([])),
        sky_light_arrays: vec![vec![0xffu8; 2048]; SECTIONS - first],
        block_light_arrays: Vec::new(),
    };
    (data, light)
}

fn send_chunk(out: &mut Vec<u8>, cx: i32, cz: i32) -> Result<(), ()> {
    let (data, light) = chunk_payload(cx, cz);
    let chunk = CChunkData::new(
        cx,
        cz,
        ChunkHeightmaps::default(),
        &data,
        Vec::<ChunkBlockEntity>::new(),
        light,
    );
    let body = serialize(&chunk)?;
    frame(out, &body);
    Ok(())
}

fn in_square(x: i32, z: i32, cx: i32, cz: i32) -> bool {
    (x - cx).abs() <= RADIUS && (z - cz).abs() <= RADIUS
}

/// Send a whole square of chunks, or only the ones not loaded yet.
fn send_square(out: &mut Vec<u8>, cx: i32, cz: i32, only_new: bool) -> Result<u16, ()> {
    let mut sent = 0u16;
    let old = LOADED.with(|l| l.borrow().clone());
    frame(out, &serialize(&CChunkBatchStart)?);
    let mut loaded_now: Vec<(i32, i32)> = Vec::with_capacity(((RADIUS * 2 + 1) * (RADIUS * 2 + 1)) as usize);
    for dz in -RADIUS..=RADIUS {
        for dx in -RADIUS..=RADIUS {
            let (x, z) = (cx + dx, cz + dz);
            loaded_now.push((x, z));
            if only_new && old.contains(&(x, z)) {
                continue;
            }
            send_chunk(out, x, z)?;
            sent += 1;
        }
    }
    frame(out, &serialize(&CChunkBatchEnd::new(sent))?);
    LOADED.with(|l| *l.borrow_mut() = loaded_now);
    Ok(sent)
}

/// Move the loaded square to a new center: forget the leaving chunks, send the new ones.
fn move_center(out: &mut Vec<u8>, cx: i32, cz: i32) -> Result<(), ()> {
    let old = LOADED.with(|l| l.borrow().clone());
    for (x, z) in old {
        if !in_square(x, z, cx, cz) {
            frame(out, &serialize(&CUnloadChunk::new(x, z))?);
        }
    }
    send_square(out, cx, cz, true)?;
    frame(out, &serialize(&CCenterChunk {
        chunk_x: VarInt(cx),
        chunk_z: VarInt(cz),
    })?);
    CENTER.with(|c| c.set((cx, cz)));
    Ok(())
}

fn follow_player(out: &mut Vec<u8>, x: f64, z: f64) {
    if !x.is_finite() || !z.is_finite() {
        return;
    }
    let cx = (x.floor() as i32) >> 4;
    let cz = (z.floor() as i32) >> 4;
    let current = CENTER.get();
    if (cx, cz) != current {
        let _ = move_center(out, cx, cz);
    }
}

/// Spawn packet, position, and the first square of chunks.
fn send_play_start(out: &mut Vec<u8>) -> Result<(), ()> {
    let spawn_h = height_at(0, 0);
    let spawn_y = (spawn_h + 1) as f64;
    let dimension_names = [String::from("minecraft:overworld")];
    let spawn = PlayerSpawnData::new(
        Dimension::OVERWORLD,
        0,    // hashed seed
        1,    // creative
        -1,   // no previous game mode
        false,
        false, // not a flat world: terrain has hills
        None,
        VarInt(0),
        VarInt(spawn_h + 1),
    );
    let login = CLogin::new(
        1,
        false,
        &dimension_names,
        VarInt(8),
        VarInt(RADIUS + 1),
        VarInt(RADIUS + 1),
        false,
        true,
        false,
        spawn,
        false,
        false,
    );
    frame(out, &serialize(&login)?);

    let position = CPlayerPosition::new(
        VarInt(1),
        Vector3::new(0.5, spawn_y, 0.5),
        Vector3::new(0.0, 0.0, 0.0),
        0.0,
        0.0,
        Vec::new(),
    );
    frame(out, &serialize(&position)?);

    frame(out, &serialize(&CCenterChunk {
        chunk_x: VarInt(0),
        chunk_z: VarInt(0),
    })?);
    send_square(out, 0, 0, false)?;
    CENTER.with(|c| c.set((0, 0)));
    Ok(())
}

// ---------------------------------------------------------------- session

/// Feed one client packet; get the framed server packets back.
#[no_mangle]
pub extern "C" fn pw_feed(ptr: *const u8, len: u32) -> i32 {
    let bytes = input(ptr, len);
    let mut rest: &[u8] = &bytes;
    let Some(id) = take_var_int(&mut rest) else {
        return -1;
    };
    let phase = PHASE.with(|p| *p.borrow());
    let mut out = Vec::new();

    match phase {
        // First packet from a client is the handshake (id 0). Next state 1 is a
        // server list ping, 2 is a login, 3 is a transfer.
        Phase::Handshake => {
            if id != 0 {
                return -2;
            }
            let Ok(hs) = SHandShake::read(&mut rest, &CURRENT_MC_VERSION) else {
                return -2;
            };
            match hs.next_state as u8 {
                1 => PHASE.with(|p| *p.borrow_mut() = Phase::Status),
                2 | 3 => PHASE.with(|p| *p.borrow_mut() = Phase::Login),
                _ => return -2,
            }
        }

        Phase::Status => {
            // Status request (id 0) only; the ping/pong that follows is answered
            // by dropping it, which the client accepts.
            if id == 0 {
                if status_reply(&mut out).is_err() {
                    return -3;
                }
            }
        }

        // Login start: name and UUID. Offline mode, so the client's UUID stands.
        Phase::Login => {
            if id != 0 {
                return -2;
            }
            let Ok(start) = SLoginStart::read(&mut rest, &CURRENT_MC_VERSION) else {
                return -2;
            };
            let session_id = Uuid::from_u128(0x6772_6176_7275_7374_0000_0000_0000_0001);
            let ok = serialize(&CLoginSuccess::new(
                &start.uuid,
                &start.name,
                &[],
                false,
                session_id,
            ));
            let Ok(body) = ok else { return -3 };
            frame(&mut out, &body);
            PHASE.with(|p| *p.borrow_mut() = Phase::LoginAcknowledged);
        }

        // Login acknowledged (id 3): configuration begins.
        Phase::LoginAcknowledged => {
            if id != 3 {
                return -2;
            }
            let known = serialize(&CKnownPacks::new(&[]));
            let finish = serialize(&CFinishConfig);
            let (Ok(known), Ok(finish)) = (known, finish) else {
                return -3;
            };
            frame(&mut out, &known);
            frame(&mut out, &finish);
            PHASE.with(|p| *p.borrow_mut() = Phase::Config);
        }

        // Configuration: the client answers the known packs and the finish.
        // On the finish, the world starts: join packet, position, chunks.
        Phase::Config => {
            if id == 3 {
                if send_play_start(&mut out).is_err() {
                    return -3;
                }
                PHASE.with(|p| *p.borrow_mut() = Phase::Play);
            }
        }

        // Play: follow the player so the loaded chunks move with it. Keep alive
        // replies, batch acks and every other packet are accepted and dropped.
        Phase::Play => match id {
            30 => {
                // move_player_pos: x, y, z (f64), flags
                let (Some(x), Some(_y), Some(z)) = (take_f64(&mut rest), take_f64(&mut rest), take_f64(&mut rest)) else {
                    return -2;
                };
                follow_player(&mut out, x, z);
            }
            31 => {
                // move_player_pos_rot: x, y, z (f64), yaw, pitch (f32), flags
                let (Some(x), Some(_y), Some(z)) = (take_f64(&mut rest), take_f64(&mut rest), take_f64(&mut rest)) else {
                    return -2;
                };
                let _ = take_f32(&mut rest);
                let _ = take_f32(&mut rest);
                follow_player(&mut out, x, z);
            }
            _ => {}
        },
    }

    put_out(out)
}
