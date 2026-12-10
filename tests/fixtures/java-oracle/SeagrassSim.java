import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;

import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.util.valueproviders.TrapezoidInt;

/**
 * Simulate the seagrass_river placement chain against the captured oracle chunk
 * (blocks + biome cells) so the JS port's candidate stream can be compared
 * without a live world. Prints positions that pass heightmap/predicate/biome.
 */
public class SeagrassSim {
  static final int MIN_Y = -64, HEIGHT = 384, SECTIONS = 24;
  static short[][] states; // [section][4096]
  static byte[][] biomes;  // [section][64]
  static final int RIVER_BIOME = Integer.getInteger("river", 42);

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    loadNames(Paths.get("tests/fixtures/263-state-names.tsv"));
    load(Paths.get("tests/fixtures/263-oracle-seed42.bin"));
    long seed = Long.getLong("seed", 42L);
    int chunkX = Integer.getInteger("cx", 0), chunkZ = Integer.getInteger("cz", 0);
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(0L));
    long deco = r.setDecorationSeed(seed, chunkX, chunkZ);
    r.setFeatureSeed(deco, Integer.getInteger("index", 93), Integer.getInteger("step", 9));
    int bx = r.nextInt(16), bz = r.nextInt(16);
    TrapezoidInt tx = TrapezoidInt.of(-7, 7, 0), ty = TrapezoidInt.of(0, 0, 0);
    int accepted = 0;
    for (int i = 0; i < 48; i++) {
      int x = bx + tx.sample(r);
      int y0 = ty.sample(r);
      int z = bz + tx.sample(r);
      int h = oceanFloor(x, z);
      int y = h + y0;
      if (y <= MIN_Y) continue;
      String b = name(x, y, z);
      boolean bio = riverBiome(x, y, z);
      if (Boolean.getBoolean("verbose")) System.out.println("cand " + (chunkX * 16 + x) + " " + y + " " + (chunkZ * 16 + z) + " " + b + " biome=" + bio);
      if (!"water".equals(b)) continue;
      if (!bio) continue;
      System.out.println("accept " + (chunkX * 16 + x) + " " + y + " " + (chunkZ * 16 + z));
      accepted++;
      r.nextInt(100); // weighted selector
    }
    System.out.println("accepted=" + accepted);
  }

  static void loadNames(Path p) throws IOException {
    for (String line : Files.readAllLines(p)) {
      int sp = line.indexOf(' ');
      if (sp < 0) continue;
      NAMES.put(Integer.parseInt(line.substring(0, sp)), line.substring(sp + 1));
    }
  }

  static void load(Path p) throws IOException {
    ByteBuffer buf = ByteBuffer.wrap(Files.readAllBytes(p)).order(ByteOrder.LITTLE_ENDIAN);
    buf.position(8);
    int chunks = buf.getInt();
    for (int c = 0; c < chunks; c++) {
      int x = buf.getInt(), z = buf.getInt();
      short[][] st = new short[SECTIONS][];
      byte[][] bi = new byte[SECTIONS][];
      for (int s = 0; s < SECTIONS; s++) {
        buf.getShort(); buf.getShort();
        short[] arr = new short[4096];
        for (int i = 0; i < 4096; i++) arr[i] = buf.getShort();
        byte[] bm = new byte[64];
        buf.get(bm);
        st[s] = arr; bi[s] = bm;
      }
      if (x == 0 && z == 0) { states = st; biomes = bi; }
    }
  }

  static short id(int x, int y, int z) {
    int yi = y - MIN_Y;
    if (yi < 0 || yi >= HEIGHT) return 0;
    return states[yi >> 4][(x & 15) | ((z & 15) << 4) | ((yi & 15) << 8)];
  }

  // state ids from the capture: 0 = air. Treat water ids as non-motion.
  static boolean water(int s) { return NAME(s).equals("water"); }
  static final Map<Integer, String> NAMES = new HashMap<>();
  static String NAME(int s) { return NAMES.getOrDefault(s, ""); }

  static String name(int x, int y, int z) {
    String n = NAME(id(x, y, z));
    return n.isEmpty() ? "?" : n;
  }

  static int oceanFloor(int x, int z) {
    for (int y = 319; y >= MIN_Y; y--) {
      short s = id(x, y, z);
      if (s == 0) continue;
      String n = NAME(s);
      if (n.equals("water") || n.equals("seagrass") || n.equals("tall_seagrass") || n.equals("kelp") || n.equals("kelp_plant")) continue;
      return y + 1;
    }
    return MIN_Y;
  }

  static boolean riverBiome(int x, int y, int z) {
    int yi = y - MIN_Y;
    int sec = yi >> 4;
    int qy = (yi >> 2) & 3, qz = (z & 15) >> 2, qx = (x & 15) >> 2;
    return (biomes[sec][qy * 16 + qz * 4 + qx] & 0xFF) == RIVER_BIOME;
  }
}
