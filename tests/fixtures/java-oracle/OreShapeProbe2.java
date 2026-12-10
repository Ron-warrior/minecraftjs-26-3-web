import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.util.Mth;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;

public class OreShapeProbe2 {
  static final int SIZE = 64;
  static TreeSet<Long> placed = new TreeSet<>();
  static long hash = 1469598103934665603L;
  static void add(int x, int y, int z) {
    long k = ((long)(x & 0x3FFFFFF) << 38) | ((long)(z & 0x3FFFFFF) << 12) | (long)(y & 0xFFF);
    placed.add(k);
    hash ^= k; hash *= 1099511628211L;
  }
  static int floor(double d) { int i = (int)d; return d < (double)i ? i - 1 : i; }
  static boolean doPlace(WorldgenRandom random, int ox, int oy, int oz) {
    int size = SIZE;
    float dir = random.nextFloat() * (float)Math.PI;
    float spreadXY = (float)size / 8.0f;
    int maxRadius = Mth.ceil(((float)size / 16.0f * 2.0f + 1.0f) / 2.0f);
    double x0 = (double)ox + Math.sin(dir) * (double)spreadXY;
    double x1 = (double)ox - Math.sin(dir) * (double)spreadXY;
    double z0 = (double)oz + Math.cos(dir) * (double)spreadXY;
    double z1 = (double)oz - Math.cos(dir) * (double)spreadXY;
    double y0 = oy + random.nextInt(3) - 2;
    double y1 = oy + random.nextInt(3) - 2;
    int xStart = ox - Mth.ceil(spreadXY) - maxRadius;
    int yStart = oy - 2 - maxRadius;
    int zStart = oz - Mth.ceil(spreadXY) - maxRadius;
    int sizeXZ = 2 * (Mth.ceil(spreadXY) + maxRadius);
    int sizeY = 2 * (2 + maxRadius);
    int placedN = 0;
    BitSet tested = new BitSet(sizeXZ * sizeY * sizeXZ);
    double[] data = new double[size * 4];
    for (int i = 0; i < size; ++i) {
      float step = (float)i / (float)size;
      double xx = Mth.lerp((double)step, x0, x1);
      double yy = Mth.lerp((double)step, y0, y1);
      double zz = Mth.lerp((double)step, z0, z1);
      double ss = random.nextDouble() * (double)size / 16.0;
      double r = ((double)(Mth.sin((float)Math.PI * step) + 1.0f) * ss + 1.0) / 2.0;
      data[i * 4 + 0] = xx; data[i * 4 + 1] = yy; data[i * 4 + 2] = zz; data[i * 4 + 3] = r;
    }
    for (int i = 0; i < size - 1; ++i) {
      if (data[i * 4 + 3] <= 0.0) continue;
      for (int j = i + 1; j < size; ++j) {
        if (data[j * 4 + 3] <= 0.0) continue;
        double dr = data[i*4+3] - data[j*4+3];
        double dx = data[i*4+0] - data[j*4+0];
        double dy = data[i*4+1] - data[j*4+1];
        double dz = data[i*4+2] - data[j*4+2];
        if (dr * dr > dx*dx + dy*dy + dz*dz) continue;
        if (dr > 0.0) data[j*4+3] = -1.0; else data[i*4+3] = -1.0;
      }
    }
    for (int i = 0; i < size; ++i) {
      double r = data[i*4+3];
      if (r < 0.0) continue;
      double xx = data[i*4+0], yy = data[i*4+1], zz = data[i*4+2];
      int xMin = Math.max(floor(xx - r), xStart);
      int yMin = Math.max(floor(yy - r), yStart);
      int zMin = Math.max(floor(zz - r), zStart);
      int xMax = Math.max(floor(xx + r), xMin);
      int yMax = Math.max(floor(yy + r), yMin);
      int zMax = Math.max(floor(zz + r), zMin);
      for (int x = xMin; x <= xMax; ++x) {
        double xd = ((double)x + 0.5 - xx) / r;
        if (!(xd * xd < 1.0)) continue;
        for (int y = yMin; y <= yMax; ++y) {
          double yd = ((double)y + 0.5 - yy) / r;
          if (!(xd*xd + yd*yd < 1.0)) continue;
          for (int z = zMin; z <= zMax; ++z) {
            double zd = ((double)z + 0.5 - zz) / r;
            if (!(xd*xd + yd*yd + zd*zd < 1.0)) continue;
            int bi = x - xStart + (y - yStart) * sizeXZ + (z - zStart) * sizeXZ * sizeY;
            if (tested.get(bi)) continue;
            tested.set(bi);
            add(x, y, z); placedN++;
          }
        }
      }
    }
    return placedN > 0;
  }
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(0L));
    long dec = r.setDecorationSeed(42L, 0, 0);
    r.setFeatureSeed(dec, 8, 6);
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < 2; i++) {
      int x = 0 + r.nextInt(16);
      int z = 0 + r.nextInt(16);
      int y = -64 + r.nextInt(65);
      doPlace(r, x, y, z);
    }
    boolean first = true;
    for (long k : placed) {
      int x = (int)((k >> 38) & 0x3FFFFFF); if (x >= (1<<25)) x -= (1<<26);
      int z = (int)((k >> 12) & 0x3FFFFFF); if (z >= (1<<25)) z -= (1<<26);
      int y = (int)(k & 0xFFF); if (y >= 2048) y -= 4096;
      if (!first) sb.append(','); first = false;
      sb.append('[').append(x).append(',').append(y).append(',').append(z).append(']');
    }
    sb.append(']');
    System.out.println(sb);
  }
}
