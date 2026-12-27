"""Готовит пробу обновления: установщик нынешней версии и сайт, где лежат следующая за ней и заведомо сломанная.

    python desktop/trial/make.py

Собранное ложится в SkalaSlides/build/trial. Версии подписаны пробным ключом, он живёт только внутри этого запуска:
открытая половина остаётся в собранной программе, закрытая нигде не записывается. Что проверяют сценарии: README.md рядом."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLACE = Path.home() / "SkalaSlides" / "build" / "trial"  # не в папке проекта: она бывает в OneDrive. То же место знает lib.mjs
# Свои папки сборки: программа с пробным ключом не должна попасть в настоящий установщик.
os.environ |= {"SKALA_OUT": str(PLACE / "out"), "CARGO_TARGET_DIR": str(PLACE / "target"), "SKALA_UPDATE_SOURCE": "http://127.0.0.1:8899"}
# Пробе не нужны ни самый быстрый код, ни самый маленький установщик: без них сборка на пять минут короче, а ведёт себя программа так же.
os.environ |= {"CARGO_PROFILE_RELEASE_LTO": "off", "CARGO_PROFILE_RELEASE_CODEGEN_UNITS": "16"}
sys.path.insert(0, str(HERE.parent))

import build  # noqa: E402

SITE = PLACE / "site"
NOW = build.VERSION.partition("-")[0]
_major, _minor, _patch = map(int, NOW.split("."))
NEXT, BROKEN = f"{_major}.{_minor}.{_patch + 1}", f"{_major}.{_minor}.{_patch + 2}-beta.1"  # такие же номера ждёт lib.mjs
NOTES = "Что нового в этой версии:\n- Программа спрашивает язык песни до распознавания.\n- Обновление прямо из программы и возврат на прежнюю версию."


class Owner:
    """Владелец на один запуск."""

    def __init__(self) -> None:
        build.run("cargo", "build", "--locked", "-p", "skala-sign")
        self._key = ""
        self._key, public = self.sign("trial-key").split()
        os.environ["SKALA_UPDATE_KEY"] = public
        build.run("cargo", "build", "--locked", "-p", "skala-sign")  # с открытым ключом внутри: им проверяется прежний список версий

    def sign(self, *what: str | Path) -> str:
        """Закрытый ключ получает только подпись: в окружение остальных программ он не попадает."""
        tool = PLACE / "target" / "debug" / "skala-sign.exe"
        return subprocess.run([tool, *what], check=True, stdout=subprocess.PIPE, encoding="utf-8", env={**os.environ, "SKALA_SIGN_KEY": self._key}).stdout


def programs() -> None:
    """Окно и запускатель двух версий."""
    for number in (NOW, NEXT):
        build.VERSION = number
        build.window()
        folder = PLACE / "bin" / number
        folder.mkdir(parents=True, exist_ok=True)
        for name in ("skala-app.exe", "skala-launcher.exe"):
            shutil.copy2(PLACE / "target" / "release" / name, folder)


def version(owner: Owner, number: str, app: str, spoil: Callable[[Path], None] | None = None) -> None:
    """Собирает папку версии настоящим build.py и подписывает её."""
    build.VERSION, build.FOLDER, build.ARCHIVE = number, PLACE / "versions" / number, PLACE / f"Skala-{number}-x64.zip"
    build._target = lambda: PLACE / "bin" / app
    out = build.OUT
    if spoil:
        build.OUT = PLACE / "spoiled"
        shutil.rmtree(build.OUT, ignore_errors=True)
        shutil.copytree(out / "server", build.OUT / "server")
        spoil(build.OUT / "server")
    try:
        build.folder()
    finally:
        build.OUT = out
    owner.sign("file", build.FOLDER / "files.json")


def publish(owner: Owner) -> None:
    """Кладёт собранную версию туда, где её ищет программа, и добавляет в подписанный список."""
    build.archive()
    f = SITE / f"v{build.VERSION}" / build.ARCHIVE.name
    f.parent.mkdir(parents=True)
    shutil.move(build.ARCHIVE, f)
    channel = "beta" if "-" in build.VERSION else "stable"
    card = {"version": build.VERSION, "channel": channel, "date": time.strftime("%Y-%m-%d"), "notes": NOTES, "size": f.stat().st_size, "sha256": build._digest(f), "data": build.DATA_FORMAT}
    (PLACE / "release.json").write_text(json.dumps(card, ensure_ascii=False), encoding="utf-8")
    feed = SITE / "updates" / "versions.json"
    feed.parent.mkdir(exist_ok=True)
    print(owner.sign("feed", feed if feed.exists() else "", PLACE / "release.json", feed))


def broken(server: Path) -> None:
    """Вместо сервера чужая программа: запускается и сразу выходит."""
    shutil.copy2(Path(os.environ["SystemRoot"], "System32", "where.exe"), server / "skala-server.exe")


if __name__ == "__main__":
    owner = Owner()
    programs()
    build.server()
    version(owner, NOW, app=NOW)
    build.run(sys.executable, HERE.parent / "get_nsis.py")
    build.setup("/DQUICK")
    shutil.rmtree(SITE, ignore_errors=True)
    version(owner, NEXT, app=NEXT)
    publish(owner)
    version(owner, BROKEN, app=NEXT, spoil=broken)
    publish(owner)
