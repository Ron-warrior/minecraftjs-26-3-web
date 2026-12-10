import com.mojang.datafixers.util.Pair;
import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.biome.Climate;
import net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterList;
import java.util.*;

// Query the 26.3 overworld biome parameter list with explicit climate points.
// This isolates selection (table + ordering) from density/noise sampling.
public class BiomePoint {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    var presets = MultiNoiseBiomeSourceParameterList.knownPresets();
    var list = presets.get(MultiNoiseBiomeSourceParameterList.Preset.OVERWORLD);
    System.out.println("entries " + list.values().size());
    for (var p : list.values()) {
      if (p.getSecond().identifier().toString().contains("lush_caves")) {
        Climate.ParameterPoint q = p.getFirst();
        System.out.println("lush " + q.temperature() + " " + q.humidity() + " " + q.continentalness()
            + " " + q.erosion() + " " + q.depth() + " " + q.weirdness() + " off=" + q.offset());
      }
    }
    // Climate sampled by our engine at chunk (0,0), section 4 / y=64.
    long[][] pts = {
      {1223, 5292, -882, 1325, -538, -517},
      {1223, 5292, -882, 1325, 4461, -517},
      {1223, 8000, -882, 1325, 4461, -517},
      {1223, 7000, -882, 1325, 4461, -517},
      {1223, 7000, -882, 1325, 0, -517},
      {1223, 5292, -882, 1325, 10000, -517},
    };
    for (long[] v : pts) {
      var tp = new Climate.TargetPoint(v[0], v[1], v[2], v[3], v[4], v[5]);
      var got = list.findValue(tp);
      System.out.println(Arrays.toString(v) + " -> " + got.identifier());
    }
    long[] ranges = {0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000};
    for (long h : ranges) {
      var tp = new Climate.TargetPoint(1223, h, -882, 1325, 4461, -517);
      System.out.println("h=" + h + " -> " + list.findValue(tp).identifier());
    }
  }
}
