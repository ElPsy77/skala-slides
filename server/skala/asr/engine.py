"""Распознавание песен на этом компьютере: GigaAM Multilingual v2, без интернета.

Песня режется по тихим местам и проходит через модель дважды с разной нарезкой:
то, что один проход пропустил, подхватывает другой."""

from __future__ import annotations

import ctypes
import logging
import os
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from .. import gpu
from ..config import HOW_TO_REINSTALL, HOW_TO_REPAIR
from ..media import decode
from .merge import Word, better, fill_gaps, latin, loud_gaps, mend, tokens_to_words, weight
from .vocals import MODEL_FILE as VOCALS_FILE
from .vocals import RATE as VOCALS_RATE
from .vocals import VocalSeparator
from .windows import split_by_quiet

log = logging.getLogger("skala.asr")

RATE = 16000
PASSES = (24.0, 14.0)  # длина отрезков в первом и втором проходе, секунды
MODEL_NAME = "gigaam-multilingual-v2-e2e-rnnt"
MODEL_DIR = "gigaam-multilingual-v2"
IDLE_SECONDS = 300
_COMMON = ("config.json", "multilingual_v2_rnnt_e2e_vocab.txt")
_PARTS = ("encoder", "e2e_decoder", "e2e_joint")
_SEPARATE_LIMIT = 20 * 60
_MEMORY = 1_500_000_000  # столько занимает распознавание на процессоре, измерено

# TODO: языки после ru-kk модель знает, но на песнях их не проверяли, поэтому страница о них не спрашивает: docs/ROADMAP.md, раздел 7.7
LANGUAGES = {"auto", "ru", "kk", "en", "ru-en", "ru-kk", "ky", "uz", "tt", "ba", "be", "de", "fr", "es"}

Report = Callable[[str, float], None]


class AsrError(Exception):
    """Сообщение показывается пользователю как есть."""


class ModelMissing(AsrError):
    def __init__(self):
        super().__init__(f"Распознавание не установлено или установлено не полностью. {HOW_TO_REPAIR}")


class RuntimeMissing(ModelMissing):
    def __init__(self):
        AsrError.__init__(self, f"Движок распознавания не загружается: программе не хватает системных библиотек. {HOW_TO_REINSTALL}")


class ModelDamaged(AsrError):
    def __init__(self):
        super().__init__(f"Файл модели распознавания повреждён. {HOW_TO_REPAIR}")


class NotEnoughMemory(AsrError):
    def __init__(self):
        super().__init__("Компьютеру не хватает оперативной памяти: для распознавания нужно около полутора гигабайт. Закройте лишние программы и вкладки браузера и попробуйте ещё раз.")


class NoVoice(AsrError):
    def __init__(self):
        super().__init__(
            "Голос в записи не найден. Возможно, это минусовка. Загрузите версию с вокалом или вставьте готовый текст."
        )


class Cancelled(Exception):
    pass


def _quantization(device: str) -> str:
    return "fp16" if device == "cuda" else "int8"


def _nothing(stage: str, fraction: float) -> None: ...


class Engine:
    def __init__(
        self,
        models: Path,
        build: Callable[[str], Any] | None = None,
        devices: list[str] | None = None,
        prepare: Callable[[], Any] = lambda: None,
    ):
        self.models = models
        self._custom = build is not None
        self._build = build or self._load_model
        self._devices = devices
        self._prepare = prepare  # выбор движка: видеокарта или процессор, до первой его загрузки
        self._looking = threading.Lock()
        self._loads = True
        self._model: Any = None
        self._device = ""
        self._lock = threading.RLock()
        self._used = 0.0
        self._timer: threading.Timer | None = None

    # --- что установлено --------------------------------------------------
    def _has(self, device: str) -> bool:
        d = self.models / MODEL_DIR
        files = [*_COMMON, *(f"multilingual_v2_rnnt_{p}.{_quantization(device)}.onnx" for p in _PARTS)]
        return all((d / f).is_file() and (d / f).stat().st_size > 0 for f in files)

    @property
    def devices(self) -> list[str]:
        with self._looking:
            if self._devices is None:
                self._prepare()
                self._loads = works = _runtime_loads()
                found = ["cuda"] if works and self._has("cuda") and _cuda_works(self.models / MODEL_DIR) else []
                if works and self._has("cpu"):
                    found.append("cpu")
                self._devices = found
            return self._devices

    @devices.setter
    def devices(self, value: list[str] | None) -> None:
        self._devices = value

    @property
    def can_separate(self) -> bool:
        return (self.models / "vocals" / VOCALS_FILE).is_file()

    def status(self) -> dict[str, Any]:
        return {
            "ready": bool(self.devices),
            "device": self.devices[0] if self.devices else None,
            "canSeparate": self.can_separate,
            "trouble": None if self.devices else "model" if self._loads else "runtime",
        }

    # --- модель -------------------------------------------------------------
    def _load_model(self, device: str) -> Any:
        import onnx_asr
        import onnxruntime as ort

        ort.set_default_logger_severity(3)
        return onnx_asr.load_model(
            MODEL_NAME,
            str(self.models / MODEL_DIR),
            quantization=_quantization(device),
            providers=_providers(device),
            sess_options=_options(),
        ).with_timestamps()

    def _ensure(self, device: str) -> Any:
        if self._model is None or self._device != device:
            self._model = None
            if device == "cpu" and _free_memory() < _MEMORY:
                raise NotEnoughMemory()
            started = time.time()
            self._model, self._device = self._build(device), device
            log.info("модель загружена: %s, %.1f c", device, time.time() - started)
        return self._model

    def unload(self) -> None:
        with self._lock:
            self._model, self._device = None, ""

    def _rest_later(self) -> None:
        """Через пять минут простоя освобождает память: во время показа она нужнее."""
        self._used = time.time()
        if self._timer:
            self._timer.cancel()

        def check():
            if time.time() - self._used >= IDLE_SECONDS - 1:
                self.unload()

        self._timer = threading.Timer(IDLE_SECONDS, check)
        self._timer.daemon = True
        self._timer.start()

    # --- распознавание --------------------------------------------------------
    def transcribe(
        self,
        path: Path | str,
        language: str = "auto",
        separate: bool = False,
        report: Report = _nothing,
        cancelled: Callable[[], bool] = lambda: False,
    ) -> dict[str, Any]:
        if language not in LANGUAGES:
            language = "auto"
        if not self.devices:
            raise ModelMissing() if self._loads else RuntimeMissing()
        with self._lock:
            last: Exception | None = None
            for device in self.devices:
                try:
                    return self._run(device, path, language, separate, report, cancelled)
                except (Cancelled, AsrError):
                    raise
                except Exception as e:  # видеокарта занята или не хватило памяти
                    log.exception("сбой на %s", device)
                    last = e
                    self.unload()
                    if device == self.devices[-1]:
                        raise self._explained(e) from e
                finally:
                    self._rest_later()
            raise last or ModelMissing()

    def _explained(self, e: Exception) -> Exception:
        """Движок ругается по-английски и невпопад: переводим две причины, которые человек может устранить сам."""
        from ..setup import damaged, items

        if isinstance(e, MemoryError) or any(x in str(e).lower() for x in ("bad allocation", "failed to allocate", "bad_alloc")):
            return NotEnoughMemory()
        home = self.models.parent
        if any(damaged(i, home) for i in items(False)):
            return ModelDamaged()
        return e

    def _run(self, device, path, language, separate, report, cancelled) -> dict[str, Any]:
        started = time.time()
        progress = 0.0

        def step(stage: str, fraction: float) -> None:
            nonlocal progress
            if cancelled():
                raise Cancelled()
            progress = max(progress, min(1.0, fraction))
            report(stage, progress)

        step("decode", 0.0)
        mix = decode(path, RATE, "mono")[0]
        duration = len(mix) / RATE
        second, quiet = mix, mix
        listen_from = 0.05
        voice_level = None

        if separate and self.can_separate and duration <= _SEPARATE_LIMIT:
            share = 0.6 if device == "cpu" else 0.45
            step("vocals", 0.02)
            voice = self._voice(device, path, lambda f: step("vocals", 0.03 + (share - 0.03) * f))[: len(mix)]
            voice = np.pad(voice, (0, len(mix) - len(voice)))
            voice_level = _rms(voice) / max(_rms(mix), 1e-9)
            if voice_level > 0.05:
                # немного музыки оставляем: модель привыкла к живому звуку
                second, quiet = 0.8 * voice + 0.3 * mix, voice
            listen_from = share
        else:
            separate = False

        model = self._ensure(device)
        plan = [
            (signal, a, b, n)
            for n, (signal, target) in enumerate(zip((mix, second), PASSES))
            for a, b in split_by_quiet(quiet, RATE, target)
        ]
        heard: list[list[Word]] = [[], []]
        gains = [0.9 / max(float(np.abs(s).max(initial=0)), 1e-6) for s in (mix, second)]
        # Без подсказки модель пишет часть английских слов русскими буквами, поэтому каждый отрезок
        # слушаем ещё и с подсказкой. Ни одного английского слова в первом проходе: во втором не ищем.
        seek, found = language == "auto", False
        turns = (2 if seek else 1, 1)
        total, done = sum((b - a) * turns[n] for _, a, b, n in plan) or 1, 0

        def ask(piece: np.ndarray, hint: str, start: float) -> list[Word]:
            r = model.recognize(piece, language=hint)
            return tokens_to_words(r.tokens or [], r.timestamps or [], r.logprobs or [], start)

        def listen(signal: np.ndarray, a: int, b: int, gain: float) -> list[Word]:
            nonlocal found
            piece = signal[a:b]
            if len(piece) <= RATE // 4 or _rms(piece) * gain <= 0.003:
                return []
            words = ask(piece * gain, language, a / RATE)
            if seek:
                words = better(words, ask(piece * gain, "en", a / RATE))
                found = found or latin(words) > 0
            return words

        for signal, a, b, n in plan:
            seek = seek and (n == 0 or found)
            step("listen", listen_from + (0.93 - listen_from) * done / total)
            heard[n] += listen(signal, a, b, gains[n])
            done += (b - a) * turns[n]

        cuts = [[a / RATE for _, a, _, m in plan if m == n and a > 0] for n in (0, 1)]
        words = _best(heard[0], heard[1], cuts, duration)
        # громкие места без слов переслушиваем отдельно, короткими кусками
        gaps = loud_gaps(words, second, RATE, longest=12.0)
        again: list[Word] = []
        for i, (a, b) in enumerate(gaps):
            step("listen", 0.93 + 0.06 * i / len(gaps))
            again += listen(second, max(0, int((a - 0.4) * RATE)), int((b + 0.4) * RATE), gains[1])
        words = fill_gaps(words, again, duration) if again else words
        if not words:
            raise NoVoice()
        step("listen", 1.0)
        seconds = time.time() - started
        log.info("%s: %d слов, %.0f c записи за %.1f c, %s", Path(path).parent.name, len(words), duration, seconds, device)
        return {
            "words": words,
            "duration": round(duration, 2),
            "language": language,
            "device": device,
            "separated": separate,
            "voiceLevel": None if voice_level is None else round(voice_level, 3),
            "seconds": round(seconds, 1),
        }

    def _voice(self, device: str, path: Path | str, step: Callable[[float], None]) -> np.ndarray:
        import av

        stereo = decode(path, VOCALS_RATE, "stereo")
        voice = VocalSeparator(self.models / "vocals" / VOCALS_FILE, _providers(device), _options())(stereo, step)
        frame = av.AudioFrame.from_ndarray(voice, format="fltp", layout="stereo")
        frame.sample_rate = VOCALS_RATE
        rs = av.AudioResampler(format="fltp", layout="mono", rate=RATE)
        return np.concatenate([f.to_ndarray() for f in rs.resample(frame) + rs.resample(None)], axis=1)[0]


def _best(a: list[Word], b: list[Word], cuts: list[list[float]], duration: float) -> list[Word]:
    """Основным берём проход, где уверенно услышано больше. Второй чинит стыки и закрывает пропуски."""
    n = 0 if weight(a) >= weight(b) * 0.97 else 1
    main, other = (a, b) if n == 0 else (b, a)
    return fill_gaps(mend(main, cuts[n], other, cuts[1 - n]), other, duration)


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt((x**2).mean())) if len(x) else 0.0


def _options():
    import onnxruntime as ort

    ort.disable_telemetry_events()  # ничего не сообщаем наружу, даже о самой библиотеке

    o = ort.SessionOptions()
    # физические ядра минус одно: интерфейс остаётся отзывчивым
    o.intra_op_num_threads = max(1, (os.cpu_count() or 4) // 2 - (1 if (os.cpu_count() or 4) > 8 else 0))
    o.log_severity_level = 3
    return o


def _providers(device: str) -> list:
    if device == "cuda":
        _add_cuda_dlls()
        opts = {"arena_extend_strategy": "kSameAsRequested", "cudnn_conv_algo_search": "HEURISTIC"}
        return [("CUDAExecutionProvider", opts), "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


def _free_memory() -> int:
    """Сколько памяти Windows ещё может выделить, вместе с файлом подкачки. Не знаем: не мешаем."""
    if sys.platform != "win32":
        return _MEMORY

    class State(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("load", ctypes.c_ulong), *[(n, ctypes.c_ulonglong) for n in ("ram", "free_ram", "all", "free", "space", "free_space", "extra")]]

    s = State(ctypes.sizeof(State))
    return s.free if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)) else _MEMORY


_dll_dirs_added = False


def _add_cuda_dlls() -> None:
    """Библиотеки CUDA лежат рядом, в пакетах Python, системная установка не нужна."""
    global _dll_dirs_added
    if _dll_dirs_added or sys.platform != "win32":
        return
    _dll_dirs_added = True
    for packages in dict.fromkeys(gpu.used or [Path(sys.prefix) / "Lib" / "site-packages"]):
        base = packages / "nvidia"
        for d in [*base.glob("*/bin"), *base.glob("*/bin/*")]:
            if d.is_dir():
                os.add_dll_directory(str(d))
                os.environ["PATH"] = f"{d}{os.pathsep}{os.environ['PATH']}"


def _runtime_loads() -> bool:
    """На чистом Windows движку может не хватить библиотек Visual C++: тогда он не загружается вовсе."""
    try:
        import onnxruntime  # noqa: F401

        return True
    except Exception:
        log.exception("движок распознавания не загружается")
        return False


def _cuda_works(model_dir: Path) -> bool:
    """Проверяет видеокарту на самой маленькой части модели."""
    try:
        import onnxruntime as ort

        if "CUDAExecutionProvider" not in ort.get_available_providers():
            return False
        ort.set_default_logger_severity(4)
        s = ort.InferenceSession(
            str(model_dir / "multilingual_v2_rnnt_e2e_joint.fp16.onnx"), providers=_providers("cuda")
        )
        return s.get_providers()[0] == "CUDAExecutionProvider"
    except Exception:
        log.exception("видеокарта недоступна")
        return False
