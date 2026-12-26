import numpy as np
import pytest

from skala.asr.merge import fill_gaps, loud_gaps, mend, tokens_to_words
from skala.asr.windows import split_by_quiet

RATE = 16000


def song(*loud, total=60.0):
    """Шум на заданных отрезках, тишина между ними."""
    rng = np.random.default_rng(1)
    x = np.zeros(int(total * RATE), np.float32)
    for a, b in loud:
        i, j = int(a * RATE), int(b * RATE)
        x[i:j] = rng.normal(0, 0.2, j - i)
    return x


def test_windows_cover_the_song_without_gaps():
    x = song((0, 60))
    w = split_by_quiet(x, RATE, 25)
    assert w[0][0] == 0 and w[-1][1] == len(x)
    assert all(a[1] == b[0] for a, b in zip(w, w[1:]))
    assert max(b - a for a, b in w) <= 25 * RATE


def test_cut_lands_in_the_pause_not_in_the_middle_of_a_word():
    x = song((0, 20), (21, 60))
    first_end = split_by_quiet(x, RATE, 25)[0][1] / RATE
    assert 20 <= first_end <= 21


def test_short_song_is_one_window():
    x = song((0, 5), total=5)
    assert split_by_quiet(x, RATE, 25) == [(0, len(x))]


def test_tokens_become_words_with_time_and_confidence():
    tokens = [" Лю", "блю", " Те", "бя", ",", " Бог"]
    stamps = [0.4, 0.6, 1.0, 1.2, 1.3, 2.0]
    logp = [0.0, 0.0, -0.1, -0.3, 0.0, -2.0]
    w = tokens_to_words(tokens, stamps, logp, offset=10.0)
    assert [x["w"] for x in w] == ["Люблю", "Тебя,", "Бог"]
    assert [x["s"] for x in w] == [10.4, 11.0, 12.0]
    assert w[0]["p"] == pytest.approx(1.0)
    assert w[2]["p"] == pytest.approx(np.exp(-2.0), abs=0.01)


def test_space_as_a_separate_token_starts_a_new_word():
    """Так на самом деле отвечает модель: пробел бывает отдельным кусочком."""
    w = tokens_to_words(["Ал", "тын", " ", "күн", "▁", "аспаны", ","], [0, 0.2, 0.5, 0.6, 1.0, 1.1, 1.4], [0.0] * 7, 0)
    assert [x["w"] for x in w] == ["Алтын", "күн", "аспаны,"]
    assert [x["s"] for x in w] == [0, 0.6, 1.1]


def test_word_confidence_ignores_punctuation():
    w = tokens_to_words([" Аминь", "."], [0.0, 0.2], [0.0, -5.0], offset=0)
    assert w[0]["w"] == "Аминь." and w[0]["p"] == pytest.approx(1.0)


def test_standalone_punctuation_sticks_to_the_previous_word():
    w = tokens_to_words([" Он", " —", " мой", " Спаситель", " !"], [0, 0.3, 0.6, 0.9, 1.4], [0.0] * 5, offset=0)
    assert [x["w"] for x in w] == ["Он —", "мой", "Спаситель!"]


def test_late_full_stop_does_not_stretch_the_word():
    """Точку модель часто ставит только перед следующей фразой."""
    w = tokens_to_words([" осын", "дай", ".", " Гүлің"], [66.6, 67.0, 73.9, 74.2], [0.0] * 4, 0)
    assert w[0]["w"] == "осындай." and w[0]["e"] < 67.5


def test_opening_quote_belongs_to_the_next_word():
    w = tokens_to_words([" Он", " скажет", ' "', "при", "вет", '"', "."], [0, 0.4, 0.8, 0.9, 1.0, 1.2, 1.3], [0.0] * 7, 0)
    assert [x["w"] for x in w] == ["Он", "скажет", '"привет".']
    w = tokens_to_words([" Он", " сказал", " «", "Аминь", "»"], [0, 0.4, 0.8, 0.9, 1.0], [0.0] * 5, 0)
    assert [x["w"] for x in w] == ["Он", "сказал", "«Аминь»"]


def test_suspicious_silences_are_the_loud_ones():
    x = song((0, 40))
    x[20 * RATE : 30 * RATE] = 0  # здесь действительно тихо
    ws = words("начало песни", 0) + words("после паузы", 19) + words("конец песни", 31)
    spans = loud_gaps(ws, x, RATE)
    assert len(spans) == 2
    (a, b), (c, d) = spans
    assert a < 2 and 18 <= b <= 19.5
    assert 31 <= c <= 33 and d <= 60


def words(text, start, step=0.5, p=0.9):
    return [{"w": t, "s": round(start + i * step, 2), "e": round(start + i * step + 0.3, 2), "p": p} for i, t in enumerate(text.split())]


def said(ws):
    return " ".join(w["w"] for w in ws)


def test_phrase_missed_by_the_first_pass_is_recovered():
    main = words("Менің елім, менің елім,", 0) + words("Туған жерім менің", 12)
    other = words("Менің елім, менің елім,", 0.05) + words("гүлің болып егілемін,", 3) + words("Туған жерім менің", 12.05)
    assert said(fill_gaps(main, other, 20)) == "Менің елім, менің елім, гүлің болып егілемін, Туған жерім менің"


def test_words_heard_by_both_passes_are_not_doubled():
    main = words("Тихо над полем", 0) + words("Светлое утро", 6)
    other = words("Тихо над полем б", 0.2) + words("Светлое утро", 5.7)
    assert said(fill_gaps(main, other, 10)).lower().split().count("светлое") == 1
    assert said(fill_gaps(main, other, 10)).lower().split().count("полем") == 1


def test_a_word_heard_a_little_later_or_earlier_is_not_doubled():
    main = words("Тихо над полем", 0) + words("Светлое утро", 8)
    other = words("полем", 1.7) + words("голос вдали", 4) + words("Светлое утро", 7.2)
    assert said(fill_gaps(main, other, 10)) == "Тихо над полем голос вдали Светлое утро"


def test_uncertain_noise_is_not_inserted():
    main = words("Свят Господь", 0) + words("Свят Господь", 20)
    other = words("Свят Господь", 0) + words("ммм ээ", 8, p=0.25) + words("Свят Господь", 20)
    assert said(fill_gaps(main, other, 25)) == "Свят Господь Свят Господь"


def test_missed_beginning_and_end_are_recovered():
    main = words("посреди песни поём", 10)
    other = words("Начало песни здесь", 1) + words("посреди песни поём", 10) + words("и конец песни тоже", 16)
    assert said(fill_gaps(main, other, 20)) == "Начало песни здесь посреди песни поём и конец песни тоже"


def test_empty_passes():
    assert fill_gaps([], [], 10) == []
    assert said(fill_gaps([], words("Аллилуйя Господь", 2), 10)) == "Аллилуйя Господь"


# --- стыки отрезков ---------------------------------------------------------


def test_word_torn_by_the_cut_is_taken_whole_from_the_other_pass():
    main = words("длинный путь. Снова рас Рассвет нам стал", 0)
    other = words("длинный путь. Снова рассвет нам стал опорой", 0)
    assert said(mend(main, [1.95], other, [])) == "длинный путь. Снова рассвет нам стал"


def test_misheard_neighbours_of_the_cut_are_both_replaced():
    main = words("посмотри, там при Дорого потом лес", 0)
    other = words("посмотри, там три дороги, потом лес", 0)
    assert said(mend(main, [1.45], other, [])) == "посмотри, там три дороги, потом лес"


def test_cut_inside_a_phrase_leaves_no_full_stop_and_capital():
    main = words("как я считала. Звёзды ночных небес", 0)
    other = words("как я считала звёзды ночных небес", 0)
    assert said(mend(main, [1.45], other, [])) == "как я считала звёзды ночных небес"


def test_both_passes_cut_here_nothing_changes():
    main = words("путь. Снова рас Рассвет нам", 0)
    other = words("путь. Снова рассвет нам", 0)
    assert mend(main, [1.45], other, [1.5]) == main
    assert mend(main, [1.45], other, [2.8]) == main  # рядом, хотя и не в самом этом месте


def test_other_pass_must_be_sure_and_share_words_around():
    main = words("путь. Снова рас Рассвет нам", 0)
    assert mend(main, [1.45], words("путь. Снова расцвет нам", 0, p=0.3), []) == main
    assert mend(main, [1.45], words("совсем другие слова тут", 0), []) == main
    assert mend(main, [1.45], [], []) == main


def test_words_the_other_pass_missed_are_kept():
    main = words("там сто звёзд зажгутся над тобой", 0)
    assert mend(main, [1.45], words("там сто зажгутся над тобой", 0), []) == main
    assert mend(main, [1.45], words("там сто над тобой", 0), []) == main


def test_other_pass_cut_inside_the_replaced_place_is_not_trusted():
    # второй проход разрезан чуть раньше: обрывок у него, а не у нас
    main = words("намысын бермеген қазағым. Ағым мықты ғой", 0, step=1.0)
    other = words("намысын бермеген қаз. Ағым мықты ғой", 0, step=1.0)
    assert mend(main, [2.95], other, [1.3]) == main


def test_words_the_passes_heard_differently_ask_for_a_check():
    main = words("посмотри, там при Дорого потом лес", 0)
    other = words("посмотри, там три дороги, потом лес", 0)
    got = {w["w"]: w["p"] for w in mend(main, [1.45], other, [])}
    assert got["три"] < 0.6 and got["дороги,"] < 0.6
    assert got["там"] == 0.9 and got["потом"] == 0.9
