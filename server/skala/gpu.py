"""Ускорение на видеокарте NVIDIA для настольной версии.

В установщике движок только для процессора: раздавать библиотеки NVIDIA вместе с программой нельзя.
Их берём из прежней установки (install.bat ставил их в venv) или скачиваем с PyPI, когда человек попросит.
Версия в браузере сюда не заглядывает: у неё библиотеки ставит install."""

from __future__ import annotations

import importlib.util
import logging
import re
import shutil
import subprocess
import sys
import zipfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path, PurePosixPath
from typing import Any

log = logging.getLogger("skala.gpu")

PACKED = bool(getattr(sys, "frozen", False))  # сервер собран PyInstaller, то есть это настольная версия
TAG = f"cp{sys.version_info.major}{sys.version_info.minor}"
MIN_DRIVER, MIN_MEMORY = 580, 3500  # те же пределы, что в scripts/install.ps1


@dataclass(frozen=True)
class Part:
    """Пакет PyPI, закреплённый за точным файлом."""

    package: str
    version: str
    url: str
    size: int
    sha256: str

    @property
    def folder(self) -> str:
        return f"{self.package}-{self.version}"

    @property
    def info(self) -> str:
        return f"{self.package.replace('-', '_')}-{self.version}.dist-info"


@dataclass(frozen=True)
class Card:
    name: str
    driver: int
    memory: int  # МБ


def _pypi(package: str, version: str, place: str, tag: str, size: int, sha256: str) -> Part:
    name = f"{package.replace('-', '_')}-{version}-{tag}-win_amd64.whl"
    return Part(package, version, f"https://files.pythonhosted.org/packages/{place}/{name}", size, sha256)


# Движок свой для каждой версии Python, остальное общее. Версии те же, что в requirements-gpu.txt.
_ENGINES = {
    "cp312": _pypi("onnxruntime-gpu", "1.32.0", "ee/3b/6ce3c2548db5f8f3e639373640fa7f7fcdbcbce7b754971c0b293ab105b5", "cp312-cp312", 157765830, "d8bc5d7668872889d605c1e7253581e021db7dea41a142ad2ab78d6d96f3f289"),
    "cp314": _pypi("onnxruntime-gpu", "1.32.0", "b9/58/d5c8662e1ca5a5ce06ae202dc9c92959f2cd1f4491c2c1fd80297edd7cf3", "cp314-cp314", 158530311, "03905e264ed72ac091b8b77acbfa7cc191cedf912c27c6fd26ee25e7b877b53b"),
}
_LIBRARIES = [
    _pypi("nvidia-cuda-runtime", "13.5.76", "37/8c/a1a67a5279c74ee8c81645b7525f20fe9a7470015d5af6c6a0146a9b6977", "py3-none", 2799982, "424d690b162ede9cfca058fb9f48a195d34cd67a424040a75fceb467b5caf9c8"),
    _pypi("nvidia-nvjitlink", "13.5.79", "8c/e0/386cbba6ed9cf24475c44c4e85275c5e3c07fdc7a398c5dc6468cacadb39", "py3-none", 42267627, "999db16f69b485ca0ce1c81fbdd28a308137662d8f6585790ab75b49510c83b8"),
    _pypi("nvidia-cuda-nvrtc", "13.5.79", "9c/ee/fe8d7ad2c5b1622f468679ac61f2d45e046c93e9c53db5a22e8049ce1a02", "py3-none", 50215425, "2c0103d6359b7e4cc772545e61cc0e0c7eb2cc5c20065bd6439293f20eea969f"),
    _pypi("nvidia-curand", "10.4.5.76", "49/96/71bef818c70455998976d4d45e1d270e1d231e65fa849c681564600ec2fd", "py3-none", 77153122, "8f74e097b9e3670f5caebf6fe244e89966bbbfb8c1b622da87f0be1b5e9adf1a"),
    _pypi("nvidia-cufft", "12.5.0.65", "29/cc/bcf51cdb1086e551c63af58ec0cd2d2bdf97c1e7319f7f751ef7cd028375", "py3-none", 165610015, "4c14de5c90208d5d50c1e2edaa2be6777d9bc7938974a55add94606c0ce20ef7"),
    _pypi("nvidia-cublas", "13.11.0.59", "a9/c8/1cffcc871945b15f841dc38b0667cc9c47581e355765f6a334e5718bdf5f", "py3-none", 382714188, "d588500dea1bbb55139862456cfb9d869c984ffd408a28f04351a47f19eec3b0"),
    _pypi("nvidia-cudnn-cu13", "9.29.0.40", "72/1f/be49a32a69014d8fb1d11542928deb9bb23c187c8164a3b4d091d33986a4", "py3-none", 408467699, "62d58751d449331dd064c94935a8c89b39c8812b27c10b793e1c457f7a87b0c5"),
]
ALL_PARTS = [*_ENGINES.values(), *_LIBRARIES]
PARTS = [_ENGINES[TAG], *_LIBRARIES] if TAG in _ENGINES else []

used: list[Path] = []  # папки, из которых взят движок этой копии программы


@lru_cache(maxsize=1)
def card() -> Card | None:
    """Первая видеокарта NVIDIA. Спрашиваем у программы, которую ставит сам драйвер."""
    tool = shutil.which("nvidia-smi")
    if not tool:
        return None
    try:
        r = subprocess.run(
            [tool, "--query-gpu=name,driver_version,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.match(r"\s*(.+?)\s*,\s*(\d+)[\d.]*\s*,\s*(\d+)", r.stdout)
    return Card(m[1], int(m[2]), int(m[3])) if m else None


def _why_not(c: Card) -> str:
    if c.memory < MIN_MEMORY:
        return "У видеокарты мало памяти, поэтому песни слушает процессор."
    if c.driver < MIN_DRIVER:
        return f"Драйвер видеокарты старый ({c.driver}, нужен {MIN_DRIVER} или новее). Обновите его, и песни будут распознаваться быстрее."
    return ""


def _kept(name: str) -> bool:
    """Что нужно из пакета: сам движок, библиотеки и условия, на которых их дали."""
    p = PurePosixPath(name)
    return p.parts[0] == "onnxruntime" or p.suffix.lower() == ".dll" or (p.parts[0].endswith(".dist-info") and ("licen" in name.lower() or p.name in ("RECORD", "WHEEL")))


def _whole(packages: Path, part: Part) -> bool:
    """Пакет из прежней установки на месте, целиком и для той же версии Python."""
    info = packages / part.info
    try:
        rows = [line.rsplit(",", 2) for line in (info / "RECORD").read_text(encoding="utf-8").splitlines()]
        wheel = (info / "WHEEL").read_text(encoding="utf-8") if part.package.startswith("onnxruntime") else ""
        sizes = {r[0]: int(r[2]) for r in rows if len(r) == 3 and r[2] and r[0].lower().endswith((".dll", ".pyd"))}
        return (not wheel or f"Tag: {TAG}-" in wheel) and bool(sizes) and all((packages / n).stat().st_size == s for n, s in sizes.items())
    except (OSError, ValueError):
        return False


def _where(home: Path, part: Part) -> Path | None:
    own = home / "gpu" / part.folder
    if own.is_dir():
        return own
    packages = home / "venv" / "Lib" / "site-packages"
    return packages if _whole(packages, part) else None


def folders(home: Path) -> list[Path | None]:
    return [_where(home, p) for p in PARTS]


def missing(home: Path) -> list[Part]:
    return [p for p, f in zip(PARTS, folders(home)) if f is None]


def unpack(wheel: Path, home: Path, part: Part) -> None:
    """Папка появляется сразу целой: до переименования программа её не видит."""
    dest = home / "gpu" / part.folder
    temp = dest.with_name(f".{part.folder}.part")
    shutil.rmtree(temp, ignore_errors=True)
    with zipfile.ZipFile(wheel) as z:
        z.extractall(temp, [n for n in z.namelist() if not n.endswith("/") and _kept(n)])
    temp.replace(dest)


def state(home: Path) -> dict[str, Any] | None:
    """Что сказать человеку. None: видеокарты NVIDIA нет, и говорить не о чем."""
    c = card() if PACKED else None
    if c is None:
        return None
    left = sum(p.size for p in missing(home))
    return {"card": c.name, "why": _why_not(c), "ready": not left, "used": bool(used), "left": left}


def use(home: Path) -> bool:
    """Берёт движок для видеокарты вместо встроенного. Если какой-то уже загружен, поздно: два в одном процессе не живут."""
    if "onnxruntime" in sys.modules:
        return bool(used)
    c = card() if PACKED else None
    if c is None or _why_not(c) or not PARTS or None in (found := folders(home)):
        return False
    init = found[0] / "onnxruntime" / "__init__.py"
    spec = importlib.util.spec_from_file_location("onnxruntime", init, submodule_search_locations=[str(init.parent)])
    module = importlib.util.module_from_spec(spec)
    sys.modules["onnxruntime"] = module
    try:
        spec.loader.exec_module(module)
    except Exception:
        log.exception("движок для видеокарты не загружается, беру встроенный")
        for name in [n for n in sys.modules if n.split(".")[0] == "onnxruntime"]:
            del sys.modules[name]
        return False
    used[:] = found
    return True
