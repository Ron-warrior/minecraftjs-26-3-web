#!/usr/bin/env python3
"""Write main.wasm for the WASM Add example.

The .wasm file is a tiny WebAssembly module with one export:

    (func (export "add") (param i32 i32) (result i32)
      local.get 0
      local.get 1
      i32.add)

This script encodes those instructions as bytes. It uses only the
Python standard library. Run it in this folder:

    python3 build_wasm.py

It writes main.wasm next to this script. Then run
../../tools/build-example-packs.mjs to pack the zip file.
"""

import struct
from pathlib import Path


def section(code, payload):
    return bytes([code]) + varuint(len(payload)) + payload


def varuint(value):
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def name(text):
    raw = text.encode("utf-8")
    return varuint(len(raw)) + raw


# Type section: one type, (param i32 i32) (result i32).
types = section(1, varuint(1) + b"\x60" + varuint(2) + b"\x7f\x7f" + varuint(1) + b"\x7f")

# Function section: one function with that type.
functions = section(3, varuint(1) + varuint(0))

# Export section: export "add" as function 0.
exports = section(7, varuint(1) + name("add") + b"\x00" + varuint(0))

# Code section: one body. local.get 0, local.get 1, i32.add, end.
body = varuint(0) + b"\x20\x00" + b"\x20\x01" + b"\x6a" + b"\x0b"
code = section(10, varuint(1) + varuint(len(body)) + body)

wasm = b"\x00asm\x01\x00\x00\x00" + types + functions + exports + code

out = Path(__file__).resolve().parent / "main.wasm"
out.write_bytes(wasm)
print("wrote " + str(out) + " (" + str(len(wasm)) + " bytes)")
