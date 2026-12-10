import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;

public class TuffOriginsProbe {
  static int ri(WorldgenRandom r, int bound) { return r.nextInt(bound); }
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(0L));
    StringBuilder sb = new StringBuilder("{");
    boolean first = true;
    for (int cz = -1; cz <= 1; cz++) for (int cx = -1; cx <= 1; cx++) {
      long dec = r.setDecorationSeed(42L, cx * 16, cz * 16);
      r.setFeatureSeed(dec, 8, 6);
      if (!first) sb.append(','); first = false;
      sb.append("\"").append(cx).append(',').append(cz).append("\":[");
      for (int i = 0; i < 2; i++) {
        int x = cx * 16 + ri(r, 16);
        int z = cz * 16 + ri(r, 16);
        int y = -64 + ri(r, 65);
        if (i > 0) sb.append(',');
        sb.append("[").append(x).append(',').append(y).append(',').append(z).append("]");
        // OreFeature.place draws, in order, with size 64.
        r.nextFloat(); r.nextInt(3); r.nextInt(3);
        for (int k = 0; k < 64; k++) r.nextDouble();
      }
      sb.append(']');
    }
    sb.append('}');
    System.out.println(sb);
  }
}
