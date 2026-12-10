import com.google.gson.*;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.FeatureSorter;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.minecraft.world.level.levelgen.placement.PlacedFeature;

public class FeatureOrderProbe {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    HolderLookup.Provider access = VanillaRegistries.createWorldLookup();
    ChunkGenerator gen = WorldPresets.getNormalOverworld(access).generator();
    Set<Holder<Biome>> possible = gen.getBiomeSource().possibleBiomes();
    Map<PlacedFeature, String> pfIds = new HashMap<>();
    access.lookupOrThrow(Registries.PLACED_FEATURE).listElements()
        .forEach(h -> pfIds.put(h.value(), h.unwrapKey().orElseThrow().identifier().toString()));
    List<FeatureSorter.StepFeatureData> steps = FeatureSorter.buildFeaturesPerStep(
        List.copyOf(possible),
        b -> ((Biome) b.value()).getGenerationSettings().features(), true);
    JsonObject out = new JsonObject();
    JsonArray biomeOrder = new JsonArray();
    for (Holder<Biome> h : possible) biomeOrder.add(h.unwrapKey().orElseThrow().identifier().toString());
    out.add("biomes", biomeOrder);
    JsonArray stepsArr = new JsonArray();
    for (FeatureSorter.StepFeatureData s : steps) {
      JsonArray arr = new JsonArray();
      for (PlacedFeature f : s.features()) arr.add(pfIds.get(f));
      stepsArr.add(arr);
    }
    out.add("steps", stepsArr);
    JsonObject bf = new JsonObject();
    for (Holder<Biome> h : possible) {
      String id = h.unwrapKey().orElseThrow().identifier().toString();
      JsonArray perStep = new JsonArray();
      for (var set : ((Biome) h.value()).getGenerationSettings().features()) {
        JsonArray a = new JsonArray();
        for (var ph : set) a.add(pfIds.get(ph.value()));
        perStep.add(a);
      }
      bf.add(id, perStep);
    }
    out.add("biomeFeatures", bf);
    System.out.println(out);
  }
}
