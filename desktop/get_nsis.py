"""Кладёт NSIS 3.11, которым собирается установщик, в SkalaSlides/build/nsis. Берёт его с зеркала Tauri и сверяет сумму."""

from __future__ import annotations

import hashlib
import io
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

URL = "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip"
SHA256 = "c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1"
PLACE = Path.home() / "SkalaSlides" / "build" / "nsis"

if __name__ == "__main__":
    if not (PLACE / "makensis.exe").is_file():
        data = urllib.request.urlopen(URL, timeout=60).read()
        if hashlib.sha256(data).hexdigest() != SHA256:
            sys.exit("NSIS скачался, но сумма не та. Не распаковываю.")
        temp = PLACE.with_name("nsis.part")
        shutil.rmtree(temp, ignore_errors=True)
        zipfile.ZipFile(io.BytesIO(data)).extractall(temp)
        PLACE.parent.mkdir(parents=True, exist_ok=True)
        next(p.parent for p in temp.rglob("makensis.exe") if p.parent.name != "Bin").rename(PLACE)
        shutil.rmtree(temp, ignore_errors=True)
    print(PLACE / "makensis.exe")
