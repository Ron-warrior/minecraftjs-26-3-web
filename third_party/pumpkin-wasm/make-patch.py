#!/usr/bin/env python
"""Regenerate compat/pumpkin.patch from .build/pumpkin (pristine) and .build/tree.

The patch must keep the CRLF bytes of the sources: the Windows `diff` in Git
Bash reads files as text and drops CR, and `patch` then rejects the result with
"different line endings". This script diffs raw bytes as latin-1 text instead.

    python tools/pumpkin-wasm/make-patch.py
"""

import difflib
import os

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.join(HERE, '.build')
OLD = 'pumpkin'
NEW = 'tree'
OUT = os.path.join(HERE, 'compat', 'pumpkin.patch')

SKIP_DIRS = {'target', 'compat', 'pumpkin-wasm-tab', 'pumpkin-wasm-server', '.git', 'assets'}
SKIP_NAMES = {'Cargo.lock'}
SKIP_SUFFIX = ('.orig', '.rej')


def walk(top):
    for dirpath, dirnames, filenames in os.walk(top):
        here = os.path.relpath(dirpath, top)
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            if name in SKIP_NAMES or name.endswith(SKIP_SUFFIX):
                continue
            rel = name if here == '.' else os.path.join(here, name)
            yield rel.replace(os.sep, '/')


def read(path):
    if not os.path.exists(path):
        return None
    with open(path, 'rb') as handle:
        return handle.read()


def main():
    old_files = set(walk(os.path.join(BASE, OLD)))
    new_files = set(walk(os.path.join(BASE, NEW)))
    chunks = []
    for rel in sorted(old_files | new_files):
        old = read(os.path.join(BASE, OLD, rel))
        new = read(os.path.join(BASE, NEW, rel))
        if old == new:
            continue
        if (old and b'\0' in old) or (new and b'\0' in new):
            print('skipped binary file ' + rel)
            continue
        old_text = '' if old is None else old.decode('latin1')
        new_text = '' if new is None else new.decode('latin1')
        body = list(
            difflib.unified_diff(
                old_text.splitlines(keepends=True),
                new_text.splitlines(keepends=True),
                fromfile=(OLD + '/' + rel) if old is not None else '/dev/null',
                tofile=(NEW + '/' + rel) if new is not None else '/dev/null',
                n=3,
            )
        )
        if not body:
            continue
        if not body[-1].endswith('\n'):
            body[-1] += '\n\\ No newline at end of file\n'
        chunks.append('diff -ruN %s/%s %s/%s\n' % (OLD, rel, NEW, rel) + ''.join(body))
    with open(OUT, 'wb') as handle:
        handle.write(''.join(chunks).encode('latin1'))
    print('wrote %s (%d files)' % (OUT, len(chunks)))


if __name__ == '__main__':
    main()
