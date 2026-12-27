"""Презентации в JSON-файлах: запись целиком или никак, история версий, корзина."""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from .config import Paths

Project = dict[str, Any]

_ID = re.compile(r"^[a-z0-9]{8,40}$")
_VERSION = re.compile(r"^\d{8}-\d{6}-\d{6}\.json$")
_KEEP_VERSIONS = 60
_VERSION_EVERY = timedelta(minutes=10)
_MANY_LINES = 3  # столько строк сразу не пропадает при обычном наборе


class NotFound(Exception):
    pass


class Conflict(Exception):
    """Файл уже изменён в другом окне."""

    def __init__(self, current: Project):
        super().__init__("Презентация изменена в другом окне")
        self.current = current


def new_id() -> str:
    return secrets.token_hex(8)


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def write_atomic(path: Path, data: str | bytes) -> None:
    """Сначала полный новый файл рядом, затем мгновенная подмена.
    Обрыв питания или полный диск оставляют прежнюю версию нетронутой."""
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(4)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data.encode("utf-8") if isinstance(data, str) else data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _lines(p: Project) -> Counter[str]:
    """Все строки песен: по ним видно, что из текста пропало."""
    out: Counter[str] = Counter()
    try:
        for s in p["songs"]:
            for part in s["parts"]:
                for slide in part["slides"]:
                    out.update(x for x in slide["lines"] if x.strip())
    except (KeyError, TypeError, AttributeError):
        pass
    return out


class ProjectStore:
    def __init__(self, paths: Paths):
        self.paths = paths
        self._lock = threading.RLock()

    # --- чтение ---------------------------------------------------------
    def _file(self, pid: str) -> Path:
        if not isinstance(pid, str) or not _ID.match(pid):
            raise NotFound(pid)
        return self.paths.projects / f"{pid}.json"

    def get(self, pid: str) -> Project:
        f = self._file(pid)
        try:
            return json.loads(f.read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise NotFound(pid) from None

    def list(self) -> list[Project]:
        items = []
        for f in self.paths.projects.glob("*.json"):
            try:
                p = json.loads(f.read_text(encoding="utf-8"))
                songs = p.get("songs") or []
                items.append(
                    {
                        "id": p["id"],
                        "title": p.get("title", ""),
                        "updatedAt": p.get("updatedAt", ""),
                        "createdAt": p.get("createdAt", ""),
                        "songs": [s.get("title", "") for s in songs],
                        "slideCount": p.get("slideCount"),
                        "cover": p.get("cover"),
                    }
                )
            except (OSError, ValueError, KeyError, AttributeError):
                continue
        return sorted(items, key=lambda x: x["updatedAt"], reverse=True)

    # --- запись ---------------------------------------------------------
    def create(self, data: Project) -> Project:
        with self._lock:
            stamp = now_iso()
            p = {**data, "id": new_id(), "rev": 1, "createdAt": stamp, "updatedAt": stamp}
            p.pop("saved", None)
            self._write(p)
            return p

    def save(self, pid: str, data: Project, base_rev: int, keep: bool = False, by: str = "", turn: int = 0) -> Project:
        """keep: прежнее содержимое нужно сохранить в истории, даже если копию снимали только что.
        by и turn: какая вкладка сохраняет и который раз. Вкладка может отправить новое сохранение,
        не дождавшись ответа на прежнее: это её же правка, а не спор с другим окном."""
        with self._lock:
            current = self.get(pid)
            last = current.get("saved") or {}
            own = bool(by) and last.get("by") == by
            if own and turn <= last.get("turn", 0):
                return current  # опоздавшее старое сохранение: новое этой же вкладки уже на диске
            if current.get("rev") != base_rev and not (own and current["rev"] > base_rev):
                raise Conflict(current)
            self._remember(current, keep or (_lines(current) - _lines(data)).total() >= _MANY_LINES)
            p = {
                **data,
                "id": pid,
                "rev": current["rev"] + 1,
                "createdAt": current.get("createdAt"),
                "updatedAt": now_iso(),
                "saved": {"by": by, "turn": turn},
            }
            self._write(p)
            return p

    def duplicate(self, pid: str) -> Project:
        p = self.get(pid)
        return self.create({**p, "title": f"{p.get('title', '')} (копия)"})

    def delete(self, pid: str) -> None:
        with self._lock:
            f = self._file(pid)
            if not f.exists():
                raise NotFound(pid)
            os.replace(f, self.paths.trash / f.name)

    def restore(self, pid: str) -> Project:
        with self._lock:
            f = self._file(pid)
            src = self.paths.trash / f.name
            if not src.exists():
                raise NotFound(pid)
            if not f.exists():
                os.replace(src, f)
            return self.get(pid)

    def _write(self, p: Project) -> None:
        write_atomic(self._file(p["id"]), json.dumps(p, ensure_ascii=False, separators=(",", ":")))

    # --- история --------------------------------------------------------
    def _remember(self, current: Project, at_once: bool) -> None:
        d = self.paths.backups / current["id"]
        existing = sorted(d.glob("*.json")) if d.exists() else []
        now = datetime.now()
        if existing and not at_once:
            last = datetime.strptime(existing[-1].stem, "%Y%m%d-%H%M%S-%f")
            if now - last < _VERSION_EVERY:
                return
        d.mkdir(parents=True, exist_ok=True)
        write_atomic(d / f"{now:%Y%m%d-%H%M%S-%f}.json", json.dumps(current, ensure_ascii=False, separators=(",", ":")))
        for old in existing[: max(0, len(existing) + 1 - _KEEP_VERSIONS)]:
            old.unlink(missing_ok=True)

    def keep(self, pid: str, data: Project) -> None:
        """Кладёт в историю содержимое, которое на место презентации не попало."""
        with self._lock:
            self.get(pid)
            self._remember({**data, "id": pid}, at_once=True)

    def versions(self, pid: str) -> list[dict[str, Any]]:
        self._file(pid)
        out = []
        for f in sorted((self.paths.backups / pid).glob("*.json"), reverse=True):
            when = datetime.strptime(f.stem, "%Y%m%d-%H%M%S-%f")
            try:
                p = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            out.append({"name": f.name, "savedAt": when.astimezone().isoformat(timespec="seconds"), "songs": len(p.get("songs") or []), "slides": p.get("slideCount")})
        return out

    def read_version(self, pid: str, name: str) -> Project:
        self._file(pid)
        if not _VERSION.match(name):
            raise NotFound(name)
        try:
            return json.loads((self.paths.backups / pid / name).read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise NotFound(name) from None
