"""Проверяет установщик: ставит без вопросов, открывает программу, ставит поверх, удаляет. Данные человека обязаны остаться.

    python desktop/check_setup.py <Skala-Setup-x64.exe> [запись песни] [язык]

Устанавливает по-настоящему: ярлык в меню «Пуск» и строка в «Установленных приложениях». Поэтому там, где «Скала»
уже установлена, работать отказывается."""

from __future__ import annotations

import os
import subprocess
import sys
import time
import winreg
from pathlib import Path

HERE = Path(__file__).resolve().parent
KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\SkalaSlides"
MENU = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Скала.lnk"


def shown() -> dict[str, str]:
    """Что Windows знает о программе."""
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, KEY) as k:
            return {name: winreg.QueryValueEx(k, name)[0] for name in ("DisplayName", "DisplayVersion", "InstallLocation", "QuietUninstallString")}
    except OSError:
        return {}


def run(*command: str) -> None:
    subprocess.run(command, check=True, timeout=600)


def main(setup: Path, song: list[str]) -> None:
    if shown():
        sys.exit(f"«Скала» здесь уже установлена: {shown()['InstallLocation']}. Проверка её удалила бы.")
    data = Path.home() / "SkalaSlides"
    keep = data / "projects" / "проверка-установщика.txt"
    keep.parent.mkdir(parents=True, exist_ok=True)
    keep.write_text("это презентация человека", encoding="utf-8")
    try:
        started = time.time()
        run(str(setup), "/S")
        about = shown()
        root = Path(about["InstallLocation"])
        assert about["DisplayName"] == "Скала" and MENU.exists()
        print(f"  ок: установлена версия {about['DisplayVersion']} за {time.time() - started:.0f} с в {root}")
        run("node", str(HERE / "check.mjs"), str(root), *song)
        run(str(setup), "/S")
        assert len(list((root / "versions").iterdir())) == 1
        print("  ок: повторная установка поверх")
        # Удаление копирует себя во временную папку и сразу возвращается, поэтому ждём результата.
        run(str(root / "uninstall.exe"), "/S")
        for _ in range(120):
            if not root.exists() and not shown() and not MENU.exists():
                break
            time.sleep(0.5)
        assert not root.exists() and not shown() and not MENU.exists(), f"после удаления осталось: {[*root.rglob('*')][:5]}"
        assert keep.read_text(encoding="utf-8") == "это презентация человека"
        print("  ок: удалена без следа, презентации на месте")
    finally:
        keep.unlink(missing_ok=True)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]).resolve(), sys.argv[2:])
