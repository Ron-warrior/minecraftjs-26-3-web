// Gap features group 1 (JS fallback path): bamboo, block piles, blue ice,
// iceberg, forest rock, netherrack replace blobs, freeze top layer, ice spike.
// Mirrors the vanilla Java classes call-for-call (RNG order and float math).

const f = Math.fround;
const stripMc = (s) => String(s).replace(/^minecraft:/, '');

const SUPPORTS_BAMBOO = new Set([
  'bamboo', 'bamboo_sapling', 'coarse_dirt', 'dirt', 'grass_block', 'gravel',
  'moss_block', 'mud', 'muddy_mangrove_roots', 'mycelium', 'pale_moss_block',
  'podzol', 'red_sand', 'rooted_dirt', 'sand', 'suspicious_gravel', 'suspicious_sand',
]);
const BENEATH_BAMBOO_PODZOL = new Set([
  'coarse_dirt', 'dirt', 'grass_block', 'moss_block', 'mud',
  'muddy_mangrove_roots', 'mycelium', 'pale_moss_block', 'podzol', 'rooted_dirt',
]);
const CANNOT_SUPPORT_SNOW = new Set(['barrier', 'ice', 'packed_ice']);
const SUPPORT_OVERRIDE_SNOW = new Set(['honey_block', 'mud', 'soul_sand']);
const SNOWY_BLOCKS = new Set(['grass_block', 'podzol', 'mycelium']);

function stateName(api, state) {
  const b = api.blockForState(state);
  return b ? b.name : '';
}

function put(ctx, x, y, z, state) {
  if (state == null) return;
  ctx.world.setState(x, y, z, state);
}

// ---------------------------------------------------------------------------
// BambooFeature
// ---------------------------------------------------------------------------
function makeBamboo(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const ox = origin.x, oy = origin.y, oz = origin.z;
      if (!api.isAir(world.stateAt(ox, oy, oz))) return false;
      if (SUPPORTS_BAMBOO.has(stateName(api, world.stateAt(ox, oy - 1, oz)))) {
        const height = rng.nextInt(12) + 5;
        const prob = f(config.probability || 0);
        if (f(rng.nextFloat()) < prob) {
          const r = rng.nextInt(4) + 1;
          for (let xx = ox - r; xx <= ox + r; xx++) {
            for (let zz = oz - r; zz <= oz + r; zz++) {
              const xd = xx - ox, zd = zz - oz;
              if (xd * xd + zd * zd <= r * r) {
                const py = world.heightAt(xx, zz, 'WORLD_SURFACE') - 1;
                if (world.inWorld(xx, zz)) {
                  const st = world.stateAt(xx, py, zz);
                  if (BENEATH_BAMBOO_PODZOL.has(stateName(api, st))) {
                    put(ctx, xx, py, zz, api.stateFor('podzol'));
                  }
                }
              }
            }
          }
        }
        const trunk = api.withProperty(api.withProperty(api.withProperty(api.stateFor('bamboo'), 'age', '1'), 'leaves', 'none'), 'stage', '0');
        const finalLarge = api.withProperty(api.withProperty(trunk, 'leaves', 'large'), 'stage', '1');
        const topLarge = api.withProperty(trunk, 'leaves', 'large');
        const topSmall = api.withProperty(trunk, 'leaves', 'small');
        let y = oy;
        for (let i = 0; i < height && api.isAir(world.stateAt(ox, y, oz)); i++) {
          put(ctx, ox, y, oz, trunk);
          y++;
        }
        if (y - oy >= 3) {
          put(ctx, ox, y, oz, finalLarge);
          put(ctx, ox, y - 1, oz, topLarge);
          put(ctx, ox, y - 2, oz, topSmall);
        }
      }
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// BlockPileFeature
// ---------------------------------------------------------------------------
function makeBlockPile(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const ox = origin.x, oy = origin.y, oz = origin.z;
      if (oy < world.minY + 5) return false;
      const xr = 2 + rng.nextInt(2);
      const zr = 2 + rng.nextInt(2);
      for (let z = oz - zr; z <= oz + zr; z++) {
        for (let y = oy; y <= oy + 1; y++) {
          for (let x = ox - xr; x <= ox + xr; x++) {
            const xd = ox - x, zd = oz - z;
            const diag = f((xd * xd + zd * zd) | 0);
            const rhs = f(f(f(rng.nextFloat()) * 10) - f(f(rng.nextFloat()) * 6));
            let tryPlace = diag <= rhs;
            if (!tryPlace) {
              if (rng.nextFloat() < 0.031) tryPlace = true;
            }
            if (tryPlace && api.isAir(world.stateAt(x, y, z))) {
              const below = world.stateAt(x, y - 1, z);
              const may = stateName(api, below) === 'dirt_path'
                ? rng.nextBoolean()
                : api.isSolidBlock(below);
              if (may) {
                const st = api.stateFromProvider(config.state_provider, world, rng, { x, y, z });
                put(ctx, x, y, z, st);
              }
            }
          }
        }
      }
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// BlueIceFeature
// ---------------------------------------------------------------------------
const DIRS = [
  [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
];

function makeBlueIce(_config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const ox = origin.x, oy = origin.y, oz = origin.z;
      if (oy > ctx.seaLevel - 1) return false;
      const here = world.stateAt(ox, oy, oz);
      const below = world.stateAt(ox, oy - 1, oz);
      if (stateName(api, here) !== 'water' && stateName(api, below) !== 'water') return false;
      let foundPacked = false;
      for (let i = 1; i < 6; i++) {
        const d = DIRS[i];
        if (stateName(api, world.stateAt(ox + d[0], oy + d[1], oz + d[2])) === 'packed_ice') {
          foundPacked = true;
          break;
        }
      }
      if (!foundPacked) return false;
      const blue = api.stateFor('blue_ice');
      put(ctx, ox, oy, oz, blue);
      for (let i = 0; i < 200; i++) {
        const yOff = rng.nextInt(5) - rng.nextInt(6);
        let xzDiff = 3;
        if (yOff < 2) xzDiff += Math.trunc(yOff / 2);
        if (xzDiff >= 1) {
          const dx = rng.nextInt(xzDiff) - rng.nextInt(xzDiff);
          const dz = rng.nextInt(xzDiff) - rng.nextInt(xzDiff);
          const px = ox + dx, py = oy + yOff, pz = oz + dz;
          const st = world.stateAt(px, py, pz);
          const nm = stateName(api, st);
          if (api.isAir(st) || nm === 'water' || nm === 'packed_ice' || nm === 'ice') {
            for (let di = 0; di < 6; di++) {
              const d = DIRS[di];
              if (stateName(api, world.stateAt(px + d[0], py + d[1], pz + d[2])) === 'blue_ice') {
                put(ctx, px, py, pz, blue);
                break;
              }
            }
          }
        }
      }
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// IcebergFeature
// ---------------------------------------------------------------------------
function icebergName(api, st) {
  const n = stateName(api, st);
  return n === 'packed_ice' || n === 'snow_block' || n === 'blue_ice';
}

function ceilF32(v) { return Math.ceil(v); }

function signedEllipse(xo, zo, lx, lz, a, c, angle) {
  const dx = xo - lx, dz = zo - lz;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const t1 = (dx * ca - dz * sa) / a;
  const t2 = (dx * sa + dz * ca) / c;
  return t1 * t1 + t2 * t2 - 1.0;
}

function signedCircle(rng, xo, zo, radius) {
  const raw = f(rng.nextFloat());
  let clamped = raw;
  if (clamped < f(0.2)) clamped = f(0.2);
  if (clamped > f(0.8)) clamped = f(0.8);
  const off = f(f(f(10) * clamped) / f(radius));
  return off + xo * xo + zo * zo - radius * radius;
}

function radiusRound(rng, yOff, height, width) {
  const k = f(3.5 - f(rng.nextFloat()));
  const yf = f(yOff), hf = f(height), wf = f(width);
  let scale = f(f(1 - f(f(yf * yf) / f(hf * k))) * wf);
  const r5 = rng.nextInt(5);
  if (height > 15 + r5) {
    const r6 = rng.nextInt(6);
    const tempY = yOff < 3 + r6 ? Math.trunc(yOff / 2) : yOff;
    scale = f(f(1 - f(f(tempY) / f(f(hf * k) * f(0.4)))) * wf);
  }
  return ceilF32(f(scale / 2));
}

function radiusEllipse(yOff, height, width) {
  const yf = f(yOff), hf = f(height), wf = f(width);
  const scale = f(f(1 - f(f(yf * yf) / f(hf * 1.0))) * wf);
  return ceilF32(f(scale / 2));
}

function radiusSteep(rng, yOff, height, width) {
  const k = f(1 + f(f(rng.nextFloat()) / 2));
  const scale = f(f(1 - f(f(yOff) / f(f(height) * k))) * f(width));
  return ceilF32(f(scale / 2));
}

function ellipseC(yOff, height, shapeC) {
  if (yOff > 0 && height - yOff <= 3) return shapeC - (4 - (height - yOff));
  return shapeC;
}

function setIcebergBlock(ctx, api, rng, x, y, z, mainState, snowOnTop, hDiff, height, isEllipse) {
  const world = ctx.world;
  const cur = world.stateAt(x, y, z);
  const nm = stateName(api, cur);
  if (!(api.isAir(cur) || nm === 'snow_block' || nm === 'ice' || nm === 'water')) return;
  const randomness = !isEllipse || rng.nextDouble() > 0.05;
  const divisor = isEllipse ? 3 : 2;
  let snow = false;
  if (snowOnTop && nm !== 'water') {
    const lim = Math.max(1, Math.trunc(height / divisor));
    const r = rng.nextInt(lim);
    if (hDiff <= r + height * 0.6 && randomness) snow = true;
  }
  put(ctx, x, y, z, snow ? api.stateFor('snow_block') : mainState);
}

function genIcebergBlock(ctx, api, rng, origin, height, xo, yOff, zo, radius, a, isEllipse, shapeC, angle, snowOnTop, mainState) {
  const signed = isEllipse
    ? signedEllipse(xo, zo, 0, 0, a, ellipseC(yOff, height, shapeC), angle)
    : signedCircle(rng, xo, zo, radius);
  if (signed < 0) {
    const px = origin.x + xo, py = origin.y + yOff, pz = origin.z + zo;
    const compare = isEllipse ? -0.5 : (-6 - rng.nextInt(3));
    if (signed > compare && rng.nextDouble() > 0.9) return;
    setIcebergBlock(ctx, api, rng, px, py, pz, mainState, snowOnTop, height - yOff, height, isEllipse);
  }
}

function carveIceberg(ctx, api, origin, radius, yOff, underWater, angle, lx, lz, shapeA, shapeC) {
  const world = ctx.world;
  const a = radius + 1 + Math.trunc(shapeA / 3);
  const c = Math.min(radius - 3, 3) + Math.trunc(shapeC / 2) - 1;
  for (let xo = -a; xo < a; xo++) {
    for (let zo = -a; zo < a; zo++) {
      if (signedEllipse(xo, zo, lx, lz, a, c, angle) < 0) {
        const px = origin.x + xo, py = origin.y + yOff, pz = origin.z + zo;
        const st = world.stateAt(px, py, pz);
        if (icebergName(api, st) || stateName(api, st) === 'snow_block') {
          if (underWater) {
            put(ctx, px, py, pz, api.stateFor('water'));
          } else {
            put(ctx, px, py, pz, api.stateFor('air'));
            if (stateName(api, world.stateAt(px, py + 1, pz)) === 'snow') {
              put(ctx, px, py + 1, pz, api.stateFor('air'));
            }
          }
        }
      }
    }
  }
}

function cutOutIceberg(ctx, api, rng, origin, width, height, isEllipse, shapeA, angle0, shapeC) {
  const signX = rng.nextBoolean() ? -1 : 1;
  const signZ = rng.nextBoolean() ? -1 : 1;
  const lim = Math.max(1, Math.trunc(width / 2 - 2));
  let xOff = rng.nextInt(lim);
  if (rng.nextBoolean()) xOff = Math.trunc(width / 2) + 1 - rng.nextInt(Math.max(1, width - Math.trunc(width / 2) - 1));
  let zOff = rng.nextInt(lim);
  if (rng.nextBoolean()) zOff = Math.trunc(width / 2) + 1 - rng.nextInt(Math.max(1, width - Math.trunc(width / 2) - 1));
  if (isEllipse) {
    const v = rng.nextInt(Math.max(1, shapeA - 5));
    xOff = v;
    zOff = v;
  }
  const lx = signX * xOff, lz = signZ * zOff;
  const angle = isEllipse ? angle0 + Math.PI / 2 : rng.nextDouble() * 2.0 * Math.PI;
  for (let yOff = 0; yOff < height - 3; yOff++) {
    const radius = radiusRound(rng, yOff, height, width);
    carveIceberg(ctx, api, origin, radius, yOff, false, angle, lx, lz, shapeA, shapeC);
  }
  let yOff = -1;
  for (;;) {
    const limit = -height + rng.nextInt(5);
    if (!(yOff > limit)) break;
    const radius = radiusSteep(rng, -yOff, height, width);
    carveIceberg(ctx, api, origin, radius, yOff, true, angle, lx, lz, shapeA, shapeC);
    yOff--;
  }
}

function smoothIceberg(ctx, api, origin, width, height, isEllipse, shapeA) {
  const world = ctx.world;
  const a = isEllipse ? shapeA : Math.trunc(width / 2);
  for (let x = -a; x <= a; x++) {
    for (let z = -a; z <= a; z++) {
      for (let yOff = 0; yOff <= height; yOff++) {
        const px = origin.x + x, py = origin.y + yOff, pz = origin.z + z;
        const st = world.stateAt(px, py, pz);
        if (icebergName(api, st) || stateName(api, st) === 'snow') {
          if (api.isAir(world.stateAt(px, py - 1, pz))) {
            put(ctx, px, py, pz, api.stateFor('air'));
            put(ctx, px, py + 1, pz, api.stateFor('air'));
          } else if (icebergName(api, st)) {
            const sides = [
              world.stateAt(px - 1, py, pz), world.stateAt(px + 1, py, pz),
              world.stateAt(px, py, pz - 1), world.stateAt(px, py, pz + 1),
            ];
            let counter = 0;
            for (const s of sides) if (!icebergName(api, s)) counter++;
            if (counter >= 3) put(ctx, px, py, pz, api.stateFor('air'));
          }
        }
      }
    }
  }
}

function makeIceberg(config, api) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const sea = ctx.seaLevel;
      const snowOnTop = rng.nextDouble() > 0.7;
      const mainState = api.stateFor(stripMc(config.state));
      const shapeAngle = rng.nextDouble() * 2.0 * Math.PI;
      const shapeA = 11 - rng.nextInt(5);
      const shapeC = 3 + rng.nextInt(3);
      const isEllipse = rng.nextDouble() > 0.7;
      let overHeight = isEllipse ? rng.nextInt(6) + 6 : rng.nextInt(15) + 3;
      if (!isEllipse && rng.nextDouble() > 0.9) overHeight += rng.nextInt(19) + 7;
      const underHeight = Math.min(overHeight + rng.nextInt(11), 18);
      const width = Math.min(overHeight + rng.nextInt(7) - rng.nextInt(5), 11);
      const a = isEllipse ? shapeA : 11;
      const o = { x: origin.x, y: sea, z: origin.z };
      for (let xo = -a; xo < a; xo++) {
        for (let zo = -a; zo < a; zo++) {
          for (let yOff = 0; yOff < overHeight; yOff++) {
            const radius = isEllipse
              ? radiusEllipse(yOff, overHeight, width)
              : radiusRound(rng, yOff, overHeight, width);
            if (isEllipse || xo < radius) {
              genIcebergBlock(ctx, api, rng, o, overHeight, xo, yOff, zo, radius, a, isEllipse, shapeC, shapeAngle, snowOnTop, mainState);
            }
          }
        }
      }
      smoothIceberg(ctx, api, o, width, overHeight, isEllipse, shapeA);
      for (let xo = -a; xo < a; xo++) {
        for (let zo = -a; zo < a; zo++) {
          for (let yOff = -1; yOff > -underHeight; yOff--) {
            let newA = a;
            if (isEllipse) {
              const yf = f(yOff);
              newA = ceilF32(f(f(a) * f(1 - f(f(yf * yf) / f(f(underHeight) * 8)))));
            }
            const radius = radiusSteep(rng, -yOff, underHeight, width);
            if (xo < radius) {
              genIcebergBlock(ctx, api, rng, o, underHeight, xo, yOff, zo, radius, newA, isEllipse, shapeC, shapeAngle, snowOnTop, mainState);
            }
          }
        }
      }
      const doCut = isEllipse ? rng.nextDouble() > 0.1 : rng.nextDouble() > 0.7;
      if (doCut) cutOutIceberg(ctx, api, rng, o, width, overHeight, isEllipse, shapeA, shapeAngle, shapeC);
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// BlockBlobFeature (forest rock)
// ---------------------------------------------------------------------------
function makeBlockBlob(config, api) {
  const state = api.stateFor(stripMc(config.state));
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      let ox = origin.x, oy = origin.y, oz = origin.z;
      while (oy > world.minY + 3 && !api.testPredicate(config.can_place_on, world, { x: ox, y: oy - 1, z: oz })) {
        oy--;
      }
      if (oy <= world.minY + 3) return false;
      for (let c = 0; c < 3; c++) {
        const xr = rng.nextInt(2), yr = rng.nextInt(2), zr = rng.nextInt(2);
        const tr = f(f(f(xr + yr + zr) * f(0.333)) + f(0.5));
        const tr2 = f(tr * tr);
        for (let z = oz - zr; z <= oz + zr; z++) {
          for (let y = oy - yr; y <= oy + yr; y++) {
            for (let x = ox - xr; x <= ox + xr; x++) {
              const dx = x - ox, dy = y - oy, dz = z - oz;
              if (dx * dx + dy * dy + dz * dz <= tr2) put(ctx, x, y, z, state);
            }
          }
        }
        const nx = -1 + rng.nextInt(2);
        const ny = -rng.nextInt(2);
        const nz = -1 + rng.nextInt(2);
        ox += nx; oy += ny; oz += nz;
      }
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// ReplaceBlobsFeature (netherrack_replace_blobs)
// ---------------------------------------------------------------------------
function makeReplaceBlobs(config, api) {
  const target = stripMc(config.target);
  const replaceState = api.stateFor(stripMc(config.state));
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const minY = world.minY, maxY = world.minY + world.height - 1;
      let cy = origin.y;
      if (cy < minY + 1) cy = minY + 1;
      if (cy > maxY) cy = maxY;
      let found = false;
      while (cy > minY + 1) {
        if (stateName(api, world.stateAt(origin.x, cy, origin.z)) === target) {
          found = true;
          break;
        }
        cy--;
      }
      if (!found) return false;
      const rx = api.sampleInt(config.radius, rng);
      const ry = api.sampleInt(config.radius, rng);
      const rz = api.sampleInt(config.radius, rng);
      const maxR = Math.max(rx, Math.max(ry, rz));
      let replaced = false;
      for (let dx = -rx; dx <= rx; dx++) {
        for (let dy = -ry; dy <= ry; dy++) {
          for (let dz = -rz; dz <= rz; dz++) {
            if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) <= maxR) {
              const px = origin.x + dx, py = cy + dy, pz = origin.z + dz;
              if (stateName(api, world.stateAt(px, py, pz)) === target) {
                put(ctx, px, py, pz, replaceState);
                replaced = true;
              }
            }
          }
        }
      }
      return replaced;
    },
  };
}

// ---------------------------------------------------------------------------
// SnowAndFreezeFeature (freeze_top_layer)
// ---------------------------------------------------------------------------
function makeFreezeTopLayer(_config, api) {
  return {
    place(ctx, _rng, origin) {
      const world = ctx.world;
      const minY = world.minY, maxY = world.minY + world.height - 1;
      const ice = api.stateFor('ice');
      const snow = api.stateFor('snow');
      for (let dx = 0; dx < 16; dx++) {
        for (let dz = 0; dz < 16; dz++) {
          const x = origin.x + dx, z = origin.z + dz;
          const y = world.heightAt(x, z, 'MOTION_BLOCKING');
          const belowY = y - 1;
          if (belowY >= minY && belowY <= maxY && world.shouldFreeze(x, belowY, z)) {
            const st = world.stateAt(x, belowY, z);
            if (stateName(api, st) === 'water') put(ctx, x, belowY, z, ice);
          }
          if (y >= minY && y <= maxY && world.shouldFreeze(x, y, z)) {
            const top = world.stateAt(x, y, z);
            const nm = stateName(api, top);
            if (api.isAir(top) || nm === 'snow') {
              const below = world.stateAt(x, belowY, z);
              const bn = stateName(api, below);
              let canSupport;
              if (CANNOT_SUPPORT_SNOW.has(bn)) canSupport = false;
              else if (SUPPORT_OVERRIDE_SNOW.has(bn)) canSupport = true;
              else canSupport = api.isSolidBlock(below) || (bn === 'snow' && api.valueOfState(below, 'layers') === '8');
              if (canSupport) {
                put(ctx, x, y, z, snow);
                if (SNOWY_BLOCKS.has(bn)) put(ctx, x, belowY, z, api.withProperty(below, 'snowy', 'true'));
              }
            }
          }
        }
      }
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// SpikeFeature (ice spike)
// ---------------------------------------------------------------------------
function makeSpike(config, api) {
  const stateCfg = api.stateFor(stripMc(config.state));
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      let ox = origin.x, oy = origin.y, oz = origin.z;
      while (api.isAir(world.stateAt(ox, oy, oz)) && oy > world.minY + 2) oy--;
      if (!api.testPredicate(config.can_place_on, world, { x: ox, y: oy, z: oz })) return false;
      oy += rng.nextInt(4);
      const height = rng.nextInt(4) + 7;
      const width = Math.trunc(height / 4) + rng.nextInt(2);
      if (width > 1 && rng.nextInt(60) === 0) oy += 10 + rng.nextInt(30);
      for (let yOff = 0; yOff < height; yOff++) {
        const scale = f(f(1 - f(f(yOff) / f(height))) * f(width));
        const newWidth = Math.ceil(scale);
        for (let xo = -newWidth; xo <= newWidth; xo++) {
          const dx = f(f(Math.abs(xo)) - f(0.25));
          for (let zo = -newWidth; zo <= newWidth; zo++) {
            const dz = f(f(Math.abs(zo)) - f(0.25));
            if (xo === 0 && zo === 0 || !(f(f(dx * dx) + f(dz * dz)) > f(scale * scale))) {
              const edge = xo === -newWidth || xo === newWidth || zo === -newWidth || zo === newWidth;
              if (!edge || !(rng.nextFloat() > 0.75)) {
                const px = ox + xo, py = oy + yOff, pz = oz + zo;
                const st = world.stateAt(px, py, pz);
                if (api.isAir(st) || api.testPredicate(config.can_replace, world, { x: px, y: py, z: pz })) {
                  put(ctx, px, py, pz, stateCfg);
                }
                if (yOff !== 0 && newWidth > 1) {
                  const ny = oy - yOff;
                  const nst = world.stateAt(px, ny, pz);
                  if (api.isAir(nst) || api.testPredicate(config.can_replace, world, { x: px, y: ny, z: pz })) {
                    put(ctx, px, ny, pz, stateCfg);
                  }
                }
              }
            }
          }
        }
      }
      let pillarWidth = width - 1;
      if (pillarWidth < 0) pillarWidth = 0;
      else if (pillarWidth > 1) pillarWidth = 1;
      for (let xo = -pillarWidth; xo <= pillarWidth; xo++) {
        for (let zo = -pillarWidth; zo <= pillarWidth; zo++) {
          const cx = ox + xo, cz = oz + zo;
          let cy = oy - 1;
          let runLength = 50;
          if (Math.abs(xo) === 1 && Math.abs(zo) === 1) runLength = rng.nextInt(5);
          while (cy > 50) {
            const st = world.stateAt(cx, cy, cz);
            if (!api.isAir(st) && !api.testPredicate(config.can_replace, world, { x: cx, y: cy, z: cz }) && st !== stateCfg) break;
            put(ctx, cx, cy, cz, stateCfg);
            cy--;
            runLength--;
            if (runLength <= 0) {
              cy -= rng.nextInt(5) + 1;
              runLength = rng.nextInt(5);
            }
          }
        }
      }
      return true;
    },
  };
}

export function makeGapG1(config, api) {
  if (!config || typeof config.type !== 'string') return null;
  switch (config.type) {
    case 'minecraft:bamboo': return makeBamboo(config, api);
    case 'minecraft:block_pile': return makeBlockPile(config, api);
    case 'minecraft:blue_ice': return makeBlueIce(config, api);
    case 'minecraft:iceberg': return makeIceberg(config, api);
    case 'minecraft:block_blob': return makeBlockBlob(config, api);
    case 'minecraft:netherrack_replace_blobs': return makeReplaceBlobs(config, api);
    case 'minecraft:freeze_top_layer': return makeFreezeTopLayer(config, api);
    case 'minecraft:spike': return makeSpike(config, api);
    default: return null;
  }
}
