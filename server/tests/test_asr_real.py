"""Проверка настоящей модели. Пропускается, если модель не установлена.
Запись песни в репозиторий не входит: где её взять, написано в fixtures/README.md."""

import re
from pathlib import Path

import pytest

from audio_samples import write_audio
from skala.asr.engine import Engine, NoVoice

SONG = Path(__file__).parent / "fixtures" / "kk_anthem_2006.ogg"
VERSE_1 = """Алтын күн аспаны, алтын дән даласы, ерліктің дастаны, еліме қарашы! Ежелден ер деген,
даңқымыз шықты ғой. Намысын бермеген, қазағым мықты ғой!"""
CHORUS = """Менің елім, менің елім, гүлің болып егілемін, жырың болып төгілемін, елім!
Туған жерім менің Қазақстаным!"""
VERSE_2 = """Ұрпаққа жол ашқан, кең байтақ жерім бар. Бірлігі жарасқан, тәуелсіз елім бар.
Қарсы алған уақытты мәңгілік досындай. Біздің ел бақытты, біздің ел осындай!"""
LYRICS = " ".join([VERSE_1, CHORUS, VERSE_2, CHORUS, CHORUS])

pytestmark = pytest.mark.model


@pytest.fixture(scope="module")
def engine():
    # модели берём из домашней папки человека, а не из тестовой
    e = Engine(Path.home() / "SkalaSlides" / "models")
    if not e.devices:
        pytest.skip("модель распознавания не установлена")
    yield e
    e.unload()


def words(t):
    return re.sub(r"[^\w]+", " ", t.lower()).split()


def error_rate(reference, heard):
    r, h = words(reference), words(heard)
    row = list(range(len(h) + 1))
    for i, a in enumerate(r, 1):
        prev, row[0] = row[0], i
        for j, b in enumerate(h, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (a != b))
    return row[-1] / len(r)


@pytest.mark.skipif(not SONG.exists(), reason="нет записи fixtures/kk_anthem_2006.ogg")
def test_kazakh_song_is_transcribed(engine):
    r = engine.transcribe(SONG, "auto")
    heard = " ".join(w["w"] for w in r["words"])
    assert error_rate(LYRICS, heard) < 0.08, heard
    times = [w["s"] for w in r["words"]]
    assert times == sorted(times) and 0 < times[0] < 20 and times[-1] < r["duration"]


@pytest.mark.parametrize("language", ["ru", "auto"])
def test_sound_without_words_gives_no_invented_text(engine, tmp_path, language):
    with pytest.raises(NoVoice):
        engine.transcribe(write_audio(tmp_path, "wav", seconds=8), language)
