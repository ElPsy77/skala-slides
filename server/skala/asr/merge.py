"""Сборка слов из кусочков модели и слияние двух проходов."""

from __future__ import annotations

import math
import re
from typing import TypedDict

import numpy as np


class Word(TypedDict):
    w: str  # слово вместе со знаками препинания
    s: float  # начало, секунды
    e: float  # конец, секунды
    p: float  # уверенность 0..1


_LETTER = re.compile(r"\w", re.UNICODE)
_OPENING = "\"«„“('"
_GAP = 2.0  # тишина в одном проходе, которую проверяем по другому
_MIN_CONFIDENCE = 0.5
_DISPUTED = 0.55  # проходы услышали разное: слово попадёт в список «Стоит проверить»


def tokens_to_words(tokens, stamps, logprobs, offset: float) -> list[Word]:
    raw: list[dict] = []
    space = True  # пробел бывает и началом кусочка, и отдельным кусочком
    for tok, at, lp in zip(tokens, stamps, logprobs):
        piece = tok.replace("▁", " ")
        body = piece.strip()
        starts = space or piece[:1].isspace()
        space = piece[-1:].isspace()
        if not body:
            space = True
            continue
        if starts and not _LETTER.search(body) and raw and body[0] not in _OPENING:
            # отдельный знак: тире оставляем через пробел, остальное прижимаем
            raw[-1]["w"] += f" {body}" if body in "—–-" else body
            continue
        if starts:
            raw.append({"w": body, "s": at, "e": at, "lp": []})
        else:
            raw[-1]["w"] += body
        if _LETTER.search(body):  # точку модель ставит с опозданием, конец слова считаем по буквам
            raw[-1]["e"] = at
            raw[-1]["lp"].append(float(lp))
    out: list[Word] = []
    for i, r in enumerate(raw):
        p = math.exp(sum(r["lp"]) / len(r["lp"])) if r["lp"] else 0.0
        end = r["e"] + 0.24  # TODO: конец слова здесь оценка, на пении её никто не мерил: docs/ROADMAP.md, раздел 7.3
        if i + 1 < len(raw):
            end = min(end, max(raw[i + 1]["s"], r["e"] + 0.04))
        out.append({"w": r["w"], "s": round(offset + r["s"], 2), "e": round(offset + end, 2), "p": round(min(1.0, p), 3)})
    return out


def weight(words: list[Word]) -> float:
    """Сколько услышано уверенно: и больше слов, и твёрже каждое."""
    return sum(w["p"] for w in words)


def latin(words: list[Word]) -> float:
    """Доля латинских букв."""
    letters = [c for w in words for c in w["w"].lower() if c.isalpha()]
    return sum("a" <= c <= "z" for c in letters) / max(1, len(letters))


def better(words: list[Word], english: list[Word]) -> list[Word]:
    """Отрезок услышан дважды: без подсказки и как английский. Второму ответу верим, если он и правда
    английский и модель в нём увереннее. Слабый не берём: на проигрыше ей чудятся слова."""
    sure = weight(english)
    fits = latin(english) > 1 / 3 and sure > weight(words) and sure >= _MIN_CONFIDENCE * len(english)
    return english if fits else words


def _key(w: str) -> str:
    return re.sub(r"\W+", "", w.lower().replace("ё", "е"))


def _same(a: str, b: str) -> bool:
    a, b = _key(a), _key(b)
    if not a or not b:
        return False
    n = min(len(a), len(b))
    return a == b or (n >= 4 and a[: n - 1] == b[: n - 1])


def _anchor(ws: list[Word], order: range, other: list[Word]) -> tuple[int, int] | None:
    """Ближайшее к разрезу слово, которое слышали оба прохода: его место в одном и в другом.
    Крайнее у разреза должно совпасть полностью, оно могло оборваться."""
    for k in order:
        close = [j for j, o in enumerate(other) if abs(o["s"] - ws[k]["s"]) < 0.8]
        equal = [j for j in close if (_key(other[j]["w"]) == _key(ws[k]["w"]) if k == order[0] else _same(other[j]["w"], ws[k]["w"]))]
        if equal:
            return k, min(equal, key=lambda j: abs(other[j]["s"] - ws[k]["s"]))
    return None


def _torn(left: str, right: str, whole: list[Word]) -> bool:
    """Одно из слов у разреза — обрывок целого слова из второго прохода."""
    a, b = _key(left), _key(right)
    keys = [_key(w["w"]) for w in whole]
    return any((a and k != a and k.startswith(a)) or (b and k != b and k.endswith(b)) for k in keys)


def mend(main: list[Word], cuts: list[float], other: list[Word], other_cuts: list[float]) -> list[Word]:
    """На границе отрезков слово могло разорваться. Берём это место у прохода, который слышал его целиком."""
    out = list(main)
    for t in cuts:
        if any(abs(c - t) < 1.5 for c in other_cuts):
            continue
        i = next((k for k, w in enumerate(out) if w["s"] >= t), len(out))
        left = _anchor(out, range(i - 1, max(-1, i - 5), -1), other)
        right = _anchor(out, range(i, min(len(out), i + 4)), other)
        if not left or not right or right[1] <= left[1]:
            continue
        (first, a), (last, b) = left, right
        lo, hi = out[first]["s"], out[last]["s"]
        if any(lo - 0.3 < c < hi + 0.3 for c in other_cuts):
            continue
        ours, theirs = out[first + 1 : last], other[a + 1 : b]
        lost = len(ours) - len(theirs)
        if lost > 1 or (lost == 1 and not _torn(out[i - 1]["w"], out[i]["w"], other[a : b + 1])):
            continue
        if theirs and sum(w["p"] for w in theirs) / len(theirs) < _MIN_CONFIDENCE:
            continue
        known = {_key(w["w"]) for w in ours}
        inner: list[Word] = [
            {"w": w["w"], "s": min(max(w["s"], lo), hi), "e": min(max(w["e"], lo), hi), "p": w["p"] if _key(w["w"]) in known else min(w["p"], _DISPUTED)}
            for w in theirs
        ]
        out[first : last + 1] = [{**out[first], "w": other[a]["w"]}, *inner, {**out[last], "w": other[b]["w"]}]
    return out


def fill_gaps(main: list[Word], other: list[Word], duration: float) -> list[Word]:
    """В паузы основного прохода вставляет слова, которые уверенно услышал второй."""
    if not main:
        return [w for w in other if w["p"] >= _MIN_CONFIDENCE]
    out: list[Word] = []
    edges = [(None, main[0]), *zip(main, main[1:]), (main[-1], None)]
    for left, right in edges:
        if left is not None:
            out.append(left)
        lo = left["s"] if left else -1.0
        hi = right["s"] if right else duration + 1.0
        if hi - lo < _GAP:
            continue
        found = [w for w in other if lo + 0.5 < w["s"] < hi - 0.3]
        # края: то же слово, услышанное чуть раньше или позже
        while found and left is not None and found[0]["s"] - lo < 1.5 and _same(found[0]["w"], left["w"]):
            found.pop(0)
        while found and right is not None and hi - found[-1]["s"] < 1.5 and _same(found[-1]["w"], right["w"]):
            found.pop()
        if found and sum(w["p"] for w in found) / len(found) >= _MIN_CONFIDENCE:
            out.extend(found)
    return out


def loud_gaps(words: list[Word], x: np.ndarray, rate: int, longest: float = 24.0) -> list[tuple[float, float]]:
    """Отрезки, где слов нет, а звук есть: там модель могла пропустить фразу."""
    if not words:
        return []
    level = float(np.sqrt((x**2).mean())) or 1.0
    out = []
    stops = [(0.0, words[0]["s"]), *((a["e"], b["s"]) for a, b in zip(words, words[1:])), (words[-1]["e"], len(x) / rate)]
    hop = rate // 5
    for a, b in stops:
        if b - a < 3.5:
            continue
        piece = x[int(a * rate) : int(b * rate)]
        n = len(piece) // hop
        loud = np.sqrt((piece[: n * hop].reshape(n, hop) ** 2).mean(axis=1)) > level * 0.25
        start = quiet = None
        for i, on in enumerate([*loud, *[False] * 6]):  # громкие участки; провалы короче секунды не в счёт
            if on:
                start, quiet = i if start is None else start, None
            elif start is not None:
                quiet = i if quiet is None else quiet
                if i - quiet >= 5:
                    lo, hi = a + start * 0.2, min(b, a + quiet * 0.2)
                    while hi - lo >= 2.5:
                        out.append((lo, min(hi, lo + longest)))
                        lo += longest
                    start = quiet = None
    return out
