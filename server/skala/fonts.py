"""Какие шрифты есть: встроенные в программу и установленные в Windows, с казахскими буквами или без."""

from __future__ import annotations

import io
import json
import os
import sys
import threading
import zipfile
from pathlib import Path
from typing import Any

from .pptx_fonts import EMBEDDABLE, font_files
from .storage import write_atomic

_KAZAKH = {ord(c) for c in "ӘәҒғҚқҢңӨөҰұҮүҺһІі"}
_RUSSIAN = {ord(c) for c in "АЯаяЁёЙйЫы"}
_CYRILLIC_BIT = 1 << 9
_EAST_ASIAN_BITS = 1 << 27 | 1 << 24  # китайские, японские и корейские шрифты только засоряют список


def _registry_files() -> list[Path]:
    if sys.platform != "win32":
        return []
    import winreg

    system = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
    found: set[Path] = set()
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            with winreg.OpenKey(root, key) as k:
                for i in range(winreg.QueryInfoKey(k)[1]):
                    value = winreg.EnumValue(k, i)[1]
                    if isinstance(value, str) and value.lower().endswith((".ttf", ".otf", ".ttc")):
                        found.add(Path(value) if os.path.isabs(value) else system / value)
        except OSError:
            continue
    return sorted(found)


def _read(file: Path) -> list[dict[str, Any]]:
    from fontTools.ttLib import TTCollection, TTFont

    out = []
    try:
        fonts = TTCollection(str(file), lazy=True).fonts if file.suffix.lower() == ".ttc" else [TTFont(str(file), lazy=True)]
        for f in fonts:
            if not f["OS/2"].ulUnicodeRange1 & _CYRILLIC_BIT or f["OS/2"].ulUnicodeRange2 & _EAST_ASIAN_BITS:
                continue  # таблицы букв у больших шрифтов читаются долго, лишние не открываем
            letters = f.getBestCmap() or {}
            if not _RUSSIAN <= letters.keys():
                continue
            family = f["name"].getDebugName(1)
            if family and not family.startswith("@"):
                bold = bool(f["OS/2"].fsSelection & 0x20) or f["OS/2"].usWeightClass >= 600
                out.append({"family": family, "bold": bold, "kazakh": _KAZAKH <= letters.keys()})
    except Exception:  # битый файл шрифта не повод ломать список
        return []
    return out


class FontList:
    def __init__(self, resources: Path, cache: Path):
        self.resources, self.cache = resources, cache
        self._installed: list[dict[str, Any]] | None = None
        self._lock = threading.Lock()

    def warm(self) -> None:
        threading.Thread(target=self.installed, daemon=True, name="skala-fonts").start()

    def installed(self) -> list[dict[str, Any]]:
        with self._lock:
            if self._installed is None:
                self._installed = self._scan()
            return self._installed

    def _known(self) -> dict[str, Any]:
        try:
            known = json.loads(self.cache.read_text(encoding="utf-8"))
            return known if isinstance(known, dict) else {}
        except (OSError, ValueError):
            return {}

    def _scan(self) -> list[dict[str, Any]]:
        known, fresh = self._known(), {}
        for file in _registry_files():
            try:
                key = f"{file}|{file.stat().st_mtime_ns}"
            except OSError:
                continue
            fresh[key] = known[key] if key in known else _read(file)
        if fresh.keys() != known.keys():
            try:
                write_atomic(self.cache, json.dumps(fresh, ensure_ascii=False))
            except OSError:
                pass
        families: dict[str, dict[str, Any]] = {}
        for f in (x for found in fresh.values() for x in found):
            x = families.setdefault(f["family"], {"family": f["family"], "bold": False, "kazakh": True})
            x["bold"] = x["bold"] or f["bold"]
            x["kazakh"] = x["kazakh"] and f["kazakh"]
        return sorted(families.values(), key=lambda x: x["family"].lower())

    def all(self) -> list[dict[str, Any]]:
        own = [{"family": f, "bold": True, "kazakh": True, "bundled": True} for f in ("Arial", *EMBEDDABLE)]
        names = {f["family"] for f in own}
        return own + [{**f, "bundled": False} for f in self.installed() if f["family"] not in names]

    def files(self, family: str) -> bytes | None:
        """Архив с файлами шрифта, чтобы поставить его на другой компьютер."""
        files = font_files(self.resources, family)
        if files is None:
            return None
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for f in (*files.values(), self.resources / "fonts" / f"{EMBEDDABLE[family]}-OFL.txt"):
                z.write(f, f.name)
        return out.getvalue()
