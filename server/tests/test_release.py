"""Номер и описание выпуска: по ним у людей решается, что новее и что им показать."""

import contextlib
import fnmatch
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


def project(folder: Path) -> list[object]:
    """Репозиторий с одним коммитом и настоящим release.py. Возвращает начало команды."""
    for name in ("desktop/release.py", "server/skala/__init__.py"):
        (folder / name).parent.mkdir(parents=True)
        shutil.copy2(DESKTOP.parent / name, folder / name)
    git(folder, "init", "-q")
    git(folder, "add", ".")
    git(folder, "commit", "-q", "-m", "Первый", when="2026-12-01T12:00:00Z")  # метки одной секунды git ставит по имени, а не по порядку
    return [sys.executable, folder / "desktop" / "release.py"]


def git(folder: Path, *args: str, when: str = "2026-12-02T12:00:00Z") -> None:
    subprocess.run(["git", "-C", folder, "-c", "user.name=Скала", "-c", "user.email=skala@example.com", *args], check=True, env={**os.environ, "GIT_COMMITTER_DATE": when})


def test_build_gets_the_number_and_nothing_else(tmp_path):
    """Перед выпуском номер сверяет bash. Windows закончила бы строку знаками \\r\\n. Bash на GitHub лишний \\r убирает сам, а другой мог бы и оставить."""
    from skala import __version__

    command = [*project(tmp_path), "number", "beta"]
    said = subprocess.run(command, check=True, capture_output=True, env={**os.environ, "GITHUB_RUN_NUMBER": "7"}).stdout
    assert said == f"{__version__}-beta.7\n".encode()
    assert f'"{__version__}-beta.7"' in (tmp_path / "server/skala/__init__.py").read_text(encoding="utf-8")


def test_second_try_of_the_same_commit_keeps_the_number(tmp_path):
    """Выпуск вышел, а список версий обновить не удалось. «Re-run failed jobs» начинает задание сначала, на том же коммите."""
    from skala import __version__

    command = [*project(tmp_path), "number", "stable"]
    git(tmp_path, "tag", f"v{__version__}")
    assert subprocess.run(command, check=True, capture_output=True).stdout == f"{__version__}\n".encode()
    git(tmp_path, "commit", "-q", "--allow-empty", "-m", "Следующий")
    refused = subprocess.run(command, capture_output=True, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"})
    assert refused.returncode and "уже выпущена" in refused.stderr


def test_second_try_describes_the_same_changes(tmp_path, monkeypatch):
    """Метка сорвавшегося выпуска уже стоит. Если считать правки от неё, в окне обновления было бы пусто."""
    project(tmp_path)
    git(tmp_path, "tag", "v1.2.9")
    git(tmp_path, "commit", "-q", "--allow-empty", "-m", "Правка")
    git(tmp_path, "tag", "v9.9.9-beta.7")
    (tmp_path / "CHANGELOG.md").write_text(LOG, encoding="utf-8")
    monkeypatch.setattr(release, "ROOT", tmp_path)
    monkeypatch.setattr(release, "current", lambda: "9.9.9-beta.7")
    assert release._notes() == "Пробная сборка.\n\n- Правка"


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


class GitHub:
    """Выпуски на GitHub: ведёт себя как программа gh. В момент под номером `breaks` пропадает связь."""

    def __init__(self, breaks: int) -> None:
        old = {"number": 1, "releases": [{"version": "1.2.0", "sha256": hashlib.sha256(b"1.2.0").hexdigest()}]}
        self.releases = {"v1.2.0": {"Skala-1.2.0-x64.zip": b"1.2.0"}, "updates": {"versions.json": json.dumps(old).encode()}}
        self.breaks = breaks

    def moment(self) -> None:
        self.breaks -= 1
        if self.breaks == 0:
            raise subprocess.CalledProcessError(1, "gh")
        self.people_get_what_is_promised()

    def people_get_what_is_promised(self) -> None:
        """Всё, что есть в списке версий, можно скачать, и сумма сойдётся. Ни одна версия не исчезла."""
        lists = [json.loads(self.releases["updates"][name]) for name in ("versions.json", "versions-spare.json") if name in self.releases["updates"]]
        assert lists, "список версий потерян"
        for r in lists[0]["releases"] if "versions.json" in self.releases["updates"] else []:
            archive = self.releases[f"v{r['version']}"][f"Skala-{r['version']}-x64.zip"]
            assert hashlib.sha256(archive).hexdigest() == r["sha256"]
        assert all("1.2.0" in [r["version"] for r in found["releases"]] for found in lists)

    def __call__(self, *args: object, check: bool = True) -> bool:
        try:
            self.moment()
            self.do(*map(str, args))
        except subprocess.CalledProcessError:
            if check:
                raise
            return False
        return True

    def do(self, *args: str) -> None:
        match args:
            case ["api", "--silent", address]:
                self.need(address.rpartition("/")[2] in self.releases)
            case ["release", "download", tag, "--pattern", pattern, "--dir", folder, "--clobber"]:
                found = fnmatch.filter(self.releases.get(tag, {}), pattern)
                self.need(found)
                Path(folder).mkdir(exist_ok=True)
                for name in found:
                    (Path(folder) / name).write_bytes(self.releases[tag][name])
            case ["release", "create", tag, *_, installer, archive, sums]:
                self.need(tag not in self.releases)
                self.moment()  # файлы загружаются в черновик, людям он не виден
                self.releases[tag] = {Path(f).name: Path(f).read_bytes() for f in (installer, archive, sums)}
            case ["release", "upload", tag, file, "--clobber"]:
                self.releases[tag].pop(Path(file).name, None)
                self.moment()  # прежний файл уже удалён, новый ещё не загружен
                self.releases[tag][Path(file).name] = Path(file).read_bytes()
            case _:
                raise AssertionError(args)

    @staticmethod
    def need(fact: object) -> None:
        if not fact:
            raise subprocess.CalledProcessError(1, "gh")


def seal(old: Path, card: Path, new: Path) -> None:
    """Как skala-sign, но без подписи. Настоящий проверен в desktop/sign."""
    known, new_one = json.loads(old.read_text(encoding="utf-8")), json.loads(card.read_text(encoding="utf-8"))
    same = [r for r in known["releases"] if r["version"] == new_one["version"]]
    assert all(r["sha256"] == new_one["sha256"] for r in same), "под этим номером уже выпущен другой архив"
    if not same:
        known = {"number": known["number"] + 1, "releases": [new_one, *known["releases"]]}
    new.write_text(json.dumps(known), encoding="utf-8")


@pytest.mark.parametrize("breaks", range(1, 10))  # обращений восемь, в девятый раз всё прошло с первой попытки
def test_release_interrupted_at_any_moment_is_finished_by_a_second_try(breaks, tmp_path, monkeypatch):
    """Выпуск вышел, а список версий обновить не удалось: раньше повтор отказывался работать, и программа о версии не узнавала."""
    github = GitHub(breaks)
    monkeypatch.setattr(release, "gh", github)
    monkeypatch.setattr(release, "seal", seal)

    def attempt(number: int) -> None:
        out = tmp_path / str(number)
        out.mkdir()
        for name in ("Skala-Setup-x64.exe", "SHA256SUMS.txt", "Skala-1.3.0-x64.zip"):
            (out / name).write_bytes(f"{name}, сборка {number}".encode())  # архив каждый раз собирается заново и немного другой
        release.publish("1.3.0", "commit", "Что нового", out)

    with contextlib.suppress(subprocess.CalledProcessError):
        attempt(1)
    assert (github.breaks <= 0) == (breaks < 9)
    github.breaks = 0  # связь вернулась
    github.people_get_what_is_promised()
    attempt(2)
    github.people_get_what_is_promised()
    final = json.loads(github.releases["updates"]["versions.json"])
    assert [r["version"] for r in final["releases"]] == ["1.3.0", "1.2.0"]


def test_this_version_is_described():
    """Нынешний номер обязан быть в CHANGELOG.md: из него берётся текст в окне обновления."""
    text = (DESKTOP.parent / "CHANGELOG.md").read_text(encoding="utf-8")
    from skala import __version__

    assert release.section(text, __version__)
