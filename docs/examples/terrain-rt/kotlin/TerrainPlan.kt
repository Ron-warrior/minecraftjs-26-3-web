/**
 * Terrain RT — Kotlin planner. Source only: it does not run in this pack.
 *
 * Kotlin has no runtime in the browser page. To use this file for real,
 * compile it to JavaScript or WebAssembly first (Kotlin/JS or a
 * TeaVM/GWT-style toolchain), then ship that output in a zip pack with
 * a JS glue file that exports activate(api).
 *
 * This is the same planner as python/terrain_plan.py, written in
 * Kotlin: yaw-priority cell ordering, ray-tracer row bands, the sun
 * direction, and the shared material table. The data shapes match on
 * purpose: swap the planner language without changing the glue.
 */

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt

data class RingDef(val id: String, val cell: Int, val inner: Int, val outer: Int)

data class PlanCell(val ring: String, var x: Int, var z: Int, val cell: Int, val score: Double)

data class Plan(val cells: List<PlanCell>, val counts: Map<String, Int>, val rows: List<IntRange>, val sun: DoubleArray?)

data class Material(val rgb: IntArray, val reflect: Int, val water: Int)

/** Cells of [ring] whose distance from (px, pz) falls in [inner, outer),
 * ordered by yaw score (0 = straight ahead, 1 = behind). */
fun planRing(ring: RingDef, px: Int, pz: Int, yawDeg: Double): List<PlanCell> {
    val out = ArrayList<PlanCell>()
    var gz = alignDown(pz - ring.outer, ring.cell)
    val endZ = pz + ring.outer
    while (gz < endZ) {
        var gx = alignDown(px - ring.outer, ring.cell)
        val endX = px + ring.outer
        while (gx < endX) {
            if (inBand(gx, gz, ring.cell, px, pz, ring.inner, ring.outer)) {
                out.add(PlanCell(ring.id, gx, gz, ring.cell, yawScore(gx, gz, ring.cell, px, pz, yawDeg)))
            }
            gx += ring.cell
        }
        gz += ring.cell
    }
    return out.sortedBy { it.score }
}

fun planAll(rings: List<RingDef>, px: Int, pz: Int, yawDeg: Double, rtRows: Int, rtBand: Int, day: Double?): Plan {
    val cells = ArrayList<PlanCell>()
    val counts = HashMap<String, Int>()
    for (ring in rings) {
        val mine = planRing(ring, px, pz, yawDeg)
        cells.addAll(mine)
        counts[ring.id] = mine.size
    }
    val rows = ArrayList<IntRange>()
    if (rtRows > 0 && rtBand > 0) {
        var y = 0
        while (y < rtRows) {
            rows.add(y until minOf(rtRows, y + rtBand))
            y += rtBand
        }
    }
    val sun = day?.let { normalise(sunFromDay(it)) }
    return Plan(cells, counts, rows, sun)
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

/** 0 straight ahead, 1 behind. Same yaw convention as the game. */
fun yawScore(x: Int, z: Int, cell: Int, px: Int, pz: Int, yawDeg: Double): Double {
    val yaw = yawDeg * PI / 180.0
    val fx = -sin(yaw)
    val fz = cos(yaw)
    val cx = x + cell / 2.0 - px
    val cz = z + cell / 2.0 - pz
    val len = hypot(cx, cz)
    if (len < 1e-6) return 0.0
    val dot = (cx * fx + cz * fz) / len
    return (1.0 - dot) / 2.0
}

/** Sun direction (toward the sun) from the day fraction. Same path as Python. */
fun sunFromDay(day: Double): DoubleArray {
    val angle = ((day - 0.25) % 1.0 + 1.0) % 1.0
    val theta = angle * 2.0 * PI
    return doubleArrayOf(cos(theta), sin(theta) * 0.85 + 0.12, 0.35)
}

fun normalise(v: DoubleArray): DoubleArray {
    val len = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).let { if (it == 0.0) 1.0 else it }
    return DoubleArray(3) { round(v[it] / len * 1e6) / 1e6 }
}

/** Shared material table. Same table as python/terrain_plan.py. */
fun materialFor(name: String?): Material {
    val n = (name ?: "").lowercase()
    fun any(vararg words: String) = words.any { n.contains(it) }
    return when {
        n.contains("lava") -> Material(intArrayOf(0xE8, 0x5A, 0x1E), 20, 100)
        n.contains("water") -> Material(intArrayOf(0x1E, 0x6F, 0xD8), 85, 100)
        any("ice", "packed_ice", "blue_ice") -> Material(intArrayOf(0x9F, 0xC8, 0xE8), 60, 30)
        n.contains("glass") -> Material(intArrayOf(0xC8, 0xE4, 0xF0), 70, 60)
        n.contains("snow") -> Material(intArrayOf(0xE8, 0xE8, 0xE8), 10, 0)
        any("leaves", "grass", "moss", "vine", "fern", "bush") -> Material(intArrayOf(0x6B, 0xCA, 0x7F), 0, 0)
        any("sand", "gravel") -> Material(intArrayOf(0xDB, 0xD7, 0xA5), 0, 0)
        any("dirt", "mud", "clay", "podzol", "mycelium") -> Material(intArrayOf(0x5D, 0x40, 0x28), 0, 0)
        any("log", "wood", "plank", "bamboo") -> Material(intArrayOf(0x92, 0x5D, 0x36), 5, 0)
        any("metal", "iron", "gold", "copper", "diamond", "emerald", "netherite") ->
            Material(intArrayOf(0xC0, 0xC8, 0xD0), 50, 0)
        any("stone", "cobble", "brick", "concrete", "deepslate", "nether", "basalt",
            "granite", "diorite", "andesite", "obsidian", "ore", "terracotta",
            "prismarine", "quartz", "purpur", "end_stone") -> Material(intArrayOf(0x8A, 0x8D, 0x91), 5, 0)
        else -> Material(intArrayOf(0x7C, 0xBD, 0x6B), 0, 0)
    }
}

fun statsLine(lodBuilt: Int, lodQueued: Int, rays: Int, shadowHits: Int, ms: Double?): String {
    val base = "LOD $lodBuilt cells ($lodQueued queued), RT $rays rays, $shadowHits shadow hits"
    return if (ms == null) base else "$base, ${"%.1f".format(ms)} ms"
}
