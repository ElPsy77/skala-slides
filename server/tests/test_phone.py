import httpx
import pytest
from fastapi.testclient import TestClient

from skala import fonts
from skala.app import create_app
from skala.phone import PhoneDoor

ADDRESS = "http://192.168.0.5:8775"


class Quiet:
    def status(self):
        return {"ready": False, "device": None, "canSeparate": False}


@pytest.fixture
def app(home, tmp_path, monkeypatch):
    monkeypatch.setattr(fonts, "_registry_files", list)
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>Скала</title>", encoding="utf-8")
    left = []
    app = create_app(home, engine=Quiet(), web_dist=dist, on_quit=lambda: left.append(1), phone_host="127.0.0.1")
    app.state.left = left
    yield app
    app.state.phone.close()


@pytest.fixture
def computer(app):
    return TestClient(app, base_url="http://127.0.0.1:8765")


def visitor(app, address=("192.168.0.77", 50000)):
    return TestClient(app.state.phone.guarded, base_url=ADDRESS, client=address, follow_redirects=False)


def test_door_is_closed_until_asked(app, computer):
    assert computer.get("/api/phone").json() == {"open": False}
    r = visitor(app).get("/api/projects")
    assert r.status_code == 403


def test_code_from_the_screen_lets_the_phone_in(app, computer):
    got = computer.post("/api/phone").json()
    assert got["open"] and got["qr"].startswith("data:image/svg+xml") and "/enter?key=" in got["url"]
    phone = visitor(app)
    assert phone.get("/").status_code == 403 and "QR" in phone.get("/").text
    assert phone.get("/enter?key=wrong").status_code == 403
    r = phone.get("/enter?" + got["url"].split("?")[1])
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert "httponly" in r.headers["set-cookie"].lower()
    assert phone.get("/").status_code == 200
    made = phone.post("/api/projects", json={"title": "С телефона", "songs": []}, headers={"origin": ADDRESS})
    assert made.status_code == 201
    assert computer.get("/api/projects").json()[0]["title"] == "С телефона"
    assert phone.get("/api/status").json()["remote"] is True
    assert computer.get("/api/status").json()["remote"] is False


def test_other_sites_cannot_use_the_phone(app, computer):
    got = computer.post("/api/phone").json()
    phone = visitor(app)
    phone.get("/enter?" + got["url"].split("?")[1])
    assert phone.post("/api/projects", json={}, headers={"origin": "http://evil.example"}).status_code == 403


def test_phone_cannot_stop_the_program_or_manage_the_door(app, computer):
    got = computer.post("/api/phone").json()
    phone = visitor(app)
    phone.get("/enter?" + got["url"].split("?")[1])
    for method, path in [("POST", "/api/quit"), ("GET", "/api/phone"), ("DELETE", "/api/phone")]:
        assert phone.request(method, path, headers={"origin": ADDRESS}).status_code == 403
    assert not app.state.left


def test_only_the_home_network_may_knock(app, computer):
    got = computer.post("/api/phone").json()
    stranger = visitor(app, ("8.8.8.8", 40000))
    assert stranger.get("/enter?" + got["url"].split("?")[1]).status_code == 403


def test_closing_the_door_forgets_the_phones(app, computer):
    old = computer.post("/api/phone").json()
    phone = visitor(app)
    phone.get("/enter?" + old["url"].split("?")[1])
    assert computer.delete("/api/phone").json() == {"open": False}
    assert phone.get("/api/projects").status_code == 403
    assert computer.post("/api/phone").json()["url"] != old["url"]
    assert phone.get("/api/projects").status_code == 403


def test_the_address_really_answers(app, computer):
    url = computer.post("/api/phone").json()["url"]
    with httpx.Client(follow_redirects=True) as c:
        assert "Скала" in c.get(url).text
    assert computer.post("/api/phone").json()["url"] == url
    computer.delete("/api/phone")
    with pytest.raises(httpx.HTTPError):
        httpx.get(url, timeout=1)


def test_no_network_is_explained(app, computer, monkeypatch):
    monkeypatch.setattr(PhoneDoor, "address", lambda self: None)
    r = computer.post("/api/phone")
    assert r.status_code == 400 and "сет" in r.json()["error"]
