// build-sound-events263.mjs — extract the real 26.3 sound event table
// from the official 26.3 client jar (external/vanilla263/client.jar).
//
// Source of truth:
//   - net/minecraft/sounds/SoundEvents.class <clinit>: every call to
//     SoundEvents.register* / BuiltInRegistries.SOUND_EVENT.register* is
//     executed in registry order with the jar's own identifier helpers
//     (including the cat/chicken/cow/pig/wolf sound-variant helpers and the
//     8 goat horn variants, which build event names at class-init time).
//   - net/minecraft/sounds/SoundEvent.class: getRange(F) returns
//     fixedRange.orElse(max(1.0F, volume) * 16.0F). SoundEvents creates all
//     1991 registry entries as variable-range events; fixedRange is kept in
//     the table so a jar with fixed-range events still extracts correctly.
//   - app/assets/minecraft/sounds.json: sound sample definitions (1991 keys;
//     `entity.chicken_picky.step` is a sound definition with no registry event,
//     and `intentionally_empty` is a registry event with no sound definition).
//
// Outputs (deterministic):
//   app/data/mc263-sound-events.json
//   app/js/audio/sound-events263-data.js
//
// Usage: node tools/build-sound-events263.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseClass } from '../app/adapter/classfile.js';
import { Jvm } from '../app/adapter/jvm.js';
import { walk } from '../app/adapter/bytecode.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const JAR_PATH = path.join(ROOT, 'external', 'vanilla263', 'client.jar');
const SOUNDS_JSON = path.join(ROOT, 'app', 'assets', 'minecraft', 'sounds.json');
const JSON_OUT = path.join(ROOT, 'app', 'data', 'mc263-sound-events.json');
const JS_OUT = path.join(ROOT, 'app', 'js', 'audio', 'sound-events263-data.js');

const SE_CLASS = 'net/minecraft/sounds/SoundEvents';
const SE_FILE = SE_CLASS + '.class';

const args = process.argv.slice(2);
const CHECK = args.includes('--check');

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

// ---- BootstrapMethods attribute reader (for lambda concat recipes) --------
function parseBootstrapTable(buf) {
  let o = 0;
  const u1 = () => buf[o++];
  const u2 = () => { const v = buf.readUInt16BE(o); o += 2; return v; };
  const u4 = () => { const v = buf.readUInt32BE(o); o += 4; return v; };
  if (u4() !== 0xCAFEBABE) throw new Error('not a class file');
  u2(); u2();
  const n = u2();
  const cp = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const t = u1();
    switch (t) {
      case 1: { const l = u2(); cp[i] = { t, utf8: buf.toString('utf8', o, o + l) }; o += l; break; }
      case 3: case 4: cp[i] = { t }; o += 4; break;
      case 5: case 6: cp[i] = { t }; o += 8; i++; break;
      case 7: case 8: case 16: case 19: case 20: cp[i] = { t, idx: u2() }; break;
      case 9: case 10: case 11: case 12: case 17: case 18: cp[i] = { t, a: u2(), b: u2() }; break;
      case 15: cp[i] = { t, k: u1(), ref: u2() }; break;
      default: throw new Error('unknown constant pool tag ' + t);
    }
  }
  o += 6; // access flags, this class, super class
  const ifaceCount = u2();
  o += ifaceCount * 2;
  const skipAttrs = () => {
    const count = u2();
    for (let i = 0; i < count; i++) { u2(); const len = u4(); o += len; }
  };
  const fieldCount = u2();
  for (let i = 0; i < fieldCount; i++) { u2(); u2(); u2(); skipAttrs(); }
  const methodCount = u2();
  for (let i = 0; i < methodCount; i++) { u2(); u2(); u2(); skipAttrs(); }
  const attrCount = u2();
  let bootstrapMethods = null;
  for (let i = 0; i < attrCount; i++) {
    const attrName = cp[u2()]?.utf8;
    const len = u4();
    const end = o + len;
    if (attrName === 'BootstrapMethods') {
      const count = u2();
      bootstrapMethods = [];
      for (let j = 0; j < count; j++) {
        u2(); // bootstrap_method_ref
        const argCount = u2();
        const bsmArgs = [];
        for (let k = 0; k < argCount; k++) bsmArgs.push(u2());
        bootstrapMethods.push(bsmArgs);
      }
    }
    o = end;
  }
  const cpString = (i) => {
    const e = cp[i];
    return e && e.t === 8 ? (cp[e.idx]?.utf8 ?? null) : null;
  };
  return { cp, bootstrapMethods, cpString };
}

// ---- JVM helpers for SoundEvents <clinit> and variant enums ---------------
function makeJvm(zip) {
  const jar = {
    read: (name) => zip.read(name),
    list: (prefix) => zip.names().filter((n) => n.startsWith(prefix)),
  };
  const jvm = new Jvm(jar, { maxSteps: 5e7 });
  const str = (o) => (typeof o === 'string' ? o : (o && o.value !== undefined ? o.value : String(o)));
  const ic = (k, fn) => { jvm.intercept[k] = fn; };

  // external Java helpers used by SoundEvents / the variant enums
  ic('java/lang/String.length()I', (a, s) => str(s).length);
  ic('java/lang/String.equals(Ljava/lang/Object;)Z', (a, s) => (str(s) === str(a[1]) ? 1 : 0));
  ic('java/lang/String.isEmpty()Z', (a, s) => (str(s).length === 0 ? 1 : 0));
  ic('java/lang/String.hashCode()I', (a, s) => {
    let h = 0;
    for (const c of str(s)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
    return h;
  });
  ic('java/lang/String.indexOf(Ljava/lang/String;)I', (a, s) => str(s).indexOf(str(a[1])));
  ic('java/lang/String.substring(I)Ljava/lang/String;', (a, s) => str(s).slice(a[1]));
  ic('java/lang/String.substring(II)Ljava/lang/String;', (a, s) => str(s).slice(a[1], a[2]));
  ic('java/lang/String.toString()Ljava/lang/String;', (a, s) => str(s));
  ic('java/lang/Object.toString()Ljava/lang/String;', (a, s) => (s && s.path !== undefined ? 'minecraft:' + s.path : String(s)));
  ic('java/util/List.size()I', (a, s) => (Array.isArray(s) ? s.length : (s?.items?.length || 0)));
  ic('java/util/List.isEmpty()Z', (a, s) => ((Array.isArray(s) ? s.length : (s?.items?.length || 0)) === 0 ? 1 : 0));
  ic('java/lang/Enum.<init>(Ljava/lang/String;I)V', () => {});

  // Identifier / SoundEvent / Registry intercepts record every registration
  ic('net/minecraft/resources/Identifier.withDefaultNamespace(Ljava/lang/String;)Lnet/minecraft/resources/Identifier;',
    (a) => ({ ns: 'minecraft', path: a[0] }));
  ic('net/minecraft/sounds/SoundEvent.createFixedRangeEvent(Lnet/minecraft/resources/Identifier;F)Lnet/minecraft/sounds/SoundEvent;',
    (a) => ({ __sound: { id: a[0]?.path ?? String(a[0]), fixedRange: a[1] } }));
  ic('net/minecraft/sounds/SoundEvent.createVariableRangeEvent(Lnet/minecraft/resources/Identifier;)Lnet/minecraft/sounds/SoundEvent;',
    (a) => ({ __sound: { id: a[0]?.path ?? String(a[0]), fixedRange: null } }));

  // The JVM shim only implements the external calls needed for the two tiny
  // enum/array ops above; array clone is how Enum.values() copies $VALUES.
  const origCall = jvm.callExternal.bind(jvm);
  jvm.callExternal = (owner, name, desc, self, a) => {
    if (owner.startsWith('[') && name === 'clone') return self && self.slice ? self.slice() : self;
    if (owner === 'java/util/Objects' && name === 'requireNonNull') return a[0];
    return origCall(owner, name, desc, self, a);
  };
  return jvm;
}

function enumValues(jvm, clsName) {
  const cls = jvm.cls(clsName);
  if (!cls) throw new Error('missing class ' + clsName);
  jvm.statics.set(clsName, {});
  const clinit = cls.methods.find((m) => m.name === '<clinit>');
  if (!clinit) throw new Error('missing <clinit> in ' + clsName);
  jvm.run(cls, clinit, []);
  const values = jvm.invoke(clsName, 'values', '()[L' + clsName + ';', undefined, [], false);
  if (!Array.isArray(values)) throw new Error('values() failed for ' + clsName);
  return values.map((v) => {
    const out = {};
    for (const [k, val] of Object.entries(v.fields || {})) {
      const field = k.split('.').pop();
      if (typeof val === 'string') out[field] = val;
    }
    if (!out.identifier || !out.soundEventIdentifier) {
      throw new Error('bad enum value in ' + clsName + ': ' + JSON.stringify(out));
    }
    return out;
  });
}

// The sound-variant helpers build event names at class-init time with
// StringConcatFactory recipes. Read the invokedynamic recipe strings (the
// `\u0001` placeholder is replaced by SoundSet.getSoundEventIdentifier()).
const VARIANT_FAMILIES = [
  {
    fn: 'registerCatSoundVariants',
    desc: '()Ljava/util/Map;',
    enumClass: 'net/minecraft/world/entity/animal/feline/CatSoundVariants$SoundSet',
    lambda: 'lambda$registerCatSoundVariants$1',
  },
  {
    fn: 'registerChickenSoundVariants',
    desc: '()Ljava/util/Map;',
    enumClass: 'net/minecraft/world/entity/animal/chicken/ChickenSoundVariants$SoundSet',
    lambda: 'lambda$registerChickenSoundVariants$1',
  },
  {
    fn: 'registerCowSoundVariants',
    desc: '()Ljava/util/Map;',
    enumClass: 'net/minecraft/world/entity/animal/cow/CowSoundVariants$SoundSet',
    lambda: 'lambda$registerCowSoundVariants$1',
  },
  {
    fn: 'registerPigSoundVariants',
    desc: '()Ljava/util/Map;',
    enumClass: 'net/minecraft/world/entity/animal/pig/PigSoundVariants$SoundSet',
    lambda: 'lambda$registerPigSoundVariants$1',
  },
  {
    fn: 'registerWolfSoundVariants',
    desc: '()Ljava/util/Map;',
    enumClass: 'net/minecraft/world/entity/animal/wolf/WolfSoundVariants$SoundSet',
    lambda: 'lambda$registerWolfSoundVariants$1',
  },
];

function recipeForIndy(boot, cpIndex) {
  const e = boot.cp[cpIndex];
  if (!e || e.t !== 18) return null;
  const bsmArgs = boot.bootstrapMethods?.[e.a];
  if (!bsmArgs) return null;
  for (const ai of bsmArgs) {
    const s = boot.cpString(ai);
    if (typeof s === 'string' && s.includes('\u0001')) return s;
  }
  return null;
}

function lambdaRecipes(seClass, boot, methodName) {
  const m = seClass.methods.find((x) => x.name === methodName);
  if (!m) throw new Error('missing lambda method ' + methodName);
  const out = [];
  for (const ins of walk(m.code)) {
    if (ins.op === 0xba) {
      const r = recipeForIndy(boot, ins.u2);
      if (r) out.push(r);
    }
  }
  if (!out.length) throw new Error('no string-concat recipes in ' + methodName);
  return out;
}

// ---- real 26.3 SoundSource mapping (sounds.json has no category field) ----
// Categories match the mixer sliders: master, music, record, weather, block,
// hostile, neutral, player, ambient. Vanilla uses SoundSource.RECORDS for note
// blocks and music discs, PLAYERS for player/item/XP sounds, BLOCKS for
// explosions/fire/TNT, WEATHER for lightning.
const HOSTILE_SOUND = /^entity\.(creeper|skeleton|wither_skeleton|stray|bogged|spider|cave_spider|zombie|husk|drowned|zombie_villager|giant|blaze|ghast|enderman|slime|magma_cube|silverfish|witch|wither|ender_dragon|guardian|elder_guardian|shulker|phantom|vindicator|evoker|vex|pillager|ravager|zoglin|hoglin|piglin|piglin_brute|breeze|warden|creaking|parched|zombie_nautilus|mannequin|illusioner|sulfur_cube|camel_husk)\./;

export function categoryForSoundEvent263(name) {
  const n = String(name || '').replace(/^minecraft:/, '');
  if (n === 'intentionally_empty') return 'master';
  if (n.startsWith('music_disc.')) return 'record';
  if (n.startsWith('music.')) return 'music';
  if (n.startsWith('weather.')) return 'weather';
  if (n.startsWith('ambient.')) return 'ambient';
  if (n.startsWith('ui.')) return 'master';
  if (n.startsWith('block.')) return n.startsWith('block.note_block.') ? 'record' : 'block';
  if (n.startsWith('item.')) return 'player';
  if (n.startsWith('enchant.')) return 'player';
  if (n.startsWith('particle.')) return 'ambient';
  if (n.startsWith('event.')) return 'neutral';
  if (n.startsWith('entity.lightning_bolt.')) return 'weather';
  if (n.startsWith('entity.player.')) return 'player';
  if (n.startsWith('entity.hostile.')) return 'hostile';
  if (n.startsWith('entity.item.') || n.startsWith('entity.experience_orb.')) return 'player';
  if (n === 'entity.generic.explode' || n === 'entity.generic.extinguish_fire') return 'block';
  if (n === 'entity.tnt.primed') return 'block';
  if (HOSTILE_SOUND.test(n)) return 'hostile';
  if (n.startsWith('entity.')) return 'neutral';
  return 'master';
}

// ---- extraction ------------------------------------------------------------
export function extractSoundEvents263() {
  if (!fs.existsSync(JAR_PATH)) {
    throw new Error('missing 26.3 client jar: ' + JAR_PATH);
  }
  const zip = readZipEntries(fs.readFileSync(JAR_PATH));
  const seRaw = zip.read(SE_FILE);
  if (!seRaw) throw new Error('missing ' + SE_FILE + ' in client jar');
  const seClass = parseClass(seRaw);
  const boot = parseBootstrapTable(seRaw);

  const jvm = makeJvm(zip);
  const events = [];
  const seen = new Set();

  const record = (key, sound) => {
    const name = String(key || '').replace(/^minecraft:/, '');
    if (!name) throw new Error('empty sound event key');
    if (seen.has(name)) throw new Error('duplicate sound event ' + name);
    seen.add(name);
    const s = sound?.__sound || {};
    const soundId = String(s.id || name).replace(/^minecraft:/, '');
    if (soundId !== name) throw new Error('sound id differs for ' + name + ': ' + soundId);
    events.push({
      name,
      registryId: events.length,
      fixedRange: s.fixedRange === null || s.fixedRange === undefined ? null : s.fixedRange,
    });
  };

  const regDesc = '(Lnet/minecraft/core/Registry;Lnet/minecraft/resources/Identifier;Ljava/lang/Object;)Ljava/lang/Object;';
  const regHolderDesc = '(Lnet/minecraft/core/Registry;Lnet/minecraft/resources/Identifier;Ljava/lang/Object;)Lnet/minecraft/core/Holder$Reference;';
  jvm.intercept['net/minecraft/core/Registry.register' + regDesc] = (a) => {
    record(a[1]?.path ?? a[1], a[2]);
    return a[2];
  };
  jvm.intercept['net/minecraft/core/Registry.registerForHolder' + regHolderDesc] = (a) => {
    record(a[1]?.path ?? a[1], a[2]);
    return { __holder: true, value: a[2] };
  };

  // Variant helpers build their event lists from SoundSet enum values and
  // StringConcatFactory recipes; intercept them so the registry order is exact.
  for (const fam of VARIANT_FAMILIES) {
    const values = enumValues(jvm, fam.enumClass);
    const recipes = lambdaRecipes(seClass, boot, fam.lambda);
    const names = [];
    for (const v of values) {
      for (const r of recipes) names.push(r.replace(/\u0001/g, v.soundEventIdentifier));
    }
    jvm.intercept[SE_CLASS + '.' + fam.fn + fam.desc] = () => {
      for (const nm of names) record(nm, { __sound: { id: nm, fixedRange: null } });
      return {};
    };
  }
  const goatFn = 'registerGoatHornSoundVariants';
  const goatDesc = '()Lcom/google/common/collect/ImmutableList;';
  const goatRecipes = lambdaRecipes(seClass, boot, 'lambda$registerGoatHornSoundVariants$0');
  const goatRecipe = goatRecipes[0];
  jvm.intercept[SE_CLASS + '.' + goatFn + goatDesc] = () => {
    for (let i = 0; i < 8; i++) {
      const nm = goatRecipe.replace(/\u0001/g, String(i));
      record(nm, { __sound: { id: nm, fixedRange: null } });
    }
    return [];
  };

  jvm.statics.set(SE_CLASS, {});
  const cls = jvm.cls(SE_CLASS);
  const clinit = cls.methods.find((m) => m.name === '<clinit>');
  if (!clinit) throw new Error('missing SoundEvents.<clinit>');
  jvm.run(cls, clinit, []);

  if (events.length < 1000) throw new Error('extracted too few sound events: ' + events.length);
  return events;
}

export function buildSoundEventData263() {
  const events = extractSoundEvents263();
  const defs = JSON.parse(fs.readFileSync(SOUNDS_JSON, 'utf8'));
  const defNames = Object.keys(defs);
  const names = new Set(events.map((e) => e.name));
  const classOnly = events.map((e) => e.name).filter((n) => !Object.hasOwn(defs, n));
  const soundsJsonOnly = defNames.filter((n) => !names.has(n));
  if (classOnly.length !== 1 || classOnly[0] !== 'intentionally_empty') {
    throw new Error('unexpected class-only sound events: ' + JSON.stringify(classOnly));
  }
  if (soundsJsonOnly.length !== 1 || soundsJsonOnly[0] !== 'entity.chicken_picky.step') {
    throw new Error('unexpected sounds.json-only events: ' + JSON.stringify(soundsJsonOnly));
  }
  const categoryCounts = {};
  const outEvents = events.map((e) => {
    const category = categoryForSoundEvent263(e.name);
    categoryCounts[category] = (categoryCounts[category] || 0) + 1;
    return { name: e.name, registryId: e.registryId, fixedRange: e.fixedRange, category };
  });
  const sortedCats = Object.fromEntries(Object.entries(categoryCounts).sort(([a], [b]) => a.localeCompare(b)));
  return {
    version: '26.3',
    protocol: 777,
    source: '26.3 client.jar net/minecraft/sounds/SoundEvents.class (registry order, fixed ranges) + SoundEvent.getRange',
    registry: 'minecraft:sound_event',
    defaultRange: 16,
    rangeRule: 'fixedRange ?? max(1, volume) * 16',
    count: outEvents.length,
    categoryCounts: sortedCats,
    events: outEvents,
    soundsJsonCount: defNames.length,
    classOnly,
    soundsJsonOnly,
  };
}

export function renderSoundEventsJS263(data) {
  return '// Generated by tools/build-sound-events263.mjs from the official 26.3 client jar.\n' +
    '// Do not edit by hand. Run: node tools/build-sound-events263.mjs\n' +
    'const DATA = ' + JSON.stringify(data) + ';\nexport default DATA;\n';
}

function summary(data) {
  const fixed = data.events.filter((e) => e.fixedRange !== null).length;
  return `${data.count} events, ${data.soundsJsonCount} sounds.json keys, ${fixed} fixed-range, categories ${JSON.stringify(data.categoryCounts)}`;
}

function main() {
  const data = buildSoundEventData263();
  const jsonText = JSON.stringify(data) + '\n';
  const jsText = renderSoundEventsJS263(data);
  if (CHECK) {
    let ok = true;
    for (const [file, want] of [[JSON_OUT, jsonText], [JS_OUT, jsText]]) {
      const rel = path.relative(ROOT, file);
      const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      if (have !== want) {
        console.error(`out of sync: ${rel}${have === null ? ' (missing)' : ''}`);
        ok = false;
      }
    }
    if (!ok) process.exitCode = 1;
    else console.log('sound events in sync: ' + summary(data));
    return;
  }
  fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  fs.mkdirSync(path.dirname(JS_OUT), { recursive: true });
  fs.writeFileSync(JSON_OUT, jsonText);
  fs.writeFileSync(JS_OUT, jsText);
  console.log('wrote ' + path.relative(ROOT, JSON_OUT) + ' and ' + path.relative(ROOT, JS_OUT) + ': ' + summary(data));
}

const invokedDirectly = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();
