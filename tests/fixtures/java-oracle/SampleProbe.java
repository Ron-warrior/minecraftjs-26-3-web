import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;

public class SampleProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(0L));
    long deco = r.setDecorationSeed(42L, 0, 0);
    System.out.println("deco=" + deco);
    r.setFeatureSeed(deco, 93, 9);
    int x = r.nextInt(16), z = r.nextInt(16);
    System.out.println("in_square=" + x + "," + z);
    // With a constant y provider sampled between x and z.
    WorldgenRandom r2 = new WorldgenRandom(new XoroshiroRandomSource(0L));
    r2.setFeatureSeed(deco, 93, 9);
    r2.nextInt(16); r2.nextInt(16);
    int fx = r2.nextInt(8) - r2.nextInt(8);
    int fy = net.minecraft.util.valueproviders.TrapezoidInt.of(0, 0, 0).sample(r2);
    int fz = r2.nextInt(8) - r2.nextInt(8);
    System.out.println("sampleY_mid=" + fx + "," + fy + "," + fz);
    WorldgenRandom r3 = new WorldgenRandom(new XoroshiroRandomSource(0L));
    r3.setFeatureSeed(deco, 93, 9);
    r3.nextInt(16); r3.nextInt(16);
    net.minecraft.util.valueproviders.TrapezoidInt tx = net.minecraft.util.valueproviders.TrapezoidInt.of(-7, 7, 0);
    net.minecraft.util.valueproviders.TrapezoidInt ty = net.minecraft.util.valueproviders.TrapezoidInt.of(0, 0, 0);
    for (int i = 0; i < 48; i++) {
      int dx = tx.sample(r3);
      int dy = ty.sample(r3);
      int dz = tx.sample(r3);
      System.out.println("ypos=" + (8 + dx) + "," + (4 + dz));
    }
  }
}
