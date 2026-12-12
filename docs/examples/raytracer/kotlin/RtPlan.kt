/**
 * Raytracer — Kotlin planner. Source only: it does not run in this pack.
 *
 * Kotlin has no runtime in the browser page. To use this file for real,
 * compile it to JavaScript or WebAssembly first, then ship that output
 * in a zip pack with a JS glue file that exports activate(api):
 *
 *   - Kotlin/JS:  kotlinc-js -output rt-plan.js RtPlan.kt ...
 *   - TeaVM / GWT style toolchains emit JavaScript the same way.
 *   - Or put a small wasm shim in front of the WASM build.
 *
 * The glue then calls sunForTime(), planBands() and materialFor()
 * from JavaScript, exactly as main.js calls the Python planner today.
 *
 * The data shapes match python/rt_plan.py on purpose: swap the
 * planner language without changing the glue. The sun maths, the
 * band budget and the material ids below mirror the Python file
 * value for value.
 */

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class SunInfo(val dir: List<Double>, val exposure: Double, val name: String, val angle: Double)

data class BandPlan(val bands: List<Pair<Int, Int>>, val rows: Int, val totalRows: Int)

data class Material(val id: Int, val reflect: Double, val rgb: List<Double>)

/** Sun direction from the world clock (6000 ticks = morning, low in the east). */
fun sunForTime(worldTime: Double): SunInfo {
    val t = if (worldTime == 0.0) 6000.0 else worldTime
    // Follow the game clock, wrapped like the game does, then the
    // same easing. Without the wrap a tick count past 24000 lands
    // on the wrong part of the cycle.
    var f = (((t % 24000.0) + 24000.0) % 24000.0) / 24000.0 - 0.25
    if (f < 0.0) f += 1.0
    val g = 1.0 - (cos(f * PI) + 1.0) / 2.0
    val angle = f + (g - f) / 3.0
    val theta = angle * 2.0 * PI
    var x = cos(theta)
    var y = sin(theta)
    var z = 0.35
    val length = sqrt(x * x + y * y + z * z).let { if (it == 0.0) 1.0 else it }
    x /= length; y /= length; z /= length
    // Game sun brightness (render/sky.js sunBrightness, no rain):
    // 0.2 at night bottom up to 1.0 at noon.
    var f1 = 1.0 - (cos(angle * PI * 2.0) * 2.0 + 0.2)
    f1 = minOf(1.0, maxOf(0.0, f1))
    f1 = 1.0 - f1
    val exposure = minOf(1.0, maxOf(0.2, f1 * 0.8 + 0.2))
    val name = when {
        y > 0.15 -> "day"
        y > -0.25 -> "dawn/dusk"
        else -> "night"
    }
    return SunInfo(listOf(x, y, z), exposure, name, angle)
}

/** Horizontal image bands for one frame, sized by the ms budget. */
fun planBands(imageHeight: Int, budgetMs: Double): BandPlan {
    val height = if (imageHeight <= 0) 99 else imageHeight
    var rows = (budgetMs.coerceAtLeast(0.0) * 14).toInt()
    if (rows < 1) rows = 1
    if (rows > height) rows = height
    val bands = ArrayList<Pair<Int, Int>>()
    var y = 0
    while (y < height) {
        bands.add(y to minOf(height, y + rows))
        y += rows
    }
    return BandPlan(bands, rows, height)
}

/** Block-name material table. Ids match the glue palette. */
fun materialFor(name: String?): Material {
    val n = (name ?: "").lowercase()
    return when {
        n.isEmpty() || n == "air" -> Material(0, 0.0, listOf(0.0, 0.0, 0.0))
        "lava" in n || "fire" in n || "glowstone" in n || "lantern" in n || "torch" in n ->
            Material(10, 0.0, listOf(1.0, 0.42, 0.08))
        "water" in n -> Material(7, 0.65, listOf(0.12, 0.35, 0.85))
        "glass" in n || "ice" in n -> Material(8, 0.75, listOf(0.75, 0.90, 0.95))
        "snow" in n -> Material(9, 0.05, listOf(0.91, 0.91, 0.91))
        "leaves" in n || "vine" in n -> Material(6, 0.0, listOf(0.42, 0.79, 0.50))
        "grass" in n || "moss" in n -> Material(1, 0.0, listOf(0.49, 0.74, 0.42))
        "sand" in n || "gravel" in n -> Material(4, 0.0, listOf(0.86, 0.84, 0.65))
        "log" in n || "wood" in n || "plank" in n || "stem" in n ->
            Material(5, 0.0, listOf(0.55, 0.38, 0.24))
        "dirt" in n || "mud" in n || "clay" in n -> Material(2, 0.0, listOf(0.53, 0.33, 0.22))
        "stone" in n || "cobble" in n || "brick" in n || "concrete" in n ||
            "deepslate" in n || "nether" in n || "ore" in n ->
            Material(3, 0.02, listOf(0.54, 0.55, 0.57))
        else -> Material(11, 0.02, listOf(0.62, 0.55, 0.48))
    }
}

/** One status line for the debug screen. */
fun statsLine(rays: Int, hits: Int, ms: Double): String {
    val base = "$rays rays, $hits hits"
    return if (ms >= 0.0) "$base, ${"%.1f".format(ms)} ms" else base
}
