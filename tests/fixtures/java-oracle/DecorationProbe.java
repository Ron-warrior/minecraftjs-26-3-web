import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;

public class DecorationProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(0L));
    long d = r.setDecorationSeed(42L, 0, 0);
    StringBuilder sb = new StringBuilder();
    sb.append("{\"deco\":").append(d);
    int[][] cases = {{0,0,0,8,6},{-16,-16,0,8,6},{16,0,0,8,6},{0,0,1,20,6},{0,0,0,0,1}};
    sb.append(",\"cases\":[");
    for (int c = 0; c < cases.length; c++) {
      int x = cases[c][0], z = cases[c][1];
      long dec = r.setDecorationSeed(42L, x, z);
      r.setFeatureSeed(dec, cases[c][3], cases[c][4]);
      if (c > 0) sb.append(',');
      sb.append("{\"x\":").append(x).append(",\"z\":").append(z)
        .append(",\"deco\":").append(dec)
        .append(",\"f\":").append(r.nextFloat())
        .append(",\"i16a\":").append(r.nextInt(16))
        .append(",\"i16b\":").append(r.nextInt(16))
        .append(",\"i90\":").append(r.nextInt(90))
        .append(",\"d\":").append(r.nextDouble())
        .append(",\"l\":").append(r.nextLong()).append('}');
    }
    sb.append("]}");
    System.out.println(sb);
  }
}
