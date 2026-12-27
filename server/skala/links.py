"""Аудио по ссылке: прямые файлы и открытые ссылки облачных дисков."""

from __future__ import annotations

import ipaddress
import re
import socket
from collections.abc import Callable
from email.message import Message
from pathlib import PurePosixPath
from urllib.parse import parse_qs, parse_qsl, quote, unquote, urlencode, urljoin, urlsplit, urlunsplit

import httpx

from .config import MAX_AUDIO_BYTES
from .setup import trust


class LinkError(Exception):
    """Сообщение показывается пользователю как есть."""


_CLOSED = {
    "YouTube": ("youtube.com", "youtu.be", "youtube-nocookie.com"),
    "Spotify": ("spotify.com", "spotify.link"),
    "Apple Music": ("music.apple.com", "itunes.apple.com"),
    "Яндекс Музыка": ("music.yandex.ru", "music.yandex.com", "music.yandex.kz"),
    "ВКонтакте": ("vk.com", "vk.ru", "vkvideo.ru"),
    "SoundCloud": ("soundcloud.com",),
    "Deezer": ("deezer.com",),
    "Звук": ("zvuk.com",),
    "Instagram": ("instagram.com",),
    "TikTok": ("tiktok.com",),
}
_YANDEX_DISK = ("disk.yandex.ru", "disk.yandex.com", "disk.yandex.kz", "yadi.sk")
_EXT = {
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac",
    "audio/x-ms-wma": ".wma",
    "video/mp4": ".mp4",
}
_LOAD_FILE = "Скачайте песню на компьютер и загрузите файл здесь же."


def _is(host: str, domains: tuple[str, ...]) -> bool:
    return any(host == d or host.endswith("." + d) for d in domains)


def direct_url(text: str) -> str:
    """Превращает то, что вставил человек, в адрес самого файла."""
    url = (text or "").strip()
    try:
        u = urlsplit(url)
        host = (u.hostname or "").lower()
    except ValueError:
        host = ""
        u = None
    if u is None or u.scheme not in ("http", "https") or "." not in host or re.search(r"\s", url):
        raise LinkError("Это не похоже на ссылку. Она должна начинаться с https://")

    for name, domains in _CLOSED.items():
        if _is(host, domains):
            raise LinkError(f"{name} не отдаёт аудиофайл по ссылке. {_LOAD_FILE}")

    if host in ("drive.google.com", "docs.google.com"):
        m = re.search(r"/d/([\w-]+)", u.path)
        fid = m.group(1) if m else (parse_qs(u.query).get("id") or [None])[0]
        if fid:
            return f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t"
    if _is(host, ("dropbox.com",)):
        q = [(k, v) for k, v in parse_qsl(u.query, keep_blank_values=True) if k != "dl"] + [("dl", "1")]
        return urlunsplit((u.scheme, u.netloc, u.path, urlencode(q), ""))
    return url


def _resolve(host: str) -> list[str]:
    return sorted({i[4][0] for i in socket.getaddrinfo(host, None)})


def _check_public(url: str, resolve: Callable[[str], list[str]]) -> None:
    """Ссылка не должна вести на роутер или соседний компьютер."""
    host = urlsplit(url).hostname or ""
    try:
        addresses = resolve(host)
    except OSError:
        raise LinkError("Сайт не отвечает. Проверьте ссылку и подключение к интернету.") from None
    if not addresses or any(not ipaddress.ip_address(a.split("%")[0]).is_global for a in addresses):
        raise LinkError("Ссылка ведёт в локальную сеть. Загрузите файл с компьютера.")


def _file_name(r: httpx.Response) -> str:
    m = Message()
    m["content-disposition"] = r.headers.get("content-disposition", "")
    name = m.get_filename() or ""
    if name:
        try:  # имя без кодировки в заголовке часто приходит сырым UTF-8
            name = name.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    if not name:
        u = urlsplit(str(r.url))
        name = (parse_qs(u.query).get("filename") or [""])[0] or PurePosixPath(unquote(u.path)).name
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", name).strip() or "песня"
    if not PurePosixPath(name).suffix:
        name += _EXT.get(r.headers.get("content-type", "").split(";")[0].strip().lower(), "")
    return name


def _explain(r: httpx.Response) -> str:
    if r.status_code in (401, 403):
        return f"Нет доступа: ссылка закрыта, или этот сайт отдаёт файлы только через браузер. {_LOAD_FILE}"
    if r.status_code in (404, 410):
        return "Файл по этой ссылке не найден. Возможно, его удалили или ссылка неполная."
    return f"Сайт ответил ошибкой {r.status_code}. {_LOAD_FILE}"


def fetch(
    text: str,
    write: Callable[[bytes], object],
    *,
    limit: int = MAX_AUDIO_BYTES,
    transport: httpx.BaseTransport | None = None,
    resolve: Callable[[str], list[str]] = _resolve,
    progress: Callable[[int, int | None], None] | None = None,
) -> str:
    """Скачивает файл и возвращает его имя."""
    url = direct_url(text)
    headers = {"User-Agent": "Mozilla/5.0 (compatible; audio-import)", "Accept": "audio/*,*/*;q=0.8"}
    try:
        with httpx.Client(transport=transport, timeout=httpx.Timeout(30, connect=12), headers=headers, verify=trust()) as client:
            if _is(urlsplit(url).hostname or "", _YANDEX_DISK):
                api = "https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=" + quote(url, safe="")
                _check_public(api, resolve)
                r = client.get(api)
                if r.status_code != 200 or not r.json().get("href"):
                    raise LinkError(_explain(r) if r.status_code != 200 else "Яндекс Диск не отдал файл по этой ссылке.")
                url = r.json()["href"]
            for _ in range(8):
                _check_public(url, resolve)
                with client.stream("GET", url) as r:
                    if r.is_redirect:
                        url = urljoin(url, r.headers["location"])
                        if urlsplit(url).scheme not in ("http", "https"):
                            raise LinkError("Ссылка ведёт не на файл.")
                        continue
                    if r.status_code != 200:
                        raise LinkError(_explain(r))
                    kind = r.headers.get("content-type", "").split(";")[0].strip().lower()
                    if kind in ("text/html", "application/xhtml+xml"):
                        raise LinkError(f"По ссылке открывается страница, а не аудиофайл. {_LOAD_FILE}")
                    total = int(r.headers["content-length"]) if r.headers.get("content-length", "").isdigit() else None
                    got = 0
                    for chunk in r.iter_bytes(1 << 16):
                        got += len(chunk)
                        if got > limit:
                            raise LinkError(f"Файл слишком большой. Предел: {max(1, limit // 1024 // 1024)} МБ.")
                        write(chunk)
                        if progress:
                            progress(got, total)
                    return _file_name(r)
            raise LinkError("Ссылка бесконечно перенаправляет. Загрузите файл с компьютера.")
    except httpx.TimeoutException:
        raise LinkError("Сайт отвечает слишком долго. Попробуйте ещё раз или загрузите файл с компьютера.") from None
    except httpx.HTTPError:
        raise LinkError("Не удалось скачать: проверьте подключение к интернету и ссылку.") from None
