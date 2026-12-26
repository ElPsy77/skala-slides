"""Презентация PowerPoint из описания слайдов, которое рассчитал редактор.

Фон, горы и логотип живут в макетах, на самих слайдах остаётся только текст:
в PowerPoint его удобно править, а случайно сдвинуть фон нельзя."""

from __future__ import annotations

import base64
import io
import json
import re
import uuid
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape, quoteattr

from lxml import etree
from pptx import Presentation
from pptx.opc.package import Part
from pptx.opc.packuri import PackURI
from pptx.oxml import parse_xml
from pptx.parts.slide import SlideLayoutPart
from pptx.util import Emu

from .pptx_fonts import eot, font_files

PX = 9525  # EMU в одном пикселе кадра 1920×1080, как в образце
PROJECT_NS = "urn:skala-slides:project:1"

_A = "http://schemas.openxmlformats.org/drawingml/2006/main"
_P = "http://schemas.openxmlformats.org/presentationml/2006/main"
_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_NS = f'xmlns:a="{_A}" xmlns:p="{_P}" xmlns:r="{_R}"'
_RT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"

AssetPath = Callable[[str], Path | None]


def emu(px: float) -> int:
    return round(px * PX)


def points(px: float) -> int:
    """Пиксели кадра в сотые доли пункта."""
    return round(px * 0.75 * 100)


def _color(value: str, opacity: float = 1.0) -> str:
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", value or "")
    rgb = (m.group(1) if m else "000000").upper()
    if opacity >= 0.999:
        return f'<a:srgbClr val="{rgb}"/>'
    return f'<a:srgbClr val="{rgb}"><a:alpha val="{round(max(0, opacity) * 100000)}"/></a:srgbClr>'


def _xfrm(p: dict[str, Any], tag: str = "a:xfrm") -> str:
    return (
        f'<{tag}><a:off x="{emu(p["x"])}" y="{emu(p["y"])}"/>'
        f'<a:ext cx="{emu(p["w"])}" cy="{emu(p["h"])}"/></{tag}>'
    )


class _Shapes:
    """Переводит примитивы кадра в фигуры PowerPoint внутри одного макета или слайда."""

    def __init__(self, part: Any, resources: Path, asset_path: AssetPath):
        self.part, self.resources, self.asset_path = part, resources, asset_path
        self.next_id = 2

    def _head(self, kind: str, name: str, extra: str = "", descr: str = "") -> str:
        i, self.next_id = self.next_id, self.next_id + 1
        d = f" descr={quoteattr(descr)}" if descr else ""
        decor = (
            ""
            if descr or kind != "p:nvPicPr"
            else '<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative '
            'xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>'
        )
        c = f"<p:cNvPr id=\"{i}\" name={quoteattr(name)}{d}>{decor}</p:cNvPr>"
        return f"<{kind}>{c}{extra}</{kind}>"

    def _shape(self, name: str, p: dict, geometry: str, fill: str) -> str:
        return (
            f"<p:sp>{self._head('p:nvSpPr', name, '<p:cNvSpPr/><p:nvPr userDrawn=\"1\"/>')}"
            f"<p:spPr>{_xfrm(p)}{geometry}{fill}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>"
        )

    def draw(self, p: dict[str, Any]) -> str:
        return getattr(self, f"_{p['t']}")(p)

    def _rect(self, p):
        g = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        return self._shape(p.get("name", "Фон"), p, g, f"<a:solidFill>{_color(p['fill'], p.get('opacity', 1))}</a:solidFill>")

    def _ellipse(self, p):
        g = '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
        return self._shape(p.get("name", "Солнце"), p, g, f"<a:solidFill>{_color(p['fill'], p.get('opacity', 1))}</a:solidFill>")

    def _gradient(self, p):
        stops = "".join(
            f'<a:gs pos="{round(s["at"] * 100000)}">{_color(s["color"], s.get("opacity", 1))}</a:gs>' for s in p["stops"]
        )
        g = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        fill = f'<a:gradFill rotWithShape="1"><a:gsLst>{stops}</a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>'
        return self._shape(p.get("name", "Небо"), p, g, fill)

    def _glow(self, p):
        # Градиент тянется до углов квадрата, а круг кончается на 1/√2 этого пути.
        stops = "".join(
            f'<a:gs pos="{round(s["at"] * 70710.678)}">{_color(s["color"], s.get("opacity", 1))}</a:gs>' for s in p["stops"]
        )
        g = '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
        fill = (
            f'<a:gradFill rotWithShape="1"><a:gsLst>{stops}</a:gsLst><a:path path="circle">'
            '<a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>'
        )
        return self._shape(p.get("name", "Ореол"), p, g, fill)

    def _poly(self, p):
        xs, ys = [q[0] for q in p["points"]], [q[1] for q in p["points"]]
        box = {"x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys)}
        dots = [(emu(x - box["x"]), emu(y - box["y"])) for x, y in p["points"]]
        path = "".join(
            f'<a:{"moveTo" if i == 0 else "lnTo"}><a:pt x="{x}" y="{y}"/></a:{"moveTo" if i == 0 else "lnTo"}>'
            for i, (x, y) in enumerate(dots)
        )
        g = (
            "<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>"
            '<a:rect l="0" t="0" r="r" b="b"/>'
            f'<a:pathLst><a:path w="{emu(box["w"])}" h="{emu(box["h"])}">{path}<a:close/></a:path></a:pathLst></a:custGeom>'
        )
        return self._shape(p.get("name", "Горы"), box, g, f"<a:solidFill>{_color(p['fill'], p.get('opacity', 1))}</a:solidFill>")

    def _picture(self, p, file: Path, name: str, descr: str = "", svg: Path | None = None, crop: str = "") -> str:
        _, rid = self.part.get_or_add_image_part(str(file))
        ext = ""
        if svg is not None:
            ext = (
                '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip '
                'xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" '
                f'r:embed="{self._svg(svg)}"/></a:ext></a:extLst>'
            )
        alpha = p.get("opacity", 1)
        fade = f'<a:alphaModFix amt="{round(alpha * 100000)}"/>' if alpha < 0.999 else ""
        locks = '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr userDrawn="1"/>'
        return (
            f"<p:pic>{self._head('p:nvPicPr', name, locks, descr)}"
            f'<p:blipFill><a:blip r:embed="{rid}">{fade}{ext}</a:blip>{crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>'
            f'<p:spPr>{_xfrm(p)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
        )

    def _svg(self, file: Path) -> str:
        package = self.part.package
        name = PackURI(f"/ppt/media/{file.stem}.svg")
        for part in package.iter_parts():
            if part.partname == name:
                return self.part.relate_to(part, _RT + "image")
        return self.part.relate_to(Part(name, "image/svg+xml", package, file.read_bytes()), _RT + "image")

    def _image(self, p):
        kind, _, key = p["src"].partition(":")
        file = self.resources / "backgrounds" / f"{key}.png" if kind == "builtin" else self.asset_path(key)
        if file is None or not file.is_file():
            return ""  # картинку удалили: остаётся сплошной цвет под ней
        crop = ""
        if p.get("fit") == "cover":
            from PIL import Image

            with Image.open(file) as im:
                have, need = im.width / im.height, p["w"] / p["h"]
            if have > need:
                side = round((1 - need / have) / 2 * 100000)
                crop = f'<a:srcRect l="{side}" r="{side}"/>'
            elif have < need:
                side = round((1 - have / need) / 2 * 100000)
                crop = f'<a:srcRect t="{side}" b="{side}"/>'
        return self._picture(p, file, "Фон", crop=crop)

    def _logo(self, p):
        base = self.resources / "brand" / p["name"]
        return self._picture(p, base.with_suffix(".png"), "Логотип", "Логотип «Скала»", base.with_suffix(".svg"))

    # --- текст -----------------------------------------------------------
    def placeholder(self, p: dict[str, Any], prompt: str) -> str:
        ph = '<p:ph type="title"/>' if p["role"] == "lyrics" else '<p:ph type="body" sz="quarter" idx="11"/>'
        name = "Текст песни" if p["role"] == "lyrics" else "Подпись"
        anchor = {"top": "t", "middle": "ctr", "bottom": "b"}[p.get("anchor", "middle")]
        locks = '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
        return (
            f"<p:sp>{self._head('p:nvSpPr', name, f'{locks}<p:nvPr>{ph}</p:nvPr>')}"
            f'<p:spPr>{_xfrm(p)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
            f'<p:txBody><a:bodyPr vert="horz" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="{anchor}"><a:noAutofit/></a:bodyPr>'
            f"<a:lstStyle><a:lvl1pPr {self._paragraph(p)}</a:lvl1pPr></a:lstStyle>"
            f'<a:p><a:r><a:rPr lang="ru-RU"/><a:t>{escape(prompt)}</a:t></a:r></a:p></p:txBody></p:sp>'
        )

    @staticmethod
    def _paragraph(p: dict[str, Any]) -> str:
        align = {"left": "l", "center": "ctr", "right": "r"}[p.get("align", "center")]
        tracking = f' spc="{points(p["tracking"])}"' if p.get("tracking") else ""
        shadow = ""
        if p.get("shadow"):
            shadow = (
                '<a:effectLst><a:outerShdw blurRad="152400" dist="19050" dir="5400000" algn="ctr" rotWithShape="0">'
                f"{_color('#000000', 0.75)}</a:outerShdw></a:effectLst>"
            )
        face = quoteattr(p["font"])
        return (
            f'marL="0" indent="0" algn="{align}">'
            f'<a:lnSpc><a:spcPts val="{points(p["lineHeight"])}"/></a:lnSpc>'
            '<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/>'
            f'<a:defRPr sz="{points(p["size"])}" b="{int(bool(p.get("bold")))}" i="0" kern="0"{tracking}>'
            f"<a:solidFill>{_color(p['color'], p.get('opacity', 1))}</a:solidFill>{shadow}"
            f"<a:latin typeface={face}/><a:ea typeface={face}/><a:cs typeface={face}/></a:defRPr>"
        )


def _text_shape(p: dict[str, Any], shape_id: int, language: str) -> str:
    lyrics = p["role"] == "lyrics"
    ph = '<p:ph type="title"/>' if lyrics else '<p:ph type="body" sz="quarter" idx="11"/>'
    rows = "".join(
        f'<a:p><a:r><a:rPr lang="{language}" dirty="0"/><a:t>{escape(_clean(line))}</a:t></a:r></a:p>'
        if line.strip()
        else f'<a:p><a:endParaRPr lang="{language}" dirty="0"/></a:p>'
        for line in p["lines"] or [""]
    )
    return (
        f'<p:sp {_NS}><p:nvSpPr><p:cNvPr id="{shape_id}" name="{"Текст песни" if lyrics else "Подпись"}"/>'
        f'<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr>'
        f"<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{rows}</p:txBody></p:sp>"
    )


def _clean(text: str) -> str:
    """Управляющие символы недопустимы в XML и ломают файл."""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)


_MASTER = f"""<p:sldMaster {_NS}><p:cSld><p:bg><p:bgPr><a:solidFill>{{bg}}</a:solidFill><a:effectLst/></p:bgPr></p:bg>
<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
{{title}}{{body}}</p:spTree></p:cSld>
<p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst/>
<p:txStyles><p:titleStyle><a:lvl1pPr {{title_style}}</a:lvl1pPr></p:titleStyle>
<p:bodyStyle><a:lvl1pPr {{body_style}}</a:lvl1pPr></p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>"""

_LAYOUT = (
    f'<p:sldLayout {_NS} preserve="1" userDrawn="1"><p:cSld name={{name}}>'
    "<p:bg><p:bgPr><a:solidFill>{bg}</a:solidFill><a:effectLst/></p:bgPr></p:bg>"
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    "{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
)

_PLAIN = {
    "role": "lyrics",
    "x": 96,
    "y": 175,
    "w": 1728,
    "h": 700,
    "font": "Arial",
    "size": 76,
    "bold": True,
    "color": "#F5F1E8",
    "align": "center",
    "anchor": "middle",
    "lineHeight": 108,
}
_PLAIN_CAPTION = {**_PLAIN, "role": "caption", "y": 980, "h": 40, "size": 22, "bold": False, "lineHeight": 28}


def _template() -> Any:
    """Пустая заготовка python-pptx без чужих макетов и картинки предпросмотра."""
    prs = Presentation()
    master = prs.slide_masters[0]
    for layout in list(master.slide_layouts):
        master.slide_layouts.remove(layout)
    package = prs.part.package
    for rid, rel in list(package._rels.items()):
        if rel.reltype.endswith("/thumbnail"):
            package._rels.pop(rid)
    return prs


def _brand_theme(prs: Any) -> None:
    """Цвета и шрифты темы PowerPoint: палитра «Скалы» вместо стандартной."""
    colors = {
        "dk1": "1A1412", "lt1": "FFF6EC", "dk2": "241A16", "lt2": "F2C79B", "accent1": "FF8A3D", "accent2": "F2C79B",
        "accent3": "492C1C", "accent4": "34221A", "accent5": "F5F1E8", "accent6": "090908", "hlink": "FF8A3D", "folHlink": "F2C79B",
    }  # fmt: skip
    for part in prs.part.package.iter_parts():
        if not str(part.partname).startswith("/ppt/theme/"):
            continue
        root = etree.fromstring(part.blob, etree.XMLParser(resolve_entities=False))
        root.set("name", "Скала")
        scheme = root.find(f".//{{{_A}}}clrScheme")
        scheme.set("name", "Скала")
        for tag, rgb in colors.items():
            node = scheme.find(f"{{{_A}}}{tag}")
            node.clear()
            etree.SubElement(node, f"{{{_A}}}srgbClr").set("val", rgb)
        for tag in ("majorFont", "minorFont"):
            root.find(f".//{{{_A}}}{tag}/{{{_A}}}latin").set("typeface", "Arial")
        part._blob = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def _fill_of(back: list[dict]) -> str:
    first = next((p["fill"] for p in back if p["t"] == "rect"), "#000000")
    return _color(first)


class _Layouts:
    def __init__(self, prs: Any, resources: Path, asset_path: AssetPath):
        self.master = prs.slide_masters[0]
        self.resources, self.asset_path = resources, asset_path
        self.made: dict[str, Any] = {}
        self.names: dict[str, int] = {}
        self.ids = 2147483700

    def get(self, slide: dict[str, Any]) -> Any:
        texts = [p for p in slide["front"] if p["t"] == "text"]
        look = [{k: v for k, v in p.items() if k != "lines"} for p in texts]
        key = json.dumps([slide["back"], look], sort_keys=True, ensure_ascii=False)
        if key not in self.made:
            self.made[key] = self._build(slide["back"], texts)
        return self.made[key]

    def _build(self, back: list[dict], texts: list[dict]) -> Any:
        base = "Текст песни" if texts else "Логотип" if any(p["t"] == "logo" for p in back) else "Пустой"
        n = self.names[base] = self.names.get(base, 0) + 1
        package = self.master.part.package
        name = PackURI(f"/ppt/slideLayouts/slideLayout{len(self.made) + 1}.xml")
        xml = _LAYOUT.format(name=quoteattr(base if n == 1 else f"{base} {n}"), bg=_fill_of(back), shapes="")
        part = SlideLayoutPart.load(
            name, "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml", package, xml.encode()
        )
        part.relate_to(self.master.part, _RT + "slideMaster")
        # связь нужна до картинок: имена файлов раздаются только по частям, достижимым из презентации
        rid = self.master.part.relate_to(part, _RT + "slideLayout")
        s = _Shapes(part, self.resources, self.asset_path)
        drawn = [s.draw(p) for p in back]
        drawn += [s.placeholder(p, "Текст песни" if p["role"] == "lyrics" else "Подпись") for p in texts]
        tree = part._element.cSld.spTree
        for x in drawn:
            if x:
                tree.append(parse_xml(_with_ns(x)))
        self.ids += 1
        lst = self.master.part._element.find(f"{{{_P}}}sldLayoutIdLst")
        lst.append(parse_xml(f'<p:sldLayoutId {_NS} id="{self.ids}" r:id="{rid}"/>'))
        return part.slide_layout


def _with_ns(xml: str) -> str:
    return re.sub(r"^<(p:\w+)", rf"<\1 {_NS}", xml, count=1)


def _transition(kind: str, ms: float) -> str | None:
    effect = {"fade": "<p:fade/>", "black": '<p:fade thruBlk="1"/>'}.get(kind)
    if effect is None:
        return None
    speed = "fast" if ms <= 550 else "med" if ms <= 850 else "slow"
    # Точную длительность понимают версии с 2010 года, остальным остаётся «быстро, средне, медленно».
    return (
        f'<mc:AlternateContent {_NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
        f'<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">'
        f'<p:transition spd="{speed}" p14:dur="{round(ms)}">{effect}</p:transition></mc:Choice>'
        f'<mc:Fallback><p:transition spd="{speed}">{effect}</p:transition></mc:Fallback></mc:AlternateContent>'
    )


def _embed_fonts(prs: Any, resources: Path, families: set[str]) -> None:
    items = ""
    n = 0
    for family in sorted(families):
        files = font_files(resources, family)
        if not files:
            continue
        refs = ""
        for style in ("regular", "bold"):
            n += 1
            part = Part(
                PackURI(f"/ppt/fonts/font{n}.fntdata"),
                "application/x-fontdata",
                prs.part.package,
                eot(files[style].read_bytes()),
            )
            refs += f'<p:{style} r:id="{prs.part.relate_to(part, _RT + "font")}"/>'
        items += f"<p:embeddedFont><p:font typeface={quoteattr(family)}/>{refs}</p:embeddedFont>"
    if items:
        root = prs.part._element
        root.set("embedTrueTypeFonts", "1")
        root.set("saveSubsetFonts", "1")
        root.find(f"{{{_P}}}notesSz").addnext(parse_xml(f"<p:embeddedFontLst {_NS}>{items}</p:embeddedFontLst>"))


def _sections(prs: Any, slides: list[dict], ids: list[int]) -> None:
    groups: list[tuple[str, list[int]]] = []
    for s, sid in zip(slides, ids):
        if s.get("section") or not groups:
            groups.append((s.get("section") or "Начало", []))
        groups[-1][1].append(sid)
    if len(groups) < 2 and not any(s.get("section") for s in slides):
        return
    body = "".join(
        f'<p14:section name={quoteattr(_clean(name))} id="{{{str(uuid.uuid4()).upper()}}}"><p14:sldIdLst>'
        + "".join(f'<p14:sldId id="{i}"/>' for i in members)
        + "</p14:sldIdLst></p14:section>"
        for name, members in groups
    )
    root = prs.part._element
    ext = root.find(f"{{{_P}}}extLst")
    if ext is not None:
        root.remove(ext)
    root.append(
        parse_xml(
            f'<p:extLst {_NS}><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}">'
            f'<p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">{body}</p14:sectionLst>'
            "</p:ext></p:extLst>"
        )
    )


def _attach_project(prs: Any, project: dict[str, Any], slides: list[dict]) -> None:
    """Проект внутри файла: при обратной загрузке ничего не теряется."""
    texts = [[_clean(x) for p in s["front"] if p["t"] == "text" and p["role"] == "lyrics" for x in p["lines"]] for s in slides]
    data = json.dumps({"project": project, "texts": texts}, ensure_ascii=False, separators=(",", ":")).encode()
    packed = base64.b64encode(zlib.compress(data, 9)).decode()
    package = prs.part.package
    guid = str(uuid.uuid4()).upper()
    item = Part(
        PackURI("/customXml/item1.xml"),
        "application/xml",
        package,
        f'<?xml version="1.0" encoding="UTF-8"?>\n<skala xmlns="{PROJECT_NS}">{packed}</skala>'.encode(),
    )
    props = Part(
        PackURI("/customXml/itemProps1.xml"),
        "application/vnd.openxmlformats-officedocument.customXmlProperties+xml",
        package,
        (
            '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
            f'<ds:datastoreItem ds:itemID="{{{guid}}}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml">'
            f'<ds:schemaRefs><ds:schemaRef ds:uri="{PROJECT_NS}"/></ds:schemaRefs></ds:datastoreItem>'
        ).encode(),
    )
    item.relate_to(props, _RT + "customXmlProps")
    prs.part.relate_to(item, _RT + "customXml")


def build_pptx(deck: dict[str, Any], resources: Path, asset_path: AssetPath) -> bytes:
    prs = _template()
    prs.slide_width, prs.slide_height = Emu(emu(deck.get("width", 1920))), Emu(emu(deck.get("height", 1080)))
    _brand_theme(prs)

    slides = deck["slides"]
    master = prs.slide_masters[0]
    helper = _Shapes(master.part, resources, asset_path)
    first_text = next((p for s in slides for p in s["front"] if p["t"] == "text" and p["role"] == "lyrics"), _PLAIN)
    xml = _MASTER.format(
        bg=_fill_of(slides[0]["back"] if slides else []),
        title=helper.placeholder({**first_text, "role": "lyrics"}, "Текст песни"),
        body=helper.placeholder(_PLAIN_CAPTION, "Подпись").replace(' sz="quarter" idx="11"', ' idx="1"'),
        title_style=_Shapes._paragraph(first_text),
        body_style=_Shapes._paragraph(_PLAIN_CAPTION),
    )
    master.part._element = parse_xml(xml)
    layouts = _Layouts(prs, resources, asset_path)

    language = deck.get("language", "ru-RU")
    move = _transition(**{"kind": "none", "ms": 0, **(deck.get("transition") or {})})
    ids, families = [], set()
    for s in slides:
        slide = prs.slides.add_slide(layouts.get(s))
        ids.append(slide.slide_id)
        tree = slide._element.cSld.spTree
        for sp in list(slide.shapes):
            tree.remove(sp._element)
        shapes = _Shapes(slide.part, resources, asset_path)
        for p in s["front"]:
            if p["t"] == "text":
                families.add(p["font"])
                tree.append(parse_xml(_text_shape(p, shapes.next_id, language)))
                shapes.next_id += 1
            else:
                tree.append(parse_xml(_with_ns(shapes.draw(p).replace(' userDrawn="1"', ""))))
        if move:
            slide._element.find(f"{{{_P}}}clrMapOvr").addnext(parse_xml(move))
        if s.get("notes"):
            slide.notes_slide.notes_text_frame.text = _clean(s["notes"])

    _embed_fonts(prs, resources, families)
    _sections(prs, slides, ids)
    if deck.get("project") is not None:
        _attach_project(prs, deck["project"], slides)
    cp = prs.core_properties
    cp.title, cp.author, cp.last_modified_by = _clean(deck.get("title", "")), "Скала", "Скала"
    cp.keywords = cp.comments = cp.subject = ""
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()
