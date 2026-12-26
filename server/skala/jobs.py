"""Долгие задания по одному, с ходом выполнения и отменой."""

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
_KEEP_SECONDS = 3600
_FAILURE = "Не удалось распознать запись. Попробуйте ещё раз; если повторится, загрузите файл в другом формате."


class JobRunner:
    def __init__(self) -> None:
        self._jobs: dict[str, dict[str, Any]] = {}
        self._stops: dict[str, threading.Event] = {}
        self._queue: queue.Queue[tuple[str, Work, str]] = queue.Queue()
        self._lock = threading.Lock()
        threading.Thread(target=self._loop, daemon=True, name="skala-jobs").start()

    def submit(self, work: Work, failure: str = _FAILURE) -> dict[str, Any]:
        jid = secrets.token_hex(8)
        with self._lock:
            old = time.time() - _KEEP_SECONDS
            for k in [k for k, j in self._jobs.items() if j["created"] < old and j["status"] not in ("queued", "running")]:
                self._jobs.pop(k)
                self._stops.pop(k, None)
            self._jobs[jid] = {"id": jid, "status": "queued", "stage": "", "progress": 0.0, "created": time.time()}
            self._stops[jid] = threading.Event()
        self._queue.put((jid, work, failure))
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
                    self._jobs[jid]["status"] = "cancelled"

    def _set(self, jid: str, **changes: Any) -> None:
        with self._lock:
            self._jobs[jid].update(changes)

    def _loop(self) -> None:
        while True:
            self._run(*self._queue.get())

    def _run(self, jid: str, work: Work, failure: str) -> None:
        stop = self._stops[jid]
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
