"""Вход с телефона по домашней сети. Закрыт, пока человек сам не откроет его на компьютере."""

from __future__ import annotations

import ipaddress
import logging
import secrets
import socket
import threading
import time
from typing import Any
from urllib.parse import parse_qs

import segno
import uvicorn
from starlette.responses import JSONResponse, RedirectResponse

from .gate import cookie, page

log = logging.getLogger("skala.phone")

_COOKIE = "skala_phone"
_PORTS = range(8775, 8785)


class PhoneError(Exception):
    """Сообщение показывается пользователю как есть."""


class PhoneDoor:
    def __init__(self, app: Any, host: str = "0.0.0.0"):
        self._app, self._host = app, host
        self._key: str | None = None
        self._url = ""
        self._server: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()

    def address(self) -> str | None:
        """Адрес компьютера в сети, через которую он выходит наружу. Пакеты при этом не отправляются."""
        if self._host != "0.0.0.0":
            return self._host
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            try:
                s.connect(("10.255.255.255", 1))
                own = s.getsockname()[0]
            except OSError:
                return None
        ip = ipaddress.ip_address(own)
        return own if ip.is_private and not ip.is_loopback else None

    def status(self) -> dict[str, Any]:
        if not self._key:
            return {"open": False}
        return {"open": True, "url": self._url, "qr": segno.make(self._url, error="m").svg_data_uri(border=2, dark="#1a1412", light="#fff6ec", omitsize=True)}

    def open(self) -> dict[str, Any]:
        with self._lock:
            if self._key:
                return self.status()
            own = self.address()
            if not own:
                raise PhoneError("Компьютер сейчас не в сети. Подключите его к тому же Wi‑Fi, что и телефон.")
            for port in _PORTS:
                config = uvicorn.Config(self.guarded, host=self._host, port=port, interface="asgi3", lifespan="off", proxy_headers=False, log_config=None, timeout_graceful_shutdown=1)
                try:
                    listener = config.bind_socket() if not self._taken(port) else None
                except (OSError, SystemExit):
                    listener = None
                if listener:
                    break
            else:
                raise PhoneError("Не удалось открыть вход: все порты с 8775 по 8784 заняты другими программами.")
            self._server = uvicorn.Server(config)
            self._thread = threading.Thread(target=self._server.run, args=([listener],), daemon=True, name="skala-phone")
            self._thread.start()
            for _ in range(50):
                if self._server.started:
                    break
                time.sleep(0.05)
            self._key = secrets.token_urlsafe(18)
            self._url = f"http://{own}:{port}/enter?key={self._key}"
            log.info("вход с телефона открыт, порт %d", port)
            return self.status()

    def _taken(self, port: int) -> bool:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(0.3)
            return s.connect_ex(("127.0.0.1", port)) == 0

    def close(self) -> dict[str, Any]:
        with self._lock:
            if self._server:
                self._server.should_exit = True
                if self._thread:
                    self._thread.join(3)
                log.info("вход с телефона закрыт")
            self._key, self._url, self._server, self._thread = None, "", None, None
            return self.status()

    async def guarded(self, scope, receive, send) -> None:
        """Пускает только из домашней сети и только с ключом из QR-кода."""
        if scope["type"] != "http":
            return
        key = self._key
        try:
            near = ipaddress.ip_address(scope["client"][0]).is_private
        except (TypeError, ValueError):
            near = False
        path = scope["path"]
        if not key or not near:
            return await page("Вход закрыт. Откройте его на компьютере.")(scope, receive, send)
        if path == "/enter":
            given = (parse_qs(scope["query_string"].decode("latin-1")).get("key") or [""])[0]
            if secrets.compare_digest(given.encode(), key.encode()):
                r = RedirectResponse("/", 303)
                r.set_cookie(_COOKIE, key, max_age=30 * 86400, httponly=True, samesite="strict")
                return await r(scope, receive, send)
            return await page("Ссылка устарела. Отсканируйте новый QR-код на компьютере.")(scope, receive, send)
        if not secrets.compare_digest(cookie(scope, _COOKIE).encode(), key.encode()):
            if path.startswith("/api/"):
                return await JSONResponse({"error": "Телефон не узнан. Отсканируйте QR-код на компьютере ещё раз."}, 403)(scope, receive, send)
            return await page("Чтобы войти, отсканируйте QR-код на экране компьютера.")(scope, receive, send)
        await self._app({**scope, "skala.trusted": True}, receive, send)
