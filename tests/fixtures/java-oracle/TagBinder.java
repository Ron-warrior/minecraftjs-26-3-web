import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import net.minecraft.core.Holder;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.Identifier;
import net.minecraft.tags.TagKey;
import net.minecraft.tags.TagLoader;
import net.minecraft.world.level.block.Block;

/**
 * Bootstrap.bootStrap() does not bind block tags, so in a probe JVM
 * state.is(BlockTags.LEAVES) is false for every state — which silently changes
 * TreeFeature.validTreePos (leaves count as blockers) and therefore
 * getMaxFreeTreeHeight. Bind the real tag files from the extracted 26.3 data
 * before running any feature, or the probe is measuring unbound-tag behaviour
 * instead of vanilla.
 */
public final class TagBinder {
  private TagBinder() {}

  public static void bindBlockTags(Path tagDir) throws Exception {
    Map<String, List<String>> raw = new HashMap<>();
    try (Stream<Path> files = Files.list(tagDir)) {
      for (Path p : (Iterable<Path>) files::iterator) {
        String fn = p.getFileName().toString();
        if (!fn.endsWith(".json")) continue;
        JsonElement json = JsonParser.parseString(Files.readString(p));
        JsonArray values = json.getAsJsonObject().getAsJsonArray("values");
        List<String> list = new ArrayList<>();
        for (JsonElement v : values) list.add(v.getAsString());
        raw.put("minecraft:" + fn.substring(0, fn.length() - 5), list);
      }
    }
    Map<String, List<Holder<Block>>> resolved = new HashMap<>();
    for (String tag : raw.keySet()) resolve(tag, raw, resolved, new HashSet<>());
    Map<TagKey<Block>, List<Holder<Block>>> out = new HashMap<>();
    for (Map.Entry<String, List<Holder<Block>>> e : resolved.entrySet()) {
      out.put(TagKey.create(Registries.BLOCK, Identifier.parse(e.getKey())), e.getValue());
    }
    Registry<Block> registry = BuiltInRegistries.BLOCK;
    registry.prepareTagReload(new TagLoader.LoadResult<>(Registries.BLOCK, out)).apply();
  }

  private static List<Holder<Block>> resolve(String tag, Map<String, List<String>> raw,
      Map<String, List<Holder<Block>>> done, Set<String> seen) {
    if (done.containsKey(tag)) return done.get(tag);
    if (!seen.add(tag)) return List.of();
    List<Holder<Block>> out = new ArrayList<>();
    Set<Block> have = new HashSet<>();
    for (String v : raw.getOrDefault(tag, List.of())) {
      if (v.startsWith("#")) {
        for (Holder<Block> h : resolve(v.substring(1), raw, done, seen)) {
          if (have.add(h.value())) out.add(h);
        }
      } else {
        Block b = BuiltInRegistries.BLOCK.getValue(Identifier.parse(v));
        if (b != null && have.add(b)) out.add(b.builtInRegistryHolder());
      }
    }
    seen.remove(tag);
    done.put(tag, out);
    return out;
  }
}
