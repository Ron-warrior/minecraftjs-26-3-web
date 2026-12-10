import com.mojang.datafixers.util.Pair;
import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.biome.Climate;
import net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterList;
import java.util.*;

// Dump the built-in 26.3 overworld/nether multi-noise biome parameter tables.
// Coordinates are the jar's quantized longs (coord * 10000).
public class DumpBiomes {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    Map<MultiNoiseBiomeSourceParameterList.Preset, Climate.ParameterList<net.minecraft.resources.ResourceKey<net.minecraft.world.level.biome.Biome>>> presets =
        MultiNoiseBiomeSourceParameterList.knownPresets();
    StringBuilder out = new StringBuilder("{");
    boolean firstPreset = true;
    for (var e : presets.entrySet()) {
      if (!firstPreset) out.append(',');
      firstPreset = false;
      out.append('"').append(e.getKey().id()).append("\":[");
      boolean first = true;
      for (Pair<Climate.ParameterPoint, net.minecraft.resources.ResourceKey<net.minecraft.world.level.biome.Biome>> p : e.getValue().values()) {
        if (!first) out.append(',');
        first = false;
        Climate.ParameterPoint q = p.getFirst();
        out.append("[\"").append(p.getSecond().identifier()).append("\",")
           .append(q.temperature().min()).append(',').append(q.temperature().max()).append(',')
           .append(q.humidity().min()).append(',').append(q.humidity().max()).append(',')
           .append(q.continentalness().min()).append(',').append(q.continentalness().max()).append(',')
           .append(q.erosion().min()).append(',').append(q.erosion().max()).append(',')
           .append(q.depth().min()).append(',').append(q.depth().max()).append(',')
           .append(q.weirdness().min()).append(',').append(q.weirdness().max()).append(',')
           .append(q.offset()).append(']');
      }
      out.append(']');
    }
    out.append('}');
    System.out.println(out);
  }
}
