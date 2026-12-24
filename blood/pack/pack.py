"""Builds nf as one Windows program that carries its page, fonts, skills and model traits.

  python blood/pack/pack.py OUT.exe                 builds the program and the page
  python blood/pack/pack.py OUT.exe --page FOLDER --program BUILT.exe   takes what is built already
  python blood/pack/pack.py OUT.exe --quick         without the slow optimizations

BLOOD names the compiler, `blood` on PATH without it.
"""

import argparse
import ctypes as C
import gzip
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes as W
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BLOOD = os.environ.get("BLOOD", "blood")
MANIFEST = 24
# Only the window uses them, or some commands: a program that waits for all of them starts slower.
LATE = "d3d12 dxgi DWrite dcomp dwmapi COMCTL32 IMM32 ole32 OLEAUT32 USER32 SHELL32 winsqlite3 icu WS2_32 ADVAPI32".split()
# Opened with the mouse, nf is a window: Windows must not make a console for it.
NO_CONSOLE = b'<consoleAllocationPolicy xmlns="http://schemas.microsoft.com/SMI/2024/WindowsSettings">detached</consoleAllocationPolicy>'


def sources(folder):
    """Blood cannot build from a long path on Windows, nor twice at once in one folder."""
    shutil.copytree(ROOT / "blood", folder / "blood")
    for name in ("workspace.blood", "package.lock"):
        shutil.copy(ROOT / name, folder)
    return folder


def run(folder, *command, **environment):
    done = subprocess.run([str(word) for word in command], cwd=folder, env={**os.environ, **environment}, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"{command[1]} failed:\n{done.stdout}{done.stderr}")


def build_page(folder, out):
    run(sources(folder), "node", "blood/web/build.mjs", out, BLOOD=BLOOD)


def build_program(folder, out, quick):
    slow = [] if quick else ["--opt", "s", "--lto", "full"]
    link = " ".join([*(f"/DELAYLOAD:{name}.dll" for name in LATE), "/OPT:REF", "/OPT:ICF"])
    run(sources(folder), BLOOD, "build", "nf.main", "--release", *slow, "-o", out, _LINK_=link)


def carried(page):
    files = {f"page/{path.relative_to(page).as_posix()}": path for path in page.rglob("*") if path.is_file() and path.name != "board.json"}
    for folder in sorted((ROOT / "skills").glob("nf-*")):
        files |= {f"files/skills/{path.relative_to(ROOT / 'skills').as_posix()}": path for path in folder.rglob("*") if path.is_file()}
    notices = ROOT / "blood/assets/notices"
    files |= {f"files/notices/{path.relative_to(notices).as_posix()}": path for path in notices.rglob("*") if path.is_file()}
    files["files/model-traits.yaml"] = ROOT / "packages/core/src/policy/model-traits.yaml"
    for name in ("LICENSE", "THIRD-PARTY-NOTICES.md"):
        files[f"files/{name}"] = ROOT / name
    return files


def packed(files):
    """As `blood/packed/packed.blood` reads them."""
    bodies, lines = [], []
    for name in sorted(files):
        if " " in name:
            sys.exit(f"a name cannot have spaces: {name}")
        content = files[name].read_bytes()
        body = gzip.compress(content, 9, mtime=0)
        bodies.append(body)
        lines.append(f"{name} {len(body)} {len(content)} {hashlib.sha256(content).hexdigest()}")
    bodies = b"".join(bodies)
    identity = hashlib.sha256("\n".join(lines).encode()).hexdigest()[:12]
    table = "\n".join([identity, *lines]).encode()
    return bodies + table + b"NF-FILES" + b"%08d%08d" % (len(table), len(bodies))


def set_manifest(program):
    content = program.read_bytes()
    start = content.index(b"<assembly ")
    manifest = content[start : content.index(b"</assembly>", start) + len(b"</assembly>")]
    if manifest.count(b"</windowsSettings>") != 1:
        sys.exit("the program's manifest has no settings to add to")
    manifest = manifest.replace(b"</windowsSettings>", NO_CONSOLE + b"</windowsSettings>")
    kernel = C.WinDLL("kernel32", use_last_error=True)
    kernel.BeginUpdateResourceW.restype = W.HANDLE
    kernel.BeginUpdateResourceW.argtypes = [W.LPCWSTR, W.BOOL]
    kernel.UpdateResourceW.argtypes = [W.HANDLE, C.c_void_p, C.c_void_p, W.WORD, C.c_char_p, W.DWORD]
    kernel.EndUpdateResourceW.argtypes = [W.HANDLE, W.BOOL]
    update = kernel.BeginUpdateResourceW(str(program), False)
    if not (update and kernel.UpdateResourceW(update, MANIFEST, 1, 0x409, manifest, len(manifest)) and kernel.EndUpdateResourceW(update, False)):
        sys.exit(f"the manifest cannot be written: {C.WinError(C.get_last_error())}")
    if program.read_bytes().count(b"<assembly ") != 1:
        sys.exit("the program has two manifests")


def main():
    options = argparse.ArgumentParser()
    options.add_argument("out", type=Path)
    options.add_argument("--page", type=Path)
    options.add_argument("--program", type=Path)
    options.add_argument("--quick", action="store_true")
    given = options.parse_args()
    out = given.out.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="nf-", ignore_cleanup_errors=True) as name:
        folder = Path(name)
        program, page = folder / "nf.exe", given.page or folder / "page"
        with ThreadPoolExecutor() as pool:
            works = []
            for part in ("a", "b"):
                (folder / part).mkdir()
            if not given.program:
                works.append(pool.submit(build_program, folder / "a", program, given.quick))
            if not given.page:
                works.append(pool.submit(build_page, folder / "b", page))
            for work in works:
                work.result()
        if given.program:
            shutil.copy(given.program, program)
        if b"vcruntime140" in program.read_bytes().lower():
            sys.exit("the program needs VCRUNTIME140.dll, which a PC may not have")
        set_manifest(program)
        out.write_bytes(program.read_bytes() + packed(carried(page)))
    print(f"{out} ({out.stat().st_size:,} bytes)")


main()
