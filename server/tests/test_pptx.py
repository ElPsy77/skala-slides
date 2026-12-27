import io
import re
import struct
import zipfile

import pytest
from pptx import Presentation
from pptx.util import Pt

from skala.config import RESOURCES
from skala.pptx_export import build_pptx
from skala.pptx_fonts import eot
from skala.pptx_import import ImportFailed, read_pptx

ROCK = [
    {"t": "rect", "x": 0, "y": 0, "w": 1920, "h": 1080, "fill": "#090908"},
    {"t": "image", "src": "builtin:rock", "x": 0, "y": 0, "w": 1920, "h": 1080},
]
LOGO = {"t": "logo", "name": "wordmark-caption-milk", "x": 703, "y": 475, "w": 513, "h": 145}
HILL = {"t": "poly", "points": [[0, 900], [600, 780], [1920, 940], [1920, 1080], [0, 1080]], "fill": "#34221A"}


def lyrics(*lines, **kw):
    return {
        "t": "text",
        "role": "lyrics",
        "x": 96,
        "y": 175,
        "w": 1728,
        "h": 700,
        "lines": list(lines),
        "font": "Arial",
        "size": 76,
        "bold": True,
        "color": "#F5F1E8",
        "align": "center",
        "anchor": "middle",
        "lineHeight": 108,
        **kw,
    }


def deck(**kw):
    return {
        "title": "Воскресенье",
        "width": 1920,
        "height": 1080,
        "transition": {"kind": "none", "ms": 0},
        "slides": [
            {"back": [*ROCK, LOGO], "front": [], "notes": "", "section": "Рассвет"},
            {"back": ROCK, "front": [lyrics("Утро встаёт!", "Свет разливается вдаль")], "notes": "1 куплет 1/2"},
            {"back": ROCK, "front": [lyrics("Сен & мен <бірге>")], "notes": "Припев"},
            {"back": ROCK, "front": [lyrics("Третий")], "notes": "Мост", "section": "Вторая"},
        ],
        "project": {"format": "skala-slides", "title": "Воскресенье", "songs": [{"title": "Рассвет"}]},
        **kw,
    }


def make(d=None):
    return build_pptx(d or deck(), RESOURCES, lambda asset: None)


def opened(data):
    return Presentation(io.BytesIO(data))


def lines_of(slide):
    return [p.text for s in slide.placeholders for p in s.text_frame.paragraphs]


def test_every_line_is_an_editable_paragraph_with_the_part_name_in_notes():
    p = opened(make())
    assert (p.slide_width, p.slide_height) == (18288000, 10287000)
    assert [lines_of(s) for s in p.slides] == [
        [],
        ["Утро встаёт!", "Свет разливается вдаль"],
        ["Сен & мен <бірге>"],
        ["Третий"],
    ]
    assert p.slides[1].notes_slide.notes_text_frame.text == "1 куплет 1/2"
    assert not p.slides[0].has_notes_slide


def test_look_matches_the_sample_presentation():
    layout = opened(make()).slides[1].slide_layout
    xml = layout.part.blob.decode()
    title = re.search(r"<p:sp>.*?type=\"title\".*?</p:sp>", xml, re.S).group(0)
    assert 'sz="5700"' in title and 'b="1"' in title
    assert 'algn="ctr"' in title and 'val="F5F1E8"' in title
    assert '<a:spcPts val="8100"/>' in title and 'typeface="Arial"' in title
    assert 'anchor="ctr"' in title and 'lIns="0"' in title
    assert f'<a:off x="{96 * 9525}" y="{175 * 9525}"/>' in title


def test_background_is_shared_so_the_file_stays_small():
    data = make()
    p = opened(data)
    assert p.slides[1].slide_layout.name == p.slides[3].slide_layout.name
    assert p.slides[0].slide_layout.name != p.slides[1].slide_layout.name
    names = zipfile.ZipFile(io.BytesIO(data)).namelist()
    assert len([n for n in names if n.startswith("ppt/media/") and "image" in n and n.endswith((".png", ".jpg"))]) == 2


def test_no_two_parts_share_a_name():
    """Две картинки с одним именем PowerPoint показывает как одну и ту же."""
    names = zipfile.ZipFile(io.BytesIO(make())).namelist()
    assert sorted(names) == sorted(set(names))


def test_slide_with_its_own_style_gets_its_own_layout():
    d = deck()
    d["slides"][3]["front"] = [lyrics("Крупнее", size=96, lineHeight=130)]
    p = opened(make(d))
    assert p.slides[3].slide_layout.name != p.slides[2].slide_layout.name
    assert 'sz="7200"' in p.slides[3].slide_layout.part.blob.decode()


def test_mountains_stay_editable_shapes():
    d = deck()
    d["slides"][1]["back"] = [ROCK[0], HILL]
    xml = opened(make(d)).slides[1].slide_layout.part.blob.decode()
    assert "<a:custGeom>" in xml and 'val="34221A"' in xml
    assert f'<a:pt x="{600 * 9525}" y="0"/>' in xml  # вершина горы внутри своей рамки


def test_logo_is_a_picture_with_original_proportions():
    p = opened(make())
    pics = [s for s in p.slides[0].slide_layout.shapes if s.shape_type == 13]
    logo = pics[-1]
    assert logo.width / logo.height == pytest.approx(1376 / 388, rel=0.01)
    assert logo._element.xpath("./p:nvPicPr/p:cNvPr/@descr") == ["Логотип «Скала»"]


def test_missing_on_other_computers_fonts_travel_with_the_file():
    d = deck()
    d["slides"][1]["front"] = [lyrics("Крупно", font="Montserrat")]
    z = zipfile.ZipFile(io.BytesIO(make(d)))
    xml = z.read("ppt/presentation.xml").decode()
    assert '<p:font typeface="Montserrat"' in xml and "<p:bold r:id=" in xml
    fonts = [n for n in z.namelist() if n.endswith(".fntdata")]
    assert len(fonts) == 2
    for n in fonts:
        b = z.read(n)
        total, size, version, flags = struct.unpack_from("<IIII", b)
        assert total == len(b) and version == 0x00020002 and flags == 0
        assert b[34:36] == b"\x4c\x50" and b[total - size : total - size + 4] == b"\x00\x01\x00\x00"


def test_font_container_follows_the_format_powerpoint_checks():
    """С нулевой контрольной суммой корневой строки PowerPoint молча отбрасывает шрифт."""
    b = eot((RESOURCES / "fonts" / "GolosText-Bold.ttf").read_bytes())
    o, names = 80, []
    for _ in range(4):
        pad, n = struct.unpack_from("<HH", b, o)
        names.append(b[o + 4 : o + 4 + n].decode("utf-16-le"))
        assert pad == 0
        o += 4 + n
    assert names[0] == "Golos Text" and names[1] == "Bold" and names[3] == "Golos Text Bold"
    root = struct.unpack_from("<HH", b, o)
    checksum, eudc_page, pad6, signature, eudc_flags, eudc_size = struct.unpack_from("<IIHHII", b, o + 4)
    assert root == (0, 0) and checksum == 0x50475342
    assert (eudc_page, pad6, signature, eudc_flags, eudc_size) == (0, 0, 0, 0, 0)
    assert b[o + 24 : o + 28] == b"\x00\x01\x00\x00"


def test_arial_is_not_embedded():
    assert b"embeddedFontLst" not in zipfile.ZipFile(io.BytesIO(make())).read("ppt/presentation.xml")


@pytest.mark.parametrize("kind, tag", [("fade", "<p:fade/>"), ("black", '<p:fade thruBlk="1"/>')])
def test_transitions(kind, tag):
    z = zipfile.ZipFile(io.BytesIO(make(deck(transition={"kind": kind, "ms": 400}))))
    xml = z.read("ppt/slides/slide2.xml").decode()
    assert xml.count(tag) == 2  # для новых версий PowerPoint и запасной вариант для старых
    assert 'p14:dur="400"' in xml and 'Requires="p14"' in xml
    plain = zipfile.ZipFile(io.BytesIO(make()))
    assert "<p:transition" not in plain.read("ppt/slides/slide2.xml").decode()


def test_songs_become_sections():
    xml = zipfile.ZipFile(io.BytesIO(make())).read("ppt/presentation.xml").decode()
    assert re.findall(r'<p14:section name="([^"]+)"', xml) == ["Рассвет", "Вторая"]
    assert [len(re.findall("<p14:sldId ", s)) for s in xml.split("<p14:section ")[1:]] == [3, 1]


def save(tmp_path, data):
    f = tmp_path / "файл.pptx"
    f.write_bytes(data)
    return f


def test_exported_project_comes_back_without_losses(tmp_path):
    r = read_pptx(save(tmp_path, make()))
    assert r["project"] == deck()["project"] and r["edited"] is False
    assert [s["lines"] for s in r["slides"]][1] == ["Утро встаёт!", "Свет разливается вдаль"]
    assert [s["section"] for s in r["slides"]] == ["Рассвет", "Рассвет", "Рассвет", "Вторая"]


def test_changes_made_in_powerpoint_are_noticed(tmp_path):
    p = opened(make())
    p.slides[2].placeholders[0].text_frame.paragraphs[0].runs[0].text = "Исправлено"
    f = tmp_path / "правка.pptx"
    p.save(f)
    r = read_pptx(f)
    assert r["edited"] is True and r["project"] is not None
    assert r["slides"][2]["lines"] == ["Исправлено"]


def foreign(tmp_path):
    """Как образец: каждая строка отдельной надписью, часть песни в заметках."""
    p = Presentation()
    blank = p.slide_layouts[6]
    p.slides.add_slide(blank)
    s = p.slides.add_slide(blank)
    for top, text in [(300, "Вторая строка"), (200, "Первая строка,"), (400, "Третья\vчетвёртая")]:
        tf = s.shapes.add_textbox(Pt(50), Pt(top), Pt(600), Pt(60)).text_frame
        tf.text = text
        tf.paragraphs[0].runs[0].font.size = Pt(40)
    small = s.shapes.add_textbox(Pt(50), Pt(500), Pt(600), Pt(20)).text_frame
    small.text = "Название песни 1 / 6"
    small.paragraphs[0].runs[0].font.size = Pt(12)
    s.notes_slide.notes_text_frame.text = "1 куплет 1/2"
    f = tmp_path / "чужая.pptx"
    p.core_properties.title = ""
    p.save(f)
    return f


def test_several_songs_go_into_one_file_in_their_order(tmp_path):
    """Три песни, две с одним названием, у средней свой вид. Порядок слайдов и границы песен после чтения те же."""
    song = [("Песня рассвета", ["Раз", "Два"]), ("Песня рассвета", ["Три"]), ("Дорога домой", ["Четыре", "Пять"])]
    slides = [
        {"back": ROCK, "front": [lyrics(line, size=90 if n == 1 else 76)], "notes": "1 куплет", **({"section": title} if i == 0 else {})}
        for n, (title, lines) in enumerate(song)
        for i, line in enumerate(lines)
    ]
    data = make(deck(slides=slides))
    r = read_pptx(save(tmp_path, data))
    assert [(s["group"], s["section"], s["lines"][0]) for s in r["slides"]] == [
        (0, "Песня рассвета", "Раз"), (0, "Песня рассвета", "Два"), (1, "Песня рассвета", "Три"), (2, "Дорога домой", "Четыре"), (2, "Дорога домой", "Пять"),
    ]  # fmt: skip
    looks = [s.slide_layout.name for s in opened(data).slides]
    assert looks[0] == looks[1] == looks[3] == looks[4] != looks[2]


def test_odd_spaces_are_not_a_change_made_in_powerpoint(tmp_path):
    """Текст с сайта приносит неразрывные и двойные пробелы. Из-за них нетронутый файл открывался как исправленный
    в PowerPoint: порядок частей, записи и вид отдельных слайдов терялись."""
    slides = [{"back": ROCK, "front": [lyrics("Утро\u00a0встаёт  над", "горой ")], "notes": "Припев"}, {"back": ROCK, "front": [], "notes": "Проигрыш"}]
    r = read_pptx(save(tmp_path, make(deck(slides=slides))))
    assert r["edited"] is False


def test_half_of_an_emoji_does_not_break_the_file(tmp_path):
    """Текст обрезали посередине значка: осталась половина знака, которую нельзя записать в файл."""
    half = "Радость \ud83d"
    slides = [{"back": ROCK, "front": [lyrics(half)], "notes": half, "section": half}]
    r = read_pptx(save(tmp_path, make(deck(title=half, slides=slides, project={"title": half}))))
    assert r["slides"][0]["lines"] == ["Радость"] and r["edited"] is False
    assert r["project"]["title"].startswith("Радость")


def test_foreign_deck_with_a_box_per_line(tmp_path):
    r = read_pptx(foreign(tmp_path))
    assert r["project"] is None
    assert r["slides"][0]["lines"] == []
    assert r["slides"][1]["lines"] == ["Первая строка,", "Вторая строка", "Третья", "четвёртая"]
    assert r["slides"][1]["notes"] == "1 куплет 1/2"


@pytest.mark.parametrize("data", [b"", b"PK\x03\x04broken", b"\xd0\xcf\x11\xe0old ppt"])
def test_not_a_presentation_is_explained(tmp_path, data):
    with pytest.raises(ImportFailed) as e:
        read_pptx(save(tmp_path, data))
    assert "PPTX" in str(e.value)


def test_archive_bomb_is_refused(tmp_path):
    f = tmp_path / "бомба.pptx"
    with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("ppt/presentation.xml", b"0" * 80_000_000)
    with pytest.raises(ImportFailed):
        read_pptx(f)




def test_glow_fades_out_inside_its_circle(tmp_path):
    """Круговой градиент PowerPoint доходит до углов квадрата, а не до края круга: иначе у ореола видна кромка."""
    glow = {"t": "glow", "x": 100, "y": 100, "w": 400, "h": 400, "stops": [{"at": 0, "color": "#FF8A3D", "opacity": 0.4}, {"at": 1, "color": "#FF8A3D", "opacity": 0}]}
    data = build_pptx({"title": "x", "width": 1920, "height": 1080, "slides": [{"back": [glow], "front": [], "notes": ""}], "project": {}}, RESOURCES, lambda _a: None)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        xml = "".join(z.read(n).decode() for n in z.namelist() if n.startswith("ppt/slideLayouts/") and n.endswith(".xml"))
    stops = re.findall(r'<a:gs pos="(\d+)">', xml)
    assert stops == ["0", "70711"]
