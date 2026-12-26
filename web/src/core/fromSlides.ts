/** Слайды готовой презентации PPTX обратно в песни: заставки делят песни, заметки называют части. */

import { readLabel } from "./lyrics";
import { newProject, pages, uid } from "./project";
import { findStructure } from "./structure";
import { normalize } from "./text";
import type { Part, PartKind, Project, Song } from "./types";

export interface ReadSlide {
  lines: string[];
  notes: string;
  section: string;
  hidden: boolean;
}

interface Piece {
  kind: PartKind;
  label?: string;
  slides: string[][];
}

const plain = (slides: string[][]) => slides.map((s) => s.map(normalize).join("|")).join("||");

function byNotes(slides: ReadSlide[]): Piece[] {
  const out: Piece[] = [];
  let last = "";
  for (const s of slides) {
    const note = s.notes.split("\n")[0]!.trim();
    const l = note ? readLabel(note) : null;
    const known = l && l.kind !== "skip" && !l.rest;
    const own = known ? l.label : note.slice(0, 60);
    const name = known ? `${l.kind}:${l.label ?? ""}:${l.n ?? ""}:${l.piece?.[1] ?? ""}` : note;
    const goesOn = known && !!l.piece && l.piece[0] > 1 && name === last;
    if (goesOn) out[out.length - 1]!.slides.push(s.lines);
    else out.push({ kind: known ? (l.kind as PartKind) : "other", ...(own && { label: own }), slides: [s.lines] });
    last = name;
  }
  return out;
}

/** Заметок нет: части ищем по повторам, но границы ставим только между слайдами. */
function byRepeats(slides: ReadSlide[]): Piece[] {
  const lines = slides.flatMap((s) => s.lines);
  const starts: number[] = [];
  let at = 0;
  for (const s of slides) {
    starts.push(at);
    at += s.lines.length;
  }
  const out: Piece[] = [];
  const segments = findStructure(lines);
  let from = 0;
  segments.forEach((seg, i) => {
    let to = starts.findIndex((x) => x >= seg.to);
    if (to < 0 || i === segments.length - 1) to = slides.length;
    if (to > from) out.push({ kind: seg.kind, slides: slides.slice(from, to).map((s) => s.lines) });
    from = Math.max(from, to);
  });
  return out;
}

function songOf(slides: ReadSlide[], rules: Pick<Project, "linesPerSlide" | "maxChars">): Song {
  const pieces = slides.some((s) => s.notes.trim()) ? byNotes(slides) : byRepeats(slides);
  const parts: Part[] = [];
  const known = new Map<string, string>();
  const order = pieces.map((p) => {
    const key = `${p.kind}:${p.label ?? ""}:${plain(p.slides)}`;
    let id = known.get(key);
    if (!id) {
      id = uid();
      known.set(key, id);
      const auto = plain(pages(p.slides.flat(), rules)) === plain(p.slides);
      parts.push({ id, kind: p.kind, ...(p.label && { label: p.label }), slides: p.slides.map((lines) => ({ id: uid(), lines })), ...(!auto && { manual: true }) });
    }
    return { id: uid(), part: id };
  });
  return { id: uid(), title: slides.find((s) => s.section)?.section ?? "", parts, order };
}

export function projectFromSlides(title: string, all: ReadSlide[]): Project {
  const p = newProject(title);
  const slides = all.filter((s) => !s.hidden);
  const blank = (s: ReadSlide | undefined) => !!s && !s.lines.some((l) => l.trim());
  const songs: ReadSlide[][] = [];
  slides.forEach((s, i) => {
    if (blank(s)) return;
    const before = slides[i - 1];
    if (!before || blank(before) || before.section !== s.section) songs.push([]);
    songs[songs.length - 1]!.push(s);
  });
  p.songs = songs.map((x) => songOf(x, p));
  const inside = slides.slice(slides.findIndex((s) => !blank(s)), slides.findLastIndex((s) => !blank(s)));
  p.logo = { start: blank(slides[0]), between: inside.some(blank), end: slides.length > 1 && blank(slides[slides.length - 1]) };
  return p;
}
