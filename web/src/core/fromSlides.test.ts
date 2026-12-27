import { describe, expect, test } from "vitest";
import { keepLook, projectFromSlides, type ReadSlide } from "./fromSlides";
import { parseLyrics } from "./lyrics";
import { flatten, newProject, songFromDraft } from "./project";

const logo: ReadSlide = { lines: [], notes: "", section: "", hidden: false };
const s = (notes: string, ...lines: string[]): ReadSlide => ({ lines, notes, section: "", hidden: false });

const DECK = [
  logo,
  s("1 куплет 1/2", "Утро встаёт", "Тает печаль"),
  s("1 куплет 2/2", "Новый начинается день"),
  s("Предприпев", "И я пою Тебе"),
  s("Припев 1/2", "Светел Ты", "Светел Ты всегда"),
  s("Припев 2/2", "Песня моя с Тобой"),
  s("2 куплет", "Вечер укроет долины"),
  s("Припев 1/2", "Светел Ты", "Светел Ты всегда"),
  s("Припев 2/2", "Песня моя с Тобой"),
  s("Мост", "Песня летит"),
  s("Мост", "Песня летит"),
  logo,
  s("", "Свят Господь", "Бог Саваоф"),
  s("", "Полна земля", "Славы Твоей"),
  s("", "Свят Господь", "Бог Саваоф"),
  logo,
];

describe("слайды PPTX обратно в песни", () => {
  const p = projectFromSlides("Воскресенье", DECK);
  test("песни разделены заставками, порядок и текст те же", () => {
    expect(p.songs.length).toBe(2);
    const back = flatten(p).map((x) => (x.type === "logo" ? [] : x.lines));
    expect(back).toEqual(DECK.map((x) => x.lines));
  });
  test("части узнаны по заметкам, припев хранится один раз", () => {
    const a = p.songs[0]!;
    expect(a.parts.map((x) => [x.kind, x.label ?? "", x.slides.length])).toEqual([
      ["verse", "", 2], ["prechorus", "", 1], ["chorus", "", 2], ["verse", "", 1], ["bridge", "Мост", 1],
    ]);
    expect(a.order.length).toBe(7);
    expect(flatten(p).slice(1, 11).map((x) => (x.type === "logo" ? "" : x.note))).toEqual(DECK.slice(1, 11).map((x) => x.notes));
  });
  test("без заметок повторы всё равно находятся", () => {
    const b = p.songs[1]!;
    expect(b.order.map((o) => b.parts.findIndex((x) => x.id === o.part))).toEqual([0, 1, 0]);
  });
  test("нестандартное деление на слайды помечено ручным", () => {
    expect(p.songs[0]!.parts[0]!.manual).toBe(true);
    expect(p.songs[0]!.parts[1]!.manual).toBeUndefined();
  });
});

test("разделы PowerPoint дают названия песен", () => {
  const p = projectFromSlides("x", [
    { ...s("", "Раз"), section: "Первая" },
    { ...s("", "Два"), section: "Первая" },
    { ...s("", "Три"), section: "Вторая" },
  ]);
  expect(p.songs.map((x) => x.title)).toEqual(["Первая", "Вторая"]);
  expect(p.logo).toEqual({ start: false, between: false, end: false });
});

test("припев с другим словом не подменяется первым", () => {
  const p = projectFromSlides("x", [s("Припев", "Славь Его душа"), s("Припев", "Славь Его земля")]);
  expect(flatten(p).flatMap((x) => (x.type === "logo" ? [] : x.lines))).toEqual(["Славь Его душа", "Славь Его земля"]);
});

test("своя подпись в заметке сохраняется", () => {
  const p = projectFromSlides("x", [s("Ты со мной — 4 раза", "Ты со мной")]);
  expect(p.songs[0]!.parts[0]).toMatchObject({ kind: "other", label: "Ты со мной — 4 раза" });
});

test("скрытые слайды не попадают, пустой файл даёт пустую презентацию", () => {
  expect(projectFromSlides("x", [{ ...s("", "Скрыто"), hidden: true }]).songs).toEqual([]);
  expect(projectFromSlides("x", []).songs).toEqual([]);
});

test("две песни с одним названием подряд не сливаются в одну", () => {
  const p = projectFromSlides("x", [
    { ...s("", "Раз"), section: "Песня рассвета", group: 0 },
    { ...s("", "Два"), section: "Песня рассвета", group: 0 },
    { ...s("", "Три"), section: "Песня рассвета", group: 1 },
  ]);
  expect(p.songs.map((x) => [x.title, flatten({ songs: [x], logo: p.logo }).length])).toEqual([["Песня рассвета", 2], ["Песня рассвета", 1]]);
});

test("пустой слайд с названием части это проигрыш, а не граница песен", () => {
  const p = projectFromSlides("x", [logo, s("1 куплет", "Раз"), s("Проигрыш"), s("Припев", "Два"), logo, s("1 куплет", "Три")]);
  expect(p.songs.length).toBe(2);
  expect(flatten(p).map((x) => (x.type === "logo" ? "заставка" : x.lines.join()))).toEqual(["заставка", "Раз", "", "Два", "заставка", "Три"]);
});

test("файл правили в PowerPoint: у каждой песни остаётся своё оформление, даже если песни поменяли местами", () => {
  const own = newProject("Воскресенье");
  own.style.size = 60;
  own.songs = ["Раз", "Два", "Три"].map((text) => songFromDraft(parseLyrics(text), own));
  own.songs[0]!.title = "Первая";
  own.songs[1]!.title = "Первая";
  own.songs[1]!.style = { size: 90 };
  own.songs[2]!.style = { size: 40 }; // без названия: раздел назван первой строкой
  const p = projectFromSlides("файл", [
    { ...s("", "Три"), section: "Три", group: 0 },
    { ...s("", "Раз, исправлено"), section: "Первая", group: 1 },
    { ...s("", "Два"), section: "Первая", group: 2 },
    { ...s("", "Новая"), section: "Добавленная в PowerPoint", group: 3 },
  ]);
  keepLook(p, own);
  expect([p.title, p.style.size]).toEqual(["Воскресенье", 60]);
  expect(p.songs.map((x) => [x.title, x.style?.size])).toEqual([["", 40], ["Первая", undefined], ["Первая", 90], ["Добавленная в PowerPoint", undefined]]);
});
