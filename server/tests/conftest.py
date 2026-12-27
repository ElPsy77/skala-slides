import builtins
import errno
import io
import os
import tempfile
from contextlib import contextmanager
from pathlib import Path

import pytest

# Тесты никогда не трогают настоящую папку пользователя.
os.environ.setdefault("SKALA_HOME", tempfile.mkdtemp(prefix="skala-test-"))


@pytest.fixture
def home(tmp_path):
    from skala.config import Paths

    paths = Paths(tmp_path / "home")
    paths.ensure()
    return paths


@pytest.fixture
def full_disk(monkeypatch):
    """with full_disk(папка): место кончается посреди записи в неё. Начало файла уже на диске, остальное не поместилось."""

    @contextmanager
    def full(folder):
        real = open

        def cut(file, mode="r", *rest, **more):
            f = real(file, mode, *rest, **more)
            if "w" in mode and Path(file).is_relative_to(folder):
                whole = f.write

                def write(data):
                    whole(data[: len(data) // 2])
                    raise OSError(errno.ENOSPC, "No space left on device")

                f.write = write
            return f

        with monkeypatch.context() as m:
            m.setattr(io, "open", cut)
            m.setattr(builtins, "open", cut)
            yield

    return full
