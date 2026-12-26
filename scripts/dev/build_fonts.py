"""Готовит шрифты из исходников Google Fonts: статические TTF для встраивания в PPTX
и WOFF2 для браузера. Запускается один раз разработчиком; результат лежит в ресурсах.

У PT Serif имя зарезервировано автором: изменённый шрифт так называть нельзя, поэтому он копируется как есть.

    pip install brotli
    python scripts/dev/build_fonts.py <папка с исходными TTF> <папка ресурсов>
"""

import shutil
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

FAMILIES = {
    "Montserrat": "Montserrat.ttf",
    "Roboto Condensed": "RobotoCondensed.ttf",
    "Golos Text": "GolosText.ttf",
    "Oswald": "Oswald.ttf",
    "Arimo": "Arimo.ttf",
}
# латиница, кириллица с казахскими буквами, знаки препинания, стрелки и валюта не нужны
KEEP = [*range(0x20, 0x250), *range(0x2B0, 0x370), *range(0x400, 0x530), *range(0x2000, 0x2070), 0x20B8, 0x20AC, 0x2116, 0x2122, 0x2212]


def trim(font: TTFont) -> TTFont:
    o = Options()
    o.layout_features = ["*"]
    o.name_IDs = ["*"]
    o.name_languages = ["*"]
    o.notdef_outline = True
    o.glyph_names = False
    s = Subsetter(o)
    s.populate(unicodes=KEEP)
    s.subset(font)
    return font


def rename(font: TTFont, family: str, bold: bool) -> None:
    style = "Bold" if bold else "Regular"
    name = font["name"]
    for i in (16, 17, 21, 22, 25):
        name.removeNames(nameID=i)
    for i, v in {
        1: family,
        2: style,
        3: f"{family} {style}; Skala",
        4: f"{family} {style}" if bold else family,
        6: f"{family.replace(' ', '')}-{style}",
    }.items():
        name.removeNames(nameID=i)
        name.setName(v, i, 3, 1, 0x409)
        name.setName(v, i, 1, 0, 0)
    os2 = font["OS/2"]
    os2.usWeightClass = 700 if bold else 400
    os2.fsSelection = (os2.fsSelection & ~0b1100001) | (0b0100000 if bold else 0b1000000)
    font["head"].macStyle = 1 if bold else 0


def main(src: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for family, file in FAMILIES.items():
        slug = family.replace(" ", "")
        for bold in (False, True):
            font = instancer.instantiateVariableFont(TTFont(src / file), {"wght": 700 if bold else 400})
            rename(trim(font), family, bold)
            base = out / f"{slug}-{'Bold' if bold else 'Regular'}"
            if family != "Arimo":  # Arial есть на любом компьютере с Office, встраивать незачем
                font.save(f"{base}.ttf")
            font.flavor = "woff2"
            font.save(f"{base}.woff2")
            print(base.name, Path(f"{base}.woff2").stat().st_size)
        lic = src / f"{slug}-OFL.txt"
        (out / f"{slug}-OFL.txt").write_bytes(lic.read_bytes())
    for name in ("PTSerif-Regular.ttf", "PTSerif-Bold.ttf", "PTSerif-OFL.txt"):
        shutil.copyfile(src / name, out / name)
    ui = trim(TTFont(src / "GolosText.ttf"))
    ui.flavor = "woff2"
    ui.save(out / "GolosText-Variable.woff2")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
