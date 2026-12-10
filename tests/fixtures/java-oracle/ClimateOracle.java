import net.minecraft.SharedConstants;
import net.minecraft.core.HolderLookup;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.biome.Climate;
import net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterList;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.densityfunction.SamplerContext;
import net.minecraft.world.level.levelgen.synth.NormalNoise;

// Dump the real 26.3 climate sampler (router densities) and resulting biome by Y.
public class ClimateOracle {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = args.length > 0 ? Long.parseLong(args[0]) : 42L;
    HolderLookup.Provider access = VanillaRegistries.createWorldLookup();
    var noises = access.lookupOrThrow(Registries.NOISE);
    var settings = access.lookupOrThrow(Registries.NOISE_SETTINGS)
        .getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
    RandomState rs = RandomState.create(noises, seed, settings);
    Climate.Sampler sampler = rs.createClimateSampler(SamplerContext.EMPTY_UNCACHED);
    var list = MultiNoiseBiomeSourceParameterList.knownPresets()
        .get(MultiNoiseBiomeSourceParameterList.Preset.OVERWORLD);

    StringBuilder out = new StringBuilder("{\"points\":[");
    boolean first = true;
    for (int y = -64; y <= 320; y += 16) {
      for (int x = 0; x <= 8; x += 4) for (int z = 0; z <= 8; z += 4) {
        Climate.TargetPoint tp = sampler.sample(x, y, z);
        var biome = list.findValue(tp);
        if (!first) out.append(",");
        first = false;
        out.append("{\"x\":" + x + ",\"y\":" + y + ",\"z\":" + z
            + ",\"t\":" + tp.temperature() + ",\"h\":" + tp.humidity()
            + ",\"c\":" + tp.continentalness() + ",\"e\":" + tp.erosion()
            + ",\"d\":" + tp.depth() + ",\"w\":" + tp.weirdness()
            + ",\"biome\":\"" + biome.identifier() + "\"}");
      }
    }
    out.append("]}");
    System.out.println(out);
  }
}
