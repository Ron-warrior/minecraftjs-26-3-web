# mcjs-module {"id":"hello-python","name":"Hello Python","version":"1","core":"core@1","entry":"hello-python.py","type":"py","description":"Says hello in chat when a world starts. Python runs through Pyodide."}

import json

from mc_api import mc


@mc.register("mc_activate")
def activate(api_json):
    # api_json is JSON text. This example does not need the api object.
    # To call the game from Python, write:
    #   mc.call_host("chat", json.dumps({"text": "Hello from Python"}))
    # mc.call_host returns JSON text. A failed call returns
    # {"__error": "..."} instead of raising an error.
    mc.call_host("log", json.dumps("hello-python loaded"))
    return "ok"
