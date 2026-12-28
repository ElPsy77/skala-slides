"""Что настоящая модель слышит в песнях из song.py: python listen.py <папка с песнями>. Слова ложатся рядом, в файлы .json."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))

from skala.asr.engine import Engine

engine = Engine(Path.home() / "SkalaSlides" / "models")
for song in sorted(Path(sys.argv[1]).glob("[А-Я]*.mp3")):  # «фон» без слов
    heard = engine.transcribe(song, "ru")
    song.with_suffix(".json").write_text(json.dumps(heard, ensure_ascii=False), encoding="utf-8")
    print(f"\n{song.name}, {heard['duration']} с, слушали {heard['seconds']} с на {heard['device']}:")
    print(" ".join(f"{w['w']}|{w['s']}|{w['e']}|{w['p']}" for w in heard["words"]))
