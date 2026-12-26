"""Собирает лицензии всего чужого, что едет внутри настольной версии: папка licenses рядом с программой.

Тексты берутся из самих пакетов при сборке, поэтому не отстают от них. Обзор простыми словами: THIRD_PARTY_NOTICES.md."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from collections import defaultdict
from importlib.metadata import distributions
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent
NAMES = re.compile(r"^(licen[cs]e|copying|unlicense|notice|authors|copyright)", re.I)
BUILD_ONLY = {"altgraph", "pefile", "pywin32-ctypes", "pyinstaller-hooks-contrib", "setuptools", "pip"}  # помогают собирать, но сами никуда не едут


def _book(title: str, packages: dict[str, list[str]]) -> str:
    """Одинаковые тексты печатаем один раз, а над ними перечисляем пакеты."""
    texts: dict[str, list[str]] = defaultdict(list)
    for name, found in packages.items():
        for text in found or ["Текст лицензии в пакет не вложен. Она названа в его описании."]:
            texts["\n".join(line.rstrip() for line in text.strip().splitlines())].append(name)
    parts = [f"## {', '.join(dict.fromkeys(names))}\n\n{text}\n" for text, names in sorted(texts.items(), key=lambda x: x[1][0].lower())]
    return f"# {title}\n\n" + "\n".join(parts)


def python() -> str:
    packages = {}
    for d in distributions():
        name = d.metadata["Name"]
        if name.lower() in BUILD_ONLY:
            continue
        files = [f for f in d.files or [] if NAMES.match(f.name) and (".dist-info" in f.parts[0] or len(f.parts) <= 2)]
        packages[f"{name} {d.version}"] = [Path(d.locate_file(f)).read_text(encoding="utf-8", errors="replace") for f in files]
    own = Path(sys.base_prefix) / "LICENSE.txt"
    packages[f"Python {sys.version.split()[0]}"] = [own.read_text(encoding="utf-8", errors="replace")] if own.exists() else []
    return _book("Лицензии пакетов Python внутри skala-server.exe", packages)


def rust() -> str:
    command = ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"]
    data = json.loads(subprocess.run(command, check=True, capture_output=True, encoding="utf-8", cwd=DESKTOP).stdout)
    nodes = {n["id"]: [d["pkg"] for d in n["deps"] if any(k["kind"] is None for k in d["dep_kinds"])] for n in data["resolve"]["nodes"]}
    known = {p["id"]: p for p in data["packages"]}
    queue, seen = [p["id"] for p in data["packages"] if p["name"] in ("skala-app", "skala-launcher", "skala-silent")], set()
    while queue:
        if (one := queue.pop()) not in seen:
            seen.add(one)
            queue += nodes[one]
    packages = {}
    for p in sorted((known[i] for i in seen), key=lambda p: p["name"]):
        if p["source"]:
            files = [f for f in Path(p["manifest_path"]).parent.iterdir() if f.is_file() and NAMES.match(f.name)]
            packages[f"{p['name']} {p['version']} ({p['license'] or 'см. crates.io'})"] = [f.read_text(encoding="utf-8", errors="replace") for f in files]
    return _book("Лицензии библиотек Rust внутри Skala.exe", packages)


def write(folder: Path) -> None:
    folder.mkdir()
    root = DESKTOP.parent
    for f in (root / "LICENSE", root / "THIRD_PARTY_NOTICES.md", *(DESKTOP / "licenses").iterdir()):
        shutil.copy2(f, folder)
    (folder / "python.md").write_text(python(), encoding="utf-8", newline="\n")
    (folder / "rust.md").write_text(rust(), encoding="utf-8", newline="\n")
    shutil.copy2(root / "web" / "dist" / "licenses.md", folder / "web.md")
