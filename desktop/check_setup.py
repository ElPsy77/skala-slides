"""Проверяет установщик: ставит без вопросов, открывает программу, ставит поверх, удаляет тихо и через окно с галочками.

    python desktop/check_setup.py <Skala-Setup-x64.exe> [запись песни] [язык]

Устанавливает по-настоящему: ярлык в меню «Пуск» и строка в «Установленных приложениях». Поэтому там, где «Скала»
уже установлена, работать отказывается. Папка данных у проверки своя, временная: настоящую SkalaSlides она не видит.
Чем бы проверка ни кончилась, программу, временную папку и свои следы в корзине она убирает."""

from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
import tempfile
import time
import winreg
from collections.abc import Callable
from ctypes import wintypes
from pathlib import Path

HERE = Path(__file__).resolve().parent
KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\SkalaSlides"
MENU = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Скала.lnk"

# Что бывает в папке данных. Галочки при удалении касаются только последних трёх строк.
KEPT = {"projects", "audio", "assets", "trash", "logs"}
MODEL = {"models", "gpu"}
SETTINGS = {"desktop.json", "webview", "updates"}
COPIES = {"backups", "update-copies"}

TITLE = "Удаление «Скалы»"
PAGE, COPIES_TOO = "настройки программы", "Убрать копии?"  # по этим словам узнаём страницу с галочками и вопрос после неё
OK, ONLY_OK, YES, NO = 1, 2, 6, 7  # у сообщения с единственной кнопкой «ОК» её номер тот же, что у «Отмены»
WM_COMMAND, BM_SETCHECK = 0x111, 0xF1
user32 = ctypes.WinDLL("user32")
user32.EnumChildWindows.argtypes = (wintypes.HWND, ctypes.c_void_p, wintypes.LPARAM)
user32.SendMessageW.argtypes = user32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)


def step(text: str) -> None:
    print(f"  ок: {text}", flush=True)


def wait(what: str, look: Callable[[], object], seconds: float = 60) -> None:
    end = time.monotonic() + seconds
    while not look():
        assert time.monotonic() < end, f"не дождался: {what}"
        time.sleep(0.2)


def run(*command: str) -> None:
    subprocess.run(command, check=True, timeout=600)


def shown() -> dict[str, str]:
    """Что Windows знает о программе."""
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, KEY) as k:
            return {name: winreg.QueryValueEx(k, name)[0] for name in ("DisplayName", "DisplayVersion", "InstallLocation", "QuietUninstallString")}
    except OSError:
        return {}


# --- окно удаления -------------------------------------------------------------------
def windows(parent: int | None = None) -> list[tuple[int, str]]:
    """Видимые окна или части одного окна: описатель и надпись."""
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(h: int, _: int) -> bool:
        text = ctypes.create_unicode_buffer(500)
        user32.GetWindowTextW(wintypes.HWND(h), text, 500)
        if user32.IsWindowVisible(wintypes.HWND(h)):
            found.append((h, text.value))
        return True

    user32.EnumChildWindows(parent, each, 0)
    return found


def dialogs() -> list[int]:
    return [h for h, title in windows() if title.startswith(TITLE)]


def answer(words: str, button: int, *ticks: str) -> None:
    """Ждёт окно с этими словами, ставит галочки и нажимает кнопку."""
    found: list[int] = []
    wait(f"окно «{words}»", lambda: found.extend(h for h in dialogs() if any(words in text for _, text in windows(h))) or found, 20)
    time.sleep(0.3)
    for tick in ticks:
        user32.SendMessageW(next(h for h, text in windows(found[0]) if tick in text), BM_SETCHECK, 1, 0)
    user32.PostMessageW(found[0], WM_COMMAND, button, 0)
    if words != PAGE:  # страница с галочками видна и под вопросом: дальше идём, когда он закрылся
        wait(f"окно «{words}» закрылось", lambda: not user32.IsWindow(wintypes.HWND(found[0])), 10)


# --- корзина ----------------------------------------------------------------------------
def in_bin(folder: Path) -> list[tuple[Path, Path]]:
    """Папка в корзине: запись $I… с прежним путём и само содержимое $R… рядом с ней."""
    was = "\\".join(folder.parts[-2:])
    notes = [note for note in Path(folder.drive + "\\$Recycle.Bin").glob("*/$I*") if note.read_bytes()[28:].decode("utf-16-le", "ignore").rstrip("\0").endswith(was)]
    return [(note, note.with_name("$R" + note.name[2:])) for note in notes]


# --- проверка -----------------------------------------------------------------------------
def fill(home: Path) -> None:
    for name in KEPT | MODEL | SETTINGS | COPIES:
        if name.endswith(".json"):
            (home / name).write_text("{}", encoding="utf-8")
        else:
            (home / name).mkdir(exist_ok=True)
            (home / name / "файл.txt").write_text(name, encoding="utf-8")


def gone(root: Path) -> bool:
    return not root.exists() and not shown() and not MENU.exists()


def left(home: Path) -> set[str]:
    """Что осталось в папке данных, и осталось ли целым."""
    names = {f.name for f in home.iterdir()}
    assert all(f.is_file() or (f / "файл.txt").read_text(encoding="utf-8") == f.name for f in home.iterdir()), "папка опустела"
    return names


def by_window(setup: Path, root: Path, *answers: tuple) -> None:
    """Ставит программу и удаляет её так, как это делает человек: через окно."""
    run(str(setup), "/S")
    subprocess.Popen([root / "uninstall.exe"])
    for one in answers:
        answer(*one)
    wait("программа удалена", lambda: gone(root))
    # Последняя страница ждёт «Закрыть». Окно удаления живёт отдельным процессом: он держит временную папку.
    wait("окно удаления закрылось", lambda: [user32.PostMessageW(h, WM_COMMAND, OK, 0) for h in dialogs()] == [], 20)


def main(setup: Path, song: list[str]) -> None:
    if shown():
        sys.exit(f"«Скала» здесь уже установлена: {shown()['InstallLocation']}. Проверка её удалила бы.")
    home = Path(tempfile.mkdtemp(prefix="скала данные "))
    os.environ["SKALA_HOME"] = str(home)  # видят и установщик, и удаление
    everything = KEPT | MODEL | SETTINGS | COPIES
    try:
        fill(home)
        started = time.time()
        run(str(setup), "/S")
        about = shown()
        root = Path(about["InstallLocation"])
        assert about["DisplayName"] == "Скала" and MENU.exists()
        step(f"установлена версия {about['DisplayVersion']} за {time.time() - started:.0f} с в {root}")
        # Обновление кладёт программу удаления из папки версии на место прежней. Раз она та же, всё проверенное ниже верно и для неё.
        assert (root / "uninstall.exe").read_bytes() == (root / "versions" / about["DisplayVersion"] / "uninstall.bin").read_bytes(), "в папке версии другая программа удаления"
        # На новой Windows библиотек Visual C++ нет, а на машинах GitHub есть: сама программа их отсутствия здесь не заметит.
        for exe in (root / "Skala.exe", root / "versions" / about["DisplayVersion"] / "Skala.exe"):
            assert b"vcruntime140" not in exe.read_bytes().lower(), f"{exe} просит библиотеки Visual C++: на новом компьютере не откроется"
        run("node", str(HERE / "check.mjs"), str(root), *song)
        run(str(setup), "/S")
        assert len(list((root / "versions").iterdir())) == 1
        step("повторная установка поверх")
        # Удаление копирует себя во временную папку и сразу возвращается, поэтому ждём результата.
        run(str(root / "uninstall.exe"), "/S")
        wait("программа удалена", lambda: gone(root))
        assert left(home) == everything
        step("удалена тихо и без следа, все данные на месте")

        by_window(setup, root, (PAGE, OK))
        assert left(home) == everything
        step("удалена через окно без галочек, все данные на месте")

        by_window(setup, root, (PAGE, OK, "модель распознавания", "настройки программы"))
        assert left(home) == KEPT | COPIES
        step("с галочками «модель» и «настройки» ушли только они")

        fill(home)
        # «Нет» возвращает к галочкам, и они остаются такими, какими их поставили.
        by_window(setup, root, (PAGE, OK, "резервные копии"), (COPIES_TOO, NO), (PAGE, OK), (COPIES_TOO, YES))
        assert left(home) == everything - COPIES
        for name in COPIES:
            found = in_bin(home / name)
            assert len(found) == 1 and (found[0][1] / "файл.txt").read_text(encoding="utf-8") == name, f"{name} нет в корзине"
        step("с галочкой «резервные копии» они лежат в корзине целыми, остальное на месте")

        # У папки, открытой по сети, корзины нет: копии обязаны остаться, а человек узнать об этом.
        network = Path(rf"\\127.0.0.1\{home.drive[0]}$", *home.parts[1:])
        if network.exists():
            fill(home)
            os.environ["SKALA_HOME"] = str(network)
            by_window(setup, root, (PAGE, OK, "резервные копии"), (COPIES_TOO, YES), ("остались на месте", ONLY_OK))
            assert left(home) == everything
            step("корзина не приняла копии: они остались на месте, и об этом сказано")
        else:
            print("  пропущено: отказ корзины. Свой диск по сети виден только администратору.")
    finally:
        sweep(home)


def sweep(home: Path) -> None:
    """Убирает всё, что поставила проверка, даже если она упала посередине."""
    for h in dialogs():
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(wintypes.HWND(h), ctypes.byref(pid))
        subprocess.run(["taskkill", "/F", "/PID", str(pid.value)], check=False, capture_output=True)
    if root := shown().get("InstallLocation"):
        subprocess.run(["powershell", "-NoProfile", "-Command", f"Get-Process | Where-Object {{ $_.Path -like '{root}\\*' }} | Stop-Process -Force"], check=False)
        # _?= заставляет удаление дождаться конца. Кавычек вокруг него NSIS не понимает, поэтому строка, а не список.
        subprocess.run(f'"{root}\\uninstall.exe" /S _?={root}', check=False, timeout=120)
        shutil.rmtree(root, ignore_errors=True)
    for name in COPIES:
        for note, thing in in_bin(home / name):
            shutil.rmtree(thing, ignore_errors=True)
            note.unlink(missing_ok=True)
    shutil.rmtree(home, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]).resolve(), sys.argv[2:])
