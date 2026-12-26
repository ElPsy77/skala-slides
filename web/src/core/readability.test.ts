import { describe, expect, test } from "vitest";
import { contrast, readableFrom, review } from "./readability";
import { parseLyrics } from "./lyrics";
import { flatten, newProject, songFromDraft } from "./project";
import { FULL_HD, buildScene } from "./scene";
import type { Project } from "./types";

const measure = (t: string, _f: string, size: number) => t.length * size * 0.56;
const check = (text: string, change: (p: Project) => void = () => {}) => {
  const p = newProject();
  p.songs.push(songFromDraft(parseLyrics(text), p));
  change(p);
  const s = flatten(p)[1]!;
  return review(s, p, buildScene(s, p, FULL_HD, measure)).map((x) => x.kind);
};

test("дальность чтения растёт с размером букв и шириной экрана", () => {
  const usual = readableFrom(76, "Arial", 3);
  expect(usual).toBeGreaterThan(15);
  expect(usual).toBeLessThan(25);
  expect(readableFrom(38, "Arial", 3)).toBeCloseTo(usual / 2, 5);
  expect(readableFrom(76, "Arial", 6)).toBeCloseTo(usual * 2, 5);
});
test("контраст по WCAG", () => {
  expect(contrast("#FFFFFF", "#000000")).toBeCloseTo(21, 1);
  expect(contrast("#F5F1E8", "#090908")).toBeGreaterThan(15);
});
describe("замечания к слайду", () => {
  test("обычный слайд чист", () => expect(check("Утро встаёт\nТает моя печаль")).toEqual([]));
  test("слишком много строк", () => expect(check("Раз", (p) => void (p.songs[0]!.parts[0]!.slides[0]!.lines = Array(9).fill("Строка текста")))).toContain("many"));
  test("мелкий текст", () => expect(check("Раз", (p) => void (p.style.size = 36))).toContain("small"));
  test("слабый контраст", () => expect(check("Раз", (p) => void (p.style.color = "#333333"))).toContain("contrast"));
  test("пустой слайд", () => expect(check("Раз", (p) => void (p.songs[0]!.parts[0]!.slides[0]!.lines = [""]))).toEqual(["empty"]));
  test("светлая картинка без затемнения под вопросом", () => {
    expect(check("Раз", (p) => void (p.style.background = { kind: "image", image: "a".repeat(24), color: "#FFFFFF", dim: 0 }))).toContain("contrast");
  });
});
