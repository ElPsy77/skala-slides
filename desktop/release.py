"""Номер, описание и карточка выпуска. Запускает сборка на GitHub: .github/workflows/desktop.yml.

    python desktop/release.py number stable|beta     назначает этой сборке номер и печатает его
    python desktop/release.py notes                  печатает, что нового
    python desktop/release.py card <архив> <куда>    карточка выпуска для списка версий"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "server" / "skala" / "__init__.py"


def _git(*args: str) -> list[str]:
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True, encoding="utf-8").stdout.splitlines()


def current() -> str:
    return re.search(r'__version__ = "([^"]+)"', SOURCE.read_text(encoding="utf-8"))[1]


def number(channel: str, base: str, tags: list[str], run: int) -> str:
    """Обычный номер берётся из исходников. Пробный идёт перед ним: 1.3.0-beta.57 старее, чем 1.3.0."""
    released = f"v{base}" in tags
    if channel == "stable":
        if released:
            sys.exit(f"Версия {base} уже выпущена. Поднимите номер (server/skala/__init__.py, web/package.json, desktop/Cargo.toml) и опишите её в CHANGELOG.md.")
        return base
    if released:
        major, minor, patch = map(int, base.split("."))
        base = f"{major}.{minor}.{patch + 1}"
    return f"{base}-beta.{run}"


def section(changelog: str, version: str) -> str:
    m = re.search(rf"^## {re.escape(version)}\b[^\n]*\n(.*?)(?=^## |\Z)", changelog, re.M | re.S)
    return m[1].strip() if m else ""


def notes(version: str, changelog: str, commits: list[str]) -> str:
    base, _, trial = version.partition("-")
    text = section(changelog, base)
    if trial:
        return "Пробная сборка.\n\n" + (text or "\n".join(f"- {c}" for c in commits))
    return text or sys.exit(f"В CHANGELOG.md нет раздела «## {version}». Опишите, что изменилось для людей.")


def card(version: str, archive: Path, text: str) -> dict:
    data = int(re.search(r"DATA_FORMAT: u32 = (\d+)", (ROOT / "desktop" / "core" / "src" / "lib.rs").read_text(encoding="utf-8"))[1])
    with open(archive, "rb") as f:
        sha256 = hashlib.file_digest(f, "sha256").hexdigest()
    return {"version": version, "channel": "beta" if "-" in version else "stable", "date": time.strftime("%Y-%m-%d", time.gmtime()), "notes": text, "size": archive.stat().st_size, "sha256": sha256, "data": data}


def _notes() -> str:
    last = next(iter(_git("tag", "--list", "v*", "--sort=-creatordate", "--merged")), "")
    commits = _git("log", "--no-merges", "--format=%s", *([f"{last}..HEAD"] if last else ["-n", "20"]))
    return notes(current(), (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), commits)


if __name__ == "__main__":
    sys.stdout.reconfigure(newline="\n")  # номер сверяет bash. Лишний \r из Windows он на GitHub убирает сам, но полагаться на это не будем
    match sys.argv[1:]:
        case ["number", ("stable" | "beta") as channel]:
            version = number(channel, current(), _git("tag", "--list", "v*"), int(os.environ.get("GITHUB_RUN_NUMBER", "0")))
            SOURCE.write_text(SOURCE.read_text(encoding="utf-8").replace(f'"{current()}"', f'"{version}"'), encoding="utf-8", newline="\n")
            print(version)
        case ["notes"]:
            print(_notes())
        case ["card", archive, out]:
            Path(out).write_text(json.dumps(card(current(), Path(archive), _notes()), ensure_ascii=False), encoding="utf-8", newline="\n")
        case _:
            sys.exit(__doc__)
