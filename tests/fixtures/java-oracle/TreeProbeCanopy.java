import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.mojang.serialization.JsonOps;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.resources.RegistryOps;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.WorldGenLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.LeavesBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.world.level.levelgen.feature.Feature;

/**
 * TreeProbe with a pre-filled canopy.
 *
 * Flat probe world (stone below 64, grass at 64, air above) plus an optional
 * solid slab of dark_oak_leaves[persistent=false,distance=7] covering
 * [-r..r] in x/z and [y0..y1] in y around the origin. The tree is then placed
 * with the real Feature codec, exactly like TreeProbe, and every block (prefill
 * included) is dumped so a diff against the port shows what the tree changed.
 *
 * Usage: TreeProbeCanopy <feature.json> <seed> <x> <y> <z> <y0> <y1> <r> [leafDistance] [persistent]
 *        y1 < y0 means "no canopy" (control run).
 *        leafDistance defaults to 7 (the foliage provider's own state, so
 *        foliage written over the canopy is invisible in the final dump).
 *        Pass 1 to make every foliage write visible.
 */
public class TreeProbeCanopy {
  static final Map<Long, BlockState> blocks = new HashMap<>();
  static BlockState STONE;
  static BlockState GRASS;
  static BlockState AIR;
  static int prefill = 0;
  static final java.util.Set<Long> written = new java.util.TreeSet<>();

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
    HolderLookup.Provider access = net.minecraft.data.registries.VanillaRegistries.createWorldLookup();
    RegistryOps<JsonElement> ops = RegistryOps.create(JsonOps.INSTANCE, access);
    String file = args[0];
    long seed = Long.parseLong(args[1]);
    int ox = Integer.parseInt(args[2]);
    int oy = Integer.parseInt(args[3]);
    int oz = Integer.parseInt(args[4]);
    int y0 = Integer.parseInt(args[5]);
    int y1 = Integer.parseInt(args[6]);
    int r = Integer.parseInt(args[7]);
    int leafDistance = args.length > 8 ? Integer.parseInt(args[8]) : 7;
    boolean leafPersistent = args.length > 9 && Boolean.parseBoolean(args[9]);

    BlockState leaf = Blocks.DARK_OAK_LEAVES.defaultBlockState()
        .setValue(LeavesBlock.DISTANCE, leafDistance)
        .setValue(LeavesBlock.PERSISTENT, leafPersistent);
    if (y1 >= y0) {
      for (int dx = -r; dx <= r; dx++) {
        for (int dz = -r; dz <= r; dz++) {
          for (int y = y0; y <= y1; y++) {
            if (y <= 64) continue; // keep the ground column intact
            blocks.put(key(ox + dx, y, oz + dz), leaf);
            prefill++;
          }
        }
      }
    }

    JsonElement json = JsonParser.parseString(Files.readString(Path.of(file)));
    Feature feature = Feature.DIRECT_CODEC.parse(ops, json).getOrThrow();
    WorldgenRandom rng = new WorldgenRandom(new XoroshiroRandomSource(seed));
    InvocationHandler handler = (proxy, method, margs) -> {
      String name = method.getName();
      switch (name) {
        case "getBlockState": {
          BlockPos p = (BlockPos) margs[0];
          return get(p.getX(), p.getY(), p.getZ());
        }
        case "setBlock": {
          BlockPos p = (BlockPos) margs[0];
          blocks.put(key(p.getX(), p.getY(), p.getZ()), (BlockState) margs[1]);
          written.add(key(p.getX(), p.getY(), p.getZ()));
          return true;
        }
        case "isStateAtPosition": {
          BlockPos p = (BlockPos) margs[0];
          return ((Predicate<BlockState>) margs[1]).test(get(p.getX(), p.getY(), p.getZ()));
        }
        case "getFluidState": {
          BlockPos p = (BlockPos) margs[0];
          return get(p.getX(), p.getY(), p.getZ()).getFluidState();
        }
        case "getHeight": {
          if (margs != null && margs.length == 2) return 65;
          return 384;
        }
        case "getHeightmapPos": {
          BlockPos p = (BlockPos) margs[1];
          return new BlockPos(p.getX(), 65, p.getZ());
        }
        case "getSeed": return 42L;
        case "getMinY": return -64;
        case "getMaxY": return 319;
        case "getMinBuildHeight": return -64;
        case "getMaxBuildHeight": return 320;
        case "isOutsideBuildHeight": return false;
        case "scheduleTick": return null;
        case "getRandom": return rng;
        case "isClientSide": return false;
        case "toString": return "TreeProbeCanopyLevel";
        case "hashCode": return System.identityHashCode(proxy);
        case "equals": return proxy == margs[0];
        default:
          break;
      }
      Class<?> rt = method.getReturnType();
      if (rt == boolean.class) return false;
      if (rt == int.class) return 0;
      if (rt == long.class) return 0L;
      if (rt == float.class) return 0f;
      if (rt == double.class) return 0d;
      if (rt == void.class) return null;
      if (rt == short.class) return (short) 0;
      if (rt == byte.class) return (byte) 0;
      if (rt == char.class) return (char) 0;
      return null;
    };
    WorldGenLevel level = (WorldGenLevel) Proxy.newProxyInstance(
        TreeProbeCanopy.class.getClassLoader(), new Class<?>[] { WorldGenLevel.class }, handler);
    boolean ok = feature.place(level, null, rng, new BlockPos(ox, oy, oz));
    List<String> out = new ArrayList<>();
    for (Map.Entry<Long, BlockState> e : blocks.entrySet()) {
      long k = e.getKey();
      int x = (int) (k >> 38);
      int z = (int) ((k >> 12) & 0x3FFFFFF);
      int y = (int) (k & 0xFFF);
      if (x >= 0x2000000) x -= 0x4000000;
      if (z >= 0x2000000) z -= 0x4000000;
      if (y >= 0x800) y -= 0x1000;
      out.add(x + "," + y + "," + z + "=" + Block.getId(e.getValue()));
    }
    out.sort(null);
    System.out.println("leafId=" + Block.getId(leaf));
    System.out.println("prefill=" + prefill);
    System.out.println("ok=" + ok + " draws=" + rng.getCount() + " n=" + out.size());
    for (String s : out) System.out.println(s);
    // Cells the feature actually wrote (setBlock calls), even when the written
    // state equals the pre-filled one: foliage placed over leaves leaves the
    // final state unchanged, so the final-state diff alone cannot see it.
    List<String> writes = new ArrayList<>();
    for (long k : written) {
      int x = (int) (k >> 38);
      int z = (int) ((k >> 12) & 0x3FFFFFF);
      int y = (int) (k & 0xFFF);
      if (x >= 0x2000000) x -= 0x4000000;
      if (z >= 0x2000000) z -= 0x4000000;
      if (y >= 0x800) y -= 0x1000;
      writes.add("W " + x + "," + y + "," + z);
    }
    for (String s : writes) System.out.println(s);
  }
}
