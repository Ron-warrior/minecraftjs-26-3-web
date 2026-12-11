# WASM Add example

This pack holds one small WebAssembly file. The file exports one
function: `add(a, b)`.

The pack has three files at the zip root:

```
manifest.json
main.js
main.wasm
```

`manifest.json` names the files. `entry` is `main.wasm`. `main` is
`main.js`, the glue file. The glue file builds the imports object and
exports `activate(api)`, like a JavaScript module.

## Rebuild main.wasm

You need Python 3. Run this command in this folder:

```
python3 build_wasm.py
```

The script writes `main.wasm` next to it. It uses only the Python
standard library, so it needs no install step.

## How the .wasm file works

The code below is the same code in `build_wasm.py`. It is plain
WebAssembly text at first.

```wat
(module
  ;; Export one function: add(a, b) -> a + b
  (func (export "add") (param i32 i32) (result i32)
    local.get 0
    local.get 1
    i32.add))
```

The script encodes that small module as bytes. The result is a valid
`.wasm` file. It needs no imports and no memory.
