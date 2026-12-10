const g = window.game;
const { platform } = await import('/js/platform/platform.js');
platform().vsync = false;
let frames = 0;
const orig = g.frame;
g.frame = function (t) { frames++; return orig.call(this, t); };
await new Promise((r) => setTimeout(r, 8000));
g.frame = orig;
platform().vsync = true;
return {
  api: g.device.name, frames, fps: +(frames / 8).toFixed(1),
  sections: g.renderer.sections.size, visibleSections: g.renderer.visibleSections,
};
