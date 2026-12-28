import json
import os
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from skala import storage
from skala.storage import Conflict, Damaged, NotFound, ProjectStore, sweep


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


# --- повреждённый файл -------------------------------------------------------
# Так файл выглядит после сбоя диска: пустой, из одних нулей, оборванный на середине или с чужим содержимым.
BROKEN = [b"", b"\0" * 200, b'{"title": "\xd0\xa3\xd1', b"null", b"[1]", b"{}"]


def spoil(store, pid, data=BROKEN[1]):
    (store.paths.projects / f"{pid}.json").write_bytes(data)


@pytest.fixture
def damaged(store):
    """Презентация с одной прежней версией, файл которой испортился."""
    p = store.create(make("Воскресенье"))
    p = store.save(p["id"], {**p, "title": "Воскресенье 2"}, base_rev=p["rev"])
    spoil(store, p["id"])
    return p


@pytest.mark.parametrize("data", BROKEN)
def test_damaged_file_is_named_instead_of_vanishing(store, damaged, data):
    spoil(store, damaged["id"], data)
    good = store.create(make("Целая"))
    assert [x["id"] for x in store.list()] == [good["id"]]  # в общий список не лезет: по нему окно считает презентации
    [found] = store.damaged()
    assert (found["id"], found["title"]) == (damaged["id"], "Воскресенье") and found["savedAt"]
    with pytest.raises(Damaged, match="повреждён"):
        store.get(damaged["id"])


def test_damaged_project_comes_back_from_the_last_good_copy(store, damaged):
    copies = store.paths.backups / damaged["id"]
    (copies / f"{datetime.now():%Y%m%d-%H%M%S-%f}.json").write_text("{", encoding="utf-8")  # последняя копия тоже испорчена
    back = store.repair(damaged["id"])
    assert back["title"] == "Воскресенье" and store.get(damaged["id"]) == back
    assert store.damaged() == [] and [x["title"] for x in store.list()] == ["Воскресенье"]
    [aside] = store.paths.trash.glob(f"{damaged['id']}*")
    assert aside.read_bytes() == BROKEN[1]  # испорченный файл не уничтожен: вдруг его сумеют прочесть


def test_repair_never_touches_a_project_that_is_fine(store):
    p = store.create(make("Первая"))
    p = store.save(p["id"], {**p, "title": "Вторая"}, base_rev=p["rev"])
    assert store.repair(p["id"])["title"] == "Вторая"


def test_damaged_project_without_copies_stays_where_it_is(store):
    p = store.create(make())
    spoil(store, p["id"])
    assert store.damaged() == [{"id": p["id"], "title": "", "savedAt": None}]
    with pytest.raises(NotFound):
        store.repair(p["id"])
    assert (store.paths.projects / f"{p['id']}.json").exists()


def test_open_editor_can_save_over_a_damaged_file(store, damaged):
    """Файл испортился, а целый текст остался только в открытом окне. Раньше программа отказывалась его записать."""
    saved = store.save(damaged["id"], {**damaged, "title": "Из окна"}, base_rev=damaged["rev"], by="tab", turn=3)
    assert saved["rev"] > damaged["rev"] and store.get(damaged["id"])["title"] == "Из окна"
    assert list(store.paths.trash.glob(f"{damaged['id']}*"))


def test_text_that_did_not_get_saved_goes_to_the_history_even_if_the_file_is_damaged(store, damaged):
    store.keep(damaged["id"], {**damaged, "title": "Не успели"})
    assert store.read_version(damaged["id"], store.versions(damaged["id"])[0]["name"])["title"] == "Не успели"


def test_one_strange_date_does_not_hide_the_whole_list(store):
    a, b = store.create(make("А")), store.create(make("Б"))
    f = store.paths.projects / f"{a['id']}.json"
    f.write_text(json.dumps({**a, "updatedAt": None, "createdAt": 5}), encoding="utf-8")
    assert {x["id"] for x in store.list()} == {a["id"], b["id"]}


# --- кто-то ещё держит файл ----------------------------------------------------
@pytest.mark.parametrize("act", ["save", "delete", "restore"])
def test_file_held_for_a_moment_by_another_program_is_waited_for(store, monkeypatch, act):
    """Windows не даёт заменить файл, пока его читает антивирус, OneDrive или соседний запрос."""
    p = store.create(make())
    if act == "restore":
        store.delete(p["id"])
    real, held = os.replace, iter([True, True])

    def replace(a, b):
        if next(held, False):
            raise PermissionError(13, "файл занят другим процессом")
        real(a, b)

    monkeypatch.setattr(os, "replace", replace)
    if act == "save":
        store.save(p["id"], {**p, "title": "Дождались"}, base_rev=p["rev"])
        assert store.get(p["id"])["title"] == "Дождались"
    else:
        getattr(store, act)(p["id"])
        assert bool(store.list()) == (act == "restore")


def test_file_that_stays_locked_is_reported_and_not_lost(store, monkeypatch):
    p = store.create(make("Целый"))

    def never(*_):
        raise PermissionError(13, "файл занят другим процессом")

    monkeypatch.setattr(os, "replace", never)
    monkeypatch.setattr(storage, "_PATIENCE", (0.001, 0.001))
    with pytest.raises(PermissionError):
        store.save(p["id"], {**p, "title": "Новый"}, base_rev=p["rev"])
    monkeypatch.undo()
    assert store.get(p["id"])["title"] == "Целый"
    assert not list(store.paths.projects.glob("*.tmp"))


def test_saving_and_reading_at_the_same_time(store):
    """Главная страница читает все презентации, пока соседняя вкладка сохраняет. На Windows это мешало друг другу."""
    p = store.create(make())
    stop, seen, problems = threading.Event(), [], []

    def look():
        while not stop.is_set():
            try:
                seen.append(len(store.list()))
                store.get(p["id"])
            except Exception as e:
                problems.append(e)

    readers = [threading.Thread(target=look) for _ in range(3)]
    for t in readers:
        t.start()
    try:
        for i in range(60):
            p = store.save(p["id"], {**p, "title": f"Правка {i}"}, base_rev=p["rev"])
    finally:
        stop.set()
        for t in readers:
            t.join()
    assert problems == [] and set(seen) == {1}
    assert store.get(p["id"])["title"] == "Правка 59"


WRITER = """
import sys
from pathlib import Path
from skala.config import Paths
from skala.storage import Conflict, ProjectStore

home, pid, who, times = sys.argv[1:]
store = ProjectStore(Paths(Path(home)))
print("ready", flush=True)
sys.stdin.readline()
for i in range(int(times)):
    while True:
        now = store.get(pid)
        try:
            store.save(pid, {**now, "lines": [*now["lines"], f"{who}{i}"]}, now["rev"], by=who, turn=i + 1)
            break
        except Conflict:
            continue
"""


def test_two_programs_on_one_folder_do_not_lose_each_others_edits(store):
    """Окно и браузер, два компьютера с общей папкой: замок внутри одной программы другую не останавливает."""
    p = store.create({"title": "Утро", "songs": [], "lines": []})
    server = Path(__file__).resolve().parents[1]
    writers = [
        subprocess.Popen([sys.executable, "-X", "utf8", "-c", WRITER, str(store.paths.home), p["id"], who, "25"], cwd=server, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        for who in "abc"
    ]
    for w in writers:
        assert w.stdout.readline().strip() == "ready"
    for w in writers:
        w.stdin.write("\n")
        w.stdin.flush()
    assert [w.wait(60) for w in writers] == [0, 0, 0]
    for w in writers:
        w.stdin.close()
        w.stdout.close()
    lines = store.get(p["id"])["lines"]
    assert len(lines) == 75 and len(set(lines)) == 75


def test_program_killed_while_saving_leaves_a_whole_file(store):
    """Программу сняли в диспетчере задач посреди записи: на диске целая презентация, а замок отпустила система."""
    p = store.create({"title": "Утро", "songs": [], "lines": ["слово " * 2000] * 20})
    server = Path(__file__).resolve().parents[1]
    for pause in (0.02, 0.05, 0.09):
        w = subprocess.Popen([sys.executable, "-X", "utf8", "-c", WRITER, str(store.paths.home), p["id"], "x", "100000"], cwd=server, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        w.stdout.readline()
        w.stdin.write("\n")
        w.stdin.flush()
        time.sleep(pause)
        w.kill()
        w.wait(10)
        w.stdin.close()
        w.stdout.close()
        now = store.get(p["id"])
        assert now["lines"][:20] == p["lines"]
        started = time.monotonic()
        store.save(p["id"], now, base_rev=now["rev"])
        assert time.monotonic() - started < 2  # замок не остался висеть
    assert store.damaged() == []


def test_folder_that_cannot_be_locked_still_saves(store, monkeypatch):
    """На сетевом диске замков может не быть вовсе: это не повод терять правку."""
    monkeypatch.setattr(storage, "_LOCK_SECONDS", 0.05)

    def refuse(_f):
        raise OSError("замки не поддерживаются")

    monkeypatch.setattr(storage, "_seize", refuse)
    p = store.create(make())
    assert store.save(p["id"], {**p, "title": "Без замка"}, base_rev=p["rev"])["rev"] == 2


def test_saving_a_deleted_project_does_not_bring_it_back(store):
    p = store.create(make())
    store.delete(p["id"])
    with pytest.raises(NotFound):
        store.save(p["id"], {**p, "title": "Из забытой вкладки"}, base_rev=p["rev"])
    assert store.list() == []
    assert store.restore(p["id"])["title"] == p["title"]


# --- история ---------------------------------------------------------------------
def test_foreign_file_among_the_versions_does_not_stop_saving(store):
    """Человек или облачный диск положил в папку истории свой файл. Раньше после этого презентация не сохранялась вовсе."""
    p = store.create(make("Первая"))
    p = store.save(p["id"], {**p, "title": "Вторая"}, base_rev=p["rev"])
    for name in ("копия на всякий случай.json", "20261227-101500-000001-НОУТБУК.json", "99999999-999999-999999.json"):
        (store.paths.backups / p["id"] / name).write_text("{}", encoding="utf-8")
    p = store.save(p["id"], {**p, "title": "Третья"}, base_rev=p["rev"], keep=True)
    assert [store.read_version(p["id"], v["name"])["title"] for v in store.versions(p["id"])] == ["Вторая", "Первая"]
    assert (store.paths.backups / p["id"] / "копия на всякий случай.json").exists()


def version(store, pid, when, title):
    d = store.paths.backups / pid
    d.mkdir(exist_ok=True)
    (d / f"{when:%Y%m%d-%H%M%S-%f}.json").write_text(json.dumps({"id": pid, "title": title}), encoding="utf-8")


def test_history_goes_on_after_the_clock_was_set_back(store):
    """Часы спешили на десять лет, потом их поправили. Раньше новые версии не появлялись, пока не наступит то время."""
    p = store.create(make("Сегодня"))
    version(store, p["id"], datetime.now() + timedelta(days=3650), "Из будущего")
    for i in range(5):
        p = store.save(p["id"], {**p, "title": f"Правка {i}"}, base_rev=p["rev"])
    assert [store.read_version(p["id"], v["name"])["title"] for v in store.versions(p["id"])] == ["Из будущего", "Сегодня"]


def test_two_versions_in_one_tick_of_the_clock_are_both_kept(store, monkeypatch):
    """Часы Windows в Python 3.12 идут шагами по 15 мс."""

    class Slow(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 27, 10, 0, 0, 0, tz)

    p = store.create(make())
    monkeypatch.setattr(storage, "datetime", Slow)
    store.keep(p["id"], make("Первая"))
    store.keep(p["id"], make("Вторая"))
    assert [store.read_version(p["id"], v["name"])["title"] for v in store.versions(p["id"])] == ["Вторая", "Первая"]


def test_only_so_many_versions_are_kept(store):
    p = store.create(make())
    start = datetime.now() - timedelta(days=100)
    for i in range(70):
        version(store, p["id"], start + timedelta(hours=i), f"{i}")
    store.save(p["id"], {**p, "title": "Новая"}, base_rev=p["rev"])
    titles = [store.read_version(p["id"], v["name"])["title"] for v in store.versions(p["id"])]
    assert len(titles) == 60 and titles[:2] == ["Воскресенье", "69"]


# --- место и мусор ---------------------------------------------------------------------
def test_full_disk_costs_the_spare_copy_and_not_the_edit(store, full_disk):
    p = store.create(make("Прежняя"))
    with full_disk(store.paths.backups):
        store.save(p["id"], {**p, "title": "Новая"}, base_rev=p["rev"])
    assert store.get(p["id"])["title"] == "Новая"
    assert not list(store.paths.backups.rglob("*.tmp"))


def test_full_disk_never_costs_the_deleted_text(store, full_disk):
    """Пропадает много строк, а прежнюю версию записать некуда: тогда не сохраняем, текст остаётся на диске."""
    p = store.create({"title": "Утро", "songs": [song("Раз", "а", "б", "в", "г")]})
    with full_disk(store.paths.backups), pytest.raises(OSError):
        store.save(p["id"], {**p, "songs": []}, base_rev=p["rev"])
    assert len(store.get(p["id"])["songs"]) == 1


def test_half_of_an_emoji_does_not_stop_saving(store):
    """Половина эмодзи остаётся, если текст обрезали посередине знака. В UTF-8 её не записать, и презентация не сохранялась."""
    p = store.create({"title": "Свет \ud83d", "songs": [song("Раз \U0001f54a", "а\udc4a")]})
    got = store.get(p["id"])
    assert got["title"] == "Свет \ufffd" and got["songs"][0]["title"] == "Раз \U0001f54a"


def test_leftovers_of_a_power_cut_are_swept_away(store):
    p = store.create(make())
    paths, old = store.paths, time.time() - 3 * 86400
    (paths.audio / "a").mkdir()
    trash = [paths.temp / "ab.upload", paths.projects / f"{p['id']}.json.0a1b2c3d.tmp", paths.assets / "x.png.0a1b2c3d.tmp", paths.audio / "a" / "play.part"]
    fresh = [paths.temp / "идёт сейчас.download", paths.projects / f"{p['id']}.json.99999999.tmp"]
    for f in [*trash, *fresh]:
        f.write_bytes(b"1")
    for f in trash:
        os.utime(f, (old, old))
    foreign = paths.projects / "заметки.txt"
    foreign.write_text("моё", encoding="utf-8")
    os.utime(foreign, (old, old))
    os.utime(paths.projects / f"{p['id']}.json", (old, old))
    sweep(paths)
    assert [f.exists() for f in trash] == [False] * 4
    assert [f.exists() for f in fresh] == [True, True]
    assert foreign.exists() and store.get(p["id"])["title"] == p["title"]


@pytest.mark.parametrize("bad", ["abcdefgh1234\n", "ABCDEFGH1234", None, 5])
def test_only_a_whole_id_is_an_id(store, bad):
    with pytest.raises(NotFound):
        store._file(bad)


def test_version_name_cannot_leave_the_folder(store):
    p = store.create(make())
    for name in ("../../projects/x.json", "20261227-101500-000001.json\n", "", "a.json"):
        with pytest.raises(NotFound):
            store.read_version(p["id"], name)
