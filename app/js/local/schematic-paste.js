// Paste and undo for imported schematics.
//
// This file has no imports: the singleplayer module builds it, and a module
// bundle may only reach the core through js/modules/shared.js. It works on a
// small "server" interface, so tests can drive it with a plain object:
//
//   getBlock(x,y,z)                    -> state
//   setBlock(x,y,z,state,opts)
//   blockEntitySnapshot(x,y,z)         -> snapshot or null
//   applyBlockEntity(x,y,z,snapshot)   -> true when it applied
//   clearBlockEntityAt(x,y,z)
//   itemIdOf(name)                     -> id or -1
//
// One paste records one undo. The record holds the old state of every cell the
// paste touches (and every air cell it clears), plus each cell's block entity,
// so undo also puts back chest items and sign text it replaced.

const ITEM_SLOTS = { chest: 27, barrel: 27, shulker_box: 27, undyed_shulker_box: 27, furnace: 3, lit_furnace: 3, blast_furnace: 3, lit_blast_furnace: 3, hopper: 5, dispenser: 9, dropper: 9, brewing_stand: 4 };

// Name lookup: itemIdOf wants the engine's own name form ("minecraft:diamond"
// or a mod's qualified name). A schematic writes the bare form just as often.
function lookupItem(server, name) {
  if (!server.itemIdOf || !name) return -1;
  const raw = String(name);
  const bare = raw.replace(/^minecraft:/, '');
  for (const n of [raw, bare, 'minecraft:' + bare]) {
    const id = server.itemIdOf(n);
    if (id != null && id >= 0) return id | 0;
  }
  return -1;
}

function toGameItem(it, server, warnings) {
  if (!it || !it.id) return null;
  const id = lookupItem(server, it.id);
  if (!(id >= 0)) {
    warnings.push('item ' + it.id + ' is not in this game table; that slot is empty');
    return null;
  }
  return { id: id | 0, count: Math.max(1, it.count | 0), damage: it.damage | 0, nbt: it.tag || null };
}

function slotArray(be, size, server, warnings) {
  const out = new Array(size).fill(null);
  for (const it of be.items || []) {
    const slot = it.slot | 0;
    if (slot < 0 || slot >= size) { warnings.push('an item sits outside the ' + size + '-slot container; it was dropped'); continue; }
    out[slot] = toGameItem(it, server, warnings);
  }
  return out;
}

function recordId(be, server, warnings) {
  if (typeof be.record === 'number') return be.record | 0;
  if (!be.record) return null;
  const id = lookupItem(server, be.record);
  if (!(id >= 0)) { warnings.push('record ' + be.record + ' is not in this game; the jukebox is empty'); return null; }
  return id | 0;
}

// Raw NBT of a mod block entity -> plain data for the mod's own block entity.
function modDataFrom(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const skip = new Set(['id', 'Id', 'x', 'y', 'z', 'keepPacked', 'Pos']);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (skip.has(k)) continue;
    out[k] = v && typeof v === 'bigint' ? Number(v) : v;
  }
  return out;
}

// Build the server-shaped block entity for one pasted cell, or null.
export function blockEntityForCell(cell, be, server, warnings = []) {
  if (!be) return null;
  const name = String(cell.name || '');
  if (name === 'chest' || name === 'trapped_chest' || name === 'barrel') {
    return { kind: 'chest', slots: slotArray(be, 27, server, warnings) };
  }
  if (name === 'shulker_box' || name === 'undyed_shulker_box') {
    return { kind: 'shulker', slots: slotArray(be, 27, server, warnings) };
  }
  if (name === 'furnace' || name === 'lit_furnace' || name === 'blast_furnace' || name === 'lit_blast_furnace') {
    return { kind: 'furnace', slots: slotArray(be, 3, server, warnings), variant: name.includes('blast') ? 'blast' : 'furnace' };
  }
  if (name === 'hopper') return { kind: 'hopper', slots: slotArray(be, 5, server, warnings) };
  if (name === 'dispenser' || name === 'dropper') return { kind: 'disp', slots: slotArray(be, 9, server, warnings) };
  if (name === 'brewing_stand') return { kind: 'brew', slots: slotArray(be, 4, server, warnings) };
  if (/_?sign$/.test(name)) {
    const lines = (be.lines || []).slice(0, 4).map((s) => String(s == null ? '' : s));
    while (lines.length < 4) lines.push('');
    return { kind: 'sign', lines };
  }
  if (/_?banner$/.test(name)) {
    return { kind: 'banner', base: be.base != null ? be.base | 0 : (cell.bannerColor | 0), patterns: (be.patterns || []).map((p) => ({ Pattern: String(p.Pattern), Color: p.Color | 0 })) };
  }
  if (name === 'jukebox') {
    const rec = recordId(be, server, warnings);
    return rec == null ? null : { kind: 'jukebox', record: rec };
  }
  if (cell.mod) return { kind: 'mod', modData: modDataFrom(be.raw) };
  if ((be.items && be.items.length) || (be.lines && be.lines.length) || be.patterns || be.record != null) {
    warnings.push('block entity data for ' + (name || be.id) + ' was not carried (this game has no such block entity)');
  }
  return null;
}

// A banner's base colour can come from its palette name when the file has no
// block entity for it.
function paletteBanner(cell) {
  if (cell.bannerColor == null || cell.bannerColor < 0) return null;
  if (!/_?banner$/.test(String(cell.name || ''))) return null;
  return { kind: 'banner', base: cell.bannerColor | 0, patterns: [] };
}

// pasteMapped(server, mapped, origin, opts) -> { record, placed, warnings }
// mapped: { placeable, blockEntities, warnings }
// opts: { name, clearAir, air }
export function pasteMapped(server, mapped, origin, opts = {}) {
  const warnings = [...((mapped && mapped.warnings) || [])];
  const byPos = new Map();
  for (const e of (mapped && mapped.blockEntities) || []) byPos.set(e.x + ',' + e.y + ',' + e.z, e);
  const list = (mapped && mapped.placeable) || [];
  const cells = [];
  for (const b of list) {
    cells.push({
      x: origin.x + b.x, y: origin.y + b.y, z: origin.z + b.z,
      state: b.state >>> 0, name: b.name, mod: !!b.mod,
      bannerColor: b.bannerColor,
      be: byPos.get(b.x + ',' + b.y + ',' + b.z) || null,
    });
  }
  const airCells = [];
  if (opts.clearAir) {
    for (const a of opts.air || []) airCells.push({ x: origin.x + a.x, y: origin.y + a.y, z: origin.z + a.z, state: 0, name: 'air' });
  }
  const record = {
    name: opts.name || (mapped && mapped.file) || 'schematic',
    dim: server.dim,
    origin: { ...origin },
    blockCount: cells.length,
    airCount: airCells.length,
    at: Date.now(),
    cells: [],
  };
  // 1. remember every cell before the first write
  for (const c of cells.concat(airCells)) {
    record.cells.push({
      x: c.x, y: c.y, z: c.z,
      state: server.getBlock(c.x, c.y, c.z) >>> 0,
      entity: server.blockEntitySnapshot ? server.blockEntitySnapshot(c.x, c.y, c.z) : null,
    });
  }
  // 2. write the blocks
  const writeOpts = { noRS: true, noGravity: true, noFluid: true };
  let placed = 0;
  // setBlock returns false only when it could not write (out of range, no
  // chunk); a plain write returns nothing, so count anything but false.
  for (const c of cells) { if (server.setBlock(c.x, c.y, c.z, c.state, writeOpts) !== false) placed++; }
  for (const c of airCells) server.setBlock(c.x, c.y, c.z, 0, writeOpts);
  // 3. put the contents in (after every block exists, so a container that
  //    setBlock just created is there to receive them)
  for (const c of cells) {
    if (!c.be) {
      const only = paletteBanner(c);
      if (only && server.applyBlockEntity) server.applyBlockEntity(c.x, c.y, c.z, only);
      continue;
    }
    const data = blockEntityForCell(c, c.be, server, warnings);
    if (!data) continue;
    const ok = server.applyBlockEntity ? server.applyBlockEntity(c.x, c.y, c.z, data) : false;
    if (!ok) warnings.push('block entity at ' + c.x + ',' + c.y + ',' + c.z + ' (' + c.name + ') was not applied');
  }
  return { record, placed, warnings: [...new Set(warnings)] };
}

// undoPaste(server, record) -> number of cells put back
export function undoPaste(server, record) {
  if (!record || !Array.isArray(record.cells)) return 0;
  if (server.dim !== undefined && record.dim !== undefined && server.dim !== record.dim) {
    throw new Error('The undo belongs to another dimension. Go back there first.');
  }
  const writeOpts = { noRS: true, noGravity: true, noFluid: true };
  // Restore the states first: this clears the containers the paste made and
  // brings back the blocks the paste replaced.
  for (const c of record.cells) server.setBlock(c.x, c.y, c.z, c.state >>> 0, writeOpts);
  // Then put the old contents back into the restored blocks.
  for (const c of record.cells) {
    if (server.clearBlockEntityAt) server.clearBlockEntityAt(c.x, c.y, c.z);
    if (c.entity && server.applyBlockEntity) server.applyBlockEntity(c.x, c.y, c.z, c.entity);
  }
  return record.cells.length;
}

export default { pasteMapped, undoPaste, blockEntityForCell };
