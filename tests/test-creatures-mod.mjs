// Creatures mod checks: the real mod file (examples/creatures.js) runs on the
// real modding API registry with a fake world, player and engine mob list.
//
// What this proves
//   1. the pack activates on api v1 and registers the heal station, the capture
//      ball and two creative entries;
//   2. four species sit in one table with name, type, health, attack, colour
//      and capture rate;
//   3. the type rule is water > fire > grass > water at x2 and x0.5;
//   4. a ball roll uses the species rate and drops when the creature is hurt;
//   5. a wild creature is a real engine body with the species health, and a
//      caught one leaves the world and joins the party;
//   6. a failed roll leaves the creature in the world;
//   7. the party holds six and refuses a seventh;
//   8. a battle round prints both damage numbers and the type multiplier, and
//      a win takes the wild body out of the world;
//   9. /creatures end stops the fight, /creatures party shows health in order;
//  10. the heal station heals every party creature;
//  11. the party and its health survive a reload.
//
// Plain Node, no browser. Run: node tests/test-creatures-mod.mjs
import { readFileSync } from 'node:fs';
import {
  clearModState, modContent, registerBlock, registerItem, registerCreativeItem,
  provideService, getService,
} from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond, extra) => {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + name + (extra === undefined ? '' : ' :: ' + extra)); }
  else console.log('ok   ' + name);
};

const SOURCE = readFileSync(new URL('../examples/creatures.js', import.meta.url), 'utf8');
const MANIFEST_LINE = SOURCE.split('\n')[0];
const manifest = JSON.parse(MANIFEST_LINE.replace(/^\/\/mcjs-module\s*/, ''));

// ---------------------------------------------------------------- harness

function makeWorld() {
  return { state: new Map() };
}

// The engine's mob list, as far as the mod can see it: spawn returns a body
// with an id and a health, hurt takes health away, remove takes the body out.
function makeMobs() {
  return {
    nextEid: 500,
    list: new Map(),
    spawn(type, x, y, z) {
      const m = { id: this.nextEid++, type, x, y, z, health: 10, maxHp: 10 };
      this.list.set(m.id, m);
      return m;
    },
    hurt(id, n) {
      const m = this.list.get(id);
      if (!m) return false;
      m.health = Math.max(0, m.health - n);
      return true;
    },
    remove(id) { return this.list.delete(id); },
  };
}

function makeApi(world, mobs, player, savedData) {
  const data = savedData || {};
  const events = new Map();
  const api = {};
  api.manifest = { id: 'creatures', permissions: ['content', 'world', 'player', 'storage', 'chat', 'commands'] };
  api.log = () => {};
  api.warn = () => {};
  api.chatLog = [];
  api.barLog = [];
  api.chat = (t) => api.chatLog.push(String(t));
  api.actionBar = (t) => api.barLog.push(String(t));

  api.registerBlock = (opts) => registerBlock(api.manifest, opts);
  api.registerItem = (opts) => registerItem(api.manifest, opts);
  api.registerCreativeItem = (opts) => registerCreativeItem(api.manifest, opts);
  api.provide = (name, impl) => provideService(api.manifest.id, name, impl);
  api.service = (name) => getService(name);

  api.on = (name, fn) => {
    let list = events.get(name);
    if (!list) { list = []; events.set(name, list); }
    list.push(fn);
    return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  api.onUseBlock = (fn) => { api.useHook = fn; return () => { api.useHook = null; }; };
  api.onUseEntity = (fn) => { api.entityHook = fn; return () => { api.entityHook = null; }; };
  api.command = (name, fn) => { (api.commands ||= {})[name] = fn; };

  api.data = {
    get(k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
    set(k, v) { if (v === undefined) delete data[k]; else data[k] = v; return true; },
    delete(k) { return delete data[k]; },
    keys() { return Object.keys(data); },
    flush() { return data; },
    raw: data,
  };

  api.player = () => ({ pos: player.pos, yaw: player.yaw, pitch: player.pitch, heldItem: () => player.held || null });
  api.world = () => ({
    getState: (x, y, z) => world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0,
    getBlockId: (x, y, z) => (world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0) >> 4,
    heightAt: () => 64,
  });
  api.game = () => ({ localServer: { mobs } });

  api.emit = (name, payload) => { for (const fn of events.get(name) || []) fn(payload); };
  api.use = (x, y, z, state, ctx) => (api.useHook ? api.useHook(api, null, x, y, z, state, ctx || {}) : false);
  api.useEntity = (entity, ctx) => (api.entityHook ? api.entityHook(api, null, entity, ctx || {}) : false);
  api.tick = (n = 1) => { for (let i = 0; i < n; i++) for (const fn of events.get('server:tick') || []) fn({ tick: i }); };
  api.command = (name, fn) => { (api.commands ||= {})[name] = fn; };
  return api;
}

const commanded = (api, line) => {
  const out = [];
  const parts = line.split(' ').slice(1);
  api.commands.creatures({ name: 'creatures', args: parts, reply: (t) => out.push(String(t)) });
  return out.join('\n');
};

const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(SOURCE, 'utf8').toString('base64');
const loaded = await import(moduleUrl);
const activate = loaded.activate;

// ---------------------------------------------------------------- 1. manifest

ok('manifest id', manifest.id === 'creatures', manifest.id);
ok('manifest version 1.0.0', manifest.version === '1.0.0', manifest.version);
ok('manifest api v1', manifest.apiVersion === 1, manifest.apiVersion);
ok('manifest permissions', ['content', 'world', 'player', 'storage', 'chat', 'commands'].every((p) => manifest.permissions.includes(p)), manifest.permissions.join(','));

// ---------------------------------------------------------------- 2. activate

clearModState();
const world = makeWorld();
const mobs = makeMobs();
const player = { pos: [0.5, 65, 0.5], yaw: 0, pitch: 0, held: null };
const saved = {};
const api = makeApi(world, mobs, player, saved);
activate(api);
api.emit('world:load', { game: null, world: null });
const c = getService('creatures');
ok('service provided', !!c, 'no creatures service');
const ids = c.ids();
const healId = modContent().blocks.find((b) => b.qualified === 'creatures:heal_station');
const ballItem = modContent().items.find((i) => i.qualified === 'creatures:capture_ball');
ok('heal station block registered', !!healId && healId.id === ids.block, healId && healId.id);
ok('capture ball item registered', !!ballItem && ballItem.id === ids.item, ballItem && ballItem.id);
ok('creative entries', modContent().creative.length === 2, modContent().creative.length);

// ---------------------------------------------------------------- 3. species

const species = c.species();
ok('four species', species.length === 4, species.length);
ok('species fields', species.every((s) => typeof s.name === 'string' && typeof s.type === 'string' &&
  typeof s.hp === 'number' && typeof s.atk === 'number' && typeof s.colour === 'number' &&
  typeof s.capture === 'number'), JSON.stringify(species[0]));
ok('species types', species.every((s) => ['fire', 'water', 'grass'].includes(s.type)), species.map((s) => s.type).join(','));
ok('species names', species.map((s) => s.name).join(',') === 'Emberpup,Tidefin,Mossling,Cinderbat', species.map((s) => s.name).join(','));

// ---------------------------------------------------------------- 4. type rule

ok('water beats fire x2', c.typeMultiplier('water', 'fire') === 2);
ok('fire beats grass x2', c.typeMultiplier('fire', 'grass') === 2);
ok('grass beats water x2', c.typeMultiplier('grass', 'water') === 2);
ok('fire into water x0.5', c.typeMultiplier('fire', 'water') === 0.5);
ok('fire into fire x1', c.typeMultiplier('fire', 'fire') === 1);

// ---------------------------------------------------------------- 5. capture rate

const ember = species.find((s) => s.id === 'emberpup');
ok('full health chance is the species rate', Math.abs(c.captureChance('emberpup', ember.hp) - 0.45) < 1e-9, c.captureChance('emberpup', ember.hp));
const half = c.captureChance('emberpup', 13);
ok('hurt is a lower chance', half < 0.45 && half > 0, half);
ok('chance never reaches zero', c.captureChance('cinderbat', 0) >= 0.05, c.captureChance('cinderbat', 0));

// ---------------------------------------------------------------- 6. spawn

const wildId = c.spawnAt('emberpup', 10.5, 64, 10.5);
const body = mobs.list.get(wildId);
ok('wild body spawned', !!body, wildId);
ok('body has the species health', body.health === ember.hp && body.maxHp === ember.hp, body.health + '/' + body.maxHp);
const wild1 = c.wild();
ok('wild record', wild1.length === 1 && wild1[0].species === 'emberpup' && wild1[0].hp === 26, JSON.stringify(wild1));

// ---------------------------------------------------------------- 7. catches

const realRandom = Math.random;
const withRandom = (v, fn) => { let out; Math.random = () => v; try { out = fn(); } finally { Math.random = realRandom; } return out; };

api.barLog.length = 0;
const caught = withRandom(0.01, () => api.useEntity({ id: wildId, type: 95 }, { held: { id: ids.item, count: 5 } }));
ok('ball click consumed', caught === true);
const party1 = c.party();
ok('caught creature joins the party', party1.length === 1 && party1[0].species === 'emberpup' && party1[0].hp === 26, JSON.stringify(party1));
ok('caught body leaves the world', !mobs.list.has(wildId));
ok('wild list is empty after the catch', c.wild().length === 0, c.wild().length);
ok('action bar shows the roll', /roll 1% < 45%/.test(api.barLog.join(' | ')) && /3 shakes/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

// a second catch brings in Tidefin, party 2
const wildT = c.spawnAt('tidefin', 8.5, 64, 8.5);
withRandom(0.02, () => api.useEntity({ id: wildT }, { held: { id: ids.item } }));
ok('second catch is tidefin', c.party().length === 2 && c.party()[1].species === 'tidefin' && c.party()[1].hp === 30, JSON.stringify(c.party()));

// a failed roll leaves the creature and shakes it
const wild2 = c.spawnAt('tidefin', 4.5, 64, 4.5);
api.barLog.length = 0;
withRandom(0.99, () => api.useEntity({ id: wild2 }, { held: { id: ids.item } }));
ok('failed roll keeps the creature', mobs.list.has(wild2) && c.wild().length === 1, c.wild().length);
ok('failed roll keeps the party', c.party().length === 2, c.party().length);
ok('failed roll shakes once or twice', /shake/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

// an entity this mod did not spawn is left to the game
ok('foreign entity not taken', api.useEntity({ id: 987654, type: 63 }, {}) === false);

// ---------------------------------------------------------------- 8. party cap

while (c.party().length < 6) {
  const id = c.spawnAt('mossling', 20 + c.party().length, 64, 20);
  withRandom(0.01, () => api.useEntity({ id }, { held: { id: ids.item } }));
}
ok('party fills to six', c.party().length === 6, c.party().length);
const extra = c.spawnAt('mossling', 30.5, 64, 30.5);
api.barLog.length = 0;
withRandom(0.01, () => api.useEntity({ id: extra }, { held: { id: ids.item } }));
ok('seventh catch refused', c.party().length === 6, c.party().length);
ok('refused catch keeps the creature', mobs.list.has(extra) && /party full/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
ok('party report lists six with health', /6\/6/.test(commanded(api, 'creatures party')), commanded(api, 'creatures party'));

// ---------------------------------------------------------------- 9. battle

// Tidefin (water, 30 hp, 6 atk) is party 2 and is out; Cinderbat is fire.
commanded(api, 'creatures pick 2');
const foe = c.spawnAt('cinderbat', 12.5, 64, 12.5);
api.chatLog.length = 0;
api.barLog.length = 0;
const round1 = api.useEntity({ id: foe }, { held: null });
ok('battle click consumed', round1 === true);
const chat1 = api.chatLog.join(' | ');
ok('tidefin hits for 12 (water x2 into fire)', /Tidefin hits Cinderbat for 12 \(water vs fire x2\)/.test(chat1), chat1);
ok('cinderbat hits back for 4 (fire x0.5 into water)', /Cinderbat hits Tidefin for 4 \(fire vs water x0.5\)/.test(chat1), chat1);
const foeRec = c.wild().find((w) => w.mobId === foe);
ok('wild health after round one', foeRec && foeRec.hp === 6, JSON.stringify(foeRec));
const partyAfter1 = c.party();
ok('party health after round one', partyAfter1[1].hp === 26, JSON.stringify(partyAfter1[1]));
ok('action bar shows the turn', /Battle turn 1/.test(api.barLog.join(' | ')) && /18\b|\b6\/18/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
ok('battle health synced to the body', mobs.list.get(foe).health === 6, mobs.list.get(foe).health);

const ended = commanded(api, 'creatures end');
ok('end command stops the fight', /ended after 1 turns/.test(ended), ended);
ok('end clears the battle record', api.data.get('battle') === null || api.data.get('battle') === undefined, JSON.stringify(api.data.get('battle')));

// the next round wins
api.chatLog.length = 0;
api.barLog.length = 0;
api.useEntity({ id: foe }, { held: null });
ok('win takes the body out of the world', !mobs.list.has(foe), 'body still there');
ok('win clears the wild record', !c.wild().some((w) => w.mobId === foe), JSON.stringify(c.wild()));
ok('win says so', /Battle won/.test(api.chatLog.join(' | ')), api.chatLog.join(' | '));
ok('win does not damage the party again', c.party()[1].hp === 26, c.party()[1].hp);

// ---------------------------------------------------------------- 10. heal station

world.state.set('3,64,3', (healId.id << 4) | 0);
api.barLog.length = 0;
const used = api.use(3, 64, 3, world.state.get('3,64,3'));
ok('heal station click consumed', used === true);
ok('heal station fills the party', c.party().every((m) => m.hp === m.maxHp), c.party().map((m) => m.hp + '/' + m.maxHp).join(','));
ok('heal station reports the heal', /1 creature healed/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
ok('a second click heals nothing', /0 creatures healed/.test((() => { api.barLog.length = 0; api.use(3, 64, 3, world.state.get('3,64,3')); return api.barLog.join(' | '); })()));
ok('a normal block is not taken', api.use(4, 64, 4, 1 << 4) === false);

// ---------------------------------------------------------------- 11. ticks

mobs.list.clear();
api.data.set('wild', {});
api.tick(1);
ok('a tick spawns wild creatures near the player', c.wild().length === 3, c.wild().length);
ok('spawned bodies are real', c.wild().every((w) => mobs.list.has(w.mobId)), 'missing body');
ok('battle does not start on a foreign body', api.useEntity({ id: 424242 }, {}) === false);

// ---------------------------------------------------------------- 12. reload

const before = c.party();
const freshMobs = makeMobs();
const api2 = makeApi(world, freshMobs, player, saved);
activate(api2);
api2.emit('world:load', { game: null, world: null });
const c2 = getService('creatures');
const after = c2.party();
ok('party survives the reload', after.length === before.length && after.every((m, i) => m.species === before[i].species && m.hp === before[i].hp), JSON.stringify(after));
ok('active creature survives the reload', c2.special() === 1, c2.special());
ok('wild list restarts empty on load', c2.wild().length === 0, c2.wild().length);
api2.tick(1);
ok('wild creatures come back after the reload', c2.wild().length === 3, c2.wild().length);
ok('battle record cleared on load', (api2.data.get('battle') || null) === null, JSON.stringify(api2.data.get('battle')));

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
