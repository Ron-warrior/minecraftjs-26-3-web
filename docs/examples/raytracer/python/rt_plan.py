# Raytracer — Python planner. Runs in Pyodide inside the game.
#
# The JavaScript glue (main.js) loads this file as a Python helper
# in the same pack, and calls the functions below through the bridge:
#
#   py_sun(json)  -> json string
#     Input:  {"worldTime": ticks}
#     Output: {"dir": [x, y, z], "exposure": f, "name": "day"}
#     Sun direction from the world clock, following the game clock:
#     6000 ticks = morning low in the east, 12000 = noon, 18000 =
#     sunset. Night clamps to a dim moon-like exposure.
#
#   py_plan(json)  -> json string
#     Input:  {"cam": [x, y, z], "grid": [w, h, d], "budgetMs": f,
#              "image": [w, h]}
#     Output: {"bands": [[y0, y1], ...], "rows": n, "band": i}
#     Which horizontal image bands to trace this frame, budgeted by
#     rows the glue can afford. The glue treats this as an ordering
#     hint and always stays inside its own millisecond budget.
#
#   py_material(json)  -> json string
#     Input:  {"name": "grass_block"}
#     Output: {"id": n, "reflect": f, "rgb": [r, g, b]}
#     The block-name material table, mirroring the glue palette:
#     0 air  1 grass  2 dirt  3 stone  4 sand  5 wood  6 leaves
#     7 water  8 glass/ice  9 snow  10 lava  11 other.
#
#   py_stats(json)  -> json string
#     Input:  {"rays": n, "samples": n, "hits": n, "ms": n}
#     Output: {"line": "text for the debug screen"}
#
# Python reaches the game only through the mc shim (mc.call_host with
# JSON text). A failed call returns {"__error": ...}, never an exception
# across the bridge. This planner needs no host calls at all: the glue
# passes all data in, and reads all results out.

import json
import math

from mc_api import mc


def _sun_for_time(world_time):
    t = float(world_time or 6000)
    # Follow the game clock: morning (6000 ticks) is angle 0 with
    # the sun low in the east, noon is near overhead (12000), sunset
    # is at 18000, and night runs to the next morning.
    # Wrap into one day first, then the game easing. Without the
    # wrap a tick count past 24000 lands on the wrong part of the
    # cycle (angle 0.785 at t=0 instead of 0.0) and the picture
    # goes night dark at what should be morning.
    f = ((t % 24000.0) + 24000.0) % 24000.0 / 24000.0 - 0.25
    if f < 0:
        f += 1.0
    g = 1.0 - (math.cos(f * math.pi) + 1.0) / 2.0
    angle = f + (g - f) / 3.0
    # Sun path: rises in +x, crosses overhead, sets in -x.
    theta = angle * 2.0 * math.pi
    x = math.cos(theta)
    y = math.sin(theta)
    z = 0.35
    length = math.sqrt(x * x + y * y + z * z) or 1.0
    x, y, z = x / length, y / length, z / length
    # Game sun brightness (render/sky.js sunBrightness, no rain):
    # 0.2 at night bottom up to 1.0 at noon. The old ladder clamped
    # the whole night half to 0.22 and went dark beside a lit game.
    f1 = 1.0 - (math.cos(angle * math.pi * 2.0) * 2.0 + 0.2)
    f1 = min(1.0, max(0.0, f1))
    f1 = 1.0 - f1
    exposure = min(1.0, max(0.2, f1 * 0.8 + 0.2))
    if y > 0.15:
        name = "day"
    elif y > -0.25:
        name = "dawn/dusk"
    else:
        name = "night"
    return {"dir": [x, y, z], "exposure": exposure, "name": name, "angle": angle}


@mc.register("py_sun")
def py_sun(json_text):
    data = json.loads(json_text) if json_text else {}
    return json.dumps(_sun_for_time(data.get("worldTime")))


@mc.register("py_plan")
def py_plan(json_text):
    data = json.loads(json_text) if json_text else {}
    image = data.get("image") or [176, 99]
    height = int(image[1]) if len(image) > 1 else 99
    budget_ms = float(data.get("budgetMs") or 4.0)
    # Rough cost model: each row of 176 rays costs a fraction of a
    # millisecond. Keep every band at a whole number of screen rows.
    rows = max(1, int(budget_ms * 14))
    rows = min(rows, height)
    bands = []
    y = 0
    while y < height:
        bands.append([y, min(height, y + rows)])
        y += rows
    return json.dumps({"bands": bands, "rows": rows, "totalRows": height})


def _material_for_name(name):
    n = (name or "").lower()
    if not n or n == "air":
        return (0, 0.0, [0.0, 0.0, 0.0])
    if "lava" in n or "fire" in n or "glowstone" in n or "lantern" in n or "torch" in n:
        return (10, 0.0, [1.0, 0.42, 0.08])
    if "water" in n:
        return (7, 0.65, [0.12, 0.35, 0.85])
    if "glass" in n or "ice" in n:
        return (8, 0.75, [0.75, 0.90, 0.95])
    if "snow" in n:
        return (9, 0.05, [0.91, 0.91, 0.91])
    if "leaves" in n or "vine" in n:
        return (6, 0.0, [0.42, 0.79, 0.50])
    if "grass" in n or "moss" in n:
        return (1, 0.0, [0.49, 0.74, 0.42])
    if "sand" in n or "gravel" in n:
        return (4, 0.0, [0.86, 0.84, 0.65])
    if "log" in n or "wood" in n or "plank" in n or "stem" in n:
        return (5, 0.0, [0.55, 0.38, 0.24])
    if "dirt" in n or "mud" in n or "clay" in n:
        return (2, 0.0, [0.53, 0.33, 0.22])
    if "stone" in n or "cobble" in n or "brick" in n or "concrete" in n or "deepslate" in n or "nether" in n or "ore" in n:
        return (3, 0.02, [0.54, 0.55, 0.57])
    return (11, 0.02, [0.62, 0.55, 0.48])


@mc.register("py_material")
def py_material(json_text):
    data = json.loads(json_text) if json_text else {}
    mid, reflect, rgb = _material_for_name(data.get("name"))
    return json.dumps({"id": mid, "reflect": reflect, "rgb": rgb})


@mc.register("py_stats")
def py_stats(json_text):
    data = json.loads(json_text) if json_text else {}
    rays = int(data.get("rays") or 0)
    hits = int(data.get("hits") or 0)
    ms = data.get("ms")
    line = f"{rays} rays, {hits} hits"
    if ms is not None:
        line += f", {float(ms):.1f} ms"
    return json.dumps({"line": line})


@mc.register("mc_activate")
def activate(api_json):
    # The glue calls this once. It needs no host calls: it only proves
    # the Python side loaded, then returns so the glue can continue.
    mc.call_host("log", json.dumps("raytracer: Python planner ready"))
    return "ok"
