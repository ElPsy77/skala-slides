"""Документы не должны врать о файлах: каждая ссылка ведёт на место, каждый названный файл существует."""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
_SKIP = {"node_modules", "dist", "target", "venv", ".git"}
DOCS = sorted(f for f in ROOT.rglob("*.md") if not _SKIP & set(f.relative_to(ROOT).parts))
_TOP = r"(?:server|web|desktop|docs|scripts|deploy|site|\.github|\.claude)"


def anchors(doc: Path) -> set[str]:
    """Имена заголовков так, как их составляет GitHub."""
    text = re.sub(r"```.*?```", "", doc.read_text(encoding="utf-8"), flags=re.S)
    heads = [re.sub(r"\[([^]]+)\]\([^)]*\)|[`*]", r"\1", h) for h in re.findall(r"^#{1,6} +(.+?)\s*$", text, re.M)]
    return {re.sub(r"[^\w\- ]", "", h.lower()).replace(" ", "-") for h in heads}


@pytest.mark.parametrize("doc", DOCS, ids=lambda f: str(f.relative_to(ROOT)))
def test_links_inside_the_repository_lead_somewhere(doc):
    text = re.sub(r"```.*?```", "", doc.read_text(encoding="utf-8"), flags=re.S)
    links = re.findall(r"\]\(([^)\s]+)\)", text) + re.findall(r"(?:src|href)=\"([^\"]+)\"", text)
    broken = []
    for link in links:
        path, _, mark = link.partition("#")
        path = path.partition("?")[0]
        if re.match(r"[a-z]+:", path):
            continue
        target = (doc.parent / path).resolve() if path else doc
        if not target.exists() or (mark and target.suffix == ".md" and mark not in anchors(target)):
            broken.append(link)
    assert broken == []


def test_video_link_downloads_the_file_and_names_its_real_size():
    """Страницу такого большого файла GitHub не показывает: «can't show files that are this big». Человек увидел бы тупик."""
    size = (ROOT / "site/public/videos/tutorial.mp4").stat().st_size
    lines = [line for doc in DOCS for line in doc.read_text(encoding="utf-8").splitlines() if re.search(r"\]\([^)]*tutorial\.mp4", line)]
    assert lines
    assert [x for x in lines if "tutorial.mp4?raw=true)" not in x or f"{round(size / 1e6)} МБ" not in x] == []


def test_author_is_named_in_the_words_the_owner_asked_for():
    """Дословно: «Создатель проекта — ElPsy77»."""
    pages = [*DOCS, *(ROOT / "site/src").rglob("*.mjs"), ROOT / "site/video/record.mjs", ROOT / "web/src/ui/Settings.tsx"]
    named = [(f.relative_to(ROOT).as_posix(), line.strip()) for f in pages for line in f.read_text(encoding="utf-8").splitlines() if "Создатель проекта" in line]
    assert len({f for f, _ in named}) >= 12
    assert [x for x in named if re.search("Создатель проекта(?! — )", x[1])] == []


@pytest.mark.parametrize("name", ["AGENTS.md", "docs/architecture.md", "docs/ROADMAP.md", "docs/desktop.md", "docs/audits/storage-audit.md"])
def test_files_named_in_documents_exist(name):
    text = (ROOT / name).read_text(encoding="utf-8")
    named = set(re.findall(rf"`({_TOP}/[\w./*-]+)`", text))
    assert [p for p in named if not any(ROOT.glob(p.rstrip("/")))] == []


def test_every_todo_leads_to_its_section_of_the_roadmap():
    """Заметка «потом» без адреса забывается. Каждая ведёт в раздел ROADMAP.md, и на один раздел отвечает одна заметка."""
    roadmap = (ROOT / "docs/ROADMAP.md").read_text(encoding="utf-8")
    sections = set(re.findall(r"^#{2,3} (\d+(?:\.\d+)?)\. ", roadmap, re.M))
    code = [f for top in ("server/skala", "web/src", "desktop") for f in (ROOT / top).rglob("*") if f.suffix in {".py", ".ts", ".tsx", ".rs", ".nsi"} and not _SKIP & set(f.parts)]
    found = [(f.name, line) for f in code for line in f.read_text(encoding="utf-8-sig").splitlines() if "TODO" in line]
    named = [re.findall(r"docs/ROADMAP\.md, раздел[ы]? ([\d.]+\d|\d)(?: и ([\d.]+\d|\d))?", line) for _, line in found]
    assert [x for x, n in zip(found, named) if not n] == []
    numbers = [n for hits in named for hit in hits for n in hit if n]
    assert set(numbers) <= sections and len(numbers) == len(set(numbers))
    assert len(numbers) >= 5
