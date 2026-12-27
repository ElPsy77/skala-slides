"""Аудиотека: приём файлов любых распространённых форматов, декодирование, копия для плеера."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import shutil
from collections.abc import Iterator
from contextlib import contextmanager
from fractions import Fraction
from pathlib import Path
from typing import Any, BinaryIO

import av
import av.error
import numpy as np

from .config import MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, Paths
from .storage import write_atomic

_AID = re.compile(r"^[0-9a-f]{24}$")
# Что современные браузеры проигрывают сами
_BROWSER_CODECS = {"mp3", "mp3float", "aac", "vorbis", "opus", "flac", "pcm_s16le", "pcm_s24le", "pcm_u8", "pcm_f32le"}
_BROWSER_SUFFIXES = {".mp3", ".wav", ".m4a", ".mp4", ".aac", ".ogg", ".oga", ".opus", ".flac", ".webm"}
MIME = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
    ".webm": "audio/webm",
}


class MediaError(Exception):
    """Сообщение показывается пользователю как есть."""


class AudioMissing(MediaError):
    def __init__(self):
        super().__init__("Аудиофайл не найден на этом компьютере. Загрузите его ещё раз.")


@contextmanager
def _open(path: Path | str) -> Iterator[av.container.InputContainer]:
    """Песню открываем сами, а FFmpeg открыть уже ничего не может. Иначе список воспроизведения, склеенный с песней, велел бы
    ему открыть и другие файлы, а путь \\\\сервер\\папка в нём увёл бы Windows на чужой компьютер."""
    with open(path, "rb") as f:
        try:
            c = av.open(f, options={"protocol_whitelist": "none"})
        except (av.error.FFmpegError, ValueError):
            raise MediaError("Этот файл не похож на аудио. Подойдут MP3, WAV, M4A, OGG, FLAC, WMA, а также видео со звуком.") from None
        with c:
            yield c


def decode(path: Path | str, rate: int, layout: str) -> np.ndarray:
    """Звук в float32, форма (каналы, отсчёты)."""
    out: list[np.ndarray] = []
    with _open(path) as c:
        if not c.streams.audio:
            raise MediaError("В файле нет звуковой дорожки.")
        rs = av.AudioResampler(format="fltp", layout=layout, rate=rate)
        try:
            for frame in c.decode(c.streams.audio[0]):
                out.extend(f.to_ndarray() for f in rs.resample(frame))
        except av.error.FFmpegError:
            if not out:  # совсем не читается; обрезанный в конце файл используем до обрыва
                raise MediaError("Файл повреждён: звук не читается.") from None
        out.extend(f.to_ndarray() for f in rs.resample(None))
    if not out:
        raise MediaError("Файл повреждён: звук не читается.")
    return np.concatenate(out, axis=1).astype(np.float32, copy=False)


def _probe(path: Path) -> tuple[str, float]:
    with _open(path) as c:
        if not c.streams.audio:
            raise MediaError("В файле нет звуковой дорожки.")
        s = c.streams.audio[0]
        if s.duration and s.time_base:
            seconds = float(s.duration * s.time_base)
        elif c.duration:
            seconds = c.duration / av.time_base
        else:
            seconds = 0.0
            try:
                for frame in c.decode(s):
                    seconds += frame.samples / frame.sample_rate
            except av.error.FFmpegError:
                pass
        if seconds <= 0:
            raise MediaError("Файл повреждён: звук не читается.")
        return s.codec_context.name, seconds


def _to_m4a(src: Path, dst: Path) -> None:
    rate = 44100
    with _open(src) as i, av.open(str(dst), "w", format="mp4") as o:
        s = o.add_stream("aac", rate=rate, layout="stereo")
        rs = av.AudioResampler(format="fltp", layout="stereo", rate=rate, frame_size=s.codec_context.frame_size or 1024)
        pts = 0

        def push(frames):
            nonlocal pts
            for f in frames:
                f.pts, f.time_base = pts, Fraction(1, rate)
                pts += f.samples
                o.mux(s.encode(f))

        try:
            for frame in i.decode(i.streams.audio[0]):
                push(rs.resample(frame))
        except av.error.FFmpegError:
            pass
        push(rs.resample(None))
        o.mux(s.encode(None))


def _loudness(x: np.ndarray, count: int = 600) -> list[float]:
    size = max(1, len(x) // count)
    n = min(count, len(x) // size)
    level = np.sqrt((x[: n * size].reshape(n, size) ** 2).mean(axis=1))
    top = float(level.max(initial=0)) or 1.0
    return [round(float(v / top), 3) for v in level]


class AudioLibrary:
    def __init__(self, paths: Paths):
        self.paths = paths

    def _dir(self, aid: str) -> Path:
        d = self.paths.audio / aid if isinstance(aid, str) and _AID.match(aid) else None
        if d is None or not (d / "meta.json").exists():
            raise AudioMissing()
        return d

    def meta(self, aid: str) -> dict[str, Any]:
        return json.loads((self._dir(aid) / "meta.json").read_text(encoding="utf-8"))

    def source(self, aid: str) -> Path:
        d = self._dir(aid)
        return d / self.meta(aid)["file"]

    def add(self, stream: BinaryIO, name: str) -> dict[str, Any]:
        tmp = self.paths.temp / f"{secrets.token_hex(8)}.upload"
        digest, size = hashlib.sha256(), 0
        try:
            with open(tmp, "wb") as f:
                while chunk := stream.read(1 << 20):
                    size += len(chunk)
                    if size > MAX_AUDIO_BYTES:
                        raise MediaError(f"Файл слишком большой. Предел: {MAX_AUDIO_BYTES // 1024 // 1024} МБ.")
                    digest.update(chunk)
                    f.write(chunk)
            return self.adopt(tmp, name, digest.hexdigest(), size)
        finally:
            tmp.unlink(missing_ok=True)

    def adopt(self, tmp: Path, name: str, sha256: str, size: int) -> dict[str, Any]:
        """Забирает готовый временный файл в аудиотеку."""
        if size == 0:
            raise MediaError("Файл пустой.")
        name = Path(name.replace("\\", "/")).name.strip() or "песня"
        aid = sha256[:24]
        d = self.paths.audio / aid
        if (d / "meta.json").exists():
            meta = {**self.meta(aid), "name": name}
        else:
            codec, seconds = _probe(tmp)
            if seconds > MAX_AUDIO_SECONDS:
                raise MediaError("Запись длиннее часа. Вырежьте нужную песню и загрузите её отдельно.")
            suffix = Path(name).suffix.lower()
            if not re.fullmatch(r"\.[a-z0-9]{1,5}", suffix):
                suffix = ".bin"
            d.mkdir(parents=True, exist_ok=True)
            shutil.move(tmp, d / f"source{suffix}")
            meta = {
                "id": aid,
                "name": name,
                "file": f"source{suffix}",
                "size": size,
                "duration": round(seconds, 3),
                "codec": codec,
            }
        write_atomic(d / "meta.json", json.dumps(meta, ensure_ascii=False))
        return meta

    def peaks(self, aid: str) -> list[float]:
        """Громкость по ходу записи для дорожки на экране, от 0 до 1."""
        saved = self._dir(aid) / "peaks.json"
        if not saved.exists():
            level = _loudness(decode(self.source(aid), 8000, "mono")[0])
            write_atomic(saved, json.dumps(level))
        return json.loads(saved.read_text(encoding="utf-8"))

    def keep_heard(self, aid: str, heard: dict[str, Any]) -> None:
        """Услышанные слова ложатся рядом с записью. Страницу могли закрыть, а за ней и программу: слушать второй раз не придётся."""
        write_atomic(self._dir(aid) / "heard.json", json.dumps(heard, ensure_ascii=False))

    def heard(self, aid: str) -> dict[str, Any] | None:
        try:
            return json.loads((self._dir(aid) / "heard.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def playable(self, aid: str) -> Path:
        """Файл, который точно проиграет браузер."""
        meta, src = self.meta(aid), self.source(aid)
        if meta["codec"] in _BROWSER_CODECS and src.suffix in _BROWSER_SUFFIXES:
            return src
        play = src.with_name("play.m4a")
        if not play.exists():
            part = src.with_name("play.part")
            _to_m4a(src, part)
            part.replace(play)
        return play
