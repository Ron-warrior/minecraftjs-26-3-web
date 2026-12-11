/**
 * LOD Levels — Kotlin planner. Source only: it does not run in this pack.
 *
 * Kotlin has no runtime in the browser page. To use this file for real,
 * compile it to JavaScript or WebAssembly first, then ship that output
 * in a zip pack with a JS glue file that exports activate(api):
 *
 *   - Kotlin/JS:  kotlinc-js -output lod-plan.js LodPlan.kt ...
 *   - TeaVM / GWT style toolchains emit JavaScript the same way.
 *   - Or put a small org.w3c.dom/wasm shim in front of the WASM build.
 *
 * The glue then calls plan(), colourFor() and statsLine() from
 * JavaScript, exactly as main.js calls the Python planner today.
 *
 * The data shapes match python/lod_plan.py on purpose: swap the
 * planner language without changing the glue.
 */

data class RingDef(val id: String, val cell: Int, val inner: Int, val outer: Int)

data class PlanCell(val ring: String, var x: Int, var z: Int, val cell: Int)

data class Plan(val cells: List<PlanCell>, val counts: Map<String, Int>)

/** Cells of [ring] whose distance from (px, pz) falls in [inner, outer). */
fun planRing(ring: RingDef, px: Int, pz: Int): List<PlanCell> {
    val out = ArrayList<PlanCell>()
    var gz = alignDown(pz - ring.outer, ring.cell)
    val endZ = pz + ring.outer
    while (gz < endZ) {
        var gx = alignDown(px - ring.outer, ring.cell)
        val endX = px + ring.outer
        while (gx < endX) {
            if (inBand(gx, gz, ring.cell, px, pz, ring.inner, ring.outer)) {
                out.add(PlanCell(ring.id, gx, gz, ring.cell))
            }
            gx += ring.cell
        }
        gz += ring.cell
    }
    return out
}

fun planAll(rings: List<RingDef>, px: Int, pz: Int): Plan {
    val cells = ArrayList<PlanCell>()
    val counts = HashMap<String, Int>()
    for (ring in rings) {
        val mine = planRing(ring, px, pz)
        cells.addAll(mine)
        counts[ring.id] = mine.size
    }
    return Plan(cells, counts)
}

/** Distance from a point to a cell rectangle, squared (whole blocks). */
fun dist2ToCell(x: Int, z: Int, cell: Int, px: Int, pz: Int): Long {
    val dx = when {
        px < x -> x - px
        px >= x + cell -> px - (x + cell) + 1
        else -> 0
    }
    val dz = when {
        pz < z -> z - pz
        pz >= z + cell -> pz - (z + cell) + 1
        else -> 0
    }
    return dx.toLong() * dx + dz.toLong() * dz
}

fun inBand(x: Int, z: Int, cell: Int, px: Int, pz: Int, inner: Int, outer: Int): Boolean {
    val d2 = dist2ToCell(x, z, cell, px, pz)
    return d2 >= inner.toLong() * inner && d2 < outer.toLong() * outer
}

/** Largest multiple of [cell] not greater than [v] (floor for negatives). */
fun alignDown(v: Int, cell: Int): Int {
    val r = v % cell
    return if (r != 0 && ((r < 0) != (cell < 0))) v - r - cell else v - r
}

/** RGB colour for a block name. Same table as python/lod_plan.py. */
fun colourFor(name: String?): IntArray {
    val n = (name ?: "").lowercase()
    return when {
        n.contains("water") || n.contains("lava") -> intArrayOf(0x1E, 0x6F, 0xD8)
        n.contains("snow") || n.contains("ice") -> intArrayOf(0xE8, 0xE8, 0xE8)
        n.contains("leaves") || n.contains("grass") || n.contains("moss") || n.contains("vine") ->
            intArrayOf(0x6B, 0xCA, 0x7F)
        n.contains("sand") || n.contains("gravel") -> intArrayOf(0xDB, 0xD7, 0xA5)
        n.contains("dirt") || n.contains("mud") || n.contains("clay") -> intArrayOf(0x5D, 0x40, 0x28)
        n.contains("log") || n.contains("wood") || n.contains("plank") -> intArrayOf(0x92, 0x5D, 0x36)
        n.contains("stone") || n.contains("cobble") || n.contains("brick") ||
            n.contains("concrete") || n.contains("deepslate") || n.contains("nether") ->
            intArrayOf(0x8A, 0x8D, 0x91)
        else -> intArrayOf(0x7C, 0xBD, 0x6B)
    }
}

fun statsLine(built: Int, queued: Int, ms: Double?): String {
    val base = "built $built cells, $queued queued"
    return if (ms == null) base else "$base, ${"%.1f".format(ms)} ms"
}
