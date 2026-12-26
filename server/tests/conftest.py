import os
import tempfile

import pytest

# Тесты никогда не трогают настоящую папку пользователя.
os.environ.setdefault("SKALA_HOME", tempfile.mkdtemp(prefix="skala-test-"))


@pytest.fixture
def home(tmp_path):
    from skala.config import Paths

    paths = Paths(tmp_path / "home")
    paths.ensure()
    return paths
