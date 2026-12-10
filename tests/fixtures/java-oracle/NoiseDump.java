import com.google.gson.*;
import it.unimi.dsi.fastutil.doubles.*;
import java.nio.file.*;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.synth.*;

// Dump 26.3 gradient-noise values from the real jar for the JS reimplementation.
// Usage: java NoiseDump <seed> <noise.json> [<noise.json> ...]
public class NoiseDump {
  static final double[] XZ = {-33554432.25, -16777216, -12345.5, 0.0, 0.5, 13.7, 16777211.75, 33554432.25};
  static final double[] Y = {-64, -40, -17.5, 0, 1.25, 64, 128, 32000000.5};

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
    long seed = Long.parseLong(args[0]);
    Gson gson = new Gson();
    StringBuilder out = new StringBuilder();
    out.append("{\"seed\":").append(seed).append(",\"noises\":{");

    for (int n = 1; n < args.length; n++) {
      JsonObject j = JsonParser.parseString(Files.readString(Path.of(args[n]))).getAsJsonObject();
      NormalNoise nn = make(j);
      Noise noise = nn.create(new XoroshiroRandomSource(seed));
      if (n > 1) out.append(',');
      String name = Path.of(args[n]).getFileName().toString().replace(".json", "");
      out.append('"').append(name).append("\":[");
      boolean first = true;
      for (double x : XZ) for (double y : Y) for (double z : XZ) {
        if (!first) out.append(',');
        first = false;
        out.append(Float.floatToRawIntBits(noise.get(x, y, z)));
      }
      out.append(']');
    }
    out.append("},\"rng\":{");

    XoroshiroRandomSource r = new XoroshiroRandomSource(seed);
    out.append("\"longs\":[");
    for (int i = 0; i < 8; i++) { if (i > 0) out.append(','); out.append('"').append(Long.toUnsignedString(r.nextLong())).append('"'); }
    out.append("],\"doubles\":[");
    for (int i = 0; i < 4; i++) { if (i > 0) out.append(','); out.append('"').append(Double.doubleToRawLongBits(r.nextDouble())).append('"'); }
    out.append("],\"ints256\":[");
    for (int i = 0; i < 8; i++) { if (i > 0) out.append(','); out.append(r.nextInt(256)); }
    out.append("]");

    XoroshiroRandomSource r2 = new XoroshiroRandomSource(seed);
    PositionalRandomFactory f1 = r2.forkPositional();
    PositionalRandomFactory f2 = r2.forkPositional();
    out.append(",\"hashOctave\":[");
    RandomSource h = f1.fromHashOf("octave_-9");
    for (int i = 0; i < 4; i++) { if (i > 0) out.append(','); out.append('"').append(Long.toUnsignedString(h.nextLong())).append('"'); }
    out.append("],\"hashOctave2\":[");
    RandomSource h2 = f2.fromHashOf("octave_-9");
    for (int i = 0; i < 4; i++) { if (i > 0) out.append(','); out.append('"').append(Long.toUnsignedString(h2.nextLong())).append('"'); }
    out.append("]}}");
    System.out.println(out);
  }
}
