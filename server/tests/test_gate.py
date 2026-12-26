import pytest
from fastapi.testclient import TestClient

from skala import fonts, gate
from skala.app import create_app
from skala.gate import PasswordGate

SITE = "https://slides.example.org"
PASSWORD = "длинный пароль 42"


class Quiet:
    def status(self):
        return {"ready": False, "device": None, "canSeparate": False}


@pytest.fixture
def app(home, tmp_path, monkeypatch):
    monkeypatch.setattr(fonts, "_registry_files", list)
    monkeypatch.setattr(gate, "_PAUSE", 0)
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>Скала</title>", encoding="utf-8")
    return create_app(home, engine=Quiet(), web_dist=dist, on_quit=lambda: pytest.fail("сервер выключать нельзя"))


def visitor(app, password=PASSWORD, secret=b"1" * 32):
    return TestClient(PasswordGate(app, password, secret), base_url=SITE, follow_redirects=False)


def test_stranger_sees_only_the_login_page(app):
    c = visitor(app)
    r = c.get("/p/anything")
    assert r.status_code == 401 and 'type="password"' in r.text
    r = c.get("/api/projects")
    assert r.status_code == 401 and "пароль" in r.json()["error"]
    assert c.get("/healthz").text == "ok"


def test_right_password_opens_everything(app):
    c = visitor(app)
    r = c.post("/login", data={"password": PASSWORD})
    assert r.status_code == 303 and r.headers["location"] == "/"
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=lax" in cookie
    assert "Скала" in c.get("/").text
    made = c.post("/api/projects", json={"title": "С сервера", "songs": []}, headers={"origin": SITE})
    assert made.status_code == 201
    assert c.get("/api/status").json()["remote"] is True


def test_wrong_password_and_guessing(app):
    c = visitor(app)
    r = c.post("/login", data={"password": "не тот"})
    assert r.status_code == 401 and "не подош" in r.text and "set-cookie" not in r.headers
    for _ in range(20):
        r = c.post("/login", data={"password": "перебор"})
    assert r.status_code == 429
    assert c.post("/login", data={"password": PASSWORD}).status_code == 429  # пауза одна на всех, иначе её обойдут


def test_login_form_does_not_swallow_huge_bodies(app):
    assert visitor(app).post("/login", content=b"password=" + b"x" * 100_000).status_code == 401


def test_new_password_or_new_server_forgets_old_logins(app):
    c = visitor(app)
    c.post("/login", data={"password": PASSWORD})
    old = dict(c.cookies)
    for other in (visitor(app, password="другой пароль"), visitor(app, secret=b"2" * 32)):
        other.cookies.update(old)
        assert other.get("/api/projects").status_code == 401


def test_other_sites_cannot_act_for_the_user(app):
    c = visitor(app)
    c.post("/login", data={"password": PASSWORD})
    assert c.post("/api/projects", json={}, headers={"origin": "https://evil.example"}).status_code == 403


def test_server_cannot_be_stopped_from_the_browser(app):
    c = visitor(app)
    c.post("/login", data={"password": PASSWORD})
    for method, path in [("POST", "/api/quit"), ("GET", "/api/phone"), ("POST", "/api/phone")]:
        assert c.request(method, path, headers={"origin": SITE}).status_code == 403


def test_secret_is_made_once(home):
    first = gate.secret_of(home)
    assert len(first) == 32 and gate.secret_of(home) == first
