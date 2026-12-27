"""Номер и описание выпуска: по ним у людей решается, что новее и что им показать."""

import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

DESKTOP = Path(__file__).resolve().parents[2] / "desktop"
spec = importlib.util.spec_from_file_location("release", DESKTOP / "release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

LOG = """# Что нового

## 1.3.0, январь 2027

- Первое.
- Второе.

### Исправлено

- Третье.

## 1.2.0, декабрь 2026

- Старое.
"""


def test_trial_versions_come_before_the_finished_one():
    assert release.number("beta", "1.3.0", ["v1.2.0"], 57) == "1.3.0-beta.57"


def test_after_a_release_trial_versions_belong_to_the_next_one():
    """Иначе пробная 1.3.0-beta.58 считалась бы старее вышедшей 1.3.0, и её никто бы не увидел."""
    assert release.number("beta", "1.3.0", ["v1.2.0", "v1.3.0"], 58) == "1.3.1-beta.58"


def test_finished_version_is_released_once():
    assert release.number("stable", "1.3.0", ["v1.2.0", "v1.3.0-beta.57"], 1) == "1.3.0"
    with pytest.raises(SystemExit, match="уже выпущена"):
        release.number("stable", "1.3.0", ["v1.3.0"], 1)


def test_build_gets_the_number_and_nothing_else(tmp_path):
    """Перед выпуском номер сверяет bash. Windows закончила бы строку знаками \\r\\n. Bash на GitHub лишний \\r убирает сам, а другой мог бы и оставить."""
    from skala import __version__

    for name in ("desktop/release.py", "server/skala/__init__.py"):
        (tmp_path / name).parent.mkdir(parents=True)
        shutil.copy2(DESKTOP.parent / name, tmp_path / name)
    subprocess.run(["git", "init", "-q", tmp_path], check=True)
    command = [sys.executable, tmp_path / "desktop" / "release.py", "number", "beta"]
    said = subprocess.run(command, check=True, capture_output=True, env={**os.environ, "GITHUB_RUN_NUMBER": "7"}).stdout
    assert said == f"{__version__}-beta.7\n".encode()
    assert f'"{__version__}-beta.7"' in (tmp_path / "server/skala/__init__.py").read_text(encoding="utf-8")


def test_description_is_taken_from_the_changelog():
    assert release.section(LOG, "1.3.0") == "- Первое.\n- Второе.\n\n### Исправлено\n\n- Третье."
    assert release.section(LOG, "1.2.0") == "- Старое."
    assert release.section(LOG, "1.4.0") == ""


def test_finished_version_without_a_description_is_not_released():
    with pytest.raises(SystemExit, match="CHANGELOG"):
        release.notes("1.4.0", LOG, [])


def test_trial_version_is_described_by_what_is_ready_or_by_changes():
    assert release.notes("1.3.0-beta.57", LOG, ["Правка"]) == "Пробная сборка.\n\n" + release.section(LOG, "1.3.0")
    assert release.notes("1.3.1-beta.58", LOG, ["Правка", "Ещё правка"]) == "Пробная сборка.\n\n- Правка\n- Ещё правка"


def test_card_describes_the_file_exactly(tmp_path):
    f = tmp_path / "Skala-1.3.0-beta.5-x64.zip"
    f.write_bytes(b"archive")
    card = json.loads(json.dumps(release.card("1.3.0-beta.5", f, "Что нового")))
    assert (card["version"], card["channel"], card["size"], card["data"]) == ("1.3.0-beta.5", "beta", 7, 1)
    assert card["sha256"] == hashlib.sha256(b"archive").hexdigest()


def test_this_version_is_described():
    """Нынешний номер обязан быть в CHANGELOG.md: из него берётся текст в окне обновления."""
    text = (DESKTOP.parent / "CHANGELOG.md").read_text(encoding="utf-8")
    from skala import __version__

    assert release.section(text, __version__)
