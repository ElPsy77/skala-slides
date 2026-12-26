"""Нарезка песни на отрезки, удобные модели, по самым тихим местам."""

from __future__ import annotations

import numpy as np


def split_by_quiet(x: np.ndarray, rate: int, target: float, earliest: float = 0.6) -> list[tuple[int, int]]:
    """Границы отрезков не длиннее target секунд. Разрез ищем между earliest*target
    и target там, где тише всего: так он не попадает в середину слова."""
    hop = rate // 10
    n = len(x) // hop
    limit = int(target * 10)
    if n <= limit:
        return [(0, len(x))]
    frames = x[: n * hop].reshape(n, hop)
    level = np.sqrt((frames**2).mean(axis=1))
    level = np.convolve(level, np.ones(3) / 3, "same")
    cuts, at = [0], 0
    while n - at > limit:
        lo = at + int(limit * earliest)
        at = lo + int(np.argmin(level[lo : at + limit]))
        cuts.append(at * hop)
    return list(zip(cuts, [*cuts[1:], len(x)]))
