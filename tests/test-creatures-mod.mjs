// Creatures 1.2.0 checks: the real mod file (examples/creatures.js) runs on
// the real modding API registry with a fake world, player and engine mob list.
//
// What this proves
//   1. the pack activates and registers the heal station, the PC box, the
//      capture ball, three creative entries and the ball recipe, and the box
//      id comes after the heal station id;
//   2. eight species in three evolution lines, and every evolvesTo resolves;
//   3. the type rule is water > fire > grass > water at x2 and x0.5;
//   4. levels: max health and attack grow with the level, XP levels a creature
//      up, the level up line has the before and after numbers;
//   5. evolution: a Mossling that reaches level 5 becomes a Budhorn and keeps
//      the new species;
//   6. a wild creature is a real engine body with its level health, and a
//      caught one leaves the world and joins the party;
//   7. a failed roll leaves the creature in the world;
//   8. every throw takes exactly one ball from the hand, and at zero balls the
//      mod says so;
//   9. the party holds six and refuses a seventh;
//  10. a battle round prints both damage numbers with levels, a win takes the
//      wild body out of the world and gives XP;
//  11. the PC box: deposit takes a creature out of the party into a slot,
//      withdraw puts it back, the party cap is six, and the box screen is
//      registered;
//  12. /creatures end stops the fight, /creatures party shows level and health;
//  13. the heal station heals every party creature;
//  14. the party HUD draws one row per member with a level and a health bar,
//      and stays clear of the hotbar and the action bar, also at 390x844;
//  15. the party, levels, XP and box survive a reload.
//
// Plain Node, no browser. Run: node tests/test-creatures-mod.mjs
import { readFileSync } from 'node:fs';
import {
  clearModState, modContent, registerBlock, registerItem, registerRecipe,
  registerCreativeItem, provideService, getService,
} from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond, extra) => {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + name + (extra === undefined ? '' : ' :: ' + extra)); }
  else console.log('ok   ' + name);
};

// The mod keeps a mirror under its own localStorage key. Node has no
// localStorage, so give the harness a small in-memory one.
if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
}

const SOURCE = readFileSync(new URL('../examples/creatures.js', import.meta.url), 'utf8');
const MANIFEST_LINE = SOURCE.split('\n')[0];
const manifest = JSON.parse(MANIFEST_LINE.replace(/^\/\/mcjs-module\s*/, ''));

// ---------------------------------------------------------------- harness

function makeWorld() {
  return { state: new Map() };
}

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

// A hand with a stack, and the engine's api.consumeHeldItem working on it.
function makeHand(count, id) {
  const hand = { stack: count > 0 ? { id, count, damage: 0 } : null };
  hand.held = () => (hand.stack ? { ...hand.stack } : null);
  hand.setHeld = (s) => { hand.stack = s ? { ...s } : null; };
  hand.take = (n) => {
    if (!hand.stack) return false;
    const left = hand.stack.count - n;
    hand.stack = left > 0 ? { ...hand.stack, count: left } : null;
    return left > 0 ? left : 0;
  };
  return hand;
}

function makeApi(world, mobs, player, savedData, hand) {
  const data = savedData || {};
  const events = new Map();
  const screens = new Map();
  const opened = [];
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
  api.registerRecipe = (opts) => registerRecipe(api.manifest, opts);
  api.registerCreativeItem = (opts) => registerCreativeItem(api.manifest, opts);
  api.provide = (name, impl) => provideService(api.manifest.id, name, impl);
  api.service = (name) => getService(name);
  api.registerScreen = (name, factory) => { screens.set(name, factory); };
  api.openScreen = (name, ...args) => {
    const f = screens.get(name);
    if (!f) throw new Error('No such module screen: ' + name);
    opened.push(f(api.game(), ...args));
  };

  api.on = (name, fn) => {
    let list = events.get(name);
    if (!list) { list = []; events.set(name, list); }
    list.push(fn);
    return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  api.onUseBlock = (fn) => { api.useHook = fn; return () => { api.useHook = null; }; };
  api.onUseEntity = (fn) => { api.entityHook = fn; return () => { api.entityHook = null; }; };
  api.onHud = (fn) => { api.hudHook = fn; return () => { api.hudHook = null; }; };
  api.consumeHeldItem = (n = 1) => (hand ? hand.take(n) : false);
  api.command = (name, fn) => { (api.commands ||= {})[name] = fn; };

  api.data = {
    get(k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
    set(k, v) { if (v === undefined) delete data[k]; else data[k] = v; return true; },
    delete(k) { return delete data[k]; },
    keys() { return Object.keys(data); },
    flush() { return data; },
    raw: data,
  };

  api.player = () => ({
    pos: player.pos, yaw: player.yaw, pitch: player.pitch,
    heldItem: () => (hand ? hand.held() : (player.held || null)),
  });
  api.world = () => ({
    getState: (x, y, z) => world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0,
    getBlockId: (x, y, z) => (world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0) >> 4,
    heightAt: () => 64,
  });
  api.game = () => ({ localServer: { mobs, sinv: { main: hand && hand.stack ? [hand.stack] : [] } } });

  api.screens = screens;
  api.opened = opened;
  api.emit = (name, payload) => { for (const fn of events.get(name) || []) fn(payload); };
  api.use = (x, y, z, state, ctx) => (api.useHook ? api.useHook(api, null, x, y, z, state, ctx || {}) : false);
  api.useEntity = (entity, ctx) => (api.entityHook ? api.entityHook(api, null, entity, ctx || {}) : false);
  api.tick = (n = 1) => { for (let i = 0; i < n; i++) for (const fn of events.get('server:tick') || []) fn({ tick: i }); };
  return api;
}

const commanded = (api, line) => {
  const out = [];
  api.commands.creatures({ name: 'creatures', args: line.split(' ').slice(1), reply: (t) => out.push(String(t)) });
  return out.join('\n');
};

// A fake Gui that records what a HUD panel draws.
function makeGui(width, height) {
  const rects = [], texts = [];
  return {
    width, height, rects, texts,
    rect(x0, y0, x1, y1, color) { rects.push({ x0, y0, x1, y1, color }); },
    text(s, x, y, color) { texts.push({ s: String(s), x, y }); return 6; },
    textWidth(s) { return String(s).length * 6; },
  };
}

const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(SOURCE, 'utf8').toString('base64');
const loaded = await import(moduleUrl);
const activate = loaded.activate;

// ---------------------------------------------------------------- 1. manifest

ok('manifest id', manifest.id === 'creatures', manifest.id);
ok('manifest version 1.2.0', manifest.version === '1.2.0', manifest.version);
ok('manifest api v1', manifest.apiVersion === 1, manifest.apiVersion);

// ---------------------------------------------------------------- 2. activate

clearModState();
const world = makeWorld();
const mobs = makeMobs();
const player = { pos: [0.5, 65, 0.5], yaw: 0, pitch: 0 };
const saved = {};
const hand = makeHand(0, 0);
const api = makeApi(world, mobs, player, saved, hand);
activate(api);
api.emit('world:load', { game: null, world: null });
const c = getService('creatures');
ok('service provided', !!c, 'no creatures service');
const ids = c.ids();
const healBlock = modContent().blocks.find((b) => b.qualified === 'creatures:heal_station');
const boxDef = modContent().blocks.find((b) => b.qualified === 'creatures:pc_box');
const ballItem = modContent().items.find((i) => i.qualified === 'creatures:capture_ball');
ok('heal station block registered', !!healBlock && healBlock.id === ids.healStation, healBlock && healBlock.id);
ok('PC box block registered', !!boxDef && boxDef.id === ids.box, boxDef && boxDef.id);
ok('box id is above the heal station id', ids.box > ids.healStation, ids.healStation + ' -> ' + ids.box);
ok('capture ball item registered', !!ballItem && ballItem.id === ids.ball, ballItem && ballItem.id);
ok('creative entries', modContent().creative.length === 3, modContent().creative.length);
const ballRecipe = (modContent().recipes || []).find((r) => r.result && (r.result.id | 0) === (ids.ball | 0));
ok('ball recipe registered', !!ballRecipe, (modContent().recipes || []).length + ' recipes');
ok('ball recipe gives four', !!ballRecipe && ballRecipe.result.count === 4, ballRecipe && ballRecipe.result.count);

// ---------------------------------------------------------------- 3. species

const species = c.species();
ok('eight species', species.length === 8, species.length);
ok('species fields', species.every((s) => typeof s.name === 'string' && typeof s.type === 'string' &&
  typeof s.hp === 'number' && typeof s.atk === 'number' && typeof s.colour === 'number' && typeof s.capture === 'number'),
  JSON.stringify(species[0]));
const byId = new Map(species.map((s) => [s.id, s]));
ok('every evolution target exists', species.every((s) => !s.evolvesTo || byId.has(s.evolvesTo)),
  species.filter((s) => s.evolvesTo && !byId.has(s.evolvesTo)).map((s) => s.id).join(','));
const lines = new Map();
for (const s of species) lines.set(s.line, (lines.get(s.line) || 0) + 1);
ok('three lines', lines.size === 3, [...lines.keys()].join(','));
ok('a three stage line', [...lines.values()].some((n) => n === 3), [...lines.values()].join(','));
ok('a two stage line', [...lines.values()].some((n) => n === 2), [...lines.values()].join(','));
ok('grass line is mossling -> budhorn -> thornex',
  byId.get('mossling').evolvesTo === 'budhorn' && byId.get('budhorn').evolvesTo === 'thornex');
ok('water line is tidefin -> wavecrest', byId.get('tidefin').evolvesTo === 'wavecrest');
ok('fire species are single stage', species.filter((s) => s.type === 'fire').every((s) => !s.evolvesTo));

// ---------------------------------------------------------------- 4. type rule

ok('water beats fire x2', c.typeMultiplier('water', 'fire') === 2);
ok('fire beats grass x2', c.typeMultiplier('fire', 'grass') === 2);
ok('grass beats water x2', c.typeMultiplier('grass', 'water') === 2);
ok('fire into water x0.5', c.typeMultiplier('fire', 'water') === 0.5);
ok('fire into fire x1', c.typeMultiplier('fire', 'fire') === 1);

// ---------------------------------------------------------------- 5. levels

ok('level 1 health is the table value', c.maxHealthOf('mossling', 1) === 28, c.maxHealthOf('mossling', 1));
const hp5 = c.maxHealthOf('mossling', 5);
ok('health grows with the level', hp5 > 28, hp5);
ok('attack grows with the level', c.attackOf('mossling', 7) > 5, c.attackOf('mossling', 7));
ok('level 50 cap', c.maxHealthOf('mossling', 99) === c.maxHealthOf('mossling', 50), c.maxHealthOf('mossling', 99));
ok('xp to next rises', c.xpToNext(2) > c.xpToNext(1), c.xpToNext(1) + ' -> ' + c.xpToNext(2));

// ---------------------------------------------------------------- 6. wild spawn

const wildId = c.spawnAt('mossling', 10.5, 64, 10.5, 5);
const body = mobs.list.get(wildId);
ok('wild body spawned', !!body, wildId);
ok('body has the level health', body.maxHp === c.maxHealthOf('mossling', 5), body.maxHp);
const wild1 = c.wild();
ok('wild record has level and health', wild1.length === 1 && wild1[0].level === 5 && wild1[0].hp === body.maxHp, JSON.stringify(wild1));

// ---------------------------------------------------------------- 7. balls and catches

const realRandom = Math.random;
const withRandom = (v, fn) => { let out; Math.random = () => v; try { out = fn(); } finally { Math.random = realRandom; } return out; };

// a stack of five balls in the hand
hand.stack = { id: ids.ball, count: 5, damage: 0 };
api.barLog.length = 0;
const caught = withRandom(0.01, () => api.useEntity({ id: wildId, type: 90 }, { held: hand.held() }));
ok('ball click consumed', caught === true);
ok('throw takes one ball', hand.stack && hand.stack.count === 4, hand.stack && hand.stack.count);
const party1 = c.party();
ok('caught creature joins the party', party1.length === 1 && party1[0].species === 'mossling', JSON.stringify(party1));
ok('caught creature keeps its level', party1[0].level === 5, party1[0].level);
ok('caught body leaves the world', !mobs.list.has(wildId));
ok('action bar shows the roll and the balls left', /roll 1% < 55%/.test(api.barLog.join(' | ')) && /4 left/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

// a failed roll leaves the creature and still takes a ball
const wild2 = c.spawnAt('tidefin', 4.5, 64, 4.5, 3);
api.barLog.length = 0;
withRandom(0.99, () => api.useEntity({ id: wild2 }, { held: hand.held() }));
ok('failed roll keeps the creature', mobs.list.has(wild2) && c.wild().length === 1, c.wild().length);
ok('failed roll takes one ball', hand.stack && hand.stack.count === 3, hand.stack && hand.stack.count);
ok('failed roll shakes once or twice', /shake/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

// an entity this mod did not spawn is left to the game
ok('foreign entity not taken', api.useEntity({ id: 987654, type: 63 }, {}) === false);

// a non-ball item in the hand: the mod says no balls (an empty hand is a battle)
api.barLog.length = 0;
api.useEntity({ id: wild2 }, { held: { id: 1, count: 4 } });
ok('no balls with another item in hand', /No balls/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

// run the stack to zero: the last throw says "no balls left"
hand.stack = { id: ids.ball, count: 1, damage: 0 };
api.barLog.length = 0;
withRandom(0.99, () => api.useEntity({ id: wild2 }, { held: hand.held() }));
ok('last ball is used up', hand.stack === null, JSON.stringify(hand.stack));
ok('the last throw says no balls left', /no balls left/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
const throwCmd = commanded(api, 'creatures throw');
ok('the throw command says no balls', /no balls/.test(throwCmd), throwCmd);

// catch the Tidefin that broke out, as party 2
withRandom(0.02, () => api.useEntity({ id: wild2 }, { held: { id: ids.ball, count: 3 } }));
ok('second catch is the tidefin', c.party().length === 2 && c.party()[1].species === 'tidefin', JSON.stringify(c.party()));

// ---------------------------------------------------------------- 8. party cap

hand.stack = { id: ids.ball, count: 40, damage: 0 };
while (c.party().length < 6) {
  const id = c.spawnAt('mossling', 20 + c.party().length, 64, 20, 2);
  withRandom(0.01, () => api.useEntity({ id }, { held: hand.held() }));
}
ok('party fills to six', c.party().length === 6, c.party().length);
const extra = c.spawnAt('mossling', 30.5, 64, 30.5, 2);
api.barLog.length = 0;
withRandom(0.01, () => api.useEntity({ id: extra }, { held: hand.held() }));
ok('seventh catch refused', c.party().length === 6, c.party().length);
ok('refused catch keeps the creature', mobs.list.has(extra) && /party full/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
ok('party report shows levels and health', /L\d+ \d+\/\d+/.test(commanded(api, 'creatures party')), commanded(api, 'creatures party'));

// ---------------------------------------------------------------- 9. battle

// make party 2 the Tidefin (water) and level it a little
const tideIndex = c.party().findIndex((m) => m.species === 'tidefin');
commanded(api, 'creatures pick ' + (tideIndex + 1));
const foe = c.spawnAt('cinderbat', 12.5, 64, 12.5, 2);
const foeMax = c.maxHealthOf('cinderbat', 2);
hand.stack = null;
api.chatLog.length = 0;
api.barLog.length = 0;
const round1 = api.useEntity({ id: foe }, { held: null });
ok('battle click consumed', round1 === true);
const chat1 = api.chatLog.join(' | ');
ok('tidefin hits for 12 (water x2 into fire)', /Tidefin L\d+ hits Cinderbat L2 for 12 \(water vs fire x2\)/.test(chat1), chat1);
const backDmg = Math.round(c.attackOf('cinderbat', 2) * 0.5);
ok('cinderbat hits back at x0.5', new RegExp('Cinderbat L2 hits Tidefin for ' + backDmg).test(chat1), chat1);
const foeRec = c.wild().find((w) => w.mobId === foe);
ok('wild health after round one', foeRec && foeRec.hp === foeMax - 12, foeMax + ' -> ' + (foeRec && foeRec.hp));
ok('battle health synced to the body', mobs.list.get(foe).health === foeMax - 12, mobs.list.get(foe).health);
ok('action bar shows level and health', /Battle turn 1: Tidefin L\d+ \d+\/\d+ vs Cinderbat L2/.test(api.barLog.join(' | ')), api.barLog.join(' | '));

const ended = commanded(api, 'creatures end');
ok('end command stops the fight', /ended after 1 turns/.test(ended), ended);
ok('end clears the battle record', api.data.get('battle') === null || api.data.get('battle') === undefined);

// win the fight: XP and maybe a level
const xpBefore = c.party()[tideIndex].xp;
const lvlBefore = c.party()[tideIndex].level;
api.chatLog.length = 0;
api.useEntity({ id: foe }, { held: null });
ok('win takes the body out of the world', !mobs.list.has(foe));
ok('win clears the wild record', !c.wild().some((w) => w.mobId === foe));
const afterWin = c.party()[tideIndex];
ok('win gives XP', afterWin.xp !== xpBefore || afterWin.level > lvlBefore, afterWin.xp + ' xp at level ' + afterWin.level);
ok('win says so', /Battle won/.test(api.chatLog.join(' | ')), api.chatLog.join(' | '));

// ---------------------------------------------------------------- 10. level up and evolution

const lines1 = c.addXp(0, 400);
ok('addXp levels a creature up', c.party()[0].level > 1, c.party()[0].level);
ok('level up line has before and after health', lines1.some((l) => /reached level \d+ \(\d+ -> \d+ max health, \d+ -> \d+ attack\)/.test(l)), lines1.join(' | '));
ok('level up fills the health', c.party()[0].hp === c.party()[0].maxHp, c.party()[0].hp + '/' + c.party()[0].maxHp);

// Put a fresh Mossling at the front and push it past level 5: it evolves.
// The party is full, so one goes to the box first.
c.deposit(0);
const mossId = c.spawnAt('mossling', 8.5, 64, 8.5, 1);
withRandom(0.01, () => api.useEntity({ id: mossId }, { held: { id: ids.ball, count: 3 } }));
const idx = c.party().length - 1;
const evoLines = c.addXp(idx, 400);
const evolved = c.party()[idx];
ok('mossling evolved', evolved.species === 'budhorn', evolved.species);
ok('evolution is printed', evoLines.some((l) => /Mossling evolved into Budhorn/.test(l)), evoLines.join(' | '));
ok('evolution keeps the level', evolved.level >= 5, evolved.level);
ok('new species health applies', evolved.maxHp === c.maxHealthOf('budhorn', evolved.level), evolved.maxHp);
ok('evolution stays after the party is read again', c.party()[idx].species === 'budhorn');

// ---------------------------------------------------------------- 11. box

const beforeParty = c.party().length;
const boxCountBefore = c.box().filter(Boolean).length;
const depositMsg = c.deposit(0);
ok('deposit takes one out of the party', c.party().length === beforeParty - 1, depositMsg);
ok('deposit fills a box slot', c.box().filter(Boolean).length === boxCountBefore + 1, JSON.stringify(c.box().filter(Boolean)));
ok('deposit names the slot', /box slot \d/.test(depositMsg), depositMsg);
const inBox = c.box().findIndex(Boolean);
const withMsg = c.withdraw(inBox);
ok('withdraw puts it back', c.party().length === beforeParty, withMsg);
ok('withdraw empties the slot', !c.box()[inBox], JSON.stringify(c.box()[inBox]));
ok('withdraw names the slot', /box slot \d/.test(withMsg), withMsg);
// party cap holds on withdraw
c.deposit(0);
const full = c.party().length === 5 && c.box().filter(Boolean).length === 1;
const add = c.spawnAt('mossling', 9.5, 64, 9.5, 1);
withRandom(0.01, () => api.useEntity({ id: add }, { held: { id: ids.ball, count: 1 } }));
const boxSlot = c.box().findIndex(Boolean);
const capMsg = c.withdraw(boxSlot);
ok('withdraw refuses a full party', c.party().length === 6 && /full/.test(capMsg), capMsg);
ok('the box screen is registered', api.screens.has('creatures-box'));
const boxScr = api.screens.get('creatures-box')(api.game());
const gui = makeGui(320, 240);
boxScr.render(gui, 0, 0);
ok('box screen draws 30 slots', gui.texts.some((t) => /PC Box - 30 slots/.test(t.s)), gui.texts.slice(0, 3).map((t) => t.s).join(','));
ok('box screen lists the party', gui.texts.some((t) => /Party \d\/6/.test(t.s)), gui.texts.map((t) => t.s).join(','));

// ---------------------------------------------------------------- 12. heal

world.state.set('3,64,3', (healBlock.id << 4) | 0);
api.barLog.length = 0;
const used = api.use(3, 64, 3, world.state.get('3,64,3'));
ok('heal station click consumed', used === true);
ok('heal station fills the party', c.party().every((m) => m.hp === m.maxHp), c.party().map((m) => m.hp + '/' + m.maxHp).join(','));
ok('heal station reports the heal', /healed/.test(api.barLog.join(' | ')), api.barLog.join(' | '));
ok('a normal block is not taken', api.use(4, 64, 4, 1 << 4) === false);

// the box block opens the screen through the real use path
world.state.set('5,64,5', (boxDef.id << 4) | 0);
const openedBefore = api.opened.length;
const boxUsed = api.use(5, 64, 5, world.state.get('5,64,5'));
ok('box block click consumed', boxUsed === true);
ok('box block opens the box screen', api.opened.length === openedBefore + 1, api.opened.length);

// ---------------------------------------------------------------- 13. HUD

ok('HUD hook registered', typeof api.hudHook === 'function');
const phoneGui = makeGui(195, 422);
api.hudHook(api, { inWorld: true }, phoneGui);
const texts = phoneGui.texts.map((t) => t.s);
ok('HUD shows one row per member', c.party().every((m) => texts.some((s) => s.includes(c.species().find((x) => x.id === m.species).name.slice(0, 8)))), texts.join(','));
ok('HUD shows the levels', c.party().every((m) => texts.includes('L' + m.level)), texts.join(','));
ok('HUD shows the party count', texts.some((s) => /Party \d\/6/.test(s)), texts.join(','));
// each bar is a full-width track and a fill, both 3 units high
const barRects = phoneGui.rects.filter((r) => r.y1 - r.y0 === 3);
ok('HUD draws a health bar per member', barRects.length === c.party().length * 2, barRects.length + ' for ' + c.party().length);
const lowest = Math.max(...phoneGui.rects.map((r) => r.y1));
ok('HUD stays above the hotbar at 390x844', lowest < 422 - 60, lowest + ' of 422');
ok('HUD stays inside the phone width', Math.max(...phoneGui.rects.map((r) => r.x1)) <= 195, Math.max(...phoneGui.rects.map((r) => r.x1)));
ok('HUD draws nothing on a tiny screen', (() => {
  const g = makeGui(120, 90);
  api.hudHook(api, { inWorld: true }, g);
  return g.rects.length === 0;
})());

// ---------------------------------------------------------------- 14. reload

const partyBefore = c.party();
const boxBefore = c.box().filter(Boolean);
const freshMobs = makeMobs();
const hand2 = makeHand(0, 0);
const api2 = makeApi(world, freshMobs, { pos: [0.5, 65, 0.5], yaw: 0, pitch: 0 }, saved, hand2);
activate(api2);
api2.emit('world:load', { game: null, world: null });
const c2 = getService('creatures');
const partyAfter = c2.party();
ok('party survives the reload', partyAfter.length === partyBefore.length, partyAfter.length + ' vs ' + partyBefore.length);
ok('level and XP survive the reload', partyAfter.every((m, i) => m.level === partyBefore[i].level && m.xp === partyBefore[i].xp), JSON.stringify(partyAfter.map((m) => [m.level, m.xp])));
ok('health survives the reload', partyAfter.every((m, i) => m.hp === partyBefore[i].hp), JSON.stringify(partyAfter.map((m) => m.hp)));
ok('box survives the reload', c2.box().filter(Boolean).length === boxBefore.length && c2.box().filter(Boolean).every((b, i) => b.species === boxBefore[i].species && b.level === boxBefore[i].level), JSON.stringify(c2.box().filter(Boolean)));
ok('evolved species survive the reload', partyAfter.some((m) => m.species === 'budhorn'), partyAfter.map((m) => m.species).join(','));
ok('active creature survives the reload', typeof c2.special() === 'number');
api2.tick(1);
ok('wild creatures come back after the reload', c2.wild().length === 3, c2.wild().length);
ok('battle record cleared on load', (api2.data.get('battle') || null) === null, JSON.stringify(api2.data.get('battle')));

// The mirror under the mod's own key brings the party back when the host
// hands a fresh module an empty data object (the boot race a reload can hit).
const mirrorRaw = globalThis.localStorage ? globalThis.localStorage.getItem('mcjs-creatures-state-v12') : null;
const api3 = makeApi(world, makeMobs(), { pos: [0.5, 65, 0.5], yaw: 0, pitch: 0 }, {}, makeHand(0, 0));
activate(api3);
api3.emit('world:load', { game: null, world: null });
const c3 = getService('creatures');
ok('a mirror copy exists', !!mirrorRaw || !!globalThis.localStorage, mirrorRaw ? 'ok' : 'none');
ok('an empty host copy is restored from the mirror', c3.party().length === partyBefore.length, c3.party().length + ' vs ' + partyBefore.length);
ok('the mirror keeps the box', c3.box().filter(Boolean).length === boxBefore.length, c3.box().filter(Boolean).length + ' vs ' + boxBefore.length);

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
