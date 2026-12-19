// build-entity-metadata263.mjs — extract real 26.3 entity metadata tables
// from the official 26.3 client jar (external/vanilla263/client.jar).
//
// Source of truth:
//   - SynchedEntityData.defineId(clazz, serializer) -> ClassTreeIdRegistry ids
//     are numbered per class hierarchy (superclass <clinit> runs first).
//   - Every class <clinit> calls
//       ldc <EntityClass>; getstatic EntityDataSerializers.<NAME>;
//       invokestatic SynchedEntityData.defineId; putstatic DATA_*
//     so the <clinit> order gives the class's own field order.
//   - EntityDataSerializers registers the 44 serializers in the order in
//     app/data/mc263-entity-data-serializers.json.
//
// Outputs (deterministic):
//   app/data/mc263-entity-metadata.json
//   app/js/world/entity-metadata263-data.js
//
// Usage: node tools/build-entity-metadata263.mjs [--check] [--out <json>]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const JAR_PATH = path.join(ROOT, 'external', 'vanilla263', 'client.jar');
const SERIALIZERS_PATH = path.join(ROOT, 'app', 'data', 'mc263-entity-data-serializers.json');
const ENTITIES_PATH = path.join(ROOT, 'app', 'data', 'mc263-entities.json');
const JSON_OUT = path.join(ROOT, 'app', 'data', 'mc263-entity-metadata.json');
const JS_OUT = path.join(ROOT, 'app', 'js', 'world', 'entity-metadata263-data.js');
const ENTITY_BASE = 'net/minecraft/world/entity/Entity';
const EDS_CLASS = 'net/minecraft/network/syncher/EntityDataSerializers';
const SED_CLASS = 'net/minecraft/network/syncher/SynchedEntityData';

const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const outIdx = args.indexOf('--out');
const OUT_OVERRIDE = outIdx >= 0 ? args[outIdx + 1] : null;

// ---- minimal zip reader (central directory + local headers) ---------------
function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip end-of-central-directory not found');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory header at ' + p);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: () => [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lo = e.localOff;
      if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('bad local header for ' + name);
      const nl = buf.readUInt16LE(lo + 26);
      const el = buf.readUInt16LE(lo + 28);
      const start = lo + 30 + nl + el;
      const raw = buf.subarray(start, start + e.compSize);
      if (e.method === 0) return Buffer.from(raw);
      if (e.method === 8) return zlib.inflateRawSync(raw);
      throw new Error('unsupported zip method ' + e.method + ' for ' + name);
    },
  };
}

// ---- JVM class file parser -------------------------------------------------
function parseClass(buf, entryName) {
  let p = 0;
  const need = (n) => { if (p + n > buf.length) throw new Error('truncated class file ' + entryName); };
  const u1 = () => { need(1); return buf[p++]; };
  const u2 = () => { need(2); const v = buf.readUInt16BE(p); p += 2; return v; };
  const u4 = () => { need(4); const v = buf.readUInt32BE(p); p += 4; return v; };
  if (u4() !== 0xCAFEBABE) throw new Error('not a class file: ' + entryName);
  u2(); u2(); // minor, major
  const cpCount = u2();
  const cp = new Array(cpCount).fill(null);
  for (let i = 1; i < cpCount; i++) {
    const tag = u1();
    switch (tag) {
      case 1: { const len = u2(); cp[i] = { tag, utf8: buf.toString('utf8', p, p + len) }; p += len; break; }
      case 3: case 4: cp[i] = { tag }; p += 4; break;
      case 5: case 6: cp[i] = { tag }; p += 8; i++; break;
      case 7: cp[i] = { tag, nameIdx: u2() }; break;
      case 8: cp[i] = { tag, strIdx: u2() }; break;
      case 9: case 10: case 11: cp[i] = { tag, classIdx: u2(), ntIdx: u2() }; break;
      case 12: cp[i] = { tag, nameIdx: u2(), descIdx: u2() }; break;
      case 15: cp[i] = { tag, kind: u1(), refIdx: u2() }; break;
      case 16: cp[i] = { tag, descIdx: u2() }; break;
      case 17: case 18: cp[i] = { tag, bootIdx: u2(), ntIdx: u2() }; break;
      case 19: case 20: cp[i] = { tag, idx: u2() }; break;
      default: throw new Error('unknown constant pool tag ' + tag + ' in ' + entryName);
    }
  }
  const utf8 = (i) => (cp[i] && cp[i].tag === 1 ? cp[i].utf8 : null);
  const className = (i) => (cp[i] && cp[i].tag === 7 ? utf8(cp[i].nameIdx) : null);
  const cpRef = (i) => {
    const e = cp[i];
    if (!e || (e.tag !== 9 && e.tag !== 10 && e.tag !== 11)) return null;
    const nt = cp[e.ntIdx];
    return { owner: className(e.classIdx), name: utf8(nt.nameIdx), desc: utf8(nt.descIdx) };
  };
  u2(); // access flags
  const thisClass = className(u2());
  const superIdx = u2();
  const superClass = superIdx ? className(superIdx) : null;
  const ifaceCount = u2();
  for (let i = 0; i < ifaceCount; i++) u2();
  const skipAttrs = () => {
    const count = u2();
    for (let i = 0; i < count; i++) { u2(); const len = u4(); p += len; }
  };
  const fields = [];
  const fieldCount = u2();
  for (let i = 0; i < fieldCount; i++) {
    const access = u2();
    const name = utf8(u2());
    const desc = utf8(u2());
    fields.push({ access, name, desc });
    skipAttrs();
  }
  let clinit = null;
  const methodCount = u2();
  for (let i = 0; i < methodCount; i++) {
    u2();
    const name = utf8(u2());
    utf8(u2()); // descriptor
    const attrCount = u2();
    for (let a = 0; a < attrCount; a++) {
      const an = utf8(u2());
      const len = u4();
      const end = p + len;
      if (an === 'Code') {
        p += 4; // max_stack, max_locals
        const codeLen = u4();
        if (name === '<clinit>') clinit = Buffer.from(buf.subarray(p, p + codeLen));
      }
      p = end;
    }
  }
  skipAttrs();
  return { name: thisClass, superName: superClass, fields, clinit, cpRef };
}

// ---- <clinit> scan ---------------------------------------------------------
function scanClinit(cls) {
  const code = cls.clinit;
  if (!code) return [];
  const out = [];
  let pending = null;
  let p = 0;
  const need = (n) => { if (p + n > code.length) throw new Error('truncated bytecode in ' + cls.name); };
  const readU2 = () => { need(2); const v = code.readUInt16BE(p); p += 2; return v; };
  const readI4 = () => { need(4); const v = code.readInt32BE(p); p += 4; return v; };
  while (p < code.length) {
    const op = code[p++];
    switch (op) {
      case 0xb2: { // getstatic
        const ref = cls.cpRef(readU2());
        if (ref && ref.owner === EDS_CLASS) pending = { serializer: ref.name, defined: false };
        break;
      }
      case 0xb3: { // putstatic
        const ref = cls.cpRef(readU2());
        if (ref && ref.owner === cls.name && pending && pending.serializer) {
          out.push({ name: ref.name, serializer: pending.serializer });
          pending = null;
        }
        break;
      }
      case 0xb8: { // invokestatic
        const ref = cls.cpRef(readU2());
        if (ref && ref.owner === SED_CLASS && ref.name === 'defineId' && pending) pending.defined = true;
        break;
      }
      case 0x12: need(1); p += 1; break; // ldc
      case 0x13: case 0x14: case 0xb4: case 0xb5: case 0xb6: case 0xb7: case 0xbb: case 0xbd: case 0xc0: case 0xc1:
        need(2); p += 2; break;
      case 0xb9: need(4); p += 4; break;
      case 0xba: need(4); p += 4; break;
      case 0xc5: need(3); p += 3; break;
      case 0xaa: {
        const base = p - 1;
        const pad = (4 - ((base + 1) % 4)) % 4;
        p += pad;
        p += 4;
        const low = readI4(); const high = readI4();
        p += (high - low + 1) * 4;
        break;
      }
      case 0xab: {
        const base = p - 1;
        const pad = (4 - ((base + 1) % 4)) % 4;
        p += pad;
        p += 4;
        const npairs = readI4();
        p += npairs * 8;
        break;
      }
      case 0xc4: {
        need(1);
        const sub = code[p++];
        p += sub === 0x84 ? 4 : 2;
        break;
      }
      case 0x10: case 0x15: case 0x16: case 0x17: case 0x18: case 0x19:
      case 0x36: case 0x37: case 0x38: case 0x39: case 0x3a: case 0xa9: case 0xbc:
        need(1); p += 1; break;
      case 0x11: case 0x84: case 0x99: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e:
      case 0x9f: case 0xa0: case 0xa1: case 0xa2: case 0xa3: case 0xa4: case 0xa5: case 0xa6:
      case 0xa7: case 0xa8: case 0xc6: case 0xc7:
        need(2); p += 2; break;
      case 0xc8: case 0xc9: need(4); p += 4; break;
      default:
        // remaining opcodes have no operands
        break;
    }
  }
  return out;
}

// ---- entity name -> class mapping ------------------------------------------
function snake(s) {
  return s.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}
const BOAT_BASE = 'net/minecraft/world/entity/vehicle/boat/';
const CART_BASE = 'net/minecraft/world/entity/vehicle/minecart/';
const SPECIAL = {
  item: 'net/minecraft/world/entity/item/ItemEntity',
  experience_orb: 'net/minecraft/world/entity/ExperienceOrb',
  area_effect_cloud: 'net/minecraft/world/entity/AreaEffectCloud',
  armor_stand: 'net/minecraft/world/entity/decoration/ArmorStand',
  item_frame: 'net/minecraft/world/entity/decoration/ItemFrame',
  glow_item_frame: 'net/minecraft/world/entity/decoration/GlowItemFrame',
  painting: 'net/minecraft/world/entity/decoration/painting/Painting',
  leash_knot: 'net/minecraft/world/entity/decoration/LeashFenceKnotEntity',
  mannequin: 'net/minecraft/world/entity/decoration/Mannequin',
  cushion: 'net/minecraft/world/entity/decoration/Cushion',
  item_display: 'net/minecraft/world/entity/Display$ItemDisplay',
  block_display: 'net/minecraft/world/entity/Display$BlockDisplay',
  text_display: 'net/minecraft/world/entity/Display$TextDisplay',
  fishing_bobber: 'net/minecraft/world/entity/projectile/FishingHook',
  arrow: 'net/minecraft/world/entity/projectile/arrow/Arrow',
  spectral_arrow: 'net/minecraft/world/entity/projectile/arrow/SpectralArrow',
  trident: 'net/minecraft/world/entity/projectile/arrow/ThrownTrident',
  snowball: 'net/minecraft/world/entity/projectile/throwableitemprojectile/Snowball',
  egg: 'net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownEgg',
  ender_pearl: 'net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownEnderpearl',
  experience_bottle: 'net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownExperienceBottle',
  splash_potion: 'net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownSplashPotion',
  lingering_potion: 'net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownLingeringPotion',
  eye_of_ender: 'net/minecraft/world/entity/projectile/EyeOfEnder',
  firework_rocket: 'net/minecraft/world/entity/projectile/FireworkRocketEntity',
  evoker_fangs: 'net/minecraft/world/entity/projectile/EvokerFangs',
  llama_spit: 'net/minecraft/world/entity/projectile/LlamaSpit',
  shulker_bullet: 'net/minecraft/world/entity/projectile/ShulkerBullet',
  fireball: 'net/minecraft/world/entity/projectile/hurtingprojectile/LargeFireball',
  small_fireball: 'net/minecraft/world/entity/projectile/hurtingprojectile/SmallFireball',
  dragon_fireball: 'net/minecraft/world/entity/projectile/hurtingprojectile/DragonFireball',
  wither_skull: 'net/minecraft/world/entity/projectile/hurtingprojectile/WitherSkull',
  wind_charge: 'net/minecraft/world/entity/projectile/hurtingprojectile/windcharge/WindCharge',
  breeze_wind_charge: 'net/minecraft/world/entity/projectile/hurtingprojectile/windcharge/BreezeWindCharge',
  tnt: 'net/minecraft/world/entity/item/PrimedTnt',
  falling_block: 'net/minecraft/world/entity/item/FallingBlockEntity',
  lightning_bolt: 'net/minecraft/world/entity/LightningBolt',
  end_crystal: 'net/minecraft/world/entity/boss/enderdragon/EndCrystal',
  interaction: 'net/minecraft/world/entity/Interaction',
  marker: 'net/minecraft/world/entity/Marker',
  ominous_item_spawner: 'net/minecraft/world/entity/OminousItemSpawner',
  wither: 'net/minecraft/world/entity/boss/wither/WitherBoss',
  mooshroom: 'net/minecraft/world/entity/animal/cow/MushroomCow',
  snow_golem: 'net/minecraft/world/entity/animal/golem/SnowGolem',
  iron_golem: 'net/minecraft/world/entity/animal/golem/IronGolem',
  giant: 'net/minecraft/world/entity/monster/Giant',
  player: 'net/minecraft/world/entity/player/Player',
  minecart: CART_BASE + 'Minecart',
  chest_minecart: CART_BASE + 'MinecartChest',
  furnace_minecart: CART_BASE + 'MinecartFurnace',
  tnt_minecart: CART_BASE + 'MinecartTNT',
  spawner_minecart: CART_BASE + 'MinecartSpawner',
  hopper_minecart: CART_BASE + 'MinecartHopper',
  command_block_minecart: CART_BASE + 'MinecartCommandBlock',
};

function buildMetadata(classesRaw, serializerList) {
  const serByName = new Map(serializerList.map((s) => [s.name, s]));
  const entityClasses = new Map();
  for (const cls of classesRaw.values()) {
    let cur = cls; let guard = 0; let ok = false;
    while (cur && guard++ < 40) {
      if (cur.name === ENTITY_BASE) { ok = true; break; }
      cur = cur.superName ? classesRaw.get(cur.superName) : null;
    }
    if (ok) entityClasses.set(cls.name, cls);
  }
  const bySimple = new Map();
  for (const name of entityClasses.keys()) {
    const tail = name.slice(name.lastIndexOf('/') + 1);
    const outer = tail.split('$')[0];
    const inner = tail.includes('$') ? tail.slice(tail.lastIndexOf('$') + 1) : tail;
    for (const s of [outer, inner]) {
      const key = snake(s);
      if (!bySimple.has(key)) bySimple.set(key, name);
    }
  }
  const used = new Set();
  const entities = {};
  const unresolved = [];
  const entityNames = JSON.parse(fs.readFileSync(ENTITIES_PATH, 'utf8')).entities.map((e) => e.name);
  for (const name of entityNames) {
    let clsName = null;
    if (SPECIAL[name]) clsName = SPECIAL[name];
    else if (name.endsWith('_chest_raft')) clsName = BOAT_BASE + 'ChestRaft';
    else if (name.endsWith('_raft')) clsName = BOAT_BASE + 'Raft';
    else if (name.endsWith('_chest_boat')) clsName = BOAT_BASE + 'ChestBoat';
    else if (name.endsWith('_boat')) clsName = BOAT_BASE + 'Boat';
    else clsName = bySimple.get(name) || null;
    if (!clsName || !entityClasses.has(clsName)) { unresolved.push(name + ' -> ' + clsName); continue; }
    const chain = [];
    let cur = entityClasses.get(clsName); let guard = 0;
    while (cur && guard++ < 40) { chain.unshift(cur); if (cur.name === ENTITY_BASE) break; cur = cur.superName ? entityClasses.get(cur.superName) : null; }
    if (!chain.length || chain[0].name !== ENTITY_BASE) { unresolved.push(name + ' chain ' + clsName); continue; }
    const entries = [];
    for (const c of chain) {
      used.add(c.name);
      for (const f of c.clinitFields || []) {
        const s = serByName.get(f.serializer);
        if (!s) throw new Error('unknown serializer ' + f.serializer + ' on ' + c.name + '.' + f.name);
        entries.push({ index: entries.length, field: f.name, serializer: s.name, serializerId: s.id, class: c.name });
      }
    }
    entities[name] = { class: clsName, entries };
  }
  if (unresolved.length) throw new Error('unresolved entity classes: ' + unresolved.join('; '));
  const classes = {};
  for (const name of [...used].sort()) {
    const c = entityClasses.get(name);
    classes[name] = {
      super: c.superName || null,
      fields: (c.clinitFields || []).map((f) => ({ name: f.name, serializer: f.serializer, serializerId: serByName.get(f.serializer).id })),
    };
  }
  return { classes, entities };
}

function buildAll() {
  if (!fs.existsSync(JAR_PATH)) throw new Error('missing ' + JAR_PATH);
  const serRaw = JSON.parse(fs.readFileSync(SERIALIZERS_PATH, 'utf8'));
  const serializers = serRaw.serializers.map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.id - b.id);
  const zip = readZipEntries(fs.readFileSync(JAR_PATH));
  const classesRaw = new Map();
  const problems = [];
  for (const entryName of zip.names()) {
    if (!entryName.startsWith('net/minecraft/world/entity/') || !entryName.endsWith('.class')) continue;
    const cls = parseClass(zip.read(entryName), entryName);
    cls.clinitFields = scanClinit(cls);
    classesRaw.set(cls.name, cls);
  }
  const inEntityHierarchy = (name) => {
    let cur = classesRaw.get(name); let guard = 0;
    while (cur && guard++ < 40) {
      if (cur.name === ENTITY_BASE) return true;
      cur = cur.superName ? classesRaw.get(cur.superName) : null;
    }
    return false;
  };
  for (const cls of classesRaw.values()) {
    if (!inEntityHierarchy(cls.name)) continue;
    const accessorFields = cls.fields.filter((f) => f.desc === 'Lnet/minecraft/network/syncher/EntityDataAccessor;').map((f) => f.name);
    const seen = new Set(cls.clinitFields.map((d) => d.name));
    for (const n of accessorFields) if (!seen.has(n)) problems.push(cls.name + '.' + n + ' not found in <clinit> defineId scan');
    for (const d of cls.clinitFields) if (!accessorFields.includes(d.name)) problems.push(cls.name + ' clinit field ' + d.name + ' is not an EntityDataAccessor field');
  }
  const { classes, entities } = buildMetadata(classesRaw, serializers);
  const data = {
    version: '26.3',
    protocol: 777,
    source: '26.3 client.jar SynchedEntityData.defineId / EntityDataSerializers / ClassTreeIdRegistry',
    serializers,
    classes,
    entities,
  };
  return { data, problems };
}

function checkCommittedOnly() {
  const jp = OUT_OVERRIDE || JSON_OUT;
  if (!fs.existsSync(jp)) { console.error('missing ' + jp); process.exitCode = 1; return; }
  const raw = fs.readFileSync(jp, 'utf8');
  const data = JSON.parse(raw);
  const ids = new Set(data.serializers.map((s) => s.id));
  const errs = [];
  if (data.serializers.length !== 44) errs.push('serializer count ' + data.serializers.length);
  if (Object.keys(data.entities).length !== 161) errs.push('entity count ' + Object.keys(data.entities).length);
  for (const [n, e] of Object.entries(data.entities)) {
    if (!data.classes[e.class]) errs.push(n + ' missing class ' + e.class);
    e.entries.forEach((x, i) => {
      if (x.index !== i) errs.push(n + ' bad index ' + x.index + ' at ' + i);
      if (!ids.has(x.serializerId)) errs.push(n + ' bad serializer ' + x.serializerId);
    });
  }
  const js = fs.existsSync(JS_OUT) ? fs.readFileSync(JS_OUT, 'utf8') : '';
  const jsPrefix = '// Generated by tools/build-entity-metadata263.mjs from the official 26.3 client jar.\n// Do not edit by hand. Run: node tools/build-entity-metadata263.mjs\nconst DATA = ';
  if (!js.startsWith(jsPrefix)) errs.push('JS data module header');
  if (errs.length) { console.error('entity metadata check FAILED: ' + errs.slice(0, 10).join('; ')); process.exitCode = 1; }
  else console.log('entity metadata check OK without jar (committed files consistent: ' + Object.keys(data.entities).length + ' entities, ' + Object.keys(data.classes).length + ' classes, ' + data.serializers.length + ' serializers)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (CHECK && !fs.existsSync(JAR_PATH)) {
    checkCommittedOnly();
    process.exit(process.exitCode || 0);
  }
  const { data, problems } = buildAll();
  const jsonText = JSON.stringify(data) + '\n';
  const jsText = '// Generated by tools/build-entity-metadata263.mjs from the official 26.3 client jar.\n// Do not edit by hand. Run: node tools/build-entity-metadata263.mjs\nconst DATA = ' + JSON.stringify(data) + ';\nexport default DATA;\n';
  if (problems.length) {
    console.error('extraction problems (' + problems.length + '):');
    for (const p of problems.slice(0, 40)) console.error('  ' + p);
    process.exitCode = 1;
  }
  if (CHECK) {
    const cur = fs.existsSync(JSON_OUT) ? fs.readFileSync(JSON_OUT, 'utf8') : '';
    const curJs = fs.existsSync(JS_OUT) ? fs.readFileSync(JS_OUT, 'utf8') : '';
    const ok = cur === jsonText && curJs === jsText;
    console.log(ok ? 'entity metadata check OK (' + Object.keys(data.entities).length + ' entities, ' + Object.keys(data.classes).length + ' classes, ' + data.serializers.length + ' serializers)' : 'entity metadata OUT OF DATE');
    if (!ok) process.exitCode = 1;
  } else {
    const jp = OUT_OVERRIDE || JSON_OUT;
    fs.writeFileSync(jp, jsonText);
    if (!OUT_OVERRIDE) fs.writeFileSync(JS_OUT, jsText);
    console.log('wrote ' + path.relative(ROOT, jp) + ' (' + jsonText.length + ' chars)');
    if (!OUT_OVERRIDE) console.log('wrote ' + path.relative(ROOT, JS_OUT) + ' (' + jsText.length + ' chars)');
    console.log('entities ' + Object.keys(data.entities).length + ', classes ' + Object.keys(data.classes).length + ', serializers ' + data.serializers.length + ', problems ' + problems.length);
  }
}
