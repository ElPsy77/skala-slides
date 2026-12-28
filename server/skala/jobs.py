"""Долгие задания по одному, с ходом выполнения и отменой.

Песни слушаются строго по очереди: модель занимает больше гигабайта памяти, вторая рядом с ней на обычном компьютере не поместится.
Загрузка по ссылке идёт в своей очереди, иначе короткий файл ждал бы, пока дослушают все песни."""

from __future__ import annotations

import logging
import queue
import secrets
import threading
import time
from collections.abc import Callable
from typing import Any

from .asr.engine import AsrError, Cancelled
from .links import LinkError
from .media import MediaError

log = logging.getLogger("skala.jobs")

Work = Callable[[Callable[[str, float], None], Callable[[], bool]], Any]
_KEEP_SECONDS = 86400  # готовое ждёт страницу сутки: вкладку могли закрыть, а потом вернуться
_FAILURE = "Не удалось распознать запись. Попробуйте ещё раз; если повторится, загрузите файл в другом формате."


class JobRunner:
    def __init__(self) -> None:
        self._jobs: dict[str, dict[str, Any]] = {}
        self._stops: dict[str, threading.Event] = {}
        self._queues: dict[str, queue.Queue[tuple[str, Work, str]]] = {"listen": queue.Queue(), "download": queue.Queue()}
        self._lock = threading.Lock()
        for name, q in self._queues.items():
            threading.Thread(target=self._loop, args=(q,), daemon=True, name=f"skala-{name}").start()

    def submit(self, work: Work, failure: str = _FAILURE, line: str = "listen") -> dict[str, Any]:
        jid = secrets.token_hex(8)
        with self._lock:
            old = time.time() - _KEEP_SECONDS
            for k in [k for k, j in self._jobs.items() if j.get("finished", old) < old]:
                self._jobs.pop(k)
                self._stops.pop(k, None)
            self._jobs[jid] = {"id": jid, "status": "queued", "stage": "", "progress": 0.0, "created": time.time()}
            self._stops[jid] = threading.Event()
        self._queues[line].put((jid, work, failure))
        return self.get(jid)  # type: ignore[return-value]

    def get(self, jid: str) -> dict[str, Any] | None:
        with self._lock:
            j = self._jobs.get(jid)
            return dict(j) if j else None

    @property
    def busy(self) -> bool:
        with self._lock:
            return any(j["status"] in ("queued", "running") for j in self._jobs.values())

    def cancel(self, jid: str) -> None:
        with self._lock:
            if jid in self._stops:
                self._stops[jid].set()
                if self._jobs[jid]["status"] == "queued":
                    self._jobs[jid].update(status="cancelled", finished=time.time())

    def _set(self, jid: str, **changes: Any) -> None:
        with self._lock:
            if changes.get("status") not in (None, "running"):
                changes["finished"] = time.time()
            self._jobs[jid].update(changes)

    def _loop(self, q: queue.Queue[tuple[str, Work, str]]) -> None:
        while True:
            self._run(*q.get())

    def _run(self, jid: str, work: Work, failure: str) -> None:
        with self._lock:
            stop = self._stops.get(jid)
        if stop is None:
            return  # отменили так давно, что задание уже забыто
        if stop.is_set():
            return self._set(jid, status="cancelled")
        self._set(jid, status="running")
        try:
            result = work(lambda stage, f: self._set(jid, stage=stage, progress=round(f, 4)), stop.is_set)
            self._set(jid, status="done", progress=1.0, result=result)
        except Cancelled:
            self._set(jid, status="cancelled")
        except (AsrError, MediaError, LinkError) as e:
            self._set(jid, status="error", error=str(e))
        except Exception:
            log.exception("задание %s", jid)
            self._set(jid, status="error", error=failure)
