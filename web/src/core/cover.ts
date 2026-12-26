import { flatten, readProject } from "./project";
import { buildScene, FULL_HD, type Measure, type Scene } from "./scene";

/** Обложка презентации в списке: её первый слайд с текстом, а у пустой — заставка. */
export function coverScene(cover: { lines: string[]; style: unknown } | null, measure: Measure): Scene {
  const lines = cover?.lines ?? [];
  const p = readProject({ style: cover?.style, songs: lines.length ? [{ parts: [{ slides: [{ lines }] }] }] : [], logo: { start: !lines.length, between: false, end: false } });
  p.style.caption = false;
  return buildScene(flatten(p)[0]!, p, FULL_HD, measure);
}
