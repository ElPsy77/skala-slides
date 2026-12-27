"""Презентации в JSON-файлах: запись целиком или никак, история версий, корзина."""

from __future__ import annotations

import contextlib
import errno
import json
import logging
import os
import re
import secrets
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, BinaryIO

from .config import Paths

log = logging.getLogger("skala.storage")

Project = dict[str, Any]

_ID = re.compile(r"[a-z0-9]{8,40}")
_VERSION = re.compile(r"\d{8}-\d{6}-\d{6}\.json")
_KEEP_VERSIONS = 60
_VERSION_EVERY = timedelta(minutes=10)
_MANY_LINES = 3  # столько строк сразу не пропадает при обычном наборе
_PATIENCE = (0.01, 0.02, 0.05, 0.1, 0.2, 0.4)  # паузы между попытками, секунды
_LOCK_SECONDS = 5.0  # дольше другую программу не ждём
_LEFTOVER_SECONDS = 86400  # недописанный файл старше суток уже никто не допишет


class NotFound(Exception):
    pass


class Damaged(Exception):
    """Файл презентации не читается. Сообщение показывается пользователю как есть."""

    def __init__(self) -> None:
        super().__init__("Файл этой презентации повреждён. Вернитесь к списку презентаций: если есть целая копия, программа предложит её.")


class Conflict(Exception):
    """Файл уже изменён в другом окне."""

    def __init__(self, current: Project):
        super().__init__("Презентация изменена в другом окне")
        self.current = current


def new_id() -> str:
    return secrets.token_hex(8)


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _patiently[T](act: Callable[[], T]) -> T:
    """Windows не даёт ни заменить, ни прочесть файл, пока его держит кто-то ещё: антивирус, OneDrive, соседний запрос.
    Держат его мгновение, поэтому пробуем снова."""
    for pause in _PATIENCE:
        try:
            return act()
        except PermissionError:
            time.sleep(pause)
    return act()


def write_atomic(path: Path, data: str | bytes) -> None:
    """Сначала полный новый файл рядом, затем мгновенная подмена.
    Обрыв питания или полный диск оставляют прежнюю версию нетронутой."""
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(4)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data.encode("utf-8") if isinstance(data, str) else data)
            f.flush()
            os.fsync(f.fileno())
        _patiently(lambda: os.replace(tmp, path))
    finally:
        with contextlib.suppress(OSError):  # не убрался сейчас, уберёт sweep
            tmp.unlink(missing_ok=True)


def dump(data: Any) -> bytes:
    """JSON, который точно запишется. Если текст обрезали посередине эмодзи, осталась половина знака: в UTF-8 такой нет."""
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace").encode("utf-8")


def sweep(paths: Paths) -> None:
    """Убирает недописанное после обрыва питания: само оно не исчезнет, а недокачанная песня весит сотни мегабайт."""
    places = ((paths.temp, "*"), (paths.projects, "*.json.*.tmp"), (paths.backups, "*/*.json.*.tmp"), (paths.assets, "*.*.tmp"), (paths.audio, "*/*.tmp"), (paths.audio, "*/play.part"))
    old = time.time() - _LEFTOVER_SECONDS
    for folder, mask in places:
        for f in folder.glob(mask):
            with contextlib.suppress(OSError):
                if f.is_file() and f.stat().st_mtime < old:
                    f.unlink()


if sys.platform == "win32":
    import msvcrt

    def _seize(f: BinaryIO) -> None:
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)

    def _release(f: BinaryIO) -> None:
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
else:
    import fcntl

    def _seize(f: BinaryIO) -> None:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _release(f: BinaryIO) -> None:
        fcntl.flock(f, fcntl.LOCK_UN)


@contextlib.contextmanager
def _held(path: Path) -> Iterator[None]:
    """Держит замок на файле. Если программу сняли на полуслове, система отпускает его сама.
    Не дождались или диск замков не умеет (бывает у сетевых): пишем без него, потерять правку хуже."""
    try:
        f = open(path, "ab")
    except OSError:
        yield
        return
    with f:
        until = time.monotonic() + _LOCK_SECONDS
        while True:
            try:
                _seize(f)
                break
            except OSError as e:
                if e.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK) or time.monotonic() > until:
                    log.warning("папка данных без замка: %s", e)
                    break
                time.sleep(0.01)
        try:
            yield
        finally:
            with contextlib.suppress(OSError):
                _release(f)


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


def _card(p: Project) -> Project:
    """То, что видно в списке презентаций."""
    return {
        "id": p["id"],
        "title": p.get("title", ""),
        "updatedAt": str(p.get("updatedAt") or ""),
        "createdAt": str(p.get("createdAt") or ""),
        "songs": [s.get("title", "") for s in p.get("songs") or []],
        "slideCount": p.get("slideCount"),
        "cover": p.get("cover"),
    }


def _moment(f: Path) -> datetime | None:
    """Когда снята прежняя версия. None: файл не наш, его положил сюда человек или облачный диск."""
    try:
        return datetime.strptime(f.stem, "%Y%m%d-%H%M%S-%f") if _VERSION.fullmatch(f.name) else None
    except ValueError:
        return None


def _saved_at(when: datetime) -> str:
    return when.astimezone().isoformat(timespec="seconds")


class ProjectStore:
    def __init__(self, paths: Paths):
        self.paths = paths
        self._lock = threading.RLock()

    # --- чтение ---------------------------------------------------------
    def _file(self, pid: str) -> Path:
        if not isinstance(pid, str) or not _ID.fullmatch(pid):
            raise NotFound(pid)
        return self.paths.projects / f"{pid}.json"

    def _read(self, f: Path) -> Project:
        try:
            with self._lock:  # пока файл открыт, Windows не даёт соседнему сохранению его заменить
                data = _patiently(f.read_bytes)
            p = json.loads(data.decode("utf-8"))
        except (FileNotFoundError, PermissionError):
            raise
        except (OSError, ValueError, RecursionError) as e:
            raise Damaged() from e
        if not isinstance(p, dict) or not isinstance(p.get("id"), str):
            raise Damaged()
        return p

    def get(self, pid: str) -> Project:
        f = self._file(pid)
        try:
            return self._read(f)
        except FileNotFoundError:
            raise NotFound(pid) from None

    def _cards(self) -> Iterator[tuple[str, Project | None]]:
        """Имя файла и карточка. None: файл повреждён."""
        for f in self.paths.projects.glob("*.json"):
            try:
                yield f.stem, _card(self._read(f))
            except (Damaged, AttributeError, TypeError):
                yield f.stem, None
            except OSError:  # удалили мгновение назад или файл занят
                continue

    def list(self) -> list[Project]:
        """Повреждённых здесь нет: по длине списка окно решает, все ли презентации видит новая версия программы."""
        return sorted((c for _, c in self._cards() if c), key=lambda x: x["updatedAt"], reverse=True)

    def damaged(self) -> list[Project]:
        """Презентации, файл которых не читается, и последняя целая копия каждой."""
        out = []
        for pid, card in self._cards():
            if card is None and _ID.fullmatch(pid):
                when, copy = self._last_copy(pid) or (None, {})
                out.append({"id": pid, "title": str(copy.get("title") or ""), "savedAt": when})
        return out

    # --- запись ---------------------------------------------------------
    @contextlib.contextmanager
    def _writing(self) -> Iterator[None]:
        """Сверка номера и запись идут одним куском. Потоки одной программы держит RLock, а две программы на одной папке данных
        (окно и браузер, два компьютера с общим диском) только замок на файле: иначе обе прочтут один номер, и чья-то правка пропадёт молча."""
        with self._lock, _held(self.paths.home / "projects.lock"):
            yield

    def create(self, data: Project) -> Project:
        with self._writing():
            stamp = now_iso()
            p = {**data, "id": new_id(), "rev": 1, "createdAt": stamp, "updatedAt": stamp}
            p.pop("saved", None)
            self._write(p)
            return self.get(p["id"])

    def save(self, pid: str, data: Project, base_rev: int, keep: bool = False, by: str = "", turn: int = 0) -> Project:
        """keep: прежнее содержимое нужно сохранить в истории, даже если копию снимали только что.
        by и turn: какая вкладка сохраняет и который раз. Вкладка может отправить новое сохранение,
        не дождавшись ответа на прежнее: это её же правка, а не спор с другим окном."""
        with self._writing():
            try:
                current = self.get(pid)
            except Damaged:
                # Целый текст остался только в этом окне, сверять его не с чем.
                self._set_aside(pid)
                p = {**data, "id": pid, "rev": base_rev + 1, "updatedAt": now_iso(), "saved": {"by": by, "turn": turn}}
                self._write(p)
                return p
            last = current.get("saved") or {}
            own = bool(by) and last.get("by") == by
            if own and turn <= last.get("turn", 0):
                return current  # опоздавшее старое сохранение: новое этой же вкладки уже на диске
            if current.get("rev") != base_rev and not (own and current["rev"] > base_rev):
                raise Conflict(current)
            at_once = keep or (_lines(current) - _lines(data)).total() >= _MANY_LINES
            try:
                self._remember(current, at_once)
            except OSError:
                if at_once:
                    raise  # без копии прежний текст пропал бы совсем
                log.exception("прежняя версия не записалась")  # запасная копия не должна мешать самой правке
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
        with self._writing():
            f = self._file(pid)
            if not f.exists():
                raise NotFound(pid)
            _patiently(lambda: os.replace(f, self.paths.trash / f.name))

    def restore(self, pid: str) -> Project:
        with self._writing():
            f = self._file(pid)
            src = self.paths.trash / f.name
            if not src.exists():
                raise NotFound(pid)
            if not f.exists():
                _patiently(lambda: os.replace(src, f))
            return self.get(pid)

    def repair(self, pid: str) -> Project:
        """Последняя целая копия встаёт на место повреждённого файла."""
        with self._writing():
            with contextlib.suppress(Damaged):
                return self.get(pid)  # файл цел: например, его уже починили в соседнем окне
            found = self._last_copy(pid)
            if found is None:
                raise NotFound(pid)
            self._set_aside(pid)
            _, copy = found
            p = {**copy, "id": pid, "rev": copy.get("rev", 0) + 1, "updatedAt": now_iso()}
            self._write(p)
            return p

    def _set_aside(self, pid: str) -> None:
        """Повреждённый файл сейчас заменят. Кладём его в корзину: вдруг текст ещё сумеют достать."""
        f = self._file(pid)
        try:
            write_atomic(self.paths.trash / f"{pid}-{datetime.now():%Y%m%d-%H%M%S-%f}.json", f.read_bytes())
        except OSError:
            log.exception("повреждённый файл не прочитан: %s", pid)

    def _write(self, p: Project) -> None:
        write_atomic(self._file(p["id"]), dump(p))

    # --- история --------------------------------------------------------
    def _copies(self, pid: str) -> list[tuple[datetime, Path]]:
        """Прежние версии, старые первыми. Чужие файлы в этой папке не читаем и не удаляем."""
        return sorted((when, f) for f in (self.paths.backups / pid).glob("*.json") if (when := _moment(f)))

    def _last_copy(self, pid: str) -> tuple[str, Project] | None:
        for when, f in reversed(self._copies(pid)):
            with contextlib.suppress(Damaged, OSError):
                return _saved_at(when), self._read(f)
        return None

    def _remember(self, current: Project, at_once: bool) -> None:
        copies, now = self._copies(current["id"]), datetime.now()
        # Часы могли спешить, а потом их поправили. Версия «из будущего» не значит, что копию сняли только что.
        past = [when for when, _ in copies if when <= now]
        if past and not at_once and now - past[-1] < _VERSION_EVERY:
            return
        d = self.paths.backups / current["id"]
        d.mkdir(parents=True, exist_ok=True)
        while (f := d / f"{now:%Y%m%d-%H%M%S-%f}.json").exists():  # часы Windows идут шагами по 15 мс
            now += timedelta(microseconds=1)
        write_atomic(f, dump(current))
        for _, old in copies[: max(0, len(copies) + 1 - _KEEP_VERSIONS)]:
            with contextlib.suppress(OSError):  # занят: уйдёт в следующий раз
                old.unlink(missing_ok=True)

    def keep(self, pid: str, data: Project) -> None:
        """Кладёт в историю содержимое, которое на место презентации не попало."""
        with self._writing():
            if not self._file(pid).exists():
                raise NotFound(pid)
            self._remember({**data, "id": pid}, at_once=True)

    def versions(self, pid: str) -> list[dict[str, Any]]:
        self._file(pid)
        out = []
        for when, f in reversed(self._copies(pid)):
            with contextlib.suppress(Damaged, OSError):
                p = self._read(f)
                out.append({"name": f.name, "savedAt": _saved_at(when), "songs": len(p.get("songs") or []), "slides": p.get("slideCount")})
        return out

    def read_version(self, pid: str, name: str) -> Project:
        self._file(pid)
        if not _VERSION.fullmatch(name):
            raise NotFound(name)
        try:
            return self._read(self.paths.backups / pid / name)
        except FileNotFoundError:
            raise NotFound(name) from None
