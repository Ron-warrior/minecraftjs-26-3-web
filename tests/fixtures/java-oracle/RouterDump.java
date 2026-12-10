import net.minecraft.SharedConstants;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.densityfunction.DensityFunction;

// Sample real 26.3 router densities at block coordinates for parity checks.
public class RouterDump {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = args.length > 0 ? Long.parseLong(args[0]) : 42L;
    HolderLookup.Provider access = VanillaRegistries.createWorldLookup();
    var noises = access.lookupOrThrow(Registries.NOISE);
    var settings = access.lookupOrThrow(Registries.NOISE_SETTINGS)
        .getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
    RandomState rs = RandomState.create(noises, seed, settings);
    var r = settings.noiseRouter();
    String[] names = {"temperature", "vegetation", "continents", "erosion", "depth", "ridges", "finalDensity"};
    DensityFunction[] fns = {r.temperature(), r.vegetation(), r.continents(), r.erosion(), r.depth(), r.ridges(), r.finalDensity()};
    int[] xs = {-16, -4, 0, 4, 12, 100};
    int[] ys = {-64, -48, -32, -16, 0, 16, 32, 48, 64, 80, 128, 200, 319};
    int[] zs = {-16, -4, 0, 4, 12, 100};
    StringBuilder out = new StringBuilder("{\"seed\":" + seed + ",\"vals\":{");
    for (int k = 0; k < fns.length; k++) {
      if (k > 0) out.append(',');
      out.append('"').append(names[k]).append("\":[");
      boolean first = true;
      for (int x : xs) for (int y : ys) for (int z : zs) {
        float v = rs.sampleBlockValueUncached(fns[k], x, y, z);
        if (!first) out.append(',');
        first = false;
        out.append(Float.floatToRawIntBits(v));
      }
      out.append(']');
    }
    out.append("}}");
    System.out.println(out);
  }
}
