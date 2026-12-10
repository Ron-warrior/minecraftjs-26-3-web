import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import java.io.FileReader;
import java.io.FileOutputStream;
import java.util.List;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Aquifer;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.NoiseChunk;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.blending.Blender;
import net.minecraft.world.level.levelgen.densityfunction.DensityVolume;

public class AquiferProbe {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    HolderLookup.Provider access = VanillaRegistries.createWorldLookup();
    var noises = access.lookupOrThrow(Registries.NOISE);
    var settings = access.lookupOrThrow(Registries.NOISE_SETTINGS)
        .getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
    RandomState rs = RandomState.create(noises, 42L, settings);
    int minY = settings.noiseSettings().minY();
    int height = settings.noiseSettings().height();
    Aquifer.FluidStatus lavaStatus = new Aquifer.FluidStatus(-54, Blocks.LAVA.defaultBlockState());
    int seaLevel = settings.seaLevel();
    Aquifer.FluidStatus seaStatus = new Aquifer.FluidStatus(seaLevel, settings.defaultFluid());
    Aquifer.FluidPicker picker = (x, y, z) -> y < Math.min(-54, seaLevel) ? lavaStatus : seaStatus;
    DensityVolume volume = new DensityVolume(16, height, 16, 0, minY, 0);
    NoiseChunk nc = new NoiseChunk(rs, null, settings, picker, Blender.empty(), volume);
    Aquifer aq = nc.aquifer();
    if (args.length > 0 && args[0].equals("cases")) {
      List<int[]> cases = new Gson().fromJson(new FileReader(args[1]), new TypeToken<List<int[]>>() {}.getType());
      StringBuilder sb = new StringBuilder("[");
      for (int i = 0; i < cases.size(); i++) {
        int[] p = cases.get(i);
        BlockState s = aq.computeSubstance(p[0], p[1], p[2], 0.0);
        if (i > 0) sb.append(',');
        sb.append(code(s));
      }
      sb.append(']');
      System.out.println(sb);
      return;
    }
    byte[] out = new byte[16 * 16 * height];
    int k = 0;
    for (int y = minY; y < minY + height; y++) {
      for (int z = 0; z < 16; z++) {
        for (int x = 0; x < 16; x++) {
          out[k++] = code(aq.computeSubstance(x, y, z, 0.0));
        }
      }
    }
    try (FileOutputStream fos = new FileOutputStream("/tmp/aquifer263.bin")) {
      fos.write(out);
    }
    System.out.println("wrote " + out.length + " minY=" + minY + " height=" + height + " sea=" + seaLevel);
  }

  static byte code(BlockState s) {
    if (s == null) return 0;
    if (s.isAir()) return 1;
    if (s.is(Blocks.WATER)) return 2;
    if (s.is(Blocks.LAVA)) return 3;
    return 4;
  }
}
