"""Встраивание шрифтов в PPTX, чтобы на чужом компьютере текст выглядел так же."""

from __future__ import annotations

import io
import struct
from pathlib import Path

from fontTools.ttLib import TTFont

# Шрифты из ресурсов программы. Arial есть везде, где есть PowerPoint, его не встраиваем.
EMBEDDABLE = {
    "Montserrat": "Montserrat",
    "Roboto Condensed": "RobotoCondensed",
    "Golos Text": "GolosText",
    "Oswald": "Oswald",
    "PT Serif": "PTSerif",
}


def font_files(resources: Path, family: str) -> dict[str, Path] | None:
    slug = EMBEDDABLE.get(family)
    if not slug:
        return None
    files = {"regular": resources / "fonts" / f"{slug}-Regular.ttf", "bold": resources / "fonts" / f"{slug}-Bold.ttf"}
    return files if all(f.is_file() for f in files.values()) else None


def eot(ttf: bytes) -> bytes:
    """Оборачивает TTF в контейнер EOT 2.2 без сжатия: именно его PowerPoint хранит как .fntdata."""
    font = TTFont(io.BytesIO(ttf), lazy=True)
    os2, head, name = font["OS/2"], font["head"], font["name"]
    p = os2.panose
    panose = bytes(
        [
            p.bFamilyType,
            p.bSerifStyle,
            p.bWeight,
            p.bProportion,
            p.bContrast,
            p.bStrokeVariation,
            p.bArmStyle,
            p.bLetterForm,
            p.bMidline,
            p.bXHeight,
        ]
    )

    def field(name_id: int) -> bytes:
        s = (name.getDebugName(name_id) or "").encode("utf-16-le")
        return struct.pack("<H", len(s)) + s

    body = panose
    body += struct.pack("<BBIHH", 1, 1 if os2.fsSelection & 1 else 0, os2.usWeightClass, os2.fsType, 0x504C)
    body += struct.pack("<IIII", os2.ulUnicodeRange1, os2.ulUnicodeRange2, os2.ulUnicodeRange3, os2.ulUnicodeRange4)
    body += struct.pack("<II", getattr(os2, "ulCodePageRange1", 0), getattr(os2, "ulCodePageRange2", 0))
    body += struct.pack("<I", head.checkSumAdjustment) + b"\0" * 16
    for name_id in (1, 2, 5, 4):
        body += b"\0\0" + field(name_id)
    body += b"\0\0" + struct.pack("<H", 0)  # корневая строка: без привязки к сайту
    body += struct.pack("<II", 0x50475342, 0)  # сумма пустой корневой строки («BSGP»), страница EUDC
    body += struct.pack("<HHII", 0, 0, 0, 0)  # подпись и шрифт EUDC не используются
    size = 16 + len(body) + len(ttf)
    return struct.pack("<IIII", size, len(ttf), 0x00020002, 0) + body + ttf
