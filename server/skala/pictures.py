"""Картинки для фона: проверка, поворот по данным камеры, разумный размер."""

from __future__ import annotations

import hashlib
import io
import re
import warnings
from pathlib import Path
from typing import Any, BinaryIO

from PIL import Image, ImageOps, UnidentifiedImageError

from .config import MAX_IMAGE_BYTES, Paths
from .storage import write_atomic

_ID = re.compile(r"^[0-9a-f]{24}$")
_MAX_SIDE = (3840, 2160)
_MAX_PIXELS = 150_000_000
MIME = {".jpg": "image/jpeg", ".png": "image/png"}


class PictureError(Exception):
    """Сообщение показывается пользователю как есть."""


class Pictures:
    def __init__(self, paths: Paths):
        self.folder = paths.assets

    def path(self, pid: str) -> Path | None:
        if isinstance(pid, str) and _ID.match(pid):
            for suffix in MIME:
                f = self.folder / f"{pid}{suffix}"
                if f.is_file():
                    return f
        return None

    def add(self, stream: BinaryIO) -> dict[str, Any]:
        data = stream.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES:
            raise PictureError(f"Картинка слишком большая. Предел: {MAX_IMAGE_BYTES // 1024 // 1024} МБ.")
        pid = hashlib.sha256(data).hexdigest()[:24]
        im = ImageOps.exif_transpose(_open(data))
        im.thumbnail(_MAX_SIDE, Image.Resampling.LANCZOS)
        out = io.BytesIO()
        if im.has_transparency_data and im.convert("RGBA").getextrema()[3][0] < 255:
            suffix = ".png"
            im.convert("RGBA").save(out, "PNG")
        else:  # пересохранение заодно убирает координаты съёмки
            suffix = ".jpg"
            im.convert("RGB").save(out, "JPEG", quality=92, subsampling=0)
        write_atomic(self.folder / f"{pid}{suffix}", out.getvalue())
        return {"id": pid, "width": im.width, "height": im.height}

    def adopt(self, name: str, data: bytes) -> bool:
        """Картинка из файла проекта: имя уже выдано, меняются только проверка и запись."""
        stem, _, ext = name.partition(".")
        if not _ID.match(stem) or f".{ext}" not in MIME or len(data) > MAX_IMAGE_BYTES:
            return False
        try:
            im = _open(data)
        except PictureError:
            return False
        if MIME[f".{ext}"] != Image.MIME.get(im.format or ""):
            return False
        if self.path(stem) is None:
            write_atomic(self.folder / name, data)
        return True


def _open(data: bytes) -> Image.Image:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            im = Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP", "BMP", "GIF", "TIFF"))
            if im.width * im.height > _MAX_PIXELS:
                raise PictureError("В картинке слишком много точек. Уменьшите её и загрузите снова.")
            im.load()
        return im
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise PictureError("Не удалось открыть картинку. Подойдут JPG, PNG и WebP; фото HEIC сначала сохраните как JPG.") from None
