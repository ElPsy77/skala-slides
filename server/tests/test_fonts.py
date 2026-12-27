import hashlib
import json
import re
import sys
import time
from pathlib import Path

import pytest

from skala import fonts
from skala.config import RESOURCES
from skala.fonts import FontList

CSS = Path(__file__).resolve().parents[2] / "web" / "src" / "app.css"
# Лицензия PT Serif разрешает раздавать шрифт под этим именем только в том виде, в каком его выпустил автор.
PT_SERIF = {
    "PTSerif-Regular.ttf": "a4951fade06ff8f09b7673aa81ffb65a8cd409e24d3289a6dc670bc4dda2557a",
    "PTSerif-Bold.ttf": "038ba7336bd7ea14f12ad155bed51a4345cac5153275d521dec3ba04021c526e",
}


def test_every_font_the_page_asks_for_is_in_the_program():
    wanted = re.findall(r'url\("/resources/(fonts/[^"]+)"\)', CSS.read_text(encoding="utf-8"))
    assert len(wanted) > 10
    assert [w for w in wanted if not (RESOURCES / w).is_file()] == []


def test_font_with_a_reserved_name_is_not_changed():
    found = {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in (RESOURCES / "fonts").glob("PTSerif-*") if f.suffix != ".txt"}
    assert found == PT_SERIF


@pytest.mark.skipif(sys.platform != "win32", reason="список шрифтов системы читается только в Windows")
def test_installed_fonts_are_found_quickly(tmp_path):
    """Список нужен к открытию страницы, а шрифтов в Windows сотни."""
    # Первый проход поднимает файлы с диска. На машине GitHub это от трёх до семи секунд, а сама программа тратит меньше секунды.
    FontList(RESOURCES, tmp_path / "first.json").installed()
    started = time.time()
    found = {f["family"]: f for f in FontList(RESOURCES, tmp_path / "fonts.json").installed()}
    assert time.time() - started < 6
    assert found["Arial"]["kazakh"] and found["Arial"]["bold"]
    assert "Wingdings" not in found and "Yu Gothic" not in found


def test_second_start_reads_the_list_from_disk(tmp_path, monkeypatch):
    f = RESOURCES / "fonts" / "GolosText-Bold.ttf"
    monkeypatch.setattr(fonts, "_registry_files", lambda: [f])
    cache = tmp_path / "fonts.json"
    assert [x["family"] for x in FontList(RESOURCES, cache).installed()] == ["Golos Text"]
    monkeypatch.setattr(fonts, "_read", lambda _f: 1 / 0)
    assert [x["family"] for x in FontList(RESOURCES, cache).installed()] == ["Golos Text"]


def test_new_font_is_noticed_and_broken_cache_is_ignored(tmp_path, monkeypatch):
    files = [RESOURCES / "fonts" / "GolosText-Bold.ttf"]
    monkeypatch.setattr(fonts, "_registry_files", lambda: files)
    cache = tmp_path / "fonts.json"
    FontList(RESOURCES, cache).installed()
    files.append(RESOURCES / "fonts" / "Oswald-Bold.ttf")
    assert [x["family"] for x in FontList(RESOURCES, cache).installed()] == ["Golos Text", "Oswald"]
    cache.write_text("{", encoding="utf-8")
    assert len(FontList(RESOURCES, cache).installed()) == 2
    assert json.loads(cache.read_text(encoding="utf-8"))
