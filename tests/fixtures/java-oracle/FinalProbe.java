import net.minecraft.SharedConstants;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.densityfunction.DensityFunction;

public class FinalProbe {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    HolderLookup.Provider access = VanillaRegistries.createWorldLookup();
    var noises = access.lookupOrThrow(Registries.NOISE);
    var settings = access.lookupOrThrow(Registries.NOISE_SETTINGS)
        .getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
    RandomState rs = RandomState.create(noises, 42L, settings);
    DensityFunction fn = settings.noiseRouter().finalDensity();
    int[][] pts = {{3,7,5},{5,7,5},{4,7,6},{4,7,7},{3,7,8},{4,7,8},{5,7,8},{3,7,9},{4,7,9},{6,7,9},{8,7,9},{9,7,9}};
    StringBuilder out = new StringBuilder("[");
    for (int i=0;i<pts.length;i++) {
      int x=pts[i][0], y=pts[i][1], z=pts[i][2];
      float v = rs.sampleBlockValueUncached(fn, x, y, z);
      if (i>0) out.append(',');
      out.append("{\"x\":").append(x).append(",\"y\":").append(y).append(",\"z\":").append(z)
         .append(",\"v\":").append(v).append('}');
    }
    out.append(']');
    System.out.println(out);
  }
}
