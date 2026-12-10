import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.FenceBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.structures.MineshaftStructure;

public class StateProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    BlockState def = Blocks.OAK_FENCE.defaultBlockState();
    System.out.println("default=" + Block.getId(def) + " " + def);
    System.out.println("west=" + Block.getId(def.setValue(FenceBlock.WEST, true)) + " " + def.setValue(FenceBlock.WEST, true));
    System.out.println("east=" + Block.getId(def.setValue(FenceBlock.EAST, true)) + " " + def.setValue(FenceBlock.EAST, true));
    System.out.println("typeFence=" + Block.getId(MineshaftStructure.Type.NORMAL.getFenceState()));
    System.out.println("planks=" + Block.getId(Blocks.OAK_PLANKS.defaultBlockState()));
    System.out.println("cave_air=" + Block.getId(Blocks.CAVE_AIR.defaultBlockState()));
  }
}
