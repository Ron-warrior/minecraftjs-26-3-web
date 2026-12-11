# Terrain RT — Python planner and material table. Runs in Pyodide.
#
# One planner for the whole pack. It plans BOTH jobs from the same
# camera: the LOD ring cells (in view first) and the ray-tracer rows.
# It also owns the shared material table that both the distance
# meshes and the traced picture read, so a block looks the same far
# away as it does up close.
#
#   py_plan(json) -> json string
#     Input:  {"cam":[x,z], "yaw": degrees, "edge": blocks,
#              "rings":[{"id","cell","inner","outer"}...],
#              "rt_rows": image height, "rt_band": rows per tick}
#     Output: {"cells":[{"ring","x","z","cell"}...] sorted in-view
#              first, "counts":{ring:n}, "rows":[[y0,y1],...],
#              "sun":[x,y,z] toward the sun}
#     The sun direction is computed here from the camera clock the
#     glue passes in ("day": 0..1 fraction of the day). Both engines —
#     the distance-mesh shadows and the tracer — use this one sun.
#
#   py_material(json) -> json string
#     Input:  {"name": "water"}  (or {"names": [...]})
#     Output: {"rgb":[r,g,b], "reflect":0..100, "water":0..100}
#     The shared material table. reflect100 is how shiny the surface
#     is (the tracer mixes in a reflected ray by that share); water100
#     marks a see-through material for the planner's own bookkeeping.
#
#   py_stats(json) -> json string
#     Input:  {"lod_built":n, "lod_queued":n, "rays":n,
#              "shadow_hits":n, "ms":n}
#     Output: {"line": "text for the debug screen"}
#
# Python reaches the game only through the mc shim (mc.call_host with
# JSON text). A failed call returns {"__error": ...}, never an
# exception across the bridge. This planner needs no host calls at
# all: the glue passes all data in, and reads all results out.

import json
import math

from mc_api import mc


# ------------------------------------------------------------ materials

# (match words, rgb, reflect100, water100). First match wins, most
# specific first — the same rule the JavaScript fallback keeps.
_MATERIALS = [
    (("lava",), (0xE8, 0x5A, 0x1E), 20, 100),
    (("water",), (0x1E, 0x6F, 0xD8), 85, 100),
    (("ice", "packed_ice", "blue_ice"), (0x9F, 0xC8, 0xE8), 60, 30),
    (("glass",), (0xC8, 0xE4, 0xF0), 70, 60),
    (("snow",), (0xE8, 0xE8, 0xE8), 10, 0),
    (("leaves", "grass", "moss", "vine", "fern", "bush"),
     (0x6B, 0xCA, 0x7F), 0, 0),
    (("sand", "gravel"), (0xDB, 0xD7, 0xA5), 0, 0),
    (("dirt", "mud", "clay", "podzol", "mycelium"), (0x5D, 0x40, 0x28), 0, 0),
    (("log", "wood", "plank", "bamboo"), (0x92, 0x5D, 0x36), 5, 0),
    (("stone", "cobble", "brick", "concrete", "deepslate", "nether",
      "basalt", "granite", "diorite", "andesite", "obsidian", "ore",
      "terracotta", "prismarine", "quartz", "purpur", "end_stone"),
     (0x8A, 0x8D, 0x91), 5, 0),
    (("metal", "iron", "gold", "copper", "diamond", "emerald", "netherite"),
     (0xC0, 0xC8, 0xD0), 50, 0),
]


def _material_for_name(name):
    n = (name or "").lower()
    for words, rgb, reflect, water in _MATERIALS:
        for w in words:
            if w in n:
                return {"rgb": list(rgb), "reflect": reflect, "water": water}
    return {"rgb": [0x7C, 0xBD, 0x6B], "reflect": 0, "water": 0}


# ------------------------------------------------------------ sun

def _sun_from_day(day):
    # Vanilla-style sun path: angle 0 at sunrise. The direction
    # points TOWARD the sun (east in the morning, up at noon, west
    # in the evening). "day" is the fraction of the 24000-tick day
    # already passed (6000 = noon in game-clock terms).
    angle = (day - 0.25) % 1.0
    theta = angle * 2.0 * math.pi
    # Sun circles in the X/Y plane, tilted so noon sun is high.
    return [math.cos(theta), math.sin(theta) * 0.85 + 0.12, 0.35]


def _normalise(v):
    length = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) or 1.0
    return [round(c / length, 6) for c in v]


# ------------------------------------------------------------ planning

def _in_band(x, z, cell, px, pz, inner, outer):
    dx = 0
    if px < x:
        dx = x - px
    elif px >= x + cell:
        dx = px - (x + cell) + 1
    dz = 0
    if pz < z:
        dz = z - pz
    elif pz >= z + cell:
        dz = pz - (z + cell) + 1
    d2 = dx * dx + dz * dz
    return inner * inner <= d2 < outer * outer


def _yaw_score(x, z, cell, px, pz, yaw_deg):
    # 0 = straight ahead, 1 = behind. yaw follows the game's own
    # convention: 0 faces +Z (south), 90 faces -X (west).
    yaw = math.radians(yaw_deg)
    fx = -math.sin(yaw)
    fz = math.cos(yaw)
    cx = x + cell / 2.0 - px
    cz = z + cell / 2.0 - pz
    length = math.hypot(cx, cz)
    if length < 1e-6:
        return 0.0
    dot = (cx * fx + cz * fz) / length
    return (1.0 - dot) / 2.0


@mc.register("py_plan")
def py_plan(json_text):
    data = json.loads(json_text) if json_text else {}
    px, pz = data.get("cam") or [0, 0]
    yaw = float(data.get("yaw") or 0.0)
    cells = []
    counts = {}
    for ring in data.get("rings") or []:
        cell = int(ring["cell"])
        inner = int(ring["inner"])
        outer = int(ring["outer"])
        start_x = px - outer
        start_z = pz - outer
        ring_cells = []
        gz = start_z - (start_z % cell)
        while gz < pz + outer:
            gx = start_x - (start_x % cell)
            while gx < px + outer:
                if _in_band(gx, gz, cell, px, pz, inner, outer):
                    ring_cells.append(
                        {"ring": ring["id"], "x": gx, "z": gz, "cell": cell,
                         "_score": _yaw_score(gx, gz, cell, px, pz, yaw)}
                    )
                gx += cell
            gz += cell
        # In-view cells first; ties keep the near-to-far order.
        ring_cells.sort(key=lambda c: c["_score"])
        counts[ring["id"]] = len(ring_cells)
        cells.extend(ring_cells)
    for c in cells:
        c.pop("_score", None)

    # Ray-tracer row bands: split the image height into bands of
    # rt_band rows, top band first (the horizon rows the player
    # mostly sees). The glue traces one band per budget slice.
    rows = []
    rt_rows = int(data.get("rt_rows") or 0)
    rt_band = int(data.get("rt_band") or 8)
    if rt_rows > 0 and rt_band > 0:
        y = 0
        while y < rt_rows:
            rows.append([y, min(rt_rows, y + rt_band)])
            y += rt_band

    day = data.get("day")
    sun = None
    if day is not None:
        sun = _normalise(_sun_from_day(float(day)))
    return json.dumps({"cells": cells, "counts": counts, "rows": rows, "sun": sun})


@mc.register("py_material")
def py_material(json_text):
    data = json.loads(json_text) if json_text else {}
    names = data.get("names")
    if isinstance(names, list):
        out = {"materials": [_material_for_name(n) for n in names]}
        return json.dumps(out)
    return json.dumps(_material_for_name(data.get("name")))


@mc.register("py_stats")
def py_stats(json_text):
    data = json.loads(json_text) if json_text else {}
    built = int(data.get("lod_built") or 0)
    queued = int(data.get("lod_queued") or 0)
    rays = int(data.get("rays") or 0)
    shadow_hits = int(data.get("shadow_hits") or 0)
    ms = data.get("ms")
    line = (f"LOD {built} cells ({queued} queued), RT {rays} rays, "
            f"{shadow_hits} shadow hits")
    if ms is not None:
        line += f", {float(ms):.1f} ms"
    return json.dumps({"line": line})


@mc.register("mc_activate")
def activate(api_json):
    # The glue calls this once. It needs no host calls: it only proves
    # the Python side loaded, then returns so the glue can continue.
    mc.call_host("log", json.dumps("terrain-rt: Python planner ready"))
    return "ok"
