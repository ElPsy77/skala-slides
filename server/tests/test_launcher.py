"""Запуск отдельным процессом, как это делает start.bat."""

import json
import os
import random
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

SERVER = Path(__file__).resolve().parents[1]


@pytest.fixture
def port():
    # Не из числа временных портов Windows: там соединение может случайно попасть само в себя.
    for n in random.sample(range(21000, 29000), 50):
        with socket.socket() as a, socket.socket() as b:
            try:
                a.bind(("127.0.0.1", n))
                b.bind(("127.0.0.1", n + 1))
                return n
            except OSError:
                continue
    pytest.skip("нет свободных портов")


def launch(home, port, *extra, **env):
    return subprocess.Popen(
        [sys.executable, "-X", "utf8", "-m", "skala", "--no-browser", *extra],
        cwd=SERVER,
        env={**os.environ, "SKALA_HOME": str(home), "SKALA_PORT": str(port), **env},
        stderr=subprocess.PIPE,
    )


def ask(port, path, method="GET"):
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
    with urllib.request.urlopen(r, timeout=3) as x:
        return json.load(x)


def wait_until_up(port):
    for _ in range(100):
        try:
            return ask(port, "/api/status")
        except OSError:
            time.sleep(0.1)
    raise AssertionError("программа не поднялась за 10 секунд")


def written(f):
    """Адрес записывает соседний поток, поэтому он может появиться чуть позже первого ответа."""
    for _ in range(50):
        if f.exists() and (text := f.read_text(encoding="ascii")):
            return text
        time.sleep(0.1)
    raise AssertionError(f"не появился файл {f.name}")


def test_program_starts_once_and_stops_when_asked(tmp_path, port):
    first = launch(tmp_path, port)
    try:
        assert wait_until_up(port)["app"] == "skala-slides"
        address = tmp_path / "address.txt"  # по этому файлу start.bat узнаёт, что программа поднялась
        assert written(address) == f"http://127.0.0.1:{port}/"
        address.unlink()
        second = launch(tmp_path, port)
        assert second.wait(15) == 0  # уже работает: второй экземпляр не нужен
        assert written(address) == f"http://127.0.0.1:{port}/"
        ask(port, "/api/quit", "POST")
        assert first.wait(10) == 0
        assert not address.exists()
    finally:
        first.kill()
    assert (tmp_path / "logs" / "skala.log").exists()


def test_busy_port_is_not_a_problem(tmp_path, port):
    with socket.socket() as other:
        other.bind(("127.0.0.1", port))
        other.listen()
        p = launch(tmp_path, port)
        try:
            assert wait_until_up(port + 1)["app"] == "skala-slides"
        finally:
            p.kill()


def test_program_with_another_folder_is_not_taken_for_this_one(tmp_path, port):
    """Две папки данных: две программы. Иначе вторая молча закрылась бы, приняв чужие презентации за свои."""
    first, second = launch(tmp_path / "одна", port), None
    try:
        wait_until_up(port)
        second = launch(tmp_path / "другая", port)
        assert Path(wait_until_up(port + 1)["home"]) == tmp_path / "другая"
    finally:
        first.kill()
        if second:
            second.kill()


def test_window_gets_the_reason_without_advice_for_the_browser_version(tmp_path, port):
    """В настольной версии нет файла install: совет запустить его сбил бы человека с толку."""
    broken = tmp_path / "bad"
    broken.mkdir()
    (broken / "uvicorn.py").write_text("raise ImportError('библиотека не установлена')", encoding="utf-8")
    p = launch(tmp_path / "home", port, PYTHONPATH=str(broken), SKALA_SHELL="1")
    _, err = p.communicate(timeout=20)
    assert p.returncode == 1 and "install" not in err.decode("utf-8")
    assert "библиотека не установлена" in err.decode("utf-8")


def test_failure_at_start_is_written_down_and_explained(tmp_path, port):
    broken = tmp_path / "bad"
    broken.mkdir()
    (broken / "uvicorn.py").write_text("raise ImportError('библиотека не установлена')", encoding="utf-8")
    p = launch(tmp_path / "home", port, PYTHONPATH=str(broken))
    _, err = p.communicate(timeout=20)
    assert p.returncode == 1 and "install" in err.decode("utf-8")
    assert "библиотека не установлена" in (tmp_path / "home" / "logs" / "запуск.log").read_text(encoding="utf-8")


def lost(folder):
    """Папку перенесли на другой диск, оставив на её месте ссылку, а диск отключили."""
    disk = folder.parent / "отключённый диск"
    disk.mkdir(parents=True)
    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(str(disk), str(folder))
    else:
        folder.symlink_to(disk)
    disk.rmdir()
    return folder


@pytest.mark.parametrize("name", [".", "models", "logs"])
def test_folder_that_does_not_open_is_named(tmp_path, port, name):
    """Программа падала второй раз, пока записывала причину. Человек видел английское окно Windows,
    а окно «Скалы» две минуты ждало ответа и причину не называло."""
    folder = lost(tmp_path / "SkalaSlides" / name)
    p = launch(tmp_path / "SkalaSlides", port)
    _, err = p.communicate(timeout=20)
    said = err.decode("utf-8")
    assert p.returncode == 1 and "Traceback" not in said
    assert said.splitlines()[:2] == ["Не открывается папка", str(folder)]  # по этим словам причину узнаёт окно: trouble.rs
    assert said.count(str(folder)) == 1 and "попробуйте снова" in said


def test_folder_without_access_is_named(tmp_path, port):
    folder = tmp_path / "projects"
    folder.mkdir()
    if sys.platform == "win32":
        subprocess.run(["icacls", str(folder), "/deny", "*S-1-1-0:(RD)"], check=True, capture_output=True)
    else:
        folder.chmod(0)
    try:
        os.scandir(folder).close()
        pytest.skip("этому пользователю открыто всё")
    except PermissionError:
        pass
    p = launch(tmp_path, port)
    try:
        _, err = p.communicate(timeout=20)
    finally:
        p.kill()
        if sys.platform == "win32":
            subprocess.run(["icacls", str(folder), "/remove:d", "*S-1-1-0"], check=True, capture_output=True)
        else:
            folder.chmod(0o700)
    said = err.decode("utf-8")
    assert p.returncode == 1 and said.splitlines()[:2] == ["Не открывается папка", str(folder)]
    assert "доступ" in said


def test_reason_is_told_even_when_the_log_cannot_be_written(tmp_path, port):
    """Неудача с журналом не должна заслонить саму причину."""
    for name in ("skala.log", "запуск.log"):
        (tmp_path / "home" / "logs" / name).mkdir(parents=True)
    spare = tmp_path / "temp"
    spare.mkdir()
    p = launch(tmp_path / "home", port, SKALA_SHELL="1", TMP=str(spare), TMPDIR=str(spare))
    _, err = p.communicate(timeout=20)
    said = err.decode("utf-8")
    assert p.returncode == 1 and "Traceback" not in said and "skala.log" in said
    assert "skala.log" in (spare / "запуск.log").read_text(encoding="utf-8")


def test_no_password_no_network(tmp_path, port):
    p = launch(tmp_path, port, SKALA_HOST="0.0.0.0")
    _, err = p.communicate(timeout=20)
    assert p.returncode == 1 and "SKALA_PASSWORD" in err.decode("utf-8")
    p = launch(tmp_path, port, SKALA_HOST="0.0.0.0", SKALA_PASSWORD="123")
    _, err = p.communicate(timeout=20)
    assert p.returncode == 1 and "корот" in err.decode("utf-8")


def test_with_a_password_the_program_asks_for_it(tmp_path, port):
    p = launch(tmp_path, port, SKALA_PASSWORD="длинный пароль")
    try:
        for _ in range(100):
            try:
                assert urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=3).read() == b"ok"
                break
            except OSError:
                time.sleep(0.1)
        with pytest.raises(urllib.error.HTTPError) as e:
            ask(port, "/api/status")
        assert e.value.code == 401
    finally:
        p.kill()
