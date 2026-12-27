"""Сборка настольной версии. Что делает каждый шаг, см. docs/desktop.md.

    python desktop/build.py window     окно и запускатель (cargo)
    python desktop/build.py server     сервер вместе с Python (PyInstaller)
    python desktop/build.py folder     папка версии: окно, сервер, программа удаления (нужен NSIS), лицензии и files.json
    python desktop/build.py archive    архив для обновления
    python desktop/build.py setup      установщик (нужен NSIS)

Без имени шага выполняет первые три. Результат лежит вне папки программы: SKALA_OUT или SkalaSlides/build/out."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import licenses

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "desktop"
OUT = Path(os.environ.get("SKALA_OUT") or Path.home() / "SkalaSlides" / "build" / "out")
VERSION = re.search(r'__version__ = "([^"]+)"', (ROOT / "server" / "skala" / "__init__.py").read_text(encoding="utf-8"))[1]
DATA_FORMAT = int(re.search(r"DATA_FORMAT: u32 = (\d+)", (DESKTOP / "core" / "src" / "lib.rs").read_text(encoding="utf-8"))[1])
FOLDER = OUT / "versions" / VERSION
ARCHIVE = OUT / f"Skala-{VERSION}-x64.zip"


def run(*command, **env) -> None:
    print(">", *command, flush=True)
    subprocess.run([str(c) for c in command], check=True, cwd=DESKTOP, env={**os.environ, **env})  # из desktop: там rust-toolchain.toml


def server() -> None:
    silent = _target() / "skala_silent.dll"
    if not silent.is_file():
        sys.exit("Нет пустышки вместо x264 и x265. Сначала шаг window, и не одновременно с этим.")
    # Чистый PATH: иначе PyInstaller берёт библиотеки Visual C++ из первой попавшейся программы, например из Java.
    # Папка Python последняя: рядом с ним лежит своя vcruntime140, старее той, что нужна ONNX Runtime.
    windows = os.environ["SystemRoot"]
    clean = os.pathsep.join([str(Path(windows, "System32")), windows, str(Path(sys.executable).parent)])
    run(sys.executable, "-m", "PyInstaller", "--noconfirm", "--log-level", "WARN", "--distpath", OUT, "--workpath", OUT / "work", DESKTOP / "server" / "skala-server.spec", PATH=clean, SKALA_SILENT=str(silent))


def window() -> None:
    run("cargo", "build", "--release", "--locked", "-p", "skala-app", "-p", "skala-launcher", "-p", "skala-silent", SKALA_VERSION=VERSION)


def _target() -> Path:
    return Path(os.environ.get("CARGO_TARGET_DIR") or DESKTOP / "target") / "release"


def _digest(f: Path) -> str:
    with open(f, "rb") as s:
        return hashlib.file_digest(s, "sha256").hexdigest()


def folder() -> None:
    """Собирает папку версии и список её файлов. Подписывают потом именно список."""
    shutil.rmtree(FOLDER, ignore_errors=True)
    FOLDER.mkdir(parents=True)
    shutil.copytree(OUT / "server", FOLDER / "server")
    shutil.copy2(_target() / "skala-app.exe", FOLDER / "Skala.exe")
    shutil.copy2(_target() / "skala-launcher.exe", FOLDER / "launcher.exe")
    spare = OUT / "remover.exe"
    _nsis(spare, f"/DREMOVER={FOLDER / 'uninstall.bin'}")  # не .exe: из папки версии она удалила бы не то, что нужно
    spare.unlink()
    licenses.write(FOLDER / "licenses")
    files = {f.relative_to(FOLDER).as_posix(): [f.stat().st_size, _digest(f)] for f in sorted(FOLDER.rglob("*")) if f.is_file()}
    about = {"version": VERSION, "channel": "beta" if "-" in VERSION else "stable", "date": time.strftime("%Y-%m-%d"), "data": DATA_FORMAT, "files": files}
    (FOLDER / "files.json").write_text(json.dumps(about, ensure_ascii=False, indent=0), encoding="utf-8", newline="\n")
    print(f"{FOLDER}: {len(files)} файлов, {sum(s for s, _ in files.values()) / 1e6:.0f} МБ")


def archive() -> None:
    if not (FOLDER / "files.json.sig").is_file():
        sys.exit("Список файлов не подписан: нет files.json.sig. Программа такое обновление не примет.")
    with zipfile.ZipFile(ARCHIVE, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in sorted(FOLDER.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(FOLDER).as_posix())
    print(f"{ARCHIVE}: {ARCHIVE.stat().st_size / 1e6:.0f} МБ, SHA-256 {_digest(ARCHIVE)}")


def _makensis() -> str:
    places = [os.environ.get("MAKENSIS"), shutil.which("makensis"), Path.home() / "SkalaSlides/build/nsis/makensis.exe", r"C:\Program Files (x86)\NSIS\makensis.exe"]
    return next((str(p) for p in places if p and Path(p).is_file()), None) or sys.exit("Нужен NSIS 3: https://nsis.sourceforge.io. Путь к makensis.exe можно дать в переменной MAKENSIS.")


def _nsis(out: Path, *more: str) -> None:
    numbers = ".".join((*re.findall(r"\d+", VERSION), "0", "0")[:4])
    run(_makensis(), "/V2", "/WX", "/INPUTCHARSET", "UTF8", f"/DVERSION={VERSION}", f"/DNUMBERS={numbers}", f"/DSOURCE={FOLDER}", f"/DOUTFILE={out}", *more, DESKTOP / "installer" / "setup.nsi")


def setup(*more: str) -> None:
    """Установщик кладёт ту же папку версии, что и обновление. more: ключи для makensis, ими пользуются пробы."""
    out = OUT / "Skala-Setup-x64.exe"
    _nsis(out, *more)
    print(f"{out}: {out.stat().st_size / 1e6:.0f} МБ, SHA-256 {_digest(out)}")


STEPS = {"window": window, "server": server, "folder": folder, "archive": archive, "setup": setup}

if __name__ == "__main__":
    for step in sys.argv[1:] or ["window", "server", "folder"]:
        started = time.time()
        STEPS[step]()
        print(f"{step}: {time.time() - started:.0f} с", flush=True)
