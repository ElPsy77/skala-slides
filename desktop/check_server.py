"""Проверяет собранный сервер так, как его увидит чужой компьютер.

    python desktop/check_server.py <папка со skala-server.exe> [запись песни] [язык]

Смотрит библиотеки Visual C++ и чужие кодировщики, запускает сервер без чужого PATH и с временной папкой данных,
открывает страницу, принимает звук во всех форматах, распознаёт запись и закрывает. Модель берёт из SkalaSlides
и ничего там не меняет. Python нужен тот, которым собирали: со списком server/requirements-pack.txt.
Библиотеки из System32 скрыть нельзя, поэтому чистую Windows эта проверка не заменяет."""

from __future__ import annotations

import ctypes
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ("msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll")
OLDEST = (14, 44)  # как в scripts/install.ps1


def file_version(path: Path) -> tuple[int, int]:
    api = ctypes.WinDLL("version")
    data = ctypes.create_string_buffer(api.GetFileVersionInfoSizeW(str(path), None))
    api.GetFileVersionInfoW(str(path), 0, len(data), data)
    value, size = ctypes.POINTER(ctypes.c_uint32)(), ctypes.c_uint()
    api.VerQueryValueW(data, "\\", ctypes.byref(value), ctypes.byref(size))
    return value[2] >> 16, value[2] & 0xFFFF


def runtime(folder: Path) -> list[str]:
    """На новой Windows библиотек Visual C++ нет: всё, что из них просят наши файлы, должно лежать рядом и быть свежим."""
    import pefile

    bad = []
    files = [f for f in folder.rglob("*") if f.suffix.lower() in (".exe", ".dll", ".pyd")]
    here = {f.name.lower() for f in files}
    for f in files:
        pe = pefile.PE(str(f), fast_load=True)
        pe.parse_data_directories([pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_IMPORT"]])
        asked = {i.dll.decode().lower() for i in getattr(pe, "DIRECTORY_ENTRY_IMPORT", [])}
        pe.close()
        bad += [f"{f.name} просит {name}, а его рядом нет" for name in sorted(asked - here) if re.match(r"(msvcp|vcruntime|vccorlib|vcomp|concrt|mfc)\d", name)]
    for name in RUNTIME:
        dll = folder / "_internal" / name
        if not dll.exists():
            bad.append(f"нет {name}: на компьютере без Visual C++ распознавание не запустится")
        elif file_version(dll) < OLDEST:
            bad.append(f"{name} версии {'.'.join(map(str, file_version(dll)))}, нужна 14.44 или новее: собирайте с чистым PATH")
    return bad


def encoders(folder: Path) -> list[str]:
    """Вместо x264 и x265 должна лежать пустышка, и в ней должно быть всё, что просит у них FFmpeg."""
    import pefile

    bad, wanted, given = [], set(), {}
    for dll in (folder / "_internal" / "av.libs").glob("*.dll"):
        pe = pefile.PE(str(dll), fast_load=True)
        pe.parse_data_directories([pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_IMPORT"], pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_EXPORT"]])
        for source in getattr(pe, "DIRECTORY_ENTRY_IMPORT", []):
            if source.dll.lower().startswith((b"libx264-", b"libx265-")):
                wanted |= {i.name for i in source.imports}
        if dll.name.startswith(("libx264-", "libx265-")):
            given[dll.name] = {e.name for e in pe.DIRECTORY_ENTRY_EXPORT.symbols}
    if len(given) != 2:
        bad.append(f"ждал две пустышки вместо x264 и x265, а нашёл {len(given)}: проверьте skala-server.spec")
    for name, names in given.items():
        if b"x264_encoder_encode" in names and b"x265_api_get_217" not in names:
            bad.append(f"{name}: это настоящий кодировщик под GPL, раздавать его нельзя")
        elif missing := wanted - names:
            bad.append(f"{name}: в пустышке нет {sorted(missing)}, добавьте их в desktop/silent")
    return bad


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main(folder: Path, song: Path | None, language: str) -> list[str]:
    exe = folder / "skala-server.exe"
    if not exe.is_file():
        return [f"в папке {folder} нет skala-server.exe"]
    bad = [*runtime(folder), *encoders(folder)]

    home = Path(tempfile.mkdtemp(prefix="скала сервер "))
    models = Path.home() / "SkalaSlides" / "models"
    if models.exists():
        subprocess.run(["cmd", "/c", "mklink", "/J", str(home / "models"), str(models)], capture_output=True, check=True)
    port = free_port()
    system = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PYTHON", "CUDA"))}
    env = system | {"PATH": rf"{os.environ['SystemRoot']}\System32", "SKALA_HOME": str(home), "SKALA_PORT": str(port), "SKALA_STAY": "1", "SKALA_SHELL": "1"}

    def call(path: str, data: bytes | None = None, kind: str = "application/json"):
        request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data, {"Content-Type": kind})
        with urllib.request.urlopen(request, timeout=120) as reply:
            return reply.read()

    def upload(f: Path) -> dict:
        body = b'--x\r\nContent-Disposition: form-data; name="file"; filename="song%s"\r\n\r\n' % f.suffix.encode()
        return json.loads(call("/api/audio", body + f.read_bytes() + b"\r\n--x--\r\n", "multipart/form-data; boundary=x"))

    program = subprocess.Popen([exe, "--no-browser"], env=env, cwd=home, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        status, deadline = None, time.monotonic() + 60
        while program.poll() is None and time.monotonic() < deadline and not (status and status["asr"]):
            try:
                status = json.loads(call("/api/status"))
            except OSError:
                time.sleep(0.2)
        if status is None:
            return [*bad, "программа не запустилась"]
        print(f"версия {status['version']}, распознавание: {status['asr']}")
        try:
            call("/")
        except urllib.error.HTTPError as e:
            bad.append(f"страница не открылась: {e.code} {e.read().decode()}")

        sys.path[:0] = [str(ROOT / "server" / "tests")]
        from audio_samples import FORMATS, write_audio

        for kind in FORMATS:
            try:
                assert 1 < upload(write_audio(home, kind))["duration"] < 60
            except (urllib.error.HTTPError, AssertionError) as e:
                bad.append(f"звук {kind} не читается: {e}")
        print("звук читается:", ", ".join(FORMATS))

        if song and status["asr"]["ready"]:
            job = json.loads(call("/api/transcribe", json.dumps({"audio": upload(song)["id"], "language": language}).encode()))
            while job["status"] in ("queued", "running"):
                time.sleep(0.5)
                job = json.loads(call(f"/api/jobs/{job['id']}"))
            if job["status"] == "done" and len(job["result"]["words"]) > 10:
                print(f"распознано слов: {len(job['result']['words'])}, {job['result']['device']}, {job['result']['seconds']} с")
            else:
                bad.append(f"распознавание не работает: {job.get('error', 'слов почти нет')}")
        else:
            bad.append("распознавание не проверено: нужны запись и установленная модель")
        call("/api/quit", b"")
        try:
            program.wait(15)
        except subprocess.TimeoutExpired:
            bad.append("не закрылась за 15 секунд после /api/quit")
    finally:
        program.kill()
        program.wait()
        log = home / "logs" / "skala.log"
        if bad and log.exists():
            print("--- журнал ---", *log.read_text(encoding="utf-8").splitlines()[-12:], sep="\n")
        if (home / "models").is_junction():
            os.rmdir(home / "models")  # снимаем только ссылку, модель остаётся
        shutil.rmtree(home, ignore_errors=True)
    return bad


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3, 4):
        sys.exit(__doc__)
    problems = main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]) if len(sys.argv) > 2 else None, sys.argv[3] if len(sys.argv) > 3 else "auto")
    print(*(f"ПЛОХО: {p}" for p in problems), sep="\n") if problems else print("Всё в порядке.")
    sys.exit(bool(problems))
