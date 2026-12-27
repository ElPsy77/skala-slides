"""Номер выпуска и сам выпуск. Запускает сборка на GitHub: .github/workflows/desktop.yml.

    python desktop/release.py number stable|beta     назначает этой сборке номер и печатает его
    python desktop/release.py publish <коммит>       выпускает собранное в SKALA_OUT и вносит в список версий"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from collections.abc import Sequence
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "server" / "skala" / "__init__.py"
LIST, SPARE = "versions.json", "versions-spare.json"  # программа читает первый


def _git(*args: str) -> list[str]:
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True, encoding="utf-8").stdout.splitlines()


def current() -> str:
    return re.search(r'__version__ = "([^"]+)"', SOURCE.read_text(encoding="utf-8"))[1]


def number(channel: str, base: str, tags: list[str], run: int, here: Sequence[str] = ()) -> str:
    """Обычный номер берётся из исходников. Пробный идёт перед ним: 1.3.0-beta.57 старее, чем 1.3.0.
    here: метки этого самого коммита. Своя метка здесь значит, что выпуск оборвался и его повторяют."""
    released = f"v{base}" in tags
    if channel == "stable":
        if released and f"v{base}" not in here:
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


def gh(*args: object, check: bool = True) -> bool:
    return subprocess.run(["gh", *map(str, args)], check=check).returncode == 0


def seal(old: Path, card: Path, new: Path) -> None:
    """Вносит выпуск в список версий и подписывает список. Тот же архив второй раз не вносит."""
    subprocess.run([new.parent / "sign" / "release" / "skala-sign.exe", "feed", old, card, new], check=True)


def publish(version: str, commit: str, text: str, out: Path) -> None:
    """Выпускает версию и вносит её в список, из которого о ней узнаёт программа.
    Связь может пропасть на любом шаге: повтор доведёт дело до конца и ничего не выпустит дважды."""
    tag, archive, old = f"v{version}", out / f"Skala-{version}-x64.zip", out / "lists"
    released = gh("api", "--silent", f"repos/{{owner}}/{{repo}}/releases/tags/{tag}", check=False)
    print(f"{tag}: {'уже вышла, осталось внести её в список' if released else 'ещё не выходила'}", flush=True)
    if released:
        # Архив собран заново и немного отличается, а людям достанется тот, что уже вышел: в список идёт его сумма.
        gh("release", "download", tag, "--pattern", archive.name, "--dir", out, "--clobber")
    (out / "card.json").write_text(json.dumps(card(version, archive, text), ensure_ascii=False), encoding="utf-8", newline="\n")
    # Список готов до выпуска: не скачается прежний или не подойдёт ключ, и люди ничего не увидят.
    gh("release", "download", "updates", "--pattern", "versions*.json", "--dir", old, "--clobber")
    known = next(f for f in (old / LIST, old / SPARE) if f.is_file())
    seal(known, out / "card.json", out / LIST)
    if not released:
        (out / "notes.md").write_text(text, encoding="utf-8", newline="\n")
        kind = "--prerelease" if "-" in version else "--latest"
        gh("release", "create", tag, "--target", commit, "--title", version, "--notes-file", out / "notes.md", kind, out / "Skala-Setup-x64.exe", archive, out / "SHA256SUMS.txt")
    # Прежний файл gh сначала удаляет. Тот, из которого взят список, заменяем последним: оборвётся посередине, и список уцелеет в другом.
    shutil.copyfile(out / LIST, out / SPARE)
    for name in sorted((LIST, SPARE), key=lambda name: name == known.name):
        gh("release", "upload", "updates", out / name, "--clobber")


def _notes() -> str:
    tags = _git("tag", "--list", "v*", "--sort=-creatordate", "--merged")
    last = next((t for t in tags if t != f"v{current()}"), "")  # своя метка уже стоит, если выпуск повторяют
    commits = _git("log", "--no-merges", "--format=%s", *([f"{last}..HEAD"] if last else ["-n", "20"]))
    return notes(current(), (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), commits)


if __name__ == "__main__":
    sys.stdout.reconfigure(newline="\n")  # номер сверяет bash. Лишний \r из Windows он на GitHub убирает сам, но полагаться на это не будем
    match sys.argv[1:]:
        case ["number", ("stable" | "beta") as channel]:
            version = number(channel, current(), _git("tag", "--list", "v*"), int(os.environ.get("GITHUB_RUN_NUMBER", "0")), _git("tag", "--points-at", "HEAD"))
            SOURCE.write_text(SOURCE.read_text(encoding="utf-8").replace(f'"{current()}"', f'"{version}"'), encoding="utf-8", newline="\n")
            print(version)
        case ["publish", commit]:
            publish(current(), commit, _notes(), Path(os.environ["SKALA_OUT"]))
        case _:
            sys.exit(__doc__)
