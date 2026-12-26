"""Обновление по-настоящему: update.bat скачивает архив и заменяет файлы в маленькой копии программы."""

import functools
import http.server
import os
import re
import shutil
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
CLOSED = "http://127.0.0.1:1"  # на этом порту никого нет

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="нужны cmd и PowerShell из Windows")


def program(folder: Path, version: str, page: str) -> Path:
    """Всё, что нужно обновлению, а вместо установки библиотек заглушка."""
    (folder / "scripts").mkdir(parents=True)
    for name in ("update.bat", "scripts/common.ps1", "scripts/update.ps1"):
        shutil.copy(ROOT / name, folder / name)
    (folder / "scripts/install.ps1").write_text("exit 0", encoding="utf-8")
    (folder / "server/skala").mkdir(parents=True)
    (folder / "server/skala/launcher.py").touch()
    (folder / "server/skala/__init__.py").write_text(f'__version__ = "{version}"\n', encoding="utf-8")
    (folder / "web/dist/assets").mkdir(parents=True)
    (folder / "web/dist/assets" / page).touch()
    return folder


@pytest.fixture
def installed(tmp_path):
    return program(tmp_path / "Моя программа", "1.0.0", "old.js")


@pytest.fixture
def site(tmp_path):
    """Сайт, который отдаёт настоящий архив новой версии и архив с посторонним содержимым."""
    www = tmp_path / "www"
    www.mkdir()
    program(tmp_path / "новая" / "skala-slides-main", "1.0.1", "new.js")
    shutil.make_archive(str(www / "main"), "zip", tmp_path / "новая")
    with zipfile.ZipFile(www / "wrong.zip", "w") as z:
        z.writestr("other/readme.txt", "не то")

    class Silent(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Silent, directory=www))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


def update(folder, tmp_path, address):
    # Если набрать update.bat в PowerShell 7, старому PowerShell достанутся его модули, а они там не работают.
    foreign = tmp_path / "Modules" / "Microsoft.PowerShell.Archive"
    foreign.mkdir(parents=True)
    (foreign / "Microsoft.PowerShell.Archive.psm1").write_text("function Expand-Archive { throw 'foreign module' }", encoding="utf-8")
    env = {**os.environ, "SKALA_HOME": str(tmp_path / "home"), "SKALA_PORT": "1"}
    env["PSModulePath"] = f"{foreign.parent};{env.get('PSModulePath', '')}"
    r = subprocess.run(["cmd.exe", "/c", str(folder / "update.bat"), "-Quiet", "-From", address], env=env, capture_output=True, timeout=90)
    version = re.search(r'"([\d.]+)"', (folder / "server/skala/__init__.py").read_text(encoding="utf-8"))[1]
    return r.returncode, version, sorted(f.name for f in (folder / "web/dist/assets").iterdir()), r.stdout.decode("utf-8", "replace")


def test_new_version_replaces_the_old_one(installed, tmp_path, site):
    code, version, pages, said = update(installed, tmp_path, f"{site}/main.zip")
    assert (code, version, pages) == (0, "1.0.1", ["new.js"]), said


@pytest.mark.parametrize("name", ["wrong.zip", "nothing.zip"])
def test_bad_download_changes_nothing_and_is_reported(installed, tmp_path, site, name):
    code, version, pages, said = update(installed, tmp_path, f"{site}/{name}")
    assert (code, version, pages) == (1, "1.0.0", ["old.js"]), said


def test_no_internet_changes_nothing_and_is_reported(installed, tmp_path):
    code, version, pages, said = update(installed, tmp_path, CLOSED)
    assert (code, version, pages) == (1, "1.0.0", ["old.js"]), said
    assert "интернет" in said


@pytest.mark.parametrize("name", ["install", "update"])
@pytest.mark.parametrize("code", [0, 1])
def test_bat_passes_the_result_on(tmp_path, name, code):
    shutil.copy(ROOT / f"{name}.bat", tmp_path)
    (tmp_path / "scripts").mkdir()
    # Обновление заменяет и сам update.bat, пока cmd его выполняет: новое содержимое выполниться не должно.
    (tmp_path / f"scripts/{name}.ps1").write_text(f"Set-Content '{tmp_path / 'update.bat'}' (('echo EXTRA' + [char]10) * 200); exit {code}", encoding="utf-8")
    r = subprocess.run(["cmd.exe", "/c", str(tmp_path / f"{name}.bat")], capture_output=True, timeout=60)
    assert r.returncode == code and b"EXTRA" not in r.stdout
