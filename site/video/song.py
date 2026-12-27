"""Песни для видеоинструкции: свои слова, своя мелодия, голос синтезирован, музыка посчитана здесь же.

    python song.py <папка>

Чужих записей и текстов в инструкции быть не должно, а своей живой записи у проекта пока нет. Поэтому строку читает
синтезатор RHVoice (голос Anna, LGPL), а WORLD меняет высоту и длину слогов: чтение становится пением.
Слова в записи нарочно чуть другие, чем в готовом тексте: на них видно, как работает сверка.
Нужны rhvoice, rhvoice-russian, ffmpeg и пакеты из requirements.txt."""

import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np
import pyworld

RATE = 24000
STEP = 0.005  # шаг WORLD, секунды
VOWELS = "аеёиоуыэюя"
NOTE = {n: i for i, n in enumerate(["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"])}


def hz(name: str) -> float:
    return 440.0 * 2 ** ((NOTE[name[:-1]] + 12 * int(name[-1]) - 57) / 12)


def read(line: str) -> np.ndarray:
    """Строка обычным чтением, помедленнее."""
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "line.wav"
        subprocess.run(["RHVoice-test", "-p", "anna", "-r", "78", "-o", str(out)], input=line.encode(), check=True, capture_output=True)
        with wave.open(str(out)) as w:
            assert w.getframerate() == RATE and w.getnchannels() == 1
            return np.frombuffer(w.readframes(w.getnframes()), np.int16) / 32768


def syllables(power: np.ndarray, voiced: np.ndarray, count: int) -> list[tuple[int, int]]:
    """Где гласные: самые громкие места между провалами. Возвращает начало и конец каждой, в шагах."""
    level = np.convolve(np.where(voiced, power, 0), np.hanning(9) / np.hanning(9).sum(), "same")
    peaks = [i for i in range(1, len(level) - 1) if level[i] >= level[i - 1] and level[i] > level[i + 1] and level[i] > 0]
    while len(peaks) > count:  # лишняя вершина та, что ниже всех поднимается над соседним провалом
        rise = [min(level[p] - (level[peaks[i - 1] : p].min() if i else 0), level[p] - (level[p : peaks[i + 1]].min() if i + 1 < len(peaks) else 0)) for i, p in enumerate(peaks)]
        peaks.pop(int(np.argmin(rise)))
    out = []
    for i, p in enumerate(peaks):
        lo = peaks[i - 1] + int(np.argmin(level[peaks[i - 1] : p])) if i else 0
        hi = p + int(np.argmin(level[p : peaks[i + 1]])) if i + 1 < len(peaks) else len(level) - 1
        half = level[p] * 0.6
        a, b = p, p
        while a > lo and level[a - 1] > half:
            a -= 1
        while b < hi and level[b + 1] > half:
            b += 1
        out.append((a, b + 1))
    return out


def sing(line: str, notes: list[tuple[str, float]], beat: float) -> tuple[np.ndarray, float]:
    """Поёт строку: по ноте на слог. Согласные остаются своей длины, тянутся гласные. Второе число: где начинается первая гласная."""
    x = read(line)
    f0, t = pyworld.harvest(x, RATE, f0_floor=90, f0_ceil=500, frame_period=STEP * 1000)
    sp, ap = pyworld.cheaptrick(x, f0, t, RATE), pyworld.d4c(x, f0, t, RATE)
    band = slice(int(250 * sp.shape[1] * 2 / RATE), int(3200 * sp.shape[1] * 2 / RATE))
    vowels = syllables(np.sqrt(sp[:, band].mean(axis=1)), f0 > 0, len(notes))
    assert len(vowels) == len(notes), f"{line}: гласных {len(vowels)}, нот {len(notes)}"
    # Начало каждой гласной встаёт на свою долю, всё между ними сжимается или растягивается за счёт гласной.
    starts = np.cumsum([0, *(d * beat for _, d in notes)]) / STEP
    lead = vowels[0][0]
    source, target = [0.0], [0.0]
    for i, (a, b) in enumerate(vowels):
        end = vowels[i + 1][0] if i + 1 < len(vowels) else len(f0) - 1
        at, until = lead + starts[i], lead + starts[i + 1]
        rest = min(end - b, (until - at) * 0.5)  # согласные до следующей гласной
        source += [a, b]
        target += [at, until - rest]
    source.append(len(f0) - 1)
    target.append(target[-1] + min(len(f0) - 1 - vowels[-1][1], 60))
    grid = np.arange(int(target[-1]))
    back = np.interp(grid, target, source)
    k = np.clip(np.round(back).astype(int), 0, len(f0) - 1)
    melody = np.zeros(len(grid))
    for i, (name, _) in enumerate(notes):
        a, b = int(lead + starts[i]) if i else 0, int(lead + starts[i + 1]) if i + 1 < len(notes) else len(grid)
        melody[a:b] = np.log(hz(name))
    glide = np.hanning(19) / np.hanning(19).sum()
    melody = np.convolve(np.pad(melody, 9, "edge"), glide, "valid")
    sec = grid * STEP
    since = np.zeros(len(grid))
    for i in range(len(notes)):
        a = int(lead + starts[i])
        since[a:] = np.arange(len(grid) - a) * STEP
    melody += np.clip((since - 0.25) / 0.3, 0, 1) * 0.011 * np.sin(2 * np.pi * 5.4 * sec)  # вибрато только на долгих нотах
    voiced = f0[k] > 0
    y = pyworld.synthesize(np.where(voiced, np.exp(melody), 0.0), sp[k].copy(order="C"), ap[k].copy(order="C"), RATE, STEP * 1000)
    return y, lead * STEP


def pluck(freq: float, seconds: float, bright: float) -> np.ndarray:
    """Мягкая струна: обертоны, которые гаснут тем быстрее, чем они выше."""
    t = np.arange(int(seconds * RATE)) / RATE
    y = sum(np.sin(2 * np.pi * freq * n * t) * bright**n / n * np.exp(-t * (1.1 + 0.8 * n)) for n in range(1, 9))
    return y * np.minimum(1, t / 0.006)


def pad(freqs: list[float], seconds: float) -> np.ndarray:
    t = np.arange(int(seconds * RATE)) / RATE
    y = sum(np.sin(2 * np.pi * f * d * t + p) * a for f in freqs for d, a, p in ((1.0, 0.6, 0.0), (1.003, 0.5, 1.7), (2.0, 0.12, 0.6)))
    return y * np.minimum(1, t / 0.5) * np.minimum(1, (seconds - t) / 0.5)


CHORDS = {"G": ("G2", ["G3", "B3", "D4"]), "D": ("D2", ["F#3", "A3", "D4"]), "Em": ("E2", ["G3", "B3", "E4"]), "C": ("C2", ["G3", "C4", "E4"]), "Am": ("A2", ["A3", "C4", "E4"])}


def melody(names: str, beats: str) -> list[tuple[str, float]]:
    return list(zip(names.split(), [float(b) for b in beats.split()]))


# Размер 6/8: строка занимает четыре такта по три доли. Последний слог тянется.
NINE = "1 .5 .5 1 .5 .5 1 1 3"
VERSE = [
    (melody("D4 D4 E4 G4 G4 A4 B4 A4 G4", NINE), ["G", "Em"]),
    (melody("B4 B4 A4 G4 G4 E4 G4 E4 D4", NINE), ["C", "D"]),
    (melody("D4 D4 E4 G4 G4 A4 B4 A4 B4", NINE), ["G", "Em"]),
    (melody("C5 B4 A4 G4 A4 B4 A4 F#4 G4", NINE), ["C", "G"]),
]
CHORUS = [
    (melody("B4 C5 D5 D5 C5 B4 A4 B4 G4", NINE), ["G", "C"]),
    (melody("A4 B4 C5 C5 B4 A4 G4 A4", "1 .5 .5 1 .5 .5 1 4"), ["Am", "D"]),
    (melody("B4 C5 D5 D5 C5 B4 A4 B4 E4", NINE), ["Em", "C"]),
    (melody("C5 B4 A4 G4 A4 B4 A4 F#4 G4", NINE), ["D", "G"]),
]
TEN = "1 .5 .5 1 .5 .5 1 .5 .5 3"

DAWN_1 = ["Утро встаёт над спящей горой", "Свет разливается тихо вдаль", "Ты говоришь как прежде со мной", "Тает под солнцем моя печаль"]
DAWN_C = ["Радость моя навеки в Тебе", "Сердце моё опять поёт", "Ты на моей стороне всегда", "Крепкая под ногами скала"]
DAWN_2 = ["Вечер укроет долины внизу", "Звёзды зажгутся опять вверху", "Имя Твоё я с собой несу", "Песню пою в тишине ночной"]
HOME_1 = ["Ветер по полю листья несёт", "Снова дорога нас позовёт", "Я не боюсь ни ночи ни дня", "Ты на дороге держишь меня"]
HOME_C = ["Где-то вдали горит огонь", "Дверь открывает Твоя ладонь", "Путь мой домой светлее дня", "Ты на пороге ждёшь меня"]


def fit(line: str, tune: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """Нот столько, сколько слогов: лишний слог повторяет соседнюю ноту и делит с ней долю."""
    count = sum(c in VOWELS for c in line.lower())
    tune = list(tune)
    while len(tune) < count:
        i = max(range(len(tune) - 1), key=lambda n: tune[n][1])
        name, beats = tune[i]
        tune[i : i + 1] = [(name, beats / 2), (name, beats / 2)]
    while len(tune) > count:
        i = min(range(1, len(tune) - 1), key=lambda n: tune[n][1])
        tune[i - 1] = (tune[i - 1][0], tune[i - 1][1] + tune[i][1])
        tune.pop(i)
    return tune


def record(parts: list[tuple[list[str], list]], beat: float) -> np.ndarray:
    """Вступление в четыре такта, части с проигрышем между ними, затихание."""
    bar = 3 * beat
    line_len, gap = 4 * bar, 2 * bar
    total = 4 * bar + sum(len(lines) * line_len + gap for lines, _ in parts) + 3
    voice, music = np.zeros(int(total * RATE)), np.zeros(int(total * RATE))

    def put(where: np.ndarray, at: float, y: np.ndarray, gain: float = 1.0) -> None:
        a = max(0, int(at * RATE))
        b = min(len(where), a + len(y))
        where[a:b] += y[: b - a] * gain

    def play(at: float, chord: str, bars: int) -> None:
        low, notes = CHORDS[chord]
        put(music, at, pad([hz(n) for n in notes], bars * bar + 0.4), 0.05)
        for n in range(bars):
            put(music, at + n * bar, pluck(hz(low), 1.8, 0.6), 0.32)
            for i in range(1, 6):
                put(music, at + n * bar + i * beat / 2, pluck(hz(notes[(i - 1) % 3]) * (2 if i == 3 else 1), 1.1, 0.55), 0.13)

    at = 0.0
    for chord in ("G", "Em", "C", "D"):
        play(at, chord, 1)
        at += bar
    for lines, tune in parts:
        for line, (notes, chords) in zip(lines, tune):
            y, lead = sing(line, fit(line, notes), beat)
            put(voice, at - lead, y)
            for i, chord in enumerate(chords):
                play(at + i * 2 * bar, chord, 2)
            at += line_len
        play(at, "G", 1)
        play(at + bar, "D", 1)
        at += gap
    play(at, "G", 1)
    voice /= np.abs(voice).max()
    room = np.random.default_rng(7).normal(size=int(1.1 * RATE)) * np.exp(-np.arange(int(1.1 * RATE)) / (0.28 * RATE))
    size = len(voice) + len(room)
    echo = np.fft.irfft(np.fft.rfft(voice, size) * np.fft.rfft(room / np.abs(room).sum(), size), size)[: len(voice)]
    mix = voice * 0.8 + echo * 2.2 + music * 0.9
    fade = np.minimum(1, (len(mix) - np.arange(len(mix))) / (2.5 * RATE))
    return mix * fade / np.abs(mix).max() * 0.92


def background(seconds: float, beat: float) -> np.ndarray:
    """Тихая музыка под всю инструкцию: те же аккорды без голоса."""
    bar = 3 * beat
    y = np.zeros(int((seconds + 3) * RATE))
    for n in range(int(seconds / bar)):
        low, notes = CHORDS[("G", "Em", "C", "D", "G", "Em", "Am", "D")[n // 2 % 8]]
        rows = [(0.0, pluck(hz(low), 2.4, 0.5), 0.3), (0.0, pad([hz(x) for x in notes], bar + 0.6), 0.05)]
        rows += [(i * beat / 2, pluck(hz(notes[(i - 1) % 3]), 1.5, 0.45), 0.1) for i in range(1, 6) if (n + i) % 4]
        for at, sound, gain in rows:
            a = int((n * bar + at) * RATE)
            y[a : a + len(sound)] += sound[: len(y) - a] * gain
    return y / np.abs(y).max() * 0.7


def save(folder: Path, name: str, y: np.ndarray) -> Path:
    raw, out = folder / "raw.wav", folder / f"{name}.mp3"
    with wave.open(str(raw), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((y * 32767).astype(np.int16).tobytes())
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-ar", "44100", "-b:a", "160k", str(out)], check=True)
    raw.unlink()
    return out


def main(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    # Поют припев трижды, а в тексте он стоит дважды: программа заметит и это.
    dawn = record([(DAWN_1, VERSE), (DAWN_C, CHORUS), (DAWN_2, VERSE), (DAWN_C, CHORUS), (DAWN_C, CHORUS)], beat=0.46)
    # В тексте (record.mjs) написано «Завтра дорога нас позовёт», а поют «Снова».
    home = record([(HOME_1, VERSE), (HOME_C, CHORUS)], beat=0.44)
    for name, y in (("Песня рассвета", dawn), ("Дорога домой", home), ("фон", background(200, 0.6))):
        print(f"{save(folder, name, y).name}: {len(y) / RATE:.0f} с")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
