#!/usr/bin/env python3
"""Generate the Worker's embedded brain from the single source.

daddy-brain.js (repo root) is the ONLY hand-edited brain. The
Worker's SYSTEM and MODES constants are generated from it by this
script at deploy time; the script verifies the generated text
parses back byte-identical to the source before it writes
anything. Three hand-kept copies of the brain drifted once (the
anti-tame rule went stale in the live Worker, 2026-12-05) — that
failure mode is now structurally impossible.

Usage: python3 training/tools/build_worker.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BRAIN = ROOT / "daddy-brain.js"
WORKER = ROOT / "worker" / "daddy-worker.js"
BEGIN = "/* === GENERATED BRAIN — from daddy-brain.js, do not edit by hand === */"
END = "/* === END GENERATED BRAIN === */"


def load_brain():
    text = BRAIN.read_text(encoding="utf-8")
    m = re.search(r"window\.DN_BRAIN = (\{.*\});?\s*$", text, re.S)
    if not m:
        sys.exit("daddy-brain.js: DN_BRAIN object not found")
    return json.loads(m.group(1))


def main():
    brain = load_brain()
    system, modes = brain["system"], brain["modes"]
    block = (
        BEGIN + "\n"
        + "const SYSTEM = " + json.dumps(system, ensure_ascii=True) + ";\n"
        + "const MODES = " + json.dumps(modes, ensure_ascii=True, indent=1) + ";\n"
        + END
    )
    src = WORKER.read_text(encoding="utf-8")
    if BEGIN in src:
        new = re.sub(re.escape(BEGIN) + r".*?" + re.escape(END),
                     lambda _: block, src, flags=re.S)
    else:
        # First generation: replace the hand-kept SYSTEM/MODES consts.
        new = re.sub(r'const SYSTEM = "(?:[^"\\]|\\.)*";',
                     lambda _: block, src, count=1)
        new = re.sub(r"const MODES = \{.*?\};", "", new, count=1, flags=re.S)
    # Verify: the generated worker must parse back to the same brain.
    m = re.search(r'const SYSTEM = ("(?:[^"\\]|\\.)*");', new)
    if not m or json.loads(m.group(1)) != system:
        sys.exit("verification FAILED: generated SYSTEM does not match source")
    mm = re.search(r"const MODES = (\{.*?\});", new, re.S)
    if not mm or json.loads(mm.group(1)) != modes:
        sys.exit("verification FAILED: generated MODES does not match source")
    WORKER.write_text(new, encoding="utf-8")
    import hashlib
    print("worker brain generated from daddy-brain.js | system chars:",
          len(system), "| sha256:", hashlib.sha256(system.encode()).hexdigest()[:16],
          "| verified identical")


if __name__ == "__main__":
    main()
