//mcjs-module {"id":"creatures","name":"Creatures","version":"1.0.0","apiVersion":1,"core":"core@1","type":"js","entry":"creatures.js","description":"Wild creatures, a capture ball, a turn battle, a party of six, and a heal station: a playable creature slice built on our own modding API.","permissions":["content","world","player","storage","chat","commands"]}
//
// Creatures — a native answer to the Cobblemon jar.
//
// The Cobblemon jar cannot convert: its 391 blocks and 801 items turn into
// blocks and items, but the pokemon behaviour is Java code. This mod shows the
// other way: real creatures from ordinary JavaScript on our own modding API.
//
// What it adds
//   Wild creatures  four species from one data table (SPECIES). A creature is
//                   a real world entity: the mod spawns a vanilla mob body
//                   through the engine's own mob list, and keeps the species,
//                   health and battle state in its own save data. The bodies
//                   walk and react with the engine's normal mob code.
//   Capture Ball    an item. Right-click a wild creature while holding it: the
//                   ball rolls a chance from the species capture rate, lower
//                   when the creature is hurt. On success the creature leaves
//                   the world and joins the party.
//   Battle          right-click a wild creature with an empty hand: one turn,
//                   your active creature attacks first, then the wild one.
//                   Damage comes from the table and the type rule (water beats
//                   fire, fire beats grass, grass beats water). The action bar
//                   and the chat show every number; /creatures end stops it.
//   Party           up to 6 captured creatures. /creatures party lists them with
//                   health in order, /creatures pick <n> sets the one that is
//                   out. The active one is the only one that fights.
//   Heal Station    one block. Right-click it to heal every creature in the
//                   party to full health.
//
// Save and reload
//   The party, each creature's health and the wild creature list live in this
//   mod's save data, and the wild bodies are spawned again when the world
//   loads, so a page reload keeps the slice playable. Block states and the mob
//   bodies come back from the world save.
//
// Another mod can read the slice:
//   const c = api.service('creatures');
//   c.species(); c.party(); c.wild(); c.stats();
//
// No imports: the runtime runs this file inside a module blob. Everything here
// uses only the api it is given.

// ---------------------------------------------------------------- PNG writer
// Textures are drawn at load time, so this file has no binary assets.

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
const RED_DARK = [150, 40, 38, 255];
const WHITE = [238, 238, 232, 255];
const WHITE_DARK = [198, 198, 192, 255];
const BLACK = [34, 34, 38, 255];
const METAL = [160, 164, 172, 255];
const METAL_DARK = [104, 108, 116, 255];
const CLEAR = [0, 0, 0, 0];

const TEX = {
  // A capture ball seen from the side: red top, white bottom, black band.
  ball: png16((x, y) => {
    const d = Math.sqrt((x - 7.5) ** 2 + (y - 7.5) ** 2);
    if (d > 6.6) return CLEAR;
    if (d > 5.6) return BLACK;
    if (Math.abs(y - 7.5) < 1.2) return BLACK;
    if (d > 4.4 && ((x + y) % 5 === 0)) return WHITE_DARK;
    return y < 7 ? RED : WHITE;
  }),
  // The heal station: a white machine with a red cross on top.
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
};

// ---------------------------------------------------------------- data

// Every species. `mob` is the engine body it borrows: 95 wolf, 91 sheep,
// 90 pig, 93 chicken. `colour` is the species colour for text, `capture` is
// the base chance of a capture ball on a full health creature.
const SPECIES = [
  { id: 'emberpup', name: 'Emberpup', type: 'fire', hp: 26, atk: 7, colour: 0xE0662A, capture: 0.45, mob: 95 },
  { id: 'tidefin', name: 'Tidefin', type: 'water', hp: 30, atk: 6, colour: 0x3B7BD4, capture: 0.50, mob: 91 },
  { id: 'mossling', name: 'Mossling', type: 'grass', hp: 28, atk: 5, colour: 0x5CA84A, capture: 0.55, mob: 90 },
  { id: 'cinderbat', name: 'Cinderbat', type: 'fire', hp: 18, atk: 8, colour: 0x8E3B2A, capture: 0.35, mob: 93 },
];

// The type rule: the key beats the value, x2 damage. The reverse is x0.5.
const BEATS = { water: 'fire', fire: 'grass', grass: 'water' };

const MAX_PARTY = 6;
const WILD_TARGET = 3;        // how many wild creatures the world keeps near you
const SPAWN_MIN = 6;          // spawn ring round the player, in blocks
const SPAWN_MAX = 14;
const RESPAWN_TICKS = 200;    // check the wild count every 10 s

function typeMultiplier(attackType, defendType) {
  if (BEATS[attackType] === defendType) return 2;
  if (BEATS[defendType] === attackType) return 0.5;
  return 1;
}

export function activate(api) {
  const speciesById = new Map(SPECIES.map((s) => [s.id, s]));
  const stats = { spawned: 0, caught: 0, battles: 0, wins: 0, healed: 0, throws: 0 };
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
  const ball = api.registerItem({ name: 'capture_ball', displayName: 'Capture Ball', texture: TEX.ball, stackSize: 16 });

  api.registerCreativeItem({ item: ball.id, tab: 'misc' });
  api.registerCreativeItem({ item: heal.id, tab: 'misc' });

  // ------------------------------------------------------------ engine
  // The creature bodies are the engine's own mobs. The mod API has no spawn
  // call, so this uses the documented escape hatch (api.game()) and the local
  // server's mob list. A world with no local server (a LAN client) has no
  // bodies: the slice still runs its party, it just cannot spawn.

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

  const getParty = () => read('party', []);
  const setParty = (p) => write('party', p);
  const getSpecial = () => {
    const i = read('special', 0) | 0;
    return i >= 0 && i < MAX_PARTY ? i : 0;
  };
  const setSpecial = (i) => write('special', i | 0);
  const getWild = () => read('wild', {});
  const setWild = (w) => write('wild', w);
  const getBattle = () => read('battle', null);
  const setBattle = (b) => write('battle', b);

  const wildList = () => Object.keys(getWild()).map((id) => ({ mobId: Number(id), ...getWild()[id] }));
  const speciesOf = (id) => speciesById.get(id) || SPECIES[0];

  // A creature in the party, or the active one.
  function active() {
    const party = getParty();
    if (!party.length) return null;
    let i = getSpecial();
    if (i >= party.length) i = 0;
    return party[i] && party[i].hp > 0 ? { index: i, member: party[i], species: speciesOf(party[i].species) } : null;
  }

  // ------------------------------------------------------------ wild spawn

  function spawnWild(speciesInput, x, y, z) {
    const sp = typeof speciesInput === 'string' ? speciesById.get(speciesInput) : speciesInput;
    if (!sp) return null;
    const m = mobs();
    if (!m) return null;
    let mob;
    try { mob = m.spawn(sp.mob, x, y, z); } catch { return null; }
    if (!mob) return null;
    mob.health = sp.hp;
    mob.maxHp = sp.hp;
    const w = getWild();
    w[mob.id] = { species: sp.id, hp: sp.hp, maxHp: sp.hp };
    setWild(w);
    stats.spawned++;
    return mob.id;
  }

  function surfaceY(x, z) {
    try {
      const y = api.world().heightAt(x, z);
      return y > 0 ? y : 64;
    } catch { return 64; }
  }

  // Keep a few wild creatures around the player. The bodies wander with the
  // engine's own mob code; the mod only owns species and health.
  function ensureWild(force) {
    if (!lastPlayer) { try { lastPlayer = api.player().pos; } catch {} }
    const p = lastPlayer;
    if (!p) return 0;
    const m = mobs();
    if (!m) return 0;
    // forget bodies that are gone
    const w = getWild();
    let changed = false;
    for (const id of Object.keys(w)) {
      if (!m.list.has(Number(id))) { delete w[id]; changed = true; }
    }
    if (changed) setWild(w);
    let live = Object.keys(w).length;
    let added = 0;
    while (live < WILD_TARGET && added < WILD_TARGET) {
      const sp = SPECIES[(rnd() * SPECIES.length) | 0];
      const a = rnd() * Math.PI * 2;
      const r = SPAWN_MIN + rnd() * (SPAWN_MAX - SPAWN_MIN);
      const x = Math.floor(p[0] + Math.cos(a) * r);
      const z = Math.floor(p[2] + Math.sin(a) * r);
      const y = surfaceY(x, z);
      if (spawnWild(sp, x + 0.5, y, z + 0.5)) { live++; added++; }
      else break;
    }
    return added;
  }

  // ------------------------------------------------------------ party

  function partyLine() {
    const party = getParty();
    if (!party.length) return 'Party: empty. Throw a ball at a wild creature to catch one.';
    const special = getSpecial();
    return 'Party (' + party.length + '/' + MAX_PARTY + '): ' + party.map((c, i) => {
      const sp = speciesOf(c.species);
      return (i === special ? '*' : '') + (i + 1) + '.' + sp.name + ' ' + c.hp + '/' + c.maxHp;
    }).join(' | ');
  }

  function healParty() {
    const party = getParty();
    if (!party.length) return 0;
    let n = 0;
    for (const c of party) { if (c.hp < c.maxHp) n++; c.hp = c.maxHp; }
    setParty(party);
    stats.healed += n;
    return n;
  }

  // ------------------------------------------------------------ capture

  // The chance a ball works: the species rate, cut down when the creature is
  // hurt (a tired creature breaks out more easily in this slice).
  function captureChance(sp, hp, maxHp) {
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 1;
    return Math.max(0.05, Math.min(0.95, sp.capture * (0.4 + 0.6 * ratio)));
  }

  function throwBall(entity, ctx) {
    const id = entity && entity.id;
    const w = getWild();
    const rec = id === undefined ? null : w[id];
    if (!rec) return false;
    const sp = speciesOf(rec.species);
    const party = getParty();
    const chance = captureChance(sp, rec.hp, rec.maxHp);
    const roll = rnd();
    const ok = roll < chance && party.length < MAX_PARTY;
    const shakes = ok ? 3 : 1 + Math.floor(rnd() * 2);
    stats.throws++;
    const pct = (n) => Math.round(n * 1000) / 10 + '%';
    if (ok) {
      party.push({ species: sp.id, hp: rec.hp, maxHp: rec.maxHp });
      setParty(party);
      const m = mobs();
      // Remove the body with its destroy packet: a quiet remove leaves a
      // ghost model on the client.
      if (m && m.list.has(id)) { try { m.remove(id); } catch {} }
      delete w[id];
      setWild(w);
      stats.caught++;
      bar('Ball caught ' + sp.name + '! roll ' + pct(roll) + ' < ' + pct(chance) + ' (' + shakes + ' shakes) - party ' + party.length + '/' + MAX_PARTY);
      say('Caught ' + sp.name + ' (' + rec.hp + '/' + rec.maxHp + '). Party: ' + party.length + '/' + MAX_PARTY);
      return true;
    }
    // A failed ball still shakes, and the creature stays.
    bar('Ball failed: roll ' + pct(roll) + ' >= ' + pct(chance) + ' (' + shakes + ' shake' + (shakes > 1 ? 's' : '') + ') - ' + sp.name + ' stays' + (party.length >= MAX_PARTY ? ' (party full)' : ''));
    return true;
  }

  // ------------------------------------------------------------ battle

  function battleRound(entity) {
    const id = entity && entity.id;
    const w = getWild();
    const rec = id === undefined ? null : w[id];
    if (!rec) return false;
    const wild = speciesOf(rec.species);
    const act = active();
    if (!act) {
      bar('Battle: no creature can fight. Catch one with a ball first.');
      return true;
    }
    const party = getParty();
    const mine = party[act.index];
    const mySp = act.species;
    // my hit
    let dmg = Math.max(1, Math.round(mySp.atk * typeMultiplier(mySp.type, wild.type)));
    rec.hp = Math.max(0, rec.hp - dmg);
    stats.battles++;
    const m = mobs();
    if (m && m.list.has(id) && rec.hp > 0) {
      try { m.hurt(id, dmg, lastPlayer ? lastPlayer[0] : 0, lastPlayer ? lastPlayer[2] : 0); } catch {}
    }
    say(mySp.name + ' hits ' + wild.name + ' for ' + dmg + ' (' + mySp.type + ' vs ' + wild.type + ' x' + typeMultiplier(mySp.type, wild.type) + '). ' + wild.name + ' ' + rec.hp + '/' + rec.maxHp);
    if (rec.hp <= 0) {
      delete w[id];
      setWild(w);
      setBattle(null);
      stats.wins++;
      if (m && m.list.has(id)) { try { m.remove(id); } catch {} }
      bar('Battle won: ' + wild.name + ' fainted. /creatures party');
      say('Battle won. ' + wild.name + ' fainted.');
      return true;
    }
    setWild(w);
    // the wild one hits back
    const back = Math.max(1, Math.round(wild.atk * typeMultiplier(wild.type, mySp.type)));
    mine.hp = Math.max(0, mine.hp - back);
    setParty(party);
    say(wild.name + ' hits ' + mySp.name + ' for ' + back + ' (' + wild.type + ' vs ' + mySp.type + ' x' + typeMultiplier(wild.type, mySp.type) + '). ' + mySp.name + ' ' + mine.hp + '/' + mine.maxHp);
    if (mine.hp <= 0) {
      setBattle(null);
      bar('Battle lost: ' + mySp.name + ' fainted. /creatures party, then heal at a station.');
      say('Battle lost. ' + mySp.name + ' fainted - heal it at a Heal Station.');
      return true;
    }
    setBattle({ mobId: id, turn: ((getBattle() && getBattle().turn) | 0) + 1 });
    bar('Battle turn ' + (((getBattle() || {}).turn) | 0) + ': ' + mySp.name + ' ' + mine.hp + '/' + mine.maxHp + ' vs ' + wild.name + ' ' + rec.hp + '/' + rec.maxHp + ' - right-click again, /creatures end to stop');
    return true;
  }

  // ------------------------------------------------------------ hooks

  // Right-click on an entity: a ball while holding one, else a battle turn.
  // Only creatures this mod spawned are taken; every other entity is left to
  // the game.
  api.onUseEntity((a, game, entity, ctx) => {
    if (!entity || entity.id === undefined) return false;
    const w = getWild();
    if (!w[entity.id]) return false;
    const held = ctx && ctx.held;
    if (held && (held.id | 0) === ball.id) {
      if (!mobs()) { bar('Capture: no world body'); return true; }
      return throwBall(entity, ctx);
    }
    return battleRound(entity);
  });

  api.onUseBlock((a, game, x, y, z, state) => {
    if (((state >> 4) | 0) !== heal.id) return false;
    const party = getParty();
    if (!party.length) { bar('Heal Station: party is empty'); return true; }
    const n = healParty();
    const after = getParty().map((c) => c.hp + '/' + c.maxHp).join(', ');
    bar('Heal Station: ' + n + ' creature' + (n === 1 ? '' : 's') + ' healed - now ' + after);
    say('Heal Station healed the party: ' + after);
    return true;
  });

  api.command('creatures', ({ args, reply }) => {
    const sub = String(args[0] || 'party');
    if (sub === 'party') { reply(partyLine()); return; }
    if (sub === 'pick') {
      const n = (Number(args[1]) | 0) - 1;
      const party = getParty();
      if (n < 0 || n >= party.length) { reply('creatures: pick 1..' + party.length); return; }
      setSpecial(n);
      reply('creatures: ' + speciesOf(party[n].species).name + ' is out (' + party[n].hp + '/' + party[n].maxHp + ')');
      return;
    }
    if (sub === 'spawn') {
      const sp = speciesById.get(String(args[1] || '')) || SPECIES[(rnd() * SPECIES.length) | 0];
      const p = lastPlayer || [0, 64, 0];
      const id = spawnWild(sp, p[0] + 3.5, surfaceY(Math.floor(p[0] + 3), Math.floor(p[2])) + 1, p[2] + 3.5);
      reply(id ? 'creatures: ' + sp.name + ' spawned (mob ' + id + ', ' + sp.hp + ' hp)' : 'creatures: no local world body to spawn into');
      return;
    }
    if (sub === 'wild') {
      const list = wildList();
      reply('creatures: ' + list.length + ' wild - ' + list.map((c) => speciesOf(c.species).name + '(' + c.hp + '/' + c.maxHp + ')').join(', '));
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
    if (sub === 'stats') {
      reply('creatures: spawned=' + stats.spawned + ' caught=' + stats.caught + ' throws=' + stats.throws +
        ' battles=' + stats.battles + ' wins=' + stats.wins + ' healed=' + stats.healed);
      return;
    }
    reply('creatures: party | pick <n> | spawn [species] | wild | end | heal | stats');
  });

  // ------------------------------------------------------------ world

  api.on('world:load', () => {
    tickCount = 0;
    // A battle does not survive a reload: the wild body may have a new id.
    setBattle(null);
    // The wild list is rebuilt from live bodies when the chunks stream in.
    setWild({});
    lastPlayer = null;
  });

  api.on('world:save', () => { api.data.flush(); });

  api.on('server:tick', () => {
    tickCount++;
    if (quiet) return;
    if ((tickCount & 15) === 0 || tickCount === 1) {
      try { lastPlayer = api.player().pos; } catch { lastPlayer = null; }
    }
    if (tickCount === 1 || tickCount === 20 || tickCount === 60 || tickCount === 120 ||
        (tickCount > 0 && tickCount % RESPAWN_TICKS === 0)) {
      ensureWild();
    }
    if ((tickCount % 40) === 0) {
      // the battle is over when its wild body is gone
      const b = getBattle();
      if (b) {
        const m = mobs();
        if (!m || !m.list.has(b.mobId)) setBattle(null);
      }
    }
    if ((tickCount % 200) === 0) api.data.flush();
  });

  // ------------------------------------------------------------ service

  api.provide('creatures', {
    ids() { return { block: heal.id, item: ball.id, ball: ball.id, healStation: heal.id }; },
    species() { return SPECIES.map((s) => ({ ...s })); },
    party() { return getParty().map((c, i) => ({ ...c, species: c.species, active: i === getSpecial() })); },
    wild() { return wildList(); },
    special() { return getSpecial(); },
    setSpecial(i) { setSpecial(i); return getSpecial(); },
    stats() { return { ...stats }; },
    captureChance(id, hp) {
      const sp = speciesById.get(id) || SPECIES[0];
      return captureChance(sp, hp === undefined ? sp.hp : hp, sp.hp);
    },
    typeMultiplier,
    heal() { return healParty(); },
    spawnAt(id, x, y, z) { return spawnWild(id, x, y, z); },
    mobIdFor(entityId) { return getWild()[entityId] ? entityId : null; },
    setQuiet(v) { quiet = !!v; return quiet; },
  });

  api.log('creatures ready: ' + SPECIES.map((s) => s.name + ' ' + s.type + ' ' + s.hp + 'hp/' + s.atk + 'atk').join(', ') +
    ' | ball ' + ball.id + ', heal station ' + heal.id);
}
