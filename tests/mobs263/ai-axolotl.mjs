// axolotl (123): swim -> play dead (hurt) -> regen/idle; bucket inert; hunt; land flop.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-passive263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const { ok, done } = makeChecker('axolotl');
const st = mobStats(123);
ok('stats name', st && st.name === 'axolotl');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) ok('stat ' + k, st && typeof st[k] === 'number' && st[k] >= 0);
ok('stat xpDrop', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[123];
ok('handler exists', !!h && h.name === 'axolotl');
ok('goals priority', h.goals.includes('play_dead') && h.goals.includes('swim') && h.goals.includes('bucket_inert'));
const sim = makeMockSim({ water: true });
const m = sim.addMob(sim.makeMob(123, 4, 65, 0));
h.defaults(m, sim);
tickAI({ MOB_AI263 }, sim, m);
ok('water state swim', m.aiState === 'swim', m.aiState);
ok('swim buoyancy', m.vy > 0, String(m.vy));
// hunt a small fish
const fish = sim.addMob(sim.makeMob(105, 4.5, 65, 0));
fish.type = 105;
tickAI({ MOB_AI263 }, sim, m);
ok('hunts aquatic mob', m.aiState === 'hunt' && sim.events.damage.some((d) => d.mobId === fish.id), m.aiState);
// badly hurt -> play dead
m.health = 4; m.aiCd = 0;
h.onHurt(sim, m, 5, 0);
ok('play dead on low health', m.aiState === 'play_dead' && m.playDeadT === 100);
tickAI({ MOB_AI263 }, sim, m);
ok('play dead stays still', m.vx === 0 && m.vz === 0 && m.aiState === 'play_dead');
for (let i = 0; i < 99; i++) tickAI({ MOB_AI263 }, sim, m);
ok('recovers to idle', m.aiState === 'idle' && m.health > 4, JSON.stringify([m.aiState, m.health]));
// bucket behaviour
m.bucketed = true;
const handled = tickAI({ MOB_AI263 }, sim, m);
ok('bucket inert', handled === true && m.aiState === 'bucket' && m.vx === 0 && m.vz === 0);
m.bucketed = false; m.aiState = 'idle';
// land flop
const dry = makeMockSim({ water: false });
const m2 = dry.addMob(dry.makeMob(123, 4, 65, 0));
h.defaults(m2, dry);
tickAI({ MOB_AI263 }, dry, m2);
ok('land flop', m2.aiState === 'flop' && m2.vy === 0.14, JSON.stringify([m2.aiState, m2.vy]));
done();
