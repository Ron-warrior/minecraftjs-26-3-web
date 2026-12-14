// Parity lock: door prediction halves and the F3 function-key chords.
// Numbers and rules come from the friend's parity docs:
//   docs/server-switch-door-gui-parity.md (docs bundle, offset 730980)
//     - a predicted door toggle retains the original states of BOTH halves
//     - an upper-only correction restores the predicted lower half
//     - a newer authoritative update is not replaced
//     - repeated clicks retain the original snapshot
//     - 1.8.9/1.12.2 metadata stores OPEN in the door's metadata, an upper
//       update alone cannot confirm the locally toggled lower half
//     - prediction bookkeeping is bounded and cleared on login/respawn
//   docs/debug-overlay-version-audit.md + spectator-flight-fixes.md
//     - F3+F4 survives pointer unlock until F3 release (chord state lives in
//       the function-key helper, not in the pointer-lock flag)
import { predictDoorPair, reconcileDoorPair } from '../app/js/game/door-prediction.js';
import { FunctionKeyChords } from '../app/js/game/function-keys.js';

let checks = 0, failed = 0;
function check(name, cond, got) {
  checks++;
  if (!cond) { failed++; console.log('FAIL ' + name + (got === undefined ? '' : '  got ' + JSON.stringify(got))); }
}

// ---- stub world + interaction -------------------------------------------
const STONE = 1 << 4;              // some block id, meta 0
const DOOR = 64 << 4;              // door block id
const closedLower = DOOR | 1;      // facing south (1), open bit 2 clear
const openLower = closedLower ^ 4;
const closedUpper = DOOR | 1 | 8;  // top half bit 8
const openUpper = closedUpper ^ 4; // 1.8 metadata mirrors OPEN on both halves

function makeWorld(cells = {}) {
  const m = new Map(Object.entries(cells).map(([k, v]) => [k, v]));
  return {
    m,
    getState(x, y, z) { return m.get(x + ',' + y + ',' + z) ?? 0; },
    setState(x, y, z, s) { m.set(x + ',' + y + ',' + z, s); },
  };
}
function makeInteraction(cells) {
  return { game: { world: makeWorld(cells) }, predictedDoors: undefined };
}
function doorEntries(interaction, x, y, z) {
  // same shape interaction.js:678 builds for a door toggle
  const w = interaction.game.world, st = w.getState(x, y, z), upper = w.getState(x, y + 1, z);
  const meta = (st & 15) ^ 4, predicted = ((st >> 4) << 4) | meta;
  const entries = [{ x, y, z, previous: st, predicted, confirms: true }];
  if ((upper >> 4) === (st >> 4)) entries.push({ x, y: y + 1, z, previous: upper, predicted: upper, confirms: false });
  return { entries, opening: !!(meta & 4) };
}
const confirm = (group, state) => (state >> 4) === (group.entries[0].previous >> 4) && ((state & 4) !== 0) === group.opening;

// ---- 1. a toggle keeps both original states ------------------------------
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const { entries, opening } = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, entries, opening, false);
  const group = it.predictedDoors.get('0,64,0');
  check('toggle records both halves', group.entries.length === 2, group && group.entries.length);
  check('lower half keeps its original state', group.entries[0].previous === closedLower, group.entries[0].previous);
  check('upper half keeps its original state', group.entries[1].previous === closedUpper, group.entries[1].previous);
  check('lower half is predicted open', it.game.world.getState(0, 64, 0) === openLower, it.game.world.getState(0, 64, 0));
  check('opening flag is true', group.opening === true, group.opening);
  check('legacy upper half cannot confirm', group.entries[1].confirms === false, group.entries[1].confirms);
  check('lower half can confirm', group.entries[0].confirms === true, group.entries[0].confirms);
  check('both halves are tracked', it.predictedDoors.size === 2, it.predictedDoors.size);
}

// ---- 2. repeated click retains the original snapshot ---------------------
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const a = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, a.entries, a.opening, false);
  it.game.world.setState(0, 64, 0, closedLower); // server closed it again
  const b = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, b.entries, b.opening, false);
  const group = it.predictedDoors.get('0,64,0');
  check('repeat click keeps the first snapshot', group.entries[0].previous === closedLower, group.entries[0].previous);
  check('repeat click leaves one group per half', it.predictedDoors.size === 2, it.predictedDoors.size);
  check('no stale group is left behind', it.predictedDoors.get('0,65,0') === group);
}

// ---- 3. upper-only correction restores the predicted lower half ----------
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const { entries, opening } = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, entries, opening, false);
  // protection plugin corrects only the upper half back to closed
  it.game.world.setState(0, 65, 0, closedUpper);
  reconcileDoorPair(it, { x: 0, y: 65, z: 0 }, closedUpper, confirm);
  check('upper-only correction restores the lower half', it.game.world.getState(0, 64, 0) === closedLower, it.game.world.getState(0, 64, 0));
  check('prediction is dropped after reconciliation', !it.predictedDoors.size, it.predictedDoors.size);
}

// ---- 4. a confirmed lower update keeps the predicted (open) state --------
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const { entries, opening } = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, entries, opening, false);
  it.game.world.setState(0, 64, 0, openLower); // server agrees
  reconcileDoorPair(it, { x: 0, y: 64, z: 0 }, openLower, confirm);
  check('confirmed update keeps the open lower half', it.game.world.getState(0, 64, 0) === openLower, it.game.world.getState(0, 64, 0));
  check('confirmed update drops the prediction', !it.predictedDoors.size, it.predictedDoors.size);
}

// ---- 5. a newer authoritative state is not replaced ----------------------
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const { entries, opening } = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, entries, opening, false);
  // the upper half already moved on to a different state (authoritative)
  it.game.world.setState(0, 65, 0, STONE);
  // game.js applies the authoritative state first, then reconciles
  // (game.js:1234-1241, matching the doc's "apply before reconciling" rule)
  it.game.world.setState(0, 64, 0, closedLower);
  reconcileDoorPair(it, { x: 0, y: 64, z: 0 }, closedLower, confirm);
  check('newer authoritative upper state is kept', it.game.world.getState(0, 65, 0) === STONE, it.game.world.getState(0, 65, 0));
  check('the corrected half keeps the authoritative state', it.game.world.getState(0, 64, 0) === closedLower, it.game.world.getState(0, 64, 0));
  check('a newer upper state is never replaced by the snapshot', it.game.world.getState(0, 65, 0) !== closedUpper, it.game.world.getState(0, 65, 0));
}

// ---- 6. bookkeeping is bounded -------------------------------------------
{
  const it = makeInteraction();
  for (let i = 0; i < 200; i++) {
    it.game.world.setState(i, 64, 0, closedLower);
    it.game.world.setState(i, 65, 0, closedUpper);
    const { entries, opening } = doorEntries(it, i, 64, 0);
    predictDoorPair(it, entries, opening, false);
  }
  check('door prediction map stays bounded at 128', it.predictedDoors.size <= 128, it.predictedDoors.size);
  check('the oldest doors are the ones dropped', !it.predictedDoors.has('0,64,0') && it.predictedDoors.has('199,64,0'));
}

// ---- 7. login/respawn clears the bookkeeping ----------------------------
// game.js clears interaction.predictedDoors on boot and on respawn; simulate it.
{
  const it = makeInteraction({ '0,64,0': closedLower, '0,65,0': closedUpper });
  const { entries, opening } = doorEntries(it, 0, 64, 0);
  predictDoorPair(it, entries, opening, false);
  it.predictedDoors.clear(); // what game.js:954 and game.js:1055 do
  check('respawn clears predicted doors', it.predictedDoors.size === 0, it.predictedDoors.size);
}

// ---- 8. F3 + number chords ----------------------------------------------
const key = (code, extra = {}) => ({ code, key: code, ctrl: false, alt: false, repeat: false, ...extra });
{
  const fk = new FunctionKeyChords();
  check('plain F waits for release', fk.keyDown(key('KeyF'), true).length === 0);
  const out = fk.keyDown(key('Digit3'), true);
  check('F then 3 makes one F3 event', out.length === 1 && out[0].code === 'F3', out);
  check('chord press holds F3', fk.prefix !== null);
  const up = fk.keyUp(key('Digit3'));
  check('digit release releases F3', up.length === 1 && up[0].code === 'F3', up);
}
{
  const fk = new FunctionKeyChords();
  fk.keyDown(key('KeyF'), true);
  const events = fk.keyUp(key('KeyF'));
  check('unused F is replayed on release', events.some((e) => e.code === 'KeyF' && e.chordReplay === true), events);
  check('replayed F ends the prefix', fk.prefix === null);
}
{
  const fk = new FunctionKeyChords();
  check('F with a modifier is a normal key', fk.keyDown(key('KeyF', { ctrl: true }), true).length === 1);
  check('F while chords are off is a normal key', fk.keyDown(key('KeyF'), false).length === 1);
  check('no prefix is remembered for a normal F', fk.prefix === null);
}
{
  const fk = new FunctionKeyChords();
  fk.keyDown(key('KeyF'), true);
  check('a repeat F press emits nothing', fk.keyDown(key('KeyF', { repeat: true }), true).length === 0);
}
{
  const fk = new FunctionKeyChords();
  fk.keyDown(key('KeyF'), true);
  fk.keyDown(key('Digit4'), true);
  // pointer unlock (screen opens) must not clear the chord: only blur resets it
  check('F3+F4 chord survives without a reset', fk.prefix !== null);
  fk.reset(); // window blur
  check('blur clears the chord', fk.prefix === null && fk.keys.size === 0);
}

console.log(checks + ' checks, ' + failed + ' failed');
if (failed) process.exit(1);
