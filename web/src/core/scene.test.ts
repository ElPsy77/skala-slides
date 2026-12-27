import { describe, expect, test } from "vitest";
import { parseLyrics } from "./lyrics";
import { flatten, newProject, songFromDraft, SUNSET } from "./project";
import { baselines, buildDeck, buildScene, FULL_HD, type Measure, type TextShape, type View } from "./scene";
import type { Project } from "./types";

const measure: Measure = (text, _font, size) => text.length * size * 0.56;
const make = (text: string, change: (p: Project) => void = () => {}) => {
  const p = newProject("Проба");
  p.songs.push(songFromDraft(parseLyrics(text), p));
  change(p);
  return p;
};
const scene = (p: Project, i = 1, view = { width: 1920, height: 1080 }) => buildScene(flatten(p)[i]!, p, view, measure);
const lyric = (s: ReturnType<typeof scene>) => s.front.find((x): x is TextShape => x.t === "text" && x.role === "lyrics")!;

/** Один слайд с такими строками. */
const single = (lines: string[]) => make("Раз", (p) => void (p.songs[0]!.parts[0]!.slides = [{ id: "x", lines }]));
const PHONE: View = { width: 1080, height: 2340 };
const inside = (t: TextShape, v: View) => {
  const b = baselines(t, 0.212);
  const widest = Math.max(...t.lines.map((l) => measure(l, "", t.size, true)));
  return widest <= t.w && t.x >= 0 && t.x + t.w <= v.width && b[0]! - t.size * 0.72 >= 0 && b.at(-1)! + t.size * 0.25 <= v.height;
};

describe("вид образца", () => {
  test("текст стоит там же, где в исходной презентации", () => {
    const t = lyric(scene(make("Утро встаёт\nТает моя печаль")));
    expect(t).toMatchObject({ x: 80, y: 170, w: 1760, h: 700, font: "Arial", size: 76, lineHeight: 108, color: "#F5F1E8", align: "center", anchor: "middle" });
    expect(t.lines).toEqual(["Утро встаёт", "Тает моя печаль"]);
  });
  test("слайд с логотипом", () => {
    const s = scene(make("Раз"), 0);
    expect(s.front).toEqual([]);
    expect(s.back.at(-1)).toMatchObject({ t: "logo", name: "wordmark-caption-milk" });
    expect(s.back.some((x) => x.t === "image" && x.src === "builtin:rock")).toBe(true);
  });
  test("линии текста как в PowerPoint: шаг и центр блока", () => {
    const b = baselines({ y: 170, h: 700, size: 76, lineHeight: 108, anchor: "middle", lines: ["а", "б", "в"] } as TextShape, 0.212);
    expect(b[1]! - b[0]!).toBe(108);
    const height = 0.75 * 108 + 2 * 108 + 0.212 * 76;
    expect(b[0]).toBeCloseTo(520 - height / 2 + 81, 1);
  });
});

describe("помещается всегда", () => {
  test("длинная строка делится на две, а не уезжает за край", () => {
    const s = scene(make("Утро встаёт над спящей горой, и свет разливается вдаль до заката"));
    const t = lyric(s);
    expect(t.lines.length).toBe(2);
    expect(t.size).toBe(76);
    expect(s.fit.wrapped).toBe(true);
  });
  test("много строк уменьшают шрифт, но не ниже предела видимости экрана", () => {
    const s = scene(make(Array.from({ length: 12 }, (_, i) => `Строка номер ${i + 1}`).join("\n"), (p) => {
      p.songs[0]!.parts[0]!.slides = [{ id: "x", lines: Array.from({ length: 12 }, (_, i) => `Строка номер ${i + 1}`) }];
    }));
    const t = lyric(s);
    expect(s.fit.shrunk).toBe(true);
    const b = baselines(t, 0.212);
    expect(b[0]! - t.size * 0.72).toBeGreaterThan(0);
    expect(b.at(-1)! + t.size * 0.25).toBeLessThan(1080);
  });
  test.each([["проектор", FULL_HD], ["телефон", PHONE]])("%s: слово без пробелов не выходит за край и не теряет букв", (_name, view) => {
    const word = "абвгд".repeat(30);
    const t = lyric(scene(single([`Свят ${word} Господь`]), 1, view));
    expect(inside(t, view)).toBe(true);
    expect(t.lines.join("").replaceAll(" ", "")).toBe(`Свят${word}Господь`);
    expect(t.size).toBeGreaterThanOrEqual(24);
  });
  test.each([["проектор", FULL_HD], ["телефон", PHONE]])("%s: шестьдесят строк на слайде остаются в кадре", (_name, view) => {
    const lines = Array.from({ length: 60 }, (_, i) => `строка ${i + 1}`);
    const t = lyric(scene(single(lines), 1, view));
    expect(inside(t, view)).toBe(true);
    expect(t.lines).toEqual(lines);
  });
  test("длинное слово через дефис переносится по дефисам, а не мельчает", () => {
    const word = Array(30).fill("ла").join("-");
    const t = lyric(scene(single([word])));
    expect(t.size).toBe(76);
    expect(t.lines.join("")).toBe(word);
    expect(t.lines.slice(0, -1).every((l) => l.endsWith("-"))).toBe(true);
    expect(inside(t, FULL_HD)).toBe(true);
  });
  test("обычные слова с дефисом не рвутся", () => {
    const t = lyric(scene(single(["Когда-нибудь и где-нибудь мы встретимся с Тобой, Господь"])));
    expect(t.lines.length).toBe(2);
    expect(t.lines.some((l) => l.endsWith("-"))).toBe(false);
  });
  test("высота строки кратна целому пункту, иначе PowerPoint округлит по-своему", () => {
    const t = lyric(scene(make("Раз", (p) => void (p.style.size = 83))));
    expect((t.lineHeight * 0.75) % 1).toBeCloseTo(0, 6);
  });
});

describe("стиль", () => {
  test("заглавные буквы меняют вид, а не текст", () => {
    const p = make("Свят Господь", (x) => void (x.style.uppercase = true));
    expect(lyric(scene(p)).lines).toEqual(["СВЯТ ГОСПОДЬ"]);
    expect(p.songs[0]!.parts[0]!.slides[0]!.lines).toEqual(["Свят Господь"]);
  });
  test("свой вид слайда сильнее общего", () => {
    const p = make("Раз", (x) => void (x.songs[0]!.parts[0]!.slides[0]!.style = { color: "#FF8A3D", align: "left", position: "bottom" }));
    expect(lyric(scene(p))).toMatchObject({ color: "#FF8A3D", align: "left", anchor: "bottom" });
  });
  test("картинка: затемнение поверх неё", () => {
    const s = scene(make("Раз", (x) => void (x.style.background = { kind: "image", image: "a".repeat(24), color: "#000000", dim: 0.4 })));
    expect(s.back.map((x) => x.t)).toEqual(["rect", "image", "rect"]);
    expect(s.back[2]).toMatchObject({ opacity: 0.4 });
  });
  test("на светлом фоне логотип тёмный", () => {
    const s = scene(make("Раз", (x) => void (x.style.background = { kind: "color", color: "#FFFFFF", dim: 0 })), 0);
    expect(s.back.at(-1)).toMatchObject({ name: "wordmark-caption-dark" });
  });
});

describe("«Закат над Скалой»", () => {
  const p = make("Свят\nСвят", (x) => void (x.style = structuredClone(SUNSET)));
  test("на тексте песни горы без солнца, текст выше гор", () => {
    const s = scene(p);
    expect(s.back.filter((x) => x.t === "poly").length).toBeGreaterThanOrEqual(2);
    expect(s.back.some((x) => x.t === "ellipse" || x.t === "glow")).toBe(false);
    const t = lyric(s);
    expect(t.y + t.h).toBeLessThanOrEqual(830);
    expect(t.lines).toEqual(["СВЯТ", "СВЯТ"]);
  });
  test("на титуле солнце и полный логотип", () => {
    const s = scene(p, 0);
    expect(s.back.some((x) => x.t === "ellipse")).toBe(true);
    expect(s.back.at(-1)).toMatchObject({ t: "logo", name: "wordmark-caption-milk" });
  });
  test("подпись с названием песни и номером", () => {
    const q = structuredClone(p);
    q.style.caption = true;
    q.songs[0]!.title = "Песня рассвета";
    const c = scene(q).front.find((x) => x.t === "text" && x.role === "caption") as TextShape;
    expect(c.lines).toEqual(["ПЕСНЯ РАССВЕТА · 1 / 1"]);
  });
  test.each([["проектор", FULL_HD], ["телефон", PHONE]])("%s: длинное название в подписи сокращается, номер остаётся", (_name, view) => {
    const q = structuredClone(p);
    q.style.caption = true;
    q.songs[0]!.title = "Очень длинное название песни ".repeat(6).trim();
    const c = scene(q, 1, view).front.find((x) => x.t === "text" && x.role === "caption") as TextShape;
    expect(measure(c.lines[0]!, "", c.size, false)).toBeLessThanOrEqual(c.w);
    expect(c.lines[0]).toMatch(/^ОЧЕНЬ ДЛИННОЕ.*… · 1 \/ 1$/);
  });
});

test("телефон: вертикальный кадр со своими переносами", () => {
  const p = make("Снова рождается песня моя\nСвет разливается над горой вдаль");
  const s = scene(p, 1, { width: 1080, height: 2340 });
  const t = lyric(s);
  expect(s.width).toBe(1080);
  expect(t.lines.length).toBeGreaterThan(2);
  expect(Math.max(...t.lines.map((l) => measure(l, "", t.size, true)))).toBeLessThanOrEqual(1080);
  expect(t.x).toBeGreaterThanOrEqual(0);
  expect(t.x + t.w).toBeLessThanOrEqual(1080);
});

test("в файле PPTX логотип открывает раздел своей песни, как в образце", () => {
  const p = make("Раз", (x) => {
    x.songs[0]!.title = "Первая";
    x.songs.push({ ...songFromDraft(parseLyrics("Елім менің"), x), title: "Вторая" });
  });
  const deck = buildDeck(p, measure);
  expect(deck.slides.map((s) => s.section)).toEqual(["Первая", undefined, "Вторая", undefined, undefined]);
  expect(deck.slides.map((s) => s.notes)).toEqual(["", "1 куплет", "", "1 куплет", ""]);
  expect(deck.language).toBe("kk-KZ");
  p.logo = { start: false, between: false, end: false };
  expect(buildDeck(p, measure).slides.map((s) => s.section)).toEqual(["Первая", "Вторая"]);
});

test("две песни с одним названием подряд остаются в PPTX двумя разделами", () => {
  const p = make("Раз", (x) => {
    x.songs[0]!.title = "Первая";
    x.songs.push({ ...songFromDraft(parseLyrics("Два"), x), title: "Первая" }, { ...songFromDraft(parseLyrics("Три"), x), title: "Первая" });
  });
  expect(buildDeck(p, measure).slides.map((s) => s.section)).toEqual(["Первая", undefined, "Первая", undefined, "Первая", undefined, undefined]);
  p.logo = { start: false, between: false, end: false };
  expect(buildDeck(p, measure).slides.map((s) => s.section)).toEqual(["Первая", "Первая", "Первая"]);
});
