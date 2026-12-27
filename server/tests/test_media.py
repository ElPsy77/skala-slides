import io
import wave

import numpy as np
import pytest

from audio_samples import FORMATS, write_audio, write_silent_video
from skala.media import AudioLibrary, MediaError, decode


@pytest.fixture
def lib(home):
    return AudioLibrary(home)


@pytest.mark.parametrize("kind", list(FORMATS))
def test_common_formats_are_accepted_and_decoded(lib, tmp_path, kind):
    f = write_audio(tmp_path, kind)
    with open(f, "rb") as s:
        a = lib.add(s, f.name)
    assert a["name"] == f.name
    assert a["duration"] == pytest.approx(2.0, abs=0.15)
    x = decode(lib.source(a["id"]), 16000, "mono")
    assert x.shape[0] == 1 and x.dtype == np.float32
    assert x.shape[1] / 16000 == pytest.approx(2.0, abs=0.15)
    assert 0.15 < float(np.sqrt((x**2).mean())) < 0.45


def test_format_unknown_to_browsers_gets_a_playable_copy(lib, tmp_path):
    f = write_audio(tmp_path, "wma")
    with open(f, "rb") as s:
        a = lib.add(s, f.name)
    play = lib.playable(a["id"])
    assert play.suffix == ".m4a"
    assert decode(play, 16000, "mono").shape[1] / 16000 == pytest.approx(2.0, abs=0.2)


def test_mp3_is_played_as_is(lib, tmp_path):
    f = write_audio(tmp_path, "mp3")
    with open(f, "rb") as s:
        a = lib.add(s, f.name)
    assert lib.playable(a["id"]) == lib.source(a["id"])


def test_same_file_is_stored_once(lib, tmp_path):
    data = write_audio(tmp_path, "mp3").read_bytes()
    a = lib.add(io.BytesIO(data), "а.mp3")
    b = lib.add(io.BytesIO(data), "б.mp3")
    assert a["id"] == b["id"] and b["name"] == "б.mp3"


def test_full_disk_never_spoils_a_recording(lib, tmp_path, full_disk):
    data = write_audio(tmp_path, "mp3").read_bytes()
    a = lib.add(io.BytesIO(data), "а.mp3")
    with full_disk(lib.paths.audio):
        with pytest.raises(OSError):
            lib.add(io.BytesIO(data), "б.mp3")
        with pytest.raises(OSError):
            lib.peaks(a["id"])
    assert lib.meta(a["id"]) == a
    assert max(lib.peaks(a["id"])) == pytest.approx(1, abs=0.05)


def test_document_instead_of_audio_is_explained(lib):
    with pytest.raises(MediaError, match="не похож на аудио"):
        lib.add(io.BytesIO(b"%PDF-1.7 not audio at all" * 50), "ноты.pdf")
    assert not list(lib.paths.audio.iterdir())


def test_video_without_sound_is_explained(lib, tmp_path):
    f = write_silent_video(tmp_path)
    with open(f, "rb") as s, pytest.raises(MediaError, match="нет звуковой дорожки"):
        lib.add(s, f.name)


def test_song_never_makes_the_program_open_other_files(lib, tmp_path):
    """Список воспроизведения, склеенный с песней, при приёме выглядит песней, а под своим именем открывает всё, что в нём
    перечислено. С путём \\\\сервер\\папка внутри он увёл бы Windows на чужой компьютер."""
    (tmp_path / "другая").mkdir()
    other = write_audio(tmp_path / "другая", "mp3", seconds=5)
    trick = f"#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nfile:{other}\n#EXT-X-ENDLIST\n".encode()
    a = lib.add(io.BytesIO(trick + write_audio(tmp_path, "mp3").read_bytes()), "Песня.m3u8")
    with pytest.raises(MediaError, match="не похож на аудио"):  # и человек узнаёт об этом понятными словами
        decode(lib.source(a["id"]), 16000, "mono")


def test_empty_file_is_explained(lib):
    with pytest.raises(MediaError, match="пустой"):
        lib.add(io.BytesIO(b""), "пусто.mp3")


def test_too_large_file_is_refused_without_leftovers(lib, monkeypatch):
    monkeypatch.setattr("skala.media.MAX_AUDIO_BYTES", 1000)
    with pytest.raises(MediaError, match="слишком большой"):
        lib.add(io.BytesIO(b"x" * 5000), "огромный.wav")
    assert not list(lib.paths.temp.iterdir())


def test_unknown_audio_id_is_not_found(lib):
    for bad in ("../../etc", "нет", "0" * 24):
        with pytest.raises(MediaError, match="не найден"):
            lib.source(bad)


def test_peaks_follow_the_loudness_and_are_kept(lib, tmp_path, monkeypatch):
    f = tmp_path / "тихо-громко.wav"
    rate = 16000
    x = 0.8 * np.sin(np.linspace(0, 2 * np.pi * 220 * 4, 4 * rate))
    x[: 2 * rate] *= 0.1
    with wave.open(str(f), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((x * 32767).astype("<i2").tobytes())
    with open(f, "rb") as s:
        a = lib.add(s, f.name)
    p = lib.peaks(a["id"])
    assert len(p) == 600 and max(p) == 1.0
    assert max(p[:290]) < 0.15 and min(p[310:590]) > 0.9
    monkeypatch.setattr("skala.media.decode", lambda *a: pytest.fail("второй раз запись не читаем"))
    assert lib.peaks(a["id"]) == p
