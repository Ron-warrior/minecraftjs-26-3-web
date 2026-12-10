import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.mojang.serialization.JsonOps;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Predicate;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.resources.RegistryOps;
import net.minecraft.server.Bootstrap;
import net.minecraft.tags.BlockTags;
import net.minecraft.world.level.WorldGenLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.LeavesBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.world.level.levelgen.feature.Feature;
import net.minecraft.world.level.levelgen.feature.TreeFeature;

/**
 * Why does the jar refuse a tree whose trunk path is under a filled canopy?
 * Reimplements TreeFeature.doPlace's getMaxFreeTreeHeight scan with the REAL
 * FeatureSize and TrunkPlacer from the parsed feature, on the same mock world
 * as TreeProbeCanopy, and reports exactly which position blocks the tree.
 *
 * Usage: TreeFreeSpaceProbe <feature.json> <seed> <x> <y> <z> <y0> <y1> <r>
 */
public class TreeFreeSpaceProbe {
  static final Map<Long, BlockState> blocks = new HashMap<>();
  static BlockState STONE, GRASS, AIR, LEAF;

  static long key(int x, int y, int z) {
    return ((long) (x & 0x3FFFFFF) << 38) | ((long) (z & 0x3FFFFFF) << 12) | (y & 0xFFF);
  }

  static BlockState get(int x, int y, int z) {
    BlockState s = blocks.get(key(x, y, z));
    if (s != null) return s;
    if (y < 64) return STONE;
    if (y == 64) return GRASS;
    return AIR;
  }

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    TagBinder.bindBlockTags(Path.of("tests/fixtures/263-data/data/minecraft/tags/block"));
    STONE = Blocks.STONE.defaultBlockState();
    GRASS = Blocks.GRASS_BLOCK.defaultBlockState();
    AIR = Blocks.AIR.defaultBlockState();
    LEAF = Blocks.DARK_OAK_LEAVES.defaultBlockState().setValue(LeavesBlock.DISTANCE, 7).setValue(LeavesBlock.PERSISTENT, false);

    HolderLookup.Provider access = net.minecraft.data.registries.VanillaRegistries.createWorldLookup();
    RegistryOps<JsonElement> ops = RegistryOps.create(JsonOps.INSTANCE, access);
    String file = args[0];
    long seed = Long.parseLong(args[1]);
    int ox = Integer.parseInt(args[2]), oy = Integer.parseInt(args[3]), oz = Integer.parseInt(args[4]);
    int y0 = Integer.parseInt(args[5]), y1 = Integer.parseInt(args[6]), r = Integer.parseInt(args[7]);

    if (y1 >= y0) {
      for (int dx = -r; dx <= r; dx++)
        for (int dz = -r; dz <= r; dz++)
          for (int y = y0; y <= y1; y++) {
            if (y <= 64) continue;
            blocks.put(key(ox + dx, y, oz + dz), LEAF);
          }
    }

    JsonElement json = JsonParser.parseString(Files.readString(Path.of(file)));
    Feature parsed = Feature.DIRECT_CODEC.parse(ops, json).getOrThrow();
    TreeFeature feature = (TreeFeature) parsed;

    System.out.println("LEAF in LEAVES tag = " + LEAF.is(BlockTags.LEAVES));
    System.out.println("LEAF in REPLACEABLE_BY_TREES = " + LEAF.is(BlockTags.REPLACEABLE_BY_TREES));
    System.out.println("LEAF in LOGS tag = " + LEAF.is(BlockTags.LOGS));

    WorldgenRandom rng = new WorldgenRandom(new XoroshiroRandomSource(seed));
    int treeHeight = feature.trunkPlacer().getTreeHeight(rng);
    int foliageHeight = feature.foliagePlacer().foliageHeight(rng, treeHeight, feature);
    System.out.println("treeHeight=" + treeHeight + " foliageHeight=" + foliageHeight
        + " trunkHeight=" + (treeHeight - foliageHeight) + " draws=" + rng.getCount());

    InvocationHandler handler = (proxy, method, margs) -> {
      switch (method.getName()) {
        case "getBlockState": {
          BlockPos p = (BlockPos) margs[0];
          return get(p.getX(), p.getY(), p.getZ());
        }
        case "isStateAtPosition": {
          BlockPos p = (BlockPos) margs[0];
          return ((Predicate<BlockState>) margs[1]).test(get(p.getX(), p.getY(), p.getZ()));
        }
        case "getFluidState": {
          BlockPos p = (BlockPos) margs[0];
          return get(p.getX(), p.getY(), p.getZ()).getFluidState();
        }
        case "getMinY": return -64;
        case "getMaxY": return 319;
        case "getHeight": return 384;
        case "getMinBuildHeight": return -64;
        case "getMaxBuildHeight": return 320;
        case "getSeed": return 42L;
        case "isOutsideBuildHeight": return false;
        case "getRandom": return rng;
        case "isClientSide": return false;
        case "toString": return "FreeSpaceProbe";
        case "hashCode": return System.identityHashCode(proxy);
        case "equals": return proxy == margs[0];
        default: break;
      }
      Class<?> rt = method.getReturnType();
      if (rt == boolean.class) return false;
      if (rt == int.class) return 0;
      if (rt == long.class) return 0L;
      if (rt == float.class) return 0f;
      if (rt == double.class) return 0d;
      if (rt == void.class) return null;
      return null;
    };
    WorldGenLevel level = (WorldGenLevel) Proxy.newProxyInstance(
        TreeFreeSpaceProbe.class.getClassLoader(), new Class<?>[] { WorldGenLevel.class }, handler);

    BlockPos origin = new BlockPos(ox, oy, oz);
    int clipped = treeHeight;
    String blocker = "none";
    outer:
    for (int y = 0; y <= treeHeight + 1; y++) {
      int size = feature.minimumSize().getSizeAtHeight(treeHeight, y);
      for (int dx = -size; dx <= size; dx++) {
        for (int dz = -size; dz <= size; dz++) {
          BlockPos p = origin.offset(dx, y, dz);
          // TrunkPlacer.isFree: validTreePos || LOGS
          boolean free = p.getY() >= 0 && (get(p.getX(), p.getY(), p.getZ()).isAir()
              || get(p.getX(), p.getY(), p.getZ()).is(BlockTags.REPLACEABLE_BY_TREES)
              || get(p.getX(), p.getY(), p.getZ()).is(BlockTags.LOGS));
          boolean vine = get(p.getX(), p.getY(), p.getZ()).is(Blocks.VINE);
          if (free && (feature.ignoreVines() || !vine)) continue;
          clipped = y - 2;
          blocker = p.getX() + "," + p.getY() + "," + p.getZ() + " " + Block.getId(get(p.getX(), p.getY(), p.getZ()))
              + " (size=" + size + ")";
          break outer;
        }
      }
    }
    System.out.println("minClippedHeight=" + feature.minimumSize().minClippedHeight()
        + " clipped=" + clipped + " reject=" + (clipped < treeHeight && !(clipped >= feature.minimumSize().minClippedHeight().orElse(0)))
        + " blocker=" + blocker);
  }
}
