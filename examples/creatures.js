//mcjs-module {"id":"creatures","name":"Creatures","version":"1.2.0","apiVersion":1,"core":"core@1","type":"js","entry":"creatures.js","description":"Wild creatures, a craftable capture ball, turn battles with the type rule, levels and XP, evolution lines, a party of six with an on-screen panel, a PC box and a heal station.","permissions":["content","world","player","storage","chat","commands"]}
//
// Creatures 1.2.0 — the creature game built on our own modding API.
//
// New in 1.2.0
//   Levels and XP   every creature has a level (1..50) and XP, both saved.
//                   A win gives XP, a catch gives XP. A level up raises max
//                   health and attack, prints a line, and the party list and
//                   the HUD show the new numbers.
//   Evolution       eight species in three lines. A creature that reaches its
//                   evolution level changes species and stats and stays that
//                   way ("Mossling evolved into Budhorn").
//   PC box          one block, 30 slots. Right-click it: a box screen opens.
//                   Click a party row to put that creature away; click a box
//                   slot to take one back into the party (cap 6).
//   Ball is used up the ball takes one item from the stack per throw through
//                   api.consumeHeldItem(1), and it is craftable (1 iron ingot
//                   and 4 redstone give 4 balls).
//   Party HUD       a small panel with name, level and a health bar for every
//                   party member, drawn with api.onHud.
//
// Kept from 1.0.0: the four base species' bodies and capture rates, the battle
// turn and the type rule (water > fire > grass > water), the heal station, the
// save data and the commands.
//
// Engine calls this mod relies on (both documented in docs/modding-api.md):
//   api.onUseEntity(fn)      a right-click on an entity, before the game acts
//   api.consumeHeldItem(n)   take n items from the stack in the hand
//   api.onHud(fn)            draw a panel after the HUD, before any screen
//   api.registerScreen / api.openScreen for the box screen
//
// No imports: the runtime runs this file inside a module blob.

// ---------------------------------------------------------------- PNG writer

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf, start, end) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function adler32(buf) {
  let a = 1, b = 0;
  for (let i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function png16(draw) {
  const n = 16, stride = n * 4 + 1;
  const raw = new Uint8Array(n * stride);
  for (let y = 0; y < n; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < n; x++) {
      const p = draw(x, y) || [0, 0, 0, 0];
      const o = y * stride + 1 + x * 4;
      raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; raw[o + 3] = p[3] === undefined ? 255 : p[3];
    }
  }
  const z = new Uint8Array(2 + 5 + raw.length + 4);
  z[0] = 0x78; z[1] = 0x01;
  z[2] = 1;
  z[3] = raw.length & 255; z[4] = (raw.length >>> 8) & 255;
  z[5] = (~raw.length) & 255; z[6] = ((~raw.length) >>> 8) & 255;
  z.set(raw, 7);
  new DataView(z.buffer).setUint32(7 + raw.length, adler32(raw));
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, n); hv.setUint32(4, n);
  ihdr[8] = 8; ihdr[9] = 6;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', z), pngChunk('IEND', new Uint8Array(0))];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- textures

const RED = [206, 62, 58, 255];
const WHITE = [238, 238, 232, 255];
const WHITE_DARK = [198, 198, 192, 255];
const BLACK = [34, 34, 38, 255];
const METAL = [160, 164, 172, 255];
const METAL_DARK = [104, 108, 116, 255];
const SCREEN_BLUE = [62, 132, 196, 255];
const CLEAR = [0, 0, 0, 0];

const TEX = {
  ball: png16((x, y) => {
    const d = Math.sqrt((x - 7.5) ** 2 + (y - 7.5) ** 2);
    if (d > 6.6) return CLEAR;
    if (d > 5.6) return BLACK;
    if (Math.abs(y - 7.5) < 1.2) return BLACK;
    if (d > 4.4 && ((x + y) % 5 === 0)) return WHITE_DARK;
    return y < 7 ? RED : WHITE;
  }),
  healTop: png16((x, y) => {
    if (x < 2 || y < 2 || x > 13 || y > 13) return METAL_DARK;
    if ((x > 5 && x < 10 && y > 3 && y < 12) || (y > 5 && y < 10 && x > 3 && x < 12)) return RED;
    return x % 4 === 0 ? WHITE_DARK : WHITE;
  }),
  healSide: png16((x, y) => {
    if (y < 2) return WHITE;
    if (y === 2) return WHITE_DARK;
    if (y > 12) return METAL_DARK;
    if (x % 5 === 0) return METAL_DARK;
    return x % 5 === 3 ? WHITE : METAL;
  }),
  // PC box: a dark machine with a blue screen and a light rim.
  boxTop: png16((x, y) => {
    if (x < 2 || y < 2 || x > 13 || y > 13) return METAL_DARK;
    if (x > 4 && x < 11 && y > 4 && y < 11) return SCREEN_BLUE;
    return x % 4 === 0 ? WHITE_DARK : METAL;
  }),
  boxSide: png16((x, y) => {
    if (y < 2) return METAL;
    if (y === 2) return WHITE_DARK;
    if (y > 12) return METAL_DARK;
    if (x % 5 === 0) return METAL_DARK;
    if (y > 5 && y < 10 && x > 9) return SCREEN_BLUE;
    return METAL;
  }),
};

// ---------------------------------------------------------------- data

// Eight species in three lines. `evolvesTo` / `evolveLevel` make a line; a
// species with no `evolvesTo` is the end of its line. `mob` is the engine body
// the creature borrows: 95 wolf, 92 cow, 91 sheep, 90 pig, 93 chicken.
const SPECIES = [
  { id: 'mossling', name: 'Mossling', type: 'grass', hp: 28, atk: 5, colour: 0x5CA84A, capture: 0.55, mob: 90, line: 'grass', evolvesTo: 'budhorn', evolveLevel: 5, wild: true },
  { id: 'budhorn', name: 'Budhorn', type: 'grass', hp: 34, atk: 6, colour: 0x3E8C3A, capture: 0.32, mob: 90, line: 'grass', evolvesTo: 'thornex', evolveLevel: 10 },
  { id: 'thornex', name: 'Thornex', type: 'grass', hp: 42, atk: 8, colour: 0x2A6B2E, capture: 0.18, mob: 92, line: 'grass' },
  { id: 'tidefin', name: 'Tidefin', type: 'water', hp: 30, atk: 6, colour: 0x3B7BD4, capture: 0.50, mob: 91, line: 'water', evolvesTo: 'wavecrest', evolveLevel: 6, wild: true },
  { id: 'wavecrest', name: 'Wavecrest', type: 'water', hp: 40, atk: 8, colour: 0x2557A8, capture: 0.28, mob: 91, line: 'water' },
  { id: 'emberpup', name: 'Emberpup', type: 'fire', hp: 26, atk: 7, colour: 0xE0662A, capture: 0.45, mob: 95, line: 'fire', wild: true },
  { id: 'cinderbat', name: 'Cinderbat', type: 'fire', hp: 18, atk: 8, colour: 0x8E3B2A, capture: 0.35, mob: 93, line: 'fire', wild: true },
  { id: 'dewdrop', name: 'Dewdrop', type: 'water', hp: 22, atk: 4, colour: 0x66C6D8, capture: 0.70, mob: 93, line: 'water', wild: true },
];

const BEATS = { water: 'fire', fire: 'grass', grass: 'water' };
const MAX_LEVEL = 50;
const MAX_PARTY = 6;
const BOX_SLOTS = 30;
const WILD_TARGET = 3;
const SPAWN_MIN = 6;
const SPAWN_MAX = 14;
const RESPAWN_TICKS = 200;
const XP_WIN_BASE = 40;
const XP_WIN_PER_LEVEL = 5;
const XP_CATCH = 30;

// A level raises both numbers: health from the species health, attack from the
// species attack (+1 every third level). Level 1 is the table value.
function maxHealthOf(sp, level) {
  const lv = Math.max(1, Math.min(MAX_LEVEL, level | 0));
  return sp.hp + Math.floor((lv - 1) * sp.hp * 0.06);
}
function attackOf(sp, level) {
  const lv = Math.max(1, Math.min(MAX_LEVEL, level | 0));
  return sp.atk + Math.floor((lv - 1) / 3);
}
// XP to reach the next level, from the current one.
function xpToNext(level) {
  const lv = Math.max(1, Math.min(MAX_LEVEL, level | 0));
  return 20 + lv * 8;
}

function typeMultiplier(attackType, defendType) {
  if (BEATS[attackType] === defendType) return 2;
  if (BEATS[defendType] === attackType) return 0.5;
  return 1;
}

export function activate(api) {
  const speciesById = new Map(SPECIES.map((s) => [s.id, s]));
  const stats = { spawned: 0, caught: 0, battles: 0, wins: 0, healed: 0, throws: 0, levelUps: 0, evolutions: 0, boxed: 0 };
  let tickCount = 0;
  let lastPlayer = null;
  let quiet = false;

  const say = (text) => { try { api.chat(text); } catch {} };
  const bar = (text) => { try { api.actionBar(text); } catch {} };
  const rnd = () => Math.random();

  // ------------------------------------------------------------ content

  const heal = api.registerBlock({
    name: 'heal_station', displayName: 'Heal Station', hardness: 1.6, opaque: true,
    variants: [{
      textures: { top: TEX.healTop, all: TEX.healSide },
      elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: {
        down: { texture: '#all', uv: [0, 0, 16, 16] }, up: { texture: '#top', uv: [0, 0, 16, 16] },
        north: { texture: '#all', uv: [0, 0, 16, 16] }, south: { texture: '#all', uv: [0, 0, 16, 16] },
        west: { texture: '#all', uv: [0, 0, 16, 16] }, east: { texture: '#all', uv: [0, 0, 16, 16] },
      } }],
    }],
  });
  // A fresh id: the block table gives this mod the next free numbers, so the
  // box sits above the heal station and above every 1.0.0 id.
  const boxBlock = api.registerBlock({
    name: 'pc_box', displayName: 'PC Box', hardness: 1.6, opaque: true,
    variants: [{
      textures: { top: TEX.boxTop, all: TEX.boxSide },
      elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: {
        down: { texture: '#all', uv: [0, 0, 16, 16] }, up: { texture: '#top', uv: [0, 0, 16, 16] },
        north: { texture: '#all', uv: [0, 0, 16, 16] }, south: { texture: '#all', uv: [0, 0, 16, 16] },
        west: { texture: '#all', uv: [0, 0, 16, 16] }, east: { texture: '#all', uv: [0, 0, 16, 16] },
      } }],
    }],
  });
  const ball = api.registerItem({ name: 'capture_ball', displayName: 'Capture Ball', texture: TEX.ball, stackSize: 16 });

  api.registerCreativeItem({ item: ball.id, tab: 'functional' });
  api.registerCreativeItem({ item: heal.id, tab: 'functional' });
  api.registerCreativeItem({ item: boxBlock.id, tab: 'functional' });

  // 1 iron ingot and 4 redstone give 4 balls. Shaped, 3 wide.
  api.registerRecipe({
    result: { id: ball.id, count: 4 },
    shape: [' R ', 'RIR', ' R '],
    keys: { R: { id: 331 }, I: { id: 265 } },
  });

  // ------------------------------------------------------------ engine

  function mobs() {
    try {
      const g = typeof api.game === 'function' ? api.game() : null;
      const s = g && g.localServer;
      return s && s.mobs && s.mobs.list ? s.mobs : null;
    } catch { return null; }
  }

  // ------------------------------------------------------------ data

  const data = () => api.data;
  const read = (k, fallback) => {
    const v = data().get(k);
    return v === undefined || v === null ? fallback : JSON.parse(JSON.stringify(v));
  };
  const write = (k, v) => data().set(k, v);

  // A mirror under the mod's own key. The host keeps mod data in memory and
  // writes it out, but a boot can hand a mod an empty object before the host
  // cache is ready; then the next save would lose the party. The mirror is
  // written on every change and read back when the host copy is empty, so a
  // page reload always brings the party, the levels and the box back.
  const MIRROR_KEY = 'mcjs-creatures-state-v12';
  function writeMirror() {
    try {
      localStorage.setItem(MIRROR_KEY, JSON.stringify({ party: read('party', []), box: read('box', []), special: getSpecial(), savedAt: Date.now() }));
    } catch {}
  }
  function restoreMirror() {
    try {
      if (read('party', []).length) return false;
      const raw = localStorage.getItem(MIRROR_KEY);
      if (!raw) return false;
      const m = JSON.parse(raw);
      if (!m || !Array.isArray(m.party) || !m.party.length) return false;
      write('party', m.party);
      if (Array.isArray(m.box)) write('box', m.box);
      write('special', m.special | 0);
      return true;
    } catch { return false; }
  }

  const getParty = () => read('party', []).map(normalize);
  const setParty = (p) => { write('party', p.map(normalize)); writeMirror(); };
  const getBox = () => {
    const raw = read('box', []);
    const out = new Array(BOX_SLOTS).fill(null);
    for (let i = 0; i < Math.min(BOX_SLOTS, raw.length); i++) out[i] = raw[i] ? normalize(raw[i]) : null;
    return out;
  };
  const setBox = (b) => { write('box', b.slice(0, BOX_SLOTS).map((c) => (c ? normalize(c) : null))); writeMirror(); };
  const getSpecial = () => {
    const i = read('special', 0) | 0;
    return i >= 0 && i < MAX_PARTY ? i : 0;
  };
  const setSpecial = (i) => { write('special', i | 0); writeMirror(); };
  const getWild = () => read('wild', {});
  const setWild = (w) => write('wild', w);
  const getBattle = () => read('battle', null);
  const setBattle = (b) => write('battle', b);

  const speciesOf = (id) => speciesById.get(id) || SPECIES[0];
  const wildList = () => Object.keys(getWild()).map((id) => ({ mobId: Number(id), ...getWild()[id] }));

  // A party or box record: { species, level, xp, hp }. Bad values are fixed,
  // so a save from an older version still loads.
  function normalize(c) {
    if (!c || typeof c !== 'object') return null;
    const sp = speciesOf(c.species);
    const level = Math.max(1, Math.min(MAX_LEVEL, c.level | 0 || 1));
    const max = maxHealthOf(sp, level);
    const hp = Math.max(0, Math.min(max, c.hp === undefined ? max : c.hp | 0));
    return { species: sp.id, level, xp: Math.max(0, c.xp | 0), hp };
  }

  function makeCreature(speciesId, level) {
    const sp = speciesOf(speciesId);
    const lv = Math.max(1, Math.min(MAX_LEVEL, level | 0 || 1));
    return { species: sp.id, level: lv, xp: 0, hp: maxHealthOf(sp, lv) };
  }

  function active() {
    const party = getParty();
    if (!party.length) return null;
    let i = getSpecial();
    if (i >= party.length) i = 0;
    return party[i] && party[i].hp > 0 ? { index: i, member: party[i], species: speciesOf(party[i].species) } : null;
  }

  // ------------------------------------------------------------ levels

  // Add XP to a creature record and level it up as often as the XP allows.
  // Each level fills the health to the new maximum. Returns the messages, so
  // the caller can print them where the player will see them.
  function addXp(rec, amount) {
    const lines = [];
    rec.xp = (rec.xp | 0) + Math.max(0, amount | 0);
    let guard = 0;
    while (rec.level < MAX_LEVEL && rec.xp >= xpToNext(rec.level) && guard++ < MAX_LEVEL) {
      const before = speciesOf(rec.species);
      const oldMax = maxHealthOf(before, rec.level);
      const oldAtk = attackOf(before, rec.level);
      rec.xp -= xpToNext(rec.level);
      rec.level++;
      const newMax = maxHealthOf(before, rec.level);
      const newAtk = attackOf(before, rec.level);
      rec.hp = newMax;
      stats.levelUps++;
      lines.push(before.name + ' reached level ' + rec.level + ' (' + oldMax + ' -> ' + newMax + ' max health, ' + oldAtk + ' -> ' + newAtk + ' attack)');
      if (before.evolvesTo && rec.level >= before.evolveLevel) {
        const after = speciesOf(before.evolvesTo);
        rec.species = after.id;
        rec.hp = maxHealthOf(after, rec.level);
        stats.evolutions++;
        lines.push(before.name + ' evolved into ' + after.name + ' (level ' + rec.level + ', ' +
          maxHealthOf(after, rec.level) + ' max health, ' + attackOf(after, rec.level) + ' attack)');
      }
    }
    if (rec.level >= MAX_LEVEL) rec.xp = Math.min(rec.xp, xpToNext(MAX_LEVEL));
    return lines;
  }

  function printLines(lines) {
    for (const line of lines) { say(line); bar(line); }
  }

  // ------------------------------------------------------------ wild spawn

  function spawnWild(speciesInput, x, y, z, level) {
    const sp = typeof speciesInput === 'string' ? speciesById.get(speciesInput) : speciesInput;
    if (!sp) return null;
    const m = mobs();
    if (!m) return null;
    let mob;
    try { mob = m.spawn(sp.mob, x, y, z); } catch { return null; }
    if (!mob) return null;
    const lv = Math.max(1, Math.min(MAX_LEVEL, (level | 0) || (2 + ((rnd() * 4) | 0))));
    const max = maxHealthOf(sp, lv);
    mob.health = max;
    mob.maxHp = max;
    const w = getWild();
    w[mob.id] = { species: sp.id, level: lv, hp: max, maxHp: max };
    setWild(w);
    stats.spawned++;
    return mob.id;
  }

  function surfaceY(x, z) {
    try { return api.world().heightAt(x, z) || 64; } catch { return 64; }
  }

  function ensureWild() {
    if (!lastPlayer) { try { lastPlayer = api.player().pos; } catch {} }
    const p = lastPlayer;
    if (!p) return 0;
    const m = mobs();
    if (!m) return 0;
    const w = getWild();
    let changed = false;
    for (const id of Object.keys(w)) {
      if (!m.list.has(Number(id))) { delete w[id]; changed = true; }
    }
    if (changed) setWild(w);
    let live = Object.keys(w).length;
    let added = 0;
    const wildPool = SPECIES.filter((s) => s.wild);
    while (live < WILD_TARGET && added < WILD_TARGET) {
      const sp = wildPool[(rnd() * wildPool.length) | 0];
      const a = rnd() * Math.PI * 2;
      const r = SPAWN_MIN + rnd() * (SPAWN_MAX - SPAWN_MIN);
      const x = Math.floor(p[0] + Math.cos(a) * r);
      const z = Math.floor(p[2] + Math.sin(a) * r);
      if (spawnWild(sp, x + 0.5, surfaceY(x, z), z + 0.5)) { live++; added++; }
      else break;
    }
    return added;
  }

  // ------------------------------------------------------------ party text

  function partyLine() {
    const party = getParty();
    if (!party.length) return 'Party: empty. Throw a ball at a wild creature to catch one.';
    const special = getSpecial();
    return 'Party (' + party.length + '/' + MAX_PARTY + '): ' + party.map((c, i) => {
      const sp = speciesOf(c.species);
      return (i === special ? '*' : '') + (i + 1) + '.' + sp.name + ' L' + c.level + ' ' + c.hp + '/' + maxHealthOf(sp, c.level);
    }).join(' | ');
  }

  function boxLine() {
    const box = getBox();
    const filled = box.filter(Boolean).length;
    return 'Box ' + filled + '/' + BOX_SLOTS + ': ' + box.map((c, i) => c ? (i + 1) + '.' + speciesOf(c.species).name + ' L' + c.level : null).filter(Boolean).join(' | ');
  }

  function healParty() {
    const party = getParty();
    if (!party.length) return 0;
    let n = 0;
    for (const c of party) {
      const max = maxHealthOf(speciesOf(c.species), c.level);
      if (c.hp < max) n++;
      c.hp = max;
    }
    setParty(party);
    stats.healed += n;
    return n;
  }

  // ------------------------------------------------------------ capture

  function captureChance(sp, hp, maxHp) {
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 1;
    return Math.max(0.05, Math.min(0.95, sp.capture * (0.4 + 0.6 * ratio)));
  }

  // One throw: takes one ball from the hand, rolls, and either puts the wild
  // creature in the party or leaves it in the world.
  function throwBall(entity, ctx) {
    const id = entity && entity.id;
    const w = getWild();
    const rec = id === undefined ? null : w[id];
    if (!rec) return false;
    const held = ctx && ctx.held;
    const isBall = held && (held.id | 0) === ball.id;
    const parties = getParty();
    if (!isBall) {
      bar('No balls: hold a Capture Ball. Craft one from 1 iron ingot and 4 redstone.');
      return true;
    }
    const sp = speciesOf(rec.species);
    const max = rec.maxHp || maxHealthOf(sp, rec.level || 1);
    const chance = captureChance(sp, rec.hp, max);
    const roll = rnd();
    const ok = roll < chance && parties.length < MAX_PARTY;
    const shakes = ok ? 3 : 1 + Math.floor(rnd() * 2);
    // The ball is used up on every throw, hit or miss. The mod takes exactly
    // one item from the stack in the hand through the engine.
    const left = typeof api.consumeHeldItem === 'function' ? api.consumeHeldItem(1) : null;
    stats.throws++;
    const pct = (n) => Math.round(n * 1000) / 10 + '%';
    const leftText = left === false || left === null ? '' : (left === 0 ? ' - no balls left' : ' (' + left + ' left)');
    if (ok) {
      const caught = { species: sp.id, level: rec.level || 1, xp: 0, hp: rec.hp };
      while (caught.hp > maxHealthOf(speciesOf(caught.species), caught.level)) caught.hp--;
      parties.push(caught);
      setParty(parties);
      const m = mobs();
      if (m && m.list.has(id)) { try { m.remove(id); } catch {} }
      delete w[id];
      setWild(w);
      stats.caught++;
      bar('Ball caught ' + sp.name + ' L' + caught.level + '! roll ' + pct(roll) + ' < ' + pct(chance) + ' (' + shakes + ' shakes) - party ' + parties.length + '/' + MAX_PARTY + leftText);
      say('Caught ' + sp.name + ' L' + caught.level + ' (' + caught.hp + '/' + maxHealthOf(sp, caught.level) + '). Party: ' + parties.length + '/' + MAX_PARTY);
      // A catch gives XP to the creature that is out, or to the new one when
      // the party was empty (a first catch trains the new creature).
      const idx = parties.length === 1 ? 0 : Math.min(getSpecial(), parties.length - 1);
      const lines = addXp(parties[idx], XP_CATCH);
      setParty(parties);
      printLines(lines);
      return true;
    }
    bar('Ball failed: roll ' + pct(roll) + ' >= ' + pct(chance) + ' (' + shakes + ' shake' + (shakes > 1 ? 's' : '') + ') - ' + sp.name + ' stays' + (parties.length >= MAX_PARTY ? ' (party full)' : '') + leftText);
    return true;
  }

  // ------------------------------------------------------------ battle

  function battleRound(entity) {
    const id = entity && entity.id;
    const w = getWild();
    const rec = id === undefined ? null : w[id];
    if (!rec) return false;
    const wildSp = speciesOf(rec.species);
    const wildMax = rec.maxHp || maxHealthOf(wildSp, rec.level || 1);
    const act = active();
    if (!act) {
      bar('Battle: no creature can fight. Catch one with a ball first.');
      return true;
    }
    const party = getParty();
    const mine = party[act.index];
    const mySp = speciesOf(mine.species);
    const myMax = maxHealthOf(mySp, mine.level);
    const myAtk = attackOf(mySp, mine.level);
    const wildAtk = attackOf(wildSp, rec.level || 1);
    const wildLv = rec.level || 1;

    const dmg = Math.max(1, Math.round(myAtk * typeMultiplier(mySp.type, wildSp.type)));
    rec.hp = Math.max(0, rec.hp - dmg);
    stats.battles++;
    const m = mobs();
    if (m && m.list.has(id) && rec.hp > 0) {
      try { m.hurt(id, dmg, lastPlayer ? lastPlayer[0] : 0, lastPlayer ? lastPlayer[2] : 0); } catch {}
    }
    say(mySp.name + ' L' + mine.level + ' hits ' + wildSp.name + ' L' + wildLv + ' for ' + dmg +
      ' (' + mySp.type + ' vs ' + wildSp.type + ' x' + typeMultiplier(mySp.type, wildSp.type) + '). ' + wildSp.name + ' ' + rec.hp + '/' + wildMax);

    if (rec.hp <= 0) {
      delete w[id];
      setWild(w);
      setBattle(null);
      stats.wins++;
      if (m && m.list.has(id)) { try { m.remove(id); } catch {} }
      const gain = XP_WIN_BASE + wildLv * XP_WIN_PER_LEVEL;
      const lines = addXp(mine, gain);
      setParty(party);
      bar('Battle won: ' + wildSp.name + ' fainted, +' + gain + ' XP. /creatures party');
      say('Battle won. ' + wildSp.name + ' fainted. ' + mySp.name + ' +' + gain + ' XP.');
      printLines(lines);
      return true;
    }
    setWild(w);

    const back = Math.max(1, Math.round(wildAtk * typeMultiplier(wildSp.type, mySp.type)));
    mine.hp = Math.max(0, mine.hp - back);
    setParty(party);
    say(wildSp.name + ' L' + wildLv + ' hits ' + mySp.name + ' for ' + back + ' (' + wildSp.type + ' vs ' + mySp.type +
      ' x' + typeMultiplier(wildSp.type, mySp.type) + '). ' + mySp.name + ' ' + mine.hp + '/' + myMax);
    if (mine.hp <= 0) {
      setBattle(null);
      bar('Battle lost: ' + mySp.name + ' fainted. /creatures party, then heal at a station.');
      say('Battle lost. ' + mySp.name + ' fainted - heal it at a Heal Station.');
      return true;
    }
    // A new opponent starts a new turn count; the same one continues.
    const prevBattle = getBattle();
    const turn = (prevBattle && prevBattle.mobId === id ? (prevBattle.turn | 0) : 0) + 1;
    setBattle({ mobId: id, turn });
    bar('Battle turn ' + turn + ': ' + mySp.name + ' L' + mine.level + ' ' + mine.hp + '/' + myMax +
      ' vs ' + wildSp.name + ' L' + wildLv + ' ' + rec.hp + '/' + wildMax + ' - right-click again, /creatures end to stop');
    return true;
  }

  // ------------------------------------------------------------ PC box

  function depositParty(index) {
    const party = getParty();
    if (index < 0 || index >= party.length) return 'No party creature at ' + (index + 1) + '.';
    const box = getBox();
    const slot = box.findIndex((c) => !c);
    if (slot < 0) return 'Box is full (30/30).';
    const rec = party[index];
    box[slot] = rec;
    party.splice(index, 1);
    setBox(box);
    setParty(party);
    if (getSpecial() >= party.length) setSpecial(Math.max(0, party.length - 1));
    stats.boxed++;
    const sp = speciesOf(rec.species);
    const msg = sp.name + ' L' + rec.level + ' moved to box slot ' + (slot + 1) + ' (party ' + party.length + '/6).';
    say(msg);
    return msg;
  }

  function withdrawBox(slot) {
    const box = getBox();
    if (slot < 0 || slot >= BOX_SLOTS || !box[slot]) return 'Box slot ' + (slot + 1) + ' is empty.';
    const party = getParty();
    if (party.length >= MAX_PARTY) return 'Party is full (6/6). Put one in the box first.';
    const rec = box[slot];
    box[slot] = null;
    party.push(rec);
    setBox(box);
    setParty(party);
    const sp = speciesOf(rec.species);
    const msg = sp.name + ' L' + rec.level + ' moved out of box slot ' + (slot + 1) + ' (party ' + party.length + '/6).';
    say(msg);
    return msg;
  }

  // The box screen: 30 slots on the left, the party on the right. It uses the
  // game's Gui directly (rect, text) and its own hit boxes, so it needs no
  // Screen class import. Click a party row to put it away, a box slot to take it.
  function makeBoxScreen(game) {
    const hits = [];
    const scr = {
      game, buttons: [], fields: [], allowsMovement: false, pausesGame: false, background: 'world',
      message: '',
      init() {},
      onResize() {},
      tick() {},
      onClose() {},
      close() { game.screens.close(); },
      key(e) { if (e.code === 'Escape' || e.code === 'KeyE') { this.close(); return true; } return false; },
      char() { return false; },
      keyUp() {},
      mouseMove() {},
      wheel() {},
      mouseUp() {},
      mouseDown(mx, my) {
        for (const h of hits) {
          if (mx < h.x0 || mx > h.x1 || my < h.y0 || my > h.y1) continue;
          if (h.kind === 'party') this.message = depositParty(h.index);
          else this.message = withdrawBox(h.index);
          return true;
        }
        return false;
      },
      render(gui, mx, my) {
        hits.length = 0;
        const W = gui.width, H = gui.height;
        const pw = 236, ph = 152;
        const x0 = Math.floor((W - pw) / 2), y0 = Math.floor((H - ph) / 2);
        gui.rect(0, 0, W, H, 0x6e000000);
        gui.rect(x0, y0, x0 + pw, y0 + ph, 0xf01c1c22);
        gui.rect(x0, y0, x0 + pw, y0 + 14, 0xff2f6fa8);
        gui.text('PC Box - 30 slots', x0 + 5, y0 + 4, 0xffffff, false);
        gui.text('party -> click to put away', x0 + 5, y0 + 17, 0xa0d0ff, false);
        // 30 box slots: 5 x 6
        const box = getBox();
        const sx = x0 + 6, sy = y0 + 26, cell = 20;
        for (let i = 0; i < BOX_SLOTS; i++) {
          const cx = sx + (i % 5) * cell, cy = sy + Math.floor(i / 5) * cell;
          gui.rect(cx, cy, cx + 18, cy + 18, 0xff33333a);
          gui.rect(cx + 1, cy + 1, cx + 17, cy + 17, 0xff15151a);
          const c = box[i];
          if (c) {
            const sp = speciesOf(c.species);
            gui.rect(cx + 3, cy + 3, cx + 15, cy + 15, 0xff000000 | sp.colour);
            gui.text(String(c.level), cx + 10, cy + 6, 0xffffffff, false);
          }
          hits.push({ x0: cx, y0: cy, x1: cx + 18, y1: cy + 18, kind: 'box', index: i });
        }
        // party on the right
        const px = x0 + 116, py = y0 + 26;
        gui.text('Party ' + getParty().length + '/6', px, y0 + 17, 0xffffff, false);
        const party = getParty();
        for (let i = 0; i < MAX_PARTY; i++) {
          const cy = py + i * 18;
          gui.rect(px, cy, px + 112, cy + 16, 0xff33333a);
          const c = party[i];
          if (c) {
            const sp = speciesOf(c.species);
            gui.rect(px + 1, cy + 1, px + 3, cy + 15, 0xff000000 | sp.colour);
            gui.text(sp.name + ' L' + c.level, px + 5, cy + 1, 0xffffff, false);
            gui.text(c.hp + '/' + maxHealthOf(sp, c.level), px + 5, cy + 9, 0x9fe09f, false);
          } else {
            gui.text('-', px + 5, cy + 4, 0x707070, false);
          }
          hits.push({ x0: px, y0: cy, x1: px + 112, y1: cy + 16, kind: 'party', index: i });
        }
        if (this.message) gui.text(this.message.slice(0, 58), x0 + 5, y0 + ph - 12, 0xffff88, false);
        gui.text('E or Esc closes', x0 + pw - 74, y0 + ph - 12, 0x909090, false);
      },
    };
    return scr;
  }

  api.registerScreen('creatures-box', (game) => makeBoxScreen(game));

  // ------------------------------------------------------------ hooks

  api.onUseEntity((a, game, entity, ctx) => {
    if (!entity || entity.id === undefined) return false;
    const w = getWild();
    if (!w[entity.id]) return false;
    const held = ctx && ctx.held;
    if (held) {
      if ((held.id | 0) === ball.id) return throwBall(entity, ctx);
      // Another item in the hand: the player meant to throw a ball.
      bar('No balls: craft a Capture Ball from 1 iron ingot and 4 redstone.');
      return true;
    }
    // An empty hand: a battle turn.
    return battleRound(entity);
  });

  api.onUseBlock((a, game, x, y, z, state) => {
    const id = ((state >> 4) | 0);
    if (id === heal.id) {
      const party = getParty();
      if (!party.length) { bar('Heal Station: party is empty'); return true; }
      const n = healParty();
      const after = getParty().map((c) => c.hp + '/' + maxHealthOf(speciesOf(c.species), c.level)).join(', ');
      bar('Heal Station: ' + n + ' creature' + (n === 1 ? '' : 's') + ' healed - now ' + after);
      say('Heal Station healed the party: ' + after);
      return true;
    }
    if (id === boxBlock.id) {
      try { api.openScreen('creatures-box'); } catch (e) { bar('PC Box: ' + (e && e.message ? e.message : 'cannot open')); }
      return true;
    }
    return false;
  });

  api.command('creatures', ({ args, reply }) => {
    const sub = String(args[0] || 'party');
    if (sub === 'party') { reply(partyLine()); return; }
    if (sub === 'box') {
      const box = getBox();
      reply(boxLine() || 'Box 0/30: empty');
      return;
    }
    if (sub === 'openbox') {
      try { api.openScreen('creatures-box'); reply('creatures: box screen opened'); }
      catch (e) { reply('creatures: cannot open the box screen (' + (e && e.message) + ')'); }
      return;
    }
    if (sub === 'deposit') {
      const n = (Number(args[1]) | 0) - 1;
      reply('creatures: ' + depositParty(n));
      return;
    }
    if (sub === 'withdraw') {
      const n = (Number(args[1]) | 0) - 1;
      reply('creatures: ' + withdrawBox(n));
      return;
    }
    if (sub === 'pick') {
      const n = (Number(args[1]) | 0) - 1;
      const party = getParty();
      if (n < 0 || n >= party.length) { reply('creatures: pick 1..' + party.length); return; }
      setSpecial(n);
      const c = party[n];
      reply('creatures: ' + speciesOf(c.species).name + ' L' + c.level + ' is out (' + c.hp + '/' + maxHealthOf(speciesOf(c.species), c.level) + ')');
      return;
    }
    if (sub === 'spawn') {
      const sp = speciesById.get(String(args[1] || '')) || SPECIES.filter((s) => s.wild)[(rnd() * 4) | 0];
      const p = lastPlayer || [0, 64, 0];
      const id = spawnWild(sp, p[0] + 3.5, surfaceY(Math.floor(p[0] + 3), Math.floor(p[2])) + 1, p[2] + 3.5, (Number(args[2]) | 0) || undefined);
      reply(id ? 'creatures: ' + sp.name + ' spawned (mob ' + id + ', level ' + (getWild()[id] || {}).level + ')' : 'creatures: no local world body to spawn into');
      return;
    }
    if (sub === 'wild') {
      const list = wildList();
      reply('creatures: ' + list.length + ' wild - ' + list.map((c) => speciesOf(c.species).name + ' L' + (c.level || 1) + '(' + c.hp + '/' + c.maxHp + ')').join(', '));
      return;
    }
    if (sub === 'end') {
      const b = getBattle();
      setBattle(null);
      reply(b ? 'creatures: battle ended after ' + (b.turn | 0) + ' turns' : 'creatures: no battle running');
      return;
    }
    if (sub === 'heal') {
      const n = healParty();
      reply('creatures: healed ' + n + ' - ' + partyLine());
      return;
    }
    if (sub === 'throw') {
      const p = lastPlayer || (api.player() ? api.player().pos : null);
      const w = wildList();
      if (!w.length) { reply('creatures: no wild creature near'); return; }
      let best = null;
      for (const c of w) {
        const m = mobs();
        const body = m && m.list.get(c.mobId);
        if (!body || !p) continue;
        const d = Math.hypot(body.x - p[0], body.z - p[2]);
        if (!best || d < best.d) best = { c, d };
      }
      if (!best || best.d > 12) { reply('creatures: no wild creature near'); return; }
      const held = api.player().heldItem ? api.player().heldItem() : null;
      if (!held || (held.id | 0) !== ball.id) { reply('no balls: craft a Capture Ball (1 iron ingot + 4 redstone)'); return; }
      throwBall({ id: best.c.mobId }, { held });
      reply('creatures: ball thrown at ' + speciesOf(best.c.species).name);
      return;
    }
    if (sub === 'xp') {
      const n = Math.max(0, Number(args[1]) | 0);
      const party = getParty();
      const i = getSpecial();
      if (!party[i]) { reply('creatures: party is empty'); return; }
      const lines = addXp(party[i], n);
      setParty(party);
      printLines(lines);
      reply('creatures: +' + n + ' XP - ' + partyLine());
      return;
    }
    if (sub === 'stats') {
      reply('creatures: spawned=' + stats.spawned + ' caught=' + stats.caught + ' throws=' + stats.throws +
        ' battles=' + stats.battles + ' wins=' + stats.wins + ' healed=' + stats.healed +
        ' levelUps=' + stats.levelUps + ' evolutions=' + stats.evolutions + ' boxed=' + stats.boxed);
      return;
    }
    reply('creatures: party | pick <n> | box | openbox | deposit <n> | withdraw <n> | spawn [species] | wild | throw | end | heal | xp <n> | stats');
  });

  // ------------------------------------------------------------ HUD panel
  // Six rows at the top left: name, level and a health bar. It stays above the
  // hotbar and the action bar at any GUI size, including a 390x844 phone
  // (about 195 x 422 GUI units), and it starts above them.
  api.onHud((a, game, gui) => {
    if (!gui || typeof gui.rect !== 'function' || typeof gui.text !== 'function') return;
    const party = getParty();
    if (!party.length) return;
    const rows = Math.min(party.length, MAX_PARTY);
    const w = Math.min(96, Math.max(70, Math.floor(gui.width * 0.46)));
    const x = 2;
    const head = 10;
    const rowH = 15;
    const h = head + rows * rowH + 2;
    if (gui.height < h + 60) return; // never reach the hotbar on a tiny screen
    gui.rect(x, x, x + w, x + h, 0xa0000000);
    gui.rect(x, x, x + w, x + head, 0xc0202830);
    const special = getSpecial();
    gui.text('Party ' + party.length + '/' + MAX_PARTY, x + 3, x + 2, 0xffffff, false);
    for (let i = 0; i < rows; i++) {
      const c = party[i];
      const sp = speciesOf(c.species);
      const max = maxHealthOf(sp, c.level);
      const y = x + head + i * rowH;
      const name = (i === special ? '\u25b8' : ' ') + sp.name.slice(0, 8);
      gui.text(name, x + 2, y + 1, i === special ? 0xffff66 : 0xe0e0e0, false);
      const lv = 'L' + c.level;
      gui.text(lv, x + w - 3 - gui.textWidth(lv), y + 1, 0xffd34d, false);
      const bw = w - 6;
      const bx = x + 3, by = y + 10;
      gui.rect(bx, by, bx + bw, by + 3, 0xff401616);
      const frac = max > 0 ? Math.max(0, Math.min(1, c.hp / max)) : 0;
      if (frac > 0) gui.rect(bx, by, bx + Math.max(1, Math.round(bw * frac)), by + 3, frac > 0.3 ? 0xff45c445 : 0xffd8a020);
    }
  });

  // ------------------------------------------------------------ world

  api.on('world:load', () => {
    tickCount = 0;
    setBattle(null);
    setWild({});
    lastPlayer = null;
    // The host may have handed us an empty object at boot: take the mirror.
    restoreMirror();
    const party = getParty();
    const fixed = party.filter(Boolean).map(normalize);
    if (fixed.length !== party.length) setParty(fixed);
  });

  api.on('world:save', () => { try { api.data.flush(); } catch {} });

  api.on('server:tick', () => {
    tickCount++;
    if (quiet) return;
    if ((tickCount & 15) === 0 || tickCount === 1) {
      try { lastPlayer = api.player().pos; } catch { lastPlayer = null; }
    }
    if (tickCount === 1 || tickCount === 20 || tickCount === 60 || tickCount === 120 ||
        (tickCount > 0 && tickCount % RESPAWN_TICKS === 0)) ensureWild();
    if ((tickCount % 40) === 0) {
      const b = getBattle();
      if (b) {
        const m = mobs();
        if (!m || !m.list.has(b.mobId)) setBattle(null);
      }
    }
    if ((tickCount % 200) === 0) { try { api.data.flush(); } catch {} }
  });

  // ------------------------------------------------------------ service

  api.provide('creatures', {
    ids() { return { block: heal.id, item: ball.id, ball: ball.id, healStation: heal.id, box: boxBlock.id }; },
    species() { return SPECIES.map((s) => ({ ...s })); },
    party() { return getParty().map((c, i) => ({ ...c, active: i === getSpecial(), maxHp: maxHealthOf(speciesOf(c.species), c.level), atk: attackOf(speciesOf(c.species), c.level) })); },
    box() { return getBox().map((c) => (c ? { ...c, maxHp: maxHealthOf(speciesOf(c.species), c.level) } : null)); },
    wild() { return wildList(); },
    special() { return getSpecial(); },
    setSpecial(i) { setSpecial(i); return getSpecial(); },
    stats() { return { ...stats }; },
    captureChance(spId, hp) {
      const sp = speciesById.get(spId) || SPECIES[0];
      return captureChance(sp, hp === undefined ? sp.hp : hp, sp.hp);
    },
    typeMultiplier,
    maxHealthOf(spId, level) { return maxHealthOf(speciesById.get(spId) || SPECIES[0], level === undefined ? 1 : level); },
    attackOf(spId, level) { return attackOf(speciesById.get(spId) || SPECIES[0], level === undefined ? 1 : level); },
    xpToNext,
    addXp(index, amount) {
      const party = getParty();
      if (!party[index]) return [];
      const lines = addXp(party[index], amount);
      setParty(party);
      return lines;
    },
    deposit(index) { return depositParty(index); },
    withdraw(slot) { return withdrawBox(slot); },
    openBox() { api.openScreen('creatures-box'); return true; },
    heal() { return healParty(); },
    restore() { return restoreMirror(); },
    spawnAt(id, x, y, z, level) { return spawnWild(id, x, y, z, level); },
    throwAt(mobId) {
      const held = api.player().heldItem ? api.player().heldItem() : null;
      return throwBall({ id: mobId }, { held });
    },
    setQuiet(v) { quiet = !!v; return quiet; },
  });

  api.log('creatures 1.2.0 ready: ' + SPECIES.length + ' species in 3 lines, ball ' + ball.id +
    ', heal station ' + heal.id + ', PC box ' + boxBlock.id);
}
