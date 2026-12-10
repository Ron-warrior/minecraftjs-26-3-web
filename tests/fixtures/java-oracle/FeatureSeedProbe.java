import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;

public class FeatureSeedProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = Long.parseLong(args[0]);
    int x = Integer.parseInt(args[1]);
    int z = Integer.parseInt(args[2]);
    int index = Integer.parseInt(args[3]);
    int step = Integer.parseInt(args[4]);
    WorldgenRandom r = new WorldgenRandom(new XoroshiroRandomSource(seed));
    long dec = r.setDecorationSeed(seed, x, z);
    r.setFeatureSeed(dec, index, step);
    StringBuilder sb = new StringBuilder();
    sb.append("deco=").append(dec).append(" ints=");
    for (int i = 0; i < 64; i++) {
      if (i > 0) sb.append(',');
      sb.append(r.nextInt(16));
    }
    sb.append(" floats=");
    for (int i = 0; i < 8; i++) {
      if (i > 0) sb.append(',');
      sb.append(r.nextFloat());
    }
    System.out.println(sb);
  }
}
