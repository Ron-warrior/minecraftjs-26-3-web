// The world sign board: a 26.3 pack has no textures/entity/sign.png, so the
// renderer builds the 1.8 ModelSign sheet itself. These checks pin the sheet's
// size and the two box regions the model samples (board 0,0..24,12 and stick
// 0,14..2,28) so a placed sign never draws text with no board again.
import { signTexture } from '../app/js/render/gen-textures.js';

let checks = 0, fails = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const px = (t, x, y) => {
  const i = (y * t.width + x) * 4;
  return [t.data[i], t.data[i + 1], t.data[i + 2], t.data[i + 3]];
};

const t = signTexture();
ok('the sign sheet is the 1.8 64x32 size', t.width === 64 && t.height === 32);
ok('the sheet holds width*height RGBA bytes', t.data.length === 64 * 32 * 4);
ok('the board area is opaque', px(t, 12, 6)[3] === 255);
ok('the board is wood coloured, not black', px(t, 12, 6)[0] > 60 && px(t, 12, 6)[0] > px(t, 12, 6)[2]);
ok('the stick area is opaque', px(t, 1, 20)[3] === 255);
ok('the stick is darker than the board', px(t, 1, 20)[0] < px(t, 12, 5)[0]);
ok('the unused part of the sheet stays clear', px(t, 40, 20)[3] === 0);
ok('the board edge is drawn dark', px(t, 0, 5)[0] < px(t, 12, 5)[0]);
const again = signTexture();
ok('the same sheet comes back every time', Buffer.from(t.data).equals(Buffer.from(again.data)));

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
