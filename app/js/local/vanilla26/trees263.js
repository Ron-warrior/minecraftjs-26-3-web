// vanilla26/trees263.js — native 26.3 TreeFeature: trunk placers, foliage
// placers, tree decorators, and the leaf-distance post pass.
//
// Ported from the 26.3 server jar (reference only; no Mojang bytes are
// vendored). Configurations, block-state providers and tags are supplied by
// the caller. Draw order mirrors TreeFeature.doPlace exactly: tree height,
// foliage height, leaf radius, root placer, trunk placer, then one
// createFoliage call per attachment (which samples the offset first), then
// decorators in config order, then TreeFeature.updateLeaves.

const f = Math.fround;
const PI_D = Math.PI;

// ---- directions (Direction.values() order) -----------------------------
const DOWN = { x: 0, y: -1, z: 0 };
const UP = { x: 0, y: 1, z: 0 };
const NORTH = { x: 0, y: 0, z: -1 };
const SOUTH = { x: 0, y: 0, z: 1 };
const WEST = { x: -1, y: 0, z: 0 };
const EAST = { x: 1, y: 0, z: 0 };
const ALL_DIRECTIONS = [DOWN, UP, NORTH, SOUTH, WEST, EAST];
// Direction$Plane.<clinit>: HORIZONTAL = {NORTH, EAST, SOUTH, WEST}.
const HORIZONTAL = [NORTH, EAST, SOUTH, WEST];

const AXIS_OF = (d) => (d.y !== 0 ? 'y' : (d.x !== 0 ? 'x' : 'z'));
const OPPOSITE = (d) => ({ x: -d.x, y: -d.y, z: -d.z });

const P = (x, y, z) => ({ x, y, z });
const above = (p, n = 1) => P(p.x, p.y + n, p.z);
const below = (p, n = 1) => P(p.x, p.y - n, p.z);
const offset = (p, dx, dy, dz) => P(p.x + dx, p.y + dy, p.z + dz);
const rel = (p, d, n = 1) => P(p.x + d.x * n, p.y + d.y * n, p.z + d.z * n);
const keyOf = (p) => p.x + ',' + p.y + ',' + p.z;
const samePos = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;

const absI = (v) => Math.abs(v);
const floor = (v) => Math.floor(v);
const ceil = (v) => Math.ceil(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Util.shuffle: i from size down to 2, swap i-1 with nextInt(i).
function shuffle(list, rng) {
  for (let i = list.length; i > 1; i--) {
    const swapTo = rng.nextInt(i);
    const tmp = list[i - 1];
    list[i - 1] = list[swapTo];
    list[swapTo] = tmp;
  }
  return list;
}

function shuffledCopy(list, rng) {
  return shuffle(list.slice(), rng);
}

export function makeTreeFeature(config, stateFor, api) {
  const tree = {
    config,
    stateFor,
    api,
    trunkProvider: config.trunk_provider,
    foliageProvider: config.foliage_provider,
    belowTrunkProvider: config.below_trunk_provider,
    ignoreVines: !!config.ignore_vines,
  };

  // ---- world helpers ---------------------------------------------------
  function stateAt(world, p) { return world.stateAt(p.x, p.y, p.z); }
  function isAir(world, p) { return api.isAir(stateAt(world, p)); }
  function tagHas(world, p, tag) {
    const set = world.tags && world.tags.get(tag);
    if (!set) return false;
    const b = api.blockForState(stateAt(world, p));
    return !!b && set.has(b.name);
  }
  function validTreePos(world, p) {
    const s = stateAt(world, p);
    return api.isAir(s) || tagHas(world, p, 'minecraft:replaceable_by_trees');
  }
  function isFree(world, p) {
    return validTreePos(world, p) || tagHas(world, p, 'minecraft:logs');
  }
  function isAirOrLeaves(world, p) {
    return api.isAir(stateAt(world, p)) || tagHas(world, p, 'minecraft:leaves');
  }
  function hasDistanceProp(world, p) {
    const b = api.blockForState(stateAt(world, p));
    return !!b && (api.properties263(b.name) || []).some((q) => q.name === 'distance');
  }
  function optionalDistance(world, p) {
    if (tagHas(world, p, 'minecraft:prevents_nearby_leaf_decay')) return 0;
    const s = stateAt(world, p);
    const b = api.blockForState(s);
    if (!b) return null;
    if (!(api.properties263(b.name) || []).some((q) => q.name === 'distance')) return null;
    return api.valueOfState(s, 'distance') | 0;
  }
  function isVineAt(world, p) {
    const b = api.blockForState(stateAt(world, p));
    return !!b && b.name === 'vine';
  }

  // ---- trunk placers ---------------------------------------------------
  function makeTrunk(cfg) {
    const base = cfg.base_height | 0;
    const randA = cfg.height_rand_a | 0;
    const randB = cfg.height_rand_b | 0;
    const type = String(cfg.type).replace(/^minecraft:/, '');

    const tr = {
      baseHeight: base,
      getTreeHeight(rng) {
        return base + rng.nextInt(randA + 1) + rng.nextInt(randB + 1);
      },
      placeBelowTrunkBlock(world, setter, rng, p) {
        const st = api.stateFromProvider(tree.belowTrunkProvider, world, rng, p, stateFor);
        if (st != null) setter(p, st);
      },
      placeLog(world, setter, rng, p, modifier) {
        if (!validTreePos(world, p)) return false;
        const st = api.stateFromProvider(tree.trunkProvider, world, rng, p, stateFor);
        setter(p, modifier ? modifier(st) : st);
        return true;
      },
      placeLogIfFree(world, setter, rng, p) {
        if (isFree(world, p)) tr.placeLog(world, setter, rng, p, null);
      },
    };

    switch (type) {
      case 'straight_trunk_placer':
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          tr.placeBelowTrunkBlock(world, setter, rng, below(origin));
          for (let y = 0; y < treeHeight; y++) tr.placeLog(world, setter, rng, above(origin, y), null);
          return [{ pos: above(origin, treeHeight), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 }];
        };
        break;
      case 'forking_trunk_placer':
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          tr.placeBelowTrunkBlock(world, setter, rng, below(origin));
          const out = [];
          const leanDir = HORIZONTAL[rng.nextInt(4)];
          const leanHeight = treeHeight - rng.nextInt(4) - 1;
          let leanSteps = 3 - rng.nextInt(3);
          let tx = origin.x, tz = origin.z;
          let ey = -1;
          for (let yo = 0; yo < treeHeight; yo++) {
            const yy = origin.y + yo;
            if (yo >= leanHeight && leanSteps > 0) {
              tx += leanDir.x; tz += leanDir.z; leanSteps--;
            }
            if (!tr.placeLog(world, setter, rng, P(tx, yy, tz), null)) continue;
            ey = yy + 1;
          }
          if (ey >= 0) out.push({ pos: P(tx, ey, tz), radiusOffsetXZ: 1, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          tx = origin.x; tz = origin.z;
          const branchDir = HORIZONTAL[rng.nextInt(4)];
          if (!samePos(branchDir, leanDir)) {
            const branchPos = leanHeight - rng.nextInt(2) - 1;
            let branchSteps = 1 + rng.nextInt(3);
            ey = -1;
            for (let yo = branchPos; yo < treeHeight && branchSteps > 0; yo++, branchSteps--) {
              if (yo < 1) continue;
              const yy = origin.y + yo;
              tx += branchDir.x; tz += branchDir.z;
              if (!tr.placeLog(world, setter, rng, P(tx, yy, tz), null)) continue;
              ey = yy + 1;
            }
            if (ey >= 0) out.push({ pos: P(tx, ey, tz), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          }
          return out;
        };
        break;
      case 'giant_trunk_placer': {
        tr.giantPlaceTrunk = (world, setter, rng, treeHeight, origin) => {
          const b = below(origin);
          tr.placeBelowTrunkBlock(world, setter, rng, b);
          tr.placeBelowTrunkBlock(world, setter, rng, rel(b, EAST));
          tr.placeBelowTrunkBlock(world, setter, rng, rel(b, SOUTH));
          tr.placeBelowTrunkBlock(world, setter, rng, rel(rel(b, SOUTH), EAST));
          const put = (x, y, z) => tr.placeLogIfFree(world, setter, rng, P(origin.x + x, origin.y + y, origin.z + z));
          for (let hh = 0; hh < treeHeight; hh++) {
            put(0, hh, 0);
            if (hh >= treeHeight - 1) continue;
            put(1, hh, 0);
            put(1, hh, 1);
            put(0, hh, 1);
          }
          return [{ pos: above(origin, treeHeight), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 2, sizeZ: 2 }];
        };
        tr.placeTrunk = tr.giantPlaceTrunk;
        break;
      }
      case 'mega_jungle_trunk_placer': {
        if (typeof tr.giantPlaceTrunk !== 'function') {
          tr.giantPlaceTrunk = (world, setter, rng, treeHeight, origin) => {
            const b = below(origin);
            tr.placeBelowTrunkBlock(world, setter, rng, b);
            tr.placeBelowTrunkBlock(world, setter, rng, rel(b, EAST));
            tr.placeBelowTrunkBlock(world, setter, rng, rel(b, SOUTH));
            tr.placeBelowTrunkBlock(world, setter, rng, rel(rel(b, SOUTH), EAST));
            const put = (x, y, z) => tr.placeLogIfFree(world, setter, rng, P(origin.x + x, origin.y + y, origin.z + z));
            for (let hh = 0; hh < treeHeight; hh++) {
              put(0, hh, 0);
              if (hh >= treeHeight - 1) continue;
              put(1, hh, 0);
              put(1, hh, 1);
              put(0, hh, 1);
            }
            return [{ pos: above(origin, treeHeight), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 2, sizeZ: 2 }];
          };
        }
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          const out = tr.giantPlaceTrunk(world, setter, rng, treeHeight, origin);
          for (let branchHeight = treeHeight - 2 - rng.nextInt(4); branchHeight > Math.floor(treeHeight / 2); branchHeight -= 2 + rng.nextInt(4)) {
            const angle = f(rng.nextFloat() * (PI_D * 2));
            let bx = 0, bz = 0;
            for (let b = 0; b < 5; b++) {
              bx = Math.trunc(1.5 + f(Math.cos(angle) * b));
              bz = Math.trunc(1.5 + f(Math.sin(angle) * b));
              const p = offset(origin, bx, branchHeight - 3 + Math.floor(b / 2), bz);
              tr.placeLog(world, setter, rng, p, null);
            }
            out.push({ pos: offset(origin, bx, branchHeight, bz), radiusOffsetXZ: -2, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          }
          return out;
        };
        break;
      }
      case 'dark_oak_trunk_placer':
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          const out = [];
          const b = below(origin);
          tr.placeBelowTrunkBlock(world, setter, rng, b);
          tr.placeBelowTrunkBlock(world, setter, rng, rel(b, EAST));
          tr.placeBelowTrunkBlock(world, setter, rng, rel(b, SOUTH));
          tr.placeBelowTrunkBlock(world, setter, rng, rel(rel(b, SOUTH), EAST));
          const leanDir = HORIZONTAL[rng.nextInt(4)];
          const leanHeight = treeHeight - rng.nextInt(4);
          let leanSteps = 2 - rng.nextInt(3);
          let tx = origin.x, tz = origin.z;
          const ey = origin.y + treeHeight - 1;
          for (let dy = 0; dy < treeHeight; dy++) {
            const yy = origin.y + dy;
            if (dy >= leanHeight && leanSteps > 0) { tx += leanDir.x; tz += leanDir.z; leanSteps--; }
            const p = P(tx, yy, tz);
            if (!isAirOrLeaves(world, p)) continue;
            tr.placeLog(world, setter, rng, p, null);
            tr.placeLog(world, setter, rng, rel(p, EAST), null);
            tr.placeLog(world, setter, rng, rel(p, SOUTH), null);
            tr.placeLog(world, setter, rng, rel(rel(p, EAST), SOUTH), null);
          }
          out.push({ pos: P(tx, ey, tz), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 2, sizeZ: 2 });
          for (let ox = -1; ox <= 2; ox++) {
            for (let oz = -1; oz <= 2; oz++) {
              if ((ox >= 0 && ox <= 1 && oz >= 0 && oz <= 1) || rng.nextInt(3) > 0) continue;
              const length = rng.nextInt(3) + 2;
              for (let branchY = 0; branchY < length; branchY++) {
                tr.placeLog(world, setter, rng, P(origin.x + ox, ey - branchY - 1, origin.z + oz), null);
              }
              out.push({ pos: P(origin.x + ox, ey, origin.z + oz), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
            }
          }
          return out;
        };
        break;
      case 'fancy_trunk_placer': {
        const trunkPlacer = tr;
        const makeLimb = (world, setter, rng, startPos, endPos, doPlace) => {
          if (!doPlace && samePos(startPos, endPos)) return true;
          const dx = endPos.x - startPos.x, dy = endPos.y - startPos.y, dz = endPos.z - startPos.z;
          const steps = Math.max(absI(dx), Math.max(absI(dy), absI(dz)));
          const fx = f(dx / steps), fy = f(dy / steps), fz = f(dz / steps);
          for (let i = 0; i <= steps; i++) {
            const bp = P(startPos.x + floor(f(0.5 + f(i * fx))), startPos.y + floor(f(0.5 + f(i * fy))), startPos.z + floor(f(0.5 + f(i * fz))));
            if (doPlace) {
              trunkPlacer.placeLog(world, setter, rng, bp, (st) => api.withProperty(st, 'axis', logAxis(startPos, bp)));
              continue;
            }
            if (isFree(world, bp)) continue;
            return false;
          }
          return true;
        };
        const logAxis = (startPos, bp) => {
          const xdiff = Math.abs(bp.x - startPos.x);
          const zdiff = Math.abs(bp.z - startPos.z);
          const maxdiff = Math.max(xdiff, zdiff);
          return maxdiff > 0 ? (xdiff === maxdiff ? 'x' : 'z') : 'y';
        };
        const treeShape = (height, y) => {
          if (y < f(height * 0.3)) return -1;
          const radius = f(height / 2);
          const adjacent = f(radius - y);
          let distance = f(Math.sqrt(f(radius * radius - adjacent * adjacent)));
          if (adjacent === 0) distance = radius;
          else if (Math.abs(adjacent) >= radius) return 0;
          return f(distance * 0.5);
        };
        const trimBranches = (height, localY) => localY >= height * 0.2;
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          const height = treeHeight + 2;
          const trunkHeight = floor(height * 0.618);
          tr.placeBelowTrunkBlock(world, setter, rng, below(origin));
          const clustersPerY = Math.min(1, floor(1.382 + Math.pow(1.0 * height / 13.0, 2.0)));
          const trunkTop = origin.y + trunkHeight;
          // Java declares `int relativeY = height - 5` before adding the origin
          // attachment, so the trunk cluster is centred at origin.above(height - 5).
          const coords = [{ pos: above(origin, height - 5), branchBase: trunkTop }];
          for (let relativeY = height - 5; relativeY >= 0; relativeY--) {
            const shape = treeShape(height, relativeY);
            if (shape < 0) continue;
            for (let i = 0; i < clustersPerY; i++) {
              const radius = 1.0 * shape * (rng.nextFloat() + 0.328);
              const angle = f(rng.nextFloat() * 2.0) * PI_D;
              const x = radius * Math.sin(angle) + 0.5;
              const z = radius * Math.cos(angle) + 0.5;
              const checkStart = offset(origin, floor(x), relativeY - 1, floor(z));
              const checkEnd = above(checkStart, 5);
              if (!makeLimb(world, setter, rng, checkStart, checkEnd, false)) continue;
              const ddx = origin.x - checkStart.x, ddz = origin.z - checkStart.z;
              const branchHeight = checkStart.y - Math.sqrt(ddx * ddx + ddz * ddz) * 0.381;
              const branchTopY = branchHeight > trunkTop ? trunkTop : floor(branchHeight);
              const checkBranchBase = P(origin.x, branchTopY, origin.z);
              if (!makeLimb(world, setter, rng, checkBranchBase, checkStart, false)) continue;
              coords.push({ pos: checkStart, branchBase: checkBranchBase.y });
            }
          }
          makeLimb(world, setter, rng, origin, above(origin, trunkHeight), true);
          for (const endCoord of coords) {
            const baseCoord = P(origin.x, endCoord.branchBase, origin.z);
            if (samePos(baseCoord, endCoord.pos) || !trimBranches(height, endCoord.branchBase - origin.y)) continue;
            makeLimb(world, setter, rng, baseCoord, endCoord.pos, true);
          }
          const out = [];
          for (const c of coords) {
            if (!trimBranches(height, c.branchBase - origin.y)) continue;
            out.push({ pos: c.pos, radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          }
          return out;
        };
        break;
      }
      case 'upwards_branching_trunk_placer': {
        const extraBranchSteps = cfg.extra_branch_steps;
        const placeBranchPerLogProbability = cfg.place_branch_per_log_probability;
        const extraBranchLength = cfg.extra_branch_length;
        const canGrowThrough = typeof cfg.can_grow_through === 'string' ? [cfg.can_grow_through] : (cfg.can_grow_through || []);
        const growThrough = (world, p) => {
          const s = stateAt(world, p);
          const b = api.blockForState(s);
          if (!b) return false;
          for (let n of canGrowThrough) {
            n = String(n);
            if (n.startsWith('#')) {
              const set = world.tags && world.tags.get(n.slice(1));
              if (set && set.has(b.name)) return true;
            } else if (b.name === n.replace(/^minecraft:/, '')) return true;
          }
          return false;
        };
        const validPos = (world, p) => validTreePos(world, p) || growThrough(world, p);
        const placeLogUp = (world, setter, rng, p) => {
          if (!validPos(world, p)) return false;
          const st = api.stateFromProvider(tree.trunkProvider, world, rng, p, stateFor);
          setter(p, st);
          return true;
        };
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          const out = [];
          let logPos = origin;
          for (let heightPos = 0; heightPos < treeHeight; heightPos++) {
            const currentHeight = origin.y + heightPos;
            const placed = placeLogUp(world, setter, rng, P(origin.x, currentHeight, origin.z));
            if (placed && heightPos < treeHeight - 1 && rng.nextFloat() < placeBranchPerLogProbability) {
              const branchDir = HORIZONTAL[rng.nextInt(4)];
              const branchLen = api.sampleIntProvider(extraBranchLength, rng);
              const branchPos = Math.max(0, branchLen - api.sampleIntProvider(extraBranchLength, rng) - 1);
              const branchSteps = api.sampleIntProvider(extraBranchSteps, rng);
              // placeBranch
              let heightAlongBranch = currentHeight + branchPos;
              let logX = origin.x, logZ = origin.z;
              let steps = branchSteps;
              for (let idx = branchPos; idx < treeHeight && steps > 0; idx++, steps--) {
                if (idx < 1) continue;
                const placementHeight = currentHeight + idx;
                heightAlongBranch = placementHeight;
                logX += branchDir.x; logZ += branchDir.z;
                if (placeLogUp(world, setter, rng, P(logX, placementHeight, logZ))) heightAlongBranch++;
                out.push({ pos: P(logX, placementHeight, logZ), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
              }
              if (heightAlongBranch - currentHeight > 1) {
                const foliagePos = P(logX, heightAlongBranch, logZ);
                out.push({ pos: foliagePos, radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
                out.push({ pos: below(foliagePos, 2), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
              }
            }
            if (heightPos !== treeHeight - 1) continue;
            out.push({ pos: P(origin.x, currentHeight + 1, origin.z), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          }
          return out;
        };
        break;
      }
      case 'bending_trunk_placer': {
        const minHeightForLeaves = cfg.min_height_for_leaves ?? 1;
        const bendLength = cfg.bend_length;
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          const dir = HORIZONTAL[rng.nextInt(4)];
          const logHeight = treeHeight - 1;
          let p = origin;
          tr.placeBelowTrunkBlock(world, setter, rng, below(p));
          const out = [];
          for (let i = 0; i <= logHeight; i++) {
            if (i + 1 >= logHeight + rng.nextInt(2)) p = rel(p, dir);
            if (validTreePos(world, p)) tr.placeLog(world, setter, rng, p, null);
            if (i >= minHeightForLeaves) out.push({ pos: p, radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
            p = above(p);
          }
          const dirLength = api.sampleIntProvider(bendLength, rng);
          for (let i = 0; i <= dirLength; i++) {
            if (validTreePos(world, p)) tr.placeLog(world, setter, rng, p, null);
            out.push({ pos: p, radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
            p = rel(p, dir);
          }
          return out;
        };
        break;
      }
      case 'cherry_trunk_placer': {
        const branchCountP = cfg.branch_count;
        const branchHorizontalLength = cfg.branch_horizontal_length;
        const branchStartOffsetFromTop = cfg.branch_start_offset_from_top;
        const bsMin = branchStartOffsetFromTop.min_inclusive | 0;
        const bsMax = branchStartOffsetFromTop.max_inclusive | 0;
        const secondStart = { type: 'minecraft:uniform', min_inclusive: bsMin, max_inclusive: bsMax - 1 };
        const branchEndOffsetFromTop = cfg.branch_end_offset_from_top;
        const generateBranch = (world, setter, rng, treeHeight, origin, sidewaysMod, branchDir, offsetFromOrigin, middleContinuesUpwards, logPos) => {
          let lp = above(origin, offsetFromOrigin);
          const branchEndY = treeHeight - 1 + api.sampleIntProvider(branchEndOffsetFromTop, rng);
          const extendAway = middleContinuesUpwards || branchEndY < offsetFromOrigin;
          const distanceToTrunk = api.sampleIntProvider(branchHorizontalLength, rng) + (extendAway ? 1 : 0);
          const branchEnd = above(rel(origin, branchDir, distanceToTrunk), branchEndY);
          const stepsHorizontally = extendAway ? 2 : 1;
          for (let i = 0; i < stepsHorizontally; i++) {
            lp = rel(lp, branchDir);
            tr.placeLog(world, setter, rng, lp, sidewaysMod);
          }
          const verticalDir = branchEnd.y > lp.y ? UP : DOWN;
          let dist;
          while ((dist = Math.abs(lp.x - branchEnd.x) + Math.abs(lp.y - branchEnd.y) + Math.abs(lp.z - branchEnd.z)) !== 0) {
            const chance = f(Math.abs(branchEnd.y - lp.y) / dist);
            const growVertically = rng.nextFloat() < chance;
            lp = rel(lp, growVertically ? verticalDir : branchDir);
            tr.placeLog(world, setter, rng, lp, growVertically ? null : sidewaysMod);
          }
          return { pos: above(branchEnd), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 };
        };
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          tr.placeBelowTrunkBlock(world, setter, rng, below(origin));
          const firstBranchOffset = Math.max(0, treeHeight - 1 + api.sampleIntProvider(branchStartOffsetFromTop, rng));
          let secondBranchOffset = Math.max(0, treeHeight - 1 + api.sampleIntProvider(secondStart, rng));
          if (secondBranchOffset >= firstBranchOffset) secondBranchOffset++;
          const branchCount = api.sampleIntProvider(branchCountP, rng);
          const hasMiddleBranch = branchCount === 3;
          const hasBothSideBranches = branchCount >= 2;
          const trunkHeight = hasMiddleBranch ? treeHeight : (hasBothSideBranches ? Math.max(firstBranchOffset, secondBranchOffset) + 1 : firstBranchOffset + 1);
          for (let y = 0; y < trunkHeight; y++) tr.placeLog(world, setter, rng, above(origin, y), null);
          const out = [];
          if (hasMiddleBranch) out.push({ pos: above(origin, trunkHeight), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 });
          const treeDir = HORIZONTAL[rng.nextInt(4)];
          const sidewaysMod = (st) => api.withProperty(st, 'axis', AXIS_OF(treeDir));
          out.push(generateBranch(world, setter, rng, treeHeight, origin, sidewaysMod, treeDir, firstBranchOffset, firstBranchOffset < trunkHeight - 1, null));
          if (hasBothSideBranches) {
            out.push(generateBranch(world, setter, rng, treeHeight, origin, sidewaysMod, OPPOSITE(treeDir), secondBranchOffset, secondBranchOffset < trunkHeight - 1, null));
          }
          return out;
        };
        break;
      }
      case 'poplar_trunk_placer': {
        const trunkHeightAboveBranches = cfg.trunk_height_above_branches;
        const branchAmount = cfg.branch_amount;
        tr.placeTrunk = (world, setter, rng, treeHeight, origin) => {
          tr.placeBelowTrunkBlock(world, setter, rng, below(origin));
          const trunkHeightUpToFoliageBranches = treeHeight - api.sampleIntProvider(trunkHeightAboveBranches, rng);
          for (let y = 0; y < treeHeight; y++) {
            tr.placeLog(world, setter, rng, above(origin, y), null);
            const directions = shuffle(ALL_DIRECTIONS.slice(), rng).filter((d) => d.y === 0);
            if (trunkHeightUpToFoliageBranches - 1 !== y) continue;
            const branches = api.sampleIntProvider(branchAmount, rng);
            for (let x = 0; x < branches; x++) {
              const bd = directions[x] || directions[directions.length - 1];
              tr.placeLog(world, setter, rng, rel(above(origin, y), bd), (st) => api.withProperty(st, 'axis', AXIS_OF(bd)));
            }
          }
          return [{ pos: above(origin, trunkHeightUpToFoliageBranches), radiusOffsetXZ: 0, foliageHeightOffset: 0, sizeX: 1, sizeZ: 1 }];
        };
        break;
      }
      default:
        throw new Error('trunk placer ' + type);
    }
    return tr;
  }

  // ---- foliage placers -------------------------------------------------
  function makeFoliage(cfg) {
    const type = String(cfg.type).replace(/^minecraft:/, '');
    const radiusP = cfg.radius ?? 0;
    const offsetP = cfg.offset ?? 0;
    const defaultRadius = (rng) => api.sampleIntProvider(radiusP, rng);
    const base = {
      foliageRadius(rng, trunkHeight) { return defaultRadius(rng); },
      foliageHeight() { return 0; },
    };

    // placeLeavesRow / skip semantics shared by every placer.
    const row = (world, setLeaf, rng, origin, radius, y, doubleTrunk, skip) => {
      const off = doubleTrunk ? 1 : 0;
      for (let dx = -radius; dx <= radius + off; dx++) {
        for (let dz = -radius; dz <= radius + off; dz++) {
          if (skip(dx, y, dz, radius, doubleTrunk)) continue;
          const p = offset(origin, dx, y, dz);
          placeLeaf(world, setLeaf, rng, p);
        }
      }
    };
    const signedSkip = (skip) => (dx, y, dz, radius, doubleTrunk) => {
      let minDx, minDz;
      if (doubleTrunk) {
        minDx = Math.min(Math.abs(dx), Math.abs(dx - 1));
        minDz = Math.min(Math.abs(dz), Math.abs(dz - 1));
      } else { minDx = Math.abs(dx); minDz = Math.abs(dz); }
      return skip(minDx, y, minDz, radius, doubleTrunk);
    };
    const rowSigned = (world, setLeaf, rng, origin, radius, y, doubleTrunk, skip) => row(world, setLeaf, rng, origin, radius, y, doubleTrunk, signedSkip(skip));
    const hangingRow = (world, setLeaf, isSet, rng, origin, radius, y, doubleTrunk, chance, extChance, skip) => {
      rowSigned(world, setLeaf, rng, origin, radius, y, doubleTrunk, skip);
      const off = doubleTrunk ? 1 : 0;
      const logPos = below(origin);
      for (const alongEdge of HORIZONTAL) {
        const toEdge = { x: -alongEdge.z, y: 0, z: alongEdge.x }; // getClockWise on horizontal
        const offsetToEdge = toEdge.x > 0 || toEdge.z > 0 ? radius + off : radius;
        let pos = offset(origin, toEdge.x * offsetToEdge, y - 1, toEdge.z * offsetToEdge);
        pos = offset(pos, -alongEdge.x * radius, 0, -alongEdge.z * radius);
        for (let i = -radius; i < radius + off; i++) {
          // Vanilla moves "up" to inspect the row plane and then back down, so
          // the cursor stays one block below the row between iterations.
          const upState = above(pos);
          const leavesAbove = isSet(upState);
          if (leavesAbove && tryExtension(world, setLeaf, rng, chance, logPos, pos)) {
            tryExtension(world, setLeaf, rng, extChance, logPos, below(pos));
          }
          pos = rel(pos, alongEdge);
        }
      }
    };
    const tryExtension = (world, setLeaf, rng, chance, logPos, p) => {
      const dist = Math.abs(p.x - logPos.x) + Math.abs(p.y - logPos.y) + Math.abs(p.z - logPos.z);
      if (dist >= 7) return false;
      if (rng.nextFloat() > chance) return false;
      return placeLeaf(world, setLeaf, rng, p);
    };

    switch (type) {
      case 'blob_foliage_placer': {
        const height = cfg.height | 0;
        base.foliageHeight = () => height;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const fh = foliageHeight + att.foliageHeightOffset;
          for (let yo = offsetVal; yo >= offsetVal - fh; yo--) {
            const currentRadius = Math.max(leafRadius + att.radiusOffsetXZ - 1 - Math.trunc(yo / 2), 0);
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => dx === r && dz === r && (rng.nextInt(2) === 0 || y === 0));
          }
        };
        break;
      }
      case 'fancy_foliage_placer': {
        base.foliageHeight = () => cfg.height | 0;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          for (let yo = offsetVal; yo >= offsetVal - foliageHeight; yo--) {
            const currentRadius = leafRadius + (yo === offsetVal || yo === offsetVal - foliageHeight ? 0 : 1);
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => f((dx + 0.5) * (dx + 0.5)) + f((dz + 0.5) * (dz + 0.5)) > f(r * r));
          }
        };
        break;
      }
      case 'dark_oak_foliage_placer': {
        base.foliageHeight = () => 4;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const pos = above(att.pos, offsetVal);
          const dt = att.sizeX === 2 && att.sizeZ === 2;
          const skip = (dx, y, dz, r, dbl) => {
            if (y === -1 && !dbl) return dx === r && dz === r;
            if (y === 1) return dx + dz > r * 2 - 2;
            return false;
          };
          const skipSigned = (dx, y, dz, r, dbl) => {
            if (!(y !== 0 || !dbl || (dx !== -r && dx < r) || (dz !== -r && dz < r))) return true;
            return signedSkip(skip)(dx, y, dz, r, dbl);
          };
          const use = (rad, y) => {
            const off = dt ? 1 : 0;
            for (let dx = -rad; dx <= rad + off; dx++) {
              for (let dz = -rad; dz <= rad + off; dz++) {
                if (skipSigned(dx, y, dz, rad, dt)) continue;
                placeLeaf(world, setLeaf, rng, offset(pos, dx, y, dz));
              }
            }
          };
          if (dt) {
            use(leafRadius + 2, -1);
            use(leafRadius + 3, 0);
            use(leafRadius + 2, 1);
            if (rng.nextBoolean()) use(leafRadius, 2);
          } else {
            use(leafRadius + 2, -1);
            use(leafRadius + 1, 0);
          }
        };
        break;
      }
      case 'spruce_foliage_placer': {
        const trunkHeightP = cfg.trunk_height;
        base.foliageHeight = (rng, treeHeight) => Math.max(4, treeHeight - api.sampleIntProvider(trunkHeightP, rng));
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          let currentRadius = rng.nextInt(2);
          let maxRadius = 1, minRadius = 0;
          const fh = foliageHeight + att.foliageHeightOffset;
          for (let yo = offsetVal; yo >= -fh; yo--) {
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => dx === r && dz === r && r > 0);
            if (currentRadius >= maxRadius) {
              currentRadius = minRadius;
              minRadius = 1;
              maxRadius = Math.min(maxRadius + 1, leafRadius + att.radiusOffsetXZ);
              continue;
            }
            currentRadius++;
          }
        };
        break;
      }
      case 'pine_foliage_placer': {
        const heightP = cfg.height;
        base.foliageRadius = (rng, trunkHeight) => defaultRadius(rng) + rng.nextInt(Math.max(trunkHeight + 1, 1));
        base.foliageHeight = (rng) => api.sampleIntProvider(heightP, rng);
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          let currentRadius = 0;
          const fh = foliageHeight + att.foliageHeightOffset;
          for (let yo = offsetVal; yo >= offsetVal - fh; yo--) {
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => dx === r && dz === r && r > 0);
            if (currentRadius >= 1 && yo === offsetVal - fh + 1) { currentRadius--; continue; }
            if (currentRadius >= leafRadius + att.radiusOffsetXZ) continue;
            currentRadius++;
          }
        };
        break;
      }
      case 'mega_pine_foliage_placer': {
        const crownHeightP = cfg.crown_height;
        base.foliageHeight = (rng) => api.sampleIntProvider(crownHeightP, rng);
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const foliagePos = att.pos;
          let prevRadius = 0;
          const fh = foliageHeight + att.foliageHeightOffset;
          for (let yy = foliagePos.y - fh + offsetVal; yy <= foliagePos.y + offsetVal; yy++) {
            const yo = foliagePos.y - yy;
            const smoothRadius = leafRadius + att.radiusOffsetXZ + floor(f(f(yo) / f(fh) * 3.5));
            const jaggedRadius = yo > 0 && smoothRadius === prevRadius && (yy & 1) === 0 ? smoothRadius + 1 : smoothRadius;
            rowSigned(world, setLeaf, rng, P(foliagePos.x, yy, foliagePos.z), jaggedRadius, 0, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => {
              if (dx + dz >= 7) return true;
              return dx * dx + dz * dz > r * r;
            });
            prevRadius = smoothRadius;
          }
        };
        break;
      }
      case 'jungle_foliage_placer':
      case 'mega_jungle_foliage_placer': {
        const height = cfg.height | 0;
        base.foliageHeight = () => height;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const dt = att.sizeX === 2 && att.sizeZ === 2;
          const leafHeight = (dt ? foliageHeight : 1 + rng.nextInt(2)) + att.foliageHeightOffset;
          for (let yo = offsetVal; yo >= offsetVal - leafHeight; yo--) {
            const currentRadius = leafRadius + att.radiusOffsetXZ + 1 - yo;
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, dt, (dx, y, dz, r) => {
              if (dx + dz >= 7) return true;
              return dx * dx + dz * dz > r * r;
            });
          }
        };
        break;
      }
      case 'acacia_foliage_placer':
        base.foliageHeight = () => 0;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const dt = att.sizeX === 2 && att.sizeZ === 2;
          const pos = above(att.pos, offsetVal);
          const fh = foliageHeight + att.foliageHeightOffset;
          rowSigned(world, setLeaf, rng, pos, leafRadius + att.radiusOffsetXZ, -1 - fh, dt, (dx, y, dz, r) => dx === r && dz === r && r > 0);
          rowSigned(world, setLeaf, rng, pos, leafRadius - 1, -fh, dt, (dx, y, dz, r) => dx === r && dz === r && r > 0);
          rowSigned(world, setLeaf, rng, pos, leafRadius + att.radiusOffsetXZ - 1, 0, dt, (dx, y, dz, r) => {
            if (y === 0) return (dx > 1 || dz > 1) && dx !== 0 && dz !== 0;
            return dx === r && dz === r && r > 0;
          });
        };
        break;
      case 'cherry_foliage_placer': {
        const heightP = cfg.height;
        const wideChance = cfg.wide_bottom_layer_hole_chance;
        const cornerChance = cfg.corner_hole_chance;
        const hangChance = cfg.hanging_leaves_chance;
        const hangExtChance = cfg.hanging_leaves_extension_chance;
        base.foliageHeight = (rng) => api.sampleIntProvider(heightP, rng);
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const dt = att.sizeX === 2 && att.sizeZ === 2;
          const pos = above(att.pos, offsetVal);
          const currentRadius = leafRadius + att.radiusOffsetXZ - 1;
          const fh = foliageHeight + att.foliageHeightOffset;
          const skip = (dx, y, dz, r) => {
            if (y === -1 && (dx === r || dz === r) && rng.nextFloat() < wideChance) return true;
            const corner = dx === r && dz === r;
            const wideLayer = r > 2;
            if (wideLayer) return corner || (dx + dz > r * 2 - 2 && rng.nextFloat() < cornerChance);
            return corner && rng.nextFloat() < cornerChance;
          };
          rowSigned(world, setLeaf, rng, pos, currentRadius - 2, fh - 3, dt, skip);
          rowSigned(world, setLeaf, rng, pos, currentRadius - 1, fh - 4, dt, skip);
          for (let y = fh - 5; y >= 0; y--) rowSigned(world, setLeaf, rng, pos, currentRadius, y, dt, skip);
          hangingRow(world, setLeaf, (p) => isSetRef.current(p), rng, pos, currentRadius, -1, dt, hangChance, hangExtChance, skip);
          hangingRow(world, setLeaf, (p) => isSetRef.current(p), rng, pos, currentRadius - 1, -2, dt, hangChance, hangExtChance, skip);
        };
        break;
      }
      case 'bush_foliage_placer': {
        base.foliageHeight = () => cfg.height | 0;
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const fh = foliageHeight + att.foliageHeightOffset;
          for (let yo = offsetVal; yo >= offsetVal - fh; yo--) {
            const currentRadius = leafRadius + att.radiusOffsetXZ - 1 - yo;
            rowSigned(world, setLeaf, rng, att.pos, currentRadius, yo, att.sizeX === 2 && att.sizeZ === 2, (dx, y, dz, r) => dx === r && dz === r && rng.nextInt(2) === 0);
          }
        };
        break;
      }
      case 'random_spread_foliage_placer': {
        const heightP = cfg.foliage_height;
        const attempts = cfg.leaf_placement_attempts | 0;
        base.foliageHeight = (rng) => api.sampleIntProvider(heightP, rng);
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const origin = att.pos;
          for (let i = 0; i < attempts; i++) {
            const p = offset(origin,
              rng.nextInt(leafRadius) - rng.nextInt(leafRadius),
              rng.nextInt(foliageHeight) - rng.nextInt(foliageHeight),
              rng.nextInt(leafRadius) - rng.nextInt(leafRadius));
            placeLeaf(world, setLeaf, rng, p);
          }
        };
        break;
      }
      case 'poplar_foliage_placer': {
        const heightP = cfg.height;
        const sideHoleChance = cfg.side_hole_chance;
        base.foliageHeight = (rng) => api.sampleIntProvider(heightP, rng);
        const isLeftLowerOrRightTop = (dx, dz) => (dx > 0 && dz < 0) || (dz > 0 && dx < 0);
        const isLeftTopOrRightLower = (dx, dz) => (dx > 0 && dz > 0) || (dz < 0 && dx < 0);
        const withinRhombus = (r, adx, adz, corner, extra) => adx + adz <= r * 2 - (corner + extra);
        const rowPoplar = (world, setLeaf, rng, origin, currentRadius, y, dt, foliageHeight, flip) => {
          const off = dt ? 1 : 0;
          for (let dx = -currentRadius; dx <= currentRadius + off; dx++) {
            for (let dz = -currentRadius; dz <= currentRadius + off; dz++) {
              const shouldPartial = foliageHeight - 1 === y || foliageHeight - 2 === y;
              const smallCorner = flip ? isLeftTopOrRightLower(dx, dz) : isLeftLowerOrRightTop(dx, dz);
              const corner = smallCorner ? currentRadius - 1 : (shouldPartial ? currentRadius + 1 : currentRadius);
              const adx = Math.abs(dx), adz = Math.abs(dz);
              const onEdge = adx === currentRadius || adz === currentRadius;
              if (shouldPartial && onEdge) continue;
              const extra = rng.nextFloat() <= sideHoleChance ? 1 : 0;
              if (!withinRhombus(currentRadius, adx, adz, corner, extra)) continue;
              placeLeaf(world, setLeaf, rng, offset(origin, dx, y, dz));
            }
          }
        };
        base.create = (world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, offsetVal) => {
          const dt = att.sizeX === 2 && att.sizeZ === 2;
          const pos = above(att.pos, offsetVal);
          const currentRadius = leafRadius + att.radiusOffsetXZ - 1;
          const flip = rng.nextBoolean();
          const fh = foliageHeight + att.foliageHeightOffset;
          rowPoplar(world, setLeaf, rng, pos, currentRadius - 2, fh - 1, dt, fh, flip);
          rowPoplar(world, setLeaf, rng, pos, currentRadius - 1, fh - 2, dt, fh, flip);
          rowPoplar(world, setLeaf, rng, pos, currentRadius - 1, fh - 3, dt, fh, flip);
          for (let y = fh - 4; y >= 1; y--) rowPoplar(world, setLeaf, rng, pos, currentRadius, y, dt, fh, flip);
          // replaceLeavesWithLog
          for (let dx = -currentRadius; dx <= currentRadius + (dt ? 1 : 0); dx++) {
            for (let dz = -currentRadius; dz <= currentRadius + (dt ? 1 : 0); dz++) {
              const absDz = Math.abs(dz), absDx = Math.abs(dx);
              const shouldPartial = fh - 1 === fh - 4 || fh - 2 === fh - 4;
              const smallCorner = flip ? isLeftTopOrRightLower(dx, dz) : isLeftLowerOrRightTop(dx, dz);
              const corner = smallCorner ? currentRadius - 1 : (shouldPartial ? currentRadius + 1 : currentRadius);
              if (!withinRhombus(currentRadius, absDx, absDz, corner, 2) || ((absDz !== 0 || currentRadius - absDx < 4) && (absDx !== 0 || currentRadius - absDz < 4))) continue;
              const p = offset(pos, dx, fh - 4, dz);
              const leafState = api.stateFromProvider(tree.foliageProvider, world, rng, p, stateFor);
              if (stateAt(world, p) === leafState) {
                const logState = api.stateFromProvider(tree.trunkProvider, world, rng, p, stateFor);
                setLeaf(p, api.withProperty(logState, 'axis', absDz === 0 ? 'x' : 'z'));
              }
            }
          }
          rowPoplar(world, setLeaf, rng, pos, currentRadius - 1, 0, dt, fh, flip);
          rowPoplar(world, setLeaf, rng, pos, clamp(currentRadius - 2, 1, 2), -1, dt, fh, flip);
        };
        break;
      }
      default:
        throw new Error('foliage placer ' + type);
    }

    // Wrapper matching FoliagePlacer.createFoliage(..): sample offset first.
    base.createFoliage = (world, setLeaf, isSet, rng, treeHeight, att, foliageHeight, leafRadius) => {
      isSetRef.current = isSet;
      const off = api.sampleIntProvider(offsetP, rng);
      base.create(world, setLeaf, rng, treeHeight, att, foliageHeight, leafRadius, off);
    };
    return base;
  }

  // set of currently placed foliage positions, used by hanging-leaf rows
  const isSetRef = { current: () => false };

  function placeLeaf(world, setLeaf, rng, p) {
    const s = stateAt(world, p);
    // valueOfState263 returns the property value as a string ('true'/'false'),
    // so !!value would make every non-persistent leaf look persistent and the
    // tree would refuse to write into an existing canopy.
    const persistent = String(api.valueOfState(s, 'persistent')) === 'true';
    if (persistent || !validTreePos(world, p)) return false;
    let st = api.stateFromProvider(tree.foliageProvider, world, rng, p, stateFor);
    if (st == null) return false;
    const props = api.properties263((api.blockForState(st) || {}).name) || [];
    if (props.some((q) => q.name === 'waterlogged')) {
      const fluidWater = api.fluidNameAtState(stateAt(world, p)) === 'water';
      st = api.withProperty(st, 'waterlogged', fluidWater ? 'true' : 'false');
    }
    setLeaf(p, st);
    return true;
  }

  // ---- feature sizes ---------------------------------------------------
  function makeSize(cfg) {
    const type = String(cfg.type).replace(/^minecraft:/, '');
    if (type === 'two_layers_feature_size') {
      const limit = cfg.limit ?? 1, lower = cfg.lower_size ?? 0, upper = cfg.upper_size ?? 1;
      return { minClipped: cfg.min_clipped_height, get: (treeHeight, yo) => (yo < limit ? lower : upper) };
    }
    if (type === 'three_layers_feature_size') {
      const limit = cfg.limit ?? 1, upperLimit = cfg.upper_limit ?? 1;
      const lower = cfg.lower_size ?? 0, middle = cfg.middle_size ?? 1, upper = cfg.upper_size ?? 1;
      return {
        minClipped: cfg.min_clipped_height,
        get: (treeHeight, yo) => (yo < limit ? lower : (yo >= treeHeight - upperLimit ? upper : middle)),
      };
    }
    throw new Error('feature size ' + type);
  }

  // ---- decorators ------------------------------------------------------
  function makeDecorator(cfg) {
    const type = String(cfg.type).replace(/^minecraft:/, '');
    switch (type) {
      case 'beehive': return { place(ctx, world, rng) { beehiveDecorator(ctx, world, rng, cfg.probability); } };
      case 'place_on_ground': return { place(ctx, world, rng) { placeOnGround(ctx, world, rng, cfg); } };
      case 'cocoa': return { place(ctx, world, rng) { cocoa(ctx, world, rng, cfg.probability); } };
      case 'trunk_vine': return { place(ctx, world, rng) { trunkVine(ctx, world, rng); } };
      case 'leave_vine': return { place(ctx, world, rng) { leaveVine(ctx, world, rng, cfg.probability); } };
      case 'attached_to_leaves': return { place(ctx, world, rng) { attachedToLeaves(ctx, world, rng, cfg); } };
      case 'alter_ground': return { place(ctx, world, rng) { alterGround(ctx, world, rng, cfg.provider); } };
      default: return { place() {} };
    }
  }

  function lowestTrunkOrRoot(ctx) {
    const { logs, roots } = ctx;
    if (roots.length === 0) return logs.slice();
    if (logs.length > 0 && roots[0].y === logs[0].y) return logs.concat(roots);
    return roots.slice();
  }

  function beehiveDecorator(ctx, world, rng, probability) {
    const logs = ctx.logs, leaves = ctx.leaves;
    if (logs.length === 0) return;
    if (rng.nextFloat() >= probability) return;
    const hiveY = leaves.length > 0
      ? Math.max(leaves[0].y - 1, logs[0].y + 1)
      : Math.min(logs[0].y + 1 + rng.nextInt(3), logs[logs.length - 1].y);
    const spawnDirs = HORIZONTAL.filter((d) => !samePos(d, OPPOSITE(SOUTH)));
    let hivePlacements = [];
    for (const p of logs) {
      if (p.y !== hiveY) continue;
      for (const d of spawnDirs) hivePlacements.push(rel(p, d));
    }
    if (hivePlacements.length === 0) return;
    shuffle(hivePlacements, rng);
    const hivePos = hivePlacements.find((p) => isAir(world, p) && isAir(world, rel(p, SOUTH)));
    if (!hivePos) return;
    setBlockDeco(ctx, hivePos, api.stateWith('bee_nest', { facing: 'south' }));
    const numBees = 2 + rng.nextInt(2);
    for (let i = 0; i < numBees; i++) rng.nextInt(599);
  }

  function placeOnGround(ctx, world, rng, cfg) {
    const tries = cfg.tries ?? 128, radius = cfg.radius ?? 2, height = cfg.height ?? 1;
    const positions = lowestTrunkOrRoot(ctx);
    if (positions.length === 0) return;
    let minY = positions[0].y, minX = positions[0].x, maxX = positions[0].x;
    let minZ = positions[0].z, maxZ = positions[0].z;
    for (const p of positions) {
      if (p.y !== minY) continue;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const bb = { minX: minX - radius, maxX: maxX + radius, minY: minY - height, maxY: minY + height, minZ: minZ - radius, maxZ: maxZ + radius };
    for (let i = 0; i < tries; i++) {
      const p = P(
        rng.nextInt(bb.maxX - bb.minX + 1) + bb.minX,
        rng.nextInt(bb.maxY - bb.minY + 1) + bb.minY,
        rng.nextInt(bb.maxZ - bb.minZ + 1) + bb.minZ);
      const abovePos = above(p);
      const aboveState = stateAt(world, abovePos);
      const aboveOk = api.isAir(aboveState) || (api.blockForState(aboveState) || {}).name === 'vine';
      const solidRender = api.isSolidRender ? api.isSolidRender(stateAt(world, p))
        : (api.blockForState(stateAt(world, p)) || {}).boundingBox === 'block';
      if (aboveOk && solidRender && world.heightAt(p.x, p.z, 'MOTION_BLOCKING_NO_LEAVES') <= abovePos.y) {
        const st = api.stateFromProvider(cfg.block_state_provider, world, rng, abovePos, stateFor);
        if (st != null) setBlockDeco(ctx, abovePos, st);
      }
    }
  }

  function cocoa(ctx, world, rng, probability) {
    if (rng.nextFloat() >= probability) return;
    if (ctx.logs.length === 0) return;
    const treeY = ctx.logs[0].y;
    for (const p of ctx.logs) {
      if (p.y - treeY > 2) continue;
      for (const d of HORIZONTAL) {
        const opp = OPPOSITE(d);
        const cocoaPos = offset(p, opp.x, 0, opp.z);
        if (!(rng.nextFloat() <= 0.25) || !isAir(world, cocoaPos)) continue;
        const age = rng.nextInt(3);
        setBlockDeco(ctx, cocoaPos, api.stateWith('cocoa', { age: String(age), facing: dirName(d) }));
      }
    }
  }

  function trunkVine(ctx, world, rng) {
    for (const p of ctx.logs) {
      if (rng.nextInt(3) > 0 && isAir(world, rel(p, WEST))) placeVine(ctx, rel(p, WEST), 'east');
      if (rng.nextInt(3) > 0 && isAir(world, rel(p, EAST))) placeVine(ctx, rel(p, EAST), 'west');
      if (rng.nextInt(3) > 0 && isAir(world, rel(p, NORTH))) placeVine(ctx, rel(p, NORTH), 'south');
      if (rng.nextInt(3) > 0 && isAir(world, rel(p, SOUTH))) placeVine(ctx, rel(p, SOUTH), 'north');
    }
  }

  function leaveVine(ctx, world, rng, probability) {
    for (const p of ctx.leaves) {
      if (rng.nextFloat() < probability && isAir(world, rel(p, WEST))) addHangingVine(ctx, world, rel(p, WEST), 'east');
      if (rng.nextFloat() < probability && isAir(world, rel(p, EAST))) addHangingVine(ctx, world, rel(p, EAST), 'west');
      if (rng.nextFloat() < probability && isAir(world, rel(p, NORTH))) addHangingVine(ctx, world, rel(p, NORTH), 'south');
      if (rng.nextFloat() < probability && isAir(world, rel(p, SOUTH))) addHangingVine(ctx, world, rel(p, SOUTH), 'north');
    }
  }

  function addHangingVine(ctx, world, p, dir) {
    let pos = p;
    placeVine(ctx, pos, dir);
    pos = below(pos);
    for (let maxDir = 4; isAir(world, pos) && maxDir > 0; maxDir--) {
      placeVine(ctx, pos, dir);
      pos = below(pos);
    }
  }

  function attachedToLeaves(ctx, world, rng, cfg) {
    const probability = cfg.probability;
    const exXZ = cfg.exclusion_radius_xz | 0;
    const exY = cfg.exclusion_radius_y | 0;
    const required = cfg.required_empty_blocks | 0;
    const dirs = (cfg.directions || []).map(parseDir);
    const blacklist = new Set();
    for (const leafPos of shuffledCopy(ctx.leaves, rng)) {
      const direction = dirs[rng.nextInt(dirs.length)];
      const placementPos = rel(leafPos, direction);
      if (blacklist.has(keyOf(placementPos))) continue;
      if (!(rng.nextFloat() < probability)) continue;
      let ok = true;
      for (let i = 1; i <= required; i++) {
        if (isAir(world, rel(leafPos, direction, i))) continue;
        ok = false; break;
      }
      if (!ok) continue;
      for (let dx = -exXZ; dx <= exXZ; dx++) {
        for (let dy = -exY; dy <= exY; dy++) {
          for (let dz = -exXZ; dz <= exXZ; dz++) {
            blacklist.add(keyOf(offset(placementPos, dx, dy, dz)));
          }
        }
      }
      const st = api.stateFromProvider(cfg.block_provider, world, rng, placementPos, stateFor);
      if (st != null) setBlockDeco(ctx, placementPos, st);
    }
  }

  function alterGround(ctx, world, rng, provider) {
    const positions = lowestTrunkOrRoot(ctx);
    if (positions.length === 0) return;
    const minY = positions[0].y;
    const placeBlockAt = (p) => {
      for (let dy = 2; dy >= -3; dy--) {
        const cursor = above(p, dy);
        const replaceWith = api.stateFromProvider(provider, world, rng, cursor, stateFor);
        if (replaceWith != null) { setBlockDeco(ctx, cursor, replaceWith); break; }
        if (!isAir(world, cursor) && dy < 0) break;
      }
    };
    const placeCircle = (p) => {
      for (let xx = -2; xx <= 2; xx++) {
        for (let zz = -2; zz <= 2; zz++) {
          if (Math.abs(xx) === 2 && Math.abs(zz) === 2) continue;
          placeBlockAt(offset(p, xx, 0, zz));
        }
      }
    };
    for (const p of positions) {
      if (p.y !== minY) continue;
      placeCircle(offset(p, -1, 0, -1));
      placeCircle(offset(p, 2, 0, -1));
      placeCircle(offset(p, -1, 0, 2));
      placeCircle(offset(p, 2, 0, 2));
      for (let i = 0; i < 5; i++) {
        const placement = rng.nextInt(64);
        const xx = placement % 8;
        const zz = Math.floor(placement / 8);
        if (xx !== 0 && xx !== 7 && zz !== 0 && zz !== 7) continue;
        placeCircle(offset(p, -3 + xx, 0, -3 + zz));
      }
    }
  }

  function placeVine(ctx, p, prop) {
    setBlockDeco(ctx, p, api.stateWith('vine', { [prop]: 'true' }));
  }

  function setBlockDeco(ctx, p, st) {
    ctx.decorations.push(p);
    ctx.decorationKeys.add(keyOf(p));
    write(ctx, p, st);
  }

  function write(ctx, p, st) {
    ctx.world.setState(p.x, p.y, p.z, st);
    if (ctx.onPlace) ctx.onPlace(ctx.featureId, p.x, p.y, p.z, st, null, ctx.decorChunk);
  }

  // ---- leaf distance post pass (TreeFeature.updateLeaves) --------------
  // Vanilla keeps seven HashSet<BlockPos> buckets and pops them with the
  // HashSet iterator (hash-table order). Iteration order is observable
  // because a position can sit in several buckets; emulate java.util.HashSet.
  const bucketHash = (p) => ((p.y + p.z * 31) * 31 + p.x) | 0;
  const newBucket = () => ({ map: new Map(), cap: 16 });
  const bucketAdd = (set, p) => {
    const k = keyOf(p);
    if (set.map.has(k)) return;
    set.map.set(k, p);
    if (set.map.size > set.cap * 0.75) set.cap *= 2;
  };
  const bucketIterationOrder = (set) => {
    const byBucket = new Map();
    for (const [k, p] of set.map) {
      const h = bucketHash(p);
      const b = (h ^ (h >>> 16)) & (set.cap - 1);
      let list = byBucket.get(b);
      if (!list) byBucket.set(b, (list = []));
      list.push(k);
    }
    const out = [];
    for (const b of [...byBucket.keys()].sort((a, c) => a - c)) out.push(...byBucket.get(b));
    return out;
  };

  function updateLeaves(world, bounds, logs, decorations, roots) {
    const sx = bounds.maxX - bounds.minX + 1;
    const sy = bounds.maxY - bounds.minY + 1;
    const sz = bounds.maxZ - bounds.minZ + 1;
    if (sx <= 0 || sy <= 0 || sz <= 0) return;
    const shape = new Uint8Array(sx * sy * sz);
    const idx = (x, y, z) => (x - bounds.minX) + (z - bounds.minZ) * sx + (y - bounds.minY) * sx * sz;
    const inside = (p) => p.x >= bounds.minX && p.x <= bounds.maxX && p.y >= bounds.minY && p.y <= bounds.maxY && p.z >= bounds.minZ && p.z <= bounds.maxZ;
    for (const p of decorations.concat(roots)) if (inside(p)) shape[idx(p.x, p.y, p.z)] = 1;
    const toCheck = [newBucket(), newBucket(), newBucket(), newBucket(), newBucket(), newBucket(), newBucket()];
    let smallest = 0;
    for (const p of logs) bucketAdd(toCheck[0], p);
    for (;;) {
      while (smallest < 7 && toCheck[smallest].map.size === 0) smallest++;
      if (smallest >= 7) break;
      const order = bucketIterationOrder(toCheck[smallest]);
      let p = null;
      for (const k of order) {
        const candidate = toCheck[smallest].map.get(k);
        if (!candidate) continue;
        toCheck[smallest].map.delete(k);
        p = candidate;
        break;
      }
      if (!p) continue;
      if (!inside(p)) continue;
      if (smallest !== 0) {
        const st = world.stateAt(p.x, p.y, p.z);
        const b = api.blockForState(st);
        if (b && (api.properties263(b.name) || []).some((q) => q.name === 'distance')) {
          world.setState(p.x, p.y, p.z, api.withProperty(st, 'distance', String(smallest)));
        }
      }
      shape[idx(p.x, p.y, p.z)] = 1;
      for (const d of ALL_DIRECTIONS) {
        const np = rel(p, d);
        if (!inside(np)) continue;
        if (shape[idx(np.x, np.y, np.z)]) continue;
        const dist = optionalDistance(world, np);
        if (dist == null) continue;
        const newDistance = Math.min(dist, smallest + 1);
        if (newDistance >= 7) continue;
        bucketAdd(toCheck[newDistance], np);
        smallest = Math.min(smallest, newDistance);
      }
    }
  }

  function parseDir(d) {
    const name = typeof d === 'string' ? d.replace(/^minecraft:/, '') : d;
    switch (name) {
      case 'down': return DOWN;
      case 'up': return UP;
      case 'north': return NORTH;
      case 'south': return SOUTH;
      case 'west': return WEST;
      case 'east': return EAST;
      default: return DOWN;
    }
  }

  function dirName(d) {
    if (d === NORTH) return 'north';
    if (d === SOUTH) return 'south';
    if (d === WEST) return 'west';
    return 'east';
  }

  // ---- TreeFeature -----------------------------------------------------
  const size = makeSize(config.minimum_size);
  const decorators = (config.decorators || []).map(makeDecorator);

  return {
    place(ctx0, rng, origin) {
      const world = ctx0.world;
      const trunkPlacer = makeTrunk(config.trunk_placer);
      const foliagePlacer = makeFoliage(config.foliage_placer);
      const ctx = {
        world, rng, origin,
        logs: [], leaves: [], roots: [], decorations: [],
        decorationKeys: new Set(),
        onPlace: ctx0.onPlace, featureId: ctx0.featureId, decorChunk: ctx0.decorChunk,
      };
      const logKeys = new Set();
      const leafKeys = new Set();

      const trunkSetter = (p, st) => {
        const k = keyOf(p);
        if (!logKeys.has(k)) { logKeys.add(k); ctx.logs.push(p); }
        write(ctx, p, st);
      };
      const leafSetter = (p, st) => {
        const k = keyOf(p);
        if (!leafKeys.has(k)) { leafKeys.add(k); ctx.leaves.push(p); }
        write(ctx, p, st);
      };

      const treeHeight = trunkPlacer.getTreeHeight(rng);
      const foliageHeight = foliagePlacer.foliageHeight(rng, treeHeight, tree);
      const trunkHeight = treeHeight - foliageHeight;
      const leafRadius = foliagePlacer.foliageRadius(rng, trunkHeight);
      const trunkOrigin = origin;
      const minY = Math.min(origin.y, trunkOrigin.y);
      const maxY = Math.max(origin.y, trunkOrigin.y) + treeHeight + 1;
      const maxWorldY = world.minY + world.height - 1;
      if (minY < world.minY + 1 || maxY > maxWorldY + 1) { return false; }

      const getMaxFreeTreeHeight = () => {
        for (let y = 0; y <= treeHeight + 1; y++) {
          const r = size.get(treeHeight, y);
          for (let x = -r; x <= r; x++) {
            for (let z = -r; z <= r; z++) {
              const p = offset(trunkOrigin, x, y, z);
              if (isFree(world, p) && (tree.ignoreVines || !isVineAt(world, p))) continue;
              return y - 2;
            }
          }
        }
        return treeHeight;
      };
      const clippedTreeHeight = getMaxFreeTreeHeight();
      if (clippedTreeHeight < treeHeight && (size.minClipped == null || clippedTreeHeight < size.minClipped)) { return false; }

      const attachments = trunkPlacer.placeTrunk(world, trunkSetter, rng, clippedTreeHeight, trunkOrigin);
      const isSet = (p) => leafKeys.has(keyOf(p));
      for (const att of attachments) {
        foliagePlacer.createFoliage(world, leafSetter, isSet, rng, clippedTreeHeight, att, foliageHeight, leafRadius);
      }
      if (ctx.logs.length === 0 && ctx.leaves.length === 0) { return false; }

      // TreeFeature.updateLeaves consumes the original trunks HashSet (hash
      // iteration order), not the decorator context's Y-sorted copy.
      const leafLogs = api.javaHashSetOrder(ctx.logs);
      if (decorators.length > 0) {
        // TreeDecorator.Context copies each set in HashSet iteration order and
        // then stable-sorts by Y (Comparator.comparingInt(Vec3i::getY)).
        const byY = (list) => list.slice().sort((a, b) => a.y - b.y);
        ctx.logs = byY(api.javaHashSetOrder(ctx.logs));
        ctx.leaves = byY(api.javaHashSetOrder(ctx.leaves));
        ctx.roots = byY(api.javaHashSetOrder(ctx.roots));
        for (const dec of decorators) dec.place(ctx, world, rng);
      }
      const all = ctx.logs.concat(ctx.leaves, ctx.roots, ctx.decorations);
      if (all.length === 0) return false;
      let bb = { minX: all[0].x, maxX: all[0].x, minY: all[0].y, maxY: all[0].y, minZ: all[0].z, maxZ: all[0].z };
      for (const p of all) {
        if (p.x < bb.minX) bb.minX = p.x;
        if (p.x > bb.maxX) bb.maxX = p.x;
        if (p.y < bb.minY) bb.minY = p.y;
        if (p.y > bb.maxY) bb.maxY = p.y;
        if (p.z < bb.minZ) bb.minZ = p.z;
        if (p.z > bb.maxZ) bb.maxZ = p.z;
      }
      updateLeaves(world, bb, leafLogs, ctx.decorations, ctx.roots);
      return true;
    },
  };
}
