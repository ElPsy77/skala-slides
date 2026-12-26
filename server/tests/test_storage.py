import json
import os

import pytest

from skala.storage import Conflict, NotFound, ProjectStore


@pytest.fixture
def store(home):
    return ProjectStore(home)


def make(title="Воскресенье"):
    return {"title": title, "songs": [{"title": "Песня", "parts": []}]}


def test_saved_project_is_read_back_unchanged(store):
    created = store.create(make())
    created["songs"][0]["title"] = "Ты верен — Сен адалсың"
    saved = store.save(created["id"], created, base_rev=created["rev"])
    assert store.get(created["id"])["songs"][0]["title"] == "Ты верен — Сен адалсың"
    assert saved["rev"] == created["rev"] + 1


def test_stale_revision_is_refused_and_keeps_the_newer_text(store):
    p = store.create(make())
    store.save(p["id"], {**p, "title": "Новее"}, base_rev=p["rev"])
    with pytest.raises(Conflict) as e:
        store.save(p["id"], {**p, "title": "Старее"}, base_rev=p["rev"])
    assert store.get(p["id"])["title"] == "Новее"
    assert e.value.current["title"] == "Новее"


def test_interrupted_write_keeps_the_previous_version(store, monkeypatch):
    p = store.create(make("Целый"))

    def power_cut(*_):
        raise OSError("выключили свет")

    monkeypatch.setattr(os, "replace", power_cut)
    with pytest.raises(OSError):
        store.save(p["id"], {**p, "title": "Половина"}, base_rev=p["rev"])
    monkeypatch.undo()
    assert store.get(p["id"])["title"] == "Целый"
    assert not list(store.paths.projects.glob("*.tmp"))


def test_deleted_project_can_be_restored(store):
    p = store.create(make())
    store.delete(p["id"])
    assert store.list() == []
    with pytest.raises(NotFound):
        store.get(p["id"])
    store.restore(p["id"])
    assert store.get(p["id"])["title"] == p["title"]


def test_next_save_from_the_same_tab_is_not_a_conflict(store):
    # вкладка не дождалась ответа на первое сохранение и отправила второе с прежним номером
    p = store.create(make())
    store.save(p["id"], {**p, "title": "Раз"}, base_rev=1, by="tab", turn=1)
    got = store.save(p["id"], {**p, "title": "Раз, два"}, base_rev=1, by="tab", turn=2)
    assert got["rev"] == 3
    assert store.get(p["id"])["title"] == "Раз, два"


def test_late_old_save_does_not_overwrite_the_newer_one(store):
    p = store.create(make())
    store.save(p["id"], {**p, "title": "Новое"}, base_rev=1, by="tab", turn=2)
    late = store.save(p["id"], {**p, "title": "Старое"}, base_rev=1, by="tab", turn=1)
    assert store.get(p["id"])["title"] == "Новое"
    assert late["rev"] == 2


def test_someone_elses_edit_in_between_is_still_a_conflict(store):
    p = store.create(make())
    mine = store.save(p["id"], {**p, "title": "Моё"}, base_rev=1, by="mine", turn=1)
    store.save(p["id"], {**p, "title": "Чужое"}, base_rev=mine["rev"], by="other", turn=1)
    with pytest.raises(Conflict):
        store.save(p["id"], {**p, "title": "Моё ещё раз"}, base_rev=1, by="mine", turn=2)
    with pytest.raises(Conflict):  # окно, которое себя не называет, правил не обходит
        store.save(p["id"], {**p, "title": "Без имени"}, base_rev=1)
    assert store.get(p["id"])["title"] == "Чужое"


def test_copy_does_not_remember_who_saved_the_original(store):
    p = store.create(make())
    store.save(p["id"], {**p, "title": "Утро"}, base_rev=1, by="tab", turn=9)
    copy = store.duplicate(p["id"])
    store.save(copy["id"], {**copy, "title": "Вечер"}, base_rev=1, by="tab", turn=1)
    assert store.get(copy["id"])["title"] == "Вечер"


@pytest.mark.parametrize("bad", ["../secret", "..\\secret", "", "a/b", "C:evil", "x" * 80])
def test_id_cannot_leave_the_projects_folder(store, bad):
    with pytest.raises(NotFound):
        store.get(bad)


def test_previous_versions_are_kept_and_readable(store):
    p = store.create(make("Первая"))
    store.save(p["id"], {**p, "title": "Вторая"}, base_rev=p["rev"])
    versions = store.versions(p["id"])
    assert len(versions) == 1
    assert store.read_version(p["id"], versions[0]["name"])["title"] == "Первая"


def test_frequent_autosaves_do_not_flood_the_history(store):
    p = store.create(make())
    for i in range(30):
        p = store.save(p["id"], {**p, "title": f"Правка {i}"}, base_rev=p["rev"])
    assert len(store.versions(p["id"])) == 1


def song(title, *lines):
    return {"title": title, "parts": [{"id": "p", "kind": "verse", "slides": [{"id": "s", "lines": list(lines)}]}]}


def test_deleted_song_can_be_brought_back_even_minutes_later(store):
    p = store.create({"title": "Утро", "slideCount": 4, "songs": [song("Раз", "а", "б", "в"), song("Два", "г", "д", "е")]})
    p = store.save(p["id"], {**p, "title": "Утро 2"}, base_rev=p["rev"])
    p = store.save(p["id"], {**p, "songs": p["songs"][:1]}, base_rev=p["rev"])
    last = store.versions(p["id"])[0]
    assert len(store.versions(p["id"])) == 2
    assert (last["songs"], last["slides"]) == (2, 4)
    assert len(store.read_version(p["id"], last["name"])["songs"]) == 2


def test_overwritten_version_from_another_window_is_kept(store):
    p = store.create({"title": "Утро", "songs": [song("Раз", "а", "б")]})
    p = store.save(p["id"], {**p, "songs": [song("Раз", "чужая строка", "б")]}, base_rev=p["rev"])
    p = store.save(p["id"], {**p, "songs": [song("Раз", "моя строка", "б")]}, base_rev=p["rev"], keep=True)
    last = store.read_version(p["id"], store.versions(p["id"])[0]["name"])
    assert last["songs"][0]["parts"][0]["slides"][0]["lines"][0] == "чужая строка"


def test_unsaved_version_can_be_put_into_the_history(store):
    p = store.create({"title": "Утро", "songs": [song("Раз", "а")]})
    store.keep(p["id"], {**p, "songs": [song("Раз", "не успели сохранить")]})
    got = store.read_version(p["id"], store.versions(p["id"])[0]["name"])
    assert got["songs"][0]["parts"][0]["slides"][0]["lines"] == ["не успели сохранить"]
    assert store.get(p["id"])["songs"][0]["parts"][0]["slides"][0]["lines"] == ["а"]


def test_broken_file_does_not_hide_other_projects(store):
    good = store.create(make("Хороший"))
    (store.paths.projects / "brokenbroken1.json").write_text("{", encoding="utf-8")
    assert [x["id"] for x in store.list()] == [good["id"]]


def test_list_shows_the_latest_first_with_counts(store):
    a = store.create(make("А"))
    b = store.create(make("Б"))
    store.save(a["id"], {**a, "title": "А2"}, base_rev=a["rev"])
    items = store.list()
    assert [x["title"] for x in items] == ["А2", "Б"]
    assert items[0]["songs"] == ["Песня"]
    assert "parts" not in json.dumps(items[1], ensure_ascii=False)
    assert b["id"] != a["id"]


def test_copy_is_independent(store):
    p = store.create(make("Оригинал"))
    c = store.duplicate(p["id"])
    store.save(c["id"], {**c, "songs": []}, base_rev=c["rev"])
    assert c["title"] == "Оригинал (копия)"
    assert len(store.get(p["id"])["songs"]) == 1
