"""Загрузка модели и ускорения из окна программы: ход, остановка, проверка и починка."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx

from . import gpu
from .setup import Item, SetupError, check_space, connect, damaged, fetch_item, items, ready

log = logging.getLogger("skala.supplies")


class _Stopped(Exception):
    pass


class Supplies:
    """За раз идёт одна загрузка. Её состояние живёт здесь, а не на странице: страницу могут закрыть и открыть."""

    def __init__(self, home: Path, changed: Callable[[], None] = lambda: None, connect: Callable[[], httpx.Client] = connect, release: Callable[[], None] = lambda: None):
        self._home, self._changed, self._connect, self._release = home, changed, connect, release
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._work: dict[str, Any] | None = None
        self._problem = self._note = ""

    def state(self) -> dict[str, Any]:
        left = sum(i.size for i in self._absent(False))
        card = gpu.state(self._home)
        if card and not card["why"]:
            card["left"] += sum(i.size for i in self._absent(True))
            card["ready"] = not card["left"]
        with self._lock:
            return {"model": {"ready": not left, "left": left}, "gpu": card, "work": self._work and dict(self._work), "problem": self._problem, "note": self._note}

    def _absent(self, with_gpu: bool) -> list[Item]:
        return [i for i in items(with_gpu) if not ready(i, self._home)]

    def start(self, what: str) -> dict[str, Any]:
        wheels = [Item(p.package, f"temp/{p.folder}.whl", p.url, p.size, p.sha256) for p in gpu.missing(self._home)] if what == "gpu" else []
        wanted = [*wheels, *self._absent(what == "gpu")]
        with self._lock:
            if self._work is None:
                check_space(wanted, self._home, 2 * sum(w.size for w in wheels))  # архивы ещё и распаковываются
                self._stop.clear()
                self._problem = self._note = ""
                self._work = {"what": what, "title": "", "done": 0, "total": sum(i.size for i in wanted)}
                threading.Thread(target=self._run, args=(what, wanted), daemon=True, name="skala-supplies").start()
        return self.state()

    def cancel(self) -> dict[str, Any]:
        self._stop.set()
        return self.state()

    def _step(self, title: str, before: int) -> Callable[[int], None]:
        def step(got: int) -> None:
            if self._stop.is_set():
                raise _Stopped
            with self._lock:
                self._work.update(title=title, done=before + got)

        return step

    def _run(self, what: str, wanted: list[Item]) -> None:
        note = problem = ""
        try:
            if what == "repair":
                wanted = self._check()
                note = f"Повреждённые файлы скачаны заново: {len(wanted)}." if wanted else "Проверено: все файлы модели целы."
            parts = {f"temp/{p.folder}.whl": p for p in gpu.PARTS} if what == "gpu" else {}
            before = 0
            if wanted:
                with self._connect() as client:
                    for i in wanted:
                        fetch_item(client, i, self._home, self._step(i.title, before))
                        before += i.size
                        if part := parts.get(i.path):
                            wheel = self._home / i.path
                            gpu.unpack(wheel, self._home, part)
                            wheel.unlink()
        except _Stopped:
            note = ""
        except SetupError as e:
            note, problem = "", str(e)
        except Exception:
            log.exception("загрузка")
            note, problem = "", "Не получилось. Попробуйте ещё раз; если повторится, пришлите журнал из папки logs."
        with self._lock:
            self._work, self._problem, self._note = None, problem, note
        self._changed()

    def _check(self) -> list[Item]:
        """Сверяет содержимое, а не только размер: файл мог испортиться уже на диске."""
        self._release()  # пока модель в памяти, её файл занят
        here = [i for i in items(True) if (self._home / i.path).exists()]
        with self._lock:
            self._work["total"] = sum(i.size for i in here)
        before = 0
        for i in here:
            if damaged(i, self._home, self._step(i.title, before)):
                (self._home / i.path).unlink()
            before += i.size
        wanted = [i for i in items(any("fp16" in i.path for i in here)) if not ready(i, self._home)]
        with self._lock:
            self._work.update(done=0, total=sum(i.size for i in wanted))
        return wanted
