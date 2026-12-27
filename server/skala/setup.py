"""Загрузка моделей распознавания: python -m skala.setup [--gpu]. Запускается установщиком."""

from __future__ import annotations

import argparse
import hashlib
import shutil
import ssl
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import certifi
import httpx

from .config import default_paths

_MB = 1_000_000
PAUSE = 3.0  # секунд между попытками, если связь оборвалась


class SetupError(Exception):
    """Сообщение показывается пользователю как есть."""


@dataclass(frozen=True)
class Item:
    title: str
    path: str  # от папки данных
    url: str
    size: int
    sha256: str


# Модель закреплена за точной версией: файл с другим содержимым установщик не примет.
_REPO = "https://huggingface.co/istupakov/gigaam-multilingual-v2-onnx/resolve/39b9977f675ece233cb98c6a6aad03262bc47165/"
_DIR = "models/gigaam-multilingual-v2/"


def _asr(title: str, name: str, size: int, sha256: str) -> Item:
    return Item(title, _DIR + name, _REPO + name, size, sha256)


_COMMON = [
    _asr("настройки модели", "config.json", 747, "4fcfd475591690a69ac45701efe44d12f435f7db12fef2200a80d88dc0699bdb"),
    _asr("лицензия модели", "LICENSE.txt", 1061, "d02ed0afc408cb4ed5eb34b233096ad8c3db8b6751cd9385276a6725dbf92925"),
    _asr("словарь", "multilingual_v2_rnnt_e2e_vocab.txt", 40401, "0d6873073f5ba056dcd2ecd57654f27ff84c2474c7b399b6d39a9dfecdf533f1"),
    _asr("распознавание, часть 1", "multilingual_v2_rnnt_e2e_decoder.int8.onnx", 5999257, "962c905310387da180527fc46c5ede8b603faf8877a30a7f5e1a60236dfdb52e"),
    _asr("распознавание, часть 2", "multilingual_v2_rnnt_e2e_joint.int8.onnx", 1775018, "67cbbafbd22625012f25bce351add925f62cff7bfb7b73238676a5a57374cd92"),
    _asr("распознавание, часть 3", "multilingual_v2_rnnt_encoder.int8.onnx", 796124069, "dc27136594f12c6584ce9f71e24a09c915056586fb4fdcf124044fd237e3b5cf"),
    Item(
        "отделение голоса от музыки",
        "models/vocals/UVR-MDX-NET-Voc_FT.onnx",
        "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx",
        66762490,
        "534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111",
    ),
]
_GPU = [
    _asr("для видеокарты, часть 1", "multilingual_v2_rnnt_e2e_decoder.fp16.onnx", 8463177, "d0fc5ba7da7ca46cf844c69efd1c1a3a2b5e41ff36fa24cf46b099871294f34c"),
    _asr("для видеокарты, часть 2", "multilingual_v2_rnnt_e2e_joint.fp16.onnx", 6906577, "0efae86c281d7211912a8c5fd56af6a02fbddb0d2e0ec1566adc406bfd81216b"),
    _asr("для видеокарты, часть 3", "multilingual_v2_rnnt_encoder.fp16.onnx", 1543353534, "0da500223a3413d37dd16dd17312b95b7aad0637c50adce2922e0715a242d662"),
]


def items(gpu: bool) -> list[Item]:
    """Модель для процессора нужна всегда: на неё программа переходит, если видеокарта занята."""
    return [*_COMMON, *_GPU] if gpu else list(_COMMON)


def ready(item: Item, home: Path) -> bool:
    f = home / item.path
    return f.exists() and f.stat().st_size == item.size


def _free(path: Path) -> int:
    while not path.exists():
        path = path.parent
    return shutil.disk_usage(path).free


def check_space(wanted: list[Item], home: Path, more: int = 0) -> None:
    need = sum(i.size for i in wanted if not ready(i, home)) + more
    if need and _free(home) < need + 500 * _MB:
        raise SetupError(f"На диске мало места. Нужно ещё {(need + 500 * _MB) // _MB} МБ в папке {home}.")


def _digest(f: Path, step: Callable[[int], None] = lambda _: None) -> str:
    h = hashlib.sha256()
    with open(f, "rb") as s:
        while chunk := s.read(1 << 22):
            h.update(chunk)
            step(s.tell())
    return h.hexdigest()


def damaged(item: Item, home: Path, step: Callable[[int], None] = lambda _: None) -> bool:
    """Файл есть, но содержимое не то."""
    f = home / item.path
    return f.exists() and (f.stat().st_size != item.size or _digest(f, step) != item.sha256)


def trust() -> ssl.SSLContext:
    """Доверяем и хранилищу Windows: антивирусы часто проверяют защищённые соединения своим сертификатом."""
    known = ssl.create_default_context()
    known.load_verify_locations(certifi.where())
    return known


def connect() -> httpx.Client:
    return httpx.Client(follow_redirects=True, timeout=httpx.Timeout(60, connect=20), verify=trust())


def fetch_item(client: httpx.Client, item: Item, home: Path, step: Callable[[int], None], pause: float | None = None) -> None:
    """Скачивает файл, продолжая с места обрыва. step узнаёт, сколько байт уже есть, и может остановить загрузку исключением."""
    dest = home / item.path
    if ready(item, home):
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    for attempt in range(8):
        got = part.stat().st_size if part.exists() else 0
        if got >= item.size:
            break
        try:
            with client.stream("GET", item.url, headers={"Range": f"bytes={got}-"} if got else {}) as r:
                if r.status_code not in (200, 206):
                    raise SetupError(f"Сайт ответил ошибкой {r.status_code}. Попробуйте позже.")
                if r.status_code == 200:
                    got = 0
                with open(part, "ab" if got else "wb") as f:
                    for chunk in r.iter_bytes():
                        f.write(chunk)
                        got += len(chunk)
                        step(got)
        except httpx.HTTPError:
            if attempt == 7:
                raise SetupError("Связь с интернетом прервалась. Попробуйте ещё раз: загрузка продолжится с этого же места.") from None
            time.sleep(PAUSE if pause is None else pause)
    if part.stat().st_size != item.size or _digest(part) != item.sha256:
        part.unlink(missing_ok=True)
        raise SetupError(f"Файл повреждён при загрузке: {item.title}. Попробуйте ещё раз.")
    part.replace(dest)


def _try_out(home: Path) -> str:
    """Настоящий прогон модели на секунде шума: проверяем, что она загружается и считает."""
    import numpy as np

    from .asr.engine import RATE, Engine

    engine = Engine(home / "models")
    status = engine.status()
    if not status["ready"]:
        raise SetupError("Модель установлена не полностью. Запустите установку ещё раз.")
    noise = np.random.default_rng(0).normal(0, 0.05, RATE).astype(np.float32)
    engine._ensure(status["device"]).recognize(noise, language="ru")
    return "видеокарте" if status["device"] == "cuda" else "процессоре"


def main() -> None:
    parser = argparse.ArgumentParser(prog="skala.setup")
    parser.add_argument("--gpu", action="store_true", help="добавить модель для видеокарты NVIDIA")
    args = parser.parse_args()
    paths = default_paths()
    paths.ensure()
    wanted = items(args.gpu)
    last = ""

    def say(text: str) -> None:
        nonlocal last
        if text != last:
            print(f"\r  {text:<70}", end="", flush=True)
            last = text

    try:
        check_space(wanted, paths.home)
        with connect() as client:
            for item in wanted:
                fetch_item(client, item, paths.home, lambda got, i=item: say(f"{i.title}: {got * 100 // i.size}% из {max(1, i.size // _MB)} МБ"))
        print(f"\r  {'Модели на месте.':<70}")
        print("  Проверяю распознавание…")
        print(f"  Распознавание работает на {_try_out(paths.home)}.")
    except SetupError as e:
        print(f"\n\n  {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
