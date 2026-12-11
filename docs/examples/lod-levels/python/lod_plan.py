# LOD Levels — Python planner. Runs in Pyodide inside the game.
#
# The JavaScript glue (main.js) loads this file with loadPythonModule
# (see app/js/modules/python-host.js) and calls the functions below
# through the bridge:
#
#   py_plan(json)  -> json string
#     Input:  {"cam":[x,z], "edge": blocks, "rings":[{"id","cell","inner","outer"}]}
#     Output: {"cells":[{"ring","x","z","cell"}...], "counts":{ring: n}}
#     Decides which coarse cells each ring must cover this tick.
#     The glue feeds those cells to buildCell(). Splitting the plan
#     into Python keeps the maths easy to read and easy to change.
#
#   py_color(json) -> json string
#     Input:  {"name": "grass_block"}
#     Output: {"rgb": [r, g, b]}
#     The block-name colour table. Edit it to recolour the distance
#     terrain without touching the Rust or the JavaScript.
#
#   py_stats(json) -> json string
#     Input:  {"built": n, "queued": n, "ms": n}
#     Output: {"line": "text for the debug screen"}
#     Turns raw build numbers into one short status line.
#
# Python reaches the game only through the mc shim (mc.call_host with
# JSON text). A failed call returns {"__error": ...}, never an exception
# across the bridge. This planner needs no host calls at all: the glue
# passes all data in, and reads all results out.

import json

from mc_api import mc


def _colour_for_name(name):
    n = (name or "").lower()
    if "water" in n or "lava" in n:
        return [0x1E, 0x6F, 0xD8]
    if "snow" in n or "ice" in n:
        return [0xE8, 0xE8, 0xE8]
    if "leaves" in n or "grass" in n or "moss" in n or "vine" in n:
        return [0x6B, 0xCA, 0x7F]
    if "sand" in n or "gravel" in n:
        return [0xDB, 0xD7, 0xA5]
    if "dirt" in n or "mud" in n or "clay" in n:
        return [0x5D, 0x40, 0x28]
    if "log" in n or "wood" in n or "plank" in n:
        return [0x92, 0x5D, 0x36]
    if (
        "stone" in n
        or "cobble" in n
        or "brick" in n
        or "concrete" in n
        or "deepslate" in n
        or "nether" in n
    ):
        return [0x8A, 0x8D, 0x91]
    return [0x7C, 0xBD, 0x6B]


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


@mc.register("py_plan")
def py_plan(json_text):
    data = json.loads(json_text) if json_text else {}
    px, pz = data.get("cam") or [0, 0]
    cells = []
    counts = {}
    for ring in data.get("rings") or []:
        cell = int(ring["cell"])
        inner = int(ring["inner"])
        outer = int(ring["outer"])
        start_x = px - outer
        start_z = pz - outer
        n = 0
        gz = start_z - (start_z % cell)
        while gz < pz + outer:
            gx = start_x - (start_x % cell)
            while gx < px + outer:
                if _in_band(gx, gz, cell, px, pz, inner, outer):
                    cells.append(
                        {"ring": ring["id"], "x": gx, "z": gz, "cell": cell}
                    )
                    n += 1
                gx += cell
            gz += cell
        counts[ring["id"]] = n
    return json.dumps({"cells": cells, "counts": counts})


@mc.register("py_color")
def py_color(json_text):
    data = json.loads(json_text) if json_text else {}
    return json.dumps({"rgb": _colour_for_name(data.get("name"))})


@mc.register("py_stats")
def py_stats(json_text):
    data = json.loads(json_text) if json_text else {}
    built = int(data.get("built") or 0)
    queued = int(data.get("queued") or 0)
    ms = data.get("ms")
    line = f"built {built} cells, {queued} queued"
    if ms is not None:
        line += f", {float(ms):.1f} ms"
    return json.dumps({"line": line})


@mc.register("mc_activate")
def activate(api_json):
    # The glue calls this once. It needs no host calls: it only proves
    # the Python side loaded, then returns so the glue can continue.
    mc.call_host("log", json.dumps("lod-levels: Python planner ready"))
    return "ok"
