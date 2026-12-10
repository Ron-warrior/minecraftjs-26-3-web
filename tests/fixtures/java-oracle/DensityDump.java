import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.levelgen.XoroshiroRandomSource;
import net.minecraft.world.level.levelgen.densityfunction.*;
import net.minecraft.world.level.levelgen.synth.BlendedNoise;

// Sample 26.3's old_blended_noise (legacy terrain density) from the real jar.
public class DensityDump {
  static final double[] XZ = {-33554432.25, -16777216, -12345.5, 0, 0.5, 13.7, 1000.125, 16777211.75};
  static final double[] Y = {-64, -40, -17.5, 0, 1.25, 64, 128, 319.5};

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = Long.parseLong(args[0]);
    double xzScale = Double.parseDouble(args[1]);
    double yScale = Double.parseDouble(args[2]);
    double xzFactor = Double.parseDouble(args[3]);
    double yFactor = Double.parseDouble(args[4]);
    double smear = Double.parseDouble(args[5]);

    BlendedNoise bn = new BlendedNoise(xzScale, yScale, xzFactor, yFactor, smear);
    RandomSource random = new XoroshiroRandomSource(seed).forkPositional().fromHashOf(BlendedNoise.NOISE_SEED);
    DensitySampler sampler = bn.compileSampler(random);

    StringBuilder out = new StringBuilder();
    out.append("{\"seed\":").append(seed).append(",\"values\":[");
    boolean first = true;
    for (double x : XZ) for (double y : Y) for (double z : XZ) {
      int ix = (int) x, iy = (int) y, iz = (int) z;
      float v = sampler.sampleValue(SamplerContext.EMPTY_UNCACHED, ix, iy, iz);
      if (!first) out.append(',');
      first = false;
      out.append('"').append(Float.floatToRawIntBits(v)).append('"');
    }
    out.append("]}");
    System.out.println(out);
  }
}
