"""Поднимает программу и открывает её в браузере. Второй запуск просто показывает уже открытую."""

from __future__ import annotations

import argparse
import json
import logging
import logging.handlers
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

import uvicorn

from .app import create_app
from .config import HOST, PORT, Paths, default_paths
from .gate import PasswordGate, secret_of

_IDLE_SECONDS = 3 * 3600


def _ours(port: int, paths: Paths) -> bool:
    """Наша программа с этой же папкой данных. С другой папкой это другая программа, ей мешать незачем."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://{HOST}:{port}/api/status", timeout=2) as r:
            status = json.load(r)
            return status.get("app") == "skala-slides" and os.path.normcase(status.get("home", "")) == os.path.normcase(paths.home)
    except (OSError, ValueError, AttributeError):
        return False


def _busy(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((HOST, port)) == 0


def _choose_port(paths: Paths) -> tuple[int, bool]:
    """Порт и признак, что на нём уже работает наша программа."""
    for port in range(PORT, PORT + 10):
        if not _busy(port):
            return port, False
        if _ours(port, paths):
            return port, True
    raise SystemExit("Все порты с 8765 по 8774 заняты другими программами.")


def _log_to(folder) -> None:
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    handler = logging.handlers.RotatingFileHandler(folder / "skala.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root.addHandler(handler)
    if sys.stderr is not None:
        root.addHandler(logging.StreamHandler())
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)


def _password() -> tuple[str, str]:
    """Адрес и пароль для работы на сервере. Без пароля программа отвечает только своему компьютеру."""
    host, password = os.environ.get("SKALA_HOST", HOST), os.environ.get("SKALA_PASSWORD", "")
    if not password and host not in (HOST, "localhost"):
        raise SystemExit("Чтобы открыть программу в сеть, задайте пароль в переменной SKALA_PASSWORD.")
    if password and len(password) < 8:
        raise SystemExit("Пароль в SKALA_PASSWORD слишком короткий: нужно не меньше 8 знаков.")
    return host, password


def _serve(host: str, password: str) -> None:
    """Режим сервера: порт один и тот же, браузер не открывается, без пароля никого не пускаем."""
    paths = default_paths()
    paths.ensure()
    _log_to(paths.logs)
    gate = PasswordGate(create_app(paths), password, secret_of(paths))
    uvicorn.run(gate, host=host, port=PORT, log_config=None, server_header=False, timeout_graceful_shutdown=10)


def main() -> None:
    parser = argparse.ArgumentParser(prog="skala", description="Конструктор презентаций с текстами песен")
    parser.add_argument("--no-browser", action="store_true", help="не открывать браузер")
    args = parser.parse_args()
    host, password = _password()
    if password:
        return _serve(host, password)

    paths = default_paths()
    paths.ensure()
    address = paths.home / "address.txt"
    port, running = _choose_port(paths)
    url = f"http://{HOST}:{port}/"

    def show() -> None:
        address.write_text(url, encoding="ascii")
        if not args.no_browser:
            webbrowser.open(url)

    if running:
        return show()

    _log_to(paths.logs)
    server: uvicorn.Server | None = None

    def stop() -> None:
        if server is not None:
            server.should_exit = True

    app = create_app(paths, on_quit=stop)
    server = uvicorn.Server(uvicorn.Config(app, host=HOST, port=port, log_config=None, timeout_graceful_shutdown=3))

    def open_when_ready() -> None:
        for _ in range(100):
            if server.started:
                return show()
            time.sleep(0.1)

    def stop_when_forgotten() -> None:
        """Программа без окна не должна жить в памяти вечно, если о ней забыли."""
        while not server.should_exit:
            time.sleep(60)
            if time.monotonic() - app.state.last_seen > _IDLE_SECONDS and not app.state.jobs.busy:
                logging.getLogger("skala").info("три часа без обращений, завершаю работу")
                stop()

    threading.Thread(target=open_when_ready, daemon=True).start()
    if not os.environ.get("SKALA_STAY"):
        threading.Thread(target=stop_when_forgotten, daemon=True).start()
    try:
        server.run()
    finally:
        address.unlink(missing_ok=True)
