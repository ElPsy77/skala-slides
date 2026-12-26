"""Файл проекта .skala: сама презентация и её картинки в одном архиве."""

from __future__ import annotations

import io
import json
import re
import zipfile
from pathlib import Path
from typing import Any

from .config import MAX_IMPORT_BYTES
from .pictures import Pictures
from .pptx_import import ImportFailed

_MAX_JSON = 40 * 1024 * 1024
_BROKEN = "Файл проекта повреждён или создан в другой программе."


def _strings(node: Any):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for v in node.values():
            yield from _strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from _strings(v)


def pack(project: dict[str, Any], pictures: Pictures) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("project.json", json.dumps({"format": "skala-slides", **project}, ensure_ascii=False, indent=1))
        for f in sorted({p for s in _strings(project) if (p := pictures.path(s))}):
            z.write(f, f"assets/{f.name}", zipfile.ZIP_STORED)
    return out.getvalue()


def read_json(data: bytes) -> dict[str, Any]:
    try:
        project = json.loads(data.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        raise ImportFailed(_BROKEN) from None
    if not isinstance(project, dict) or project.get("format") != "skala-slides":
        raise ImportFailed(_BROKEN)
    return project


def unpack(path: Path, pictures: Pictures) -> dict[str, Any]:
    try:
        with zipfile.ZipFile(path) as z:
            infos = {i.filename: i for i in z.infolist()}
            if "project.json" not in infos or infos["project.json"].file_size > _MAX_JSON:
                raise ImportFailed(_BROKEN)
            if sum(i.file_size for i in infos.values()) > MAX_IMPORT_BYTES * 2:
                raise ImportFailed("Файл проекта слишком большой.")
            project = read_json(z.read("project.json"))
            for name, info in infos.items():
                m = re.fullmatch(r"assets/([0-9a-f]{24}\.(?:jpg|png))", name)
                if m:
                    pictures.adopt(m.group(1), z.read(info))
            return project
    except (zipfile.BadZipFile, zipfile.LargeZipFile, NotImplementedError, RuntimeError, OSError):
        raise ImportFailed(_BROKEN) from None
