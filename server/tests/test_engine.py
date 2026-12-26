import hashlib
import sys
import threading
import time
from types import SimpleNamespace

import numpy as np
import pytest

from skala.asr.engine import AsrError, Cancelled, Engine, ModelMissing, NoVoice
from skala.jobs import JobRunner
from skala.setup import Item


class FakeModel:
    """Отвечает одним словом на каждый громкий отрезок."""

    def __init__(self, fail_after=None, device="cpu"):
        self.calls, self.fail_after, self.device = 0, fail_after, device

    def recognize(self, x, language=None):
        self.calls += 1
        self.language = language
        if self.fail_after is not None and self.calls > self.fail_after:
            raise RuntimeError("CUDA out of memory")
        return SimpleNamespace(tokens=[" Слово"], timestamps=[0.5], logprobs=[-0.1])


def loud(seconds=60):
    return np.random.default_rng(0).normal(0, 0.1, (1, seconds * 16000)).astype(np.float32)


@pytest.fixture
def engine(home, monkeypatch):
    models = []

    def build(device):
        models.append(FakeModel(fail_after=2 if device == "cuda" else None, device=device))
        return models[-1]

    e = Engine(home.models, build=build, devices=["cpu"])
    e.made = models
    monkeypatch.setattr("skala.asr.engine.decode", lambda *_: loud())
    return e


@pytest.mark.parametrize("language", ["ru", "auto"])
def test_progress_only_grows_and_reaches_the_end(engine, language):
    seen = []
    r = engine.transcribe("песня.mp3", language, report=lambda stage, f: seen.append(f))
    assert seen == sorted(seen) and seen[-1] == pytest.approx(1.0)
    assert max(b - a for a, b in zip(seen, seen[1:])) < 0.25  # полоса не замирает и не прыгает
    assert r["words"] and r["duration"] == pytest.approx(60)
    assert engine.made[0].language == language


def test_graphics_card_failure_falls_back_to_the_processor(engine):
    engine.devices = ["cuda", "cpu"]
    r = engine.transcribe("песня.mp3", "ru")
    assert [m.device for m in engine.made] == ["cuda", "cpu"]
    assert r["device"] == "cpu" and r["words"]


def test_cancel_stops_between_windows(engine):
    with pytest.raises(Cancelled):
        engine.transcribe("песня.mp3", "ru", cancelled=lambda: engine.made and engine.made[0].calls >= 1)
    assert engine.made[0].calls <= 2


def test_silence_is_reported_as_no_voice(engine, monkeypatch):
    monkeypatch.setattr("skala.asr.engine.decode", lambda *_: np.zeros((1, 16000 * 30), np.float32))
    with pytest.raises(NoVoice):
        engine.transcribe("тишина.wav", "ru")


def test_engine_that_cannot_load_is_not_called_ready(home, monkeypatch):
    # модель на диске есть, но на чистом Windows движку может не хватить системных библиотек
    d = home.models / "gigaam-multilingual-v2"
    d.mkdir()
    for f in ("config.json", "multilingual_v2_rnnt_e2e_vocab.txt", *(f"multilingual_v2_rnnt_{p}.int8.onnx" for p in ("encoder", "e2e_decoder", "e2e_joint"))):
        (d / f).write_text("1", encoding="utf-8")
    assert Engine(home.models).status()["ready"] is True
    monkeypatch.setitem(sys.modules, "onnxruntime", None)
    e = Engine(home.models)
    assert e.status() == {"ready": False, "device": None, "canSeparate": False, "trouble": "runtime"}
    with pytest.raises(ModelMissing, match="install"):
        e.transcribe("песня.mp3", "ru")


def test_reason_is_named_when_recognition_is_not_ready(home, monkeypatch):
    assert Engine(home.models).status()["trouble"] == "model"  # файлов нет: их можно скачать
    monkeypatch.setitem(sys.modules, "onnxruntime", None)
    assert Engine(home.models).status()["trouble"] == "runtime"  # не хватает библиотек Windows
    assert Engine(home.models, build=FakeModel, devices=["cpu"]).status()["trouble"] is None


def test_graphics_engine_is_chosen_once_and_before_anything_is_loaded(home, monkeypatch):
    order = []
    monkeypatch.setattr("skala.asr.engine._runtime_loads", lambda: order.append("загрузка") or True)
    e = Engine(home.models, prepare=lambda: order.append("выбор"))
    threads = [threading.Thread(target=e.status) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert order == ["выбор", "загрузка"]


def test_lack_of_memory_is_explained_before_the_model_is_loaded(engine, monkeypatch):
    monkeypatch.setattr("skala.asr.engine._free_memory", lambda: 700_000_000)
    with pytest.raises(AsrError, match="оперативной памяти"):
        engine.transcribe("песня.mp3", "ru")
    assert engine.made == []


@pytest.mark.parametrize("error", [MemoryError(), RuntimeError("[ONNXRuntimeError] : 6 : RUNTIME_EXCEPTION : bad allocation"), RuntimeError("Failed to allocate memory for requested buffer")])
def test_memory_that_ran_out_midway_is_explained(home, monkeypatch, error):
    class Hungry(FakeModel):
        def recognize(self, x, language=None):
            raise error

    monkeypatch.setattr("skala.asr.engine.decode", lambda *_: loud())
    with pytest.raises(AsrError, match="оперативной памяти"):
        Engine(home.models, build=Hungry, devices=["cpu"]).transcribe("песня.mp3", "ru")


def test_damaged_model_is_recognised_as_damaged(home, monkeypatch):
    """Размер прежний, а содержимое испорчено: движок ругается непонятно, а человеку нужно знать, что делать."""
    item = Item("распознавание", "models/a.onnx", "", 4, hashlib.sha256(b"good").hexdigest())
    (home.models / "a.onnx").write_bytes(b"evil")
    monkeypatch.setattr("skala.setup.items", lambda gpu: [item])
    monkeypatch.setattr("skala.asr.engine.decode", lambda *_: loud())

    def broken(device):
        raise RuntimeError("Protobuf parsing failed")

    e = Engine(home.models, build=broken, devices=["cpu"])
    with pytest.raises(AsrError, match="повреждён"):
        e.transcribe("песня.mp3", "ru")
    (home.models / "a.onnx").write_bytes(b"good")
    with pytest.raises(RuntimeError, match="Protobuf"):  # модель цела: причина другая, её не прячем
        e.transcribe("песня.mp3", "ru")


def test_missing_model_is_named(home):
    e = Engine(home.models)
    assert e.status()["ready"] is False
    with pytest.raises(ModelMissing):
        e.transcribe("песня.mp3", "ru")


def test_phrase_lost_in_long_windows_is_heard_again_separately(home, monkeypatch):
    class Forgetful(FakeModel):
        """На длинных отрезках слышит только начало, на коротких слышит всё."""

        def recognize(self, x, language=None):
            self.calls += 1
            n = len(x) / 16000
            if n > 12.9:
                return SimpleNamespace(tokens=[" Начало"], timestamps=[0.2], logprobs=[-0.1])
            at = [i + 0.2 for i in range(0, int(n), 2)]
            return SimpleNamespace(tokens=[" слово"] * len(at), timestamps=at, logprobs=[-0.1] * len(at))

    monkeypatch.setattr("skala.asr.engine.decode", lambda *_: loud(13))
    e = Engine(home.models, build=Forgetful, devices=["cpu"])
    assert len(e.transcribe("песня.mp3", "ru")["words"]) >= 5


class Polyglot:
    """Поёт на том языке, каким сдвигом помечен звук, см. sung(). Ошибается как настоящая модель:
    без подсказки пишет английский русскими буквами, а с подсказкой «английский» портит остальное."""

    SHIFT = {"ru": 0.0, "en": 0.5, "en ясно": 1.0, "одна строчка": 1.5, "kk": -0.5, "проигрыш": -1.5}
    ANSWERS = {  # без подсказки и с подсказкой: слово и логарифм уверенности
        "ru": ((" свет", -0.2), (" свит", -0.1)),  # уверена, но буквы русские
        "en": ((" лайт", -0.9), (" light", -0.1)),
        "en ясно": ((" light", -0.1), (" light", -0.2)),
        "одна строчка": ((" светлым-светло light", -0.2), (" свит", -0.3)),  # английского в отрезке мало
        "kk": ((" жұлдыз", -0.4), (" zhuldyz", -0.6)),  # буквы латинские, но уверенности меньше
        "проигрыш": (None, (" la", -1.2)),  # слов нет, а с подсказкой чудятся
    }

    def __init__(self):
        self.hints = []

    def recognize(self, x, language=None):
        self.hints.append(language)
        shift = float(x.mean() / x.std())
        answer = self.ANSWERS[min(self.SHIFT, key=lambda k: abs(self.SHIFT[k] - shift))][language == "en"]
        at = [i + 0.2 for i in range(0, int(len(x) / 16000), 2)] if answer else []
        return SimpleNamespace(tokens=[answer[0]] * len(at) if answer else [], timestamps=at, logprobs=[answer[1]] * len(at) if answer else [])


def sung(*parts):
    """Песня из кусков по 48 секунд."""
    return np.concatenate([loud(48) + 0.1 * Polyglot.SHIFT[p] for p in parts], axis=1).astype(np.float32)


@pytest.fixture
def sing(home, monkeypatch):
    def run(*parts, language="auto"):
        model = Polyglot()
        monkeypatch.setattr("skala.asr.engine.decode", lambda *_: sung(*parts))
        r = Engine(home.models, build=lambda _: model, devices=["cpu"]).transcribe("песня.mp3", language)
        return {w["w"] for w in r["words"]}, model.hints

    return run


def test_english_song_is_written_in_english_without_choosing_the_language(sing):
    assert sing("en", "en")[0] == {"light"}


@pytest.mark.parametrize("language, word", [("ru", "свет"), ("kk", "жұлдыз")])
def test_russian_and_kazakh_songs_do_not_suffer_from_the_search_for_english(sing, language, word):
    words, hints = sing(language, "проигрыш" if language == "kk" else language, language)
    assert words == {word}
    assert hints.count("en") < hints.count("auto")  # английского нет: второй проход вдвое короче


def test_verses_and_chorus_in_different_languages_are_both_heard(sing):
    assert sing("ru", "en", "kk", "en")[0] == {"свет", "light", "жұлдыз"}


@pytest.mark.parametrize("part", ["en ясно", "одна строчка"])
def test_english_is_looked_for_to_the_end_once_it_is_heard(sing, part):
    hints = sing(part, part)[1]
    assert hints.count("en") == hints.count("auto")


@pytest.mark.parametrize("language", ["ru", "kk", "en", "ru-kk", "ru-en"])
def test_language_chosen_by_hand_is_not_questioned(sing, language):
    """Человек ответил сам: каждый отрезок слушаем один раз и только с его ответом. Так быстрее, чем «определить сам»."""
    by_hand, by_itself = sing("en", language=language)[1], sing("en")[1]
    assert set(by_hand) == {language}
    assert len(by_hand) < len(by_itself)


def wait(runner, job, *states, timeout=5):
    end = time.time() + timeout
    while time.time() < end:
        j = runner.get(job["id"])
        if j["status"] in states:
            return j
        time.sleep(0.01)
    raise AssertionError(f"не дождались {states}: {runner.get(job['id'])}")


def test_job_reports_stage_progress_and_result():
    r = JobRunner()
    go = threading.Event()

    def work(report, cancelled):
        report("listen", 0.4)
        go.wait(3)
        return {"ok": True}

    j = r.submit(work)
    for _ in range(300):
        if r.get(j["id"])["progress"] == 0.4:
            break
        time.sleep(0.01)
    assert r.get(j["id"])["stage"] == "listen" and r.get(j["id"])["status"] == "running"
    go.set()
    assert wait(r, j, "done")["result"] == {"ok": True}


def test_job_error_is_readable_and_next_job_runs():
    r = JobRunner()

    def bad(report, cancelled):
        raise NoVoice()

    first = r.submit(bad)
    second = r.submit(lambda report, cancelled: 5)
    assert "голос" in wait(r, first, "error")["error"].lower()
    assert wait(r, second, "done")["result"] == 5


def test_unexpected_error_does_not_leak_internals():
    r = JobRunner()

    def bad(report, cancelled):
        raise ValueError("C:\\Users\\secret traceback")

    j = wait(r, r.submit(bad), "error")
    assert "secret" not in j["error"] and j["error"]


def test_running_and_waiting_jobs_can_be_cancelled():
    r = JobRunner()

    def work(report, cancelled):
        while not cancelled():
            time.sleep(0.005)
        raise Cancelled()

    a, b = r.submit(work), r.submit(lambda report, cancelled: 1)
    r.cancel(b["id"])
    r.cancel(a["id"])
    assert wait(r, a, "cancelled") and wait(r, b, "cancelled")


def test_unknown_job():
    assert JobRunner().get("нет") is None
