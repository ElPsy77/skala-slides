"""Вход по паролю для программы, которая стоит на сервере. На своём компьютере не используется."""

from __future__ import annotations

import asyncio
import hmac
import os
import secrets
import time
from collections import deque
from html import escape
from http.cookies import CookieError, SimpleCookie
from typing import Any
from urllib.parse import parse_qs

from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response

from .config import Paths

_COOKIE = "skala_login"
_MONTH = 30 * 86400
_TRIES = 10  # столько ошибок за минуту, потом вход закрывается, пока минута не пройдёт
_PAUSE = 0.5  # ответ на неверный пароль приходит не сразу: перебирать становится долго
_FORM = (
    '<form method="post" action="/login"><label>Пароль<br><input name="password" type="password" autocomplete="current-password" autofocus required '
    'style="margin:8px 0 16px;width:100%;box-sizing:border-box;padding:12px;border:1px solid #6b4c39;border-radius:8px;background:#140e0c;color:inherit;font:inherit"></label>'
    '<button style="padding:12px 24px;border:0;border-radius:8px;background:#ff8a3d;color:#1a1412;font:inherit;font-weight:700">Войти</button></form>'
)


def page(text: str, status: int = 403, form: str = "") -> HTMLResponse:
    """Страница для того, кого пока не пустили. Ничего из программы на ней нет."""
    return HTMLResponse(
        '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex">'
        '<title>Скала</title><body style="margin:0 auto;max-width:360px;padding:64px 24px;background:#1a1412;color:#fff6ec;font:18px/1.5 sans-serif">'
        f"<p>{escape(text)}</p>{form}",
        status,
        {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'", "Cache-Control": "no-store"},
    )


def cookie(scope: Any, name: str) -> str:
    jar = SimpleCookie()
    for k, v in scope["headers"]:
        if k == b"cookie":
            try:
                jar.load(v.decode("latin-1"))
            except CookieError:
                continue
    return jar[name].value if name in jar else ""


def secret_of(paths: Paths) -> bytes:
    """Ключ этой установки. По нему сервер узнаёт свои отметки о входе и после перезапуска."""
    f = paths.home / "secret.key"
    if not f.exists():
        with open(os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
            out.write(secrets.token_bytes(32))
    return f.read_bytes()


class PasswordGate:
    def __init__(self, app: Any, password: str, secret: bytes):
        self._app, self._password = app, password.encode()
        # Отметка о входе зависит от пароля: сменили пароль, и старые входы больше не действуют.
        self._mark = hmac.new(secret, b"login:" + self._password, "sha256").hexdigest()
        self._misses: deque[float] = deque(maxlen=_TRIES)

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self._app(scope, receive, send)
        path = scope["path"]
        if hmac.compare_digest(cookie(scope, _COOKIE).encode(), self._mark.encode()) and path != "/login":
            return await self._app({**scope, "skala.trusted": True}, receive, send)
        answer: Response
        if path == "/healthz":
            answer = PlainTextResponse("ok")
        elif path == "/login" and scope["method"] == "POST":
            answer = await self._login(Request(scope, receive))
        elif path.startswith("/api/"):
            answer = JSONResponse({"error": "Нужно войти заново: обновите страницу и введите пароль."}, 401)
        else:
            answer = page("Презентации с текстами песен. Введите пароль, чтобы войти.", 401, _FORM)
        await answer(scope, receive, send)

    async def _login(self, request: Request) -> Response:
        if len(self._misses) == _TRIES and time.monotonic() - self._misses[0] < 60:
            return page("Слишком много попыток. Подождите минуту и попробуйте снова.", 429, _FORM)
        body = b""
        async for part in request.stream():
            body += part
            if len(body) > 4096:
                break
        given = (parse_qs(body[:4096].decode("utf-8", "replace")).get("password") or [""])[0]
        if hmac.compare_digest(given.encode(), self._password):
            r = RedirectResponse("/", 303)
            r.set_cookie(_COOKIE, self._mark, max_age=_MONTH, httponly=True, samesite="lax", secure=request.url.scheme == "https")
            return r
        self._misses.append(time.monotonic())
        await asyncio.sleep(_PAUSE)
        return page("Пароль не подошёл.", 401, _FORM)
