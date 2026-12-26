"""Загрузка модели и ускорения из окна программы."""

import hashlib
import io
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

import httpx
import pytest

from skala import gpu, setup, supplies
from skala.setup import Item

A, B = bytes(range(256)) * 400, b"model" * 9000


def item(name, data):
    return Item(name, f"models/{name}.bin", f"https://example.org/{name}", len(data), hashlib.sha256(data).hexdigest())


ITEMS = [item("a", A), item("b", B)]


class Site:
    def __init__(self, files=None):
        self.files = files or {"a": A, "b": B}
        self.asked = []
        self.wait = threading.Event()
        self.wait.set()

    def __call__(self, request):
        name = request.url.path.strip("/").rsplit("/", 1)[-1]
        self.asked.append(name)
        start = int(request.headers.get("range", "bytes=0-")[6:].split("-")[0])

        def slowly():
            data = self.files[name][start:]
            for i in range(0, len(data), 8192):
                self.wait.wait(5)
                yield data[i : i + 8192]

        return httpx.Response(206 if start else 200, content=slowly())


@pytest.fixture
def site():
    return Site()


@pytest.fixture
def store(tmp_path, site, monkeypatch):
    monkeypatch.setattr(supplies, "items", lambda with_gpu: ITEMS)
    monkeypatch.setattr(gpu, "state", lambda home: None)
    changes = []
    s = supplies.Supplies(tmp_path, lambda: changes.append(1), lambda: httpx.Client(transport=httpx.MockTransport(site)))
    s.changes = changes
    return s


def finish(store):
    for _ in range(400):
        s = store.state()
        if not s["work"]:
            return s
        time.sleep(0.01)
    raise AssertionError("загрузка не закончилась")


def test_model_is_downloaded_and_the_program_learns_about_it(store, tmp_path):
    assert store.state()["model"] == {"ready": False, "left": len(A) + len(B)}
    store.start("model")
    s = finish(store)
    assert s["model"] == {"ready": True, "left": 0} and s["problem"] == ""
    assert (tmp_path / "models" / "b.bin").read_bytes() == B
    assert store.changes == [1]


def test_progress_is_counted_over_all_files(store, site):
    site.wait.clear()
    store.start("model")
    work = store.state()["work"]
    assert (work["what"], work["total"]) == ("model", len(A) + len(B)) and work["done"] < work["total"]
    site.wait.set()
    finish(store)


def test_second_press_does_not_start_a_second_download(store, site):
    site.wait.clear()
    store.start("model")
    store.start("model")
    site.wait.set()
    finish(store)
    assert site.asked == ["a", "b"]


def test_stopped_download_continues_from_the_same_place(store, site, tmp_path):
    site.wait.clear()
    store.start("model")
    store.cancel()
    site.wait.set()
    s = finish(store)
    assert s["problem"] == "" and not s["model"]["ready"]
    store.start("model")
    assert finish(store)["model"]["ready"]


def test_no_internet_is_explained_and_nothing_breaks(tmp_path, monkeypatch):
    monkeypatch.setattr(supplies, "items", lambda with_gpu: ITEMS)
    monkeypatch.setattr(gpu, "state", lambda home: None)
    monkeypatch.setattr(setup, "PAUSE", 0)

    def nothing(_r):
        raise httpx.ConnectError("нет сети")

    s = supplies.Supplies(tmp_path, connect=lambda: httpx.Client(transport=httpx.MockTransport(nothing)))
    s.start("model")
    assert "интернет" in finish(s)["problem"]


def test_repair_replaces_only_damaged_files(store, site, tmp_path):
    store.start("model")
    finish(store)
    bad = tmp_path / "models" / "a.bin"
    bad.write_bytes(b"x" * len(A))  # размер прежний, содержимое чужое
    site.asked.clear()
    store.start("repair")
    s = finish(store)
    assert bad.read_bytes() == A and site.asked == ["a"]
    assert "1" in s["note"]
    store.start("repair")
    assert "целы" in finish(store)["note"] and site.asked == ["a"]


def test_repair_lets_the_engine_go_of_the_files_first(tmp_path, site, monkeypatch):
    monkeypatch.setattr(supplies, "items", lambda with_gpu: ITEMS)
    monkeypatch.setattr(gpu, "state", lambda home: None)
    order = []
    s = supplies.Supplies(tmp_path, lambda: order.append("смотрю заново"), lambda: httpx.Client(transport=httpx.MockTransport(site)), lambda: order.append("отпустил"))
    s.start("repair")
    finish(s)
    assert order == ["отпустил", "смотрю заново"]


# --- ускорение на видеокарте ---------------------------------------------------
def wheel(files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return b.getvalue()


ENGINE = wheel({"onnxruntime/__init__.py": "МЕТКА = 'видеокарта'", "onnxruntime/capi/onnxruntime_providers_cuda.dll": "cuda", "onnxruntime_gpu-1.0.dist-info/WHEEL": f"Tag: {gpu.TAG}-{gpu.TAG}-win_amd64\n"})
BLAS = wheel({"nvidia/cu13/bin/x86_64/blas.dll": "blas", "nvidia/cu13/include/blas.h": "лишнее", "nvidia_blas-2.0.dist-info/licenses/License.txt": "условия"})


def part(name, version, data):
    return gpu.Part(name, version, f"https://example.org/{name}", len(data), hashlib.sha256(data).hexdigest())


@pytest.fixture
def card(tmp_path, monkeypatch):
    monkeypatch.setattr(gpu, "PARTS", [part("onnxruntime-gpu", "1.0", ENGINE), part("nvidia-blas", "2.0", BLAS)])
    monkeypatch.setattr(gpu, "card", lambda: gpu.Card("NVIDIA GeForce", 621, 8151))
    monkeypatch.setattr(gpu, "PACKED", True)
    monkeypatch.setattr(supplies, "items", lambda with_gpu: ITEMS if with_gpu else ITEMS[:1])
    return tmp_path


def test_acceleration_is_downloaded_from_the_authors_and_unpacked(card):
    site = Site({"a": A, "b": B, "onnxruntime-gpu": ENGINE, "nvidia-blas": BLAS})
    s = supplies.Supplies(card, connect=lambda: httpx.Client(transport=httpx.MockTransport(site)))
    before = s.state()["gpu"]
    assert before["card"] == "NVIDIA GeForce" and not before["ready"]
    assert before["left"] == len(ENGINE) + len(BLAS) + len(A) + len(B)
    s.start("gpu")
    after = finish(s)
    assert after["problem"] == "" and after["gpu"]["ready"] and after["gpu"]["left"] == 0
    assert (card / "gpu" / "nvidia-blas-2.0" / "nvidia/cu13/bin/x86_64/blas.dll").read_text() == "blas"
    assert (card / "gpu" / "nvidia-blas-2.0" / "nvidia_blas-2.0.dist-info/licenses/License.txt").exists()
    assert not list(card.rglob("*.h")) and not list(card.rglob("*.whl"))  # лишнего не храним


def old_install(home, name, version, data):
    """Так библиотеки лежат после install.bat."""
    packages = home / "venv" / "Lib" / "site-packages"
    info = f"{name.replace('-', '_')}-{version}.dist-info"
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        z.extractall(packages)
        (packages / info).mkdir(exist_ok=True)
        (packages / info / "RECORD").write_text("".join(f"{i.filename},,{i.file_size}\n" for i in z.infolist()), encoding="utf-8")
    return packages


def test_libraries_of_the_earlier_installation_are_reused(card):
    packages = old_install(card, "onnxruntime-gpu", "1.0", ENGINE)
    old_install(card, "nvidia-blas", "2.0", BLAS)
    assert gpu.folders(card) == [packages, packages]
    (packages / "nvidia/cu13/bin/x86_64/blas.dll").write_text("обрезан")
    assert gpu.folders(card) == [packages, None]


def test_engine_for_another_python_is_not_reused(card):
    packages = old_install(card, "onnxruntime-gpu", "1.0", ENGINE)
    (packages / "onnxruntime_gpu-1.0.dist-info" / "WHEEL").write_text("Tag: cp999-cp999-win_amd64\n")
    assert gpu.folders(card)[0] is None


@pytest.mark.parametrize("found, why", [(gpu.Card("NVIDIA", 551, 8151), "драйвер"), (gpu.Card("NVIDIA", 621, 2048), "памяти")])
def test_unsuitable_card_is_explained(card, monkeypatch, found, why):
    monkeypatch.setattr(gpu, "card", lambda: found)
    assert why in gpu.state(card)["why"].lower()
    assert not gpu.use(card)


def test_graphics_engine_takes_the_place_of_the_built_in_one_only_before_it_is_loaded(card):
    """Два движка в одном процессе уронили бы программу. Поэтому скачанное ускорение включается только после перезапуска."""
    old_install(card, "onnxruntime-gpu", "1.0", ENGINE)
    old_install(card, "nvidia-blas", "2.0", BLAS)
    code = f"""
import sys, types
from pathlib import Path
from skala import gpu
gpu.PACKED, gpu.card = True, lambda: gpu.Card("NVIDIA", 621, 8151)
gpu.PARTS = [gpu.Part("onnxruntime-gpu", "1.0", "", 0, ""), gpu.Part("nvidia-blas", "2.0", "", 0, "")]
home = Path({str(card)!r})
if "поздно" in sys.argv:
    sys.modules["onnxruntime"] = types.ModuleType("onnxruntime")
print(gpu.use(home), len(gpu.used))
import onnxruntime
print(getattr(onnxruntime, "МЕТКА", "встроенный"))
"""
    def run(*args):
        r = subprocess.run([sys.executable, "-X", "utf8", "-B", "-c", code, *args], capture_output=True, encoding="utf-8", cwd=Path(__file__).resolve().parents[1])
        return r.stdout.split() or r.stderr

    assert run() == ["True", "2", "видеокарта"]
    assert run("поздно") == ["False", "0", "встроенный"]


def test_computer_without_nvidia_hears_nothing_about_it(card, monkeypatch):
    monkeypatch.setattr(gpu, "card", lambda: None)
    assert gpu.state(card) is None


def test_version_in_the_browser_keeps_its_own_libraries(card, monkeypatch):
    monkeypatch.setattr(gpu, "PACKED", False)
    assert gpu.state(card) is None and not gpu.use(card)


def test_parts_are_the_same_versions_the_browser_version_uses():
    text = (Path(__file__).resolve().parents[1] / "requirements-gpu.txt").read_text(encoding="utf-8")
    pinned = {line.split("==")[0]: line.split("==")[1].strip() for line in text.splitlines() if "==" in line}
    assert {p.package: p.version for p in gpu.ALL_PARTS} == pinned
    assert all(p.url.startswith("https://files.pythonhosted.org/packages/") and len(p.sha256) == 64 for p in gpu.ALL_PARTS)
