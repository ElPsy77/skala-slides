"""Каждая чужая часть программы должна быть названа в THIRD_PARTY_NOTICES.md."""

import re
from pathlib import Path

from skala.config import RESOURCES

ROOT = Path(__file__).resolve().parents[2]
NOTICES = (ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8")


def test_every_python_package_is_listed():
    packages = [
        m[1].lower().replace("_", "-")
        for f in (ROOT / "server").glob("requirements*.txt")
        for m in re.finditer(r"^([\w.-]+)==", f.read_text(encoding="utf-8"), re.M)
    ]
    assert len(packages) > 30
    assert [p for p in packages if not re.search(rf"(?<![\w-]){re.escape(p)}(?![\w-])", NOTICES)] == []


def test_every_font_is_listed_and_keeps_its_license():
    folder = RESOURCES / "fonts"
    slugs = {f.stem.split("-")[0] for f in folder.iterdir()}
    assert [s for s in slugs if not (folder / f"{s}-OFL.txt").is_file()] == []
    assert [s for s in slugs if s not in NOTICES.replace(" ", "")] == []


def test_licenses_of_the_interface_libraries_are_shipped():
    shipped = (ROOT / "web" / "dist" / "licenses.md").read_text(encoding="utf-8")
    for name in ("react", "react-dom", "zustand", "immer", "@dnd-kit/core", "lucide-react"):
        assert f"## {name} - " in shipped
