import hashlib

import httpx
import pytest

from skala import setup
from skala.setup import Item, SetupError, fetch_item

DATA = bytes(range(256)) * 4000
ITEM = Item("проба", "models/a.bin", "https://example.org/a.bin", len(DATA), hashlib.sha256(DATA).hexdigest())


class Site:
    """Сайт с файлом: может оборвать связь на середине и умеет отдавать с нужного места."""

    def __init__(self, data=DATA, breaks=0):
        self.data, self.breaks, self.asked = data, breaks, []

    def __call__(self, request):
        start = int(request.headers.get("range", "bytes=0-")[6:].split("-")[0])
        self.asked.append(start)
        body = self.data[start:]
        if self.breaks:
            self.breaks -= 1

            def cut():
                yield body[: len(body) // 2]
                raise httpx.ReadError("обрыв")

            return httpx.Response(206 if start else 200, content=cut())
        return httpx.Response(206 if start else 200, content=body)


def fetch(site, home, item=ITEM):
    said = []
    with httpx.Client(transport=httpx.MockTransport(site)) as c:
        fetch_item(c, item, home, said.append, pause=0)
    return said


def test_file_is_downloaded_and_checked(tmp_path):
    fetch(Site(), tmp_path)
    assert (tmp_path / ITEM.path).read_bytes() == DATA


def test_broken_connection_continues_from_the_same_place(tmp_path):
    site = Site(breaks=2)
    fetch(site, tmp_path)
    assert (tmp_path / ITEM.path).read_bytes() == DATA
    assert site.asked[0] == 0 and site.asked[1] > 0 and site.asked[2] > site.asked[1]


def test_ready_file_is_not_downloaded_again(tmp_path):
    fetch(Site(), tmp_path)
    site = Site()
    fetch(site, tmp_path)
    assert site.asked == []


def test_damaged_file_never_takes_the_place_of_the_model(tmp_path):
    with pytest.raises(SetupError, match="повреждён"):
        fetch(Site(data=b"x" * len(DATA)), tmp_path)
    assert list((tmp_path / "models").iterdir()) == []


def test_no_internet_is_explained(tmp_path):
    def nothing(_r):
        raise httpx.ConnectError("нет сети")

    with pytest.raises(SetupError, match="интернет"):
        fetch(nothing, tmp_path)


def test_disk_space_is_checked_before_the_download(tmp_path, monkeypatch):
    monkeypatch.setattr(setup, "_free", lambda _p: 10_000)
    with pytest.raises(SetupError, match="места"):
        setup.check_space([ITEM], tmp_path)
    fetch(Site(), tmp_path)
    setup.check_space([ITEM], tmp_path)


def test_processor_model_is_always_installed():
    names = [i.path for i in setup.items(gpu=False)]
    assert any("encoder.int8" in n for n in names) and not any("fp16" in n for n in names)
    assert any("encoder.fp16" in i.path for i in setup.items(gpu=True))
    assert set(names) < {i.path for i in setup.items(gpu=True)}
