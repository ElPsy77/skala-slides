import sys
import threading
import time
from types import SimpleNamespace

import numpy as np
import pytest

from skala.asr.engine import Cancelled, Engine, ModelMissing, NoVoice
from skala.jobs import JobRunner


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


def test_progress_only_grows_and_reaches_the_end(engine):
    seen = []
    r = engine.transcribe("песня.mp3", "ru", report=lambda stage, f: seen.append(f))
    assert seen == sorted(seen) and seen[-1] == pytest.approx(1.0)
    assert r["words"] and r["duration"] == pytest.approx(60)
    assert engine.made[0].language == "ru"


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
    assert e.status() == {"ready": False, "device": None, "canSeparate": False}
    with pytest.raises(ModelMissing, match="install"):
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
