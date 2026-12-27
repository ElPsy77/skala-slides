"""Где лежат данные. Всё тяжёлое и личное хранится вне папки программы,
чтобы OneDrive не пытался синхронизировать модели и песни."""

from __future__ import annotations

import errno
import os
from dataclasses import dataclass
from pathlib import Path

HOST = "127.0.0.1"
PORT = int(os.environ.get("SKALA_PORT", "8765"))
WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
RESOURCES = Path(__file__).resolve().parent / "resources"

# Сервер запустило окно настольной версии: советы «запустите install» там неуместны, такого файла нет.
IN_WINDOW = os.environ.get("SKALA_SHELL") == "1"
HOW_TO_REINSTALL = "Установите её заново: презентации останутся на месте." if IN_WINDOW else "Запустите файл «install» в папке программы."
HOW_TO_REPAIR = "Откройте на главной странице «Настройки» и нажмите «Проверить и починить»." if IN_WINDOW else "Запустите файл «install» в папке программы."

MAX_AUDIO_BYTES = 600 * 1024 * 1024
MAX_IMAGE_BYTES = 40 * 1024 * 1024
MAX_IMPORT_BYTES = 300 * 1024 * 1024
MAX_AUDIO_SECONDS = 60 * 60


@dataclass(frozen=True)
class Paths:
    home: Path

    @property
    def projects(self) -> Path:
        return self.home / "projects"

    @property
    def backups(self) -> Path:
        return self.home / "backups"

    @property
    def trash(self) -> Path:
        return self.home / "trash"

    @property
    def audio(self) -> Path:
        return self.home / "audio"

    @property
    def assets(self) -> Path:
        return self.home / "assets"

    @property
    def models(self) -> Path:
        return self.home / "models"

    @property
    def temp(self) -> Path:
        return self.home / "temp"

    @property
    def logs(self) -> Path:
        return self.home / "logs"

    def ensure(self) -> None:
        for p in (self.home, self.projects, self.backups, self.trash, self.audio, self.assets, self.models, self.temp, self.logs):
            try:
                p.mkdir(parents=True, exist_ok=True)
                os.scandir(p).close()
            except OSError as e:
                if e.errno == errno.ENOSPC:
                    raise
                raise SystemExit(_closed(p, e)) from e


def _closed(folder: Path, why: OSError) -> str:
    """Без папки данных работать нельзя, и человек увидит этот текст как есть. По первой строке причину узнаёт
    и окно настольной версии (desktop/app/src/trouble.rs)."""
    if isinstance(why, PermissionError):
        what_to_do = "К ней нет доступа. Попросите того, кто настраивал компьютер, открыть вам эту папку, и попробуйте снова."
    else:
        what_to_do = "Если её перенесли, верните на место. Если она на другом диске или флешке, подключите их и попробуйте снова."
    return f"Не открывается папка\n{folder}\n\n{what_to_do}"


def default_paths() -> Paths:
    env = os.environ.get("SKALA_HOME")
    return Paths(Path(env) if env else Path.home() / "SkalaSlides")
