"""HTTP-слой: отдаёт интерфейс и связывает его с хранилищем, распознаванием и экспортом."""

from __future__ import annotations

import errno
import hashlib
import logging
import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote, urlsplit

from fastapi import Body, FastAPI, File, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.exceptions import HTTPException

from . import __version__, gpu
from .archive import pack, read_json, unpack
from .asr.engine import Engine
from .config import IN_WINDOW, MAX_AUDIO_BYTES, MAX_IMPORT_BYTES, RESOURCES, WEB_DIST, Paths
from .fonts import FontList
from .jobs import JobRunner
from .links import LinkError, direct_url
from .links import fetch as fetch_link
from .media import MIME as AUDIO_MIME
from .media import AudioLibrary, AudioMissing, MediaError
from .phone import PhoneDoor, PhoneError
from .pictures import MIME as PICTURE_MIME
from .pictures import PictureError, Pictures
from .pptx_export import build_pptx
from .pptx_import import ImportFailed, read_pptx
from .setup import SetupError, connect
from .storage import Conflict, Damaged, NotFound, ProjectStore, sweep
from .supplies import Supplies

log = logging.getLogger("skala.http")

_LOCAL = {"127.0.0.1", "localhost", "[::1]"}
_COMPUTER_ONLY = ("/api/quit", "/api/phone", "/api/setup")  # только с самого компьютера, не с телефона и не через сервер
_UPLOADS = ("/api/audio", "/api/assets", "/api/import")
_MAX_JSON = 40 * 1024 * 1024
_TOO_BIG = "Файл слишком большой."
_INCOMPLETE = "Программа получила неполные данные. Обновите страницу."
_CSP = (
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
    "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)
_PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
# Адрес страницы приходит снаружи, и к диску идут только обычные имена через косую черту. По пути \\сервер\папка Windows
# пошла бы на чужой компьютер и отдала ему имя и отпечаток пароля раньше, чем программа решит, её ли это папка.
_FILE = re.compile(r"\w[\w.-]*(/\w[\w.-]*)*")
_TYPES = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf", ".json": "application/json"}


def _host_name(host: str) -> str:
    return re.sub(r":\d+$", "", host.strip().lower())


class Guard:
    """Пускает только страницы самой программы. Открытый в браузере чужой сайт
    не должен ни прочитать презентации, ни изменить их."""

    def __init__(self, app: Any, seen: Callable[[], None] = lambda: None):
        self.app, self.seen = app, seen

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        self.seen()
        h = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        host = h.get("host", "")
        limit = max(MAX_AUDIO_BYTES, MAX_IMPORT_BYTES) + (1 << 20) if scope["path"] in _UPLOADS else _MAX_JSON
        problem = None
        remote = scope.get("skala.trusted")  # пропуск выдают вход с телефона и вход по паролю
        if not remote and _host_name(host) not in _LOCAL:
            problem = 403, "Этот адрес не разрешён."
        elif remote and scope["path"] in _COMPUTER_ONLY:
            problem = 403, "Это можно сделать только на самом компьютере."
        elif scope["method"] not in ("GET", "HEAD", "OPTIONS"):
            origin = h.get("origin")
            if (origin is not None and urlsplit(origin).netloc.lower() != host.lower()) or h.get("sec-fetch-site") == "cross-site":
                problem = 403, "Запрос с другого сайта отклонён."
            else:
                length = int(h["content-length"]) if h.get("content-length", "").isdigit() else 0
                if length > limit:
                    problem = 413, _TOO_BIG
        if problem:
            return await JSONResponse({"error": problem[1]}, problem[0])(scope, receive, send)
        got = 0

        async def counted():
            """Размер в заголовке могли и не назвать, поэтому считаем то, что пришло на самом деле."""
            nonlocal got
            message = await receive()
            got += len(message.get("body") or b"")
            if got > limit:
                raise HTTPException(413)
            return message

        async def reply(message):
            if message["type"] == "http.response.start":
                extra = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"no-referrer"),
                    (b"cross-origin-resource-policy", b"same-origin"),
                ]
                message = {**message, "headers": [*message["headers"], *extra]}
            await send(message)

        await self.app(scope, counted, reply)


def file_name(title: str, default: str = "Презентация") -> str:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f\ud800-\udfff]+', " ", title or "")
    name = re.sub(r"\s+", " ", name).strip(" .")[:120].strip(" .")
    return name or default


def _download(data: bytes, name: str, kind: str) -> Response:
    return Response(
        data,
        media_type=kind,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name, safe='')}",
            "Cache-Control": "no-store",
        },
    )


def create_app(
    paths: Paths,
    *,
    engine: Any = None,
    fetch: Callable[..., str] = fetch_link,
    web_dist: Path = WEB_DIST,
    resources: Path = RESOURCES,
    on_quit: Callable[[], None] = lambda: None,
    phone_host: str = "0.0.0.0",
) -> FastAPI:
    paths.ensure()
    engine = engine or Engine(paths.models, prepare=lambda: gpu.use(paths.home))
    store, audio, pictures = ProjectStore(paths), AudioLibrary(paths), Pictures(paths)
    fonts, jobs = FontList(resources, paths.home / "fonts.json"), JobRunner()
    state: dict[str, Any] = {"asr": None}

    def look_at_engine() -> None:
        try:
            state["asr"] = engine.status()
        except Exception:
            log.exception("проверка распознавания")
            state["asr"] = {"ready": False, "device": None, "canSeparate": False, "trouble": "runtime"}

    def look_again() -> None:
        state["asr"], engine.devices = None, None
        look_at_engine()

    threading.Thread(target=look_at_engine, daemon=True, name="skala-asr-check").start()
    threading.Thread(target=sweep, args=(paths,), daemon=True, name="skala-sweep").start()
    supplies = Supplies(paths.home, look_again, lambda: connect(), lambda: engine.unload())
    # Страница в окне настольной версии ещё и разговаривает с самим окном.
    policy = f"{_CSP}; connect-src 'self' http://ipc.localhost" if IN_WINDOW else _CSP
    fonts.warm()

    app = FastAPI(title="Скала", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(Guard, seen=lambda: setattr(app.state, "last_seen", time.monotonic()))
    app.state.jobs, app.state.engine, app.state.last_seen = jobs, engine, time.monotonic()
    app.state.phone = phone = PhoneDoor(app, phone_host)

    # --- ошибки: всегда одним предложением на русском -----------------------
    def say(status: int, text: str, **more: Any) -> JSONResponse:
        return JSONResponse({"error": text, **more}, status)

    for kind in (MediaError, LinkError, PictureError, ImportFailed, PhoneError, SetupError):
        app.add_exception_handler(kind, lambda _r, e: say(400, str(e)))
    app.add_exception_handler(AudioMissing, lambda _r, e: say(404, str(e)))
    app.add_exception_handler(NotFound, lambda _r, _e: say(404, "Презентация не найдена. Возможно, её удалили в другом окне."))
    app.add_exception_handler(Conflict, lambda _r, e: say(409, str(e), current=e.current))
    app.add_exception_handler(Damaged, lambda _r, e: say(422, str(e)))
    app.add_exception_handler(RequestValidationError, lambda _r, _e: say(400, _INCOMPLETE))

    @app.exception_handler(Exception)
    async def unexpected(_r: Request, e: Exception):
        log.error("необработанная ошибка", exc_info=e)
        return say(500, "Что-то сломалось внутри программы. Подробности записаны в журнал.")

    @app.exception_handler(OSError)
    async def disk(r: Request, e: OSError):
        if e.errno != errno.ENOSPC:
            return await unexpected(r, e)
        log.error("на диске кончилось место", exc_info=e)
        return say(507, "На диске кончилось место. Освободите его и попробуйте ещё раз.")

    @app.exception_handler(HTTPException)
    async def refused(r: Request, e: HTTPException):
        if isinstance(e.__cause__, OSError):  # файл не поместился, пока его принимали
            return await disk(r, e.__cause__)
        return say(e.status_code, {404: "Такой страницы нет.", 405: "Такой страницы нет.", 413: _TOO_BIG}.get(e.status_code, _INCOMPLETE))

    # --- состояние ------------------------------------------------------------
    @app.get("/api/status")
    def status(request: Request):
        return {
            "app": "skala-slides",
            "version": __version__,
            "asr": state["asr"],
            "busy": jobs.busy,
            "home": str(paths.home),
            "remote": bool(request.scope.get("skala.trusted")),
        }

    @app.post("/api/quit", status_code=202)
    def leave():
        on_quit()
        return {}

    # --- модель и ускорение -----------------------------------------------------
    @app.get("/api/setup")
    def setup_state():
        return supplies.state()

    @app.post("/api/setup", status_code=202)
    def setup_start(data: Annotated[dict[str, Any], Body()]):
        what = data.get("what")
        return supplies.start(what if what in ("gpu", "repair") else "model")

    @app.delete("/api/setup")
    def setup_stop():
        return supplies.cancel()

    @app.get("/api/phone")
    def phone_status():
        return phone.status()

    @app.post("/api/phone")
    def phone_open():
        return phone.open()

    @app.delete("/api/phone")
    def phone_close():
        return phone.close()

    # --- презентации ------------------------------------------------------------
    @app.get("/api/projects")
    def projects():
        return store.list()

    @app.get("/api/damaged")
    def damaged():
        return store.damaged()

    @app.post("/api/projects", status_code=201)
    def create(data: Annotated[dict[str, Any], Body()]):
        return store.create(data)

    @app.get("/api/projects/{pid}")
    def project(pid: str):
        return store.get(pid)

    @app.put("/api/projects/{pid}")
    def save(pid: str, rev: int, data: Annotated[dict[str, Any], Body()], keep: bool = False, by: Annotated[str, Query(max_length=40)] = "", turn: int = 0):
        p = store.save(pid, data, rev, keep, by, turn)
        return {k: p[k] for k in ("id", "rev", "createdAt", "updatedAt")}

    @app.delete("/api/projects/{pid}", status_code=204)
    def delete(pid: str):
        store.delete(pid)

    @app.post("/api/projects/{pid}/restore")
    def restore(pid: str):
        return store.restore(pid)

    @app.post("/api/projects/{pid}/repair")
    def repair(pid: str):
        return store.repair(pid)

    @app.post("/api/projects/{pid}/duplicate", status_code=201)
    def duplicate(pid: str):
        return store.duplicate(pid)

    @app.get("/api/projects/{pid}/versions")
    def versions(pid: str):
        return store.versions(pid)

    @app.post("/api/projects/{pid}/versions", status_code=204)
    def keep_version(pid: str, data: Annotated[dict[str, Any], Body()]):
        store.keep(pid, data)

    @app.get("/api/projects/{pid}/versions/{name}")
    def version(pid: str, name: str):
        return store.read_version(pid, name)

    @app.get("/api/projects/{pid}/file")
    def project_file(pid: str):
        p = store.get(pid)
        return _download(pack(p, pictures), f"{file_name(p.get('title', ''))}.skala", "application/zip")

    # --- аудио ------------------------------------------------------------------
    @app.post("/api/audio", status_code=201)
    def add_audio(file: Annotated[UploadFile, File()]):
        return audio.add(file.file, file.filename or "песня")

    @app.post("/api/audio/link", status_code=202)
    def audio_by_link(data: Annotated[dict[str, Any], Body()]):
        url = str(data.get("url") or "")
        direct_url(url)  # закрытые сервисы и опечатки отклоняем сразу, без очереди

        def work(report, cancelled):
            tmp = paths.temp / f"{secrets.token_hex(8)}.download"
            digest, size = hashlib.sha256(), 0
            try:
                with open(tmp, "wb") as f:

                    def write(chunk: bytes) -> None:
                        nonlocal size
                        size += len(chunk)
                        digest.update(chunk)
                        f.write(chunk)

                    def progress(got: int, total: int | None) -> None:
                        if cancelled():
                            raise LinkError("Загрузка отменена.")
                        report("download", got / total if total else 0.0)

                    name = fetch(url, write, progress=progress)
                return audio.adopt(tmp, name, digest.hexdigest(), size)
            finally:
                tmp.unlink(missing_ok=True)

        return jobs.submit(work, failure="Не удалось скачать файл. Сохраните песню на компьютер и загрузите файлом.", line="download")

    @app.get("/api/audio/{aid}")
    def audio_meta(aid: str):
        return audio.meta(aid)

    @app.get("/api/audio/{aid}/file")
    def audio_file(aid: str):
        f = audio.playable(aid)
        return FileResponse(f, media_type=AUDIO_MIME.get(f.suffix, "application/octet-stream"), headers={"Cache-Control": "private, max-age=86400"})

    @app.get("/api/audio/{aid}/peaks")
    def audio_peaks(aid: str):
        return audio.peaks(aid)

    # --- распознавание ------------------------------------------------------------
    @app.post("/api/transcribe", status_code=202)
    def transcribe(data: Annotated[dict[str, Any], Body()]):
        aid = str(data.get("audio") or "")
        source = audio.source(aid)
        language, separate = str(data.get("language") or "auto"), bool(data.get("separate"))

        def work(report, cancelled):
            heard = engine.transcribe(source, language, separate, report, cancelled)
            try:
                audio.keep_heard(aid, {**heard, "language": language, "separate": separate})
            except OSError as e:  # не поместилось на диск: открытая страница слова всё равно получит
                log.warning("услышанное не записалось: %s", e)
            return heard

        return jobs.submit(work)

    @app.get("/api/audio/{aid}/heard")
    def audio_heard(aid: str):
        """Что услышано в записи в последний раз. Само распознавание отсюда не начинается."""
        return audio.heard(aid) or say(404, "Эту запись программа ещё не слушала.")

    @app.get("/api/jobs/{jid}")
    def job(jid: str):
        return jobs.get(jid) or say(404, "Задание не найдено: программа перезапускалась. Запустите распознавание ещё раз.")

    @app.delete("/api/jobs/{jid}", status_code=204)
    def cancel(jid: str):
        jobs.cancel(jid)

    # --- картинки -------------------------------------------------------------------
    @app.post("/api/assets", status_code=201)
    def add_picture(file: Annotated[UploadFile, File()]):
        return pictures.add(file.file)

    @app.get("/api/assets/{aid}")
    def picture(aid: str):
        f = pictures.path(aid)
        if f is None:
            return say(404, "Картинка не найдена.")
        return FileResponse(f, media_type=PICTURE_MIME[f.suffix], headers={"Cache-Control": "private, max-age=31536000, immutable"})

    # --- экспорт и импорт -------------------------------------------------------------
    @app.post("/api/export/pptx")
    def export(data: Annotated[dict[str, Any], Body()]):
        return _download(build_pptx(data, resources, pictures.path), f"{file_name(data.get('title', ''))}.pptx", _PPTX)

    @app.post("/api/import")
    def bring(file: Annotated[UploadFile, File()]):
        name = (file.filename or "").lower()
        tmp = paths.temp / f"{secrets.token_hex(8)}.import"
        try:
            with open(tmp, "wb") as f:
                while chunk := file.file.read(1 << 20):
                    f.write(chunk)
                    if f.tell() > MAX_IMPORT_BYTES:
                        raise ImportFailed(f"Файл слишком большой. Предел: {MAX_IMPORT_BYTES // 1024 // 1024} МБ.")
            if name.endswith((".pptx", ".ppt", ".pptm", ".potx", ".ppsx")):
                return {"kind": "pptx", **read_pptx(tmp)}
            if name.endswith((".skala", ".zip")):
                return {"kind": "project", "project": unpack(tmp, pictures)}
            if name.endswith(".json"):
                return {"kind": "project", "project": read_json(tmp.read_bytes())}
            raise ImportFailed("Можно открыть презентацию PPTX или файл проекта .skala.")
        finally:
            tmp.unlink(missing_ok=True)

    # --- шрифты -------------------------------------------------------------------------
    @app.get("/api/fonts")
    def font_list():
        return fonts.all()

    @app.get("/api/fonts/files")
    def font_archive(family: str):
        data = fonts.files(family)
        return _download(data, f"Шрифт {family}.zip", "application/zip") if data else say(404, "Такого шрифта в программе нет.")

    # --- страницы -------------------------------------------------------------------------
    def inside(root: Path, path: str) -> Path | None:
        if not _FILE.fullmatch(path):
            return None
        f = (root / path).resolve()
        return f if f.is_file() and f.is_relative_to(root.resolve()) else None

    @app.get("/resources/{path:path}")
    def resource(path: str):
        f = inside(resources, path)
        if f is None:
            return say(404, "Файл не найден.")
        return FileResponse(f, media_type=_TYPES.get(f.suffix), headers={"Cache-Control": "public, max-age=604800"})

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"], include_in_schema=False)
    def no_such_call(path: str):
        return say(404, "Такого действия нет. Обновите страницу: возможно, программа обновилась.")

    @app.get("/{path:path}")
    def page(path: str):
        f = inside(web_dist, path) if path else None
        if f is not None and f.name != "index.html":
            forever = path.startswith("assets/")
            cache = "public, max-age=31536000, immutable" if forever else "no-cache"
            return FileResponse(f, media_type=_TYPES.get(f.suffix), headers={"Cache-Control": cache})
        if path.startswith("assets/") or "." in path.rsplit("/", 1)[-1]:
            return say(404, "Файл не найден.")
        index = web_dist / "index.html"
        if not index.is_file():
            return Response("Интерфейс не собран: нет папки web/dist.", 503, media_type="text/plain; charset=utf-8")
        return FileResponse(index, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache", "Content-Security-Policy": policy})

    return app
