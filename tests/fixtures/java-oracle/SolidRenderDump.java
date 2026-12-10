import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import java.util.Base64;

public class SolidRenderDump {
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    int n = Integer.parseInt(args[0]);
    byte[] bits = new byte[(n + 7) / 8];
    int count = 0;
    for (int i = 0; i < n; i++) {
      BlockState s = Block.stateById(i);
      if (s.isSolidRender()) {
        bits[i >> 3] |= (byte) (1 << (i & 7));
        count++;
      }
    }
    System.out.println("count=" + count);
    System.out.println(Base64.getEncoder().encodeToString(bits));
  }
}
