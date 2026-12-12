import { SectionCuller, sectionKey } from '../app/js/render/culling.js';
import { MIN_Y, SECTION_COUNT } from '../app/js/world/chunk.js';

const cam = [43.5, 91.62, -102.5];
const rd = 32;
const culler = new SectionCuller();
const sections = new Map();
// Build sections for a 5x5 chunk area, all Y 0..23, each with solid+vis all 63
const allVis = new Uint8Array([63,63,63,63,63,63]);
for (let cx = -2; cx <= 2; cx++) for (let cz = -2; cz <= 2; cz++) for (let sy = 0; sy < SECTION_COUNT; sy++) {
  sections.set(sectionKey(cx, sy, cz), { cx, sy, cz, solid: true, vis: allVis.slice() });
}
const frustum = [[1,0,0,1000],[ -1,0,0,1000],[0,1,0,1000],[0,-1,0,1000],[0,0,1,1000],[0,0,-1,1000]]; // permissive
const columnLoaded = () => true;
const list = culler.update(sections, frustum, cam, rd, columnLoaded, false, Infinity, {}, 1);
console.log('reachedCount', culler.reachedCount);
console.log('returned sections', list.length);
console.log('ccy', culler.ccy, 'ccx', culler.ccx, 'ccz', culler.ccz);
console.log('camera section in list?', list.some(s=>s.cx===Math.floor(cam[0]/16)&&s.sy===Math.floor((cam[1]-MIN_Y)/16)&&s.cz===Math.floor(cam[2]/16)));
// Print Y range walked
const ys = [...new Set(list.map(s=>s.sy))];
console.log('Y sections present', ys.length, 'min', Math.min(...ys), 'max', Math.max(...ys));
