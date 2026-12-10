import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.LegacyRandomSource;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.StructurePiece;
import net.minecraft.world.level.levelgen.structure.pieces.StructurePiecesBuilder;
import net.minecraft.world.level.levelgen.structure.structures.MineshaftPieces;
import net.minecraft.world.level.levelgen.structure.structures.MineshaftStructure;

public class MineshaftProbe {
  public static void main(String[] args) {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    long seed = Long.parseLong(args[0]);

    // Which chunks pass the mineshaft placement gate?
    for (int dz = -8; dz <= 8; dz++) {
      for (int dx = -8; dx <= 8; dx++) {
        WorldgenRandom r = new WorldgenRandom(new LegacyRandomSource(0L));
        r.setLargeFeatureSeed(seed, dx, dz);
        if (!(r.nextDouble() < 0.004)) continue;

        WorldgenRandom sel = new WorldgenRandom(new LegacyRandomSource(0L));
        sel.setLargeFeatureSeed(seed, dx, dz);
        int pick = sel.nextInt(2);
        System.out.println("candidate " + dx + "," + dz + " pick=" + (pick == 0 ? "mineshaft" : "mesa"));

        for (int pass = 0; pass < 2; pass++) {
          MineshaftStructure.Type type = pass == 0 ? MineshaftStructure.Type.NORMAL : MineshaftStructure.Type.MESA;
          WorldgenRandom g = new WorldgenRandom(new LegacyRandomSource(0L));
          g.setLargeFeatureSeed(seed, dx, dz);
          g.nextDouble();
          MineshaftPieces.MineShaftRoom room = new MineshaftPieces.MineShaftRoom(0, g, dx * 16 + 2, dz * 16 + 2, type);
          StructurePiecesBuilder b = new StructurePiecesBuilder();
          b.addPiece(room);
          room.addChildren(room, b, g);
          int dy = b.moveBelowSeaLevel(63, -64, g, 10);
          BoundingBox bb = b.getBoundingBox();
          System.out.println("  " + type + " dy=" + dy + " bbox=" + bb.minX() + "," + bb.minY() + "," + bb.minZ()
            + ".." + bb.maxX() + "," + bb.maxY() + "," + bb.maxZ() + " pieces=" + b.build().pieces().size());
          for (StructurePiece p : b.build().pieces()) {
            BoundingBox pb = p.getBoundingBox();
            if (pb.maxX() < 0 || pb.minX() > 15 || pb.maxZ() < 0 || pb.minZ() > 15) continue;
            System.out.println("    hit " + p + " box=" + pb.minX() + "," + pb.minY() + "," + pb.minZ()
              + ".." + pb.maxX() + "," + pb.maxY() + "," + pb.maxZ());
          }
        }
      }
    }
  }
}
