"""Пробные версии, установка и выпуски для сайта обновлений на этом же компьютере. Порядок действий: README.md рядом.

    python desktop/trial/make.py pack       папка нынешней версии и установщик, всё с пробным ключом
    python desktop/trial/make.py install    ставит его тихо в SKALA_TEST_ROOT
    python desktop/trial/make.py site       два выпуска: 1.2.1 и заведомо сломанный 1.2.2-beta.1"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import build  # noqa: E402

SITE, WORK = HERE / "site", HERE / "work"
SIGN = Path(os.environ["CARGO_TARGET_DIR"]) / "debug" / "skala-sign.exe"
ROOT = Path(os.environ.get("SKALA_TEST_ROOT") or Path.home() / "SkalaSlides" / "build" / "проба" / "Скала для зала")
NOTES = "Что нового в этой версии:\n- Программа спрашивает язык песни до распознавания.\n- Обновление прямо из программы и возврат на прежнюю версию."
# Проба не должна видеть настоящую папку данных: её удаление однажды унесло модель и прежние версии презентаций.
os.environ["SKALA_HOME"] = str(WORK / "данные")


def sign(f: Path) -> None:
    subprocess.run([SIGN, "file", f], check=True)


def pack() -> None:
    build._target = lambda: HERE / "bin" / build.VERSION
    build.folder()
    sign(build.FOLDER / "files.json")
    build.setup()


def install() -> None:
    old = ROOT / "uninstall.exe"
    if old.exists():
        # _?= заставляет удаление дождаться конца. Кавычек вокруг него NSIS не понимает, поэтому строка, а не список.
        subprocess.run(f'"{old}" /S _?={ROOT}', check=True)
    shutil.rmtree(ROOT, ignore_errors=True)
    subprocess.run(f'"{build.OUT / "Skala-Setup-x64.exe"}" /S /D={ROOT}', check=True)
    print("установлено в", ROOT)


def publish(version: str, app: str, spoil=None) -> None:
    """Собирает версию настоящим build.py и кладёт архив и подписанный список туда, где их ищет программа."""
    build.VERSION, build.FOLDER, build.ARCHIVE = version, WORK / version, WORK / f"Skala-{version}-x64.zip"
    build._target = lambda: HERE / "bin" / app
    out = build.OUT
    if spoil:
        shutil.rmtree(WORK / "spoiled", ignore_errors=True)
        shutil.copytree(out / "server", WORK / "spoiled" / "server")
        spoil(WORK / "spoiled" / "server")
        build.OUT = WORK / "spoiled"
    try:
        build.folder()
    finally:
        build.OUT = out
    sign(build.FOLDER / "files.json")
    build.archive()
    f = SITE / f"v{version}" / build.ARCHIVE.name
    f.parent.mkdir(parents=True)
    shutil.move(build.ARCHIVE, f)
    card = {"version": version, "channel": "beta" if "-" in version else "stable", "date": time.strftime("%Y-%m-%d"), "notes": NOTES, "size": f.stat().st_size, "sha256": build._digest(f), "data": 1}
    (WORK / "release.json").write_text(json.dumps(card, ensure_ascii=False), encoding="utf-8")
    feed = SITE / "updates" / "versions.json"
    feed.parent.mkdir(exist_ok=True)
    subprocess.run([SIGN, "feed", feed if feed.exists() else "", WORK / "release.json", feed], check=True)


def broken(server: Path) -> None:
    """Вместо сервера чужая программа: запускается и сразу выходит."""
    shutil.copy2(Path(os.environ["SystemRoot"], "System32", "where.exe"), server / "skala-server.exe")


def site() -> None:
    shutil.rmtree(SITE, ignore_errors=True)
    publish("1.2.1", app="1.2.1")
    publish("1.2.2-beta.1", app="1.2.1", spoil=broken)


if __name__ == "__main__":
    WORK.mkdir(exist_ok=True)
    for step in sys.argv[1:]:
        {"pack": pack, "install": install, "site": site}[step]()
