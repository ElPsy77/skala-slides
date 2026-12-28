import errno
import hashlib
import io
import json
import os
import re
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import quote

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pptx import Presentation

from audio_samples import write_audio
from skala import fonts, supplies
from skala.app import create_app
from skala.asr.engine import LANGUAGES, Cancelled, NoVoice
from skala.config import RESOURCES, Paths
from skala.links import LinkError
from skala.pictures import Pictures
from skala.setup import Item
from test_pptx import deck


class FakeEngine:
    def __init__(self):
        self.calls = []
        self.fail = None

    def status(self):
        return {"ready": True, "device": "cpu", "canSeparate": True}

    def transcribe(self, path, language, separate, report, cancelled):
        self.calls.append((path.suffix, language, separate))
        if self.fail:
            raise self.fail
        report("listen", 0.5)
        return {"words": [{"w": "Свят", "s": 0.1, "e": 0.5, "p": 0.9}], "duration": 1.0}


@pytest.fixture
def web(tmp_path):
    d = tmp_path / "dist"
    (d / "assets").mkdir(parents=True)
    (d / "index.html").write_text("<!doctype html><title>Скала</title>", encoding="utf-8")
    (d / "assets" / "app-abc.js").write_text("1", encoding="utf-8")
    return d


@pytest.fixture(autouse=True)
def few_fonts(monkeypatch):
    """Полный обход шрифтов Windows проверяется отдельно в test_fonts."""
    monkeypatch.setattr(fonts, "_registry_files", lambda: [RESOURCES / "fonts" / "Oswald-Bold.ttf"])


@pytest.fixture
def engine():
    return FakeEngine()


@pytest.fixture
def paths(tmp_path):
    p = Paths(tmp_path / "home")
    p.ensure()
    return p


@pytest.fixture
def api(paths, engine, web):
    def fetch(url, write, *, progress=None, **_):
        if "bad" in url:
            raise LinkError("Файл по этой ссылке не найден.")
        write(write_audio(paths.home, "mp3").read_bytes())
        return "Песня.mp3"

    return TestClient(create_app(paths, engine=engine, fetch=fetch, web_dist=web), base_url="http://127.0.0.1:8765")


def wait(api, job):
    for _ in range(200):
        j = api.get(f"/api/jobs/{job['id']}").json()
        if j["status"] not in ("queued", "running"):
            return j
        time.sleep(0.02)
    raise AssertionError("задание не закончилось")


# --- презентации ------------------------------------------------------------
def test_project_life(api):
    p = api.post("/api/projects", json={"title": "Воскресенье", "songs": []}).json()
    assert p["rev"] == 1
    saved = api.put(f"/api/projects/{p['id']}?rev=1", json={**p, "title": "Пасха"}).json()
    assert saved["rev"] == 2
    assert [x["title"] for x in api.get("/api/projects").json()] == ["Пасха"]

    stale = api.put(f"/api/projects/{p['id']}?rev=1", json={**p, "title": "Старое"})
    assert stale.status_code == 409 and stale.json()["current"]["title"] == "Пасха"

    copy = api.post(f"/api/projects/{p['id']}/duplicate").json()
    assert copy["id"] != p["id"] and "копия" in copy["title"]

    assert api.delete(f"/api/projects/{p['id']}").status_code == 204
    assert api.get(f"/api/projects/{p['id']}").status_code == 404
    assert api.post(f"/api/projects/{p['id']}/restore").json()["title"] == "Пасха"


def test_versions_can_be_read_back(api):
    p = api.post("/api/projects", json={"title": "Первая"}).json()
    api.put(f"/api/projects/{p['id']}?rev=1", json={**p, "title": "Вторая"})
    v = api.get(f"/api/projects/{p['id']}/versions").json()
    assert len(v) == 1
    assert api.get(f"/api/projects/{p['id']}/versions/{v[0]['name']}").json()["title"] == "Первая"


def test_damaged_presentation_is_offered_back_from_its_copy(api, paths):
    p = api.post("/api/projects", json={"title": "Пасха", "songs": []}).json()
    api.put(f"/api/projects/{p['id']}?rev=1", json={**p, "title": "Пасха 2"})
    assert api.get("/api/damaged").json() == []
    (paths.projects / f"{p['id']}.json").write_bytes(b"\0" * 100)
    r = api.get(f"/api/projects/{p['id']}")
    assert r.status_code == 422 and "повреждён" in r.json()["error"]
    [found] = api.get("/api/damaged").json()
    assert (found["id"], found["title"]) == (p["id"], "Пасха") and found["savedAt"]
    assert api.post(f"/api/projects/{p['id']}/repair").json()["title"] == "Пасха"
    assert api.get("/api/damaged").json() == [] and len(api.get("/api/projects").json()) == 1


def test_full_disk_is_explained_in_words(api, paths, full_disk):
    p = api.post("/api/projects", json={"title": "Утро", "songs": []}).json()
    with full_disk(paths.projects):
        r = api.put(f"/api/projects/{p['id']}?rev=1", json={**p, "title": "День"})
    assert r.status_code == 507 and "место" in r.json()["error"]
    assert api.get(f"/api/projects/{p['id']}").json()["title"] == "Утро"


def test_full_disk_during_an_upload_is_explained_too(api, monkeypatch):
    """Большой файл сначала ложится во временную папку системы. Раньше на полном диске программа отвечала «Такой страницы нет»."""

    def full(*_):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "write", full)
    r = api.post("/api/audio", files={"file": ("Песня.mp3", b"1" * 1000)})
    assert r.status_code == 507 and "место" in r.json()["error"]


# --- защита -----------------------------------------------------------------
@pytest.mark.parametrize("declared", [True, False])
def test_too_much_data_is_refused_even_when_its_size_is_not_declared(api, monkeypatch, declared):
    monkeypatch.setattr("skala.app._MAX_JSON", 2000)
    body = json.dumps({"title": "x" * 5000}).encode()
    pieces = body if declared else iter([body[:1500], body[1500:3000], body[3000:]])
    r = api.post("/api/projects", content=pieces, headers={"content-type": "application/json"})
    assert r.status_code == 413 and "большой" in r.json()["error"]
    assert api.get("/api/projects").json() == []


def test_other_sites_cannot_reach_the_program(api):
    body = {"title": "x"}
    assert api.get("/api/projects", headers={"Host": "evil.example"}).status_code == 403
    assert api.post("/api/projects", json=body, headers={"Origin": "https://evil.example"}).status_code == 403
    assert api.post("/api/projects", json=body, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert api.post("/api/projects", json=body, headers={"Origin": "http://127.0.0.1:8765"}).status_code == 201
    assert "access-control-allow-origin" not in api.get("/api/projects").headers


def test_two_quick_saves_from_one_tab_both_count(api):
    p = api.post("/api/projects", json={"title": "Утро", "songs": []}).json()
    url = f"/api/projects/{p['id']}?rev=1&by=tab-1"
    assert api.put(url + "&turn=1", json={**p, "title": "Раз"}).json()["rev"] == 2
    assert api.put(url + "&turn=2", json={**p, "title": "Два"}).json()["rev"] == 3
    assert api.put(f"/api/projects/{p['id']}?rev=1&by=tab-2&turn=1", json=p).status_code == 409
    assert api.get(f"/api/projects/{p['id']}").json()["title"] == "Два"


# --- аудио ------------------------------------------------------------------
@pytest.mark.parametrize("fmt", ["mp3", "wav", "wma"])
def test_audio_is_uploaded_and_played(api, tmp_path, fmt):
    f = write_audio(tmp_path, fmt)
    r = api.post("/api/audio", files={"file": (f"Песня.{fmt}", f.read_bytes())})
    assert r.status_code == 201, r.text
    meta = r.json()
    assert meta["name"] == f"Песня.{fmt}" and meta["duration"] > 0.5
    assert max(api.get(f"/api/audio/{meta['id']}/peaks").json()) == 1.0
    part = api.get(f"/api/audio/{meta['id']}/file", headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and len(part.content) == 100
    assert part.headers["content-type"].startswith("audio/")


def test_not_audio_is_explained(api):
    r = api.post("/api/audio", files={"file": ("письмо.docx", b"hello")})
    assert r.status_code == 400 and "MP3" in r.json()["error"]


def test_audio_by_link(api):
    j = wait(api, api.post("/api/audio/link", json={"url": "https://site.example/a.mp3"}).json())
    assert j["status"] == "done" and j["result"]["name"] == "Песня.mp3"
    bad = wait(api, api.post("/api/audio/link", json={"url": "https://site.example/bad"}).json())
    assert bad["status"] == "error" and "не найден" in bad["error"]


def test_closed_services_are_refused_at_once(api):
    r = api.post("/api/audio/link", json={"url": "https://youtu.be/abc"})
    assert r.status_code == 400 and "YouTube" in r.json()["error"]


# --- распознавание ----------------------------------------------------------
def upload(api, tmp_path):
    return api.post("/api/audio", files={"file": ("a.wav", write_audio(tmp_path, "wav").read_bytes())}).json()


def test_transcription_runs_as_a_job(api, engine, tmp_path):
    a = upload(api, tmp_path)
    j = wait(api, api.post("/api/transcribe", json={"audio": a["id"], "language": "kk", "separate": True}).json())
    assert j["status"] == "done" and j["result"]["words"][0]["w"] == "Свят"
    assert engine.calls == [(".wav", "kk", True)]


def offered():
    """Языки, которые предлагает окно «На каком языке эта песня?»."""
    text = (Path(__file__).resolve().parents[2] / "web" / "src" / "core" / "languages.ts").read_text(encoding="utf-8")
    return re.findall(r'^  "?([a-z-]+)"?: "', text, re.M)


def test_every_offered_language_reaches_the_engine_unchanged(api, engine, tmp_path):
    a = upload(api, tmp_path)
    assert set(offered()) == {"ru", "kk", "en", "ru-kk", "ru-en", "auto"}
    for language in offered():
        wait(api, api.post("/api/transcribe", json={"audio": a["id"], "language": language}).json())
    assert [language for _, language, _ in engine.calls] == offered()
    assert set(offered()) <= LANGUAGES  # незнакомый язык движок молча заменил бы на «определить сам»


def test_no_voice_is_reported_in_words(api, engine, tmp_path):
    engine.fail = NoVoice()
    a = upload(api, tmp_path)
    j = wait(api, api.post("/api/transcribe", json={"audio": a["id"]}).json())
    assert j["status"] == "error" and "минусовка" in j["error"]


# --- несколько песен сразу ----------------------------------------------------
class Choir(FakeEngine):
    """Слушает песню, пока её не отпустят, и помнит, сколько слушала одновременно."""

    def __init__(self):
        super().__init__()
        self.go, self.now, self.most, self.order = threading.Event(), 0, 0, []

    def transcribe(self, path, language, separate, report, cancelled):
        self.now += 1
        self.most = max(self.most, self.now)
        self.order.append(language)
        try:
            for _ in range(500):
                report("listen", 0.3)
                if cancelled():
                    raise Cancelled()
                if self.go.wait(0.01):
                    break
            if language == "kk":
                raise NoVoice()
            return {"words": [{"w": language, "s": 0.1, "e": 0.5, "p": 0.9}], "duration": 1.0}
        finally:
            self.now -= 1


@pytest.fixture
def choir(paths, web):
    def fetch(url, write, *, progress=None, **_):
        write(write_audio(paths.home, "mp3").read_bytes())
        return "Песня.mp3"

    engine = Choir()
    yield TestClient(create_app(paths, engine=engine, fetch=fetch, web_dist=web), base_url="http://127.0.0.1:8765"), engine
    engine.go.set()


def until(api, job, *states):
    for _ in range(300):
        j = api.get(f"/api/jobs/{job['id']}").json()
        if j["status"] in states:
            return j
        time.sleep(0.01)
    raise AssertionError(f"задание {j['status']}, а ждали {states}")


def test_songs_wait_their_turn_and_do_not_spoil_each_other(choir, tmp_path):
    """Модель берёт больше гигабайта памяти, поэтому песни слушаются по одной. Ошибка или отмена одной остальных не касается."""
    api, engine = choir
    a = upload(api, tmp_path)
    ru, en, kk, auto = [api.post("/api/transcribe", json={"audio": a["id"], "language": x}).json() for x in ("ru", "en", "kk", "auto")]
    until(api, ru, "running")
    assert [api.get(f"/api/jobs/{j['id']}").json()["status"] for j in (en, kk, auto)] == ["queued"] * 3
    api.delete(f"/api/jobs/{en['id']}")
    assert until(api, en, "cancelled")
    engine.go.set()
    assert wait(api, ru)["result"]["words"][0]["w"] == "ru"
    assert "минусовка" in wait(api, kk)["error"]
    assert wait(api, auto)["status"] == "done"
    assert engine.most == 1 and engine.order == ["ru", "kk", "auto"]


def test_song_that_is_being_heard_can_be_stopped_and_the_next_one_begins(choir, tmp_path):
    api, engine = choir
    a = upload(api, tmp_path)
    first, second = [api.post("/api/transcribe", json={"audio": a["id"], "language": x}).json() for x in ("ru", "en")]
    until(api, first, "running")
    api.delete(f"/api/jobs/{first['id']}")
    assert until(api, first, "cancelled") and until(api, second, "running")
    assert api.get("/api/status").json()["busy"] is True


def test_link_is_downloaded_while_another_song_is_being_heard(choir, tmp_path):
    """Песню слушают минуту, файл качается секунды. Раньше ссылка ждала, пока дослушают всю очередь."""
    api, _ = choir
    heard = api.post("/api/transcribe", json={"audio": upload(api, tmp_path)["id"], "language": "ru"}).json()
    until(api, heard, "running")
    got = until(api, api.post("/api/audio/link", json={"url": "https://site.example/a.mp3"}).json(), "done")
    assert got["result"]["name"] == "Песня.mp3"
    assert api.get(f"/api/jobs/{heard['id']}").json()["status"] == "running"


def test_result_is_kept_for_the_page_that_was_closed(choir, tmp_path):
    """Вкладку закрыли, а очередь длинная. Раньше результат забывался через час после того, как песню поставили в очередь."""
    api, engine = choir
    engine.go.set()
    first = api.post("/api/transcribe", json={"audio": upload(api, tmp_path)["id"], "language": "ru"}).json()
    wait(api, first)
    jobs = api.app.state.jobs
    jobs._jobs[first["id"]]["created"] -= 5 * 3600  # стояла в очереди пять часов и только что закончилась
    wait(api, api.post("/api/transcribe", json={"audio": upload(api, tmp_path)["id"], "language": "en"}).json())
    assert api.get(f"/api/jobs/{first['id']}").json()["result"]["words"]
    jobs._jobs[first["id"]]["finished"] -= 3 * 86400
    wait(api, api.post("/api/transcribe", json={"audio": upload(api, tmp_path)["id"], "language": "en"}).json())
    assert api.get(f"/api/jobs/{first['id']}").status_code == 404


def test_heard_words_outlive_the_program(choir, paths, web, tmp_path):
    """Песни дослушались, когда страницу уже закрыли, а потом закрыли и программу. Слушать всё заново человек не должен."""
    api, engine = choir
    engine.go.set()
    song = upload(api, tmp_path)
    assert api.get(f"/api/audio/{song['id']}/heard").status_code == 404
    wait(api, api.post("/api/transcribe", json={"audio": song["id"], "language": "en", "separate": True}).json())
    later = TestClient(create_app(paths, engine=FakeEngine(), web_dist=web), base_url="http://127.0.0.1:8765")
    heard = later.get(f"/api/audio/{song['id']}/heard").json()
    assert (heard["language"], heard["separate"], heard["words"][0]["w"]) == ("en", True, "en")
    assert later.get("/api/audio/../heard").status_code == 404


def test_heard_words_reach_the_page_even_when_they_cannot_be_kept(choir, tmp_path, monkeypatch):
    api, engine = choir
    engine.go.set()
    song = upload(api, tmp_path)
    monkeypatch.setattr("skala.media.write_atomic", lambda *_: (_ for _ in ()).throw(OSError(28, "No space left on device")))
    done = wait(api, api.post("/api/transcribe", json={"audio": song["id"], "language": "ru"}).json())
    assert done["status"] == "done" and done["result"]["words"]


def test_unknown_audio_and_jobs(api):
    assert api.post("/api/transcribe", json={"audio": "0" * 24}).status_code == 404
    assert api.get("/api/audio/" + "0" * 24).status_code == 404
    assert api.get("/api/jobs/нет").status_code == 404


# --- картинки ---------------------------------------------------------------
def picture(size=(5000, 2500), fmt="PNG", **kw):
    b = io.BytesIO()
    Image.new("RGB", size, "#804020").save(b, fmt, **kw)
    return b.getvalue()


def test_background_picture_is_kept_and_reduced(api):
    a = api.post("/api/assets", files={"file": ("фон.png", picture())}).json()
    assert (a["width"], a["height"]) == (3840, 1920)
    got = api.get(f"/api/assets/{a['id']}")
    assert got.headers["content-type"] in ("image/jpeg", "image/png")
    assert Image.open(io.BytesIO(got.content)).size == (3840, 1920)


def test_phone_photo_is_turned_the_right_way(api):
    exif = Image.Exif()
    exif[0x0112] = 6
    a = api.post("/api/assets", files={"file": ("фото.jpg", picture((400, 200), "JPEG", exif=exif))}).json()
    assert (a["width"], a["height"]) == (200, 400)


def test_not_a_picture(api):
    r = api.post("/api/assets", files={"file": ("a.png", b"nope")})
    assert r.status_code == 400 and "JPG" in r.json()["error"]


def test_full_disk_never_spoils_a_picture(home, full_disk):
    pictures, data = Pictures(home), picture((640, 360))
    a = pictures.add(io.BytesIO(data))
    whole = pictures.path(a["id"]).read_bytes()
    with full_disk(home.assets), pytest.raises(OSError):
        pictures.add(io.BytesIO(data))
    assert pictures.path(a["id"]).read_bytes() == whole


def test_picture_that_did_not_fit_comes_whole_the_second_time(home, full_disk):
    pictures, pid, data = Pictures(home), "a" * 24, picture((640, 360))
    with full_disk(home.assets), pytest.raises(OSError):
        pictures.adopt(f"{pid}.png", data)
    assert pictures.adopt(f"{pid}.png", data)
    assert pictures.path(pid).read_bytes() == data


# --- экспорт и импорт ---------------------------------------------------------
def test_export_downloads_a_presentation(api):
    r = api.post("/api/export/pptx", json=deck(title="Воскресенье: 1/2"))
    assert r.status_code == 200
    assert r.headers["content-disposition"].endswith("filename*=UTF-8''%D0%92%D0%BE%D1%81%D0%BA%D1%80%D0%B5%D1%81%D0%B5%D0%BD%D1%8C%D0%B5%201%202.pptx")
    assert len(Presentation(io.BytesIO(r.content)).slides) == 4


def test_half_of_an_emoji_in_the_title_does_not_stop_the_download(api):
    half = "Радость \ud83d"
    slides = [{"back": [], "front": [], "notes": half, "section": half}]
    r = api.post("/api/export/pptx", content=json.dumps({"title": half, "slides": slides, "project": {"title": half}}), headers={"Content-Type": "application/json"})
    assert r.status_code == 200 and quote("Радость.pptx") in r.headers["content-disposition"]


def test_presentation_comes_back(api):
    data = api.post("/api/export/pptx", json=deck()).content
    r = api.post("/api/import", files={"file": ("a.pptx", data)}).json()
    assert r["kind"] == "pptx" and r["project"]["title"] == "Воскресенье" and len(r["slides"]) == 4


def test_project_file_travels_with_its_pictures(api, paths, engine, web, tmp_path):
    a = api.post("/api/assets", files={"file": ("фон.png", picture((640, 360)))}).json()
    p = api.post("/api/projects", json={"title": "Пасха", "style": {"background": {"image": a["id"]}}}).json()
    r = api.get(f"/api/projects/{p['id']}/file")
    assert "%D0%9F%D0%B0%D1%81%D1%85%D0%B0.skala" in r.headers["content-disposition"]

    other = Paths(tmp_path / "other")
    other.ensure()
    second = TestClient(create_app(other, engine=engine, web_dist=web), base_url="http://127.0.0.1:8765")
    got = second.post("/api/import", files={"file": ("Пасха.skala", r.content)}).json()
    assert got["kind"] == "project" and got["project"]["title"] == "Пасха"
    assert second.get(f"/api/assets/{a['id']}").status_code == 200


def test_file_made_by_version_1_2_1_opens_and_is_saved_whole(api, tmp_path):
    """Файл .skala из версии 1.2.1, сделанный её настоящим редактором: две песни, свой вид слайда, ручное деление."""
    old = json.loads((Path(__file__).parents[2] / "web/src/core/fixtures/project-1.2.1.json").read_text(encoding="utf-8"))
    f = tmp_path / "Воскресное служение.skala"
    with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("project.json", json.dumps(old, ensure_ascii=False, indent=1))
    got = api.post("/api/import", files={"file": (f.name, f.read_bytes())}).json()
    assert got == {"kind": "project", "project": old}
    pid = api.post("/api/projects", json=got["project"]).json()["id"]
    again = api.get(f"/api/projects/{pid}").json()
    assert {k: again[k] for k in ("version", "title", "songs", "style", "logo", "transition")} == {k: old[k] for k in ("version", "title", "songs", "style", "logo", "transition")}


def test_plain_json_project_is_accepted(api):
    r = api.post("/api/import", files={"file": ("a.json", json.dumps({"format": "skala-slides", "title": "Я"}).encode())})
    assert r.json()["project"]["title"] == "Я"


@pytest.mark.parametrize("name, data", [("a.pptx", b"x"), ("a.skala", b"x"), ("a.json", b"{"), ("a.json", b"[1]"), ("a.txt", b"x")])
def test_broken_import_is_explained(api, name, data):
    r = api.post("/api/import", files={"file": (name, data)})
    assert r.status_code == 400 and len(r.json()["error"]) > 20


def test_archive_cannot_write_outside(api, paths):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("project.json", json.dumps({"format": "skala-slides", "title": "Х"}))
        z.writestr("assets/../../evil.png", picture((10, 10)))
        z.writestr("assets/evil.exe", b"MZ")
    assert api.post("/api/import", files={"file": ("a.skala", b.getvalue())}).status_code == 200
    assert not list(paths.home.parent.rglob("evil*"))


# --- шрифты и страницы --------------------------------------------------------
def test_fonts_know_kazakh(api):
    f = {x["family"]: x for x in api.get("/api/fonts").json()}
    assert f["Montserrat"]["bundled"] and f["Montserrat"]["kazakh"]
    assert "Arial" in f and f["Arial"]["kazakh"]
    r = api.get("/api/fonts/files", params={"family": "Montserrat"})
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert sorted(names) == ["Montserrat-Bold.ttf", "Montserrat-OFL.txt", "Montserrat-Regular.ttf"]
    assert api.get("/api/fonts/files", params={"family": "../x"}).status_code == 404


def test_page_and_resources(api, paths):
    (paths.home / "secret.json").write_text("{}")
    r = api.get("/")
    assert "Скала" in r.text and "default-src 'self'" in r.headers["content-security-policy"]
    assert "no-cache" in r.headers["cache-control"]
    assert "Скала" in api.get("/show/abc").text
    assert "immutable" in api.get("/assets/app-abc.js").headers["cache-control"]
    assert api.get("/resources/brand/wordmark-milk.svg").headers["content-type"].startswith("image/svg+xml")
    assert api.get("/resources/fonts/Montserrat-Bold.woff2").status_code == 200
    assert api.get("/resources/fonts/PTSerif-Bold.ttf").headers["content-type"] == "font/ttf"
    assert api.get("/api/unknown").status_code == 404
    assert api.get("/assets/%2e%2e/%2e%2e/home/secret.json").status_code == 404
    assert api.get("/resources/%2e%2e/config.py").status_code == 404
    assert api.get("/assets/old-build.js").status_code == 404


@pytest.mark.parametrize("start", ["/resources/", "/", "/assets/"])
@pytest.mark.parametrize("path", ["%5C%5C192.0.2.1%5Cshare%5Ca.png", "//192.0.2.1/share/a.png", "%5C%5C%3F%5CUNC%5C192.0.2.1%5Cshare%5Ca.png", "C:/Windows/win.ini", "%2e%2e/%2e%2e/a.png"])
def test_address_never_leads_the_program_outside_its_folder(api, web, monkeypatch, start, path):
    """Папку \\\\сервер\\папка Windows открывает по сети и сама отдаёт тому серверу имя и отпечаток пароля.
    Перейти по такому адресу человека заставит любой сайт. Поэтому мало ответить «не найдено»: к диску нельзя и обращаться."""

    def only_inside(real):
        def call(self, *args, **kwargs):
            assert ".." not in self.parts and (self.is_relative_to(web) or self.is_relative_to(RESOURCES)), f"программа обратилась к {self}"
            return real(self, *args, **kwargs)

        return call

    with monkeypatch.context() as m:
        for name in ("resolve", "stat", "is_file"):
            m.setattr(Path, name, only_inside(getattr(Path, name)))
        r = api.get(f"http://127.0.0.1:8765{start}{path}")
    assert r.status_code == 404 and "не найден" in r.text


def test_status(api):
    s = api.get("/api/status").json()
    assert s["app"] == "skala-slides" and s["asr"]["ready"] is True


def test_status_does_not_wait_for_the_graphics_card(paths, web):
    """Проверка видеокарты идёт секунды; страница открывается сразу."""

    class Slow(FakeEngine):
        def status(self):
            time.sleep(1.5)
            return super().status()

    started = time.time()
    api = TestClient(create_app(paths, engine=Slow(), web_dist=web), base_url="http://127.0.0.1:8765")
    assert api.get("/api/status").json()["asr"] is None
    assert time.time() - started < 1
    time.sleep(1.6)
    assert api.get("/api/status").json()["asr"]["ready"] is True


def test_window_may_talk_to_its_page_and_a_browser_may_not(paths, engine, web, monkeypatch):
    def policy():
        return TestClient(create_app(paths, engine=engine, web_dist=web), base_url="http://127.0.0.1:8765").get("/").headers["content-security-policy"]

    assert "ipc.localhost" not in policy()
    monkeypatch.setattr("skala.app.IN_WINDOW", True)
    assert "connect-src 'self' http://ipc.localhost" in policy()


def test_program_says_when_it_is_busy(api, engine, tmp_path):
    assert api.get("/api/status").json()["busy"] is False
    hold = threading.Event()
    engine.transcribe = lambda *_: hold.wait(5) and {}
    job = api.post("/api/transcribe", json={"audio": upload(api, tmp_path)["id"]}).json()
    assert api.get("/api/status").json()["busy"] is True
    hold.set()
    wait(api, job)
    assert api.get("/api/status").json()["busy"] is False


def test_model_is_downloaded_from_the_page(paths, engine, web, monkeypatch):
    data = b"model"
    item = Item("модель", "models/m.bin", "https://example.org/m", len(data), hashlib.sha256(data).hexdigest())
    monkeypatch.setattr(supplies, "items", lambda gpu: [item])
    monkeypatch.setattr("skala.app.connect", lambda: httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, content=data))))
    looked = []
    engine.status = lambda: looked.append(1) or {"ready": True, "device": "cpu", "canSeparate": True, "trouble": None}
    api = TestClient(create_app(paths, engine=engine, web_dist=web), base_url="http://127.0.0.1:8765")
    assert api.get("/api/setup").json()["model"] == {"ready": False, "left": 5}
    assert api.post("/api/setup", json={"what": "model"}).status_code == 202
    for _ in range(200):
        if (s := api.get("/api/setup").json())["model"]["ready"] and not s["work"]:
            break
        time.sleep(0.02)
    assert (paths.models / "m.bin").read_bytes() == data
    for _ in range(100):
        if len(looked) == 2:
            return  # после загрузки программа сама заново проверила распознавание
        time.sleep(0.02)
    raise AssertionError("распознавание не проверено заново")


def test_no_room_for_the_model_is_explained(api, monkeypatch):
    monkeypatch.setattr("skala.setup._free", lambda _p: 1000)
    r = api.post("/api/setup", json={"what": "model"})
    assert r.status_code == 400 and "места" in r.json()["error"]


def test_unfinished_uploads_of_last_week_are_swept_when_the_program_opens(paths, engine, web):
    left = paths.temp / "0a1b2c3d.upload"
    left.write_bytes(b"1")
    os.utime(left, (time.time() - 7 * 86400,) * 2)
    create_app(paths, engine=engine, web_dist=web)
    for _ in range(100):
        if not left.exists():
            return
        time.sleep(0.02)
    raise AssertionError("недокачанная запись осталась на диске")


def test_quit_button_stops_the_program(paths, engine, web):
    asked = []
    c = TestClient(create_app(paths, engine=engine, web_dist=web, on_quit=lambda: asked.append(1)), base_url="http://127.0.0.1:8765")
    assert c.post("/api/quit", headers={"Origin": "https://evil.example"}).status_code == 403
    assert asked == []
    assert c.post("/api/quit").status_code == 202
    assert asked == [1]


def test_program_knows_when_it_was_last_used(api):
    before = api.app.state.last_seen
    time.sleep(0.02)
    api.get("/api/projects")
    assert api.app.state.last_seen > before and api.app.state.jobs.busy is False
