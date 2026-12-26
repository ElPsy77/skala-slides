/** Чем одна версия презентации отличается от другой: строки, которых во второй нет. */
import { normalize } from "./text";
import type { Project } from "./types";

const lines = (p: Project) => p.songs.flatMap((s) => s.parts.flatMap((q) => q.slides.flatMap((x) => x.lines))).filter((l) => l.trim());

export function onlyHere(a: Project, b: Project): string[] {
  const known = new Set(lines(b).map(normalize));
  return [...new Set(lines(a).filter((l) => !known.has(normalize(l))))];
}
