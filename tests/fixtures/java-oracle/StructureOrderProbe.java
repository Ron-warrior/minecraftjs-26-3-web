import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.core.RegistryAccess;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.structure.Structure;

public class StructureOrderProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    var access = VanillaRegistries.createWorldLookup();
    var registry = access.lookupOrThrow(Registries.STRUCTURE);
    Map<Integer, List<String>> byStep = new TreeMap<>();
    for (Holder.Reference<Structure> holder : registry.listElements().toList()) {
      ResourceKey<Structure> key = holder.key();
      Structure structure = holder.value();
      byStep.computeIfAbsent(structure.step().ordinal(), k -> new ArrayList<>())
        .add(key.identifier().toString() + " [" + structure.step().getName() + "]");
    }
    for (Map.Entry<Integer, List<String>> entry : byStep.entrySet()) {
      System.out.println("STEP " + entry.getKey() + " count=" + entry.getValue().size());
      for (int i = 0; i < entry.getValue().size(); i++) {
        System.out.println("  idx " + i + " " + entry.getValue().get(i));
      }
    }
  }
}
