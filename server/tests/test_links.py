import httpx
import pytest

from skala.links import LinkError, direct_url, fetch


@pytest.mark.parametrize(
    "link, expected",
    [
        (
            "https://drive.google.com/file/d/1AbC_def-9/view?usp=sharing",
            "https://drive.usercontent.google.com/download?id=1AbC_def-9&export=download&confirm=t",
        ),
        (
            "https://drive.google.com/open?id=1AbC_def-9",
            "https://drive.usercontent.google.com/download?id=1AbC_def-9&export=download&confirm=t",
        ),
        (
            "https://www.dropbox.com/scl/fi/xyz/song.mp3?rlkey=k1&dl=0",
            "https://www.dropbox.com/scl/fi/xyz/song.mp3?rlkey=k1&dl=1",
        ),
        ("https://example.org/a/song.mp3", "https://example.org/a/song.mp3"),
        ("  https://example.org/song.mp3 ", "https://example.org/song.mp3"),
    ],
)
def test_share_links_become_direct(link, expected):
    assert direct_url(link) == expected


@pytest.mark.parametrize(
    "link, word",
    [
        ("https://www.youtube.com/watch?v=abc", "YouTube"),
        ("https://youtu.be/abc", "YouTube"),
        ("https://open.spotify.com/track/1", "Spotify"),
        ("https://music.apple.com/kz/album/1", "Apple Music"),
        ("https://music.yandex.ru/album/1/track/2", "Яндекс Музыка"),
        ("https://vk.com/audio1_2", "ВКонтакте"),
        ("https://soundcloud.com/a/b", "SoundCloud"),
    ],
)
def test_closed_services_get_a_clear_answer(link, word):
    with pytest.raises(LinkError) as e:
        direct_url(link)
    assert word in str(e.value)
    assert "Скачайте" in str(e.value)


@pytest.mark.parametrize("bad", ["", "просто текст", "ftp://a.b/c.mp3", "file:///C:/x.mp3", "https://"])
def test_not_a_link(bad):
    with pytest.raises(LinkError, match="ссылк"):
        direct_url(bad)


def serve(handler):
    return httpx.MockTransport(handler)


def public(_host):
    return ["93.184.216.34"]


def get(url, handler, resolve=public, **kw):
    out = bytearray()
    name = fetch(url, out.extend, transport=serve(handler), resolve=resolve, **kw)
    return name, bytes(out)


def test_file_is_downloaded_with_its_name():
    def h(r):
        return httpx.Response(200, headers={"content-type": "audio/mpeg"}, content=b"ID3data")

    assert get("https://example.org/music/%D0%9F%D0%B5%D1%81%D0%BD%D1%8F.mp3", h) == ("Песня.mp3", b"ID3data")


def test_name_from_the_server_wins():
    def h(r):
        cd = "attachment; filename*=UTF-8''%D0%A5%D0%B2%D0%B0%D0%BB%D0%B0.m4a"
        return httpx.Response(200, headers={"content-type": "audio/mp4", "content-disposition": cd}, content=b"x")

    assert get("https://example.org/download?id=5", h)[0] == "Хвала.m4a"


def test_web_page_instead_of_audio():
    def h(r):
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, content=b"<html>")

    with pytest.raises(LinkError, match="страница"):
        get("https://example.org/song", h)


@pytest.mark.parametrize("code, word", [(401, "доступ"), (403, "доступ"), (404, "не найден"), (500, "500")])
def test_server_refusals_are_explained(code, word):
    with pytest.raises(LinkError, match=word):
        get("https://example.org/song.mp3", lambda r: httpx.Response(code))


def test_no_connection_is_explained():
    def h(r):
        raise httpx.ConnectError("no route")

    with pytest.raises(LinkError, match="интернет"):
        get("https://example.org/song.mp3", h)


@pytest.mark.parametrize("ip", ["127.0.0.1", "192.168.1.10", "10.0.0.5", "169.254.169.254", "::1"])
def test_local_network_is_off_limits(ip):
    with pytest.raises(LinkError, match="локальн"):
        get("https://router.example/song.mp3", lambda r: httpx.Response(200), resolve=lambda h: [ip])


def test_redirect_into_the_local_network_is_blocked():
    def h(r):
        return httpx.Response(302, headers={"location": "http://inner.example/admin"})

    with pytest.raises(LinkError, match="локальн"):
        get(
            "https://example.org/song.mp3",
            h,
            resolve=lambda host: ["10.0.0.1"] if host == "inner.example" else ["93.184.216.34"],
        )


def test_too_large_download_stops():
    def h(r):
        return httpx.Response(200, headers={"content-type": "audio/wav"}, content=b"x" * 5000)

    with pytest.raises(LinkError, match="слишком большой"):
        get("https://example.org/song.wav", h, limit=1000)


def test_yandex_disk_asks_for_the_download_address():
    seen = []

    def h(r):
        seen.append(str(r.url))
        if r.url.host == "cloud-api.yandex.net":
            return httpx.Response(200, json={"href": "https://downloader.example/f?filename=hymn.mp3"})
        return httpx.Response(200, headers={"content-type": "audio/mpeg"}, content=b"ok")

    name, data = get("https://disk.yandex.ru/d/AbCdEf", h)
    assert data == b"ok" and name == "hymn.mp3"
    assert "public_key=https" in seen[0]
