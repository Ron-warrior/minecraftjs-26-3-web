import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;

public class StateProbe2 {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    var fence = Blocks.OAK_FENCE;
    System.out.println("min=" + Block.getId(fence.defaultBlockState()) + " default=" + fence.defaultBlockState());
    BlockState s = fence.defaultBlockState();
    for (var prop : s.getProperties()) {
      System.out.println("prop " + prop.getName() + " values=" + prop.getPossibleValues());
    }
    for (int id = 8635; id <= 8666; id++) {
      BlockState st = Block.stateById(id);
      if (st.getBlock() != fence) continue;
      System.out.println(id + " " + st);
    }
  }
}
