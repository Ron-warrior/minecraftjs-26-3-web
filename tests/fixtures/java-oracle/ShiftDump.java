import com.google.gson.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.resources.Identifier;
import net.minecraft.server.Bootstrap;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.densityfunction.*;
import net.minecraft.world.level.levelgen.synth.*;
import java.nio.file.*;
import java.util.*;

// Dump 26.3 shifted climate noise (shift_a / shift_b + NoiseFunction), which
// drives temperature/vegetation/continents/erosion/ridges.
public class ShiftDump {
  static final int[] XZ = {-1000, -123, -16, 0, 13, 512, 30000};
  static final int[] Y = {-64, 0, 64, 200};

  static NormalNoise make(JsonObject j) {
    NormalNoise.Builder b = NormalNoise.builder();
    if (j.has("base_amplitude")) b.setBaseAmplitude(j.get("base_amplitude").getAsDouble());
    if (j.has("base_octave")) b.setBaseOctave(j.get("base_octave").getAsInt());
    if (j.has("octave_count")) b.setOctaveCount(j.get("octave_count").getAsInt());
    if (j.has("amplitude_modifiers")) {
      JsonArray a = j.getAsJsonArray("amplitude_modifiers");
      for (int i = 0; i < a.size(); i++) b.setAmplitudeModifier(i, a.get(i).getAsDouble());
    }
    return b.build();
  }

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = Long.parseLong(args[0]);
    String dataDir = args[1];
    Gson gson = new Gson();

    Map<String, NormalNoise> byName = new LinkedHashMap<>();
    for (String name : new String[]{"offset", "vegetation", "temperature", "ridge"}) {
      JsonObject j = JsonParser.parseString(Files.readString(Path.of(dataDir, "noise/" + name + ".json"))).getAsJsonObject();
      byName.put("minecraft:" + name, make(j));
    }
    PositionalRandomFactory factory = new XoroshiroRandomSource(seed).forkPositional();
    DensityFunction.CompileContext ctx = new DensityFunction.CompileContext() {
      public Noise createNoiseSampler(Holder<NormalNoise> holder) {
        for (var e : byName.entrySet()) {
          if (e.getValue() == holder.value()) return e.getValue().create(factory.fromHashOf(e.getKey()));
        }
        throw new IllegalStateException("unknown noise holder");
      }
      public RandomSource createRandom(Identifier id) { return factory.fromHashOf(id.toString()); }
      public RandomSource createEndIslandRandom() { return factory.fromHashOf("minecraft:end_islands"); }
    };

    Holder<NormalNoise> offset = Holder.direct(byName.get("minecraft:offset"));
    DensityFunction shiftX = DensityFunctions.shiftA(offset);
    DensityFunction shiftZ = DensityFunctions.shiftB(offset);
    DensityFunction veg = DensityFunctions.shiftedNoise2d(shiftX, shiftZ, 0.25, Holder.direct(byName.get("minecraft:vegetation")));
    DensityFunction temp = DensityFunctions.shiftedNoise2d(shiftX, shiftZ, 0.25, Holder.direct(byName.get("minecraft:temperature")));
    DensityFunction ridge = DensityFunctions.shiftedNoise2d(shiftX, shiftZ, 0.25, Holder.direct(byName.get("minecraft:ridge")));

    JsonObject root = new JsonObject();
    root.addProperty("seed", seed);
    JsonObject vals = new JsonObject();
    root.add("vals", vals);
    String[] keys = {"shiftX", "shiftZ", "vegetation", "temperature", "ridge"};
    DensityFunction[] fns = {shiftX, shiftZ, veg, temp, ridge};
    for (int k = 0; k < fns.length; k++) {
      DensitySampler s = fns[k].compileSampler(ctx);
      JsonArray arr = new JsonArray();
      for (int x : XZ) for (int y : Y) for (int z : XZ) {
        arr.add(Integer.toString(Float.floatToRawIntBits(s.sampleValue(SamplerContext.EMPTY_UNCACHED, x, y, z))));
      }
      vals.add(keys[k], arr);
    }
    System.out.println(new Gson().toJson(root));
  }
}
