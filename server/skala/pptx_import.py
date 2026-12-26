"""Чтение презентаций: своих, со всеми настройками, и чужих, где важен только текст."""

from __future__ import annotations

import base64
import json
import re
import zipfile
import zlib
from pathlib import Path
from typing import Any

from lxml import etree
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.exc import PackageNotFoundError

from .pptx_export import PROJECT_NS

_MAX_UNPACKED = 1200 * 1024 * 1024
_MAX_XML = 40 * 1024 * 1024
_SERVICE = {PP_PLACEHOLDER.DATE, PP_PLACEHOLDER.FOOTER, PP_PLACEHOLDER.SLIDE_NUMBER, PP_PLACEHOLDER.HEADER}
_P14 = "{http://schemas.microsoft.com/office/powerpoint/2010/main}"


class ImportFailed(Exception):
    """Сообщение показывается пользователю как есть."""


def _check(path: Path) -> None:
    try:
        with zipfile.ZipFile(path) as z:
            infos = z.infolist()
            if sum(i.file_size for i in infos) > _MAX_UNPACKED or len(infos) > 20000:
                raise ImportFailed("Презентация слишком большая для загрузки. Уменьшите картинки и сохраните PPTX ещё раз.")
            if any(i.file_size > _MAX_XML for i in infos if i.filename.endswith((".xml", ".rels"))):
                raise ImportFailed("Не удалось прочитать PPTX: файл устроен необычно.")
            if "ppt/presentation.xml" not in z.namelist():
                raise ImportFailed("Это не презентация PPTX.")
    except zipfile.BadZipFile:
        raise ImportFailed(
            "Не удалось открыть файл. Нужна презентация в формате PPTX: старый PPT сначала сохраните из PowerPoint как PPTX."
        ) from None


def _embedded(path: Path) -> dict[str, Any] | None:
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if not re.fullmatch(r"customXml/item\d+\.xml", name):
                continue
            try:
                root = etree.fromstring(z.read(name), etree.XMLParser(resolve_entities=False, huge_tree=True))
                if root.tag != f"{{{PROJECT_NS}}}skala":
                    continue
                d = zlib.decompressobj()
                data = d.decompress(base64.b64decode(root.text or ""), _MAX_XML)
                return json.loads(data)
            except (etree.XMLSyntaxError, zlib.error, ValueError):
                continue
    return None


def _boxes(shapes: Any, dx: float = 0, dy: float = 0):
    for s in shapes:
        if s.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from _boxes(s.shapes, dx, dy)
        elif s.is_placeholder and s.placeholder_format.type in _SERVICE:
            continue
        elif getattr(s, "has_text_frame", False) and s.text_frame.text.strip():
            yield s


def _size(shape: Any) -> float:
    sizes = [r.font.size.pt for p in shape.text_frame.paragraphs for r in p.runs if r.font.size is not None]
    return max(sizes, default=0.0)


def _lines(slide: Any) -> list[str]:
    boxes = []
    for s in _boxes(slide.shapes):
        if s.is_placeholder and s.placeholder_format.idx == 11 and s.name.startswith("Подпись"):
            continue
        rows = [re.sub(r"\s+", " ", x).strip() for p in s.text_frame.paragraphs for x in re.split(r"[\v\n]", p.text)]
        boxes.append({"top": s.top or 0, "left": s.left or 0, "h": s.height or 0, "size": _size(s), "rows": [r for r in rows if r]})
    biggest = max((b["size"] for b in boxes), default=0)
    if biggest:  # мелкие подписи вроде «Название 1 / 6» текстом песни не считаем
        boxes = [b for b in boxes if not b["size"] or b["size"] > biggest * 0.5]
    boxes.sort(key=lambda b: (b["top"], b["left"]))
    out: list[str] = []
    prev = None
    for b in boxes:
        same_row = prev and len(b["rows"]) == len(prev["rows"]) == 1 and abs(b["top"] - prev["top"]) < max(prev["h"], 1) * 0.25
        if same_row:
            out[-1] = f"{out[-1]} {b['rows'][0]}"
        else:
            out.extend(b["rows"])
        prev = b
    return out


def _section_names(prs: Any) -> dict[int, str]:
    names: dict[int, str] = {}
    for section in prs.part._element.iter(f"{_P14}section"):
        for s in section.iter(f"{_P14}sldId"):
            names[int(s.get("id"))] = section.get("name", "")
    return names


def read_pptx(path: Path) -> dict[str, Any]:
    _check(path)
    try:
        prs = Presentation(str(path))
        sections = _section_names(prs)
        slides = []
        for s in prs.slides:
            notes = ""
            if s.has_notes_slide and s.notes_slide.notes_text_frame is not None:
                notes = s.notes_slide.notes_text_frame.text.strip()
            slides.append(
                {
                    "lines": _lines(s),
                    "notes": notes,
                    "section": sections.get(s.slide_id, ""),
                    "hidden": s._element.get("show") == "0",
                }
            )
        title = (prs.core_properties.title or "").strip()
    except (KeyError, ValueError, AttributeError, PackageNotFoundError, etree.XMLSyntaxError) as e:
        raise ImportFailed("Не удалось прочитать PPTX: файл повреждён.") from e
    saved = _embedded(path)
    edited = saved is not None and saved.get("texts") != [s["lines"] for s in slides]
    return {"title": title, "slides": slides, "project": saved.get("project") if saved else None, "edited": edited}
