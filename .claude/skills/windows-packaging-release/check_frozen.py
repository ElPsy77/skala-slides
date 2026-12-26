"""Проверяет упакованный сервер Skala Slides так, как его увидит чужой компьютер.

    python check_frozen.py <папка со skala-server.exe> [запись песни]

Смотрит версии библиотек VC++, запускает программу без чужого PATH и с временной папкой данных,
открывает страницу, распознаёт запись и закрывает. Модели берёт из SkalaSlides, ничего там не меняет.
Библиотеки из System32 скрыть нельзя, поэтому чистую Windows эта проверка не заменяет.
"""

from __future__ import annotations

import ctypes
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

RUNTIME = ("msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll")
OLDEST = (14, 44)  # как в scripts/install.ps1


def file_version(path: Path) -> tuple[int, int]:
    api = ctypes.WinDLL("version")
    data = ctypes.create_string_buffer(api.GetFileVersionInfoSizeW(str(path), None))
    api.GetFileVersionInfoW(str(path), 0, len(data), data)
    value, size = ctypes.POINTER(ctypes.c_uint32)(), ctypes.c_uint()
    api.VerQueryValueW(data, "\\", ctypes.byref(value), ctypes.byref(size))
    return value[2] >> 16, value[2] & 0xFFFF


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main(folder: Path, song: Path | None) -> list[str]:
    exe, bad = folder / "skala-server.exe", []
    if not exe.is_file():
        return [f"в папке {folder} нет skala-server.exe"]
    for name in RUNTIME:
        dll = folder / "_internal" / name
        if not dll.exists():
            bad.append(f"нет {name}: на компьютере без VC++ распознавание не запустится")
        elif file_version(dll) < OLDEST:
            bad.append(f"{name} версии {'.'.join(map(str, file_version(dll)))}, нужна 14.44 или новее: собирайте с чистым PATH")

    home = Path(tempfile.mkdtemp(prefix="skala-frozen-"))
    models = Path.home() / "SkalaSlides" / "models"
    if models.exists():
        subprocess.run(["cmd", "/c", "mklink", "/J", str(home / "models"), str(models)], capture_output=True, check=True)
    port = free_port()
    system = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PYTHON", "CUDA"))}
    env = system | {"PATH": rf"{os.environ['SystemRoot']}\System32", "SKALA_HOME": str(home), "SKALA_PORT": str(port), "SKALA_STAY": "1"}

    def call(path: str, data: bytes | None = None, kind: str = "application/json") -> bytes:
        request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data, {"Content-Type": kind})
        with urllib.request.urlopen(request, timeout=120) as reply:
            return reply.read()

    program = subprocess.Popen([exe, "--no-browser"], env=env, cwd=home, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        status, deadline = None, time.monotonic() + 60
        while status is None and program.poll() is None and time.monotonic() < deadline:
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
        if song and status["asr"]["ready"]:
            body = b'--x\r\nContent-Disposition: form-data; name="file"; filename="song%s"\r\n\r\n' % song.suffix.encode()
            audio = json.loads(call("/api/audio", body + song.read_bytes() + b"\r\n--x--\r\n", "multipart/form-data; boundary=x"))
            job = json.loads(call("/api/transcribe", json.dumps({"audio": audio["id"], "language": "auto"}).encode()))
            while job["status"] in ("queued", "running"):
                time.sleep(0.5)
                job = json.loads(call(f"/api/jobs/{job['id']}"))
            if job["status"] == "done":
                print(f"распознано слов: {len(job['result']['words'])}, {job['result']['device']}")
            else:
                bad.append(f"распознавание не работает: {job['error']}")
        else:
            bad.append("распознавание не проверено: нужны запись и установленные модели")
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
        (home / "models").is_dir() and os.rmdir(home / "models")  # снимаем только ссылку, модели остаются
        shutil.rmtree(home, ignore_errors=True)
    return bad


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    problems = main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]) if len(sys.argv) == 3 else None)
    print(*(f"ПЛОХО: {p}" for p in problems), sep="\n") if problems else print("Всё в порядке.")
    sys.exit(bool(problems))
