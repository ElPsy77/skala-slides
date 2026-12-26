"""Номер версии один на всю программу: сервер, интерфейс, окно и установщик."""

import json
import re
from pathlib import Path

from skala import __version__

ROOT = Path(__file__).resolve().parents[2]


def test_every_part_has_the_same_version():
    package = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))["version"]
    lock = json.loads((ROOT / "web" / "package-lock.json").read_text(encoding="utf-8"))["version"]
    window = re.search(r'^version = "([^"]+)"', (ROOT / "desktop" / "Cargo.toml").read_text(encoding="utf-8"), re.M)[1]
    assert {package, lock, window} == {__version__}


def test_presentations_and_the_window_agree_on_the_format():
    """По этому числу программа решает, можно ли вернуться на прежнюю версию."""
    window = re.search(r"DATA_FORMAT: u32 = (\d+)", (ROOT / "desktop" / "core" / "src" / "lib.rs").read_text(encoding="utf-8"))[1]
    types = (ROOT / "web" / "src" / "core" / "types.ts").read_text(encoding="utf-8")
    assert re.search(r"^\s*version: (\d+);", types, re.M)[1] == window
